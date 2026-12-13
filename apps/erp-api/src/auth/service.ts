// Authentication (docs/09 §1, 07 §4.1): login with lockout, server-side sessions with idle
// and absolute timeouts, /me, password change, default-company switch, audit entries.
//
// Every query runs as the app role inside withTenant(instance tenant), so RLS applies.
// Outcomes that must be remembered even though the request fails (failed-attempt counters,
// lockout, audit rows) are committed first; the error is thrown after the transaction.
import { createHash } from 'node:crypto';

import {
  AppError,
  type AuthUser,
  type ChangePasswordRequest,
  type LoginRequest,
  type MeResponse,
} from '@nexus/contracts';
import {
  afterFailure,
  assertPasswordPolicy,
  generatePassword,
  hashPassword,
  hashToken,
  isLocked,
  newToken,
  retryAfterSeconds,
  verifyPassword,
} from '@nexus/core-auth';
import {
  type AuditAction,
  auditLog,
  companies,
  type Database,
  roles,
  sessions,
  type SessionStage,
  type Transaction,
  userCompanyAccess,
  userRecoveryCodes,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, count, eq, isNull, ne, or, sql } from 'drizzle-orm';

import type { AuthConfig } from '../config.js';
import type { CounterStore } from './counters.js';

/** AppError that also sets response headers (e.g. Retry-After). */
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

export interface CompanyAccess {
  companyId: string;
  branchIds: string[] | null;
  isDefault: boolean;
}

/** The authenticated session behind a request (attached to `req.auth`). */
export interface AuthSession {
  sessionId: string;
  tenantId: string;
  userId: string;
  username: string;
  csrfTokenHash: string;
  expiresAt: Date;
  /** `mfa`: password accepted, second factor due (only verify/logout allowed). */
  stage: SessionStage;
  mustChangePassword: boolean;
  /** `member` users reach only /auth and /portal routes (P5b-12). */
  kind: 'staff' | 'member';
  /** The member's party (scope `self`). */
  partyId: string | null;
  /** While viewing as another user: their companies the administrator also has. */
  companies: CompanyAccess[];
  /** Set while the session views as another user (read-only, 09 §2.6 #8, P1-04c). */
  viewAs: ViewAsSession | null;
}

/** The user a session is viewing as, and the administrator behind it. */
export interface ViewAsSession {
  userId: string;
  username: string;
  fullName: string;
  startedAt: Date;
  expiresAt: Date;
  by: { userId: string; username: string; fullName: string };
}

/** Result of the password step: signed in, or the second factor is due (P1-03). */
export type LoginResult =
  | { mfaRequired: false; user: AuthUser; session: IssuedSession }
  | { mfaRequired: true; session: IssuedSession };

export interface IssuedSession {
  sessionToken: string;
  csrfToken: string;
  expiresAt: Date;
}

export interface AuthServiceDeps {
  db: Database;
  counters: CounterStore;
  config: AuthConfig;
  /** Injectable clock: tests move time instead of waiting. */
  now?: () => Date;
}

const INVALID_CREDENTIALS = 'Invalid username or password';
/** A pending MFA session lasts this long: enough to open the app and type the code. */
export const MFA_PENDING_MINUTES = 5;
/** Only refresh `last_seen_at` once a minute (fewer writes; idle timeout is in minutes). */
const TOUCH_INTERVAL_MS = 60_000;

const userColumns = {
  id: users.id,
  username: users.username,
  fullName: users.fullName,
  email: users.email,
  locale: users.locale,
  tz: users.tz,
  mustChangePassword: users.mustChangePassword,
  mfaEnabled: users.mfaEnabled,
  kind: users.kind,
};

