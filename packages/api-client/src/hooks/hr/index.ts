// HR (P7-01 to P7-04): the employee's service record and leave balances, balance adjustment,
// the leave accrual run, the standard leave types and the year's holidays with the fixed-date
// template; attendance imports and an employee's month; the standard salary structure, a
// structure's preview and an employee's salary card. Employees, departments, lifecycle events, leave types and applications use the
// generic entity hooks (`useRecordList`, `useSaveRecord`); approval goes through the workflow
// hooks.
import {
  AttendanceImportPreviewResponseSchema,
  type AttendanceImportRequest,
  AttendanceImportResponseSchema,
  AttendanceImportsResponseSchema,
  AttendanceMonthResponseSchema,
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
  type SalaryPreviewRequest,
  SalaryPreviewResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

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
};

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
