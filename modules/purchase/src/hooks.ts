// Coded hooks the generic engine calls for purchase entities (`/e/:entity`, P6-03):
//   - purchase.requisition: only a draft is edited or deleted; a warehouse or site that is
//     active; each item once; after every save base quantities and the estimate are recomputed;
//   - purchase.quotation: against an approved requisition, from a supplier or contractor, once
//     per supplier; lines are the requisition's (filled in when a new quotation has none); the
//     requisition and supplier stay; a quotation used on a statement waiting for or past approval
//     is not changed;
//   - purchase.comparison: one open statement per approved requisition; only a draft is edited
//     or deleted (the selection is saved through its own endpoint);
//   - purchase.order: only a draft is edited or deleted; supplier and delivery place active; a
//     line tied to a requisition line has its item; nothing is received on a draft.
//   - purchase.grn (P6-04): against an approved order whose supplier and place it takes; lines
//     are the order's (filled in when none are given), accepted ≤ received, a reason for what is
//     rejected; only a draft is edited or deleted;
//   - purchase.bill (P6-04): against an approved or short-closed order; a supplier invoice once;
//     lines are the order's or its receipts' (filled in when none are given); only a draft is
//     edited or deleted.
// Workflow service hooks: approving a requisition, statement or order and cancelling or closing
// them (see PurchaseService); posting and cancelling receipts and bills (ReceiptService,
// BillService).
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import type { BillService } from './bill-service.js';
import {
  ENTITIES,
  type PurchaseService,
  rule,
  type TransitionHookContext,
} from './purchase-service.js';
import type { ReceiptService } from './receipt-service.js';
import { purQuotations } from './schema.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
}

/** Workflow service hooks (`serviceHook` of the purchase workflows). */
export const WORKFLOW_HOOKS = {
  requisitionApprove: 'purchase.requisition.submit',
  requisitionCancel: 'purchase.requisition.cancel',
  comparisonApprove: 'purchase.comparison.submit',
  comparisonCancel: 'purchase.comparison.cancel',
  orderApprove: 'purchase.order.submit',
  orderCancel: 'purchase.order.cancel',
  orderClose: 'purchase.order.close',
  receiptPost: 'purchase.grn.post',
  receiptCancel: 'purchase.grn.cancel',
  billPost: 'purchase.bill.submit',
  billCancel: 'purchase.bill.cancel',
} as const;

const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const idOf = (ctx: EntityHookContext) => str(ctx.previous?.['id']) ?? str(ctx.record['id']);
const nonZero = (v: unknown) =>
  (typeof v === 'string' || typeof v === 'number') && !new Decimal(v).isZero();

/** System quantities on child rows the client may not set (child rows skip read-only checks). */
function guardChildQty(rows: readonly Record<string, unknown>[] | undefined, key: string) {
  rows?.forEach((r, i) => {
    if (nonZero(r[key]))
      throw fieldError(`lines[${i}].${key}`, 'read_only', 'This is set by the system');
  });
}

