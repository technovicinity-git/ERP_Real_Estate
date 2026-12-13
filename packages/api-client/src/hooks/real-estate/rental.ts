// Rental (P5-15): a lease and its actions — activate, bill now, end, receive rent, cancel a rent
// receipt. Each answer is the lease as it is now; lease lists and reports refresh.
import {
  BillLeaseResponseSchema,
  type CancelRentReceiptRequest,
  type EndLeaseRequest,
  LeaseDetailSchema,
  type ReceiveRentRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const leaseKeys = {
  one: (id: string) => ['real-estate', 'lease', id] as const,
};

export function useLease(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: leaseKeys.one(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/leases/${id}`, { schema: LeaseDetailSchema, signal }),
    enabled: !!id,
  });
}

function useLeaseMutation<T>(id: string, path: (body: T) => string, strip?: (body: T) => unknown) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: T) =>
      http.post(`/real-estate/leases/${id}${path(body)}`, {
        body: strip ? strip(body) : body,
        schema: LeaseDetailSchema,
      }),
    onSuccess: (data) => {
      qc.setQueryData(leaseKeys.one(id), data);
      void qc.invalidateQueries({ queryKey: entityKeys.entity('real_estate.lease') });
    },
  });
}

/** Draft → active: numbered, deposit invoiced, months due billed. */
export function useActivateLease(id: string) {
  return useLeaseMutation<{ version: number }>(id, () => '/activate');
}

/** Raises the invoices of the months due now (the daily job does the same). */
export function useBillLease(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: { version: number }) =>
      http.post(`/real-estate/leases/${id}/bill`, { body, schema: BillLeaseResponseSchema }),
    onSuccess: (data) => {
      qc.setQueryData(leaseKeys.one(id), data.lease);
    },
  });
}

export function useEndLease(id: string) {
  return useLeaseMutation<EndLeaseRequest>(id, () => '/end');
}

/** A rent receipt: pays the open invoices oldest first. */
export function useReceiveRent(id: string) {
  return useLeaseMutation<ReceiveRentRequest>(id, () => '/receipts');
}

export function useCancelRentReceipt(id: string) {
  return useLeaseMutation<CancelRentReceiptRequest & { receiptId: string }>(
    id,
    (b) => `/receipts/${b.receiptId}/cancel`,
    (b) => ({ reason: b.reason, version: b.version }),
  );
}
