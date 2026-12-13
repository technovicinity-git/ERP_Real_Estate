// Portal invitations (P5b-12, 09 §1.1): the office invites a member; the link carries a
// single-use random token (stored as a keyed hash, valid 7 days) that sets the member's first
// password. A newer invitation replaces the older ones; accepting ends the user's sessions.
import { randomBytes } from 'node:crypto';

import { AppError } from '@nexus/contracts';
import { assertPasswordPolicy, hashPassword, hmacCode } from '@nexus/core-auth';
import { sessions, type Transaction, userInvitations, users } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { AuthService, RequestMeta } from './service.js';

const PURPOSE = 'portal-invite';
/** How long an invitation link works. */
export const INVITATION_DAYS = 7;
const INVALID =
  'This invitation has expired or was already used. Ask the office to send a new one.';

export class InvitationService {
  constructor(private readonly auth: AuthService) {}

  private hash(token: string) {
    return hmacCode(this.auth.config.secretKey, PURPOSE, token);
  }

  /** A new invitation for the user (older open ones stop working). Runs in the caller's tx. */
  async issue(
    tx: Transaction,
    input: { tenantId: string; userId: string; createdBy: string | null },
  ) {
    const now = this.auth.now();
    await tx
      .update(userInvitations)
      .set({ usedAt: now })
      .where(and(eq(userInvitations.userId, input.userId), isNull(userInvitations.usedAt)));
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(now.getTime() + INVITATION_DAYS * 24 * 60 * 60_000);
    await tx.insert(userInvitations).values({
      tenantId: input.tenantId,
      userId: input.userId,
      tokenHash: this.hash(token),
      expiresAt,
      createdBy: input.createdBy,
    });
    return { token, expiresAt };
  }

  /** The open invitation of a user, if any (office screen). */
  async openOf(tx: Transaction, userId: string) {
    const [row] = await tx
      .select({ expiresAt: userInvitations.expiresAt })
      .from(userInvitations)
      .where(and(eq(userInvitations.userId, userId), isNull(userInvitations.usedAt)));
    return row && row.expiresAt.getTime() > this.auth.now().getTime() ? row.expiresAt : null;
  }

  /** Sets the first password from the link; returns the username to sign in with. */
  async accept(input: { token: string; password: string }, meta: RequestMeta) {
    assertPasswordPolicy(input.password, 'password');
    const outcome = await this.auth.inTenant(async (tx, tenantId) => {
      const now = this.auth.now();
      const [row] = await tx
        .select()
        .from(userInvitations)
        .where(eq(userInvitations.tokenHash, this.hash(input.token)))
        .for('update');
      if (!row || row.usedAt || row.expiresAt.getTime() <= now.getTime()) return null;
      const [user] = await tx
        .select({
          id: users.id,
          username: users.username,
          status: users.status,
          deletedAt: users.deletedAt,
        })
        .from(users)
        .where(eq(users.id, row.userId))
        .for('update');
      if (!user || user.deletedAt || user.status !== 'active') return null;
      await tx
        .update(users)
        .set({
          passwordHash: await hashPassword(input.password),
          mustChangePassword: false,
          passwordChangedAt: now,
          failedLoginCount: 0,
          lockedUntil: null,
          updatedAt: now,
          updatedBy: user.id,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, user.id));
      await tx.update(userInvitations).set({ usedAt: now }).where(eq(userInvitations.id, row.id));
      await tx
        .update(sessions)
        .set({ revokedAt: now, revokedReason: 'password_reset' })
        .where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
      await this.auth.audit(tx, tenantId, meta, {
        action: 'password_change',
        userId: user.id,
        after: { event: 'invitation_accepted' },
      });
      return { username: user.username };
    });
    if (!outcome)
      throw new AppError('VALIDATION_FAILED', INVALID, {
        details: [{ path: 'token', code: 'invalid', message: INVALID }],
      });
    return outcome;
  }
}
