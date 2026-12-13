// Authorization data (docs/06 §2 RBAC, 09 §2, P1-04): what each role grants, field access,
// data assignments, per-user overrides and delegations. The permission CATALOG is not a table:
// it is derived at boot from module manifests + the license (@nexus/core-metadata), so it can
// never drift from the code. Keys stored here that the catalog no longer has (a feature was
// deselected) are simply ignored by the evaluator (@nexus/core-auth `compileEffective`).
import {
  DATA_SCOPES,
  type DataScope,
  FIELD_ACCESS_LEVELS,
  type FieldAccessLevel,
  type KeyChange,
  RBAC_CHANGE_KINDS,
  RBAC_CHANGE_STATUSES,
  type RbacChangeKind,
  type RbacChangeStatus,
} from '@nexus/contracts';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantIsolation } from '../columns.js';
import { companies, linkColumns, roles, tenants, users } from './core.js';

export const DATA_ASSIGNMENT_KINDS = ['project', 'warehouse', 'department'] as const;
export const DELEGATION_KINDS = ['approvals', 'roles'] as const;

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

/** Time window of a grant (09 §2.3), see `TimeWindow` in @nexus/core-auth. */
export interface TimeWindowJson {
  hours?: { from: string; to: string };
  weekdays?: number[];
  maxBackdateDays?: number;
}

