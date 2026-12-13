// Loads everything that decides a user's permissions in one company (docs/09 §2.5), in one
// transaction as the app role with the tenant set (RLS), and hands it to the pure evaluator.
import type { CompileInput, DelegationInput, OverrideInput, RoleInput } from '@nexus/core-auth';
import {
  type Database,
  delegations,
  roleFieldAccess,
  rolePermissions,
  roles,
  userCompanyAccess,
  userDataAssignments,
  userPermissionOverrides,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm';

export type RawPermissionInput = Omit<CompileInput, 'catalog' | 'now'>;

export async function loadPermissionInput(
  db: Database,
  tenantId: string,
  userId: string,
  companyId: string,
  /** The evaluator's clock (not the database's), so tests and the cache agree on "today". */
  now: Date = new Date(),
): Promise<RawPermissionInput> {
  // Loose bound: delegations that ended before yesterday (UTC) can't apply any more.
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  return withTenant({ db, tenantId }, async (tx) => {
    const delegationRows = await tx
      .select()
      .from(delegations)
      .where(
        and(
          eq(delegations.toUserId, userId),
          isNull(delegations.revokedAt),
          // The evaluator applies the exact (Dhaka) business-date range.
          gte(delegations.endsOn, yesterday),
        ),
      );
    const holders = [userId, ...delegationRows.map((d) => d.fromUserId)];
    const assignments = await tx
      .select({
        userId: userRoles.userId,
        roleId: roles.id,
        roleKey: roles.key,
        isSuperAdmin: roles.isSuperAdmin,
        active: roles.active,
        companyId: userRoles.companyId,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(inArray(userRoles.userId, holders), isNull(roles.deletedAt)));

    const roleIds = [...new Set(assignments.map((a) => a.roleId))];
    const [permissionRows, fieldRows] = roleIds.length
      ? await Promise.all([
          tx.select().from(rolePermissions).where(inArray(rolePermissions.roleId, roleIds)),
          tx.select().from(roleFieldAccess).where(inArray(roleFieldAccess.roleId, roleIds)),
        ])
      : [[], []];

    const toRole = (a: (typeof assignments)[number]): RoleInput => ({
      roleId: a.roleId,
      roleKey: a.roleKey,
      isSuperAdmin: a.isSuperAdmin,
      active: a.active,
      companyId: a.companyId,
      permissions: permissionRows
        .filter((p) => p.roleId === a.roleId)
        .map((p) => ({
          key: p.permissionKey,
          scope: p.scope,
          conditions: p.conditions ?? null,
          amountLimit: p.amountLimit,
          timeWindow: p.timeWindow ?? null,
        })),
      fieldAccess: fieldRows
        .filter((f) => f.roleId === a.roleId)
        .map((f) => ({ entity: f.entity, field: f.field, access: f.access })),
    });

    const overrides: OverrideInput[] = (
      await tx
        .select()
        .from(userPermissionOverrides)
        .where(eq(userPermissionOverrides.userId, userId))
    ).map((o) => ({
      id: o.id,
      key: o.permissionKey,
      effect: o.effect,
      scope: o.scope ?? null,
      amountLimit: o.amountLimit,
      expiresAt: o.expiresAt,
    }));

    const delegated: DelegationInput[] = delegationRows.map((d) => ({
      id: d.id,
      fromUserId: d.fromUserId,
      kind: d.kind,
      startsOn: d.startsOn,
      endsOn: d.endsOn,
      roles: assignments
        .filter((a) => a.userId === d.fromUserId && (!d.roleIds || d.roleIds.includes(a.roleId)))
        // A delegate never inherits super admin: only the permissions written on the role.
        .map((a) => ({ ...toRole(a), isSuperAdmin: false })),
    }));

    const [access] = await tx
      .select({ branchIds: userCompanyAccess.branchIds })
      .from(userCompanyAccess)
      .where(and(eq(userCompanyAccess.userId, userId), eq(userCompanyAccess.companyId, companyId)));

    const projects = await tx
      .select({ refId: userDataAssignments.refId })
      .from(userDataAssignments)
      .where(and(eq(userDataAssignments.userId, userId), eq(userDataAssignments.kind, 'project')));

    // Everyone below the user in the manager chain (09 §2.3 `team`). UNION (not UNION ALL)
    // stops on cycles.
    const team = await tx.execute<{ id: string }>(sql`
      with recursive team as (
        select id from users where manager_user_id = ${userId} and deleted_at is null
        union
        select u.id from users u join team t on u.manager_user_id = t.id where u.deleted_at is null
      )
      select id from team`);

    // A member's party drives the `self` scope (portal, P5b-12).
    const [who] = await tx
      .select({ partyId: users.partyId, kind: users.kind })
      .from(users)
      .where(eq(users.id, userId));

    return {
      userId,
      companyId,
      partyId: who?.kind === 'member' ? who.partyId : null,
      roles: assignments.filter((a) => a.userId === userId).map(toRole),
      overrides,
      delegations: delegated,
      teamUserIds: team.rows.map((r) => r.id),
      branchIds: access?.branchIds ?? null,
      projectIds: projects.map((p) => p.refId),
    };
  });
}
