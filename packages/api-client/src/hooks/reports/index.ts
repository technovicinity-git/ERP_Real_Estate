// Reports and dashboards (07 §4.5, P2-15/16): the catalogue, running a report, exports
// (CSV/XLSX download, PDF via a worker job), dashboards with their widget data.
import {
  DashboardDataResponseSchema,
  DashboardListResponseSchema,
  FileLinkResponseSchema,
  JobResponseSchema,
  ReportDataSchema,
  ReportJobResponseSchema,
  ReportListResponseSchema,
  ReportSummarySchema,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';

import type { HttpClient } from '../../http.js';
import { useHttp } from '../../provider.js';

export const reportKeys = {
  all: ['reports'] as const,
  list: () => [...reportKeys.all, 'list'] as const,
  definition: (key: string) => [...reportKeys.all, 'definition', key] as const,
  run: (key: string, params: Record<string, unknown>) =>
    [...reportKeys.all, 'run', key, params] as const,
  dashboards: () => ['dashboards', 'list'] as const,
  dashboard: (key: string, range: { from?: string; to?: string }) =>
    ['dashboards', key, range] as const,
};

export function useReports() {
  const http = useHttp();
  return useQuery({
    queryKey: reportKeys.list(),
    queryFn: ({ signal }) => http.get('/reports', { schema: ReportListResponseSchema, signal }),
  });
}

export function useReportDefinition(key: string) {
  const http = useHttp();
  return useQuery({
    queryKey: reportKeys.definition(key),
    queryFn: ({ signal }) =>
      http.get(`/reports/${encodeURIComponent(key)}`, { schema: ReportSummarySchema, signal }),
  });
}

/** Runs when `params` is non-null (after the user pressed Run). */
export function useReportData(key: string, params: Record<string, unknown> | null) {
  const http = useHttp();
  return useQuery({
    queryKey: reportKeys.run(key, params ?? {}),
    queryFn: ({ signal }) =>
      http.post(`/reports/${encodeURIComponent(key)}/run`, {
        body: { params, format: 'json' },
        schema: ReportDataSchema,
        signal,
      }),
    enabled: params !== null,
    placeholderData: keepPreviousData,
    meta: { silent: true },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Polls a background job until it is done; resolves with a signed link to its file. */
export async function waitForJobFile(
  http: HttpClient,
  jobId: string,
  timeoutMs = 120_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { job } = await http.get(`/jobs/${jobId}`, { schema: JobResponseSchema });
    if (job.status === 'failed') throw new Error(job.error ?? 'The job failed');
    if (job.status === 'done' && job.resultFileId) {
      return (
        await http.post(`/files/${job.resultFileId}/link`, {
          body: { disposition: 'attachment' },
          schema: FileLinkResponseSchema,
        })
      ).url;
    }
    if (Date.now() > deadline) throw new Error('This is taking too long; try again shortly.');
    await sleep(1000);
  }
}

/** CSV/XLSX → `{blob}` to save; PDF → `{url}` of the finished job's file. */
export function useExportReport(key: string) {
  const http = useHttp();
  return useMutation({
    meta: { silent: true },
    mutationFn: async ({
      params,
      format,
    }: {
      params: Record<string, unknown>;
      format: 'csv' | 'xlsx' | 'pdf';
    }) => {
      const path = `/reports/${encodeURIComponent(key)}/run`;
      if (format === 'pdf') {
        const { jobId } = await http.post(path, {
          body: { params, format },
          schema: ReportJobResponseSchema,
        });
        return { url: await waitForJobFile(http, jobId) };
      }
      const blob = (await http.post(path, {
        body: { params, format },
        responseType: 'blob',
      })) as Blob;
      return { blob, name: `${key}.${format}` };
    },
  });
}

export function useDashboards() {
  const http = useHttp();
  return useQuery({
    queryKey: reportKeys.dashboards(),
    queryFn: ({ signal }) =>
      http.get('/dashboards', { schema: DashboardListResponseSchema, signal }),
  });
}

export function useDashboard(
  key: string | null,
  range: { from?: string; to?: string },
  refreshSeconds = 0,
) {
  const http = useHttp();
  return useQuery({
    queryKey: reportKeys.dashboard(key ?? '', range),
    queryFn: ({ signal }) =>
      http.get(`/dashboards/${encodeURIComponent(key!)}`, {
        query: range,
        schema: DashboardDataResponseSchema,
        signal,
      }),
    enabled: Boolean(key),
    placeholderData: keepPreviousData,
    refetchInterval: refreshSeconds > 0 ? refreshSeconds * 1000 : false,
  });
}
