// Purchase (08-MODULES/purchase-inventory.md "Purchase"; P6-03): the requisition's ordering
// progress, the comparative statement (requisition lines × suppliers' quotations, the selection
// per line) and making purchase orders from an approved statement or straight from a
// requisition. Requisitions, quotations, statements and orders themselves use the generic entity
// and workflow APIs.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

/** Decimal as text (quantities 4 dp, rates 4 dp, money 2 dp, percentages 2 dp). */
const Dec = z.string();

export const REQUISITION_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'closed',
  'cancelled',
] as const;
export const ORDER_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'partially_received',
  'received',
  'closed',
  'cancelled',
] as const;
export const COMPARISON_STATUSES = ['draft', 'pending_approval', 'approved', 'cancelled'] as const;

const OrderRef = z.object({
  id: z.uuid(),
  docNo: z.string().nullable(),
  supplier: z.string(),
  status: z.enum(ORDER_STATUSES),
  total: Dec,
});

export const RequisitionProgressSchema = z.object({
  requisition: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(REQUISITION_STATUSES),
    orderStatus: z.enum(['none', 'partial', 'ordered']),
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      itemCode: z.string(),
      itemName: z.string(),
      /** Base unit: requested, ordered and remaining are in it. */
      uom: z.string(),
      requested: Dec,
      ordered: Dec,
      remaining: Dec,
    }),
  ),
  quotations: z.array(
    z.object({ id: z.uuid(), docNo: z.string().nullable(), supplier: z.string(), total: Dec }),
  ),
  comparison: z
    .object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      status: z.enum(COMPARISON_STATUSES),
    })
    .nullable(),
  orders: z.array(OrderRef),
});
export type RequisitionProgress = z.infer<typeof RequisitionProgressSchema>;

export const ComparisonStatementSchema = z.object({
  comparison: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(COMPARISON_STATUSES),
    csDate: z.string(),
    version: z.number().int(),
    /** Draft: the selection can be changed. */
    editable: z.boolean(),
    requisitionId: z.uuid(),
    requisitionNo: z.string().nullable(),
    selectedTotal: Dec,
  }),
  suppliers: z.array(
    z.object({
      quotationId: z.uuid(),
      docNo: z.string().nullable(),
      supplierId: z.uuid(),
      supplier: z.string(),
      validUntil: z.string().nullable(),
      /** Validity passed on the statement's date: its offers can't be picked. */
      expired: z.boolean(),
      deliveryDays: z.number().int().nullable(),
      paymentTerms: z.string().nullable(),
      total: Dec,
    }),
  ),
  lines: z.array(
    z.object({
      requisitionLineId: z.uuid(),
      itemCode: z.string(),
      itemName: z.string(),
      uom: z.string(),
      qty: Dec,
      offers: z.array(
        z.object({
          quotationId: z.uuid(),
          quotationLineId: z.uuid(),
          qty: Dec,
          rate: Dec.nullable(),
          vatPct: Dec,
          amount: Dec.nullable(),
          lowest: z.boolean(),
          brand: z.string().nullable(),
        }),
      ),
      selected: z.object({ quotationLineId: z.uuid(), reason: z.string().nullable() }).nullable(),
    }),
  ),
  orders: z.array(OrderRef),
});
export type ComparisonStatement = z.infer<typeof ComparisonStatementSchema>;

