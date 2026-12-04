// Platform settings → Integrations, Message templates, Message log (P1-10). Providers and
// templates are tenant-wide (not per company).
import {
  type CreateProviderRequest,
  type MessageChannelValue,
  MessageLogEntrySchema,
  type MessageLogQuery,
  MessageLogResponseSchema,
  MessageTemplatesResponseSchema,
  MessageTemplateViewSchema,
  PresetsResponseSchema,
  type PreviewTemplateRequest,
  PreviewTemplateResponseSchema,
  ProviderResponseSchema,
  ProvidersResponseSchema,
  type SaveTemplateTextRequest,
  type TemplateChannelValue,
  type TestProviderRequest,
  TestProviderResponseSchema,
  type UpdateProviderRequest,
} from '@nexus/contracts';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const messagingKeys = {
  all: ['messaging'] as const,
  presets: () => [...messagingKeys.all, 'presets'] as const,
  providers: () => [...messagingKeys.all, 'providers'] as const,
  templates: () => [...messagingKeys.all, 'templates'] as const,
  templatePreview: (body: PreviewTemplateRequest | null) =>
    [...messagingKeys.all, 'template-preview', body] as const,
  log: (query: Partial<MessageLogQuery>) => [...messagingKeys.all, 'log', query] as const,
};

/** Field errors (settings, secrets, wording) are shown on the forms. */
const SCREEN_HANDLES = { silent: true } as const;

export function useProviderPresets() {
  const http = useHttp();
  return useQuery({
    queryKey: messagingKeys.presets(),
    queryFn: ({ signal }) =>
      http.get('/admin/integrations/presets', { schema: PresetsResponseSchema, signal }),
    staleTime: Infinity,
  });
}

export function useProviders() {
  const http = useHttp();
  return useQuery({
    queryKey: messagingKeys.providers(),
    queryFn: ({ signal }) =>
      http.get('/admin/integrations/providers', { schema: ProvidersResponseSchema, signal }),
  });
}

export function useCreateProvider() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateProviderRequest) =>
      http.post('/admin/integrations/providers', { body, schema: ProviderResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: messagingKeys.providers() }),
  });
}

export function useUpdateProvider() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateProviderRequest & { id: string }) =>
      http.patch(`/admin/integrations/providers/${id}`, { body, schema: ProviderResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: messagingKeys.providers() }),
  });
}

export function useDeleteProvider() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      http.delete(`/admin/integrations/providers/${id}`, { query: { version } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: messagingKeys.providers() }),
  });
}

/** Sends a test message now through one provider; the answer is shown, not toasted. */
export function useTestProvider() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: TestProviderRequest & { id: string }) =>
      http.post(`/admin/integrations/providers/${id}/test`, {
        body,
        schema: TestProviderResponseSchema,
      }),
    meta: SCREEN_HANDLES,
    onSettled: () => queryClient.invalidateQueries({ queryKey: [...messagingKeys.all, 'log'] }),
  });
}

export function useMessageTemplates() {
  const http = useHttp();
  return useQuery({
    queryKey: messagingKeys.templates(),
    queryFn: ({ signal }) =>
      http.get('/admin/message-templates', { schema: MessageTemplatesResponseSchema, signal }),
  });
}

/** Live preview; pass a debounced request (null = nothing yet). */
export function usePreviewTemplate(body: PreviewTemplateRequest | null) {
  const http = useHttp();
  return useQuery({
    queryKey: messagingKeys.templatePreview(body),
    queryFn: ({ signal }) =>
      http.post('/admin/message-templates/preview', {
        body: body!,
        schema: PreviewTemplateResponseSchema,
        signal,
      }),
    enabled: body !== null,
    placeholderData: keepPreviousData,
  });
}

type TextParams = { key: string; channel: TemplateChannelValue; locale: 'en' | 'bn' };
const textPath = (p: TextParams) => `/admin/message-templates/${p.key}/${p.channel}/${p.locale}`;

export function useSaveTemplateText() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ params, body }: { params: TextParams; body: SaveTemplateTextRequest }) =>
      http.put(textPath(params), { body, schema: MessageTemplateViewSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: messagingKeys.templates() }),
  });
}

export function useResetTemplateText() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ params, version }: { params: TextParams; version: number }) =>
      http.delete(textPath(params), { query: { version }, schema: MessageTemplateViewSchema }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: messagingKeys.templates() }),
  });
}

export function useMessageLog(query: {
  channel?: MessageChannelValue;
  status?: string;
  q?: string;
}) {
  const http = useHttp();
  return useInfiniteQuery({
    queryKey: messagingKeys.log(query as Partial<MessageLogQuery>),
    queryFn: ({ signal, pageParam }) =>
      http.get('/admin/message-log', {
        query: Object.fromEntries(
          Object.entries({ ...query, cursor: pageParam, limit: 50 }).filter(
            ([, v]) => v !== undefined && v !== '',
          ),
        ),
        schema: MessageLogResponseSchema,
        signal,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
}

export function useRetryMessage() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      http.post(`/admin/message-log/${id}/retry`, { schema: MessageLogEntrySchema }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [...messagingKeys.all, 'log'] }),
  });
}
