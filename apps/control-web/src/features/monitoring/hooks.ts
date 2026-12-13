// Monitoring and release registry hooks (docs/04 §5–6, P3-14).
import { useHttp } from '@nexus/api-client';
import {
  EvaluateResponseSchema,
  MonitoringOverviewSchema,
  ReleaseListResponseSchema,
  ReleaseResponseSchema,
} from '@nexus/control-contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const monitoringKeys = {
  overview: () => ['cp', 'monitoring'] as const,
  releases: () => ['cp', 'releases'] as const,
};

export function useMonitoring() {
  const http = useHttp();
  return useQuery({
    queryKey: monitoringKeys.overview(),
    queryFn: ({ signal }) => http.get('/monitoring', { schema: MonitoringOverviewSchema, signal }),
    refetchInterval: 60_000,
  });
}

export function useEvaluateRules() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post('/monitoring/evaluate', { body: {}, schema: EvaluateResponseSchema }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: monitoringKeys.overview() });
      void qc.invalidateQueries({ queryKey: ['cp', 'alerts'] });
    },
  });
}

export function useReleases() {
  const http = useHttp();
  return useQuery({
    queryKey: monitoringKeys.releases(),
    queryFn: ({ signal }) =>
      http.get('/releases', { schema: ReleaseListResponseSchema, signal }).then((r) => r.data),
  });
}

export interface NewRelease {
  version: string;
  channel: 'stable' | 'beta';
  changelog: string;
  imageDigests: Record<string, string>;
}

export function useCreateRelease() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: NewRelease) =>
      http.post('/releases', { body, schema: ReleaseResponseSchema }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: monitoringKeys.releases() }),
  });
}

export function useReleaseAction() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      action,
      reason,
    }: {
      id: string;
      action: 'publish' | 'yank';
      reason?: string;
    }) =>
      http.post(`/releases/${id}/${action}`, {
        body: reason ? { reason } : {},
        schema: ReleaseResponseSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: monitoringKeys.releases() });
      void qc.invalidateQueries({ queryKey: monitoringKeys.overview() });
    },
  });
}