export const ComparisonSelectionInputSchema = z.object({
  /** The statement's version (optimistic lock). */
  version: z.number().int().min(1),
  lines: z
    .array(
      z.object({
        requisitionLineId: z.uuid(),
        /** null = nothing picked for this line (it is left out of the orders). */
        quotationLineId: z.uuid().nullable(),
        reason: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .max(500),
});
export type ComparisonSelectionInput = z.infer<typeof ComparisonSelectionInputSchema>;

export const RequisitionOrderInputSchema = z.object({ supplierId: z.uuid() });
export type RequisitionOrderInput = z.infer<typeof RequisitionOrderInputSchema>;

export const CreatedOrdersResponseSchema = z.object({ orders: z.array(OrderRef) });
export type CreatedOrdersResponse = z.infer<typeof CreatedOrdersResponseSchema>;

// ------------------------------------------------------------------ receiving and bills (P6-04)

export const RECEIPT_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export const BILL_STATUSES = ['draft', 'pending_approval', 'posted', 'cancelled'] as const;
export const RECEIVING_STATUSES = ['none', 'partial', 'received'] as const;
export const BILLING_STATUSES = ['none', 'partial', 'billed'] as const;
export const MATCH_STATUSES = ['matched', 'within_tolerance', 'mismatch'] as const;

/** A purchase order's receiving card: per line ordered, received, billed; receipts and bills. */
export const OrderReceivingSchema = z.object({
  order: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(ORDER_STATUSES),
    receiptStatus: z.enum(RECEIVING_STATUSES),
    billStatus: z.enum(BILLING_STATUSES),
    supplier: z.string(),
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      itemCode: z.string(),
      itemName: z.string(),
      /** Kept in stock: billed only against goods receipts (3-way). */
      stocked: z.boolean(),
      /** The order line's unit: every quantity here is in it. */
      uom: z.string(),
      ordered: Dec,
      received: Dec,
      billed: Dec,
      toReceive: Dec,
    }),
  ),
  receipts: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      date: z.string(),
      challanNo: z.string().nullable(),
      status: z.enum(RECEIPT_STATUSES),
      value: Dec,
    }),
  ),
  bills: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      supplierInvoiceNo: z.string(),
      date: z.string(),
      status: z.enum(BILL_STATUSES),
      payable: Dec,
    }),
  ),
  /** Approved, with something still to come. */
  canReceive: z.boolean(),
  /** Received and unbilled, or non-stock / service lines still to bill. */
  canBill: z.boolean(),
});
export type OrderReceiving = z.infer<typeof OrderReceivingSchema>;

export const BillFromOrderInputSchema = z.object({
  supplierInvoiceNo: z.string().trim().min(1).max(80),
  supplierInvoiceDate: BusinessDate.nullable().optional(),
  /** The posting date; default today. */
  billDate: BusinessDate.nullable().optional(),
});
export type BillFromOrderInput = z.infer<typeof BillFromOrderInputSchema>;

export const CreatedDocumentSchema = z.object({ id: z.uuid(), docNo: z.string() });
export type CreatedDocument = z.infer<typeof CreatedDocumentSchema>;

/** A supplier bill matched to its order and receipts, with the journal it posts (or posted). */
export const BillMatchSchema = z.object({
  bill: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(BILL_STATUSES),
    supplier: z.string(),
    supplierInvoiceNo: z.string(),
    orderId: z.uuid(),
    orderNo: z.string().nullable(),
    /** Price above the order allowed without the variance approval (%). */
    tolerancePct: Dec,
    mismatchCount: z.number().int(),
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      itemCode: z.string(),
      itemName: z.string(),
      uom: z.string(),
      /** three_way = against a goods receipt; two_way = against the order only. */
      way: z.enum(['three_way', 'two_way']),
      ordered: Dec,
      receipt: z.object({ id: z.uuid(), docNo: z.string().nullable(), accepted: Dec }).nullable(),
      /** Billed on the order line by posted bills so far. */
      billedOnOrder: Dec,
      qty: Dec,
      rate: Dec,
      poRate: Dec,
      variancePct: Dec.nullable(),
      matchStatus: z.enum(MATCH_STATUSES),
      taxable: Dec,
      vatPct: Dec,
      vat: Dec,
      vdsPct: Dec,
      vds: Dec,
      tdsPct: Dec,
      tds: Dec,
    }),
  ),
  totals: z.object({
    taxable: Dec,
    vat: Dec,
    vds: Dec,
    tds: Dec,
    total: Dec,
    payable: Dec,
  }),
  journal: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      debit: Dec,
      credit: Dec,
    }),
  ),
  /** Why the journal can't be shown (e.g. a posting account is not mapped). */
  journalProblem: z.string().nullable(),
});
export type BillMatch = z.infer<typeof BillMatchSchema>;

// ------------------------------------------------------------------ work orders (P6-06)

export const WORK_ORDER_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'completed',
  'closed',
  'cancelled',
] as const;
export const RUNNING_BILL_STATUSES = ['draft', 'pending_approval', 'posted', 'cancelled'] as const;
export const ADVANCE_STATUSES = ['draft', 'posted', 'cancelled'] as const;

