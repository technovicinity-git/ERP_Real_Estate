// Number series administration (07 /admin/number-series, P1-09). Series belong to the active
// company (X-Company-Id), so list keys carry it; document types are installation-wide.
import {
  type CreateNumberSeriesRequest,
  DocumentTypesResponseSchema,
  type NumberingSettingsRequest,
  NumberingSettingsResponseSchema,
  NumberSeriesListResponseSchema,
  NumberSeriesResponseSchema,
  type PreviewNumberFormatRequest,
  PreviewNumberFormatResponseSchema,
  type UpdateNumberSeriesRequest,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';

export const numberSeriesKeys = {
  all: ['number-series'] as const,
  list: (companyId: string | null) => [...numberSeriesKeys.all, 'list', companyId] as const,
  docTypes: () => [...numberSeriesKeys.all, 'doc-types'] as const,
  preview: (companyId: string | null, body: PreviewNumberFormatRequest) =>
    [...numberSeriesKeys.all, 'preview', companyId, body] as const,
};

/** Field errors (format problems, duplicates, in-use locks) are shown in the dialog. */
const SCREEN_HANDLES = { silent: true } as const;

export function useNumberSeries(companyId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: numberSeriesKeys.list(companyId),
    queryFn: ({ signal }) =>
      http.get('/admin/number-series', { schema: NumberSeriesListResponseSchema, signal }),
    enabled: companyId !== null,
  });
}

export function useDocumentTypes() {
  const http = useHttp();
  return useQuery({
    queryKey: numberSeriesKeys.docTypes(),
    queryFn: ({ signal }) =>
      http.get('/admin/number-series/doc-types', { schema: DocumentTypesResponseSchema, signal }),
    staleTime: Infinity, // fixed by the installed modules and license
  });
}

/** Live preview of a format; pass a debounced request (null = nothing to preview yet). */
export function usePreviewNumberFormat(
  companyId: string | null,
  body: PreviewNumberFormatRequest | null,
) {
  const http = useHttp();
  return useQuery({
    queryKey: numberSeriesKeys.preview(companyId, body ?? ({} as PreviewNumberFormatRequest)),
    queryFn: ({ signal }) =>
      http.post('/admin/number-series/preview', {
        body: body!,
        schema: PreviewNumberFormatResponseSchema,
        signal,
      }),
    enabled: companyId !== null && body !== null,
    placeholderData: keepPreviousData,
  });
}

export function useCreateNumberSeries(companyId: string | null) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateNumberSeriesRequest) =>
      http.post('/admin/number-series', { body, schema: NumberSeriesResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: numberSeriesKeys.list(companyId) }),
  });
}

export function useUpdateNumberSeries(companyId: string | null) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateNumberSeriesRequest & { id: string }) =>
      http.patch(`/admin/number-series/${id}`, { body, schema: NumberSeriesResponseSchema }),
    meta: SCREEN_HANDLES,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: numberSeriesKeys.list(companyId) }),
  });
}

export function useUpdateNumberingSettings(companyId: string | null) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: NumberingSettingsRequest) =>
      http.put('/admin/number-series/settings', {
        body,
        schema: NumberingSettingsResponseSchema,
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: numberSeriesKeys.list(companyId) }),
  });
}
