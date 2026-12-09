// Sales — general (P7-06): the invoice's settlement card, a receipt's or credit note's allocation
// card, allocating what is left after posting, and the customer statement. Price lists,
// quotations, invoices, credit notes and receipts use the generic entity hooks; posting and
// approvals go through the workflow hooks.
import {
  CustomerStatementSchema,
  type SalesAllocateInput,
  SalesAllocationCardSchema,
  SalesInvoiceSettlementSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

/** Rule problems (more than is outstanding, nothing left) are shown by the screen. */
const SCREEN_HANDLES = { silent: true } as const;

export type SalesAllocationKind = 'receipt' | 'credit_note';

const PATHS: Record<SalesAllocationKind, string> = {
  receipt: 'receipts',
  credit_note: 'credit-notes',
};
const ENTITY: Record<SalesAllocationKind, string> = {
  receipt: 'sales.receipt',
  credit_note: 'sales.credit_note',
};

export const salesKeys = {
  all: ['sales'] as const,
  /** The record's version is part of the key: a saved or moved document refetches its card. */
  settlement: (invoiceId: string, version: number) =>
    ['sales', 'settlement', invoiceId, version] as const,
  allocation: (kind: SalesAllocationKind, id: string, version: number) =>
    ['sales', 'allocation', kind, id, version] as const,
  statement: (customerId: string, from: string, to: string) =>
    ['sales', 'statement', customerId, from, to] as const,
};

/** An invoice's receipts and credit notes, what is outstanding and the journal it posts. */
export function useInvoiceSettlement(invoiceId: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: salesKeys.settlement(invoiceId ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/sales/invoices/${invoiceId}/settlement`, {
        schema: SalesInvoiceSettlementSchema,
        signal,
      }),
    enabled: Boolean(invoiceId),
  });
}

/** A receipt's or credit note's allocations, the customer's open invoices and the journal. */
export function useSalesAllocation(kind: SalesAllocationKind, id: string | null, version = 0) {
  const http = useHttp();
  return useQuery({
    queryKey: salesKeys.allocation(kind, id ?? '', version),
    queryFn: ({ signal }) =>
      http.get(`/sales/${PATHS[kind]}/${id}/allocations`, {
        schema: SalesAllocationCardSchema,
        signal,
      }),
    enabled: Boolean(id),
  });
}

/** Allocates what a posted receipt or credit note has left (no rows = earliest due first). */
export function useAllocateSales(kind: SalesAllocationKind, id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: SalesAllocateInput) =>
      http.post(`/sales/${PATHS[kind]}/${id}/allocate`, {
        body,
        schema: SalesAllocationCardSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: salesKeys.all });
      void qc.invalidateQueries({ queryKey: entityKeys.record(ENTITY[kind], id) });
      void qc.invalidateQueries({ queryKey: entityKeys.lists(ENTITY[kind]) });
      void qc.invalidateQueries({ queryKey: entityKeys.entity('sales.invoice') });
    },
  });
}

/** A customer's statement from sales documents for a period, with aging. */
export function useCustomerStatement(customerId: string | null, from: string, to: string) {
  const http = useHttp();
  return useQuery({
    queryKey: salesKeys.statement(customerId ?? '', from, to),
    queryFn: ({ signal }) =>
      http.get(`/sales/customers/${customerId}/statement`, {
        query: { from, to },
        schema: CustomerStatementSchema,
        signal,
      }),
    enabled: Boolean(customerId) && Boolean(from) && Boolean(to) && from <= to,
  });
}
