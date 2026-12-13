// "View as user" (docs/09 §2.6 #8, P1-04c): an administrator checks what someone else sees.
// The administrator's own session reads as that user — their menus, companies, records and
// field masking — and every write, export and print is refused. Start and end are audited.
//
// It never reveals more than the administrator may see: they must cover the user's access in
// every company they share (`isCoveredBy`), checked at start and again on every request.
import { AppError, type ErrorDetail } from '@nexus/contracts';
import { isCoveredBy } from '@nexus/core-auth';
import { auditLog, sessions, userCompanyAccess, users } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { PermissionService } from '../rbac/permission-service.js';
import type { AuthService, AuthSession, RequestMeta } from './service.js';

export class ViewAsService {
  constructor(
    private readonly auth: AuthService,
    private readonly permissions: PermissionService,
  ) {}

  /** Starts viewing as `targetUserId`; the session must be the administrator's own. */
  async start(session: AuthSession, targetUserId: string, meta: RequestMeta): Promise<void> {
    if (session.viewAs) {
      throw new AppError('INVALID_STATE', 'Stop viewing as the other user first');
    }
    if (targetUserId === session.userId) {
      throw new AppError('INVALID_STATE', 'You can’t view as yourself', {
        details: [{ path: 'userId', code: 'self_protection', message: 'Not yourself' }],
      });
    }
    const tenantId = await this.auth.tenant();
    const target = await this.auth.inTenant(async (tx) => {
      const [user] = await tx
        .select({ id: users.id, status: users.status, deletedAt: users.deletedAt })
        .from(users)
        .where(eq(users.id, targetUserId));
      if (!user || user.deletedAt) throw new AppError('NOT_FOUND', 'User not found');
      if (user.status !== 'active') {
        throw new AppError('INVALID_STATE', 'Only active users can be viewed as', {
          details: [{ path: 'userId', code: 'inactive', message: 'The user isn’t active' }],
        });
      }
      const companies = await tx
        .select({ companyId: userCompanyAccess.companyId })
        .from(userCompanyAccess)
        .where(eq(userCompanyAccess.userId, targetUserId));
      return { id: user.id, companies: companies.map((c) => c.companyId) };
    });
    const mine = new Set(session.companies.map((c) => c.companyId));
    const shared = target.companies.filter((c) => mine.has(c));
    if (!shared.length) {
      throw new AppError('FORBIDDEN', 'You don’t share a company with this user', {
        details: [{ path: 'userId', code: 'no_shared_company', message: 'No shared company' }],
      });
    }
    // Every shared company: the administrator must hold at least the user's access there.
    const missing = new Set<string>();
    for (const companyId of shared) {
      const [theirs, own] = await Promise.all([
        this.permissions.forUser(tenantId, targetUserId, companyId),
        this.permissions.forUser(tenantId, session.userId, companyId),
      ]);
      for (const key of isCoveredBy(theirs, own).missing) missing.add(key);
    }
    if (missing.size) {
      const details: ErrorDetail[] = [...missing].slice(0, 50).map((key) => ({
        path: 'userId',
        code: 'view_as_wider',
        message: key,
      }));
      throw new AppError(
        'FORBIDDEN',
        'This user has access you don’t have, so you can’t view as them',
        { details },
      );
    }

    const now = this.auth.now();
    const expiresAt = new Date(now.getTime() + this.auth.config.viewAsMinutes * 60_000);
    await this.auth.inTenant(async (tx) => {
      await tx
        .update(sessions)
        .set({ viewAsUserId: target.id, viewAsStartedAt: now, viewAsExpiresAt: expiresAt })
        .where(and(eq(sessions.id, session.sessionId), isNull(sessions.revokedAt)));
      await tx.insert(auditLog).values({
        tenantId,
        userId: session.userId,
        action: 'view_as',
        entity: 'user',
        recordId: target.id,
        after: { event: 'start', companies: shared, expiresAt: expiresAt.toISOString() },
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        requestId: meta.requestId,
        at: now,
      });
    });
  }

  /** Ends view-as (no-op when not viewing as anyone). */
  async stop(session: AuthSession, meta: RequestMeta): Promise<void> {
    if (!session.viewAs) return;
    const targetId = session.viewAs.userId;
    const startedAt = session.viewAs.startedAt;
    const tenantId = await this.auth.tenant();
    await this.auth.inTenant(async (tx) => {
      await tx
        .update(sessions)
        .set({ viewAsUserId: null, viewAsStartedAt: null, viewAsExpiresAt: null })
        .where(eq(sessions.id, session.sessionId));
      const now = this.auth.now();
      await tx.insert(auditLog).values({
        tenantId,
        userId: session.userId,
        action: 'view_as',
        entity: 'user',
        recordId: targetId,
        after: {
          event: 'stop',
          seconds: Math.round((now.getTime() - startedAt.getTime()) / 1000),
        },
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 512) ?? null,
        requestId: meta.requestId,
        at: now,
      });
    });
  }
}
