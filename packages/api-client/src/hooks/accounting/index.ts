// Accounting (P4-01..P4-03, P4-06): the account picker of the voucher lines grid, fiscal years
// and period locks, setting up a company's books from a template, posting-account mappings.
// Banking (P4-04, P4-05): bank accounts, the cheque register and its actions, statement import
// and reconciliation. Vouchers, accounts, mappings, bank accounts and cheque books themselves go
// through the generic entity hooks.
import {
  AccountingSetupResponseSchema,
  AccountPickerResponseSchema,
  BankAccountListResponseSchema,
  type BounceChequeRequest,
  type CancelChequeRequest,
  type ChequeListQuery,
  ChequeListResponseSchema,
  ChequeResponseSchema,
  type ClearChequeRequest,
  FiscalYearListResponseSchema,
  type IssueChequeRequest,
  MappingStatusResponseSchema,
  type PostStatementLineRequest,
  type ReceiveChequeRequest,
  type ReconcileRequest,
  ReconciliationResponseSchema,
  type SpoilChequeRequest,
  type StatementImportRequest,
  StatementImportResponseSchema,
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

// ---------------------------------------------------------------- banking (P4-04, P4-05)

export const bankingKeys = {
  banks: () => ['accounting', 'banks'] as const,
  cheques: (filter: ChequeListQuery) => ['accounting', 'cheques', filter] as const,
  chequesAll: () => ['accounting', 'cheques'] as const,
  reconciliation: (bankId: string, asOf: string | undefined) =>
    ['accounting', 'reconciliation', bankId, asOf ?? null] as const,
  reconciliationAll: () => ['accounting', 'reconciliation'] as const,
};

/** Bank accounts with their ledger account, book balance and cheque books. */
export function useBankAccounts(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: bankingKeys.banks(),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/banks', { schema: BankAccountListResponseSchema, signal })
        .then((r) => r.items),
    enabled,
  });
}

export function useCheques(filter: ChequeListQuery) {
  const http = useHttp();
  return useQuery({
    queryKey: bankingKeys.cheques(filter),
    queryFn: ({ signal }) =>
      http
        .get('/accounting/cheques', {
          schema: ChequeListResponseSchema,
          signal,
          query: Object.fromEntries(
            Object.entries(filter).filter(([, v]) => v !== undefined && v !== ''),
          ),
        })
        .then((r) => r.items),
    placeholderData: (previous) => previous,
  });
}

/** After any cheque action: the register, bank balances and reconciliation change. */
function useBankingInvalidate() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: bankingKeys.chequesAll() });
    void qc.invalidateQueries({ queryKey: bankingKeys.banks() });
    void qc.invalidateQueries({ queryKey: bankingKeys.reconciliationAll() });
  };
}

export type ChequeAction =
  | { kind: 'receive'; body: ReceiveChequeRequest }
  | { kind: 'issue'; body: IssueChequeRequest }
  | { kind: 'spoil'; body: SpoilChequeRequest }
  | { kind: 'clear'; id: string; body: ClearChequeRequest }
  | { kind: 'bounce'; id: string; body: BounceChequeRequest }
  | { kind: 'cancel'; id: string; body: CancelChequeRequest };

/** Receive / issue / spoil / clear / bounce / cancel a cheque. */
export function useChequeAction() {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: (a: ChequeAction) =>
      http
        .post(
          'id' in a ? `/accounting/cheques/${a.id}/${a.kind}` : `/accounting/cheques/${a.kind}`,
          { body: a.body, schema: ChequeResponseSchema },
        )
        .then((r) => r.cheque),
    onSuccess: invalidate,
  });
}

export function useReconciliation(bankId: string | null, asOf?: string) {
  const http = useHttp();
  return useQuery({
    queryKey: bankingKeys.reconciliation(bankId ?? '', asOf),
    queryFn: ({ signal }) =>
      http.get(`/accounting/banks/${bankId}/reconciliation`, {
        schema: ReconciliationResponseSchema,
        signal,
        query: asOf ? { asOf } : {},
      }),
    enabled: Boolean(bankId),
  });
}

/** Preview (`commit: false`) or import a statement CSV. */
export function useImportStatement(bankId: string) {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: (body: StatementImportRequest) =>
      http.post(`/accounting/banks/${bankId}/statements`, {
        body,
        schema: StatementImportResponseSchema,
      }),
    onSuccess: (out) => {
      if (out.statementId) invalidate();
    },
  });
}

export function useDeleteStatement(bankId: string) {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: (statementId: string) =>
      http.delete(`/accounting/banks/${bankId}/statements/${statementId}`, {
        schema: z.unknown(),
      }),
    onSuccess: invalidate,
  });
}

export function useReconcile(bankId: string) {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: (body: ReconcileRequest) =>
      http.post(`/accounting/banks/${bankId}/reconcile`, {
        body,
        schema: z.object({ reconciled: z.number() }),
      }),
    onSuccess: invalidate,
  });
}

export function useUnreconcile(bankId: string) {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: (ledgerEntryIds: string[]) =>
      http.post(`/accounting/banks/${bankId}/unreconcile`, {
        body: { ledgerEntryIds },
        schema: z.object({ unreconciled: z.number() }),
      }),
    onSuccess: invalidate,
  });
}

/** Posts an unmatched bank line (charges, interest) to `accountId` and matches it. */
export function usePostStatementLine(bankId: string) {
  const http = useHttp();
  const invalidate = useBankingInvalidate();
  return useMutation({
    mutationFn: ({ lineId, body }: { lineId: string; body: PostStatementLineRequest }) =>
      http.post(`/accounting/banks/${bankId}/statement-lines/${lineId}/post`, {
        body,
        schema: z.object({ voucherId: z.string(), docNo: z.string() }),
      }),
    onSuccess: invalidate,
  });
}
export * from './fund-books.js';
export * from './period-end.js';
