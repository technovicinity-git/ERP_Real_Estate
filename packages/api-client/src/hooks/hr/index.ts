// HR (P7-01 to P7-04): the employee's service record and leave balances, balance adjustment,
// the leave accrual run, the standard leave types and the year's holidays with the fixed-date
// template; attendance imports and an employee's month; the standard salary structure, a
// structure's preview and an employee's salary card; payroll runs (P7-05): prepare, create,
// compute (polled while the worker computes), payslips with adjustments, leaving employees out,
// the posting preview, the bank advice, payment details, workflow steps and the standard tax
// slabs. Employees, departments, lifecycle events, leave types and applications use the
// generic entity hooks (`useRecordList`, `useSaveRecord`); approval goes through the workflow
// hooks.
import {
  AttendanceImportPreviewResponseSchema,
  type AttendanceImportRequest,
  AttendanceImportResponseSchema,
  AttendanceImportsResponseSchema,
  AttendanceMonthResponseSchema,
  type CreatePayrollRunRequest,
  EmployeeHistoryResponseSchema,
  EmployeeSalaryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueResponseSchema,
  type LeaveAdjustRequest,
  LeaveAdjustResponseSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysResponseSchema,
  LoadLeaveTypesResponseSchema,
  LoadSalaryStandardResponseSchema,
  LoadTaxSlabsResponseSchema,
  type PayAdjustmentRequest,
  PayrollBankAdviceResponseSchema,
  PayrollPayAccountsResponseSchema,
  type PayrollPaymentRequest,
  PayrollPostingPreviewResponseSchema,
  PayrollPrepareResponseSchema,
  PayrollRunResponseSchema,
  PayrollRunsResponseSchema,
  PayslipDetailResponseSchema,
  type SalaryPreviewRequest,
  SalaryPreviewResponseSchema,
  TransitionResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { workflowKeys } from '../workflow/index.js';

export const hrKeys = {
  all: ['hr'] as const,
  history: (employeeId: string) => ['hr', 'history', employeeId] as const,
  balancesOf: (employeeId: string) => ['hr', 'leave-balances', employeeId] as const,
  balances: (employeeId: string, year: number) =>
    ['hr', 'leave-balances', employeeId, year] as const,
  holidays: (year: number) => ['hr', 'holidays', year] as const,
  attendance: ['hr', 'attendance'] as const,
  attendanceMonth: (employeeId: string, month: string) =>
    ['hr', 'attendance', 'month', employeeId, month] as const,
  attendanceImports: ['hr', 'attendance', 'imports'] as const,
  salary: (employeeId: string) => ['hr', 'salary', employeeId] as const,
  salaryPreview: (structureId: string, gross: string, pfMember: boolean) =>
    ['hr', 'salary-preview', structureId, gross, pfMember] as const,
  payroll: ['hr', 'payroll'] as const,
  payrollRuns: ['hr', 'payroll', 'runs'] as const,
  payrollRun: (id: string) => ['hr', 'payroll', 'run', id] as const,
  payrollPrepare: (period: string, runType: string) =>
    ['hr', 'payroll', 'prepare', period, runType] as const,
  payslip: (runId: string, employeeId: string) =>
    ['hr', 'payroll', 'run', runId, 'payslip', employeeId] as const,
  postingPreview: (runId: string) => ['hr', 'payroll', 'run', runId, 'posting'] as const,
  bankAdvice: (runId: string) => ['hr', 'payroll', 'run', runId, 'advice'] as const,
  payAccounts: ['hr', 'payroll', 'pay-accounts'] as const,
};
const PAYROLL_RUN = 'hr_payroll.payroll_run';

/** Rule problems (a below-zero adjustment) are shown by the screen. */
const SCREEN_HANDLES = { silent: true } as const;

/** The employee's service record: joining and every lifecycle event with what it changed. */
export function useEmployeeHistory(employeeId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.history(employeeId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/hr/employees/${employeeId}/history`, {
        schema: EmployeeHistoryResponseSchema,
        signal,
      }),
    enabled: Boolean(employeeId),
  });
}

/** The employee's leave balances of a year: carried, accrued, adjusted, used, pending, left. */
export function useLeaveBalances(employeeId: string | null, year: number) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.balances(employeeId ?? '', year),
    queryFn: ({ signal }) =>
      http.get(`/hr/leave/balances/${employeeId}`, {
        query: { year },
        schema: LeaveBalancesResponseSchema,
        signal,
      }),
    enabled: Boolean(employeeId),
  });
}

/** Adds or takes away leave days with a reason (audited). */
export function useAdjustLeave() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: LeaveAdjustRequest) =>
      http.post('/hr/leave/balances/adjust', { body, schema: LeaveAdjustResponseSchema }),
    onSuccess: (_out, body) => {
      void qc.invalidateQueries({ queryKey: hrKeys.balancesOf(body.employeeId) });
    },
  });
}

/** Recomputes the year's balances of every active employee (the daily job's "Run now"). */
export function useAccrueLeave() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (year?: number) =>
      http.post('/hr/leave/accrue', {
        body: year ? { year } : {},
        schema: LeaveAccrueResponseSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['hr', 'leave-balances'] });
    },
  });
}

/** Adds the Bangladesh Labour Act leave types the company doesn't have yet. */
export function useLoadLeaveTypes() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post('/hr/leave/types/load-standard', {
        body: {},
        schema: LoadLeaveTypesResponseSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.leave_type') });
    },
  });
}

/** The company's holidays of a year, by date. */
export function useHolidays(year: number) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.holidays(year),
    queryFn: ({ signal }) =>
      http.get('/hr/holidays', { query: { year }, schema: HolidaysResponseSchema, signal }),
  });
}

/** Adds the year's fixed-date holidays (setting, Bangladesh by default) not entered yet. */
export function useLoadFixedHolidays() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (year: number) =>
      http.post('/hr/holidays/load-fixed', { body: { year }, schema: LoadHolidaysResponseSchema }),
    onSuccess: (out) => {
      void qc.invalidateQueries({ queryKey: hrKeys.holidays(out.year) });
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.holiday') });
    },
  });
}

/** An employee's attendance of a month ("YYYY-MM"): each recorded day and the summary. */
export function useAttendanceMonth(employeeId: string | null, month: string) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.attendanceMonth(employeeId ?? '', month),
    queryFn: ({ signal }) =>
      http.get(`/hr/attendance/employees/${employeeId}/month`, {
        query: { month },
        schema: AttendanceMonthResponseSchema,
        signal,
      }),
    enabled: Boolean(employeeId),
  });
}

/** The company's recent attendance imports. */
export function useAttendanceImports(enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.attendanceImports,
    queryFn: ({ signal }) =>
      http.get('/hr/attendance/imports', { schema: AttendanceImportsResponseSchema, signal }),
    enabled,
  });
}

/** Reads an uploaded device sheet: its columns, a sample and the suggested mapping. */
export function useAttendanceImportPreview() {
  const http = useHttp();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (fileId: string) =>
      http.post('/hr/attendance/import/preview', {
        body: { fileId },
        schema: AttendanceImportPreviewResponseSchema,
      }),
  });
}

/** Imports an uploaded device sheet; row problems come back in the result. */
export function useImportAttendance() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: AttendanceImportRequest) =>
      http.post('/hr/attendance/import', { body, schema: AttendanceImportResponseSchema }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.attendance });
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.attendance') });
    },
  });
}

/** Adds the standard Bangladesh salary components and structure STD when missing. */
export function useLoadSalaryStandard() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post('/hr/payroll/salary/standard', {
        body: {},
        schema: LoadSalaryStandardResponseSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.salary_component') });
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.salary_structure') });
    },
  });
}

/** The breakdown a saved structure gives a gross (nothing is written). */
export function useSalaryPreview(input: SalaryPreviewRequest | null) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.salaryPreview(
      input?.structureId ?? '',
      input?.gross ?? '',
      input?.pfMember ?? false,
    ),
    queryFn: ({ signal }) =>
      http.post('/hr/payroll/salary/preview', {
        body: input!,
        schema: SalaryPreviewResponseSchema,
        signal,
      }),
    enabled: Boolean(input),
    meta: SCREEN_HANDLES,
    retry: false,
  });
}

/** The employee's current salary with its breakdown, and every salary on record. */
export function useEmployeeSalary(employeeId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.salary(employeeId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/hr/payroll/employees/${employeeId}/salary`, {
        schema: EmployeeSalaryResponseSchema,
        signal,
      }),
    enabled: Boolean(employeeId),
  });
}

