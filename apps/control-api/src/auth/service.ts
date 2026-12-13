// Vendor authentication (docs/04 §7, 09 §1, P3-01). MFA is mandatory:
//   password → `mfa` session (code due), or `enroll` session (first sign-in: set up the
//   authenticator) → full session. No route turns MFA off.
// Sessions are server-side (token hashes only), with idle and absolute timeouts; wrong passwords
// and wrong codes count toward one lockout; every outcome is audited. Outcomes that must stick
// although the request fails (counters, lockout, audit) are committed before the error is thrown.
import { createHash } from 'node:crypto';

import {
  AppError,
  type ChangePasswordRequest,
  type MfaSetupResponse,
  type MfaVerifyRequest,
} from '@nexus/contracts';
import { vendorPermissions, type VendorRole, type VendorUser } from '@nexus/control-contracts';
import {
  afterFailure,
  assertPasswordPolicy,
  generatePassword,
  generateTotpSecret,
  hashPassword,
  hashToken,
  hmacCode,
  isLocked,
  newRecoveryCodes,
  newToken,
  normalizeRecoveryCode,
  openSecret,
  otpauthUri,
  retryAfterSeconds,
  sealSecret,
  verifyPassword,
  verifyTotp,
} from '@nexus/core-auth';
import type { CounterStore } from '@nexus/server-kit';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';

import type { ControlAuthConfig } from '../config.js';
import type { ControlDb, ControlTx } from '../db/client.js';
import { auditLog, vendorRecoveryCodes, vendorSessions, vendorUsers } from '../db/schema.js';

export type SessionStage = 'full' | 'mfa' | 'enroll';

/** AppError that also sets response headers (Retry-After). */
export class HttpAppError extends AppError {
  constructor(
    code: ConstructorParameters<typeof AppError>[0],
    message: string,
    readonly headers: Record<string, string>,
  ) {
    super(code, message);
  }
}

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

/** The session behind a request (`req.vendor`). */
export interface VendorSession {
  sessionId: string;
  userId: string;
  stage: SessionStage;
  csrfTokenHash: string;
  role: VendorRole;
  permissions: ReadonlySet<string>;
  mustChangePassword: boolean;
}

export interface IssuedSession {
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

export interface VendorAuthDeps {
  db: ControlDb;
  counters: CounterStore;
  config: ControlAuthConfig;
  now?: () => Date;
}

/** A pending (`mfa`/`enroll`) session lasts this long. Enrolment needs time to scan the QR. */
const PENDING_MINUTES: Record<Exclude<SessionStage, 'full'>, number> = { mfa: 5, enroll: 15 };
const TOUCH_INTERVAL_MS = 60_000;
const INVALID_CREDENTIALS = 'Invalid e-mail or password';
const WRONG_CODE = 'The code is incorrect';
const RECOVERY_PURPOSE = 'cp-mfa-recovery';
export const RECOVERY_CODE_COUNT = 10;

const userColumns = {
  id: vendorUsers.id,
  name: vendorUsers.name,
  email: vendorUsers.email,
  role: vendorUsers.role,
  locale: vendorUsers.locale,
  mfaEnabled: vendorUsers.mfaEnabled,
  mustChangePassword: vendorUsers.mustChangePassword,
};

type UserRow = { [K in keyof typeof userColumns]: (typeof vendorUsers.$inferSelect)[K] };

export function toVendorUser(u: UserRow): VendorUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role as VendorRole,
    locale: u.locale === 'bn' ? 'bn' : 'en',
    mfaEnabled: u.mfaEnabled,
    mustChangePassword: u.mustChangePassword,
  };
}

function wrong(field: 'code' | 'recoveryCode' | 'currentPassword', message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, {
    details: [{ path: field, code: 'incorrect', message }],
  });
}

export class VendorAuthService {
  readonly now: () => Date;

