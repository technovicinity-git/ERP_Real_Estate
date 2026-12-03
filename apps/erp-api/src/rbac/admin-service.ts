// Writes to the authorization data (docs/09 §2.2–2.7). Every write: one transaction as the app
// role (RLS), an `rbac_change` audit row with before/after, then — after commit — the cache is
// invalidated on every API instance. Guardrails: system roles (Super Admin) can't be edited or
// deleted; the last active Super Admin can't be removed; vendor-locked or unknown permission
// keys can't be granted; scope `self` is only for portal permissions and vice versa.
//
// HTTP routes and the Access Control UI come with P1-04b; they check `core.role.*` /
// `core.rbac.*` permissions before calling this service.
import {
  AppError,
  type DataScope,
  type FieldAccessLevel,
  type Label,
  MoneyString,
  type SodWarning,
} from '@nexus/contracts';
import type { TimeWindow } from '@nexus/core-auth';
import type { PermissionCatalog } from '@nexus/core-metadata';
import {
  auditLog,
  type Database,
  delegations,
  roleFieldAccess,
  rolePermissions,
  roles,
  sodRules,
  type Transaction,
  userDataAssignments,
  userPermissionOverrides,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, isNull, ne, or, sql } from 'drizzle-orm';

import type { RequestMeta } from '../auth/service.js';
import type { PermissionService } from './permission-service.js';
import { enforceSod, findSodConflicts, type SodRuleView } from './sod.js';

export interface Actor {
  tenantId: string;
  userId: string;
  meta?: RequestMeta;
}

export interface GrantInput {
  key: string;
  scope: DataScope;
  conditions?: unknown;
  amountLimit?: string | null;
  timeWindow?: TimeWindow | null;
}

export interface FieldRuleInput {
  entity: string;
  field: string;
  access: FieldAccessLevel;
}

const ROLE_KEY = /^[a-z][a-z0-9_]{1,63}$/;

function invalid(path: string, message: string): AppError {
  return new AppError('VALIDATION_FAILED', message, {
    details: [{ path, code: 'invalid', message }],
  });
}

