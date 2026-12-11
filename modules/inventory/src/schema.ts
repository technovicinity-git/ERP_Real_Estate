// Drizzle definitions of the inventory tables for typed queries. The DDL is the module's own SQL
// migrations (0000_inventory_core.sql with RLS, the immutable-ledger trigger and the report
// views; 0001_stock_movements.sql for issues, transfers, adjustments and counts); these must match.
import { standardColumns } from '@nexus/db';
import {
  bigint,
  boolean,
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });

export const invUoms = pgTable('inv_uoms', {
  ...standardColumns(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  wholeOnly: boolean('whole_only').notNull().default(false),
  active: boolean('active').notNull().default(true),
});

export const invItemCategories = pgTable('inv_item_categories', {
  ...standardColumns(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  parentId: uuid('parent_id'),
  active: boolean('active').notNull().default(true),
});

export const invItems = pgTable('inv_items', {
  ...standardColumns(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  categoryId: uuid('category_id'),
  itemType: text('item_type').notNull().default('stock'),
  baseUomId: uuid('base_uom_id').notNull(),
  reorderLevel: qty('reorder_level'),
  reorderQty: qty('reorder_qty'),
  specification: text('specification'),
  active: boolean('active').notNull().default(true),
});

export const invItemUoms = pgTable('inv_item_uoms', {
  ...standardColumns(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id').notNull(),
  factor: numeric('factor', { precision: 18, scale: 6 }).notNull(),
});

export const invWarehouses = pgTable('inv_warehouses', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull().default('warehouse'),
  costCenterId: uuid('cost_center_id').notNull(),
  address: text('address'),
  keeperId: uuid('keeper_id'),
  active: boolean('active').notNull().default(true),
});

export const invStockMoves = pgTable('inv_stock_moves', {
  ...standardColumns({ companyScoped: true }),
  seq: bigint('seq', { mode: 'number' }).generatedAlwaysAsIdentity(),
  moveDate: date('move_date').notNull(),
  kind: text('kind').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  qty: qty('qty').notNull(),
  value: money('value').notNull(),
  qtyAfter: qty('qty_after').notNull(),
  valueAfter: money('value_after').notNull(),
  costCenterId: uuid('cost_center_id'),
  sourceEntity: text('source_entity').notNull(),
  sourceId: uuid('source_id').notNull(),
  sourceLineId: uuid('source_line_id'),
  sourceNo: text('source_no'),
  reversesId: uuid('reverses_id'),
  note: text('note'),
});

export const invStockBalances = pgTable('inv_stock_balances', {
  ...standardColumns({ companyScoped: true }),
  warehouseId: uuid('warehouse_id').notNull(),
  itemId: uuid('item_id').notNull(),
  qty: qty('qty').notNull().default('0'),
  value: money('value').notNull().default('0'),
  lastMoveDate: date('last_move_date'),
});

export const invStockOpenings = pgTable('inv_stock_openings', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  openingDate: date('opening_date').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  totalValue: money('total_value').notNull().default('0'),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const invStockOpeningLines = pgTable('inv_stock_opening_lines', {
  ...standardColumns({ companyScoped: true }),
  openingId: uuid('opening_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  rate: numeric('rate', { precision: 18, scale: 4 }).notNull(),
  amount: money('amount'),
  baseQty: qty('base_qty'),
});

// ---------------------------------------------------------------- P6-05 (0001_stock_movements)

const rate = (name: string) => numeric(name, { precision: 18, scale: 4 });
const posting = () => ({
  status: text('status').notNull().default('draft'),
  lineCount: integer('line_count').notNull().default(0),
  voucherId: uuid('voucher_id'),
  postedOn: date('posted_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const invStockIssues = pgTable('inv_stock_issues', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  issueDate: date('issue_date').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  costCenterId: uuid('cost_center_id'),
  issuedTo: text('issued_to'),
  purpose: text('purpose'),
  note: text('note'),
  totalValue: money('total_value').notNull().default('0'),
  ...posting(),
});

export const invStockIssueLines = pgTable('inv_stock_issue_lines', {
  ...standardColumns({ companyScoped: true }),
  issueId: uuid('issue_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  value: money('value'),
  note: text('note'),
});

export const invStockTransfers = pgTable('inv_stock_transfers', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  transferDate: date('transfer_date').notNull(),
  fromWarehouseId: uuid('from_warehouse_id').notNull(),
  toWarehouseId: uuid('to_warehouse_id').notNull(),
  note: text('note'),
  totalValue: money('total_value').notNull().default('0'),
  ...posting(),
});

export const invStockTransferLines = pgTable('inv_stock_transfer_lines', {
  ...standardColumns({ companyScoped: true }),
  transferId: uuid('transfer_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  qty: qty('qty').notNull(),
  baseQty: qty('base_qty'),
  value: money('value'),
  note: text('note'),
});

export const invStockAdjustments = pgTable('inv_stock_adjustments', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  adjustmentDate: date('adjustment_date').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  reason: text('reason').notNull(),
  note: text('note'),
  valueIn: money('value_in').notNull().default('0'),
  valueOut: money('value_out').notNull().default('0'),
  ...posting(),
});

export const invStockAdjustmentLines = pgTable('inv_stock_adjustment_lines', {
  ...standardColumns({ companyScoped: true }),
  adjustmentId: uuid('adjustment_id').notNull(),
  itemId: uuid('item_id').notNull(),
  uomId: uuid('uom_id'),
  direction: text('direction').notNull(),
  qty: qty('qty').notNull(),
  rate: rate('rate'),
  baseQty: qty('base_qty'),
  value: money('value'),
  note: text('note'),
});

export const invStockCounts = pgTable('inv_stock_counts', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  countDate: date('count_date').notNull(),
  warehouseId: uuid('warehouse_id').notNull(),
  categoryId: uuid('category_id'),
  note: text('note'),
  loadedAt: timestamp('loaded_at', { withTimezone: true }),
  uncountedCount: integer('uncounted_count').notNull().default(0),
  differenceCount: integer('difference_count').notNull().default(0),
  shortageValue: money('shortage_value').notNull().default('0'),
  excessValue: money('excess_value').notNull().default('0'),
  ...posting(),
});

export const invStockCountLines = pgTable('inv_stock_count_lines', {
  ...standardColumns({ companyScoped: true }),
  countId: uuid('count_id').notNull(),
  itemId: uuid('item_id').notNull(),
  systemQty: qty('system_qty'),
  countedQty: qty('counted_qty'),
  differenceQty: qty('difference_qty'),
  rate: rate('rate'),
  value: money('value'),
  note: text('note'),
});
