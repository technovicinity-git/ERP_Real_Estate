// Accounting (P4-01..P4-03, P4-06): the account picker of the voucher lines grid, fiscal years
// and period locks, setting up a company's books from a template, posting-account mappings.
// Vouchers, accounts and mappings themselves go through the generic entity hooks.
import {
  AccountingSetupResponseSchema,
  AccountPickerResponseSchema,
  FiscalYearListResponseSchema,
  MappingStatusResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useHttp } from '../../provider.js';

export const accountingKeys = {
  all: ['accounting'] as const,
  accounts: () => ['accounting', 'accounts'] as const,
  fiscalYears: () => ['accounting', 'fiscal-years'] as const,
  mappings: () => ['accounting', 'mappings'] as const,
};

/** Every account of the company (codes, groups flagged) for the line picker; cached a while. */
export function useAccountPicker(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: accountingKeys.accounts(),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/accounts', { schema: AccountPickerResponseSchema, signal })
        .then((r) => r.items),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export function useFiscalYears() {
  const http = useHttp();
  return useQuery({
    queryKey: accountingKeys.fiscalYears(),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/fiscal-years', { schema: FiscalYearListResponseSchema, signal })
        .then((r) => r.items),
  });
}

export function useLockPeriod() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, locked }: { id: string; locked: boolean }) =>
      http.post(`/accounting/periods/${id}/lock`, { body: { locked }, schema: z.unknown() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: accountingKeys.fiscalYears() }),
  });
}

export function useCreateFiscalYear() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (startDate: string) =>
      http.post('/accounting/fiscal-years', { body: { startDate }, schema: z.unknown() }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: accountingKeys.fiscalYears() }),
  });
}

/** Seeds the company's books (chart of accounts, fiscal year, mappings, number series). */
export function useAccountingSetup() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (template: 'real_estate_bd') =>
      http.post('/accounting/setup', { body: { template }, schema: AccountingSetupResponseSchema }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useMappingStatus() {
  const http = useHttp();
  return useQuery({
    queryKey: accountingKeys.mappings(),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/mappings', { schema: MappingStatusResponseSchema, signal })
        .then((r) => r.items),
  });
}
