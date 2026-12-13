// User administration (docs/08-MODULES/core-admin.md "Users", 09 §2.5, P1-04b): create a user
// with a temporary password, edit, activate/deactivate, unlock, revoke sessions, company
// access. Every write: one transaction (RLS), an audit row, field access checked on the fields
// being written (09 §2.4). Guardrails: no deactivating yourself or the last active Super Admin.
import {
  AppError,
  type CreateUserRequest,
  type SetUserCompaniesRequest,
  type UpdateUserRequest,
} from '@nexus/contracts';
import {
  assertPasswordPolicy,
  assertWritable,
  type EffectivePermissions,
  fieldAccess,
  hashPassword,
} from '@nexus/core-auth';
import {
  auditLog,
  branches,
  companies,
  type Database,
  roles,
  sessions,
  type Transaction,
  userCompanyAccess,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import type { RequestMeta } from '../auth/service.js';
import type { PermissionService } from '../rbac/permission-service.js';
import { USER_ENTITY } from './queries.js';

export interface AdminActor {
  tenantId: string;
  userId: string;
  sessionId: string;
  access: EffectivePermissions;
  meta: RequestMeta;
}

const UNIQUE_VIOLATION = '23505';

function pgCode(error: unknown): string | undefined {
  const e = error as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}

export class UserAdminService {
  constructor(
    private readonly db: Database,
    private readonly permissions: PermissionService,
    private readonly now: () => Date = () => new Date(),
    /** Licensed named users (05 §3.3); unlimited when absent (dev mode, tests). */
    private readonly userLimit: () => number = () => Number.POSITIVE_INFINITY,
  ) {}

  /** Blocks one more active user beyond the license (402 LIMIT_REACHED). */
  private async assertUserLimit(tx: Transaction): Promise<void> {
    const limit = this.userLimit();
    if (!Number.isFinite(limit)) return;
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.status, 'active'), isNull(users.deletedAt)));
    if ((row?.n ?? 0) >= limit) {
      throw new AppError('LIMIT_REACHED', `The license allows ${limit} active users`, {
        details: [{ path: 'status', code: 'named_users', message: String(limit) }],
      });
    }
  }

  private async write<T>(
    actor: AdminActor,
    action: 'create' | 'update',
    recordId: string | null,
    fn: (
      tx: Transaction,
    ) => Promise<{ result: T; recordId: string; before: unknown; after: unknown }>,
  ): Promise<T> {
    try {
      return await withTenant({ db: this.db, tenantId: actor.tenantId }, async (tx) => {
        const done = await fn(tx);
        await tx.insert(auditLog).values({
          tenantId: actor.tenantId,
          userId: actor.userId,
          action,
          entity: 'user',
          recordId: done.recordId ?? recordId,
          before: done.before ?? null,
          after: done.after ?? null,
          ip: actor.meta.ip,
          userAgent: actor.meta.userAgent?.slice(0, 512) ?? null,
          requestId: actor.meta.requestId,
          at: this.now(),
        });
        return done.result;
      });
    } catch (error) {
      if (pgCode(error) === UNIQUE_VIOLATION) {
        throw new AppError('DUPLICATE', 'Another user already has this username or e-mail', {
          details: [{ path: 'username', code: 'duplicate', message: 'Already in use' }],
        });
      }
      throw error;
    }
  }

  /** The fields of `core.user` this admin may write (09 §2.4). */
  private checkFields(actor: AdminActor, input: Record<string, unknown>): void {
    assertWritable(input, fieldAccess(actor.access, USER_ENTITY));
  }

  private async lockedRow(tx: Transaction, userId: string) {
    const [row] = await tx
      .select()
      .from(users)
      .where(and(eq(users.id, userId), isNull(users.deletedAt)))
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 'User not found');
    return row;
  }

  async create(actor: AdminActor, input: CreateUserRequest): Promise<string> {
    this.checkFields(actor, {
      username: input.username,
      full_name: input.fullName,
      ...(input.email !== undefined ? { email: input.email } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
    });
    assertPasswordPolicy(input.password, 'password');
    const passwordHash = await hashPassword(input.password);
    return this.write(actor, 'create', null, async (tx) => {
      await this.assertUserLimit(tx);
      const known = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(and(inArray(companies.id, input.companyIds), isNull(companies.deletedAt)));
      if (known.length !== new Set(input.companyIds).size) {
        throw new AppError('VALIDATION_FAILED', 'Unknown company', {
          details: [{ path: 'companyIds', code: 'unknown', message: 'Unknown company' }],
        });
      }
      const [row] = await tx
        .insert(users)
        .values({
          tenantId: actor.tenantId,
          username: input.username,
          fullName: input.fullName,
          email: input.email ?? null,
          phone: input.phone ?? null,
          passwordHash,
          locale: input.locale,
          mustChangePassword: true,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning({ id: users.id });
      const id = row!.id;
      await tx.insert(userCompanyAccess).values(
        [...new Set(input.companyIds)].map((companyId) => ({
          tenantId: actor.tenantId,
          userId: id,
          companyId,
          isDefault: companyId === input.defaultCompanyId,
          createdBy: actor.userId,
        })),
      );
      // Never audit the password.
      const safe = {
        username: input.username,
        fullName: input.fullName,
        email: input.email ?? null,
        phone: input.phone ?? null,
        companyIds: input.companyIds,
        defaultCompanyId: input.defaultCompanyId,
        locale: input.locale,
      };
      return { result: id, recordId: id, before: null, after: safe };
    });
  }

  async update(actor: AdminActor, userId: string, patch: UpdateUserRequest): Promise<void> {
    this.checkFields(actor, {
      ...(patch.fullName !== undefined ? { full_name: patch.fullName } : {}),
      ...(patch.email !== undefined ? { email: patch.email } : {}),
      ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
    });
    if (patch.status === 'inactive' && userId === actor.userId) {
      throw new AppError(
        'INVALID_STATE',
        'You can’t deactivate yourself; ask another administrator',
        { details: [{ path: 'status', code: 'self_protection', message: 'Not on yourself' }] },
      );
    }
    await this.write(actor, 'update', userId, async (tx) => {
      const before = await this.lockedRow(tx, userId);
      if (patch.status === 'inactive' && before.status === 'active') {
        await this.assertNotLastSuperAdmin(tx, userId);
      }
      if (patch.status === 'active' && before.status !== 'active') await this.assertUserLimit(tx);
      await tx
        .update(users)
        .set({
          ...(patch.fullName !== undefined ? { fullName: patch.fullName } : {}),
          ...(patch.email !== undefined ? { email: patch.email } : {}),
          ...(patch.phone !== undefined ? { phone: patch.phone } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: sql`${users.version} + 1`,
        })
        .where(eq(users.id, userId));
      if (patch.status === 'inactive') await this.endSessions(tx, userId, null);
      return {
        result: undefined,
        recordId: userId,
        before: {
          fullName: before.fullName,
          email: before.email,
          phone: before.phone,
          status: before.status,
        },
        after: patch,
      };
    });
    await this.permissions.invalidate(actor.tenantId);
  }

  /** Clears a temporary lockout and the administrator's lock (09 §1). */
  async unlock(actor: AdminActor, userId: string): Promise<void> {
    this.checkFields(actor, { status: 'active' });
    await this.write(actor, 'update', userId, async (tx) => {
      const before = await this.lockedRow(tx, userId);
      await tx
        .update(users)
        .set({
          failedLoginCount: 0,
          lockedUntil: null,
          ...(before.status === 'locked' ? { status: 'active' as const } : {}),
          updatedAt: this.now(),
          updatedBy: actor.userId,
        })
        .where(eq(users.id, userId));
      return {
        result: undefined,
        recordId: userId,
        before: { status: before.status, lockedUntil: before.lockedUntil?.toISOString() ?? null },
        after: { unlocked: true },
      };
    });
  }

  /** Signs the user out everywhere (the administrator's own current session excepted). */
  async revokeSessions(actor: AdminActor, userId: string): Promise<number> {
    return this.write(actor, 'update', userId, async (tx) => {
      await this.lockedRow(tx, userId);
      const count = await this.endSessions(tx, userId, actor.sessionId);
      return { result: count, recordId: userId, before: null, after: { sessionsRevoked: count } };
    });
  }

  private async endSessions(tx: Transaction, userId: string, except: string | null) {
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: this.now(), revokedReason: 'admin' })
      .where(
        and(
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          except ? ne(sessions.id, except) : undefined,
        ),
      )
      .returning({ id: sessions.id });
    return revoked.length;
  }

  /** Replaces the companies the user may work in, and which is the default. */
  async setCompanies(
    actor: AdminActor,
    userId: string,
    input: SetUserCompaniesRequest,
  ): Promise<void> {
    await this.write(actor, 'update', userId, async (tx) => {
      await this.lockedRow(tx, userId);
      const ids = [...new Set(input.companies.map((c) => c.companyId))];
      const known = await tx
        .select({ id: companies.id })
        .from(companies)
        .where(and(inArray(companies.id, ids), isNull(companies.deletedAt)));
      if (known.length !== ids.length) {
        throw new AppError('VALIDATION_FAILED', 'Unknown company', {
          details: [{ path: 'companies', code: 'unknown', message: 'Unknown company' }],
        });
      }
      // Branch access (09 §2.5): each listed branch must be an active branch of its company.
      const branchIds = [...new Set(input.companies.flatMap((c) => c.branchIds ?? []))];
      if (branchIds.length) {
        const found = await tx
          .select({ id: branches.id, companyId: branches.companyId })
          .from(branches)
          .where(
            and(
              inArray(branches.id, branchIds),
              isNull(branches.deletedAt),
              eq(branches.active, true),
            ),
          );
        input.companies.forEach((c, i) => {
          for (const b of c.branchIds ?? []) {
            if (!found.some((f) => f.id === b && f.companyId === c.companyId)) {
              throw new AppError('VALIDATION_FAILED', 'A branch doesn’t belong to its company', {
                details: [
                  {
                    path: `companies[${i}].branchIds`,
                    code: 'unknown',
                    message: 'Unknown branch for this company',
                  },
                ],
              });
            }
          }
        });
      }
      const before = await tx
        .select()
        .from(userCompanyAccess)
        .where(eq(userCompanyAccess.userId, userId));
      await tx.delete(userCompanyAccess).where(eq(userCompanyAccess.userId, userId));
      await tx.insert(userCompanyAccess).values(
        input.companies.map((c) => ({
          tenantId: actor.tenantId,
          userId,
          companyId: c.companyId,
          isDefault: c.isDefault,
          // null = all branches; not sent = keep what the company had.
          branchIds:
            c.branchIds !== undefined
              ? c.branchIds
              : (before.find((b) => b.companyId === c.companyId)?.branchIds ?? null),
          createdBy: actor.userId,
        })),
      );
      return {
        result: undefined,
        recordId: userId,
        before: before.map((b) => ({
          companyId: b.companyId,
          isDefault: b.isDefault,
          branchIds: b.branchIds,
        })),
        after: input.companies,
      };
    });
    await this.permissions.invalidate(actor.tenantId);
  }

  /** Audits a download of access data (09 §6: exports are logged). */
  async auditExport(
    actor: AdminActor,
    recordId: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await withTenant({ db: this.db, tenantId: actor.tenantId }, async (tx) => {
      await tx.insert(auditLog).values({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'export',
        entity: 'role_export',
        recordId,
        after,
        ip: actor.meta.ip,
        userAgent: actor.meta.userAgent?.slice(0, 512) ?? null,
        requestId: actor.meta.requestId,
        at: this.now(),
      });
    });
  }

  private async assertNotLastSuperAdmin(tx: Transaction, userId: string): Promise<void> {
    const holds = await tx
      .select({ id: userRoles.id })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(userRoles.userId, userId), eq(roles.isSuperAdmin, true)))
      .limit(1);
    if (!holds.length) return;
    const others = await tx
      .select({ id: users.id })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(
        and(
          eq(roles.isSuperAdmin, true),
          ne(users.id, userId),
          eq(users.status, 'active'),
          isNull(users.deletedAt),
        ),
      )
      .limit(1);
    if (!others.length) {
      throw new AppError(
        'INVALID_STATE',
        'This is the last active Super Admin; assign another first',
        {
          details: [
            { path: 'roleId', code: 'last_super_admin', message: 'Last active Super Admin' },
          ],
        },
      );
    }
  }
}
