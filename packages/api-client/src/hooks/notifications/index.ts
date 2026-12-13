// The bell (P1-10): the signed-in user's notifications. Polled every minute and on focus (no
// websocket yet); marking read is optimistic (low risk, 14 §9) and rolled back on refusal.
import {
  type MarkReadRequest,
  type NotificationsResponse,
  NotificationsResponseSchema,
  UnreadCountResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const notificationKeys = {
  all: ['notifications'] as const,
  list: () => [...notificationKeys.all, 'list'] as const,
};

const POLL_MS = 60_000;

export function useNotifications(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: notificationKeys.list(),
    queryFn: ({ signal }) =>
      http.get('/notifications', {
        query: { limit: 20 },
        schema: NotificationsResponseSchema,
        signal,
      }),
    staleTime: 30_000,
    refetchInterval: POLL_MS,
    refetchOnWindowFocus: true,
    enabled,
  });
}

export function useMarkNotificationsRead() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: readonly string[] | 'all') =>
      http.post('/notifications/read', {
        body: (ids === 'all' ? { all: true } : { ids: [...ids] }) satisfies MarkReadRequest,
        schema: UnreadCountResponseSchema,
      }),
    meta: { silent: true },
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.list() });
      const previous = queryClient.getQueryData<NotificationsResponse>(notificationKeys.list());
      const now = new Date().toISOString();
      queryClient.setQueryData<NotificationsResponse>(notificationKeys.list(), (data) => {
        if (!data) return data;
        const items = data.items.map((n) =>
          !n.readAt && (ids === 'all' || ids.includes(n.id)) ? { ...n, readAt: now } : n,
        );
        const marked = data.items.filter(
          (n) => !n.readAt && (ids === 'all' || ids.includes(n.id)),
        ).length;
        return { ...data, items, unread: ids === 'all' ? 0 : Math.max(0, data.unread - marked) };
      });
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(notificationKeys.list(), context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationKeys.list() }),
  });
}
