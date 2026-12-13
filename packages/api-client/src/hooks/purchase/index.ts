// Purchase (P6-03): the requisition's ordering card, the comparative statement (matrix and
// selection) and making purchase orders. P6-04: the order's receiving card, a goods receipt or
// supplier bill made from an order, and a bill's match with the journal it posts. P6-06: a work
// order's card, a running bill or contractor advance made from it, and a running bill's
// measurement. Requisitions, quotations, statements, orders and work orders use the generic
// entity hooks; approvals go through the workflow hooks.
import {
  type BillFromOrderInput,
  BillFromOrderInputSchema,
  BillMatchSchema,
  type ComparisonSelectionInput,
  ComparisonSelectionInputSchema,
  ComparisonStatementSchema,
  type ContractorAdvanceInput,
  ContractorAdvanceInputSchema,
  CreatedDocumentSchema,
  CreatedOrdersResponseSchema,
  OrderReceivingSchema,
  RequisitionProgressSchema,
  RunningBillMeasureSchema,
  WorkOrderProgressSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { workflowKeys } from '../workflow/index.js';

/** Rule problems (a reason needed, nothing left to order) are shown by the screen. */
const SCREEN_HANDLES = { silent: true } as const;

export const purchaseKeys = {
  all: ['purchase'] as const,
  progress: (requisitionId: string) => ['purchase', 'progress', requisitionId] as const,
  statement: (comparisonId: string) => ['purchase', 'statement', comparisonId] as const,
  /** The record's version is part of the key: a saved or moved document refetches its card. */
  receiving: (orderId: string, version: number) =>
    ['purchase', 'receiving', orderId, version] as const,
  match: (billId: string, version: number) => ['purchase', 'match', billId, version] as const,
  workOrder: (workOrderId: string, version: number) =>
    ['purchase', 'work-order', workOrderId, version] as const,
  measure: (billId: string, version: number) =>
    ['purchase', 'running-bill', billId, version] as const,
};

/** A requisition's lines ordered so far, its quotations, statement and orders. */
export function useRequisitionProgress(requisitionId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.progress(requisitionId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/purchase/requisitions/${requisitionId}/progress`, {
        schema: RequisitionProgressSchema,
        signal,
      }),
    enabled: Boolean(requisitionId),
  });
}

/** The comparative statement: requisition lines × suppliers' offers and the current choice. */
export function useComparisonStatement(comparisonId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.statement(comparisonId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/purchase/comparisons/${comparisonId}/statement`, {
        schema: ComparisonStatementSchema,
        signal,
      }),
    enabled: Boolean(comparisonId),
  });
}

/** Saves the choice per line (draft statements; another than the lowest needs a reason). */
export function useSaveComparisonSelection(comparisonId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: ComparisonSelectionInput) =>
      http.put(`/purchase/comparisons/${comparisonId}/selection`, {
        body: ComparisonSelectionInputSchema.parse(body),
        schema: ComparisonStatementSchema,
      }),
    onSuccess: (out) => {
      qc.setQueryData(purchaseKeys.statement(comparisonId), out);
      void qc.invalidateQueries({
        queryKey: entityKeys.record('purchase.comparison', comparisonId),
      });
      void qc.invalidateQueries({
        queryKey: workflowKeys.record('purchase.comparison', comparisonId),
      });
    },
  });
}

function useOrdersMade() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: purchaseKeys.all });
    void qc.invalidateQueries({ queryKey: entityKeys.lists('purchase.order') });
  };
}

/** Draft purchase orders from an approved statement, one per chosen supplier. */
export function useOrdersFromComparison(comparisonId: string) {
  const http = useHttp();
  const done = useOrdersMade();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/purchase/comparisons/${comparisonId}/orders`, {
        body: {},
        schema: CreatedOrdersResponseSchema,
      }),
    onSuccess: done,
  });
}

/** A draft purchase order for what is left on a requisition, without quotations. */
export function useOrderFromRequisition(requisitionId: string) {
  const http = useHttp();
  const done = useOrdersMade();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (supplierId: string) =>
      http.post(`/purchase/requisitions/${requisitionId}/orders`, {
        body: { supplierId },
        schema: CreatedOrdersResponseSchema,
      }),
    onSuccess: done,
  });
}

/** An order's lines received and billed, its goods receipts and supplier bills. */
export function useOrderReceiving(orderId: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.receiving(orderId ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/purchase/orders/${orderId}/receiving`, { schema: OrderReceivingSchema, signal }),
    enabled: Boolean(orderId),
  });
}

/** A supplier bill matched to its order and receipts, and the journal it posts. */
export function useBillMatch(billId: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.match(billId ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/purchase/bills/${billId}/match`, { schema: BillMatchSchema, signal }),
    enabled: Boolean(billId),
  });
}

function useReceivingChanged(entity: 'purchase.grn' | 'purchase.bill') {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: purchaseKeys.all });
    void qc.invalidateQueries({ queryKey: entityKeys.lists(entity) });
  };
}

/** A draft goods receipt of what is still to come on an approved order. */
export function useReceiveOrder(orderId: string) {
  const http = useHttp();
  const done = useReceivingChanged('purchase.grn');
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/purchase/orders/${orderId}/receipts`, {
        body: {},
        schema: CreatedDocumentSchema,
      }),
    onSuccess: done,
  });
}

/** A draft supplier bill of everything billable on the order (a supplier invoice once). */
export function useBillOrder(orderId: string) {
  const http = useHttp();
  const done = useReceivingChanged('purchase.bill');
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: BillFromOrderInput) =>
      http.post(`/purchase/orders/${orderId}/bills`, {
        body: BillFromOrderInputSchema.parse(body),
        schema: CreatedDocumentSchema,
      }),
    onSuccess: done,
  });
}

/** A work order's BOQ billed to date, advances, what it holds, its bills and advances. */
export function useWorkOrderProgress(workOrderId: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.workOrder(workOrderId ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/purchase/work-orders/${workOrderId}/progress`, {
        schema: WorkOrderProgressSchema,
        signal,
      }),
    enabled: Boolean(workOrderId),
  });
}

/** A running bill's measurement against the BOQ, its deductions and the journal it posts. */
export function useRunningBillMeasure(billId: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: purchaseKeys.measure(billId ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/purchase/running-bills/${billId}/measurement`, {
        schema: RunningBillMeasureSchema,
        signal,
      }),
    enabled: Boolean(billId),
  });
}

function useWorkChanged(entity: 'purchase.running_bill' | 'purchase.contractor_advance') {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: purchaseKeys.all });
    void qc.invalidateQueries({ queryKey: entityKeys.lists(entity) });
  };
}

/** A draft running bill of the work order's BOQ, measured to date as billed so far. */
export function useCreateRunningBill(workOrderId: string) {
  const http = useHttp();
  const done = useWorkChanged('purchase.running_bill');
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/purchase/work-orders/${workOrderId}/running-bills`, {
        body: {},
        schema: CreatedDocumentSchema,
      }),
    onSuccess: done,
  });
}

/** A draft advance to the contractor on the work order (posted from its own document). */
export function useCreateContractorAdvance(workOrderId: string) {
  const http = useHttp();
  const done = useWorkChanged('purchase.contractor_advance');
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: ContractorAdvanceInput) =>
      http.post(`/purchase/work-orders/${workOrderId}/advances`, {
        body: ContractorAdvanceInputSchema.parse(body),
        schema: CreatedDocumentSchema,
      }),
    onSuccess: done,
  });
}