export function toAuthUser(u: {
  id: string;
  username: string;
  fullName: string;
  email: string | null;
  locale: string;
  tz: string;
  mustChangePassword: boolean;
  mfaEnabled: boolean;
  kind?: string;
}): AuthUser {
  // Pick fields explicitly: the row passed in may carry the password hash, status, etc.
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    email: u.email,
    locale: u.locale === 'bn' ? 'bn' : 'en',
    tz: u.tz,
    mustChangePassword: u.mustChangePassword,
    mfaEnabled: u.mfaEnabled,
    kind: u.kind === 'member' ? 'member' : 'staff',
  };
}

export class AuthService {
  private tenantId: string | null = null;
  readonly now: () => Date;

  private constructor(
    private readonly deps: AuthServiceDeps,
    /** Verified against for unknown names, so they take as long as real ones. */
    private readonly dummyHash: string,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  static async create(deps: AuthServiceDeps): Promise<AuthService> {
    return new AuthService(deps, await hashPassword(generatePassword(24)));
  }

  get config(): AuthConfig {
    return this.deps.config;
  }

  get counters(): CounterStore {
    return this.deps.counters;
  }

  /** The instance's tenant id (V1: one per instance), via the SECURITY DEFINER lookup. */
  async tenant(): Promise<string> {
    if (this.tenantId) return this.tenantId;
    const { rows } = await this.deps.db.execute<{ id: string | null }>(
      sql`select public.instance_tenant_id(${this.deps.config.tenantCode}) as id`,
    );
    const id = rows[0]?.id ?? null;
    if (!id) {
      throw new AppError(
        'INTERNAL',
        `Tenant "${this.deps.config.tenantCode}" not found or not active — run db:seed or check ERP_TENANT_CODE`,
      );
    }
    this.tenantId = id;
    return id;
  }

  /** Runs `fn` in a transaction as the app role with the instance tenant set (RLS). */
  inTenant<T>(fn: (tx: Transaction, tenantId: string) => Promise<T>): Promise<T> {
    return this.tenant().then((tenantId) =>
      withTenant({ db: this.deps.db, tenantId }, (tx) => fn(tx, tenantId)),
    );
  }

  async audit(
    tx: Transaction,
    tenantId: string,
    meta: RequestMeta,
    entry: { action: AuditAction; userId: string | null; after?: Record<string, unknown> },
  ): Promise<void> {
    await tx.insert(auditLog).values({
      tenantId,
      userId: entry.userId,
      action: entry.action,
      entity: 'user',
      recordId: entry.userId,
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
      `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`,
      { 'Retry-After': String(seconds) },
    );
  }

  async issueSession(
    tx: Transaction,
    tenantId: string,
    userId: string,
    meta: RequestMeta,
    stage: SessionStage = 'full',
  ): Promise<IssuedSession> {
    const now = this.now();
    const sessionToken = newToken();
    const csrfToken = newToken();
    const lifetimeMs =
      stage === 'mfa' ? MFA_PENDING_MINUTES * 60_000 : this.config.absoluteTimeoutHours * 3_600_000;
    const expiresAt = new Date(now.getTime() + lifetimeMs);
    await tx.insert(sessions).values({
      tenantId,
      userId,
      tokenHash: hashToken(sessionToken),
      csrfTokenHash: hashToken(csrfToken),
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 512) ?? null,
      createdAt: now,
      lastSeenAt: now,
      expiresAt,
      stage,
    });
    return { sessionToken, csrfToken, expiresAt };
  }

  // ------------------------------------------------------------------ login

  async login(input: LoginRequest, meta: RequestMeta): Promise<LoginResult> {
    const name = input.username.trim().toLowerCase();
    const { maxFailedAttempts, lockMinutes } = this.config;
    const policy = { maxFailedAttempts, lockMinutes };

    type Outcome =
      | { kind: 'ok'; user: AuthUser; session: IssuedSession }
      | { kind: 'mfa'; session: IssuedSession }
      | { kind: 'invalid' }
      | { kind: 'locked'; seconds: number }
      | { kind: 'disabled' };

    const outcome = await this.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.now();
      const [user] = await tx
        .select({
          ...userColumns,
          passwordHash: users.passwordHash,
          status: users.status,
          failedLoginCount: users.failedLoginCount,
          lockedUntil: users.lockedUntil,
        })
        .from(users)
        .where(
          and(
            isNull(users.deletedAt),
            or(sql`lower(${users.username}) = ${name}`, sql`lower(${users.email}) = ${name}`),
          ),
        )
        .limit(1)
        .for('update');

      if (!user) {
        // Same behaviour as a real account: verify (equal timing), count, lock after N.
        const key = `auth:fail:${tenantId}:${createHash('sha256').update(name).digest('hex')}`;
        const seen = await this.deps.counters.peek(key);
        if (seen.count >= maxFailedAttempts)
          return { kind: 'locked', seconds: seen.ttlSeconds || 1 };
        await verifyPassword(this.dummyHash, input.password);
        await this.deps.counters.hit(key, lockMinutes * 60);
        await this.audit(tx, tenantId, meta, {
          action: 'login_failed',
          userId: null,
          after: { reason: 'unknown_user' },
        });
        return { kind: 'invalid' };
      }

      if (isLocked(user.lockedUntil, now)) {
        return { kind: 'locked', seconds: retryAfterSeconds(user.lockedUntil!, now) };
      }

      if (!(await verifyPassword(user.passwordHash, input.password))) {
        const next = afterFailure(user.failedLoginCount, now, policy);
        await tx
          .update(users)
          .set({ failedLoginCount: next.failedCount, lockedUntil: next.lockedUntil })
          .where(eq(users.id, user.id));
        await this.audit(tx, tenantId, meta, {
          action: 'login_failed',
          userId: user.id,
          after: { reason: 'wrong_password', attempt: user.failedLoginCount + 1 },
        });
        if (next.lockedNow) {
          await this.audit(tx, tenantId, meta, {
            action: 'lockout',
            userId: user.id,
            after: { lockedUntil: next.lockedUntil!.toISOString() },
          });
        }
        return { kind: 'invalid' };
      }

      if (user.status !== 'active') return { kind: 'disabled' };

      if (user.mfaEnabled) {
        // Second factor due. The failure counter is NOT reset yet: wrong codes keep counting
        // toward the same lockout (a stolen password alone can't be used to guess codes).
        const session = await this.issueSession(tx, tenantId, user.id, meta, 'mfa');
        return { kind: 'mfa', session };
      }

      await tx
        .update(users)
        .set({ failedLoginCount: 0, lockedUntil: null, lastLoginAt: now })
        .where(eq(users.id, user.id));
      const session = await this.issueSession(tx, tenantId, user.id, meta);
      await this.audit(tx, tenantId, meta, { action: 'login', userId: user.id });
      return { kind: 'ok', user: toAuthUser(user), session };
    });