// ---------------------------------------------------------------- payroll runs (P7-05)

/** The company's payroll runs, newest month first. */
export function usePayrollRuns() {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.payrollRuns,
    queryFn: ({ signal }) =>
      http.get('/hr/payroll/runs', { schema: PayrollRunsResponseSchema, signal }),
  });
}

/** What the new run dialog checks: employees, missing salaries, attendance, tax slabs. */
export function usePayrollPrepare(period: string | null, runType: 'salary' | 'bonus') {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.payrollPrepare(period ?? '', runType),
    queryFn: ({ signal }) =>
      http.get('/hr/payroll/prepare', {
        query: { period: period!, runType },
        schema: PayrollPrepareResponseSchema,
        signal,
      }),
    enabled: Boolean(period),
  });
}

export function useCreatePayrollRun() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: CreatePayrollRunRequest) =>
      http.post('/hr/payroll/runs', { body, schema: z.object({ id: z.uuid() }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: hrKeys.payrollRuns }),
  });
}

const computing = (status: string | undefined) => status === 'queued' || status === 'running';

/** A run with its totals and payslips; polled while the worker computes it. */
export function usePayrollRun(id: string | null, options: { pollMs?: number } = {}) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.payrollRun(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/hr/payroll/runs/${id}`, { schema: PayrollRunResponseSchema, signal }),
    enabled: Boolean(id),
    refetchInterval: (q) =>
      computing(q.state.data?.run.computeStatus) ? (options.pollMs ?? 1500) : false,
  });
}

/** Everything that hangs off a run (detail, payslips, preview, advice, lists, workflow) — also
 * for the screen after an approval decision, which the approvals API doesn't know is a run's. */
export function useRefreshPayrollRun(id: string) {
  const qc = useQueryClient();
  return async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: hrKeys.payrollRun(id) }),
      qc.invalidateQueries({ queryKey: hrKeys.payrollRuns }),
      qc.invalidateQueries({ queryKey: workflowKeys.all }),
      qc.invalidateQueries({ queryKey: entityKeys.entity(PAYROLL_RUN) }),
    ]);
  };
}

export function useComputePayrollRun(id: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(id);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: () =>
      http.post(`/hr/payroll/runs/${id}/compute`, {
        body: {},
        schema: z.object({ queued: z.boolean() }),
      }),
    onSuccess: refresh,
  });
}

/** Submit, reopen, post, pay or cancel (`wf.hr_payroll_run.*`). */
export function usePayrollRunTransition(id: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(id);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (input: { transition: string; comment?: string }) =>
      http.post(`/e/${PAYROLL_RUN}/${id}/transition`, {
        body: input,
        schema: TransitionResponseSchema,
      }),
    onSuccess: refresh,
  });
}

/** One employee's payslip in a run (the drawer). */
export function usePayslip(runId: string, employeeId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.payslip(runId, employeeId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/hr/payroll/runs/${runId}/payslips/${employeeId}`, {
        schema: PayslipDetailResponseSchema,
        signal,
      }),
    enabled: Boolean(employeeId),
  });
}

