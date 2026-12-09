// Drizzle definitions of the sales tables for typed queries. The DDL is the module's own SQL
// migration (migrations/0000_sales_core.sql, with RLS and checks); these must match it.
import { standardColumns } from '@nexus/db';
import { boolean, date, integer, numeric, pgTable, text, uuid } from 'drizzle-orm/pg-core';

const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });
const rate = (name: string) => numeric(name, { precision: 18, scale: 4 });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const pct = (name: string) => numeric(name, { precision: 5, scale: 2 });
const total = (name: string) => money(name).notNull().default('0');

export const salPriceLists = pgTable('sal_price_lists', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  partyId: uuid('party_id'),
  validFrom: date('valid_from'),
  validTo: date('valid_to'),
  isDefault: boolean('is_default').notNull().default(false),
  active: boolean('active').notNull().default(true),
  itemCount: integer('item_count').notNull().default(0),
  note: text('note'),
});

export const salPriceListItems = pgTable('sal_price_list_items', {
  ...standardColumns({ companyScoped: true }),
  priceListId: uuid('price_list_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  rate: rate('rate').notNull(),
  vatPct: pct('vat_pct'),
  note: text('note'),
});

const lineColumns = () => ({
  itemId: uuid('item_id'),
  description: text('description'),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  rate: rate('rate'),
  discountPct: pct('discount_pct').notNull().default('0'),
  vatPct: pct('vat_pct'),
  discount: money('discount'),
  taxable: money('taxable'),
  vat: money('vat'),
  amount: money('amount'),
});

export const salQuotations = pgTable('sal_quotations', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  quotationDate: date('quotation_date').notNull(),
  validUntil: date('valid_until'),
  customerId: uuid('customer_id').notNull(),
  priceListId: uuid('price_list_id'),
  reference: text('reference'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  discountTotal: total('discount_total'),
  taxableTotal: total('taxable_total'),
  vatTotal: total('vat_total'),
  total: total('total'),
  invoiceId: uuid('invoice_id'),
});

export const salQuotationLines = pgTable('sal_quotation_lines', {
  ...standardColumns({ companyScoped: true }),
  quotationId: uuid('quotation_id').notNull(),
  ...lineColumns(),
  note: text('note'),
});

export const salInvoices = pgTable('sal_invoices', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  invoiceDate: date('invoice_date').notNull(),
  dueDate: date('due_date'),
  customerId: uuid('customer_id').notNull(),
  quotationId: uuid('quotation_id'),
  priceListId: uuid('price_list_id'),
  warehouseId: uuid('warehouse_id'),
  costCenterId: uuid('cost_center_id'),
  reference: text('reference'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  discountTotal: total('discount_total'),
  taxableTotal: total('taxable_total'),
  vatTotal: total('vat_total'),
  total: total('total'),
  costTotal: total('cost_total'),
  received: total('received'),
  credited: total('credited'),
  outstanding: total('outstanding'),
  paymentStatus: text('payment_status').notNull().default('unpaid'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const salInvoiceLines = pgTable('sal_invoice_lines', {
  ...standardColumns({ companyScoped: true }),
  invoiceId: uuid('invoice_id').notNull(),
  ...lineColumns(),
  costCenterId: uuid('cost_center_id'),
  unitCost: rate('unit_cost'),
  cost: money('cost'),
  creditedQty: qty('credited_qty').notNull().default('0'),
  note: text('note'),
});

export const salCreditNotes = pgTable('sal_credit_notes', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  creditDate: date('credit_date').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  customerId: uuid('customer_id'),
  reason: text('reason').notNull(),
  returnToStock: boolean('return_to_stock').notNull().default(false),
  warehouseId: uuid('warehouse_id'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  taxableTotal: total('taxable_total'),
  vatTotal: total('vat_total'),
  total: total('total'),
  costTotal: total('cost_total'),
  applied: total('applied'),
  unapplied: total('unapplied'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const salCreditNoteLines = pgTable('sal_credit_note_lines', {
  ...standardColumns({ companyScoped: true }),
  creditNoteId: uuid('credit_note_id').notNull(),
  invoiceLineId: uuid('invoice_line_id').notNull(),
  itemId: uuid('item_id'),
  description: text('description'),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  rate: rate('rate'),
  vatPct: pct('vat_pct'),
  taxable: money('taxable'),
  vat: money('vat'),
  amount: money('amount'),
  unitCost: rate('unit_cost'),
  cost: money('cost'),
  note: text('note'),
});

export const salReceipts = pgTable('sal_receipts', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  receiptDate: date('receipt_date').notNull(),
  customerId: uuid('customer_id').notNull(),
  method: text('method').notNull().default('cash'),
  depositAccountId: uuid('deposit_account_id').notNull(),
  referenceNo: text('reference_no'),
  amount: money('amount').notNull(),
  vdsAmount: total('vds_amount'),
  aitAmount: total('ait_amount'),
  settled: total('settled'),
  allocated: total('allocated'),
  unallocated: total('unallocated'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const salReceiptAllocations = pgTable('sal_receipt_allocations', {
  ...standardColumns({ companyScoped: true }),
  receiptId: uuid('receipt_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amount: money('amount').notNull(),
  allocatedOn: date('allocated_on'),
  note: text('note'),
});

export const salCreditAllocations = pgTable('sal_credit_allocations', {
  ...standardColumns({ companyScoped: true }),
  creditNoteId: uuid('credit_note_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amount: money('amount').notNull(),
  allocatedOn: date('allocated_on').notNull(),
});
