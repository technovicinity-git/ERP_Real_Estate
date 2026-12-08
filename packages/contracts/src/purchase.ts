// Purchase (08-MODULES/purchase-inventory.md "Purchase"; P6-03): the requisition's ordering
// progress, the comparative statement (requisition lines × suppliers' quotations, the selection
// per line) and making purchase orders from an approved statement or straight from a
// requisition. Requisitions, quotations, statements and orders themselves use the generic entity
// and workflow APIs.
import { z } from 'zod';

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
