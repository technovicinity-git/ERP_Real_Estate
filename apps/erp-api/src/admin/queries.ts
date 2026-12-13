// Read models of the Access Control admin (docs/09 §2.6, 07 §4.6). Every query runs as the
// app role with the tenant set (RLS). The users list applies the caller's own row scope and
// field access for `core.user` — the first record screen that does (09 §2.3–2.4).
import type {
  AdminCatalogResponse,
  AdminUserDetail,
  AdminUserRow,
  CatalogPermission,
  EffectivePermissionsResponse,
  GrantSourceView,
  HistoryEntry,
  Label,
  RoleDetail,
  RoleSummary,
  ScopePredicate,
  SodRule,
  UserRoleAssignment,
  UsersListQuery,
  UsersListResponse,
} from '@nexus/contracts';
import {
  AppError,
  type AssignmentTarget,
  type DataAssignmentKind,
  DEFAULT_TIME_ZONE,
  type Delegation,
  type RbacChange,
  type RbacChangeStatus,
  toBusinessDate,
  type UserDataAssignmentsResponse,
} from '@nexus/contracts';
import {
  applyFieldAccess,
  type EffectivePermissions,
  type EntityFieldAccess,
  fieldAccess,
  fieldLevel,
  scopeFilter,
} from '@nexus/core-auth';
import {
  type CatalogEntry,
  type PermissionCatalog,
  RESOURCE_PERMISSION_KINDS,
} from '@nexus/core-metadata';
import {
  auditLog,
  branches,
  companies,
  type Database,
  delegations,
  rbacChangeLog,
  roleFieldAccess,
  rolePermissions,
  roles,
  sodRules,
  type Transaction,
  userCompanyAccess,
  userDataAssignments,
  userPermissionOverrides,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, asc, count, desc, eq, ilike, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';

import type { AssignmentTargetRegistry } from '../rbac/assignment-targets.js';
import type { PermissionService } from '../rbac/permission-service.js';

/** core.user fields as declared in the core_admin manifest → API property names. */
export const USER_FIELDS = {
  username: 'username',
  full_name: 'fullName',
  email: 'email',
  phone: 'phone',
  status: 'status',
  last_login_at: 'lastLoginAt',
  mfa_enabled: 'mfaEnabled',
} as const;
export const USER_ENTITY = 'core.user';

const iso = (d: Date) => d.toISOString();
const entityOf = (key: string) => key.slice(0, key.lastIndexOf('.'));
const actionOf = (key: string) => key.slice(key.lastIndexOf('.') + 1);
const isResource = (key: string) =>
  (RESOURCE_PERMISSION_KINDS as readonly string[]).includes(key.split('.')[0]!);

function toCatalogPermission(e: CatalogEntry): CatalogPermission {
  return {
    key: e.key,
    action: actionOf(e.key),
    label: e.label,
    risk: e.risk,
    supportsScope: e.supportsScope,
    supportsLimit: e.supportsLimit,
    portal: e.portal,
  };
}

/** The role editor's catalog: module → entity rows + resources; vendor-locked left out. */
export function catalogView(
  catalog: PermissionCatalog,
  moduleLabels: ReadonlyMap<string, Label>,
): AdminCatalogResponse {
  const modules = new Map<string, AdminCatalogResponse['modules'][number]>();
  for (const entry of catalog.entries) {
    if (entry.vendorLocked) continue;
    const mod =
      modules.get(entry.module) ??
      modules
        .set(entry.module, {
          key: entry.module,
          label: moduleLabels.get(entry.module) ?? { en: entry.module },
          entities: [],
          resources: [],
        })
        .get(entry.module)!;
    if (isResource(entry.key)) {
      mod.resources.push(toCatalogPermission(entry));
      continue;
    }
    const entity = entityOf(entry.key);
    let group = mod.entities.find((g) => g.key === entity);
    if (!group) {
      group = { key: entity, label: entry.entityLabel ?? { en: entity }, permissions: [] };
      mod.entities.push(group);
    }
    group.permissions.push(toCatalogPermission(entry));
  }
  return {
    modules: [...modules.values()],
    fieldEntities: catalog.entities.map((e) => ({
      key: e.key,
      label: e.label,
      fields: e.fields.map((f) => ({ name: f.name, label: f.label, sensitive: f.sensitive })),
    })),
  };
}

/** Row filter for the users list from the caller's `core.user.read` scope. */
export function userScopeSql(predicate: ScopePredicate): SQL {
  if (predicate.kind === 'all') return sql`true`;
  if (predicate.kind === 'none') return sql`false`;
  const parts = predicate.terms.map((term): SQL => {
    switch (term.kind) {
      case 'own':
        return eq(users.id, term.userId);
      case 'team':
        return inArray(users.id, term.userIds);
      case 'self':
        return sql`false`;
      case 'company':
        return sql`exists (select 1 from ${userCompanyAccess} uca where uca.user_id = ${users.id} and uca.company_id = ${term.companyId})`;
      // Users aren't branch- or project-owned: those scopes reach the people of this company.
      case 'branch':
      case 'project':
        return sql`exists (select 1 from ${userCompanyAccess} uca where uca.user_id = ${users.id} and uca.company_id = current_setting('app.company_id', true)::uuid)`;
    }
  });
  return or(...parts)!;
}

type UserRecord = typeof users.$inferSelect;

function userSnake(u: UserRecord): Record<string, unknown> {
  return {
    username: u.username,
    full_name: u.fullName,
    email: u.email,
    phone: u.phone,
    status: u.status,
    last_login_at: u.lastLoginAt ? iso(u.lastLoginAt) : null,
    mfa_enabled: u.mfaEnabled,
  };
}

/** Applies field access to a user and renames to API properties; hidden fields are absent. */
function visibleUser(u: UserRecord, access: EntityFieldAccess): Partial<AdminUserRow> {
  const [stripped] = applyFieldAccess([userSnake(u)], access);
  const out: Record<string, unknown> = {};
  for (const [snake, camel] of Object.entries(USER_FIELDS)) {
    if (stripped && snake in stripped) out[camel] = stripped[snake];
  }
  return out;
}

export class AdminQueries {
  constructor(
    private readonly db: Database,
    private readonly permissions: PermissionService,
    private readonly moduleLabels: ReadonlyMap<string, Label>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private tx<T>(tenantId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> {
    return withTenant({ db: this.db, tenantId }, fn);
  }

  get permissionCatalog(): PermissionCatalog {
    return this.permissions.catalog;
  }

  catalog(): AdminCatalogResponse {
    return catalogView(this.permissions.catalog, this.moduleLabels);
  }

  // ------------------------------------------------------------------ roles

  async listRoles(tenantId: string): Promise<RoleSummary[]> {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select({
          id: roles.id,
          key: roles.key,
          name: roles.name,
          description: roles.description,
          isSystem: roles.isSystem,
          isSuperAdmin: roles.isSuperAdmin,
          active: roles.active,
          updatedAt: roles.updatedAt,
          usersCount: sql<number>`count(distinct ${userRoles.userId})::int`,
        })
        .from(roles)
        .leftJoin(userRoles, eq(userRoles.roleId, roles.id))
        .where(isNull(roles.deletedAt))
        .groupBy(roles.id)
        .orderBy(desc(roles.isSuperAdmin), asc(roles.key));
      return rows.map((r) => ({ ...r, updatedAt: iso(r.updatedAt) }));
    });
  }

  async roleDetail(tenantId: string, roleId: string): Promise<RoleDetail> {
    return this.tx(tenantId, async (tx) => {
      const [role] = await tx
        .select()
        .from(roles)
        .where(and(eq(roles.id, roleId), isNull(roles.deletedAt)));
      if (!role) throw new AppError('NOT_FOUND', 'Role not found');
      const grants = await tx
        .select()
        .from(rolePermissions)
        .where(eq(rolePermissions.roleId, roleId))
        .orderBy(asc(rolePermissions.permissionKey));
      const fields = await tx
        .select()
        .from(roleFieldAccess)
        .where(eq(roleFieldAccess.roleId, roleId));
      const holders = await tx
        .select({
          userId: users.id,
          username: users.username,
          fullName: users.fullName,
          companyId: userRoles.companyId,
          companyName: companies.name,
        })
        .from(userRoles)
        .innerJoin(users, eq(users.id, userRoles.userId))
        .leftJoin(companies, eq(companies.id, userRoles.companyId))
        .where(eq(userRoles.roleId, roleId))
        .orderBy(asc(users.fullName));
      const usersCount = new Set(holders.map((h) => h.userId)).size;
      return {
        id: role.id,
        key: role.key,
        name: role.name,
        description: role.description,
        isSystem: role.isSystem,
        isSuperAdmin: role.isSuperAdmin,
        active: role.active,
        updatedAt: iso(role.updatedAt),
        usersCount,
        grants: grants.map((g) => ({
          key: g.permissionKey,
          scope: g.scope,
          amountLimit: g.amountLimit,
          ...(g.conditions != null ? { conditions: g.conditions } : {}),
          ...(g.timeWindow != null ? { timeWindow: g.timeWindow } : {}),
        })),
        fieldAccess: fields.map((f) => ({
          entity: f.entity,
          field: f.field,
          access: f.access,
        })),
        holders,
      };
    });
  }

  /** Change history of a role or a user (audit rows written by the admin services). */
  async history(tenantId: string, recordId: string, entities: string[]): Promise<HistoryEntry[]> {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select({
          id: auditLog.id,
          at: auditLog.at,
          action: auditLog.action,
          entity: auditLog.entity,
          before: auditLog.before,
          after: auditLog.after,
          actorId: users.id,
          actorName: users.fullName,
        })
        .from(auditLog)
        .leftJoin(users, eq(users.id, auditLog.userId))
        .where(and(eq(auditLog.recordId, recordId), inArray(auditLog.entity, entities)))
        .orderBy(desc(auditLog.id))
        .limit(200);
      return rows.map((r) => ({
        id: r.id,
        at: iso(r.at),
        action: r.action,
        entity: r.entity,
        actor: r.actorId ? { id: r.actorId, fullName: r.actorName ?? '' } : null,
        before: r.before,
        after: r.after,
      }));
    });
  }

  /** Active companies with their active branches (for company and branch access). */
  async listCompanies(tenantId: string) {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select({ id: companies.id, code: companies.code, name: companies.name })
        .from(companies)
        .where(and(isNull(companies.deletedAt), eq(companies.active, true)))
        .orderBy(asc(companies.name));
      const branchRows = await tx
        .select({
          id: branches.id,
          companyId: branches.companyId,
          code: branches.code,
          name: branches.name,
        })
        .from(branches)
        .where(and(isNull(branches.deletedAt), eq(branches.active, true)))
        .orderBy(asc(branches.name));
      return rows.map((c) => ({
        ...c,
        branches: branchRows
          .filter((b) => b.companyId === c.id)
          .map(({ id, code, name }) => ({ id, code, name })),
      }));
    });
  }

  // ------------------------------------------------------------------ users

  /** The users list as the caller may see it: row scope + field access (09 §2.3–2.4). */
  async listUsers(
    tenantId: string,
    companyId: string,
    caller: EffectivePermissions,
    query: UsersListQuery,
  ): Promise<UsersListResponse> {
    const access = fieldAccess(caller, USER_ENTITY);
    const scope = scopeFilter(caller, 'core.user.read');
    return this.tx(tenantId, async (tx) => {
      await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
      const where = and(
        isNull(users.deletedAt),
        userScopeSql(scope),
        query.status ? eq(users.status, query.status) : undefined,
        query.q
          ? or(
              ilike(users.username, `%${query.q}%`),
              ilike(users.fullName, `%${query.q}%`),
              ilike(users.email, `%${query.q}%`),
            )
          : undefined,
      );
      const [total] = await tx.select({ n: count() }).from(users).where(where);
      const page = await tx
        .select()
        .from(users)
        .where(where)
        .orderBy(asc(users.fullName))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize);
      const roleRows = page.length
        ? await tx
            .selectDistinct({ userId: userRoles.userId, key: roles.key, name: roles.name })
            .from(userRoles)
            .innerJoin(roles, eq(roles.id, userRoles.roleId))
            .where(
              and(
                inArray(
                  userRoles.userId,
                  page.map((u) => u.id),
                ),
                isNull(roles.deletedAt),
              ),
            )
        : [];
      const now = this.now();
      return {
        data: page.map((u) => ({
          id: u.id,
          ...visibleUser(u, access),
          locked: u.status === 'locked' || (u.lockedUntil !== null && u.lockedUntil > now),
          roles: roleRows.filter((r) => r.userId === u.id).map(({ key, name }) => ({ key, name })),
        })),
        meta: { page: query.page, pageSize: query.pageSize, total: total?.n ?? 0 },
        fields: Object.fromEntries(Object.keys(USER_FIELDS).map((f) => [f, fieldLevel(access, f)])),
      };
    });
  }

  /** One user, within the caller's `core.user.read` scope (outside it: 404, not 403). */
  async userDetail(
    tenantId: string,
    companyId: string,
    caller: EffectivePermissions,
    userId: string,
  ): Promise<AdminUserDetail> {
    const access = fieldAccess(caller, USER_ENTITY);
    const scope = scopeFilter(caller, 'core.user.read');
    return this.tx(tenantId, async (tx) => {
      await tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`);
      const [u] = await tx
        .select()
        .from(users)
        .where(and(eq(users.id, userId), isNull(users.deletedAt), userScopeSql(scope)));
      if (!u) throw new AppError('NOT_FOUND', 'User not found');
      const companyRows = await tx
        .select({
          companyId: userCompanyAccess.companyId,
          isDefault: userCompanyAccess.isDefault,
          branchIds: userCompanyAccess.branchIds,
        })
        .from(userCompanyAccess)
        .where(eq(userCompanyAccess.userId, userId));
      const roleRows = await tx
        .selectDistinct({ key: roles.key, name: roles.name })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(and(eq(userRoles.userId, userId), isNull(roles.deletedAt)));
      const now = this.now();
      return {
        id: u.id,
        ...visibleUser(u, access),
        locked: u.status === 'locked' || (u.lockedUntil !== null && u.lockedUntil > now),
        roles: roleRows,
        mustChangePassword: u.mustChangePassword,
        lockedUntil: u.lockedUntil && u.lockedUntil > now ? iso(u.lockedUntil) : null,
        createdAt: iso(u.createdAt),
        companies: companyRows,
        isSelf: u.id === caller.userId,
        fields: Object.fromEntries(Object.keys(USER_FIELDS).map((f) => [f, fieldLevel(access, f)])),
        version: u.version,
      };
    });
  }

  async userRoles(tenantId: string, userId: string): Promise<UserRoleAssignment[]> {
    return this.tx(tenantId, (tx) =>
      tx
        .select({
          roleId: roles.id,
          roleKey: roles.key,
          roleName: roles.name,
          isSuperAdmin: roles.isSuperAdmin,
          companyId: userRoles.companyId,
          companyName: companies.name,
        })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .leftJoin(companies, eq(companies.id, userRoles.companyId))
        .where(and(eq(userRoles.userId, userId), isNull(roles.deletedAt)))
        .orderBy(asc(roles.key)),
    );
  }

  async overrides(tenantId: string, userId: string) {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, userId))
        .orderBy(asc(userPermissionOverrides.permissionKey));
      return rows.map((o) => ({
        key: o.permissionKey,
        effect: o.effect,
        scope: o.scope,
        amountLimit: o.amountLimit,
        reason: o.reason,
        expiresAt: o.expiresAt ? iso(o.expiresAt) : null,
        createdAt: iso(o.createdAt),
      }));
    });
  }

  /** What a user can do in a company, and why (09 §2.6 #7). */
  async effective(
    tenantId: string,
    userId: string,
    companyId: string,
  ): Promise<EffectivePermissionsResponse> {
    const eff = await this.permissions.forUser(tenantId, userId, companyId);
    const catalog = this.permissions.catalog;
    return this.tx(tenantId, async (tx) => {
      const roleNames = new Map(
        (await tx.select({ id: roles.id, name: roles.name }).from(roles)).map((r) => [
          r.id,
          r.name,
        ]),
      );
      const overrideRows = await tx
        .select()
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, userId));
      const reasonById = new Map(overrideRows.map((o) => [o.id, o.reason]));
      const people = new Map(
        (await tx.select({ id: users.id, name: users.fullName }).from(users)).map((u) => [
          u.id,
          u.name,
        ]),
      );
      const label = (key: string) => catalog.get(key)?.label ?? { en: key };
      const source = (g: EffectivePermissions['grants'][string][number]): GrantSourceView => {
        switch (g.source.kind) {
          case 'super_admin':
            return { kind: 'super_admin' };
          case 'role':
            return {
              kind: 'role',
              roleId: g.source.roleId,
              roleName: roleNames.get(g.source.roleId) ?? { en: g.source.roleKey },
            };
          case 'override':
            return { kind: 'override', reason: reasonById.get(g.source.overrideId) ?? '' };
          case 'delegation':
            return {
              kind: 'delegation',
              fromUser: people.get(g.source.fromUserId) ?? '',
              roleName: roleNames.get(g.source.roleId) ?? { en: g.source.roleKey },
            };
        }
      };
      const now = this.now();
      return {
        companyId,
        isSuperAdmin: eff.isSuperAdmin,
        granted: Object.entries(eff.grants)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, grants]) => ({
            key,
            label: label(key),
            module: catalog.get(key)?.module ?? '',
            risk: catalog.get(key)?.risk ?? 'low',
            grants: grants.map((g) => ({
              scope: g.scope,
              amountLimit: g.amountLimit,
              conditional: g.conditions !== null && g.conditions !== undefined,
              timeWindow: g.timeWindow !== null,
              source: source(g),
            })),
          })),
        denied: overrideRows
          .filter(
            (o) =>
              o.effect === 'deny' &&
              catalog.has(o.permissionKey) &&
              (!o.expiresAt || o.expiresAt > now),
          )
          .map((o) => ({
            key: o.permissionKey,
            label: label(o.permissionKey),
            reason: o.reason,
            expiresAt: o.expiresAt ? iso(o.expiresAt) : null,
          })),
      };
    });
  }

  async sodRules(tenantId: string): Promise<SodRule[]> {
    return this.tx(tenantId, (tx) =>
      tx
        .select({
          id: sodRules.id,
          name: sodRules.name,
          permissionA: sodRules.permissionA,
          permissionB: sodRules.permissionB,
          mode: sodRules.mode,
          active: sodRules.active,
        })
        .from(sodRules)
        .orderBy(asc(sodRules.permissionA), asc(sodRules.permissionB)),
    );
  }

  // ------------------------------------------------------- P1-04c reads

  async roleIdByKey(tenantId: string, key: string): Promise<string | null> {
    const [row] = await this.tx(tenantId, (tx) =>
      tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.key, key), isNull(roles.deletedAt))),
    );
    return row?.id ?? null;
  }

  /** The approval queue / history (09 §2.7), newest first. */
  async changes(
    tenantId: string,
    callerId: string,
    status: RbacChangeStatus | undefined,
  ): Promise<RbacChange[]> {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(rbacChangeLog)
        .where(status ? eq(rbacChangeLog.status, status) : undefined)
        .orderBy(desc(rbacChangeLog.requestedAt))
        .limit(200);
      const userIds = [
        ...new Set(rows.flatMap((r) => [r.requestedBy, r.approvedBy, r.userId])),
      ].filter((id): id is string => !!id);
      const roleIds = [
        ...new Set(
          rows.flatMap((r) => [
            r.roleId,
            typeof r.payload.roleId === 'string' ? r.payload.roleId : null,
          ]),
        ),
      ].filter((id): id is string => !!id);
      const companyIds = [...new Set(rows.map((r) => r.companyId))].filter(
        (id): id is string => !!id,
      );
      const people = userIds.length
        ? await tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, userIds))
        : [];
      const roleRows = roleIds.length
        ? await tx
            .select({ id: roles.id, key: roles.key, name: roles.name })
            .from(roles)
            .where(inArray(roles.id, roleIds))
        : [];
      const companyRows = companyIds.length
        ? await tx
            .select({ id: companies.id, name: companies.name })
            .from(companies)
            .where(inArray(companies.id, companyIds))
        : [];
      const person = (id: string | null) => {
        const p = id ? people.find((x) => x.id === id) : undefined;
        return p ? { id: p.id, fullName: p.fullName } : null;
      };
      return rows.map((r): RbacChange => {
        const roleId = r.roleId ?? (typeof r.payload.roleId === 'string' ? r.payload.roleId : null);
        const role = roleRows.find((x) => x.id === roleId);
        const file = r.payload.file as { role?: { key: string; name: Label } } | undefined;
        const company = companyRows.find((c) => c.id === r.companyId);
        return {
          id: r.id,
          kind: r.kind,
          status: r.status,
          requestedBy: person(r.requestedBy) ?? { id: r.requestedBy, fullName: '' },
          requestedAt: iso(r.requestedAt),
          decidedBy: person(r.approvedBy),
          decidedAt: r.decidedAt ? iso(r.decidedAt) : null,
          note: r.note,
          role: role
            ? { id: role.id, key: role.key, name: role.name }
            : r.kind === 'role_import' && file?.role
              ? {
                  id: r.id,
                  key: typeof r.payload.key === 'string' ? r.payload.key : file.role.key,
                  name: (r.payload.name as Label | undefined) ?? file.role.name,
                }
              : null,
          user: person(r.userId),
          company: company ? { id: company.id, name: company.name } : null,
          highRiskKeys: r.highRiskKeys,
          changes: r.changes,
          setting:
            r.kind === 'setting' ? { highRiskApproval: r.payload.highRiskApproval === true } : null,
          mine: r.requestedBy === callerId,
        };
      });
    });
  }

  /** Delegations from or to a user (09 §2.5), newest first. */
  async delegations(tenantId: string, userId: string): Promise<Delegation[]> {
    const today = toBusinessDate(this.now(), DEFAULT_TIME_ZONE);
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select()
        .from(delegations)
        .where(or(eq(delegations.fromUserId, userId), eq(delegations.toUserId, userId)))
        .orderBy(desc(delegations.startsOn), desc(delegations.createdAt));
      const ids = [...new Set(rows.flatMap((r) => [r.fromUserId, r.toUserId]))];
      const people = ids.length
        ? await tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, ids))
        : [];
      const roleIds = [...new Set(rows.flatMap((r) => r.roleIds ?? []))];
      const roleRows = roleIds.length
        ? await tx
            .select({ id: roles.id, key: roles.key, name: roles.name })
            .from(roles)
            .where(inArray(roles.id, roleIds))
        : [];
      const person = (id: string) => ({
        id,
        fullName: people.find((p) => p.id === id)?.fullName ?? '',
      });
      return rows.map((r) => ({
        id: r.id,
        fromUser: person(r.fromUserId),
        toUser: person(r.toUserId),
        kind: r.kind,
        roles: r.roleIds
          ? r.roleIds.flatMap((id) => {
              const role = roleRows.find((x) => x.id === id);
              return role ? [{ id: role.id, key: role.key, name: role.name }] : [];
            })
          : null,
        startsOn: r.startsOn,
        endsOn: r.endsOn,
        reason: r.reason,
        status: r.revokedAt
          ? 'revoked'
          : today < r.startsOn
            ? 'upcoming'
            : today > r.endsOn
              ? 'ended'
              : 'active',
        revokedAt: r.revokedAt ? iso(r.revokedAt) : null,
      }));
    });
  }

  /** A user's data assignments, each looked up through its module's provider. */
  async dataAssignments(
    tenantId: string,
    userId: string,
    targets: AssignmentTargetRegistry,
  ): Promise<UserDataAssignmentsResponse['items']> {
    return this.tx(tenantId, async (tx) => {
      const rows = await tx
        .select({ kind: userDataAssignments.kind, refId: userDataAssignments.refId })
        .from(userDataAssignments)
        .where(eq(userDataAssignments.userId, userId));
      const found = new Map<string, AssignmentTarget>();
      for (const kind of new Set(rows.map((r) => r.kind))) {
        const provider = targets.get(kind);
        if (!provider) continue;
        const ids = rows.filter((r) => r.kind === kind).map((r) => r.refId);
        for (const t of await provider.resolve(tx, ids)) found.set(`${kind}:${t.id}`, t);
      }
      return rows.map((r) => ({
        kind: r.kind,
        refId: r.refId,
        target: found.get(`${r.kind}:${r.refId}`) ?? null,
      }));
    });
  }

  async assignmentTargets(
    tenantId: string,
    targets: AssignmentTargetRegistry,
    kind: DataAssignmentKind,
    q: string | undefined,
  ): Promise<AssignmentTarget[]> {
    const provider = targets.get(kind);
    if (!provider) return [];
    return this.tx(tenantId, async (tx) => (await provider.search(tx, q)).slice(0, 50));
  }

  /** Ids among `refIds` the kind's provider knows (all of them must, to be assigned). */
  async knownTargets(
    tenantId: string,
    targets: AssignmentTargetRegistry,
    kind: DataAssignmentKind,
    refIds: string[],
  ): Promise<Set<string> | null> {
    const provider = targets.get(kind);
    if (!provider) return null;
    return this.tx(
      tenantId,
      async (tx) => new Set((await provider.resolve(tx, refIds)).map((t) => t.id)),
    );
  }
}
