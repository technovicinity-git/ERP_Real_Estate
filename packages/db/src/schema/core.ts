// Core platform tables (docs/06-DATABASE-SCHEMA.md §2). P0-04 creates tenants and
// companies; branches, users and the rest follow in P1-01.
import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';

/** One customer organization. V1: exactly one per instance (docs/02 §5). */
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tenants_status_check', sql`${t.status} in ('active', 'suspended')`),
    // A tenant row is visible only to itself.
    tenantIsolation('id'),
  ],
).enableRLS();

/** A legal entity inside a tenant. */
export const companies = pgTable(
  'companies',
  {
    ...standardColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    legalName: text('legal_name'),
    bin: text('bin'),
    tin: text('tin'),
    tradeLicense: text('trade_license'),
    address: jsonb('address').$type<Record<string, unknown>>(),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('BDT'),
    /** Month the fiscal year starts (BD default: July). */
    fiscalYearStart: smallint('fiscal_year_start').notNull().default(7),
    logoFileId: uuid('logo_file_id'),
    letterheadFileId: uuid('letterhead_file_id'),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'companies_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('companies_tenant_id_idx').on(t.tenantId),
    uniqueIndex('companies_tenant_code_uq')
      .on(t.tenantId, t.code)
      .where(sql`${t.deletedAt} is null`),
    check('companies_fiscal_year_start_check', sql`${t.fiscalYearStart} between 1 and 12`),
    check('companies_base_currency_check', sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    tenantIsolation(),
  ],
).enableRLS();