/** One permission a role grants, with its data scope and optional restrictions (09 §2.3). */
export const rolePermissions = pgTable(
  'role_permissions',
  {
    ...linkColumns(),
    roleId: uuid('role_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    scope: text('scope').$type<DataScope>().notNull().default('company'),
    /** JSONLogic (03 §4.1); null = unconditional. */
    conditions: jsonb('conditions'),
    /** Highest amount this grant allows; null = no limit. */
    amountLimit: numeric('amount_limit', { precision: 18, scale: 2 }),
    timeWindow: jsonb('time_window').$type<TimeWindowJson>(),
  },
  (t) => [
    foreignKey({
      name: 'role_permissions_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'role_permissions_role_id_fk',
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete('cascade'),
    index('role_permissions_tenant_id_idx').on(t.tenantId),
    unique('role_permissions_role_key_uq').on(t.roleId, t.permissionKey),
    check('role_permissions_scope_check', sql`${t.scope} in (${inList(DATA_SCOPES)})`),
    check(
      'role_permissions_amount_limit_check',
      sql`${t.amountLimit} is null or ${t.amountLimit} >= 0`,
    ),
    tenantIsolation(),
  ],
).enableRLS();

/** Field-level access per role and entity (09 §2.4). Fields without a row: editable. */
export const roleFieldAccess = pgTable(
  'role_field_access',
  {
    ...linkColumns(),
    roleId: uuid('role_id').notNull(),
    /** Entity key as in permission keys, e.g. `re.unit`. */
    entity: text('entity').notNull(),
    /** Field name; custom fields as `cf.<name>`. */
    field: text('field').notNull(),
    access: text('access').$type<FieldAccessLevel>().notNull(),
  },
  (t) => [
    foreignKey({
      name: 'role_field_access_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'role_field_access_role_id_fk',
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete('cascade'),
    index('role_field_access_tenant_id_idx').on(t.tenantId),
    unique('role_field_access_role_entity_field_uq').on(t.roleId, t.entity, t.field),
    check('role_field_access_access_check', sql`${t.access} in (${inList(FIELD_ACCESS_LEVELS)})`),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * What a user is assigned to, for the `project` scope and later warehouse/department filters
 * (09 §2.5). Branch access comes from user_company_access.branch_ids — one source only.
 * `ref_id` is a soft reference (the target table belongs to an optional module, 06 §1).
 */
export const userDataAssignments = pgTable(
  'user_data_assignments',
  {
    ...linkColumns(),
    userId: uuid('user_id').notNull(),
    kind: text('kind').$type<(typeof DATA_ASSIGNMENT_KINDS)[number]>().notNull(),
    refId: uuid('ref_id').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'user_data_assignments_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_data_assignments_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('user_data_assignments_tenant_id_idx').on(t.tenantId),
    index('user_data_assignments_ref_idx').on(t.kind, t.refId),
    unique('user_data_assignments_user_kind_ref_uq').on(t.userId, t.kind, t.refId),
    check('user_data_assignments_kind_check', sql`${t.kind} in (${inList(DATA_ASSIGNMENT_KINDS)})`),
    tenantIsolation(),
  ],
).enableRLS();

/** Grant or deny one permission to one user, optionally until a date (09 §2.5). Deny wins. */
export const userPermissionOverrides = pgTable(
  'user_permission_overrides',
  {
    ...linkColumns(),
    userId: uuid('user_id').notNull(),
    permissionKey: text('permission_key').notNull(),
    effect: text('effect').$type<'allow' | 'deny'>().notNull(),
    /** For `allow`: the scope granted (default company). */
    scope: text('scope').$type<DataScope>(),
    amountLimit: numeric('amount_limit', { precision: 18, scale: 2 }),
    reason: text('reason').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'user_permission_overrides_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_permission_overrides_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('user_permission_overrides_tenant_id_idx').on(t.tenantId),
    unique('user_permission_overrides_user_key_uq').on(t.userId, t.permissionKey),
    check('user_permission_overrides_effect_check', sql`${t.effect} in ('allow', 'deny')`),
    check(
      'user_permission_overrides_scope_check',
      sql`${t.scope} is null or ${t.scope} in (${inList(DATA_SCOPES)})`,
    ),
    check('user_permission_overrides_reason_check', sql`length(trim(${t.reason})) > 0`),
    tenantIsolation(),
  ],
).enableRLS();

/** A user passes their approvals or roles to another for a date range (leave cover, 09 §2.5). */
export const delegations = pgTable(
  'delegations',
  {
    ...linkColumns(),
    fromUserId: uuid('from_user_id').notNull(),
    toUserId: uuid('to_user_id').notNull(),
    kind: text('kind').$type<(typeof DELEGATION_KINDS)[number]>().notNull(),
    /** Only these of the delegator's roles; null = all of them. */
    roleIds: uuid('role_ids').array(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    reason: text('reason').notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'delegations_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'delegations_from_user_id_fk',
      columns: [t.fromUserId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'delegations_to_user_id_fk',
      columns: [t.toUserId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('delegations_tenant_id_idx').on(t.tenantId),
    index('delegations_to_user_idx').on(t.toUserId),
    check('delegations_kind_check', sql`${t.kind} in (${inList(DELEGATION_KINDS)})`),
    check('delegations_dates_check', sql`${t.endsOn} >= ${t.startsOn}`),
    check('delegations_not_self_check', sql`${t.fromUserId} <> ${t.toUserId}`),
    tenantIsolation(),
  ],
).enableRLS();

export const SOD_MODES = ['warn', 'block'] as const;
export type SodMode = (typeof SOD_MODES)[number];

/**
 * Segregation-of-duties rules (09 §2.7): one role or user must not hold both permissions,
 * e.g. `acc.voucher.create` + `acc.voucher.approve`. `warn` lets the change through with a
 * warning; `block` refuses it. The pair is stored sorted (a < b) so it is unique either way.
 */
export const sodRules = pgTable(
  'sod_rules',
  {
    ...linkColumns(),
    name: jsonb('name').$type<{ en: string; bn?: string | undefined }>().notNull(),
    permissionA: text('permission_a').notNull(),
    permissionB: text('permission_b').notNull(),
    mode: text('mode').$type<SodMode>().notNull().default('block'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'sod_rules_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('sod_rules_tenant_id_idx').on(t.tenantId),
    unique('sod_rules_pair_uq').on(t.tenantId, t.permissionA, t.permissionB),
    check('sod_rules_mode_check', sql`${t.mode} in (${inList(SOD_MODES)})`),
    check('sod_rules_pair_order_check', sql`${t.permissionA} < ${t.permissionB}`),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * High-risk access changes waiting for, or decided by, a second administrator (09 §2.7,
 * P1-04c). `payload` is the exact service call, replayed on approval; `changes` is what it
 * does to permissions, for people to read. Requested and decided by different users (the
 * service refuses self-approval). One pending change per role at a time.
 */
export const rbacChangeLog = pgTable(
  'rbac_change_log',
  {
    ...linkColumns(),
    kind: text('kind').$type<RbacChangeKind>().notNull(),
    status: text('status').$type<RbacChangeStatus>().notNull().default('pending'),
    roleId: uuid('role_id'),
    userId: uuid('user_id'),
    companyId: uuid('company_id'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    changes: jsonb('changes').$type<KeyChange[]>().notNull().default([]),
    highRiskKeys: text('high_risk_keys').array().notNull(),
    /** The role's `version` when asked; approving a role changed since then → stale. */
    baseVersion: integer('base_version'),
    requestedBy: uuid('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    approvedBy: uuid('approved_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    note: text('note'),
  },
  (t) => [
    foreignKey({
      name: 'rbac_change_log_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'rbac_change_log_role_id_fk',
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'rbac_change_log_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'rbac_change_log_company_id_fk',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'rbac_change_log_requested_by_fk',
      columns: [t.requestedBy],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'rbac_change_log_approved_by_fk',
      columns: [t.approvedBy],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('rbac_change_log_tenant_id_idx').on(t.tenantId),
    index('rbac_change_log_status_idx').on(t.status, t.requestedAt),
    uniqueIndex('rbac_change_log_one_pending_per_role_uq')
      .on(t.roleId)
      .where(sql`${t.status} = 'pending' and ${t.roleId} is not null`),
    check('rbac_change_log_kind_check', sql`${t.kind} in (${inList(RBAC_CHANGE_KINDS)})`),
    check('rbac_change_log_status_check', sql`${t.status} in (${inList(RBAC_CHANGE_STATUSES)})`),
    check(
      'rbac_change_log_decision_check',
      sql`(${t.status} = 'pending') = (${t.decidedAt} is null) and ${t.approvedBy} is distinct from ${t.requestedBy}`,
    ),
    tenantIsolation(),
  ],
).enableRLS();
