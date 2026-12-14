// Support inbox hooks (P9-13): feedback the client installations' users sent.
import { useHttp } from '@nexus/api-client';
import { SupportFeedbackListSchema, type SupportFeedbackStatus } from '@nexus/control-contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const supportKeys = {
  all: ['cp', 'support'] as const,
  list: (status: SupportFeedbackStatus | null, page: number) =>
    ['cp', 'support', 'list', status, page] as const,
  screenshot: (id: string) => ['cp', 'support', 'screenshot', id] as const,
};

export function useSupportFeedback(status: SupportFeedbackStatus | null, page: number) {
  const http = useHttp();
  return useQuery({
    queryKey: supportKeys.list(status, page),
    queryFn: ({ signal }) =>
      http.get('/support/feedback', {
        query: { ...(status ? { status } : {}), page, pageSize: 25 },
        schema: SupportFeedbackListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
}

export function useSupportScreenshot(id: string, enabled: boolean) {
  const http = useHttp();
  return useQuery({
    queryKey: supportKeys.screenshot(id),
    queryFn: async ({ signal }) =>
      (await http.get(`/support/feedback/${id}/screenshot`, {
        responseType: 'blob',
        signal,
      })) as Blob,
    enabled,
    staleTime: Infinity,
  });
}

export function useSetSupportStatus() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: SupportFeedbackStatus }) =>
      http.patch(`/support/feedback/${id}`, { body: { status } }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: supportKeys.all }),
  });
}
