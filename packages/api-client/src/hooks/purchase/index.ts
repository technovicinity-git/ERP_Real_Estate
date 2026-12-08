// Purchase (P6-03): the requisition's ordering card, the comparative statement (matrix and
// selection) and making purchase orders. Requisitions, quotations, statements and orders use the
// generic entity hooks; approvals go through the workflow hooks.
import {
  type ComparisonSelectionInput,
  ComparisonSelectionInputSchema,
  ComparisonStatementSchema,
  CreatedOrdersResponseSchema,
  RequisitionProgressSchema,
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