export function purchaseHooks(
  service: PurchaseService,
  receiving?: { receipts: ReceiptService; bills: BillService },
): {
  entityHooks: Record<string, EntityHookSet>;
  workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>>;
} {
  const draftOnly = (ctx: EntityHookContext, code: string, what: string) => {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule(code, `Only a draft ${what} is changed or deleted`);
  };

  const requisition: EntityHookSet = {
    async beforeCreate(ctx) {
      const warehouse = str(ctx.record['warehouse_id']);
      if (warehouse) await service.warehouse(ctx.repo, warehouse);
      const lines = ctx.children?.['lines'];
      if (lines) service.checkRequisitionLines(lines);
      guardChildQty(lines, 'ordered_qty');
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'requisition_not_draft', 'requisition');
      const warehouse = str(value(ctx, 'warehouse_id'));
      if (warehouse && ctx.changed.includes('warehouse_id'))
        await service.warehouse(ctx.repo, warehouse);
      const lines = ctx.children?.['lines'];
      if (lines) service.checkRequisitionLines(lines);
      guardChildQty(lines, 'ordered_qty');
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'requisition_not_draft', 'requisition');
    },
    async afterCreate(ctx) {
      await service.recomputeRequisition(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await service.recomputeRequisition(ctx.repo, idOf(ctx)!);
    },
  };

  const quotation: EntityHookSet = {
    async beforeCreate(ctx) {
      const requisitionId = str(ctx.record['requisition_id']);
      const supplierId = str(ctx.record['supplier_id']);
      if (!requisitionId || !supplierId) return;
      await service.openRequisition(ctx.repo, requisitionId);
      await service.supplier(ctx.repo, supplierId);
      const [dup] = await ctx.repo.tx
        .select({ docNo: purQuotations.docNo })
        .from(purQuotations)
        .where(
          and(
            eq(purQuotations.requisitionId, requisitionId),
            eq(purQuotations.supplierId, supplierId),
            isNull(purQuotations.deletedAt),
          ),
        );
      if (dup)
        throw rule(
          'duplicate_quotation',
          `This supplier’s quotation ${dup.docNo ?? ''} is already recorded: edit it`,
          'supplier_id',
        );
      const lines = ctx.children?.['lines'];
      if (lines) await service.checkQuotationLines(ctx.repo, requisitionId, lines);
    },
    async beforeUpdate(ctx) {
      const fixed = ['requisition_id', 'supplier_id'].find((k) => ctx.changed.includes(k));
      if (fixed)
        throw rule(
          'quotation_fixed',
          'A quotation’s requisition and supplier stay: record a new quotation',
          fixed,
        );
      await service.assertQuotationEditable(ctx.repo, idOf(ctx)!);
      const lines = ctx.children?.['lines'];
      if (lines)
        await service.checkQuotationLines(ctx.repo, str(value(ctx, 'requisition_id'))!, lines);
    },
    async beforeDelete(ctx) {
      await service.assertQuotationEditable(ctx.repo, idOf(ctx)!, true);
    },
    async afterCreate(ctx) {
      await service.fillQuotationLines(ctx.repo, idOf(ctx)!);
      await service.recomputeQuotation(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await service.recomputeQuotation(ctx.repo, idOf(ctx)!);
    },
  };

  const comparison: EntityHookSet = {
    async beforeCreate(ctx) {
      const requisitionId = str(ctx.record['requisition_id']);
      if (!requisitionId) return;
      await service.openRequisition(ctx.repo, requisitionId);
      await service.assertNoOpenComparison(ctx.repo, requisitionId);
    },
    beforeUpdate(ctx) {
      draftOnly(ctx, 'comparison_not_draft', 'statement');
      if (ctx.changed.includes('requisition_id'))
        throw rule(
          'comparison_fixed',
          'A statement’s requisition stays: cancel it and make a new one',
          'requisition_id',
        );
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'comparison_not_draft', 'statement');
    },
  };

  const order: EntityHookSet = {
    async beforeCreate(ctx) {
      const supplier = str(ctx.record['supplier_id']);
      if (supplier) await service.supplier(ctx.repo, supplier);
      const warehouse = str(ctx.record['warehouse_id']);
      if (warehouse) await service.warehouse(ctx.repo, warehouse);
      const lines = ctx.children?.['lines'];
      guardChildQty(lines, 'received_qty');
      if (lines) await service.checkOrderLines(ctx.repo, lines);
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'order_not_draft', 'purchase order');
      const supplier = str(value(ctx, 'supplier_id'));
      if (supplier && ctx.changed.includes('supplier_id'))
        await service.supplier(ctx.repo, supplier);
      const warehouse = str(value(ctx, 'warehouse_id'));
      if (warehouse && ctx.changed.includes('warehouse_id'))
        await service.warehouse(ctx.repo, warehouse);
      const lines = ctx.children?.['lines'];
      guardChildQty(lines, 'received_qty');
      if (lines) await service.checkOrderLines(ctx.repo, lines);
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'order_not_draft', 'purchase order');
    },
    async afterCreate(ctx) {
      await service.recomputeOrder(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await service.recomputeOrder(ctx.repo, idOf(ctx)!);
    },
  };

  const receivingHooks: Record<string, EntityHookSet> = {};
  const receivingWorkflow: Record<string, (ctx: TransitionHookContext) => Promise<void>> = {};
  if (receiving) {
    const { receipts, bills } = receiving;
    receivingHooks[ENTITIES.receipt] = {
      async beforeCreate(ctx) {
        const orderId = str(ctx.record['order_id']);
        if (!orderId) return;
        await receipts.openOrder(ctx.repo, orderId);
        const lines = ctx.children?.['lines'];
        guardChildQty(lines, 'billed_qty');
        guardChildQty(lines, 'billed_value');
        if (lines) await receipts.checkLines(ctx.repo, orderId, lines);
      },
      async beforeUpdate(ctx) {
        draftOnly(ctx, 'receipt_not_draft', 'goods receipt');
        if (ctx.changed.includes('order_id'))
          throw rule('receipt_fixed', 'A receipt’s order stays: make a new receipt', 'order_id');
        const lines = ctx.children?.['lines'];
        guardChildQty(lines, 'billed_qty');
        guardChildQty(lines, 'billed_value');
        if (lines) await receipts.checkLines(ctx.repo, str(value(ctx, 'order_id'))!, lines);
      },
      beforeDelete(ctx) {
        draftOnly(ctx, 'receipt_not_draft', 'goods receipt');
      },
      async afterCreate(ctx) {
        await receipts.afterCreate(ctx.repo, idOf(ctx)!);
      },
      async afterUpdate(ctx) {
        await receipts.recompute(ctx.repo, idOf(ctx)!);
      },
    };
    const invoice = async (ctx: EntityHookContext, billId: string | null) => {
      const orderId = str(value(ctx, 'order_id'));
      const invoiceNo = str(value(ctx, 'supplier_invoice_no'));
      if (!orderId || !invoiceNo) return;
      const o = await bills.billableOrder(ctx.repo, orderId);
      await bills.assertNewInvoice(ctx.repo, o.supplierId, invoiceNo, billId);
    };
    receivingHooks[ENTITIES.bill] = {
      async beforeCreate(ctx) {
        await invoice(ctx, null);
        const lines = ctx.children?.['lines'];
        guardChildQty(lines, 'cleared_value');
        const orderId = str(ctx.record['order_id']);
        if (lines && orderId) await bills.checkLines(ctx.repo, orderId, lines);
      },
      async beforeUpdate(ctx) {
        draftOnly(ctx, 'bill_not_draft', 'supplier bill');
        if (ctx.changed.includes('order_id'))
          throw rule('bill_fixed', 'A bill’s order stays: make a new bill', 'order_id');
        if (ctx.changed.includes('supplier_invoice_no')) await invoice(ctx, idOf(ctx));
        const lines = ctx.children?.['lines'];
        guardChildQty(lines, 'cleared_value');
        if (lines) await bills.checkLines(ctx.repo, str(value(ctx, 'order_id'))!, lines);
      },
      beforeDelete(ctx) {
        draftOnly(ctx, 'bill_not_draft', 'supplier bill');
      },
      async afterCreate(ctx) {
        await bills.afterCreate(ctx.repo, idOf(ctx)!);
      },
      async afterUpdate(ctx) {
        await bills.recompute(ctx.repo, idOf(ctx)!);
      },
    };
    receivingWorkflow[WORKFLOW_HOOKS.receiptPost] = (ctx) => receipts.onPost(ctx);
    receivingWorkflow[WORKFLOW_HOOKS.receiptCancel] = (ctx) => receipts.onCancel(ctx);
    receivingWorkflow[WORKFLOW_HOOKS.billPost] = (ctx) => bills.onPost(ctx);
    receivingWorkflow[WORKFLOW_HOOKS.billCancel] = (ctx) => bills.onCancel(ctx);
  }

  return {
    entityHooks: {
      [ENTITIES.requisition]: requisition,
      [ENTITIES.quotation]: quotation,
      [ENTITIES.comparison]: comparison,
      [ENTITIES.order]: order,
      ...receivingHooks,
    },
    workflowHooks: {
      [WORKFLOW_HOOKS.requisitionApprove]: (ctx) => service.onRequisitionApproved(ctx),
      [WORKFLOW_HOOKS.requisitionCancel]: (ctx) => service.onRequisitionCancel(ctx),
      [WORKFLOW_HOOKS.comparisonApprove]: (ctx) => service.onComparisonApproved(ctx),
      [WORKFLOW_HOOKS.comparisonCancel]: (ctx) => service.onComparisonCancel(ctx),
      [WORKFLOW_HOOKS.orderApprove]: (ctx) => service.onOrderApproved(ctx),
      [WORKFLOW_HOOKS.orderCancel]: (ctx) => service.onOrderCancel(ctx),
      [WORKFLOW_HOOKS.orderClose]: (ctx) => service.onOrderClose(ctx),
      ...receivingWorkflow,
    },
  };
}
