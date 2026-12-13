// Password reset by e-mail code (docs/09 §1, 07 §4.1, P1-03): 6 digits, valid 10 minutes
// (AUTH_RESET_CODE_TTL_MIN), single use, at most 5 wrong attempts. Requesting a code never
// reveals whether the address belongs to an account: same answer, the e-mail is sent after
// the response. A reset ends every session and does not sign in (MFA still applies).
import { AppError, type ResetPasswordRequest } from '@nexus/contracts';
import {
  assertPasswordPolicy,
  hashPassword,
  hmacCode,
  newNumericCode,
  safeEqual,
} from '@nexus/core-auth';
import { passwordResetCodes, sessions, users } from '@nexus/db';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';

import { type AuthService, HttpAppError, type RequestMeta } from './service.js';

const RESET_PURPOSE = 'password-reset';
/** Wrong codes allowed before the code stops working (09 §1). */
export const RESET_MAX_ATTEMPTS = 5;
/** Code requests: per client IP and per e-mail address (counted whether it exists or not). */
export const FORGOT_LIMITS = {
  perIp: { max: 5, windowSeconds: 15 * 60 },
  perEmail: { max: 3, windowSeconds: 60 * 60 },
} as const;

const INVALID_CODE = 'The code is incorrect or has expired';

/** What the reset e-mail needs (template `core.password_reset`, P1-10). */
export interface ResetMail {
  tenantId: string;
  to: string;
  locale: 'en' | 'bn';
  fullName: string;
  code: string;
  minutes: number;
}

export class PasswordResetService {
  constructor(private readonly auth: AuthService) {}

  private hash(code: string): string {
    return hmacCode(this.auth.config.secretKey, RESET_PURPOSE, code);
  }

  private async limit(key: string, rule: { max: number; windowSeconds: number }) {
    const state = await this.auth.counters.hit(key, rule.windowSeconds);
    if (state.count > rule.max) {
      throw new HttpAppError(
        'RATE_LIMITED',
        'Too many reset requests. Wait a while and try again.',
        { 'Retry-After': String(state.ttlSeconds || rule.windowSeconds) },
      );
    }
  }

  /**
   * Creates a code for an active account with this e-mail and returns what to send (null when
   * there is no such account — the caller answers the same either way).
   */
  async request(email: string, meta: RequestMeta): Promise<ResetMail | null> {
    const tenantId = await this.auth.tenant();
    await this.limit(`rl:forgot:ip:${meta.ip ?? 'unknown'}`, FORGOT_LIMITS.perIp);
    await this.limit(`rl:forgot:email:${tenantId}:${this.hash(email)}`, FORGOT_LIMITS.perEmail);
    const ttl = this.auth.config.resetCodeTtlMinutes;
    const found = await this.auth.inTenant(async (tx) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          locale: users.locale,
        })
        .from(users)
        .where(
          and(
            sql`lower(${users.email}) = ${email}`,
            eq(users.status, 'active'),
            isNull(users.deletedAt),
          ),
        )
        .limit(1);
      if (!user?.email) return null;
      // Only the newest code works.
      await tx
        .update(passwordResetCodes)
        .set({ usedAt: now })
        .where(and(eq(passwordResetCodes.userId, user.id), isNull(passwordResetCodes.usedAt)));
      const code = newNumericCode(6);
      await tx.insert(passwordResetCodes).values({
        tenantId,
        userId: user.id,
        codeHash: this.hash(code),
        expiresAt: new Date(now.getTime() + ttl * 60_000),
        ip: meta.ip,
        createdAt: now,
      });
      await this.auth.audit(tx, tenantId, meta, {
        action: 'password_reset_requested',
        userId: user.id,
      });
      return { user: { ...user, email: user.email }, code };
    });
    if (!found) return null;
    return {
      tenantId,
      to: found.user.email,
      locale: found.user.locale === 'bn' ? 'bn' : 'en',
      fullName: found.user.fullName,
      code: found.code,
      minutes: ttl,
    };
  }

  /** Sets a new password with a valid code; ends every session of the user. */
  async reset(input: ResetPasswordRequest, meta: RequestMeta): Promise<void> {
    assertPasswordPolicy(input.newPassword, 'newPassword');
    type Outcome = { kind: 'ok' } | { kind: 'invalid' };
    const outcome = await this.auth.inTenant<Outcome>(async (tx, tenantId) => {
      const now = this.auth.now();
      const [user] = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            sql`lower(${users.email}) = ${input.email}`,
            eq(users.status, 'active'),
            isNull(users.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!user) return { kind: 'invalid' };
      const [row] = await tx
        .select()
        .from(passwordResetCodes)
        .where(and(eq(passwordResetCodes.userId, user.id), isNull(passwordResetCodes.usedAt)))
        .orderBy(desc(passwordResetCodes.createdAt))
        .limit(1)
        .for('update');
      if (!row || row.expiresAt.getTime() <= now.getTime() || row.attempts >= RESET_MAX_ATTEMPTS) {
        return { kind: 'invalid' };
      }
      if (!safeEqual(row.codeHash, this.hash(input.code))) {
        const attempts = row.attempts + 1;
        await tx
          .update(passwordResetCodes)
          .set({ attempts, ...(attempts >= RESET_MAX_ATTEMPTS ? { usedAt: now } : {}) })
          .where(eq(passwordResetCodes.id, row.id));
        return { kind: 'invalid' };
      }

      const passwordHash = await hashPassword(input.newPassword);
      await tx
        .update(users)
        .set({
          passwordHash,
          mustChangePassword: false,
          passwordChangedAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: now,
          updatedBy: user.id,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, user.id));
      await tx
        .update(passwordResetCodes)
        .set({ usedAt: now })
        .where(eq(passwordResetCodes.id, row.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'password_reset' })
        .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
      await this.auth.audit(tx, tenantId, meta, { action: 'password_reset', userId: user.id });
      return { kind: 'ok' };
    });
    if (outcome.kind === 'invalid') {
      throw new AppError('VALIDATION_FAILED', INVALID_CODE, {
        details: [{ path: 'code', code: 'invalid', message: INVALID_CODE }],
      });
    }
  }
}
