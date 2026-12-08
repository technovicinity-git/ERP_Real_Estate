// Drizzle definitions of the purchase tables for typed queries. The DDL is the module's own SQL
// migration (migrations/0000_purchase_core.sql, with RLS and checks); these must match it.
import { standardColumns } from '@nexus/db';
import { boolean, date, integer, numeric, pgTable, text, uuid } from 'drizzle-orm/pg-core';

const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });
const rate = (name: string) => numeric(name, { precision: 18, scale: 4 });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const pct = (name: string) => numeric(name, { precision: 5, scale: 2 });

export const purRequisitions = pgTable('pur_requisitions', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  requisitionDate: date('requisition_date').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  requiredBy: date('required_by'),
  priority: text('priority').notNull().default('normal'),
  purpose: text('purpose').notNull(),
  status: text('status').notNull().default('draft'),
  orderStatus: text('order_status').notNull().default('none'),
  lineCount: integer('line_count').notNull().default(0),
  estimatedTotal: money('estimated_total').notNull().default('0'),
  approvedOn: date('approved_on'),
});

export const purRequisitionLines = pgTable('pur_requisition_lines', {
  ...standardColumns({ companyScoped: true }),
  requisitionId: uuid('requisition_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  estRate: rate('est_rate'),
  estAmount: money('est_amount'),
  orderedQty: qty('ordered_qty').notNull().default('0'),
  note: text('note'),
});

export const purQuotations = pgTable('pur_quotations', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  requisitionId: uuid('requisition_id').notNull(),
  supplierId: uuid('supplier_id').notNull(),
  quotationDate: date('quotation_date').notNull(),
  validUntil: date('valid_until'),
  supplierRef: text('supplier_ref'),
  deliveryDays: integer('delivery_days'),
  paymentTerms: text('payment_terms'),
  note: text('note'),
  total: money('total').notNull().default('0'),
});

export const purQuotationLines = pgTable('pur_quotation_lines', {
  ...standardColumns({ companyScoped: true }),
  quotationId: uuid('quotation_id').notNull(),
  requisitionLineId: uuid('requisition_line_id').notNull(),
  /** Copied from the requisition line by the service. */
  itemId: uuid('item_id'),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  rate: rate('rate'),
  vatPct: pct('vat_pct').notNull().default('0'),
  amount: money('amount'),
  brand: text('brand'),
});

export const purComparisons = pgTable('pur_comparisons', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  requisitionId: uuid('requisition_id').notNull(),
  csDate: date('cs_date').notNull(),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  selectedTotal: money('selected_total').notNull().default('0'),
  lineCount: integer('line_count').notNull().default(0),
  approvedOn: date('approved_on'),
});

export const purComparisonLines = pgTable('pur_comparison_lines', {
  ...standardColumns({ companyScoped: true }),
  comparisonId: uuid('comparison_id').notNull(),
  requisitionLineId: uuid('requisition_line_id').notNull(),
  quotationLineId: uuid('quotation_line_id').notNull(),
  quotationId: uuid('quotation_id').notNull(),
  supplierId: uuid('supplier_id').notNull(),
  itemId: uuid('item_id').notNull(),
  qty: qty('qty').notNull(),
  rate: rate('rate').notNull(),
  vatPct: pct('vat_pct').notNull().default('0'),
  amount: money('amount').notNull(),
  lowest: boolean('lowest').notNull().default(false),
  reason: text('reason'),
});

export const purOrders = pgTable('pur_orders', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  orderDate: date('order_date').notNull(),
  supplierId: uuid('supplier_id').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  expectedDate: date('expected_date'),
  comparisonId: uuid('comparison_id'),
  supplierRef: text('supplier_ref'),
  paymentTerms: text('payment_terms'),
  terms: text('terms'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  subtotal: money('subtotal').notNull().default('0'),
  discountTotal: money('discount_total').notNull().default('0'),
  vatTotal: money('vat_total').notNull().default('0'),
  total: money('total').notNull().default('0'),
  approvedOn: date('approved_on'),
  receiptStatus: text('receipt_status').notNull().default('none'),
  billStatus: text('bill_status').notNull().default('none'),
});

export const purOrderLines = pgTable('pur_order_lines', {
  ...standardColumns({ companyScoped: true }),
  orderId: uuid('order_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  rate: rate('rate').notNull(),
  discountPct: pct('discount_pct').notNull().default('0'),
  vatPct: pct('vat_pct').notNull().default('0'),
  amount: money('amount'),
  requisitionLineId: uuid('requisition_line_id'),
  receivedQty: qty('received_qty').notNull().default('0'),
  receivedValue: money('received_value').notNull().default('0'),
  billedQty: qty('billed_qty').notNull().default('0'),
  deliveryDate: date('delivery_date'),
  note: text('note'),
});

// ------------------------------------------------------------------ P6-04 receipts and bills

export const purGrns = pgTable('pur_grns', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  grnDate: date('grn_date').notNull(),
  orderId: uuid('order_id').notNull(),
  supplierId: uuid('supplier_id'),
  warehouseId: uuid('warehouse_id'),
  challanNo: text('challan_no'),
  challanDate: date('challan_date'),
  vehicleNo: text('vehicle_no'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  totalValue: money('total_value').notNull().default('0'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const purGrnLines = pgTable('pur_grn_lines', {
  ...standardColumns({ companyScoped: true }),
  grnId: uuid('grn_id').notNull(),
  orderLineId: uuid('order_line_id').notNull(),
  itemId: uuid('item_id'),
  uomId: uuid('uom_id'),
  receivedQty: qty('received_qty').notNull(),
  acceptedQty: qty('accepted_qty').notNull(),
  rejectedQty: qty('rejected_qty').notNull().default('0'),
  rejectionReason: text('rejection_reason'),
  baseQty: qty('base_qty'),
  unitCost: rate('unit_cost'),
  value: money('value'),
  billedQty: qty('billed_qty').notNull().default('0'),
  billedValue: money('billed_value').notNull().default('0'),
  note: text('note'),
});

export const purBills = pgTable('pur_bills', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  billDate: date('bill_date').notNull(),
  orderId: uuid('order_id').notNull(),
  supplierId: uuid('supplier_id'),
  supplierInvoiceNo: text('supplier_invoice_no').notNull(),
  supplierInvoiceDate: date('supplier_invoice_date'),
  dueDate: date('due_date'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  mismatchCount: integer('mismatch_count').notNull().default(0),
  taxableTotal: money('taxable_total').notNull().default('0'),
  vatTotal: money('vat_total').notNull().default('0'),
  vdsTotal: money('vds_total').notNull().default('0'),
  tdsTotal: money('tds_total').notNull().default('0'),
  total: money('total').notNull().default('0'),
  payable: money('payable').notNull().default('0'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const purBillLines = pgTable('pur_bill_lines', {
  ...standardColumns({ companyScoped: true }),
  billId: uuid('bill_id').notNull(),
  orderLineId: uuid('order_line_id').notNull(),
  grnLineId: uuid('grn_line_id'),
  itemId: uuid('item_id'),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  rate: rate('rate').notNull(),
  poRate: rate('po_rate'),
  vatPct: pct('vat_pct').notNull().default('0'),
  vdsPct: pct('vds_pct').notNull().default('0'),
  tdsPct: pct('tds_pct').notNull().default('0'),
  taxable: money('taxable'),
  vat: money('vat'),
  vds: money('vds'),
  tds: money('tds'),
  amount: money('amount'),
  variancePct: numeric('variance_pct', { precision: 9, scale: 2 }),
  matchStatus: text('match_status'),
  clearedValue: money('cleared_value'),
  note: text('note'),
});
