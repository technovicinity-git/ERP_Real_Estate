// Studio data hooks (P3-07/P3-08/P3-12): the instance's Studio context (draft, issues, base and
// effective entities), saving the draft, diff, publish, packages, rollback, templates, copy.
import { useHttp } from '@nexus/api-client';
import {
  DiffResponseSchema,
  PackageListResponseSchema,
  PackageResponseSchema,
  PrintPreviewResponseSchema,
  ReportPreviewResponseSchema,
  StarterTemplateListResponseSchema,
  StarterTemplateSchema,
  type StudioContext,
  StudioContextSchema,
} from '@nexus/control-contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import type { Op } from './ops';

export const studioKeys = {
  context: (id: string) => ['cp', 'studio', id] as const,
  diff: (id: string) => ['cp', 'studio', id, 'diff'] as const,
  packages: (id: string) => ['cp', 'studio', id, 'packages'] as const,
  templates: () => ['cp', 'studio', 'templates'] as const,
};

export function useStudio(instanceId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: studioKeys.context(instanceId),
    queryFn: ({ signal }) =>
      http.get(`/studio/${instanceId}`, { schema: StudioContextSchema, signal }),
  });
}

/** Saves the whole draft; the answer is the new context (issues included). */
export function useSaveDraft(instanceId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ version, operations }: { version: number; operations: Op[] }) =>
      http.put(`/studio/${instanceId}/draft`, {
        body: { version, operations },
        schema: StudioContextSchema,
      }),
    onSuccess: (ctx) => {
      qc.setQueryData<StudioContext>(studioKeys.context(instanceId), ctx);
      void qc.invalidateQueries({ queryKey: studioKeys.diff(instanceId) });
    },
    onError: () => void qc.invalidateQueries({ queryKey: studioKeys.context(instanceId) }),
  });
}

export function useDiff(instanceId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: studioKeys.diff(instanceId),
    queryFn: ({ signal }) =>
      http.get(`/studio/${instanceId}/diff`, { schema: DiffResponseSchema, signal }),
  });
}

export function usePackages(instanceId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: studioKeys.packages(instanceId),
    queryFn: ({ signal }) =>
      http
        .get(`/studio/${instanceId}/packages`, { schema: PackageListResponseSchema, signal })
        .then((r) => r.data),
  });
}

function useAfterPublish(instanceId: string) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: studioKeys.context(instanceId) });
    void qc.invalidateQueries({ queryKey: studioKeys.diff(instanceId) });
    void qc.invalidateQueries({ queryKey: studioKeys.packages(instanceId) });
  };
}

export function usePublish(instanceId: string) {
  const http = useHttp();
  const done = useAfterPublish(instanceId);
  return useMutation({
    meta: { silent: true },
    mutationFn: (notes: string) =>
      http
        .post(`/studio/${instanceId}/publish`, {
          body: notes ? { notes } : {},
          schema: PackageResponseSchema,
        })
        .then((r) => r.package),
    onSuccess: done,
  });
}

export function useRollback(instanceId: string) {
  const http = useHttp();
  const done = useAfterPublish(instanceId);
  return useMutation({
    meta: { silent: true },
    mutationFn: (version: number) =>
      http
        .post(`/studio/${instanceId}/packages/${version}/rollback`, {
          schema: PackageResponseSchema,
        })
        .then((r) => r.package),
    onSuccess: done,
  });
}

export function useTemplates() {
  const http = useHttp();
  return useQuery({
    queryKey: studioKeys.templates(),
    queryFn: ({ signal }) =>
      http
        .get('/studio/templates', { schema: StarterTemplateListResponseSchema, signal })
        .then((r) => r.data),
  });
}

export function useSaveTemplate() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: {
      key: string;
      name: string;
      description?: string;
      fromInstanceId: string;
    }) =>
      http.post('/studio/templates', {
        body,
        schema: z.object({ template: StarterTemplateSchema }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: studioKeys.templates() }),
  });
}

function useContextMutation<T>(instanceId: string, fn: (input: T) => Promise<StudioContext>) {
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: fn,
    onSuccess: (ctx) => {
      qc.setQueryData<StudioContext>(studioKeys.context(instanceId), ctx);
      void qc.invalidateQueries({ queryKey: studioKeys.diff(instanceId) });
    },
  });
}

export function useApplyTemplate(instanceId: string) {
  const http = useHttp();
  return useContextMutation(instanceId, (body: { key: string; version: number }) =>
    http.post(`/studio/${instanceId}/apply-template`, { body, schema: StudioContextSchema }),
  );
}

export function useCopyConfig(instanceId: string) {
  const http = useHttp();
  return useContextMutation(
    instanceId,
    (body: { fromInstanceId: string; source: 'draft' | 'published'; version: number }) =>
      http.post(`/studio/${instanceId}/copy-from`, { body, schema: StudioContextSchema }),
  );
}

// ------------------------------------------------------------------ previews (P3-11)

/** Renders a print template on a sample record (server: same Handlebars pipeline as the runtime). */
export function usePrintPreview(instanceId: string) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: {
      template: Record<string, unknown>;
      locale: 'en' | 'bn';
      sample: number;
      operations?: Op[];
    }) =>
      http.post(`/studio/${instanceId}/print-preview`, {
        body,
        schema: PrintPreviewResponseSchema,
      }),
  });
}

/** Runs a report definition on sample data (compiled SQL only for studio.advanced.view). */
export function useReportPreview(instanceId: string) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: {
      report: Record<string, unknown>;
      params: Record<string, unknown>;
      operations?: Op[];
    }) =>
      http.post(`/studio/${instanceId}/report-preview`, {
        body,
        schema: ReportPreviewResponseSchema,
      }),
  });
}