const AdjustmentsSchema = z.object({ adjustments: z.array(z.unknown()) });

export function useAddPayAdjustment(runId: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(runId);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: PayAdjustmentRequest) =>
      http.post(`/hr/payroll/runs/${runId}/adjustments`, { body, schema: AdjustmentsSchema }),
    onSuccess: refresh,
  });
}

export function useRemovePayAdjustment(runId: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(runId);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (adjustmentId: string) =>
      http.delete(`/hr/payroll/runs/${runId}/adjustments/${adjustmentId}`, {
        schema: AdjustmentsSchema,
      }),
    onSuccess: refresh,
  });
}

/** Leaves an employee out of the run (or back in). */
export function useExcludeFromRun(runId: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(runId);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: { employeeId: string; excluded: boolean }) =>
      http.post(`/hr/payroll/runs/${runId}/exclude`, {
        body,
        schema: z.object({ ok: z.boolean() }),
      }),
    onSuccess: refresh,
  });
}

/** The journal posting will write (the confirm step). */
export function usePayrollPostingPreview(runId: string, enabled: boolean) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.postingPreview(runId),
    queryFn: ({ signal }) =>
      http.get(`/hr/payroll/runs/${runId}/posting-preview`, {
        schema: PayrollPostingPreviewResponseSchema,
        signal,
      }),
    enabled,
    meta: SCREEN_HANDLES,
    retry: false,
  });
}

/** The bank advice per bank and the cash sheet. */
export function usePayrollBankAdvice(runId: string, enabled: boolean) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.bankAdvice(runId),
    queryFn: ({ signal }) =>
      http.get(`/hr/payroll/runs/${runId}/bank-advice`, {
        schema: PayrollBankAdviceResponseSchema,
        signal,
      }),
    enabled,
  });
}

/** Cash and bank accounts salaries are paid from. */
export function usePayrollPayAccounts(enabled: boolean) {
  const http = useHttp();
  return useQuery({
    queryKey: hrKeys.payAccounts,
    queryFn: ({ signal }) =>
      http.get('/hr/payroll/pay-accounts', { schema: PayrollPayAccountsResponseSchema, signal }),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Saves how a posted run is paid (then "Mark paid" runs the `pay` step). */
export function useSetPayrollPayment(runId: string) {
  const http = useHttp();
  const refresh = useRefreshPayrollRun(runId);
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (body: PayrollPaymentRequest) =>
      http.put(`/hr/payroll/runs/${runId}/payment`, {
        body,
        schema: z.object({ version: z.number() }),
      }),
    onSuccess: refresh,
  });
}

/** Adds the standard income tax slabs of an income year. */
export function useLoadTaxSlabs() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (incomeYear: string) =>
      http.post('/hr/payroll/tax-slabs/standard', {
        body: { incomeYear },
        schema: LoadTaxSlabsResponseSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: hrKeys.payroll });
      void qc.invalidateQueries({ queryKey: entityKeys.lists('hr_payroll.tax_slab') });
    },
  });
}
