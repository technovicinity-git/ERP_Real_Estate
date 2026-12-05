// Metadata-driven screens (07 §4.2–4.3, P2-08/P2-11): bootstrap (menu, entities, flags), the
// effective entity/form/views for the user, records of any entity with lookup titles, lookup
// search, history, comments, personal saved views and the client's settings. Metadata changes
// only with a package, so it stays fresh for minutes (the server also answers 304 by ETag).
import {
  CommentListResponseSchema,
  type EntityListQuery,
  EntityListResponseSchema,
  EntityResponseSchema,
  type Filter,
  LookupResponseSchema,
  MetaBootstrapResponseSchema,
  MetaEntityResponseSchema,
  MetaFormResponseSchema,
  MetaViewsResponseSchema,
  RecordHistoryResponseSchema,
  type SavedViewDefinition,
  SavedViewResponseSchema,
  SettingsResponseSchema,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { entityPath } from '../entity/list-query.js';

const METADATA_STALE = 5 * 60_000;
/** Validation errors are shown on the form fields, not as a toast. */
const FIELD_ERRORS = { silent: true } as const;

export const metaKeys = {
  all: ['meta'] as const,
  bootstrap: (locale: string) => [...metaKeys.all, 'bootstrap', locale] as const,
  entity: (entity: string) => [...metaKeys.all, 'entity', entity] as const,
  form: (entity: string, mode: string, recordId: string | null) =>
    [...metaKeys.all, 'form', entity, mode, recordId] as const,
  views: (entity: string) => [...metaKeys.all, 'views', entity] as const,
  settings: () => [...metaKeys.all, 'settings'] as const,
};

export const recordKeys = {
  history: (entity: string, id: string) => [...entityKeys.record(entity, id), 'history'] as const,
  comments: (entity: string, id: string) => [...entityKeys.record(entity, id), 'comments'] as const,
};

export function useMetaBootstrap(locale: string, options: { enabled?: boolean } = {}) {
  const http = useHttp();
  return useQuery({
    queryKey: metaKeys.bootstrap(locale),
    queryFn: ({ signal }) =>
      http.get('/meta/bootstrap', { schema: MetaBootstrapResponseSchema, signal }),
    staleTime: METADATA_STALE,
    enabled: options.enabled ?? true,
  });
}

export function useMetaEntity(entity: string) {
  const http = useHttp();
  return useQuery({
    queryKey: metaKeys.entity(entity),
    queryFn: ({ signal }) =>
      http.get(`/meta/entities/${encodeURIComponent(entity)}`, {
        schema: MetaEntityResponseSchema,
        signal,
      }),
    staleTime: METADATA_STALE,
  });
}

export function useMetaForm(
  entity: string,
  mode: 'create' | 'edit' | 'view',
  recordId: string | null = null,
) {
  const http = useHttp();
  return useQuery({
    queryKey: metaKeys.form(entity, mode, recordId),
    queryFn: ({ signal }) =>
      http.get(`/meta/forms/${encodeURIComponent(entity)}`, {
        query: { mode, ...(recordId ? { recordId } : {}) },
        schema: MetaFormResponseSchema,
        signal,
      }),
    staleTime: METADATA_STALE,
  });
}

export function useMetaViews(entity: string) {
  const http = useHttp();
  return useQuery({
    queryKey: metaKeys.views(entity),
    queryFn: ({ signal }) =>
      http.get(`/meta/views/${encodeURIComponent(entity)}`, {
        schema: MetaViewsResponseSchema,
        signal,
      }),
  });
}

export interface RecordListParams {
  page: number;
  pageSize: number;
  filter?: Filter | undefined;
  sort?: { field: string; dir: 'asc' | 'desc' }[];
  q?: string;
}

/** A page of any entity, with lookup titles (07 §4.3). */
export function useRecordList(entity: string, params: RecordListParams) {
  const http = useHttp();
  return useQuery({
    queryKey: [...entityKeys.lists(entity), 'meta', params] as const,
    queryFn: ({ signal }) =>
      http.get(entityPath(entity), {
        query: {
          page: params.page,
          pageSize: params.pageSize,
          filter: params.filter,
          sort: params.sort?.length
            ? params.sort.map((s) => `${s.dir === 'desc' ? '-' : ''}${s.field}`).join(',')
            : undefined,
          q: params.q || undefined,
        } satisfies Partial<Record<keyof EntityListQuery, unknown>>,
        schema: EntityListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

/** One record with its child rows and lookup titles. */
export function useRecord(entity: string, id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: entityKeys.record(entity, id ?? ''),
    queryFn: ({ signal }) =>
      http.get(entityPath(entity, id ?? ''), { schema: EntityResponseSchema, signal }),
    enabled: Boolean(id),
    refetchOnWindowFocus: false,
  });
}

/** Lookup search for pickers (returns a stable function: entity, query → options). */
export function useLookupSearch() {
  const http = useHttp();
  return useCallback(
    async (entity: string, q: string) =>
      (
        await http.get(`${entityPath(entity)}/lookup`, {
          query: { q: q || undefined, limit: 20 },
          schema: LookupResponseSchema,
        })
      ).data,
    [http],
  );
}

export function useSaveRecord(entity: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    meta: FIELD_ERRORS,
    mutationFn: (input: {
      id?: string | undefined;
      version?: number | undefined;
      values: Record<string, unknown>;
    }) =>
      input.id
        ? http.patch(entityPath(entity, input.id), {
            body: { ...input.values, version: input.version },
            schema: EntityResponseSchema,
          })
        : http.post(entityPath(entity), { body: input.values, schema: EntityResponseSchema }),
    onSuccess: async (saved) => {
      queryClient.setQueryData(entityKeys.record(entity, saved.data.id), saved);
      await queryClient.invalidateQueries({ queryKey: entityKeys.lists(entity) });
    },
  });
}

export function useDeleteRecord(entity: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      http.delete(entityPath(entity, id), { query: { version } }),
    onSuccess: async (_r, { id }) => {
      queryClient.removeQueries({ queryKey: entityKeys.record(entity, id) });
      await queryClient.invalidateQueries({ queryKey: entityKeys.lists(entity) });
    },
  });
}

