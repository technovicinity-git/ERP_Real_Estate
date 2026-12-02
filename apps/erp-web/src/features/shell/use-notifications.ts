'use client';
// Notifications as server state (11 §3.3): a query + an optimistic mark-read mutation
// (14 §9 — low-risk, so optimistic; rolled back if the server says no).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { notificationsApi, type ShellNotification } from './notifications-api';

export const notificationKeys = {
  all: ['notifications'] as const,
};

export function useNotifications() {
  return useQuery({
    queryKey: notificationKeys.all,
    queryFn: notificationsApi.list,
    staleTime: 30_000,
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids: readonly string[] | 'all') => notificationsApi.markRead(ids),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.all });
      const previous = queryClient.getQueryData<ShellNotification[]>(notificationKeys.all);
      const now = new Date().toISOString();
      queryClient.setQueryData<ShellNotification[]>(notificationKeys.all, (list) =>
        list?.map((n) =>
          !n.readAt && (ids === 'all' || ids.includes(n.id)) ? { ...n, readAt: now } : n,
        ),
      );
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(notificationKeys.all, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}

export const unreadCount = (list: readonly ShellNotification[] | undefined) =>
  list?.filter((n) => !n.readAt).length ?? 0;