/** A work order's card: BOQ billed to date, advances, what it holds; its bills and advances. */
export const WorkOrderProgressSchema = z.object({
  workOrder: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(WORK_ORDER_STATUSES),
    title: z.string(),
    contractor: z.string(),
    total: Dec,
    billedTotal: Dec,
    billCount: z.number().int(),
    retentionPct: Dec,
    securityPct: Dec,
    advanceRecoveryPct: Dec,
    advanceAgreed: Dec,
    advancePaid: Dec,
    advanceRecovered: Dec,
    advanceOutstanding: Dec,
    retentionHeld: Dec,
    securityHeld: Dec,
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      boqCode: z.string().nullable(),
      description: z.string(),
      uom: z.string(),
      qty: Dec,
      rate: Dec,
      amount: Dec,
      billedQty: Dec,
      billedValue: Dec,
      /** Billed quantity as % of the BOQ quantity (may pass 100 with an overrun). */
      donePct: Dec,
    }),
  ),
  bills: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      billNo: z.number().int().nullable(),
      date: z.string(),
      status: z.enum(RUNNING_BILL_STATUSES),
      gross: Dec,
      netPayable: Dec,
    }),
  ),
  advances: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      date: z.string(),
      status: z.enum(ADVANCE_STATUSES),
      amount: Dec,
    }),
  ),
  /** The running bill still open (draft or waiting for approval), if any. */
  openBill: z.object({ id: z.uuid(), docNo: z.string().nullable() }).nullable(),
  /** Approved and no running bill open. */
  canBill: z.boolean(),
  /** Approved with some of the advance agreed still to pay. */
  canAdvance: z.boolean(),
  advanceLeft: Dec,
  /** Cash and bank accounts an advance may be paid from (when one can be paid). */
  payFrom: z.array(
    z.object({ id: z.uuid(), code: z.string(), name: z.string(), nameBn: z.string().nullable() }),
  ),
});
export type WorkOrderProgress = z.infer<typeof WorkOrderProgressSchema>;

export const ContractorAdvanceInputSchema = z.object({
  amount: z.string().regex(/^\d{1,16}(\.\d{1,2})?$/),
  payFromAccountId: z.uuid(),
  /** The day it is paid; default today. */
  advanceDate: BusinessDate.nullable().optional(),
  referenceNo: z.string().trim().max(80).nullable().optional(),
});
export type ContractorAdvanceInput = z.infer<typeof ContractorAdvanceInputSchema>;

/** A running bill's measurement against the BOQ, its deductions and the journal it posts. */
export const RunningBillMeasureSchema = z.object({
  bill: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    billNo: z.number().int().nullable(),
    status: z.enum(RUNNING_BILL_STATUSES),
    billDate: z.string(),
    workOrderId: z.uuid(),
    workOrderNo: z.string().nullable(),
    workOrderTitle: z.string(),
    contractor: z.string(),
    /** Measured beyond the BOQ quantity allowed by up to (%). */
    overrunPct: Dec,
  }),
  lines: z.array(
    z.object({
      id: z.uuid(),
      description: z.string(),
      uom: z.string(),
      boqQty: Dec,
      rate: Dec,
      previousQty: Dec,
      cumulativeQty: Dec,
      thisQty: Dec,
      amount: Dec,
      /** The most that may be measured to date. */
      limit: Dec,
    }),
  ),
  totals: z.object({
    previousGross: Dec,
    gross: Dec,
    cumulativeGross: Dec,
    retentionPct: Dec,
    retention: Dec,
    securityPct: Dec,
    security: Dec,
    advanceRecoveryPct: Dec,
    advanceRecovery: Dec,
    advanceOutstanding: Dec,
    vdsPct: Dec,
    vds: Dec,
    tdsPct: Dec,
    tds: Dec,
    netPayable: Dec,
  }),
  journal: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      debit: Dec,
      credit: Dec,
    }),
  ),
  journalProblem: z.string().nullable(),
});
export type RunningBillMeasure = z.infer<typeof RunningBillMeasureSchema>;
