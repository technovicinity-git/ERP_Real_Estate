// HR (P7-01, P7-02): the employee's service record and leave balances, balance adjustment, the
// leave accrual run, the standard leave types and the year's holidays with the fixed-date
// template. Employees, departments, lifecycle events, leave types and applications use the
// generic entity hooks (`useRecordList`, `useSaveRecord`); approval goes through the workflow
// hooks.
import {
  EmployeeHistoryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueResponseSchema,
  type LeaveAdjustRequest,
  LeaveAdjustResponseSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysResponseSchema,
  LoadLeaveTypesResponseSchema,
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
