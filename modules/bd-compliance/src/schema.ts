// Drizzle definitions of the BD compliance tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_bd_compliance.sql, with RLS and checks); these must match it.
import { standardColumns } from '@nexus/db';
import { boolean, date, integer, numeric, pgTable, text, uuid } from 'drizzle-orm/pg-core';

const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const pct = (name: string) => numeric(name, { precision: 5, scale: 2 });
const total = (name: string) => money(name).notNull().default('0');

export const bdVatRates = pgTable('bd_vat_rates', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull(),
  rate: pct('rate').notNull(),
  propertyKind: text('property_kind'),
  areaFrom: numeric('area_from', { precision: 18, scale: 4 }),
  areaTo: numeric('area_to', { precision: 18, scale: 4 }),
  districts: text('districts'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  active: boolean('active').notNull().default(true),
  note: text('note'),
});

export const bdWithholdingRates = pgTable('bd_withholding_rates', {
  ...standardColumns({ companyScoped: true }),
  kind: text('kind').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  appliesTo: text('applies_to').notNull().default('both'),
  isDefault: boolean('is_default').notNull().default(false),
  rate: pct('rate').notNull(),
  rateNoTin: pct('rate_no_tin'),
  minAmount: total('min_amount'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  active: boolean('active').notNull().default(true),
  slabCount: integer('slab_count').notNull().default(0),
  note: text('note'),
});

export const bdWithholdingSlabs = pgTable('bd_withholding_slabs', {
  ...standardColumns({ companyScoped: true }),
  rateId: uuid('rate_id').notNull(),
  amountFrom: money('amount_from').notNull().default('0'),
  amountTo: money('amount_to'),
  rate: pct('rate').notNull(),
});

export const bdPartyTaxProfiles = pgTable('bd_party_tax_profiles', {
  ...standardColumns({ companyScoped: true }),
  partyId: uuid('party_id').notNull(),
  vdsRateId: uuid('vds_rate_id'),
  tdsRateId: uuid('tds_rate_id'),
  vdsExempt: boolean('vds_exempt').notNull().default(false),
  tdsExempt: boolean('tds_exempt').notNull().default(false),
  note: text('note'),
});

export const bdWithholdings = pgTable('bd_withholdings', {
  ...standardColumns({ companyScoped: true }),
  kind: text('kind').notNull(),
  partyId: uuid('party_id').notNull(),
  sourceEntity: text('source_entity').notNull(),
  sourceId: uuid('source_id').notNull(),
  sourceDocNo: text('source_doc_no'),
  sourceDate: date('source_date').notNull(),
  baseAmount: money('base_amount').notNull(),
  rate: numeric('rate', { precision: 7, scale: 4 }),
  amount: money('amount').notNull(),
  status: text('status').notNull().default('open'),
  depositId: uuid('deposit_id'),
  certificateId: uuid('certificate_id'),
  cancelledOn: date('cancelled_on'),
});

export const bdTaxDeposits = pgTable('bd_tax_deposits', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  kind: text('kind').notNull(),
  depositDate: date('deposit_date').notNull(),
  periodFrom: date('period_from'),
  periodTo: date('period_to'),
  challanNo: text('challan_no'),
  challanDate: date('challan_date'),
  bankName: text('bank_name'),
  accountId: uuid('account_id').notNull(),
  amount: total('amount'),
  lineCount: integer('line_count').notNull().default(0),
  status: text('status').notNull().default('draft'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
  note: text('note'),
});

export const bdTaxDepositLines = pgTable('bd_tax_deposit_lines', {
  ...standardColumns({ companyScoped: true }),
  depositId: uuid('deposit_id').notNull(),
  withholdingId: uuid('withholding_id').notNull(),
  partyId: uuid('party_id'),
  sourceDocNo: text('source_doc_no'),
  amount: total('amount'),
});

export const bdCertificates = pgTable('bd_certificates', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  kind: text('kind').notNull(),
  partyId: uuid('party_id').notNull(),
  issueDate: date('issue_date').notNull(),
  periodFrom: date('period_from'),
  periodTo: date('period_to'),
  baseAmount: total('base_amount'),
  amount: total('amount'),
  lineCount: integer('line_count').notNull().default(0),
  status: text('status').notNull().default('draft'),
  issuedOn: date('issued_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
  note: text('note'),
});

export const bdCertificateLines = pgTable('bd_certificate_lines', {
  ...standardColumns({ companyScoped: true }),
  certificateId: uuid('certificate_id').notNull(),
  withholdingId: uuid('withholding_id').notNull(),
  sourceDocNo: text('source_doc_no'),
  sourceDate: date('source_date'),
  baseAmount: total('base_amount'),
  amount: total('amount'),
});
