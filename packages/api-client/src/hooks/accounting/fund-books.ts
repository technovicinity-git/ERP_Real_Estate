// Fund books and inter-book transfers (P5b-01, accounting.md §1.1): the books the user works
// in, a book's accounts with the transfer defaults, and drafting/approving/cancelling transfers.
import {
  BookAccountsResponseSchema,
  BookListResponseSchema,
  type CreateInterBookTransferRequest,
  InterBookTransferListResponseSchema,
  InterBookTransferResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const fundBookKeys = {
  books: () => ['accounting', 'books'] as const,
  bookAccounts: (id: string) => ['accounting', 'books', id, 'accounts'] as const,
  transfers: (status?: string) => ['accounting', 'inter-book-transfers', status ?? 'all'] as const,
  allTransfers: () => ['accounting', 'inter-book-transfers'] as const,
};

export function useBooks() {
  const http = useHttp();
  return useQuery({
    queryKey: fundBookKeys.books(),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/books', { schema: BookListResponseSchema, signal })
        .then((r) => r.items),
    staleTime: 60_000,
  });
}

/** Postable accounts of another book (to receive into), with its default accounts. */
export function useBookAccounts(bookId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: fundBookKeys.bookAccounts(bookId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/accounting/books/${bookId}/accounts`, {
        schema: BookAccountsResponseSchema,
        signal,
      }),
    enabled: Boolean(bookId),
    staleTime: 60_000,
  });
}

export function useInterBookTransfers(status?: 'draft' | 'posted' | 'cancelled') {
  const http = useHttp();
  return useQuery({
    queryKey: fundBookKeys.transfers(status),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/inter-book-transfers', {
          schema: InterBookTransferListResponseSchema,
          signal,
          ...(status ? { query: { status } } : {}),
        })
        .then((r) => r.items),
  });
}

function useTransferMutation<V, R>(run: (http: ReturnType<typeof useHttp>, vars: V) => Promise<R>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation<R, Error, V>({
    mutationFn: (vars: V) => run(http, vars),
    onSuccess: () => void qc.invalidateQueries({ queryKey: fundBookKeys.allTransfers() }),
  });
}

export function useCreateInterBookTransfer() {
  return useTransferMutation((http, body: CreateInterBookTransferRequest) =>
    http
      .post('/accounting/inter-book-transfers', { body, schema: InterBookTransferResponseSchema })
      .then((r) => r.transfer),
  );
}

export function useApproveInterBookTransfer() {
  return useTransferMutation((http, { id, version }: { id: string; version: number }) =>
    http
      .post(`/accounting/inter-book-transfers/${id}/approve`, {
        body: { version },
        schema: InterBookTransferResponseSchema,
      })
      .then((r) => r.transfer),
  );
}

export function useCancelInterBookTransfer() {
  return useTransferMutation(
    (http, { id, version, reason }: { id: string; version: number; reason: string }) =>
      http
        .post(`/accounting/inter-book-transfers/${id}/cancel`, {
          body: { version, reason },
          schema: InterBookTransferResponseSchema,
        })
        .then((r) => r.transfer),
  );
}
