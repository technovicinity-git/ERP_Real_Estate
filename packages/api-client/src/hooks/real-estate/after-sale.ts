// After the sale (P5-11, P5-12): waivers, cancellation with its refunds, transfers, registration
// and handover. Approvals run through the workflow (`useRecordTransition`); every change refreshes
// the real-estate queries (Sale 360°, lists, grid).
import {
  CancellationDetailSchema,
  type CancellationPreviewRequest,
  CancellationPreviewSchema,
  type CreateCancellationRequest,
  type CreateTransferRequest,
  type CreateWaiverRequest,
  HandoverSchema,
  type PayRefundRequest,
  RegistrationSchema,
  TransferSchema,
  TransitionResponseSchema,
  type UpdateHandoverRequest,
  type UpdateRegistrationRequest,
  WaiverSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { workflowKeys } from '../workflow/index.js';

const refresh = (qc: ReturnType<typeof useQueryClient>, entity?: string) =>
  Promise.all([
    qc.invalidateQueries({ queryKey: ['real-estate'] }),
    qc.invalidateQueries({ queryKey: workflowKeys.all }),
    ...(entity ? [qc.invalidateQueries({ queryKey: entityKeys.entity(entity) })] : []),
  ]);

/**
 * A workflow transition of an after-sale record (`apply`, `approve`, `withdraw`, `complete`):
 * 200 done or 202 waiting for approval; Sale 360° refreshes.
 */
export function useRecordTransition(entity: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({
      id,
      transition,
      comment,
    }: {
      id: string;
      transition: string;
      comment?: string;
    }) =>
      http.post(`/e/${entity}/${id}/transition`, {
        body: { transition, ...(comment ? { comment } : {}) },
        schema: TransitionResponseSchema,
      }),
    onSuccess: () => refresh(qc, entity),
  });
}

export function useCreateWaiver() {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: CreateWaiverRequest) =>
      http.post('/real-estate/waivers', { body, schema: WaiverSchema }),
  });
}

/** What a cancellation would refund now (server-side). */
export function useCancellationPreview(input: CancellationPreviewRequest | null) {
  const http = useHttp();
  return useQuery({
    queryKey: ['real-estate', 'cancellation-preview', input],
    queryFn: ({ signal }) =>
      http.post('/real-estate/cancellations/preview', {
        body: input,
        schema: CancellationPreviewSchema,
        signal,
      }),
    enabled: !!input,
    meta: { silent: true },
  });
}

export function useCreateCancellation() {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: CreateCancellationRequest) =>
      http.post('/real-estate/cancellations', { body, schema: CancellationDetailSchema }),
  });
}

export function useCancellation(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: ['real-estate', 'cancellations', id ?? ''],
    queryFn: ({ signal }) =>
      http.get(`/real-estate/cancellations/${id}`, { schema: CancellationDetailSchema, signal }),
    enabled: !!id,
  });
}

export function usePayRefund(cancellationId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ refundId, body }: { refundId: string; body: PayRefundRequest }) =>
      http.post(`/real-estate/cancellations/${cancellationId}/refunds/${refundId}/pay`, {
        body,
        schema: CancellationDetailSchema,
      }),
    onSuccess: (d) => {
      qc.setQueryData(['real-estate', 'cancellations', d.id], d);
      void refresh(qc, 'real_estate.cancellation');
    },
  });
}

export function useCreateTransfer() {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: CreateTransferRequest) =>
      http.post('/real-estate/transfers', { body, schema: TransferSchema }),
  });
}

export function useStartRegistration(saleId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post(`/real-estate/sales/${saleId}/registration`, { schema: RegistrationSchema }),
    onSuccess: () => refresh(qc),
  });
}

export function useUpdateRegistration(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateRegistrationRequest) =>
      http.patch(`/real-estate/registrations/${id}`, { body, schema: RegistrationSchema }),
    onSuccess: () => refresh(qc),
  });
}

export function useCompleteRegistration(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (version: number) =>
      http.post(`/real-estate/registrations/${id}/complete`, {
        body: { version },
        schema: RegistrationSchema,
      }),
    onSuccess: () => refresh(qc),
  });
}

export function useStartHandover(saleId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post(`/real-estate/sales/${saleId}/handover`, { schema: HandoverSchema }),
    onSuccess: () => refresh(qc),
  });
}

export function useUpdateHandover(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateHandoverRequest) =>
      http.patch(`/real-estate/handovers/${id}`, { body, schema: HandoverSchema }),
    onSuccess: () => refresh(qc),
  });
}