export function useRestoreRecord(entity: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      http.post(`${entityPath(entity, id)}/restore`, {
        body: { version },
        schema: EntityResponseSchema,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: entityKeys.entity(entity) });
    },
  });
}

export function useRecordHistory(entity: string, id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: recordKeys.history(entity, id),
    queryFn: ({ signal }) =>
      http.get(`${entityPath(entity, id)}/history`, {
        schema: RecordHistoryResponseSchema,
        signal,
      }),
    enabled,
  });
}

export function useRecordComments(entity: string, id: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: recordKeys.comments(entity, id),
    queryFn: ({ signal }) =>
      http.get(`${entityPath(entity, id)}/comments`, { schema: CommentListResponseSchema, signal }),
    enabled,
  });
}

export function useAddComment(entity: string, id: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: string) =>
      http.post(`${entityPath(entity, id)}/comments`, {
        body: { body },
        schema: CommentListResponseSchema,
      }),
    onSuccess: (list) => queryClient.setQueryData(recordKeys.comments(entity, id), list),
  });
}

export function useDeleteComment(entity: string, id: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ commentId, version }: { commentId: string; version: number }) =>
      http.delete(`${entityPath(entity, id)}/comments/${encodeURIComponent(commentId)}`, {
        query: { version },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: recordKeys.comments(entity, id) }),
  });
}

export function useSaveView(entity: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    meta: FIELD_ERRORS,
    mutationFn: (input: {
      id?: string;
      version?: number;
      name: string;
      definition: SavedViewDefinition;
      isDefault?: boolean;
    }) =>
      input.id
        ? http.put(`/meta/user-views/${encodeURIComponent(input.id)}`, {
            body: {
              version: input.version,
              name: input.name,
              definition: input.definition,
              isDefault: input.isDefault,
            },
            schema: SavedViewResponseSchema,
          })
        : http.post('/meta/user-views', {
            body: {
              entity,
              name: input.name,
              definition: input.definition,
              isDefault: input.isDefault ?? false,
            },
            schema: SavedViewResponseSchema,
          }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: metaKeys.views(entity) }),
  });
}

export function useDeleteView(entity: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => http.delete(`/meta/user-views/${encodeURIComponent(id)}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: metaKeys.views(entity) }),
  });
}

export function useSettings() {
  const http = useHttp();
  return useQuery({
    queryKey: metaKeys.settings(),
    queryFn: ({ signal }) =>
      http.get('/admin/settings', { schema: SettingsResponseSchema, signal }),
  });
}

export function useUpdateSetting() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    meta: FIELD_ERRORS,
    mutationFn: ({
      key,
      value,
      version,
    }: {
      key: string;
      value: unknown;
      version: number | null;
    }) =>
      http.put(`/admin/settings/${encodeURIComponent(key)}`, {
        body: { value, ...(version ? { version } : {}) },
        schema: SettingsResponseSchema,
      }),
    onSuccess: async (data) => {
      queryClient.setQueryData(metaKeys.settings(), data);
      // Flags reach the bootstrap.
      await queryClient.invalidateQueries({ queryKey: [...metaKeys.all, 'bootstrap'] });
    },
  });
}
