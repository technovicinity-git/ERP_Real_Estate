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

// ---------------------------------------------------------------- banking (P4-04, P4-05)

export const accBankAccounts = pgTable('acc_bank_accounts', {
  ...standardColumns({ companyScoped: true }),
  accountId: uuid('account_id').notNull(),
  bankName: text('bank_name').notNull(),
  branchName: text('branch_name'),
  accountNo: text('account_no'),
  routingNo: text('routing_no'),
  currency: char('currency', { length: 3 }).notNull().default('BDT'),
  active: boolean('active').notNull().default(true),
});

export const accChequeBooks = pgTable('acc_cheque_books', {
  ...standardColumns({ companyScoped: true }),
  bankAccountId: uuid('bank_account_id').notNull(),
  prefix: text('prefix'),
  firstNo: integer('first_no').notNull(),
  lastNo: integer('last_no').notNull(),
  nextNo: integer('next_no').notNull(),
  active: boolean('active').notNull().default(true),
});

export const accCheques = pgTable('acc_cheques', {
  ...standardColumns({ companyScoped: true }),
  direction: text('direction').notNull(),
  mode: text('mode').notNull(),
  status: text('status').notNull().default('pending'),
  chequeNo: text('cheque_no').notNull(),
  chequeDate: date('cheque_date').notNull(),
  amount: money('amount').notNull(),
  partyId: uuid('party_id'),
  drawerBank: text('drawer_bank'),
  bankAccountId: uuid('bank_account_id'),
  chequeBookId: uuid('cheque_book_id'),
  counterAccountId: uuid('counter_account_id'),
  voucherId: uuid('voucher_id'),
  ledgerEntryId: uuid('ledger_entry_id'),
  clearVoucherId: uuid('clear_voucher_id'),
  undoVoucherId: uuid('undo_voucher_id'),
  chargesVoucherId: uuid('charges_voucher_id'),
  receivedOn: date('received_on').notNull(),
  clearedOn: date('cleared_on'),
  bouncedOn: date('bounced_on'),
  cancelledOn: date('cancelled_on'),
  reason: text('reason'),
  narration: text('narration'),
});

export const accBankStatements = pgTable('acc_bank_statements', {
  ...standardColumns({ companyScoped: true }),
  bankAccountId: uuid('bank_account_id').notNull(),
  fileName: text('file_name'),
  statementFrom: date('statement_from').notNull(),
  statementTo: date('statement_to').notNull(),
  closingBalance: money('closing_balance'),
  lineCount: integer('line_count').notNull(),
});

export const accBankStatementLines = pgTable('acc_bank_statement_lines', {
  ...standardColumns({ companyScoped: true }),
  statementId: uuid('statement_id').notNull(),
  bankAccountId: uuid('bank_account_id').notNull(),
  lineNo: integer('line_no').notNull(),
  txnDate: date('txn_date').notNull(),
  description: text('description'),
  reference: text('reference'),
  withdrawal: money('withdrawal').notNull().default('0'),
  deposit: money('deposit').notNull().default('0'),
  balance: money('balance'),
});

export const accBankReconciliations = pgTable('acc_bank_reconciliations', {
  ...standardColumns({ companyScoped: true }),
  bankAccountId: uuid('bank_account_id').notNull(),
  ledgerEntryId: uuid('ledger_entry_id').notNull(),
  statementLineId: uuid('statement_line_id'),
  clearedOn: date('cleared_on').notNull(),
});
