// Drizzle definitions of the accounting tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_accounting_core.sql, with RLS and the integrity triggers);
// these definitions must match it. Shared masters (`parties`, `cost_centers`) belong to
// core_admin; only their columns used here are declared.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  char,
  date,
  integer,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });

export const accAccounts = pgTable('acc_accounts', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  accountType: text('account_type').notNull(),
  parentId: uuid('parent_id'),
  isGroup: boolean('is_group').notNull().default(false),
  control: text('control').notNull().default('none'),
  cashBank: text('cash_bank').notNull().default('none'),
  requiresCostCenter: boolean('requires_cost_center').notNull().default(false),
  active: boolean('active').notNull().default(true),
});

export const accFiscalYears = pgTable('acc_fiscal_years', {
  ...standardColumns({ companyScoped: true }),
  name: text('name').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  status: text('status').notNull().default('open'),
});

export const accPeriods = pgTable('acc_periods', {
  ...standardColumns({ companyScoped: true }),
  fiscalYearId: uuid('fiscal_year_id').notNull(),
  periodNo: smallint('period_no').notNull(),
  name: text('name').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  locked: boolean('locked').notNull().default(false),
  lockedAt: tz('locked_at'),
  lockedBy: uuid('locked_by'),
});

export const accVouchers = pgTable('acc_vouchers', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  voucherType: text('voucher_type').notNull(),
  postingDate: date('posting_date').notNull(),
  narration: text('narration'),
  partyId: uuid('party_id'),
  currency: char('currency', { length: 3 }).notNull().default('BDT'),
  exchangeRate: numeric('exchange_rate', { precision: 18, scale: 6 }).notNull().default('1'),
  amount: money('amount').notNull().default('0'),
  totalDebit: money('total_debit').notNull().default('0'),
  totalCredit: money('total_credit').notNull().default('0'),
  status: text('status').notNull().default('draft'),
  sourceEntity: text('source_entity'),
  sourceId: uuid('source_id'),
  reversalOf: uuid('reversal_of'),
  reversedBy: uuid('reversed_by'),
  reversedAt: tz('reversed_at'),
  postedAt: tz('posted_at'),
  postedBy: uuid('posted_by'),
});

export const accVoucherLines = pgTable('acc_voucher_lines', {
  ...standardColumns({ companyScoped: true }),
  voucherId: uuid('voucher_id').notNull(),
  lineNo: integer('line_no').notNull().default(0),
  accountId: uuid('account_id').notNull(),
  partyId: uuid('party_id'),
  costCenterId: uuid('cost_center_id'),
  debit: money('debit').notNull().default('0'),
  credit: money('credit').notNull().default('0'),
  narration: text('narration'),
  chequeNo: text('cheque_no'),
  chequeDate: date('cheque_date'),
});

export const accLedgerEntries = pgTable('acc_ledger_entries', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  companyId: uuid('company_id').notNull(),
  createdAt: tz('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  voucherId: uuid('voucher_id').notNull(),
  lineNo: integer('line_no').notNull(),
  docNo: text('doc_no').notNull(),
  voucherType: text('voucher_type').notNull(),
  postingDate: date('posting_date').notNull(),
  accountId: uuid('account_id').notNull(),
  partyId: uuid('party_id'),
  costCenterId: uuid('cost_center_id'),
  currency: char('currency', { length: 3 }).notNull(),
  debit: money('debit').notNull().default('0'),
  credit: money('credit').notNull().default('0'),
  baseDebit: money('base_debit').notNull().default('0'),
  baseCredit: money('base_credit').notNull().default('0'),
  narration: text('narration'),
  sourceEntity: text('source_entity'),
  sourceId: uuid('source_id'),
});

export const accAccountMappings = pgTable('acc_account_mappings', {
  ...standardColumns({ companyScoped: true }),
  mappingKey: text('mapping_key').notNull(),
  accountId: uuid('account_id').notNull(),
  note: text('note'),
});