  private constructor(
    private readonly deps: VendorAuthDeps,
    /** Verified against for unknown e-mails, so they take as long as real ones. */
    private readonly dummyHash: string,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  static async create(deps: VendorAuthDeps): Promise<VendorAuthService> {
    return new VendorAuthService(deps, await hashPassword(generatePassword(24)));
  }

  get config(): ControlAuthConfig {
    return this.deps.config;
  }

  get counters(): CounterStore {
    return this.deps.counters;
  }

  private tx<T>(fn: (tx: ControlTx) => Promise<T>): Promise<T> {
    return this.deps.db.transaction(fn);
  }

  async audit(
    tx: ControlTx,
    meta: RequestMeta,
    entry: {
      action: string;
      actorId: string | null;
      entity?: string;
      entityId?: string | null;
      after?: Record<string, unknown>;
    },
  ): Promise<void> {
    await tx.insert(auditLog).values({
      actorId: entry.actorId,
      action: entry.action,
      entity: entry.entity ?? 'vendor_user',
      entityId: entry.entityId === undefined ? entry.actorId : entry.entityId,
      after: entry.after ?? null,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      requestId: meta.requestId,
      at: this.now(),
    });
  }

  locked(seconds: number): HttpAppError {
    const minutes = Math.ceil(seconds / 60);
    return new HttpAppError(
      'ACCOUNT_LOCKED',
      `Too many failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      {
        'Retry-After': String(seconds),
      },
    );
  }

  private async issueSession(
    tx: ControlTx,
    userId: string,
    meta: RequestMeta,
    stage: SessionStage,
  ): Promise<IssuedSession> {
    const now = this.now();
    const sessionToken = newToken();
    const csrfToken = newToken();
    const lifetimeMs =
      stage === 'full'
        ? this.config.absoluteTimeoutHours * 3_600_000
        : PENDING_MINUTES[stage] * 60_000;
    const expiresAt = new Date(now.getTime() + lifetimeMs);
    await tx.insert(vendorSessions).values({
      userId,
      tokenHash: hashToken(sessionToken),
      csrfTokenHash: hashToken(csrfToken),
      stage,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
    });
    return { sessionToken, csrfToken, expiresAt };
  }

  private endSession(tx: ControlTx, sessionId: string, reason: string) {
    return tx
      .update(vendorSessions)
      .set({ revokedAt: this.now(), revokedReason: reason })
      .where(eq(vendorSessions.id, sessionId));
  }

  /** Counts a wrong password or code; returns the lock length when this one locks the account. */
  private async countFailure(
    tx: ControlTx,
    user: { id: string; failedLoginCount: number },
    meta: RequestMeta,
    action: string,
    after: Record<string, unknown>,
  ) {
    const now = this.now();
    const next = afterFailure(user.failedLoginCount, now, this.config);
    await tx
      .update(vendorUsers)
      .set({ failedLoginCount: next.failedCount, lockedUntil: next.lockedUntil })
      .where(eq(vendorUsers.id, user.id));
    await this.audit(tx, meta, { action, actorId: user.id, after });
    if (next.lockedNow) {
      await this.audit(tx, meta, {
        action: 'lockout',
        actorId: user.id,
        after: { lockedUntil: next.lockedUntil!.toISOString() },
      });
      return this.config.lockMinutes * 60;
    }
    return null;
  }

  // ------------------------------------------------------------------ login

  /** Password step. Never a full session: `mfa` (code due) or `enroll` (set up MFA first). */
  async login(
    input: { email: string; password: string },
    meta: RequestMeta,
  ): Promise<{ stage: 'mfa' | 'enroll'; session: IssuedSession }> {
    const email = input.email.trim().toLowerCase();
    type Outcome =
      | { kind: 'ok'; stage: 'mfa' | 'enroll'; session: IssuedSession }
      | { kind: 'invalid' }
      | { kind: 'locked'; seconds: number }
      | { kind: 'disabled' };
    const outcome = await this.tx<Outcome>(async (tx) => {
      const now = this.now();
      const [user] = await tx
        .select({
          id: vendorUsers.id,
          passwordHash: vendorUsers.passwordHash,
          status: vendorUsers.status,
          mfaEnabled: vendorUsers.mfaEnabled,
          failedLoginCount: vendorUsers.failedLoginCount,
          lockedUntil: vendorUsers.lockedUntil,
        })
        .from(vendorUsers)
        .where(and(isNull(vendorUsers.deletedAt), sql`lower(${vendorUsers.email}) = ${email}`))
        .limit(1)
        .for('update');
      if (!user) {
        // Same behaviour as a real account: equal timing, a counter, the same lockout.
        const key = `cp:auth:fail:${createHash('sha256').update(email).digest('hex')}`;
        const seen = await this.deps.counters.peek(key);
        if (seen.count >= this.config.maxFailedAttempts)
          return { kind: 'locked', seconds: seen.ttlSeconds || 1 };
        await verifyPassword(this.dummyHash, input.password);
        await this.deps.counters.hit(key, this.config.lockMinutes * 60);
        await this.audit(tx, meta, {
          action: 'login_failed',
          actorId: null,
          entityId: null,
          after: { reason: 'unknown_user' },
        });
        return { kind: 'invalid' };
      }
      if (isLocked(user.lockedUntil, now))
        return { kind: 'locked', seconds: retryAfterSeconds(user.lockedUntil!, now) };
      if (!(await verifyPassword(user.passwordHash, input.password))) {
        await this.countFailure(tx, user, meta, 'login_failed', {
          reason: 'wrong_password',
          attempt: user.failedLoginCount + 1,
        });
        return { kind: 'invalid' };
      }
      if (user.status !== 'active') return { kind: 'disabled' };
      // The failure counter is not reset yet: wrong codes keep counting toward the same lockout.
      const stage = user.mfaEnabled ? 'mfa' : 'enroll';
      const session = await this.issueSession(tx, user.id, meta, stage);
      await this.audit(tx, meta, {
        action: 'login_password_ok',
        actorId: user.id,
        after: { next: stage },
      });
      return { kind: 'ok', stage, session };
    });
    switch (outcome.kind) {
      case 'ok':
        return { stage: outcome.stage, session: outcome.session };
      case 'locked':
        throw this.locked(outcome.seconds);
      case 'disabled':
        throw new AppError('FORBIDDEN', 'This account is disabled.');
      default:
        throw new AppError('UNAUTHENTICATED', INVALID_CREDENTIALS);
    }
  }

  // --------------------------------------------------------- authenticate

  async authenticate(token: string): Promise<VendorSession> {
    type Outcome =
      { kind: 'ok'; session: VendorSession } | { kind: 'unknown' } | { kind: 'expired' };
    const outcome = await this.tx<Outcome>(async (tx) => {
      const now = this.now();
      const [row] = await tx
        .select({
          sessionId: vendorSessions.id,
          userId: vendorSessions.userId,
          stage: vendorSessions.stage,
          csrfTokenHash: vendorSessions.csrfTokenHash,
          lastSeenAt: vendorSessions.lastSeenAt,
          expiresAt: vendorSessions.expiresAt,
          revokedAt: vendorSessions.revokedAt,
          role: vendorUsers.role,
          status: vendorUsers.status,
          deletedAt: vendorUsers.deletedAt,
          mustChangePassword: vendorUsers.mustChangePassword,
        })
        .from(vendorSessions)
        .innerJoin(vendorUsers, eq(vendorUsers.id, vendorSessions.userId))
        .where(eq(vendorSessions.tokenHash, hashToken(token)));
      if (!row) return { kind: 'unknown' };
      if (row.revokedAt) return { kind: 'expired' };
      const idleLimit = row.lastSeenAt.getTime() + this.config.idleTimeoutMinutes * 60_000;
      if (
        now >= row.expiresAt ||
        now.getTime() >= idleLimit ||
        row.status !== 'active' ||
        row.deletedAt
      ) {
        await this.endSession(
          tx,
          row.sessionId,
          row.status !== 'active' || row.deletedAt ? 'user_disabled' : 'expired',
        );
        return { kind: 'expired' };
      }
      if (now.getTime() - row.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
        await tx
          .update(vendorSessions)
          .set({ lastSeenAt: now })
          .where(eq(vendorSessions.id, row.sessionId));
      }
      const role = row.role as VendorRole;
      return {
        kind: 'ok',
        session: {
          sessionId: row.sessionId,
          userId: row.userId,
          stage: row.stage as SessionStage,
          csrfTokenHash: row.csrfTokenHash,
          role,
          // Only a full session holds permissions: pending ones can't reach any data.
          permissions: new Set(row.stage === 'full' ? vendorPermissions(role) : []),
          mustChangePassword: row.mustChangePassword,
        },
      };
    });
    if (outcome.kind === 'unknown') throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    if (outcome.kind === 'expired')
      throw new AppError('SESSION_EXPIRED', 'Your session has ended. Sign in again.');
    return outcome.session;
  }

  async logout(session: VendorSession, meta: RequestMeta): Promise<void> {
    await this.tx(async (tx) => {
      await this.endSession(tx, session.sessionId, 'logout');
      await this.audit(tx, meta, { action: 'logout', actorId: session.userId });
    });
  }

  async me(session: VendorSession): Promise<VendorUser> {
    const [user] = await this.deps.db
      .select(userColumns)
      .from(vendorUsers)
      .where(eq(vendorUsers.id, session.userId));
    if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    return toVendorUser(user);
  }

  // --------------------------------------------------------------- MFA sign-in

  private secretOf(userId: string, sealed: string | null): string | null {
    return sealed ? openSecret(this.config.secretKey, sealed, userId) : null;
  }

  /** Second step on an `mfa` session; wrong codes count toward the lockout. */
  async verifyMfa(
    session: VendorSession,
    input: MfaVerifyRequest,
    meta: RequestMeta,
  ): Promise<{ user: VendorUser; session: IssuedSession }> {
    const field = 'code' in input ? 'code' : 'recoveryCode';
    type Outcome =
      | { kind: 'ok'; user: VendorUser; issued: IssuedSession }
      | { kind: 'wrong' }
      | { kind: 'locked'; seconds: number };
    const outcome = await this.tx<Outcome>(async (tx) => {
      const now = this.now();
      const [user] = await tx
        .select({
          ...userColumns,
          mfaSecretEnc: vendorUsers.mfaSecretEnc,
          mfaLastStep: vendorUsers.mfaLastStep,
          failedLoginCount: vendorUsers.failedLoginCount,
          lockedUntil: vendorUsers.lockedUntil,
        })
        .from(vendorUsers)
        .where(eq(vendorUsers.id, session.userId))
        .for('update');
      if (!user?.mfaEnabled) return { kind: 'wrong' };
      if (isLocked(user.lockedUntil, now)) {
        await this.endSession(tx, session.sessionId, 'mfa_failed');
        return { kind: 'locked', seconds: retryAfterSeconds(user.lockedUntil!, now) };
      }
      let step: number | null = null;
      let ok: boolean;
      if ('code' in input) {
        const secret = this.secretOf(user.id, user.mfaSecretEnc);
        step = secret ? verifyTotp(secret, input.code, now, { lastStep: user.mfaLastStep }) : null;
        ok = step !== null;
      } else {
        ok = await this.useRecoveryCode(tx, user.id, input.recoveryCode);
      }
      if (!ok) {
        const lockedFor = await this.countFailure(tx, user, meta, 'mfa_failed', {
          method: field === 'code' ? 'totp' : 'recovery',
        });
        if (lockedFor !== null) {
          await this.endSession(tx, session.sessionId, 'mfa_failed');
          return { kind: 'locked', seconds: lockedFor };
        }
        return { kind: 'wrong' };
      }
      await tx
        .update(vendorUsers)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
          ...(step !== null ? { mfaLastStep: step } : {}),
        })
        .where(eq(vendorUsers.id, user.id));
      await this.endSession(tx, session.sessionId, 'superseded');
      const issued = await this.issueSession(tx, user.id, meta, 'full');
      await this.audit(tx, meta, {
        action: 'login',
        actorId: user.id,
        after: { mfa: field === 'code' ? 'totp' : 'recovery' },
      });
      return { kind: 'ok', user: toVendorUser(user), issued };
    });
    if (outcome.kind === 'locked') throw this.locked(outcome.seconds);
    if (outcome.kind === 'wrong') throw wrong(field, WRONG_CODE);
    return { user: outcome.user, session: outcome.issued };
  }

  private async useRecoveryCode(tx: ControlTx, userId: string, input: string): Promise<boolean> {
    const hash = hmacCode(this.config.secretKey, RECOVERY_PURPOSE, normalizeRecoveryCode(input));
    const used = await tx
      .update(vendorRecoveryCodes)
      .set({ usedAt: this.now() })
      .where(
        and(
          eq(vendorRecoveryCodes.userId, userId),
          eq(vendorRecoveryCodes.codeHash, hash),
          isNull(vendorRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: vendorRecoveryCodes.id });
    return used.length > 0;
  }

  private async replaceRecoveryCodes(tx: ControlTx, userId: string): Promise<string[]> {
    const codes = newRecoveryCodes(RECOVERY_CODE_COUNT);
    await tx.delete(vendorRecoveryCodes).where(eq(vendorRecoveryCodes.userId, userId));
    await tx.insert(vendorRecoveryCodes).values(
      codes.map((code) => ({
        userId,
        codeHash: hmacCode(this.config.secretKey, RECOVERY_PURPOSE, code),
        createdAt: this.now(),
      })),
    );
    return codes;
  }

  // ------------------------------------------------------------ MFA enrolment

  /** Starts (or restarts) enrolment on an `enroll` session: a new secret, sealed, not yet on. */
  async setupMfa(session: VendorSession): Promise<MfaSetupResponse> {
    if (session.stage !== 'enroll')
      throw new AppError('INVALID_STATE', 'Two-step verification is already on');
    return this.tx(async (tx) => {
      const [user] = await tx
        .select({ email: vendorUsers.email, mfaEnabled: vendorUsers.mfaEnabled })
        .from(vendorUsers)
        .where(eq(vendorUsers.id, session.userId))
        .for('update');
      if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
      if (user.mfaEnabled)
        throw new AppError('INVALID_STATE', 'Two-step verification is already on');
      const secret = generateTotpSecret();
      await tx
        .update(vendorUsers)
        .set({
          mfaSecretEnc: sealSecret(this.config.secretKey, secret, session.userId),
          mfaLastStep: null,
        })
        .where(eq(vendorUsers.id, session.userId));
      return { secret, otpauthUri: otpauthUri(this.config.mfaIssuer, user.email, secret) };
    });
  }

  /** Confirms enrolment with a code: MFA on, recovery codes (once), and the full session. */
  async enableMfa(
    session: VendorSession,
    code: string,
    meta: RequestMeta,
  ): Promise<{ user: VendorUser; recoveryCodes: string[]; session: IssuedSession }> {
    if (session.stage !== 'enroll')
      throw new AppError('INVALID_STATE', 'Two-step verification is already on');
    type Outcome =
      | { kind: 'ok'; user: VendorUser; codes: string[]; issued: IssuedSession }
      | { kind: 'wrong' }
      | { kind: 'locked'; seconds: number };
    const outcome = await this.tx<Outcome>(async (tx) => {
      const now = this.now();
      const [user] = await tx
        .select({
          ...userColumns,
          mfaSecretEnc: vendorUsers.mfaSecretEnc,
          failedLoginCount: vendorUsers.failedLoginCount,
          lockedUntil: vendorUsers.lockedUntil,
        })
        .from(vendorUsers)
        .where(eq(vendorUsers.id, session.userId))
        .for('update');
      if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
      if (user.mfaEnabled)
        throw new AppError('INVALID_STATE', 'Two-step verification is already on');
      const secret = this.secretOf(user.id, user.mfaSecretEnc);
      if (!secret) throw new AppError('INVALID_STATE', 'Start the setup first');
      const step = verifyTotp(secret, code, now);
      if (step === null) {
        const lockedFor = await this.countFailure(tx, user, meta, 'mfa_failed', {
          method: 'enroll',
        });
        if (lockedFor !== null) {
          await this.endSession(tx, session.sessionId, 'mfa_failed');
          return { kind: 'locked', seconds: lockedFor };
        }
        return { kind: 'wrong' };
      }
      await tx
        .update(vendorUsers)
        .set({
          mfaEnabled: true,
          mfaLastStep: step,
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
          updatedAt: now,
          updatedBy: user.id,
        })
        .where(eq(vendorUsers.id, user.id));
      const codes = await this.replaceRecoveryCodes(tx, user.id);
      await this.endSession(tx, session.sessionId, 'superseded');
      const issued = await this.issueSession(tx, user.id, meta, 'full');
      await this.audit(tx, meta, { action: 'mfa_enabled', actorId: user.id });
      await this.audit(tx, meta, { action: 'login', actorId: user.id, after: { mfa: 'enroll' } });
      return { kind: 'ok', user: toVendorUser({ ...user, mfaEnabled: true }), codes, issued };
    });
    if (outcome.kind === 'locked') throw this.locked(outcome.seconds);
    if (outcome.kind === 'wrong') throw wrong('code', WRONG_CODE);
    return { user: outcome.user, recoveryCodes: outcome.codes, session: outcome.issued };
  }

  /** New recovery codes (the old ones stop working); needs a current code. */
  async regenerateRecoveryCodes(
    session: VendorSession,
    code: string,
    meta: RequestMeta,
  ): Promise<string[]> {
    await this.assertNotThrottled(session.userId);
    const result = await this.tx(async (tx) => {
      const [user] = await tx
        .select({ mfaSecretEnc: vendorUsers.mfaSecretEnc, mfaLastStep: vendorUsers.mfaLastStep })
        .from(vendorUsers)
        .where(eq(vendorUsers.id, session.userId))
        .for('update');
      const secret = user ? this.secretOf(session.userId, user.mfaSecretEnc) : null;
      const step = secret
        ? verifyTotp(secret, code, this.now(), { lastStep: user!.mfaLastStep })
        : null;
      if (step === null) return null;
      await tx
        .update(vendorUsers)
        .set({ mfaLastStep: step })
        .where(eq(vendorUsers.id, session.userId));
      const codes = await this.replaceRecoveryCodes(tx, session.userId);
      await this.audit(tx, meta, { action: 'mfa_recovery_regenerated', actorId: session.userId });
      return codes;
    });
    if (!result) {
      await this.deps.counters.hit(`cp:mfa:fail:${session.userId}`, this.config.lockMinutes * 60);
      throw wrong('code', WRONG_CODE);
    }
    return result;
  }

  /** Code/password checks from a signed-in session: limited, so a hijacked session can't guess. */
  private async assertNotThrottled(userId: string): Promise<void> {
    const state = await this.deps.counters.peek(`cp:mfa:fail:${userId}`);
    if (state.count >= this.config.maxFailedAttempts) {
      const wait = state.ttlSeconds || 60;
      throw new HttpAppError('RATE_LIMITED', 'Too many wrong answers. Try again later.', {
        'Retry-After': String(wait),
      });
    }
  }

  // ------------------------------------------------------------ password

  /** Changes the password; other sessions end, this one is replaced (new tokens). */
  async changePassword(
    session: VendorSession,
    input: ChangePasswordRequest,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    await this.assertNotThrottled(session.userId);
    try {
      assertPasswordPolicy(input.newPassword);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Password too weak';
      throw new AppError('VALIDATION_FAILED', message, {
        details: [{ path: 'newPassword', code: 'weak', message }],
      });
    }
    const result = await this.tx(async (tx) => {
      const [user] = await tx
        .select({ passwordHash: vendorUsers.passwordHash })
        .from(vendorUsers)
        .where(eq(vendorUsers.id, session.userId))
        .for('update');
      if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) return null;
      if (await verifyPassword(user.passwordHash, input.newPassword)) return 'same' as const;
      const now = this.now();
      await tx
        .update(vendorUsers)
        .set({
          passwordHash: await hashPassword(input.newPassword),
          mustChangePassword: false,
          updatedAt: now,
          updatedBy: session.userId,
          version: sql`${vendorUsers.version} + 1`,
        })
        .where(eq(vendorUsers.id, session.userId));
      await tx
        .update(vendorSessions)
        .set({ revokedAt: now, revokedReason: 'password_change' })
        .where(
          and(
            eq(vendorSessions.userId, session.userId),
            ne(vendorSessions.id, session.sessionId),
            isNull(vendorSessions.revokedAt),
          ),
        );
      await this.endSession(tx, session.sessionId, 'superseded');
      const issued = await this.issueSession(tx, session.userId, meta, 'full');
      await this.audit(tx, meta, { action: 'password_changed', actorId: session.userId });
      return issued;
    });
    if (result === null) {
      await this.deps.counters.hit(`cp:mfa:fail:${session.userId}`, this.config.lockMinutes * 60);
      throw wrong('currentPassword', 'The current password is incorrect');
    }
    if (result === 'same') {
      throw new AppError('VALIDATION_FAILED', 'Choose a password you haven’t used just now', {
        details: [{ path: 'newPassword', code: 'reused', message: 'Same as the current password' }],
      });
    }
    return result;
  }

  // ------------------------------------------------------------ bootstrap

  /** First Owner (CLI): a temporary password, MFA and a password change due at first sign-in. */
  async createOwner(input: {
    name: string;
    email: string;
  }): Promise<{ id: string; temporaryPassword: string }> {
    const temporaryPassword = generatePassword(16);
    const passwordHash = await hashPassword(temporaryPassword);
    const id = await this.tx(async (tx) => {
      const [existing] = await tx
        .select({ id: vendorUsers.id })
        .from(vendorUsers)
        .where(
          and(
            isNull(vendorUsers.deletedAt),
            sql`lower(${vendorUsers.email}) = ${input.email.trim().toLowerCase()}`,
          ),
        );
      if (existing) throw new AppError('DUPLICATE', 'A vendor user with this e-mail exists');
      const [row] = await tx
        .insert(vendorUsers)
        .values({
          name: input.name.trim(),
          email: input.email.trim().toLowerCase(),
          passwordHash,
          role: 'owner',
          mustChangePassword: true,
        })
        .returning({ id: vendorUsers.id });
      await this.audit(
        tx,
        { ip: null, userAgent: 'cli', requestId: 'cli' },
        {
          action: 'vendor_user_created',
          actorId: null,
          entityId: row!.id,
          after: { role: 'owner' },
        },
      );
      return row!.id;
    });
    return { id, temporaryPassword };
  }
}
