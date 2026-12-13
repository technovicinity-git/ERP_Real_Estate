// Writes to the authorization data (docs/09 §2.2–2.7). Every write: one transaction as the app
// role (RLS), an `rbac_change` audit row with before/after, then — after commit — the cache is
// invalidated on every API instance. Guardrails: system roles (Super Admin) can't be edited or
// deleted; the last active Super Admin can't be removed; vendor-locked or unknown permission
// keys can't be granted; scope `self` is only for portal permissions and vice versa.
//
// HTTP routes check `core.role.*` / `core.rbac.*` permissions before calling this service.
//
// Second-admin approval (09 §2.7, P1-04c): with the tenant setting `rbac.highRiskApproval`
// on, a write that would give a high-risk permission is validated as usual (catalog, SoD,
// guards) and then held in `rbac_change_log` instead of applied. Another administrator with
// `core.rbac.approve` approves it — the stored call is replayed through the same method, in
// one transaction, with every check run again — or rejects it.
import {
  AppError,
  type DataScope,
  type FieldAccessLevel,
  type GrantBrief,
  GrantConditionSchema,
  type KeyChange,
  type Label,
  money,
  MoneyString,
  type PendingChangeRef,
  type RbacChangeKind,
  type RoleExport,
  type SodWarning,
  type TimeWindowInput,
  TimeWindowSchema,
} from '@nexus/contracts';
import type { TimeWindow } from '@nexus/core-auth';
import type { PermissionCatalog } from '@nexus/core-metadata';
import {
  auditLog,
  type Database,
  delegations,
  rbacChangeLog,
  roleFieldAccess,
  rolePermissions,
  roles,
  sodRules,
  tenants,
  type Transaction,
  userDataAssignments,
  userPermissionOverrides,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';

import type { RequestMeta } from '../auth/service.js';
import type { PermissionService } from './permission-service.js';
import { enforceSod, findSodConflicts, type SodRuleView } from './sod.js';

export interface Actor {
  tenantId: string;
  userId: string;
  meta?: RequestMeta;
  /** Set while replaying an approved change (P1-04c): apply it, don't hold it again. */
  approval?: { changeId: string; note: string | null };
}

/** What an RBAC write did: saved (with SoD warnings), or held for a second admin. */
export interface WriteResult {
  warnings: SodWarning[];
  pending?: PendingChangeRef;
  /** The new record's id, when the write created one and wasn't held. */
  id?: string;
}

interface ChangeRequest {
  kind: RbacChangeKind;
  roleId?: string | null;
  userId?: string | null;
  companyId?: string | null;
  /** The service call to replay on approval. */
  payload: Record<string, unknown>;
  changes: KeyChange[];
  highRiskKeys: string[];
  /** The role's version now; approving after it changed → stale. */
  baseVersion?: number | null;
  /** Hold even without high-risk keys (turning approval off). */
  always?: boolean;
}

export type OverrideInput = {
  key: string;
  effect: 'allow' | 'deny';
  scope?: DataScope;
  amountLimit?: string | null;
  reason: string;
  expiresAt?: Date | null;
};

export type DelegationInput = {
  fromUserId: string;
  toUserId: string;
  kind: 'approvals' | 'roles';
  roleIds?: string[] | null;
  startsOn: string;
  endsOn: string;
  reason: string;
};

/** Thrown inside a replay when the target changed since the request; the change goes stale. */
class StaleChange extends Error {}

const SCOPE_WIDTH: Record<DataScope, number> = {
  self: 0,
  own: 1,
  team: 2,
  branch: 3,
  project: 3,
  company: 4,
  all: 5,
};

/** A grant in short, for people reading a change. */
export function brief(g: {
  scope: DataScope;
  amountLimit?: string | null | undefined;
  conditions?: unknown;
  timeWindow?: unknown;
}): GrantBrief {
  return {
    scope: g.scope,
    amountLimit: g.amountLimit ?? null,
    restricted: g.conditions != null || g.timeWindow != null,
  };
}

/** Does `after` allow more than `before`? (new, wider scope, higher/no limit, fewer limits) */
export function widens(before: GrantBrief | null, after: GrantBrief | null): boolean {
  if (!after) return false;
  if (!before) return true;
  if (SCOPE_WIDTH[after.scope] > SCOPE_WIDTH[before.scope]) return true;
  if (after.scope !== before.scope && SCOPE_WIDTH[after.scope] === SCOPE_WIDTH[before.scope]) {
    return true; // branch ↔ project: different rows
  }
  if (before.amountLimit !== null) {
    if (after.amountLimit === null) return true;
    if (money(after.amountLimit).greaterThan(money(before.amountLimit))) return true;
  }
  return before.restricted && !after.restricted;
}

/** Every key of `before`/`after` whose grant differs. */
export function diffGrants(
  before: Map<string, GrantBrief>,
  after: Map<string, GrantBrief>,
): KeyChange[] {
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  const out: KeyChange[] = [];
  for (const key of keys) {
    const b = before.get(key) ?? null;
    const a = after.get(key) ?? null;
    if (JSON.stringify(b) !== JSON.stringify(a)) out.push({ key, before: b, after: a });
  }
  return out;
}

const isApprovalKey = (key: string) => key.startsWith('wf.') || key.endsWith('.approve');

export interface GrantInput {
  key: string;
  scope: DataScope;
  conditions?: unknown;
  amountLimit?: string | null;
  timeWindow?: TimeWindowInput | null;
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

/** Notifies the requester of a held change's outcome (in-app, P1-10). */
export type ChangeDecisionNotifier = (
  tenantId: string,
  input: {
    userId: string;
    changeId: string;
    keys: string;
    by: string;
  } & ({ approved: true } | { approved: false; reason: string }),
) => Promise<void>;

export class RbacAdminService {
  constructor(
    private readonly db: Database,
    private readonly permissions: PermissionService,
    private readonly now: () => Date = () => new Date(),
    /** Tells the requester the outcome of a held change (P1-10 notifications); optional. */
    private readonly notifier?: ChangeDecisionNotifier,
  ) {}

  /** Best effort: the decision stands even if the notice fails. */
  private async notifyDecision(
    actor: Actor,
    change: { id: string; requestedBy: string; highRiskKeys: string[] },
    decision: { approved: true } | { approved: false; reason: string },
  ): Promise<void> {
    if (!this.notifier) return;
    try {
      const [me] = await withTenant({ db: this.db, tenantId: actor.tenantId }, (tx) =>
        tx.select({ name: users.fullName }).from(users).where(eq(users.id, actor.userId)),
      );
      await this.notifier(actor.tenantId, {
        userId: change.requestedBy,
        changeId: change.id,
        keys: change.highRiskKeys.join(', ') || '—',
        by: me?.name ?? '—',
        ...decision,
      });
    } catch {
      // The decision is recorded; a missing notice is not worth failing it.
    }
  }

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

  // ------------------------------------------------------ approvals (P1-04c)

  private isHighRisk(key: string): boolean {
    return this.catalog.get(key)?.risk === 'high';
  }

  /** Every key a client may grant (Super Admin holds all of them). */
  private grantableKeys(): string[] {
    return this.catalog.entries.filter((e) => !e.vendorLocked).map((e) => e.key);
  }

  private async approvalOn(tx: Transaction, tenantId: string): Promise<boolean> {
    const [t] = await tx
      .select({ settings: tenants.settings })
      .from(tenants)
      .where(eq(tenants.id, tenantId));
    const rbac = t?.settings.rbac as { highRiskApproval?: unknown } | undefined;
    return rbac?.highRiskApproval === true;
  }

  /**
   * Holds the change for a second administrator when it must be (returns the pending
   * reference), or — while replaying an approved change — marks it applied. null: go ahead.
   */
  private async gate(
    tx: Transaction,
    actor: Actor,
    req: ChangeRequest,
  ): Promise<PendingChangeRef | null> {
    if (actor.approval) {
      const [change] = await tx
        .select()
        .from(rbacChangeLog)
        .where(eq(rbacChangeLog.id, actor.approval.changeId))
        .for('update');
      if (!change || change.status !== 'pending' || change.kind !== req.kind) {
        throw new AppError('INVALID_STATE', 'This change is no longer waiting for approval');
      }
      if (change.baseVersion !== null && req.baseVersion !== change.baseVersion) {
        throw new StaleChange();
      }
      await tx
        .update(rbacChangeLog)
        .set({
          status: 'applied',
          approvedBy: actor.userId,
          decidedAt: this.now(),
          note: actor.approval.note,
          updatedAt: this.now(),
          updatedBy: actor.userId,
        })
        .where(eq(rbacChangeLog.id, change.id));
      return null;
    }
    // While a change to a role waits, nothing else may change its permissions (the decision
    // must be about the role as it is).
    if (req.roleId) {
      const [waiting] = await tx
        .select({ id: rbacChangeLog.id })
        .from(rbacChangeLog)
        .where(and(eq(rbacChangeLog.roleId, req.roleId), eq(rbacChangeLog.status, 'pending')));
      if (waiting) {
        throw new AppError(
          'INVALID_STATE',
          'Another change to this role is waiting for approval; decide it first',
          { details: [{ path: 'roleId', code: 'change_pending', message: waiting.id }] },
        );
      }
    }
    if (!req.always && !req.highRiskKeys.length) return null;
    if (!(await this.approvalOn(tx, actor.tenantId))) return null;
    const [row] = await tx
      .insert(rbacChangeLog)
      .values({
        tenantId: actor.tenantId,
        kind: req.kind,
        roleId: req.roleId ?? null,
        userId: req.userId ?? null,
        companyId: req.companyId ?? null,
        payload: req.payload,
        changes: req.changes,
        highRiskKeys: req.highRiskKeys,
        baseVersion: req.baseVersion ?? null,
        requestedBy: actor.userId,
        requestedAt: this.now(),
        createdBy: actor.userId,
      })
      .returning({ id: rbacChangeLog.id });
    return { id: row!.id, highRiskKeys: req.highRiskKeys };
  }

  /** The audit `after` of a held change. */
  private static held(pending: PendingChangeRef) {
    return { pendingChangeId: pending.id, highRiskKeys: pending.highRiskKeys };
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
    if (grant.conditions != null) {
      const parsed = GrantConditionSchema.safeParse(grant.conditions);
      if (!parsed.success) {
        throw invalid(`${path}.conditions`, parsed.error.issues[0]?.message ?? 'Invalid condition');
      }
    }
    if (grant.timeWindow != null) {
      const parsed = TimeWindowSchema.safeParse(grant.timeWindow);
      if (!parsed.success) {
        throw invalid(`${path}.timeWindow`, parsed.error.issues[0]?.message ?? 'Invalid window');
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

  /** The role's grants now, as briefs by key. */
  private static async currentGrants(tx: Transaction, roleId: string) {
    const rows = await tx.select().from(rolePermissions).where(eq(rolePermissions.roleId, roleId));
    return {
      rows,
      briefs: new Map(
        rows.map((p) => [
          p.permissionKey,
          brief({
            scope: p.scope,
            amountLimit: p.amountLimit,
            conditions: p.conditions,
            timeWindow: p.timeWindow,
          }),
        ]),
      ),
    };
  }

  private checkGrants(grants: GrantInput[], path = 'grants'): Set<string> {
    grants.forEach((g, i) => this.checkGrant(g, `${path}[${i}]`));
    const keys = new Set(grants.map((g) => g.key));
    if (keys.size !== grants.length) throw invalid(path, 'A permission is listed twice');
    return keys;
  }

  /**
   * SoD for a role's new grants (09 §2.7): the role on its own must not hold a forbidden pair,
   * nor may any holder end up with one through this role plus their others.
   */
  private async roleSod(
    tx: Transaction,
    roleId: string | null,
    keys: Set<string>,
    current: Set<string>,
  ): Promise<SodWarning[]> {
    const rules = await this.sodRules(tx);
    const warnings = enforceSod(findSodConflicts(keys, rules), 'grants');
    if (!roleId) return warnings;
    const holders = await tx
      .select({ userId: userRoles.userId, companyId: userRoles.companyId })
      .from(userRoles)
      .where(eq(userRoles.roleId, roleId));
    for (const holder of holders) {
      const others = await this.userKeys(tx, holder.userId, holder.companyId);
      for (const c of current) others.delete(c);
      for (const k of keys) others.add(k);
      warnings.push(...enforceSod(findSodConflicts(others, rules), 'grants'));
    }
    return warnings;
  }

  /** Writes the role's grants (replacing all) and bumps its version. */
  private async replaceGrants(
    tx: Transaction,
    actor: Actor,
    roleId: string,
    grants: GrantInput[],
  ): Promise<void> {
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
          timeWindow: (g.timeWindow ?? null) as TimeWindow | null,
          createdBy: actor.userId,
        })),
      );
    }
    await tx
      .update(roles)
      .set({
        clientModified: true,
        updatedAt: this.now(),
        updatedBy: actor.userId,
        version: sql`${roles.version} + 1`,
      })
      .where(eq(roles.id, roleId));
  }

  private async replaceFieldRules(
    tx: Transaction,
    actor: Actor,
    roleId: string,
    rules: FieldRuleInput[],
  ): Promise<void> {
    await tx.delete(roleFieldAccess).where(eq(roleFieldAccess.roleId, roleId));
    if (rules.length) {
      await tx
        .insert(roleFieldAccess)
        .values(
          rules.map((r) => ({ tenantId: actor.tenantId, roleId, ...r, createdBy: actor.userId })),
        );
    }
  }

  /** The high-risk keys a change widens. */
  private highRiskOf(changes: KeyChange[]): string[] {
    return changes
      .filter((c) => this.isHighRisk(c.key) && widens(c.before, c.after))
      .map((c) => c.key);
  }

  /** Replaces everything the role grants. */
  async setRolePermissions(
    actor: Actor,
    roleId: string,
    grants: GrantInput[],
  ): Promise<WriteResult> {
    const keys = this.checkGrants(grants);
    return this.write<WriteResult>(actor, 'role_permissions', async (tx) => {
      const role = await this.editableRole(tx, roleId);
      const { rows, briefs } = await RbacAdminService.currentGrants(tx, roleId);
      const warnings = await this.roleSod(tx, roleId, keys, new Set(briefs.keys()));
      const changes = diffGrants(briefs, new Map(grants.map((g) => [g.key, brief(g)])));
      const pending = await this.gate(tx, actor, {
        kind: 'role_permissions',
        roleId,
        payload: { roleId, grants },
        changes,
        highRiskKeys: this.highRiskOf(changes),
        baseVersion: role.version,
      });
      if (pending) {
        return {
          result: { warnings: uniqueWarnings(warnings), pending },
          recordId: roleId,
          before: null,
          after: RbacAdminService.held(pending),
        };
      }
      await this.replaceGrants(tx, actor, roleId, grants);
      return {
        result: { warnings: uniqueWarnings(warnings) },
        recordId: roleId,
        before: rows.map((p) => ({
          key: p.permissionKey,
          scope: p.scope,
          amountLimit: p.amountLimit,
        })),
        after: grants,
      };
    });
  }

  /**
   * Imports a role file (09 §2.6 #9): `create` makes a new role, `replace` overwrites the
   * permissions and field access of the (non-system) role with the file's key. One
   * transaction; same checks as editing — catalog, SoD, second-admin approval.
   */
  async importRole(
    actor: Actor,
    input: { file: RoleExport; mode: 'create' | 'replace'; key?: string; name?: Label },
  ): Promise<WriteResult> {
    const grants: GrantInput[] = input.file.grants.map((g) => ({
      key: g.key,
      scope: g.scope,
      amountLimit: g.amountLimit ?? null,
      conditions: g.conditions ?? null,
      timeWindow: g.timeWindow ?? null,
    }));
    const keys = this.checkGrants(grants);
    const rules = input.file.fieldAccess;
    const key = input.mode === 'create' ? (input.key ?? input.file.role.key) : input.file.role.key;
    if (!ROLE_KEY.test(key)) throw invalid('key', 'Use lower-case letters, digits and _');
    return this.write<WriteResult>(actor, 'role_import', async (tx) => {
      const [existing] = await tx
        .select()
        .from(roles)
        .where(and(eq(roles.key, key), isNull(roles.deletedAt)));
      if (input.mode === 'create' && existing) {
        throw new AppError('DUPLICATE', `A role "${key}" already exists`, {
          details: [{ path: 'key', code: 'duplicate', message: 'Already in use' }],
        });
      }
      if (input.mode === 'replace') {
        if (!existing) throw new AppError('NOT_FOUND', `No role "${key}" to replace`);
        await this.editableRole(tx, existing.id);
      }
      const current =
        input.mode === 'replace' && existing
          ? await RbacAdminService.currentGrants(tx, existing.id)
          : { rows: [], briefs: new Map<string, GrantBrief>() };
      const warnings = await this.roleSod(
        tx,
        existing && input.mode === 'replace' ? existing.id : null,
        keys,
        new Set(current.briefs.keys()),
      );
      const changes = diffGrants(current.briefs, new Map(grants.map((g) => [g.key, brief(g)])));
      const roleId = input.mode === 'replace' ? existing!.id : null;
      const pending = await this.gate(tx, actor, {
        kind: 'role_import',
        roleId,
        payload: { ...input },
        changes,
        highRiskKeys: this.highRiskOf(changes),
        baseVersion: input.mode === 'replace' ? existing!.version : null,
      });
      if (pending) {
        return {
          result: { warnings: uniqueWarnings(warnings), pending },
          recordId: roleId ?? pending.id,
          before: null,
          after: { key, mode: input.mode, ...RbacAdminService.held(pending) },
        };
      }
      let id = roleId;
      if (!id) {
        const [row] = await tx
          .insert(roles)
          .values({
            tenantId: actor.tenantId,
            key,
            name: input.name ?? input.file.role.name,
            description: input.file.role.description,
            createdBy: actor.userId,
            updatedBy: actor.userId,
          })
          .returning({ id: roles.id });
        id = row!.id;
      }
      await this.replaceGrants(tx, actor, id, grants);
      await this.replaceFieldRules(tx, actor, id, rules);
      return {
        result: { warnings: uniqueWarnings(warnings), id },
        recordId: id,
        before:
          input.mode === 'replace'
            ? current.rows.map((p) => ({ key: p.permissionKey, scope: p.scope }))
            : null,
        after: { key, mode: input.mode, grants: grants.length, fieldRules: rules.length },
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
      await this.replaceFieldRules(tx, actor, roleId, rules);
      await tx
        .update(roles)
        .set({
          clientModified: true,
          updatedAt: this.now(),
          updatedBy: actor.userId,
          version: sql`${roles.version} + 1`,
        })
        .where(eq(roles.id, roleId));
      return {
        result: undefined,
        recordId: roleId,
        before: before.map(({ entity, field, access }) => ({ entity, field, access })),
        after: rules,
      };
    });
  }

  // --------------------------------------------------------- user roles

  /** The permission keys a role gives (Super Admin: every grantable key). */
  private async roleKeys(tx: Transaction, roleId: string): Promise<string[]> {
    const [role] = await tx
      .select({ isSuperAdmin: roles.isSuperAdmin })
      .from(roles)
      .where(eq(roles.id, roleId));
    if (role?.isSuperAdmin) return this.grantableKeys();
    const rows = await tx
      .select({ key: rolePermissions.permissionKey })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, roleId));
    return rows.map((r) => r.key);
  }

  /** Changes listing the high-risk keys in `keys` the user doesn't hold yet. */
  private newHighRisk(keys: Iterable<string>, held: Set<string>, scope: DataScope = 'company') {
    const fresh = [...new Set(keys)].filter((k) => this.isHighRisk(k) && !held.has(k)).sort();
    return {
      highRiskKeys: fresh,
      changes: fresh.map((key) => ({
        key,
        before: null,
        after: { scope, amountLimit: null, restricted: false },
      })),
    };
  }

  /** Gives a user a role in one company, or in all (companyId null) — 09 §2.5. */
  async assignRole(
    actor: Actor,
    userId: string,
    roleId: string,
    companyId: string | null,
  ): Promise<WriteResult> {
    return this.write<WriteResult>(actor, 'user_roles', async (tx) => {
      const [role] = await tx
        .select({ id: roles.id, active: roles.active })
        .from(roles)
        .where(and(eq(roles.id, roleId), isNull(roles.deletedAt)));
      if (!role) throw new AppError('NOT_FOUND', 'Role not found');
      const given = await this.roleKeys(tx, roleId);
      const held = await this.userKeys(tx, userId, companyId);
      const keys = new Set([...held, ...given]);
      const warnings = enforceSod(findSodConflicts(keys, await this.sodRules(tx)), 'roleId');
      const pending = await this.gate(tx, actor, {
        kind: 'role_assignment',
        roleId: null,
        userId,
        companyId,
        payload: { userId, roleId, companyId },
        ...this.newHighRisk(given, held),
      });
      if (pending) {
        return {
          result: { warnings, pending },
          recordId: userId,
          before: null,
          after: { roleId, companyId, ...RbacAdminService.held(pending) },
        };
      }
      await tx
        .insert(userRoles)
        .values({ tenantId: actor.tenantId, userId, roleId, companyId, createdBy: actor.userId })
        .onConflictDoNothing();
      return { result: { warnings }, recordId: userId, before: null, after: { roleId, companyId } };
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
  async setOverride(actor: Actor, userId: string, input: OverrideInput): Promise<WriteResult> {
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
    return this.write<WriteResult>(actor, 'user_permission_overrides', async (tx) => {
      const held = await this.userKeys(tx, userId, null);
      const warnings =
        input.effect === 'allow'
          ? enforceSod(
              findSodConflicts(new Set([...held, input.key]), await this.sodRules(tx)),
              'key',
            )
          : [];
      if (input.effect === 'allow') {
        const pending = await this.gate(tx, actor, {
          kind: 'override',
          userId,
          payload: {
            userId,
            input: { ...input, expiresAt: input.expiresAt?.toISOString() ?? null },
          },
          ...this.newHighRisk([input.key], held, input.scope ?? 'company'),
        });
        if (pending) {
          return {
            result: { warnings, pending },
            recordId: userId,
            before: null,
            after: { key: input.key, effect: input.effect, ...RbacAdminService.held(pending) },
          };
        }
      }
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
        result: { warnings },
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

  /**
   * Passes the delegator's approvals or roles to another user for a date range (09 §2.5).
   * SoD applies to what the delegate would hold; high-risk keys need a second admin.
   */
  async createDelegation(actor: Actor, input: DelegationInput): Promise<WriteResult> {
    if (input.fromUserId === input.toUserId) throw invalid('toUserId', 'Choose another person');
    if (input.endsOn < input.startsOn) throw invalid('endsOn', 'The end is before the start');
    if (!input.reason.trim()) throw invalid('reason', 'Give a reason');
    return this.write<WriteResult>(actor, 'delegation', async (tx) => {
      const people = await tx
        .select({ id: users.id, status: users.status })
        .from(users)
        .where(and(inArray(users.id, [input.fromUserId, input.toUserId]), isNull(users.deletedAt)));
      if (people.length !== 2) throw new AppError('NOT_FOUND', 'User not found');
      if (people.some((p) => p.id === input.toUserId && p.status !== 'active')) {
        throw invalid('toUserId', 'The delegate must be an active user');
      }
      const mine = await tx
        .select({ roleId: userRoles.roleId, isSuperAdmin: roles.isSuperAdmin })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .where(
          and(
            eq(userRoles.userId, input.fromUserId),
            eq(roles.active, true),
            isNull(roles.deletedAt),
          ),
        );
      const roleIds = input.roleIds ?? [...new Set(mine.map((m) => m.roleId))];
      if (input.roleIds?.some((id) => !mine.some((m) => m.roleId === id))) {
        throw invalid('roleIds', 'Only roles the person holds can be delegated');
      }
      if (mine.some((m) => roleIds.includes(m.roleId) && m.isSuperAdmin)) {
        throw invalid('roleIds', 'Super Admin can’t be delegated');
      }
      if (!roleIds.length) throw invalid('roleIds', 'The person has no roles to delegate');
      const given = (await Promise.all(roleIds.map((id) => this.roleKeys(tx, id))))
        .flat()
        .filter((k) => input.kind === 'roles' || isApprovalKey(k));
      const held = await this.userKeys(tx, input.toUserId, null);
      const warnings = enforceSod(
        findSodConflicts(new Set([...held, ...given]), await this.sodRules(tx)),
        'toUserId',
      );
      const pending = await this.gate(tx, actor, {
        kind: 'delegation',
        userId: input.toUserId,
        payload: { input },
        ...this.newHighRisk(given, held),
      });
      if (pending) {
        return {
          result: { warnings, pending },
          recordId: input.toUserId,
          before: null,
          after: { ...input, ...RbacAdminService.held(pending) },
        };
      }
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
      return { result: { warnings, id: row!.id }, recordId: row!.id, before: null, after: input };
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

  // ---------------------------------------------------- approval decisions

  /** Users who may approve: active, holding `core.rbac.approve` (or Super Admin), not denied. */
  private async countApprovers(tx: Transaction): Promise<number> {
    const key = 'core.rbac.approve';
    const live = sql`(o.expires_at is null or o.expires_at > ${this.now()})`;
    const { rows } = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from ${users} u
      where u.status = 'active' and u.deleted_at is null
        and (
          exists (
            select 1 from ${userRoles} ur join ${roles} r on r.id = ur.role_id
            where ur.user_id = u.id and r.active and r.deleted_at is null
              and (r.is_super_admin or exists (
                select 1 from ${rolePermissions} rp
                where rp.role_id = r.id and rp.permission_key = ${key}))
          )
          or exists (
            select 1 from ${userPermissionOverrides} o
            where o.user_id = u.id and o.permission_key = ${key} and o.effect = 'allow' and ${live}
          )
        )
        and not exists (
          select 1 from ${userPermissionOverrides} o
          where o.user_id = u.id and o.permission_key = ${key} and o.effect = 'deny' and ${live}
        )`);
    return rows[0]?.n ?? 0;
  }

  /** The approval setting and how many people could approve (09 §2.7). */
  async approvalSettings(
    tenantId: string,
  ): Promise<{ highRiskApproval: boolean; approvers: number }> {
    return withTenant({ db: this.db, tenantId }, async (tx) => ({
      highRiskApproval: await this.approvalOn(tx, tenantId),
      approvers: await this.countApprovers(tx),
    }));
  }

  /**
   * Turns second-admin approval on (needs at least two people who can approve, or nobody
   * could) or off — turning it off is itself held for a second admin.
   */
  async setHighRiskApproval(actor: Actor, on: boolean): Promise<WriteResult> {
    return this.write<WriteResult>(actor, 'rbac_settings', async (tx) => {
      const current = await this.approvalOn(tx, actor.tenantId);
      if (current === on && !actor.approval) {
        return { result: { warnings: [] }, recordId: actor.tenantId, before: null, after: null };
      }
      if (on && (await this.countApprovers(tx)) < 2) {
        throw new AppError(
          'INVALID_STATE',
          'At least two active users must be able to approve before this can be turned on',
          {
            details: [
              { path: 'highRiskApproval', code: 'too_few_approvers', message: 'Fewer than 2' },
            ],
          },
        );
      }
      if (!on) {
        const pending = await this.gate(tx, actor, {
          kind: 'setting',
          payload: { highRiskApproval: false },
          changes: [],
          highRiskKeys: [],
          always: true,
        });
        if (pending) {
          return {
            result: { warnings: [], pending },
            recordId: actor.tenantId,
            before: null,
            after: { highRiskApproval: false, ...RbacAdminService.held(pending) },
          };
        }
      }
      await tx
        .update(tenants)
        .set({
          settings: sql`jsonb_set(${tenants.settings}, '{rbac}', coalesce(${tenants.settings} -> 'rbac', '{}'::jsonb) || ${JSON.stringify({ highRiskApproval: on })}::jsonb)`,
          updatedAt: this.now(),
        })
        .where(eq(tenants.id, actor.tenantId));
      return {
        result: { warnings: [] },
        recordId: actor.tenantId,
        before: { highRiskApproval: current },
        after: { highRiskApproval: on },
      };
    });
  }

  private async pendingChange(tenantId: string, changeId: string) {
    const [change] = await withTenant({ db: this.db, tenantId }, (tx) =>
      tx.select().from(rbacChangeLog).where(eq(rbacChangeLog.id, changeId)),
    );
    if (!change) throw new AppError('NOT_FOUND', 'Change not found');
    if (change.status !== 'pending') {
      throw new AppError('INVALID_STATE', 'This change is no longer waiting for approval', {
        details: [{ path: 'id', code: 'not_pending', message: change.status }],
      });
    }
    return change;
  }

  private static notOwn(actor: Actor, requestedBy: string): void {
    if (actor.userId === requestedBy) {
      throw new AppError('FORBIDDEN', 'A second administrator must decide your own request', {
        details: [{ path: 'id', code: 'self_approval', message: 'Your own request' }],
      });
    }
  }

  /**
   * Approves a held change: replays the stored call — every check runs again — and applies it
   * in one transaction. A role changed since the request makes it stale (409).
   */
  async approveChange(actor: Actor, changeId: string, note: string | null): Promise<WriteResult> {
    const change = await this.pendingChange(actor.tenantId, changeId);
    const result = await this.applyApproval(actor, changeId, note);
    await this.notifyDecision(actor, change, { approved: true });
    return result;
  }

  private async applyApproval(
    actor: Actor,
    changeId: string,
    note: string | null,
  ): Promise<WriteResult> {
    const change = await this.pendingChange(actor.tenantId, changeId);
    RbacAdminService.notOwn(actor, change.requestedBy);
    const as: Actor = { ...actor, approval: { changeId, note } };
    const p = change.payload as {
      roleId: string;
      grants: GrantInput[];
      userId: string;
      companyId: string | null;
      input: unknown;
    };
    try {
      switch (change.kind) {
        case 'role_permissions':
          return await this.setRolePermissions(as, p.roleId, p.grants);
        case 'role_import':
          return await this.importRole(as, p as unknown as Parameters<this['importRole']>[1]);
        case 'role_assignment':
          return await this.assignRole(as, p.userId, p.roleId, p.companyId);
        case 'override': {
          const input = p.input as OverrideInput & { expiresAt: string | null };
          return await this.setOverride(as, p.userId, {
            ...input,
            expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          });
        }
        case 'delegation':
          return await this.createDelegation(as, p.input as DelegationInput);
        case 'setting':
          return await this.setHighRiskApproval(as, false);
      }
    } catch (error) {
      if (!(error instanceof StaleChange)) throw error;
      await this.write(actor, 'rbac_change_log', async (tx) => {
        await tx
          .update(rbacChangeLog)
          .set({
            status: 'stale',
            approvedBy: actor.userId,
            decidedAt: this.now(),
            note,
            updatedAt: this.now(),
            updatedBy: actor.userId,
          })
          .where(and(eq(rbacChangeLog.id, changeId), eq(rbacChangeLog.status, 'pending')));
        return { result: undefined, recordId: changeId, before: null, after: { status: 'stale' } };
      });
      throw new AppError(
        'VERSION_CONFLICT',
        'The role changed after this request; ask for the change again',
        { details: [{ path: 'id', code: 'stale', message: 'Changed since the request' }] },
      );
    }
  }

  /** Rejects a held change (a second administrator, with a reason). */
  async rejectChange(actor: Actor, changeId: string, note: string): Promise<void> {
    const change = await this.pendingChange(actor.tenantId, changeId);
    RbacAdminService.notOwn(actor, change.requestedBy);
    await this.decide(actor, changeId, { status: 'rejected', approvedBy: actor.userId, note });
    await this.notifyDecision(actor, change, { approved: false, reason: note });
  }

  /** The requester withdraws their own held change. */
  async cancelChange(actor: Actor, changeId: string): Promise<void> {
    const change = await this.pendingChange(actor.tenantId, changeId);
    if (change.requestedBy !== actor.userId) {
      throw new AppError('FORBIDDEN', 'Only the person who asked can withdraw a change');
    }
    await this.decide(actor, changeId, { status: 'cancelled', approvedBy: null, note: null });
  }

  private async decide(
    actor: Actor,
    changeId: string,
    outcome: { status: 'rejected' | 'cancelled'; approvedBy: string | null; note: string | null },
  ): Promise<void> {
    await this.write(actor, 'rbac_change_log', async (tx) => {
      const done = await tx
        .update(rbacChangeLog)
        .set({ ...outcome, decidedAt: this.now(), updatedAt: this.now(), updatedBy: actor.userId })
        .where(and(eq(rbacChangeLog.id, changeId), eq(rbacChangeLog.status, 'pending')))
        .returning({ id: rbacChangeLog.id });
      if (!done.length) throw new AppError('INVALID_STATE', 'This change is no longer pending');
      return {
        result: undefined,
        recordId: changeId,
        before: { status: 'pending' },
        after: { status: outcome.status, note: outcome.note },
      };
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
