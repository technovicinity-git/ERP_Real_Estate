// TOTP multi-factor authentication (docs/09 §1, 07 §4.1, P1-03):
//   sign-in second step (pending session → full session), setup → enable with recovery
//   codes, regenerate recovery codes, disable.
// The TOTP secret is sealed with AES-256-GCM (AUTH_SECRET_KEY, user id as AAD); recovery
// codes are stored as keyed HMAC. A TOTP step is accepted once (users.mfa_last_step).
import {
  AppError,
  type AuthUser,
  type MfaDisableRequest,
  type MfaSetupResponse,
  type MfaVerifyRequest,
} from '@nexus/contracts';
import {
  afterFailure,
  generateTotpSecret,
  hmacCode,
  isLocked,
  newRecoveryCodes,
  normalizeRecoveryCode,
  openSecret,
  otpauthUri,
  retryAfterSeconds,
  sealSecret,
  verifyPassword,
  verifyTotp,
} from '@nexus/core-auth';
import {
  type SessionRevokeReason,
  sessions,
  type Transaction,
  userRecoveryCodes,
  users,
} from '@nexus/db';
import { and, eq, isNull, ne } from 'drizzle-orm';

import {
  type AuthService,
  type AuthSession,
  HttpAppError,
  type IssuedSession,
  type RequestMeta,
  toAuthUser,
} from './service.js';

const RECOVERY_PURPOSE = 'mfa-recovery';
export const RECOVERY_CODE_COUNT = 10;

type CodeField = 'code' | 'recoveryCode' | 'password';

function wrong(field: CodeField, message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, {
    details: [{ path: field, code: 'incorrect', message }],
  });
}

const WRONG_CODE = 'The code is incorrect';

export class MfaService {
  constructor(private readonly auth: AuthService) {}

  private get key(): Buffer {
    return this.auth.config.secretKey;
  }

  private secretOf(userId: string, sealed: string | null): string | null {
    return sealed ? openSecret(this.key, sealed, userId) : null;
  }

