// Accounting reports, budget check, fixed assets and year-end close (P4-07, P4-08).
import {
  type AccountingReportKey,
  type AccountingReportQuery,
  AccountingReportSchema,
  type BudgetCheckRequest,
  BudgetCheckResponseSchema,
  CloseYearResponseSchema,
  DepreciationRunResponseSchema,
  type DisposeAssetRequest,
  DisposeAssetResponseSchema,
  FixedAssetsResponseSchema,
} from '@nexus/contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { accountingKeys } from './index.js';

export const accountingReportKeys = {
  all: ['accounting', 'reports'] as const,
  report: (key: AccountingReportKey, query: AccountingReportQuery) =>
    ['accounting', 'reports', key, query] as const,
  assets: () => ['accounting', 'assets'] as const,
  budgetCheck: (body: BudgetCheckRequest) => ['accounting', 'budget-check', body] as const,
};

/** Query values as strings (dates, ids, flags); empty values left out. */
function queryOf(query: AccountingReportQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue;
    out[k] = String(v);
  }
  return out;
}

/** One report; `enabled` false until its required options (account, party) are chosen. */
export function useAccountingReport(
  key: AccountingReportKey,
  query: AccountingReportQuery,
  enabled = true,
) {
  const http = useHttp();
  return useQuery({
    queryKey: accountingReportKeys.report(key, query),
    queryFn: ({ signal }) =>
      http.get(`/accounting/reports/${key}`, {
        query: queryOf(query),
        schema: AccountingReportSchema,
        signal,
      }),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** The report as CSV → `{blob, fileName}` to save (needs acc.report.export; audited). */
export function useExportAccountingReport() {
  const http = useHttp();
  return useMutation({
    mutationFn: async ({
      key,
      query,
    }: {
      key: AccountingReportKey;
      query: AccountingReportQuery;
    }) => {
      const blob = (await http.get(`/accounting/reports/${key}/csv`, {
        query: queryOf(query),
        responseType: 'blob',
      })) as Blob;
      return { blob, fileName: `${key}.csv` };
    },
  });
}

/** The voucher's lines against the approved budget (warning in the entry screen). */
export function useBudgetCheck(body: BudgetCheckRequest, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: accountingReportKeys.budgetCheck(body),
    queryFn: ({ signal }) =>
      http.post('/accounting/budget-check', { body, schema: BudgetCheckResponseSchema, signal }),
    enabled,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });
}

export function useFixedAssets() {
  const http = useHttp();
  return useQuery({
    queryKey: accountingReportKeys.assets(),
    queryFn: ({ signal }) =>
      http.get('/accounting/assets', { schema: FixedAssetsResponseSchema, signal }),
  });
}

function useAssetsInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: accountingReportKeys.assets() }),
      qc.invalidateQueries({ queryKey: accountingReportKeys.all }),
      qc.invalidateQueries({ queryKey: entityKeys.entity('accounting.asset') }),
    ]);
}

/** Depreciation of a month (`YYYY-MM`); once per month (a second run is "already run"). */
export function useRunDepreciation() {
  const http = useHttp();
  const invalidate = useAssetsInvalidate();
  return useMutation({
    mutationFn: (month: string) =>
      http.post('/accounting/depreciation/run', {
        body: { month },
        schema: DepreciationRunResponseSchema,
      }),
    onSuccess: invalidate,
  });
}

export function useDisposeAsset() {
  const http = useHttp();
  const invalidate = useAssetsInvalidate();
  return useMutation({
    mutationFn: ({ id, body }: { id: string; body: DisposeAssetRequest }) =>
      http.post(`/accounting/assets/${id}/dispose`, { body, schema: DisposeAssetResponseSchema }),
    onSuccess: invalidate,
  });
}

function useYearInvalidate() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: accountingKeys.fiscalYears() }),
      qc.invalidateQueries({ queryKey: accountingReportKeys.all }),
    ]);
}

export function useCloseFiscalYear() {
  const http = useHttp();
  const invalidate = useYearInvalidate();
  return useMutation({
    mutationFn: (id: string) =>
      http.post(`/accounting/fiscal-years/${id}/close`, {
        body: {},
        schema: CloseYearResponseSchema,
      }),
    onSuccess: invalidate,
  });
}

export function useReopenFiscalYear() {
  const http = useHttp();
  const invalidate = useYearInvalidate();
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      http.post(`/accounting/fiscal-years/${id}/reopen`, {
        body: { reason },
        schema: z.object({ fiscalYearId: z.string(), reversalDocNo: z.string().nullable() }),
      }),
    onSuccess: invalidate,
  });
}
