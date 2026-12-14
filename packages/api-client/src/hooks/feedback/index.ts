// In-app feedback (P9-13): send from the account menu; the client's admin reads what was sent
// (`core.feedback.read`) and whether the agent has handed it to vendor support yet.
import {
  FeedbackListResponseSchema,
  type SendFeedbackRequest,
  SendFeedbackResponseSchema,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const feedbackKeys = {
  all: ['feedback'] as const,
  list: (page: number) => ['feedback', 'list', page] as const,
  screenshot: (id: string) => ['feedback', 'screenshot', id] as const,
};

export function useSendFeedback() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: SendFeedbackRequest) =>
      http.post('/feedback', { body, schema: SendFeedbackResponseSchema }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: feedbackKeys.all }),
  });
}

export function useFeedbackList(page: number, pageSize = 25) {
  const http = useHttp();
  return useQuery({
    queryKey: [...feedbackKeys.list(page), pageSize],
    queryFn: ({ signal }) =>
      http.get('/admin/feedback', {
        query: { page, pageSize },
        schema: FeedbackListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

/** The screenshot of one item as a Blob (shown through an object URL; `enabled` when opened). */
export function useFeedbackScreenshot(id: string, enabled: boolean) {
  const http = useHttp();
  return useQuery({
    queryKey: feedbackKeys.screenshot(id),
    queryFn: async ({ signal }) =>
      (await http.get(`/admin/feedback/${id}/screenshot`, {
        responseType: 'blob',
        signal,
      })) as Blob,
    enabled,
    staleTime: Infinity,
  });
}