    switch (outcome.kind) {
      case 'ok':
        return { mfaRequired: false, user: outcome.user, session: outcome.session };
      case 'mfa':
        return { mfaRequired: true, session: outcome.session };
      case 'locked':
        throw this.locked(outcome.seconds);
      case 'disabled':
        throw new AppError('FORBIDDEN', 'This account is disabled. Contact your administrator.');
      default:
        throw new AppError('UNAUTHENTICATED', INVALID_CREDENTIALS);
    }
  }

  // --------------------------------------------------------- authenticate

  /** Session for a cookie token, or UNAUTHENTICATED / SESSION_EXPIRED. */
  async authenticate(token: string, meta?: RequestMeta): Promise<AuthSession> {
    type Outcome = { kind: 'ok'; session: AuthSession } | { kind: 'unknown' } | { kind: 'expired' };
    const outcome = await this.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.now();
      const [row] = await tx
        .select({
          sessionId: sessions.id,
          userId: sessions.userId,
          csrfTokenHash: sessions.csrfTokenHash,
          lastSeenAt: sessions.lastSeenAt,
          expiresAt: sessions.expiresAt,
          revokedAt: sessions.revokedAt,
          stage: sessions.stage,
          viewAsUserId: sessions.viewAsUserId,
          viewAsStartedAt: sessions.viewAsStartedAt,
          viewAsExpiresAt: sessions.viewAsExpiresAt,
          username: users.username,
          fullName: users.fullName,
          status: users.status,
          deletedAt: users.deletedAt,
          mustChangePassword: users.mustChangePassword,
          kind: users.kind,
          partyId: users.partyId,
        })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.userId))
        .where(eq(sessions.tokenHash, hashToken(token)));
      if (!row) return { kind: 'unknown' };
      if (row.revokedAt) return { kind: 'expired' };

      const idleLimit = row.lastSeenAt.getTime() + this.config.idleTimeoutMinutes * 60_000;
      if (now.getTime() >= row.expiresAt.getTime() || now.getTime() >= idleLimit) {
        await tx
          .update(sessions)
          .set({ revokedAt: now, revokedReason: 'expired' })
          .where(eq(sessions.id, row.sessionId));
        return { kind: 'expired' };
      }
      if (row.deletedAt || row.status !== 'active') {
        await tx
          .update(sessions)
          .set({ revokedAt: now, revokedReason: 'user_disabled' })
          .where(eq(sessions.id, row.sessionId));
        return { kind: 'unknown' };
      }
      if (now.getTime() - row.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
        await tx.update(sessions).set({ lastSeenAt: now }).where(eq(sessions.id, row.sessionId));
      }
      const companiesOf = (userId: string) =>
        tx
          .select({
            companyId: userCompanyAccess.companyId,
            branchIds: userCompanyAccess.branchIds,
            isDefault: userCompanyAccess.isDefault,
          })
          .from(userCompanyAccess)
          .innerJoin(companies, eq(companies.id, userCompanyAccess.companyId))
          .where(
            and(
              eq(userCompanyAccess.userId, userId),
              eq(companies.active, true),
              isNull(companies.deletedAt),
            ),
          );
      const access = await companiesOf(row.userId);

      // View as user (P1-04c): an expired or no longer possible view-as ends here, audited.
      let viewAs: ViewAsSession | null = null;
      let viewAsCompanies: CompanyAccess[] = [];
      if (row.viewAsUserId && row.viewAsStartedAt && row.viewAsExpiresAt) {
        const [target] = await tx
          .select({
            id: users.id,
            username: users.username,
            fullName: users.fullName,
            status: users.status,
            deletedAt: users.deletedAt,
          })
          .from(users)
          .where(eq(users.id, row.viewAsUserId));
        const mine = new Set(access.map((a) => a.companyId));
        viewAsCompanies = target
          ? (await companiesOf(target.id)).filter((c) => mine.has(c.companyId))
          : [];
        const reason =
          now.getTime() >= row.viewAsExpiresAt.getTime()
            ? 'expired'
            : !target || target.deletedAt || target.status !== 'active'
              ? 'user_unavailable'
              : viewAsCompanies.length === 0
                ? 'no_shared_company'
                : null;
        if (reason || !target) {
          await tx
            .update(sessions)
            .set({ viewAsUserId: null, viewAsStartedAt: null, viewAsExpiresAt: null })
            .where(eq(sessions.id, row.sessionId));
          await tx.insert(auditLog).values({
            tenantId,
            userId: row.userId,
            action: 'view_as',
            entity: 'user',
            recordId: row.viewAsUserId,
            after: { event: 'ended', reason },
            ip: meta?.ip ?? null,
            userAgent: meta?.userAgent?.slice(0, 512) ?? null,
            requestId: meta?.requestId ?? null,
            at: now,
          });
        } else {
          viewAs = {
            userId: target.id,
            username: target.username,
            fullName: target.fullName,
            startedAt: row.viewAsStartedAt,
            expiresAt: row.viewAsExpiresAt,
            by: { userId: row.userId, username: row.username, fullName: row.fullName },
          };
        }
      }
      return {
        kind: 'ok',
        session: {
          sessionId: row.sessionId,
          tenantId,
          userId: row.userId,
          username: row.username,
          csrfTokenHash: row.csrfTokenHash,
          expiresAt: row.expiresAt,
          stage: row.stage,
          mustChangePassword: row.mustChangePassword,
          kind: row.kind === 'member' ? 'member' : 'staff',
          partyId: row.partyId,
          companies: viewAs ? viewAsCompanies : access,
          viewAs,
        },
      };
    });
    if (outcome.kind === 'ok') return outcome.session;
    if (outcome.kind === 'expired') {
      throw new AppError('SESSION_EXPIRED', 'Your session has ended. Please sign in again.');
    }
    throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  }

  // ---------------------------------------------------------------- logout

  async logout(session: AuthSession, meta: RequestMeta): Promise<void> {
    await this.inTenant(async (tx, tenantId) => {
      await tx
        .update(sessions)
        .set({ revokedAt: this.now(), revokedReason: 'logout' })
        .where(and(eq(sessions.id, session.sessionId), isNull(sessions.revokedAt)));
      await this.audit(tx, tenantId, meta, { action: 'logout', userId: session.userId });
    });
  }

  // -------------------------------------------------------------------- me

  async me(session: AuthSession): Promise<MeResponse> {
    // While viewing as someone, everything — user, roles, companies — is theirs (P1-04c).
    const userId = session.viewAs?.userId ?? session.userId;
    const allowed = new Set(session.companies.map((c) => c.companyId));
    return this.inTenant(async (tx) => {
      const [user] = await tx.select(userColumns).from(users).where(eq(users.id, userId));
      if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
      const assigned = await tx
        .selectDistinct({ key: roles.key, name: roles.name, isSuperAdmin: roles.isSuperAdmin })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(eq(userRoles.userId, userId), eq(roles.active, true), isNull(roles.deletedAt)));
      const companyRows = await tx
        .select({
          id: companies.id,
          code: companies.code,
          name: companies.name,
          kind: companies.kind,
          isDefault: userCompanyAccess.isDefault,
          branchIds: userCompanyAccess.branchIds,
        })
        .from(userCompanyAccess)
        .innerJoin(companies, eq(companies.id, userCompanyAccess.companyId))
        .where(
          and(
            eq(userCompanyAccess.userId, userId),
            eq(companies.active, true),
            isNull(companies.deletedAt),
          ),
        )
        .orderBy(companies.name);
      // The session's companies: while viewing as, only those the administrator shares.
      const visible = companyRows.filter((c) => allowed.has(c.id));
      const defaultCompany = visible.find((c) => c.isDefault) ?? visible[0] ?? null;
      const [codes] = user.mfaEnabled
        ? await tx
            .select({ n: count() })
            .from(userRecoveryCodes)
            .where(and(eq(userRecoveryCodes.userId, userId), isNull(userRecoveryCodes.usedAt)))
        : [{ n: 0 }];
      return {
        // Viewing as someone who must change their password must not send the admin there.
        user: session.viewAs
          ? { ...toAuthUser(user), mustChangePassword: false }
          : toAuthUser(user),
        isSuperAdmin: assigned.some((r) => r.isSuperAdmin),
        roles: assigned.map(({ key, name }) => ({ key, name })),
        companies: visible,
        defaultCompanyId: defaultCompany?.id ?? null,
        // Filled by the /auth/me route from the request's permissions (company-dependent).
        permissions: [],
        mfa: { enabled: user.mfaEnabled, recoveryCodesRemaining: codes?.n ?? 0 },
        session: {
          expiresAt: session.expiresAt.toISOString(),
          idleTimeoutMinutes: this.config.idleTimeoutMinutes,
        },
        viewAs: session.viewAs
          ? {
              user: {
                id: session.viewAs.userId,
                username: session.viewAs.username,
                fullName: session.viewAs.fullName,
              },
              by: {
                id: session.viewAs.by.userId,
                username: session.viewAs.by.username,
                fullName: session.viewAs.by.fullName,
              },
              startedAt: session.viewAs.startedAt.toISOString(),
              expiresAt: session.viewAs.expiresAt.toISOString(),
            }
          : null,
      };
    });
  }

  // ------------------------------------------------------- password change

  /** Changes the password; other sessions end, this one gets fresh tokens. */
  async changePassword(
    session: AuthSession,
    input: ChangePasswordRequest,
    meta: RequestMeta,
  ): Promise<IssuedSession> {
    assertPasswordPolicy(input.newPassword, 'newPassword');
    if (input.newPassword === input.currentPassword) {
      throw new AppError('VALIDATION_FAILED', 'Choose a new password', {
        details: [
          { path: 'newPassword', code: 'same_as_current', message: 'Use a different password' },
        ],
      });
    }
    const newHash = await hashPassword(input.newPassword);
    type Outcome = { kind: 'ok'; issued: IssuedSession } | { kind: 'wrong' };
    const outcome = await this.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.now();
      const [user] = await tx
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(eq(users.id, session.userId))
        .for('update');
      if (!user || !(await verifyPassword(user.passwordHash, input.currentPassword))) {
        return { kind: 'wrong' };
      }
      await tx
        .update(users)
        .set({
          passwordHash: newHash,
          mustChangePassword: false,
          passwordChangedAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: now,
          updatedBy: session.userId,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, session.userId));
      // 09 §1: revoke all sessions on password change — every other device signs in again…
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'password_change' })
        .where(
          and(
            eq(sessions.userId, session.userId),
            ne(sessions.id, session.sessionId),
            isNull(sessions.revokedAt),
          ),
        );
      // …and this one continues with new tokens (the old cookie value stops working).
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'password_change' })
        .where(eq(sessions.id, session.sessionId));
      const issued = await this.issueSession(tx, tenantId, session.userId, meta);
      await this.audit(tx, tenantId, meta, { action: 'password_change', userId: session.userId });
      return { kind: 'ok', issued };
    });
    if (outcome.kind === 'wrong') {
      throw new AppError('VALIDATION_FAILED', 'Current password is incorrect', {
        details: [
          { path: 'currentPassword', code: 'incorrect', message: 'Current password is incorrect' },
        ],
      });
    }
    return outcome.issued;
  }

  // -------------------------------------------------------- default company

  async switchDefaultCompany(
    session: AuthSession,
    companyId: string,
    meta: RequestMeta,
  ): Promise<void> {
    if (!session.companies.some((c) => c.companyId === companyId)) {
      throw new AppError('FORBIDDEN', 'You do not have access to this company');
    }
    await this.inTenant(async (tx, tenantId) => {
      const now = this.now();
      // Clear first: at most one default per user (partial unique index).
      await tx
        .update(userCompanyAccess)
        .set({ isDefault: false, updatedAt: now, updatedBy: session.userId })
        .where(
          and(eq(userCompanyAccess.userId, session.userId), eq(userCompanyAccess.isDefault, true)),
        );
      await tx
        .update(userCompanyAccess)
        .set({ isDefault: true, updatedAt: now, updatedBy: session.userId })
        .where(
          and(
            eq(userCompanyAccess.userId, session.userId),
            eq(userCompanyAccess.companyId, companyId),
          ),
        );
      await tx.insert(auditLog).values({
        tenantId,
        userId: session.userId,
        action: 'update',
        entity: 'user_company_access',
        recordId: session.userId,
        after: { defaultCompanyId: companyId },
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        requestId: meta.requestId,
        at: now,
      });
    });
  }

  /** Readiness: the tenant exists and is active. */
  async checkTenant(): Promise<void> {
    this.tenantId = null;
    await this.tenant();
  }
}
