// Drizzle definitions of the payments tables for typed queries. The DDL is the module's own SQL
// migration (migrations/0000_payments_sslcommerz.sql, with RLS and checks); these must match it.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const total = (name: string) => money(name).notNull().default('0');
const tz = (name: string) => timestamp(name, { withTimezone: true });

export const payGateways = pgTable('pay_gateways', {
  ...standardColumns({ companyScoped: true }),
  gateway: text('gateway').notNull().default('sslcommerz'),
  mode: text('mode').notNull().default('sandbox'),
  storeId: text('store_id'),
  secretsEnc: text('secrets_enc'),
  publicUrl: text('public_url'),
  clearingAccountId: uuid('clearing_account_id'),
  chargesAccountId: uuid('charges_account_id'),
  linkValidDays: integer('link_valid_days').notNull().default(7),
  active: boolean('active').notNull().default(false),
  testedAt: tz('tested_at'),
  testResult: text('test_result'),
});

export const payLinks = pgTable('pay_links', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  partyId: uuid('party_id'),
  docNo: text('doc_no'),
  unitCode: text('unit_code'),
  amountKind: text('amount_kind').notNull().default('due_now'),
  amount: money('amount'),
  tokenHash: text('token_hash').notNull(),
  expiresAt: tz('expires_at').notNull(),
  status: text('status').notNull().default('active'),
  sentTo: text('sent_to'),
  sentAt: tz('sent_at'),
  paidAmount: total('paid_amount'),
  paidAt: tz('paid_at'),
  cancelReason: text('cancel_reason'),
  note: text('note'),
});

export const payTransactions = pgTable('pay_transactions', {
  ...standardColumns({ companyScoped: true }),
  linkId: uuid('link_id'),
  gatewayId: uuid('gateway_id').notNull(),
  bookingId: uuid('booking_id').notNull(),
  partyId: uuid('party_id'),
  tranId: text('tran_id').notNull(),
  mode: text('mode').notNull(),
  amount: money('amount').notNull(),
  currency: text('currency').notNull().default('BDT'),
  status: text('status').notNull().default('initiated'),
  sessionKey: text('session_key'),
  valId: text('val_id'),
  bankTranId: text('bank_tran_id'),
  cardType: text('card_type'),
  cardBrand: text('card_brand'),
  storeAmount: money('store_amount'),
  riskLevel: integer('risk_level'),
  riskTitle: text('risk_title'),
  tranDate: text('tran_date'),
  validatedAt: tz('validated_at'),
  ipnCount: integer('ipn_count').notNull().default(0),
  collectionId: uuid('collection_id'),
  collectionNo: text('collection_no'),
  settlementId: uuid('settlement_id'),
  fee: money('fee'),
  error: text('error'),
  raw: jsonb('raw'),
});

export const paySettlements = pgTable('pay_settlements', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  settlementDate: date('settlement_date').notNull(),
  bankAccountId: uuid('bank_account_id').notNull(),
  fileName: text('file_name'),
  reference: text('reference'),
  gross: total('gross'),
  fee: total('fee'),
  net: total('net'),
  lineCount: integer('line_count').notNull().default(0),
  status: text('status').notNull().default('posted'),
  voucherId: uuid('voucher_id'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
  note: text('note'),
});

export const paySettlementLines = pgTable('pay_settlement_lines', {
  ...standardColumns({ companyScoped: true }),
  settlementId: uuid('settlement_id').notNull(),
  transactionId: uuid('transaction_id').notNull(),
  tranId: text('tran_id').notNull(),
  gross: total('gross'),
  fee: total('fee'),
  net: total('net'),
});
