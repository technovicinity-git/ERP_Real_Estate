// Sales and money receipts (P5-09, P5-10): Sale 360°, its timeline, the receive-payment screen's
// search, server-side allocation preview, deposit accounts and today's receipts, and saving a
// receipt with an Idempotency-Key (one per user action, reused when the save is retried).
import {
  AllocationPreviewSchema,
  type CancelCollectionRequest,
  CollectionDetailSchema,
  CollectionSearchResponseSchema,
  type CreateCollectionRequest,
  DepositAccountsResponseSchema,
  RecentCollectionsResponseSchema,
  SaleDetailSchema,
  type SendReminderRequest,
  SendReminderResponseSchema,
  TimelineResponseSchema,
  TransitionResponseSchema,
  type UpdateSaleRequest,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { workflowKeys } from '../workflow/index.js';

export const saleKeys = {
  all: ['real-estate', 'sales'] as const,
  detail: (id: string) => ['real-estate', 'sales', id] as const,
  timeline: (id: string) => ['real-estate', 'sales', id, 'timeline'] as const,
  ofBooking: (bookingId: string) => ['real-estate', 'bookings', bookingId, 'sale'] as const,
};
export const collectionKeys = {
  all: ['real-estate', 'collections'] as const,
  search: (q: string) => ['real-estate', 'collections', 'search', q] as const,
  preview: (bookingId: string, amount: string, date: string) =>
    ['real-estate', 'collections', 'preview', bookingId, amount, date] as const,
  deposit: () => ['real-estate', 'collections', 'deposit-accounts'] as const,
  recent: () => ['real-estate', 'collections', 'recent'] as const,
  detail: (id: string) => ['real-estate', 'collections', id] as const,
};

/** Sale 360°: header, cards, schedule, receipts and history. */
export function useSale(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: saleKeys.detail(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/sales/${id}`, { schema: SaleDetailSchema, signal }),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}

export function useSaleTimeline(id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: saleKeys.timeline(id),
    queryFn: ({ signal }) =>
      http
        .get(`/real-estate/sales/${id}/timeline`, { schema: TimelineResponseSchema, signal })
        .then((r) => r.items),
    enabled,
  });
}

export function useUpdateSale(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateSaleRequest) =>
      http.patch(`/real-estate/sales/${id}`, { body, schema: SaleDetailSchema }),
    onSuccess: (d) => qc.setQueryData(saleKeys.detail(d.id), d),
  });
}

/** "Send reminder" on Sale 360 (P5-17): queues the SMS that fits to the primary applicant. */
export function useSendSaleReminder(id: string) {
  const http = useHttp();
  return useMutation({
    mutationFn: (body: SendReminderRequest) =>
      http.post(`/real-estate/sales/${id}/remind`, { body, schema: SendReminderResponseSchema }),
  });
}

const BookingSaleSchema = z.object({
  sale: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
});

/** The sale made from a booking (null before `convert`). */
export function useBookingSale(bookingId: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: saleKeys.ofBooking(bookingId),
    queryFn: ({ signal }) =>
      http
        .get(`/real-estate/bookings/${bookingId}/sale`, { schema: BookingSaleSchema, signal })
        .then((r) => r.sale),
    enabled,
  });
}

/**
 * Makes the sale of a confirmed booking (workflow transition `convert`) and returns it
 * (`{ id, docNo }`); bookings, grid and lists refresh.
 */
export function useConvertBooking(bookingId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: async () => {
      await http.post(`/e/real_estate.booking/${bookingId}/transition`, {
        body: { transition: 'convert' },
        schema: TransitionResponseSchema,
      });
      const out = await http.get(`/real-estate/bookings/${bookingId}/sale`, {
        schema: BookingSaleSchema,
      });
      return out.sale;
    },
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['real-estate'] }),
        qc.invalidateQueries({ queryKey: workflowKeys.all }),
        qc.invalidateQueries({ queryKey: entityKeys.entity('real_estate.booking') }),
      ]),
  });
}

/** Sales and confirmed bookings by unit, number, customer or phone. */
export function useCollectionSearch(q: string) {
  const http = useHttp();
  const text = q.trim();
  return useQuery({
    queryKey: collectionKeys.search(text),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/collections/search', {
          schema: CollectionSearchResponseSchema,
          signal,
          query: { q: text },
        })
        .then((r) => r.items),
    enabled: text.length > 0,
    staleTime: 10_000,
  });
}

/** What a payment would settle (server-side Decimal; the screen never sums money). */
export function useAllocationPreview(input: {
  bookingId: string | null;
  amount: string | null;
  receiptDate: string;
}) {
  const http = useHttp();
  return useQuery({
    queryKey: collectionKeys.preview(input.bookingId ?? '', input.amount ?? '', input.receiptDate),
    queryFn: ({ signal }) =>
      http.post('/real-estate/collections/preview', {
        body: {
          bookingId: input.bookingId,
          amount: input.amount,
          receiptDate: input.receiptDate,
        },
        schema: AllocationPreviewSchema,
        signal,
      }),
    enabled: !!input.bookingId && !!input.amount,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  });
}

export function useDepositAccounts() {
  const http = useHttp();
  return useQuery({
    queryKey: collectionKeys.deposit(),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/collections/deposit-accounts', {
          schema: DepositAccountsResponseSchema,
          signal,
        })
        .then((r) => r.items),
    staleTime: 5 * 60_000,
  });
}

/** Today's receipts by the signed-in user (reprint). */
export function useRecentCollections() {
  const http = useHttp();
  return useQuery({
    queryKey: collectionKeys.recent(),
    queryFn: ({ signal }) =>
      http
        .get('/real-estate/collections/recent', { schema: RecentCollectionsResponseSchema, signal })
        .then((r) => r.items),
  });
}

/**
 * Saves a money receipt. `key` is the Idempotency-Key of this user action: the same key on a
 * retry returns the receipt saved the first time (never two receipts).
 */
export function useCreateCollection() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ body, key }: { body: CreateCollectionRequest; key: string }) =>
      http.post('/real-estate/collections', {
        body,
        schema: CollectionDetailSchema,
        idempotencyKey: key,
      }),
    onSuccess: (d) => {
      qc.setQueryData(collectionKeys.detail(d.id), d);
      void qc.invalidateQueries({ queryKey: ['real-estate'] });
      void qc.invalidateQueries({ queryKey: entityKeys.entity('real_estate.collection') });
    },
  });
}

export function useCollection(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: collectionKeys.detail(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/collections/${id}`, { schema: CollectionDetailSchema, signal }),
    enabled: !!id,
  });
}

export function useCancelCollection(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: CancelCollectionRequest) =>
      http.post(`/real-estate/collections/${id}/cancel`, { body, schema: CollectionDetailSchema }),
    onSuccess: (d) => {
      qc.setQueryData(collectionKeys.detail(d.id), d);
      void qc.invalidateQueries({ queryKey: ['real-estate'] });
    },
  });
}
