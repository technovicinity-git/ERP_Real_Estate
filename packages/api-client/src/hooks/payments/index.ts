// Online payments (P8-04, P8-05): the gateway set-up and its test, making a payment link,
// checking a transaction with the gateway, settlement preview and import (staff); the pay page,
// starting a payment and the result (public, no session). Links, transactions and settlements
// are listed with the generic entity hooks; cancelling goes through the workflow hooks.
import {
  type CreatePayLink,
  PayLinkCreatedSchema,
  PaymentGatewaySchema,
  PaymentGatewayTestSchema,
  PayTransactionCheckSchema,
  PublicPayPageSchema,
  PublicPayResultSchema,
  PublicPayStartSchema,
  type SavePaymentGateway,
  type SettlementImport,
  SettlementImportedSchema,
  SettlementPreviewSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

/** Rule problems (gateway not ready, over what is owed) are shown by the screen. */
const SCREEN_HANDLES = { silent: true } as const;
/** The customer's pages: no session, problems shown on the page. */
const PUBLIC = { public: true, silent: true } as const;

export const paymentKeys = {
  all: ['payments'] as const,
  gateway: () => ['payments', 'gateway'] as const,
  page: (token: string) => ['payments', 'public', 'page', token] as const,
  result: (tranId: string) => ['payments', 'public', 'result', tranId] as const,
};

export function usePaymentGateway(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: paymentKeys.gateway(),
    queryFn: ({ signal }) =>
      http.get('/payments/gateway', { schema: PaymentGatewaySchema, signal }),
    enabled,
  });
}

export function useSavePaymentGateway() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: SavePaymentGateway) =>
      http.put('/payments/gateway', { body, schema: PaymentGatewaySchema }),
    onSuccess: (data) => qc.setQueryData(paymentKeys.gateway(), data),
  });
}

export function useTestPaymentGateway() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post('/payments/gateway/test', {
        body: {},
        schema: PaymentGatewayTestSchema,
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: paymentKeys.gateway() }),
  });
}

export function useCreatePayLink() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: CreatePayLink) =>
      http.post('/payments/links', { body, schema: PayLinkCreatedSchema }),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: entityKeys.lists('payments_sslcommerz.link') }),
  });
}

/** Asks the gateway about a transaction; the record and its lists refresh afterwards. */
export function useCheckPayTransaction(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/payments/transactions/${id}/check`, {
        body: {},
        schema: PayTransactionCheckSchema,
      }),
    onSettled: () => qc.invalidateQueries({ queryKey: entityKeys.all }),
  });
}

export function useSettlementPreview() {
  const http = useHttp();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: { fileId: string; mapping?: SettlementImport['mapping'] }) =>
      http.post('/payments/settlements/preview', {
        body,
        schema: SettlementPreviewSchema,
      }),
  });
}

export function useImportSettlement() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: SettlementImport) =>
      http.post('/payments/settlements', {
        body,
        schema: SettlementImportedSchema,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: entityKeys.all }),
  });
}

// ---------------------------------------------------------------- public (no session)

export function usePublicPayPage(token: string) {
  const http = useHttp();
  return useQuery({
    meta: PUBLIC,
    queryKey: paymentKeys.page(token),
    queryFn: ({ signal }) =>
      http.get(`/public/payments/links/${encodeURIComponent(token)}`, {
        schema: PublicPayPageSchema,
        signal,
      }),
    retry: false,
  });
}

export function useStartPublicPayment(token: string) {
  const http = useHttp();
  return useMutation({
    meta: PUBLIC,
    mutationFn: () =>
      http.post(`/public/payments/links/${encodeURIComponent(token)}/start`, {
        body: {},
        schema: PublicPayStartSchema,
      }),
  });
}

/** The attempt's result; asked again every few seconds while still open (IPN on its way). */
export function usePublicPayResult(tranId: string | null) {
  const http = useHttp();
  return useQuery({
    meta: PUBLIC,
    queryKey: paymentKeys.result(tranId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/public/payments/result/${encodeURIComponent(tranId ?? '')}`, {
        schema: PublicPayResultSchema,
        signal,
      }),
    enabled: Boolean(tranId),
    retry: false,
    refetchInterval: (q) => (q.state.data?.status === 'initiated' ? 4000 : false),
  });
}