export class RbacAdminService {
  constructor(
    private readonly db: Database,
    private readonly permissions: PermissionService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private get catalog(): PermissionCatalog {
    return this.permissions.catalog;
  }

  /** Runs a write, audits it, and invalidates cached permissions after commit. */
  private async write<T>(
    actor: Actor,
    entity: string,
    fn: (
      tx: Transaction,
    ) => Promise<{ result: T; recordId: string; before: unknown; after: unknown }>,
  ): Promise<T> {
    const out = await withTenant({ db: this.db, tenantId: actor.tenantId }, async (tx) => {
      const done = await fn(tx);
      await tx.insert(auditLog).values({
        tenantId: actor.tenantId,
        userId: actor.userId,
        action: 'rbac_change',
        entity,
        recordId: done.recordId,
        before: done.before ?? null,
        after: done.after ?? null,
        ip: actor.meta?.ip ?? null,
        userAgent: actor.meta?.userAgent?.slice(0, 512) ?? null,
        requestId: actor.meta?.requestId ?? null,
        at: this.now(),
      });
      return done.result;
    });
    await this.permissions.invalidate(actor.tenantId);
    return out;
  }

  private async editableRole(tx: Transaction, roleId: string) {
    const [role] = await tx
      .select()
      .from(roles)
      .where(and(eq(roles.id, roleId), isNull(roles.deletedAt)))
      .for('update');
    if (!role) throw new AppError('NOT_FOUND', 'Role not found');
    if (role.isSystem) {
      throw new AppError(
        'INVALID_STATE',
        'System roles can’t be changed (Super Admin has every permission)',
      );
    }
    return role;
  }

  /** Checks one grant against the catalog (09 §2.1–2.3). */
  private checkGrant(grant: GrantInput, path: string): void {
    const entry = this.catalog.get(grant.key);
    if (!entry) throw invalid(`${path}.key`, `Unknown or disabled permission "${grant.key}"`);
    if (entry.vendorLocked) {
      throw invalid(`${path}.key`, `"${grant.key}" is reserved for the vendor`);
    }
    if (entry.portal !== (grant.scope === 'self')) {
      throw invalid(
        `${path}.scope`,
        entry.portal
          ? `Portal permission "${grant.key}" needs scope "self"`
          : `Scope "self" is only for member-portal permissions`,
      );
    }
    if (grant.amountLimit != null) {
      if (!entry.supportsLimit)
        throw invalid(`${path}.amountLimit`, `"${grant.key}" has no amount limit`);
      if (!MoneyString.safeParse(grant.amountLimit).success) {
        throw invalid(
          `${path}.amountLimit`,
          'Amount limit must be a money amount, e.g. "200000.00"',
        );
      }
    }
  }

  private async sodRules(tx: Transaction): Promise<SodRuleView[]> {
    return tx
      .select({
        id: sodRules.id,
        name: sodRules.name,
        permissionA: sodRules.permissionA,
        permissionB: sodRules.permissionB,
        mode: sodRules.mode,
        active: sodRules.active,
      })
      .from(sodRules)
      .where(eq(sodRules.active, true));
  }

  /**
   * Every permission key the user would hold in `companyId` (null = any company): their roles
   * assigned there or everywhere, plus allow overrides, plus `extra`.
   */
  private async userKeys(
    tx: Transaction,
    userId: string,
    companyId: string | null,
    extra: string[] = [],
  ): Promise<Set<string>> {
    const assigned = await tx
      .select({ key: rolePermissions.permissionKey })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, roles.id))
      .where(
        and(
          eq(userRoles.userId, userId),
          eq(roles.active, true),
          isNull(roles.deletedAt),
          companyId === null
            ? undefined
            : or(isNull(userRoles.companyId), eq(userRoles.companyId, companyId)),
        ),
      );
    const allowed = await tx
      .select({ key: userPermissionOverrides.permissionKey })
      .from(userPermissionOverrides)
      .where(
        and(
          eq(userPermissionOverrides.userId, userId),
          eq(userPermissionOverrides.effect, 'allow'),
        ),
      );
    return new Set([...assigned.map((a) => a.key), ...allowed.map((a) => a.key), ...extra]);
  }

  private static selfProtect(actor: Actor, userId: string, what: string): void {
    if (actor.userId === userId) {
      throw new AppError('INVALID_STATE', `You can’t ${what} yourself; ask another administrator`, {
        details: [{ path: 'userId', code: 'self_protection', message: 'Not on yourself' }],
      });
    }
  }

  // ----------------------------------------------------------------- roles

  async createRole(
    actor: Actor,
    input: { key: string; name: Label; description?: string },
  ): Promise<string> {
    if (!ROLE_KEY.test(input.key)) throw invalid('key', 'Use lower-case letters, digits and _');
    return this.write(actor, 'role', async (tx) => {
      const [existing] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.key, input.key), isNull(roles.deletedAt)));
      if (existing) throw new AppError('DUPLICATE', `A role "${input.key}" already exists`);
      const [row] = await tx
        .insert(roles)
        .values({
          tenantId: actor.tenantId,
          key: input.key,
          name: input.name,
          description: input.description ?? null,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning({ id: roles.id });
      return { result: row!.id, recordId: row!.id, before: null, after: input };
    });
  }

  /** A new role with the same permissions and field access (09 §2.2 "clone"). */
  async cloneRole(
    actor: Actor,
    sourceRoleId: string,
    input: { key: string; name: Label },
  ): Promise<string> {
    if (!ROLE_KEY.test(input.key)) throw invalid('key', 'Use lower-case letters, digits and _');
    return this.write(actor, 'role', async (tx) => {
      const [source] = await tx.select().from(roles).where(eq(roles.id, sourceRoleId));
      if (!source || source.deletedAt) throw new AppError('NOT_FOUND', 'Role not found');
      if (source.isSuperAdmin) {
        throw new AppError('INVALID_STATE', 'Super Admin can’t be cloned; assign it instead');
      }
      const [row] = await tx
        .insert(roles)
        .values({
          tenantId: actor.tenantId,
          key: input.key,
          name: input.name,
          description: source.description,
          createdBy: actor.userId,
          updatedBy: actor.userId,
        })
        .returning({ id: roles.id });
      const id = row!.id;
      const perms = await tx
        .select()
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, sourceRoleId));
      if (perms.length) {
        await tx.insert(rolePermissions).values(
          perms.map((p) => ({
            tenantId: actor.tenantId,
            roleId: id,
            permissionKey: p.permissionKey,
            scope: p.scope,
            conditions: p.conditions,
            amountLimit: p.amountLimit,
            timeWindow: p.timeWindow,
            createdBy: actor.userId,
          })),
        );
      }
      const fields = await tx
        .select()
        .from(roleFieldAccess)
        .where(eq(roleFieldAccess.roleId, sourceRoleId));
      if (fields.length) {
        await tx.insert(roleFieldAccess).values(
          fields.map((f) => ({
            tenantId: actor.tenantId,
            roleId: id,
            entity: f.entity,
            field: f.field,
            access: f.access,
            createdBy: actor.userId,
          })),
        );
      }
      return { result: id, recordId: id, before: { clonedFrom: sourceRoleId }, after: input };
    });
  }

  async updateRole(
    actor: Actor,
    roleId: string,
    patch: { name?: Label; description?: string | null; active?: boolean },
  ): Promise<void> {
    await this.write(actor, 'role', async (tx) => {
      const role = await this.editableRole(tx, roleId);
      await tx
        .update(roles)
        .set({
          ...(patch.name ? { name: patch.name } : {}),
          ...(patch.description !== undefined ? { description: patch.description } : {}),
          ...(patch.active !== undefined ? { active: patch.active } : {}),
          clientModified: true,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: sql`${roles.version} + 1`,
        })
        .where(eq(roles.id, roleId));
      return {
        result: undefined,
        recordId: roleId,
        before: { name: role.name, description: role.description, active: role.active },
        after: patch,
      };
    });
  }

  /** Soft-deletes a role nobody holds (09 §2.2 "delete if unused"). */
  async deleteRole(actor: Actor, roleId: string): Promise<void> {
    await this.write(actor, 'role', async (tx) => {
      const role = await this.editableRole(tx, roleId);
      const [used] = await tx
        .select({ id: userRoles.id })
        .from(userRoles)
        .where(eq(userRoles.roleId, roleId))
        .limit(1);
      if (used)
        throw new AppError('INVALID_STATE', 'The role is assigned to users; unassign it first');
      await tx
        .update(roles)
        .set({ deletedAt: this.now(), updatedAt: this.now(), updatedBy: actor.userId })
        .where(eq(roles.id, roleId));
      return { result: undefined, recordId: roleId, before: { key: role.key }, after: null };
    });
  }

  /** Replaces everything the role grants. */
  async setRolePermissions(
    actor: Actor,
    roleId: string,
    grants: GrantInput[],
  ): Promise<SodWarning[]> {
    grants.forEach((g, i) => this.checkGrant(g, `grants[${i}]`));
    const keys = new Set(grants.map((g) => g.key));
    if (keys.size !== grants.length) throw invalid('grants', 'A permission is listed twice');
    return this.write(actor, 'role_permissions', async (tx) => {
      await this.editableRole(tx, roleId);
      // The role on its own must not hold a forbidden pair (09 §2.7)…
      const warnings = enforceSod(findSodConflicts(keys, await this.sodRules(tx)), 'grants');
      // …nor may any holder end up with one through this role plus their others.
      const holders = await tx
        .select({ userId: userRoles.userId, companyId: userRoles.companyId })
        .from(userRoles)
        .where(eq(userRoles.roleId, roleId));
      const rules = await this.sodRules(tx);
      for (const holder of holders) {
        const others = await this.userKeys(tx, holder.userId, holder.companyId);
        const current = await tx
          .select({ key: rolePermissions.permissionKey })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, roleId));
        for (const c of current) others.delete(c.key);
        for (const k of keys) others.add(k);
        warnings.push(...enforceSod(findSodConflicts(others, rules), 'grants'));
      }
      const before = await tx
        .select()
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId));
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      if (grants.length) {
        await tx.insert(rolePermissions).values(
          grants.map((g) => ({
            tenantId: actor.tenantId,
            roleId,
            permissionKey: g.key,
            scope: g.scope,
            conditions: g.conditions ?? null,
            amountLimit: g.amountLimit ?? null,
            timeWindow: g.timeWindow ?? null,
            createdBy: actor.userId,
          })),
        );
      }
      await tx
        .update(roles)
        .set({ clientModified: true, updatedAt: this.now(), updatedBy: actor.userId })
        .where(eq(roles.id, roleId));
      return {
        result: uniqueWarnings(warnings),
        recordId: roleId,
        before: before.map((p) => ({
          key: p.permissionKey,
          scope: p.scope,
          amountLimit: p.amountLimit,
        })),
        after: grants,
      };
    });
  }

  /** Replaces the role's field rules (09 §2.4). */
  async setRoleFieldAccess(actor: Actor, roleId: string, rules: FieldRuleInput[]): Promise<void> {
    await this.write(actor, 'role_field_access', async (tx) => {
      await this.editableRole(tx, roleId);
      const before = await tx
        .select()
        .from(roleFieldAccess)
        .where(eq(roleFieldAccess.roleId, roleId));
      await tx.delete(roleFieldAccess).where(eq(roleFieldAccess.roleId, roleId));
      if (rules.length) {
        await tx
          .insert(roleFieldAccess)
          .values(
            rules.map((r) => ({ tenantId: actor.tenantId, roleId, ...r, createdBy: actor.userId })),
          );
      }
      return {
        result: undefined,
        recordId: roleId,
        before: before.map(({ entity, field, access }) => ({ entity, field, access })),
        after: rules,
      };
    });
  }

  // --------------------------------------------------------- user roles

  /** Gives a user a role in one company, or in all (companyId null) — 09 §2.5. */
  async assignRole(
    actor: Actor,
    userId: string,
    roleId: string,
    companyId: string | null,
  ): Promise<SodWarning[]> {
    return this.write(actor, 'user_roles', async (tx) => {
      const [role] = await tx
        .select({ id: roles.id, active: roles.active })
        .from(roles)
        .where(and(eq(roles.id, roleId), isNull(roles.deletedAt)));
      if (!role) throw new AppError('NOT_FOUND', 'Role not found');
      const roleKeys = await tx
        .select({ key: rolePermissions.permissionKey })
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId));
      const keys = await this.userKeys(
        tx,
        userId,
        companyId,
        roleKeys.map((r) => r.key),
      );
      const warnings = enforceSod(findSodConflicts(keys, await this.sodRules(tx)), 'roleId');
      await tx
        .insert(userRoles)
        .values({ tenantId: actor.tenantId, userId, roleId, companyId, createdBy: actor.userId })
        .onConflictDoNothing();
      return { result: warnings, recordId: userId, before: null, after: { roleId, companyId } };
    });
  }

  async unassignRole(actor: Actor, userId: string, roleId: string, companyId: string | null) {
    RbacAdminService.selfProtect(actor, userId, 'remove roles from');
    await this.write(actor, 'user_roles', async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId));
      if (role?.isSuperAdmin) {
        // 09 §2.7: at least one active Super Admin always remains.
        const others = await tx
          .select({ id: userRoles.id })
          .from(userRoles)
          .innerJoin(users, eq(users.id, userRoles.userId))
          .where(
            and(
              eq(userRoles.roleId, roleId),
              ne(userRoles.userId, userId),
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
      const removed = await tx
        .delete(userRoles)
        .where(
          and(
            eq(userRoles.userId, userId),
            eq(userRoles.roleId, roleId),
            companyId === null ? isNull(userRoles.companyId) : eq(userRoles.companyId, companyId),
          ),
        )
        .returning({ id: userRoles.id });
      if (!removed.length) throw new AppError('NOT_FOUND', 'The user doesn’t have this role there');
      return { result: undefined, recordId: userId, before: { roleId, companyId }, after: null };
    });
  }

  // ------------------------------------------------ assignments, overrides

  /** Replaces the user's assignments of one kind (projects for scope `project`, 09 §2.5). */
  async setDataAssignments(
    actor: Actor,
    userId: string,
    kind: 'project' | 'warehouse' | 'department',
    refIds: string[],
  ): Promise<void> {
    await this.write(actor, 'user_data_assignments', async (tx) => {
      const before = await tx
        .select({ refId: userDataAssignments.refId })
        .from(userDataAssignments)
        .where(and(eq(userDataAssignments.userId, userId), eq(userDataAssignments.kind, kind)));
      await tx
        .delete(userDataAssignments)
        .where(and(eq(userDataAssignments.userId, userId), eq(userDataAssignments.kind, kind)));
      const unique = [...new Set(refIds)];
      if (unique.length) {
        await tx.insert(userDataAssignments).values(
          unique.map((refId) => ({
            tenantId: actor.tenantId,
            userId,
            kind,
            refId,
            createdBy: actor.userId,
          })),
        );
      }
      return {
        result: undefined,
        recordId: userId,
        before: { kind, refIds: before.map((b) => b.refId) },
        after: { kind, refIds: unique },
      };
    });
  }

  /** Grants or denies one permission to one user (09 §2.5); replaces an earlier override. */
  async setOverride(
    actor: Actor,
    userId: string,
    input: {
      key: string;
      effect: 'allow' | 'deny';
      scope?: DataScope;
      amountLimit?: string | null;
      reason: string;
      expiresAt?: Date | null;
    },
  ): Promise<SodWarning[]> {
    if (!input.reason.trim()) throw invalid('reason', 'Give a reason');
    if (input.effect === 'deny') RbacAdminService.selfProtect(actor, userId, 'deny permissions to');
    if (input.effect === 'allow') {
      this.checkGrant(
        { key: input.key, scope: input.scope ?? 'company', amountLimit: input.amountLimit ?? null },
        'override',
      );
    } else if (!this.catalog.has(input.key)) {
      throw invalid('override.key', `Unknown or disabled permission "${input.key}"`);
    }
    return this.write(actor, 'user_permission_overrides', async (tx) => {
      const warnings =
        input.effect === 'allow'
          ? enforceSod(
              findSodConflicts(
                await this.userKeys(tx, userId, null, [input.key]),
                await this.sodRules(tx),
              ),
              'key',
            )
          : [];
      const [before] = await tx
        .select()
        .from(userPermissionOverrides)
        .where(
          and(
            eq(userPermissionOverrides.userId, userId),
            eq(userPermissionOverrides.permissionKey, input.key),
          ),
        );
      await tx
        .delete(userPermissionOverrides)
        .where(
          and(
            eq(userPermissionOverrides.userId, userId),
            eq(userPermissionOverrides.permissionKey, input.key),
          ),
        );
      await tx.insert(userPermissionOverrides).values({
        tenantId: actor.tenantId,
        userId,
        permissionKey: input.key,
        effect: input.effect,
        scope: input.effect === 'allow' ? (input.scope ?? 'company') : null,
        amountLimit: input.amountLimit ?? null,
        reason: input.reason.trim(),
        expiresAt: input.expiresAt ?? null,
        createdBy: actor.userId,
      });
      return {
        result: warnings,
        recordId: userId,
        before: before ? { key: before.permissionKey, effect: before.effect } : null,
        after: { ...input, expiresAt: input.expiresAt?.toISOString() ?? null },
      };
    });
  }

  async removeOverride(actor: Actor, userId: string, key: string): Promise<void> {
    await this.write(actor, 'user_permission_overrides', async (tx) => {
      const removed = await tx
        .delete(userPermissionOverrides)
        .where(
          and(
            eq(userPermissionOverrides.userId, userId),
            eq(userPermissionOverrides.permissionKey, key),
          ),
        )
        .returning({ effect: userPermissionOverrides.effect });
      if (!removed.length) throw new AppError('NOT_FOUND', 'No such override');
      return {
        result: undefined,
        recordId: userId,
        before: { key, effect: removed[0]!.effect },
        after: null,
      };
    });
  }

  // ------------------------------------------------------------ delegation

  async createDelegation(
    actor: Actor,
    input: {
      fromUserId: string;
      toUserId: string;
      kind: 'approvals' | 'roles';
      roleIds?: string[] | null;
      startsOn: string;
      endsOn: string;
      reason: string;
    },
  ): Promise<string> {
    if (input.fromUserId === input.toUserId) throw invalid('toUserId', 'Choose another person');
    if (input.endsOn < input.startsOn) throw invalid('endsOn', 'The end is before the start');
    if (!input.reason.trim()) throw invalid('reason', 'Give a reason');
    return this.write(actor, 'delegation', async (tx) => {
      const [row] = await tx
        .insert(delegations)
        .values({
          tenantId: actor.tenantId,
          fromUserId: input.fromUserId,
          toUserId: input.toUserId,
          kind: input.kind,
          roleIds: input.roleIds ?? null,
          startsOn: input.startsOn,
          endsOn: input.endsOn,
          reason: input.reason.trim(),
          createdBy: actor.userId,
        })
        .returning({ id: delegations.id });
      return { result: row!.id, recordId: row!.id, before: null, after: input };
    });
  }

  async revokeDelegation(actor: Actor, delegationId: string): Promise<void> {
    await this.write(actor, 'delegation', async (tx) => {
      const updated = await tx
        .update(delegations)
        .set({ revokedAt: this.now(), updatedAt: this.now(), updatedBy: actor.userId })
        .where(and(eq(delegations.id, delegationId), isNull(delegations.revokedAt)))
        .returning({ id: delegations.id });
      if (!updated.length)
        throw new AppError('NOT_FOUND', 'Delegation not found or already revoked');
      return { result: undefined, recordId: delegationId, before: null, after: { revoked: true } };
    });
  }

  // ------------------------------------------------------------------ SoD rules

  /** A conflicting pair (09 §2.7); stored sorted so (a, b) and (b, a) are the same rule. */
  async createSodRule(
    actor: Actor,
    input: {
      name: Label;
      permissionA: string;
      permissionB: string;
      mode: 'warn' | 'block';
    },
  ): Promise<string> {
    for (const [path, key] of [
      ['permissionA', input.permissionA],
      ['permissionB', input.permissionB],
    ] as const) {
      if (!this.catalog.has(key)) throw invalid(path, `Unknown or disabled permission "${key}"`);
    }
    if (input.permissionA === input.permissionB) {
      throw invalid('permissionB', 'Choose two different permissions');
    }
    const [a, b] = [input.permissionA, input.permissionB].sort() as [string, string];
    return this.write(actor, 'sod_rule', async (tx) => {
      const [dup] = await tx
        .select({ id: sodRules.id })
        .from(sodRules)
        .where(and(eq(sodRules.permissionA, a), eq(sodRules.permissionB, b)));
      if (dup) throw new AppError('DUPLICATE', 'A rule for these two permissions already exists');
      const [row] = await tx
        .insert(sodRules)
        .values({
          tenantId: actor.tenantId,
          name: input.name,
          permissionA: a,
          permissionB: b,
          mode: input.mode,
          createdBy: actor.userId,
        })
        .returning({ id: sodRules.id });
      return {
        result: row!.id,
        recordId: row!.id,
        before: null,
        after: { ...input, permissionA: a, permissionB: b },
      };
    });
  }

  async updateSodRule(
    actor: Actor,
    id: string,
    patch: { name?: Label; mode?: 'warn' | 'block'; active?: boolean },
  ): Promise<void> {
    await this.write(actor, 'sod_rule', async (tx) => {
      const [before] = await tx.select().from(sodRules).where(eq(sodRules.id, id)).for('update');
      if (!before) throw new AppError('NOT_FOUND', 'Rule not found');
      await tx
        .update(sodRules)
        .set({ ...patch, updatedAt: this.now(), updatedBy: actor.userId })
        .where(eq(sodRules.id, id));
      return {
        result: undefined,
        recordId: id,
        before: { name: before.name, mode: before.mode, active: before.active },
        after: patch,
      };
    });
  }

  async deleteSodRule(actor: Actor, id: string): Promise<void> {
    await this.write(actor, 'sod_rule', async (tx) => {
      const removed = await tx.delete(sodRules).where(eq(sodRules.id, id)).returning();
      if (!removed.length) throw new AppError('NOT_FOUND', 'Rule not found');
      const r = removed[0]!;
      return {
        result: undefined,
        recordId: id,
        before: { permissionA: r.permissionA, permissionB: r.permissionB, mode: r.mode },
        after: null,
      };
    });
  }
}

function uniqueWarnings(warnings: SodWarning[]): SodWarning[] {
  return [...new Map(warnings.map((w) => [w.ruleId, w])).values()];
}
