// Metadata runtime tables (docs/03 §5.1, §7, §13; P2-04, P2-06, P2-08, P2-11).
//
// `meta_packages`: config packages installed on this instance (the client's overlay from
// Studio). Exactly one is `active`; the effective metadata = base manifests + that overlay.
// Installing writes the row in the same transaction as the package's DDL (P2-06).
//
// `meta_ddl_log`: every DDL statement the runtime generated for custom entities and custom
// field indexes (03 §5.1) — instance-wide (tables are shared by the single tenant), written by
// the owner role during package install.
//
// `user_views`: personal saved list views (03 §7) — the only structure users change themselves.
//
// `record_comments`: comments on any record (07 §4.3 `/e/:entity/:id/comments`).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';
import { tenants, users } from './core.js';

export const META_PACKAGE_STATUSES = ['active', 'superseded', 'failed'] as const;
export type MetaPackageStatus = (typeof META_PACKAGE_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const metaPackages = pgTable(
  'meta_packages',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    /** The package's `packageVersion` (monotonic per instance). */
    version: integer('version').notNull(),
    /** SHA-256 of the resulting effective metadata (cache key, ETag). */
    hash: text('hash').notNull(),
    overlay: jsonb('overlay').notNull(),
    /**
     * The signed package (JWS) as the control plane sent it (05 §6, P9-02): on load the runtime
     * re-verifies it and uses ITS overlay; null for unsigned dev installs (`meta:apply`).
     */
    signed: text('signed'),
    requiresRuntime: text('requires_runtime').notNull(),
    status: text('status').$type<MetaPackageStatus>().notNull(),
    /** Merge warnings (skipped unlicensed operations…) and DDL summary. */
    report: jsonb('report').notNull().default({}),
    notes: text('notes'),
    installedAt: timestamp('installed_at', { withTimezone: true }).notNull().defaultNow(),
    installedBy: text('installed_by'),
  },
  (t) => [
    foreignKey({
      name: 'meta_packages_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    uniqueIndex('meta_packages_version_uq').on(t.tenantId, t.version),
    uniqueIndex('meta_packages_one_active_uq')
      .on(t.tenantId)
      .where(sql`${t.status} = 'active'`),
    check('meta_packages_status_check', sql`${t.status} in (${inList(META_PACKAGE_STATUSES)})`),
    tenantIsolation(),
  ],
).enableRLS();

export const metaDdlLog = pgTable(
  'meta_ddl_log',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    /** Package version whose install ran it. */
    packageVersion: integer('package_version'),
    /** Entity key (`x.site_visit`) or field (`real_estate.unit.cf.facing`). */
    target: text('target').notNull(),
    /** create_table, add_column, add_index, archive_column, drop_index… */
    action: text('action').notNull(),
    statement: text('statement').notNull(),
    executedAt: timestamp('executed_at', { withTimezone: true }).notNull().defaultNow(),
    durationMs: integer('duration_ms'),
  },
  (t) => [index('meta_ddl_log_target_idx').on(t.target, t.executedAt)],
  // Instance-wide (the schema is shared): written by the owner during package installs; RLS on
  // with no policy and no grants, so the app role can't read or write it (migration 0018).
).enableRLS();

export const userViews = pgTable(
  'user_views',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** Entity key the view lists. */
    entity: text('entity').notNull(),
    name: text('name').notNull(),
    /** Columns, filters, quick filters, sort, page size (validated by the API's schema). */
    definition: jsonb('definition').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'user_views_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_views_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('user_views_user_entity_idx').on(t.userId, t.entity),
    uniqueIndex('user_views_name_uq').on(t.userId, t.entity, t.name),
    uniqueIndex('user_views_one_default_uq')
      .on(t.userId, t.entity)
      .where(sql`${t.isDefault}`),
    tenantIsolation(),
  ],
).enableRLS();

export const recordComments = pgTable(
  'record_comments',
  {
    ...standardColumns(),
    /** The record's company when the entity is company-scoped (for scoping and reports). */
    companyId: uuid('company_id'),
    entity: text('entity').notNull(),
    recordId: uuid('record_id').notNull(),
    body: text('body').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'record_comments_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('record_comments_record_idx').on(t.entity, t.recordId, t.createdAt),
    check('record_comments_body_check', sql`length(${t.body}) between 1 and 5000`),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * Instance-wide trusted clock and database identity for licensing (docs/05 §3.2/§4, P3-05). One
 * row. The app role can't touch the table; it calls `nexus_license_state()` (identity + max seen)
 * and `nexus_license_seen(ts)` (only moves forward) — SECURITY DEFINER functions, migration 0019.
 */
export const licenseClock = pgTable('license_clock', {
  id: integer('id').primaryKey().default(1),
  /** Random identity of this database; used when pg_control_system() isn't readable. */
  dbIdentity: text('db_identity').notNull(),
  maxSeen: timestamp('max_seen', { withTimezone: true }),
}).enableRLS();

/**
 * Integrity self-checks (docs/05 §6, P9-02): one row per component (`erp-api`, `erp-worker`,
 * `agent`, `metadata`). The app role can't touch the table: it reports through
 * `nexus_integrity_report(component, ok, problems)` (keeps the first failure time until the
 * check passes again) and reads `nexus_integrity_state()` — SECURITY DEFINER, migration 0022.
 */
export const integrityState = pgTable(
  'integrity_state',
  {
    component: text('component').primaryKey(),
    /** ok | failed */
    status: text('status').notNull(),
    problems: jsonb('problems').$type<string[]>().notNull().default([]),
    firstFailedAt: timestamp('first_failed_at', { withTimezone: true }),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('integrity_state_status_check', sql`${t.status} in ('ok', 'failed')`)],
).enableRLS();