  /** Marks one unused recovery code as used; false when none matches. */
  private async useRecoveryCode(tx: Transaction, userId: string, input: string) {
    const hash = hmacCode(this.key, RECOVERY_PURPOSE, normalizeRecoveryCode(input));
    const used = await tx
      .update(userRecoveryCodes)
      .set({ usedAt: this.auth.now() })
      .where(
        and(
          eq(userRecoveryCodes.userId, userId),
          eq(userRecoveryCodes.codeHash, hash),
          isNull(userRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: userRecoveryCodes.id });
    return used.length > 0;
  }

  /** Replaces the user's recovery codes; returns the new ones (shown once). */
  private async replaceRecoveryCodes(
    tx: Transaction,
    tenantId: string,
    userId: string,
  ): Promise<string[]> {
    const codes = newRecoveryCodes(RECOVERY_CODE_COUNT);
    await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId));
    await tx.insert(userRecoveryCodes).values(
      codes.map((code) => ({
        tenantId,
        userId,
        codeHash: hmacCode(this.key, RECOVERY_PURPOSE, code),
        createdAt: this.auth.now(),
      })),
    );
    return codes;
  }

  private async revokeOtherSessions(
    tx: Transaction,
    session: AuthSession,
    reason: SessionRevokeReason,
  ): Promise<void> {
    await tx
      .update(sessions)
      .set({ revokedAt: this.auth.now(), revokedReason: reason })
      .where(
        and(
          eq(sessions.userId, session.userId),
          ne(sessions.id, session.sessionId),
          isNull(sessions.revokedAt),
        ),
      );
  }

  /**
   * Failed-attempt limit for code checks made from a signed-in session (enable, regenerate,
   * disable): after AUTH_MAX_FAILED wrong answers in AUTH_LOCK_MIN, 429 until it resets —
   * so a hijacked session can't guess the password or codes.
   */
  private async assertNotThrottled(userId: string): Promise<void> {
    const state = await this.auth.counters.peek(`mfa:fail:${userId}`);
    if (state.count >= this.auth.config.maxFailedAttempts) {
      throw this.throttled(state.ttlSeconds);
    }
  }

  private throttled(seconds: number): HttpAppError {
    const wait = seconds || 60;
    const minutes = Math.ceil(wait / 60);
    return new HttpAppError(
      'RATE_LIMITED',
      `Too many wrong answers. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      { 'Retry-After': String(wait) },
    );
  }

  private async countFailure(userId: string): Promise<void> {
    await this.auth.counters.hit(`mfa:fail:${userId}`, this.auth.config.lockMinutes * 60);
  }

  // --------------------------------------------------------------- sign-in

  /**
   * Second step of sign-in on a pending (`mfa`) session. Wrong codes count toward the
   * account lockout; when it locks, the pending session ends.
   */
  async verify(
    session: AuthSession,
    input: MfaVerifyRequest,
    meta: RequestMeta,
  ): Promise<{ user: AuthUser; session: IssuedSession }> {
    const { maxFailedAttempts, lockMinutes } = this.auth.config;
    type Outcome =
      | { kind: 'ok'; user: AuthUser; issued: IssuedSession }
      | { kind: 'wrong' }
      | { kind: 'locked'; seconds: number };
    const field: CodeField = 'code' in input ? 'code' : 'recoveryCode';

    const outcome = await this.auth.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          email: users.email,
          locale: users.locale,
          tz: users.tz,
          mustChangePassword: users.mustChangePassword,
          mfaEnabled: users.mfaEnabled,
          mfaSecretEnc: users.mfaSecretEnc,
          mfaLastStep: users.mfaLastStep,
          failedLoginCount: users.failedLoginCount,
          lockedUntil: users.lockedUntil,
        })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      const endPending = (reason: SessionRevokeReason) =>
        tx
          .update(sessions)
          .set({ revokedAt: now, revokedReason: reason })
          .where(eq(sessions.id, session.sessionId));

      if (!user) return { kind: 'wrong' };
      if (isLocked(user.lockedUntil, now)) {
        await endPending('mfa_failed');
        return { kind: 'locked', seconds: retryAfterSeconds(user.lockedUntil!, now) };
      }

      let method: 'totp' | 'recovery' | null = null;
      let step: number | null = null;
      if (user.mfaEnabled) {
        if ('code' in input) {
          const secret = this.secretOf(user.id, user.mfaSecretEnc);
          step = secret
            ? verifyTotp(secret, input.code, now, { lastStep: user.mfaLastStep })
            : null;
          if (step !== null) method = 'totp';
        } else if (await this.useRecoveryCode(tx, user.id, input.recoveryCode)) {
          method = 'recovery';
        }
      }

      if (!method) {
        const next = afterFailure(user.failedLoginCount, now, { maxFailedAttempts, lockMinutes });
        await tx
          .update(users)
          .set({ failedLoginCount: next.failedCount, lockedUntil: next.lockedUntil })
          .where(eq(users.id, user.id));
        await this.auth.audit(tx, tenantId, meta, {
          action: 'mfa_failed',
          userId: user.id,
          after: { method: field === 'code' ? 'totp' : 'recovery' },
        });
        if (next.lockedNow) {
          await this.auth.audit(tx, tenantId, meta, {
            action: 'lockout',
            userId: user.id,
            after: { lockedUntil: next.lockedUntil!.toISOString() },
          });
          await endPending('mfa_failed');
          return { kind: 'locked', seconds: lockMinutes * 60 };
        }
        return { kind: 'wrong' };
      }

      await tx
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          lastLoginAt: now,
          ...(step !== null ? { mfaLastStep: step } : {}),
        })
        .where(eq(users.id, user.id));
      await endPending('superseded');
      const issued = await this.auth.issueSession(tx, tenantId, user.id, meta);
      await this.auth.audit(tx, tenantId, meta, {
        action: 'login',
        userId: user.id,
        after: { mfa: method },
      });
      if (method === 'recovery') {
        await this.auth.audit(tx, tenantId, meta, { action: 'mfa_recovery_used', userId: user.id });
      }
      return { kind: 'ok', user: toAuthUser(user), issued };
    });

    if (outcome.kind === 'locked') throw this.auth.locked(outcome.seconds);
    if (outcome.kind === 'wrong') throw wrong(field, WRONG_CODE);
    return { user: outcome.user, session: outcome.issued };
  }

  // ----------------------------------------------------------------- setup

  /** Starts (or restarts) setup: a new secret, stored sealed, not yet enabled. */
  async setup(session: AuthSession): Promise<MfaSetupResponse> {
    return this.auth.inTenant(async (tx) => {
      const [user] = await tx
        .select({ username: users.username, email: users.email, mfaEnabled: users.mfaEnabled })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
      if (user.mfaEnabled) {
        throw new AppError('INVALID_STATE', 'Two-step verification is already on');
      }
      const secret = generateTotpSecret();
      await tx
        .update(users)
        .set({
          mfaSecretEnc: sealSecret(this.key, secret, session.userId),
          mfaLastStep: null,
        })
        .where(eq(users.id, session.userId));
      return {
        secret,
        otpauthUri: otpauthUri(this.auth.config.mfaIssuer, user.email ?? user.username, secret),
      };
    });
  }

  /** Confirms setup with a code; turns MFA on and returns the recovery codes (once). */
  async enable(session: AuthSession, code: string, meta: RequestMeta): Promise<string[]> {
    await this.assertNotThrottled(session.userId);
    type Outcome = { kind: 'ok'; codes: string[] } | { kind: 'wrong' };
    const outcome = await this.auth.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({ mfaEnabled: users.mfaEnabled, mfaSecretEnc: users.mfaSecretEnc })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
      if (user.mfaEnabled) {
        throw new AppError('INVALID_STATE', 'Two-step verification is already on');
      }
      const secret = this.secretOf(session.userId, user.mfaSecretEnc);
      if (!secret) throw new AppError('INVALID_STATE', 'Start the setup first');
      const step = verifyTotp(secret, code, now);
      if (step === null) return { kind: 'wrong' };
      await tx
        .update(users)
        .set({ mfaEnabled: true, mfaLastStep: step, updatedAt: now, updatedBy: session.userId })
        .where(eq(users.id, session.userId));
      const codes = await this.replaceRecoveryCodes(tx, tenantId, session.userId);
      await this.revokeOtherSessions(tx, session, 'mfa_change');
      await this.auth.audit(tx, tenantId, meta, { action: 'mfa_enabled', userId: session.userId });
      return { kind: 'ok', codes };
    });
    if (outcome.kind === 'wrong') {
      await this.countFailure(session.userId);
      throw wrong('code', WRONG_CODE);
    }
    return outcome.codes;
  }

  /** New recovery codes (the old ones stop working); needs a current TOTP code. */
  async regenerateRecoveryCodes(
    session: AuthSession,
    code: string,
    meta: RequestMeta,
  ): Promise<string[]> {
    await this.assertNotThrottled(session.userId);
    type Outcome = { kind: 'ok'; codes: string[] } | { kind: 'wrong' };
    const outcome = await this.auth.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({
          mfaEnabled: users.mfaEnabled,
          mfaSecretEnc: users.mfaSecretEnc,
          mfaLastStep: users.mfaLastStep,
        })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      if (!user?.mfaEnabled) {
        throw new AppError('INVALID_STATE', 'Two-step verification is off');
      }
      const secret = this.secretOf(session.userId, user.mfaSecretEnc);
      const step = secret ? verifyTotp(secret, code, now, { lastStep: user.mfaLastStep }) : null;
      if (step === null) return { kind: 'wrong' };
      await tx.update(users).set({ mfaLastStep: step }).where(eq(users.id, session.userId));
      const codes = await this.replaceRecoveryCodes(tx, tenantId, session.userId);
      await this.auth.audit(tx, tenantId, meta, {
        action: 'mfa_recovery_regenerated',
        userId: session.userId,
      });
      return { kind: 'ok', codes };
    });
    if (outcome.kind === 'wrong') {
      await this.countFailure(session.userId);
      throw wrong('code', WRONG_CODE);
    }
    return outcome.codes;
  }

  /** Turns MFA off: needs the password and a code (TOTP or recovery code). */
  async disable(session: AuthSession, input: MfaDisableRequest, meta: RequestMeta) {
    await this.assertNotThrottled(session.userId);
    type Outcome = { kind: 'ok' } | { kind: 'wrong'; field: CodeField };
    const outcome = await this.auth.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({
          passwordHash: users.passwordHash,
          mfaEnabled: users.mfaEnabled,
          mfaSecretEnc: users.mfaSecretEnc,
          mfaLastStep: users.mfaLastStep,
        })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      if (!user?.mfaEnabled) {
        throw new AppError('INVALID_STATE', 'Two-step verification is off');
      }
      if (!(await verifyPassword(user.passwordHash, input.password))) {
        return { kind: 'wrong', field: 'password' };
      }
      const code = input.code.replace(/\s/g, '');
      let ok: boolean;
      if (/^\d{6}$/.test(code)) {
        const secret = this.secretOf(session.userId, user.mfaSecretEnc);
        ok = !!secret && verifyTotp(secret, code, now, { lastStep: user.mfaLastStep }) !== null;
      } else {
        ok = await this.useRecoveryCode(tx, session.userId, code);
      }
      if (!ok) return { kind: 'wrong', field: 'code' };
      await tx
        .update(users)
        .set({
          mfaEnabled: false,
          mfaSecretEnc: null,
          mfaLastStep: null,
          updatedAt: now,
          updatedBy: session.userId,
        })
        .where(eq(users.id, session.userId));
      await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, session.userId));
      await this.revokeOtherSessions(tx, session, 'mfa_change');
      await this.auth.audit(tx, tenantId, meta, { action: 'mfa_disabled', userId: session.userId });
      return { kind: 'ok' };
    });
    if (outcome.kind === 'wrong') {
      await this.countFailure(session.userId);
      throw wrong(
        outcome.field,
        outcome.field === 'password' ? 'The password is incorrect' : WRONG_CODE,
      );
    }
  }
}
