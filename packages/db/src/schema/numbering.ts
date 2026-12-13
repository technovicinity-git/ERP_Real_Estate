// Number series (docs/03 §10, 06 numbering, P1-09).
//
// `number_series`: how a company numbers one document type (optionally per branch). Business
// table (standard columns, lock, soft delete, audit through the repository). At most one active
// series per (company, document type, branch) — branch null = company-wide, counted once.
//
// `number_series_counters`: the last number issued per series and period (`all`, `2026`,
// `FY2026`, `2026-12`). Incremented with an upsert inside the document's transaction: the row
// lock is held until commit and a rollback undoes the increment, so committed numbers have no
// gaps and parallel transactions never get the same number.
//
// `number_draft_seq`: temporary numbers for drafts (`DRAFT-000123`); gaps don't matter there.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { branches, companies, tenants } from './core.js';

export const RESET_POLICIES = ['never', 'yearly', 'fiscal_yearly', 'monthly'] as const;
export type ResetPolicy = (typeof RESET_POLICIES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const numberSeries = pgTable(
  'number_series',
  {
    ...standardColumns({ companyScoped: true }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    /** Document type key declared in a module manifest (`re.money_receipt`). */
    docType: text('doc_type').notNull(),
    format: text('format').notNull(),
    resetPolicy: text('reset_policy').$type<ResetPolicy>().notNull(),
    /** null = company-wide; a branch series must contain `{BR}`. */
    branchId: uuid('branch_id'),
    /** First number of every period (e.g. continuing from an old system). */
    startValue: bigint('start_value', { mode: 'number' }).notNull().default(1),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'number_series_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'number_series_company_id_fk',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'number_series_branch_id_fk',
      columns: [t.branchId],
      foreignColumns: [branches.id],
    }).onDelete('restrict'),
    index('number_series_tenant_id_idx').on(t.tenantId),
    uniqueIndex('number_series_company_key_uq')
      .on(t.companyId, t.key)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('number_series_one_active_uq')
      // coalesce: a company-wide series (branch null) counts once, like NULLS NOT DISTINCT.
      .on(
        t.companyId,
        t.docType,
        sql`coalesce(${t.branchId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      )
      .where(sql`${t.active} and ${t.deletedAt} is null`),
    check('number_series_key_check', sql`${t.key} ~ '^[a-z][a-z0-9_.-]{0,63}$'`),
    check('number_series_reset_policy_check', sql`${t.resetPolicy} in (${inList(RESET_POLICIES)})`),
    check('number_series_start_value_check', sql`${t.startValue} >= 1`),
    tenantIsolation(),
  ],
).enableRLS();

export const numberSeriesCounters = pgTable(
  'number_series_counters',
  {
    tenantId: uuid('tenant_id').notNull(),
    seriesId: uuid('series_id').notNull(),
    periodKey: text('period_key').notNull(),
    lastValue: bigint('last_value', { mode: 'number' }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'number_series_counters_pk', columns: [t.seriesId, t.periodKey] }),
    foreignKey({
      name: 'number_series_counters_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'number_series_counters_series_id_fk',
      columns: [t.seriesId],
      foreignColumns: [numberSeries.id],
    }).onDelete('restrict'),
    index('number_series_counters_tenant_id_idx').on(t.tenantId),
    check('number_series_counters_last_value_check', sql`${t.lastValue} >= 1`),
    tenantIsolation(),
  ],
).enableRLS();

export const numberDraftSeq = pgSequence('number_draft_seq', { startWith: 1, cache: 1 });
