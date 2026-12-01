// Standard columns and tenant isolation for business tables
// (AGENTS.md §3 rule 2, docs/06-DATABASE-SCHEMA.md §1, docs/02-ARCHITECTURE.md §5).
import { sql } from 'drizzle-orm';
import { integer, jsonb, pgPolicy, pgRole, timestamp, uuid } from 'drizzle-orm/pg-core';

import { newId } from './ids.js';

/**
 * Group role the application connects through (its login role `nexus_api` is a member).
 * Created by migration 0000_app_role; never a table owner, never a superuser, so RLS applies.
 */
export const APP_ROLE = 'nexus_app';
export const appRole = pgRole(APP_ROLE).existing();

/** Transaction-local tenant set by `withTenant()`. NULL when unset → policies match nothing. */
export const CURRENT_TENANT = sql.raw(`NULLIF(current_setting('app.tenant_id', true), '')::uuid`);

const tenantScoped = () => ({
  id: uuid('id').primaryKey().$defaultFn(newId),
  tenantId: uuid('tenant_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  /** Optimistic lock (07 §1: updates send `version`; mismatch → 409). */
  version: integer('version').notNull().default(1),
  /** Soft delete. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  /** Custom field values (docs/03 §5). */
  cf: jsonb('cf').$type<Record<string, unknown>>().notNull().default({}),
});

const companyScoped = () => ({
  ...tenantScoped(),
  companyId: uuid('company_id').notNull(),
});

type TenantScopedColumns = ReturnType<typeof tenantScoped>;
type CompanyScopedColumns = ReturnType<typeof companyScoped>;

/**
 * The standard columns every business table has. Company-scoped tables (most business
 * data) also get `company_id`. Call once per table — column builders are not reusable.
 */
export function standardColumns(options: { companyScoped: true }): CompanyScopedColumns;
export function standardColumns(options?: { companyScoped?: false }): TenantScopedColumns;
export function standardColumns(
  options: { companyScoped?: boolean } = {},
): TenantScopedColumns | CompanyScopedColumns {
  return options.companyScoped ? companyScoped() : tenantScoped();
}

/**
 * RLS policy for a tenant table: rows are visible and writable only when their tenant
 * column equals the transaction's `app.tenant_id`. Fails closed when no tenant is set.
 * Use in the table's extra config: `(t) => [tenantIsolation()]`.
 */
export function tenantIsolation(column: 'tenant_id' | 'id' = 'tenant_id') {
  const match = sql`${sql.identifier(column)} = ${CURRENT_TENANT}`;
  return pgPolicy('tenant_isolation', {
    as: 'permissive',
    for: 'all',
    to: appRole,
    using: match,
    withCheck: match,
  });
}
