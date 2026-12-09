// HR (08-MODULES/hr-payroll.md "HR"; P7-01, P7-02): the employee's service record, leave
// balances and their adjustment, the leave accrual run, standard leave types and company
// holidays with the fixed-date template. Employees, departments, events, leave types and
// applications use the generic entity API (approval through the workflow API).
import { z } from 'zod';

/** Days to one decimal (half days) as text. */
const Days = z.string().regex(/^-?\d+\.\d$/);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const YearSchema = z.coerce.number().int().min(2000).max(2100);

export const HR_EVENT_TYPES = [
  'confirmation',
  'promotion',
  'transfer',
  'increment',
  'separation',
] as const;
export type HrEventType = (typeof HR_EVENT_TYPES)[number];

export const EmployeeHistoryResponseSchema = z.object({
  employee: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    status: z.string(),
  }),
  entries: z.array(
    z.object({
      id: z.uuid().nullable(),
      docNo: z.string().nullable(),
      type: z.enum([...HR_EVENT_TYPES, 'joined']),
      status: z.string(),
      effectiveDate: IsoDate,
      reason: z.string().nullable(),
      changes: z.array(
        z.object({
          field: z.enum([
            'designation',
            'grade',
            'department',
            'posting',
            'gross',
            'lastWorkingDay',
          ]),
          from: z.string().nullable(),
          to: z.string().nullable(),
        }),
      ),
    }),
  ),
});
export type EmployeeHistoryResponse = z.infer<typeof EmployeeHistoryResponseSchema>;

export const LeaveBalancesResponseSchema = z.object({
  employee: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  year: z.number().int(),
  items: z.array(
    z.object({
      leaveTypeId: z.uuid(),
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      paid: z.boolean(),
      allowNegative: z.boolean(),
      carried: Days,
      accrued: Days,
      adjusted: Days,
      used: Days,
      pending: Days,
      available: Days,
    }),
  ),
});
export type LeaveBalancesResponse = z.infer<typeof LeaveBalancesResponseSchema>;

export const LeaveAdjustRequestSchema = z.object({
  employeeId: z.uuid(),
  leaveTypeId: z.uuid(),
  year: YearSchema,
  /** Whole or half days; negative takes days away. */
  days: z.string().regex(/^-?\d{1,3}(\.[05])?$/, 'Whole or half days'),
  reason: z.string().trim().min(1).max(500),
});
export type LeaveAdjustRequest = z.infer<typeof LeaveAdjustRequestSchema>;

export const LeaveAdjustResponseSchema = z.object({
  balanceId: z.uuid(),
  adjusted: Days,
  available: Days,
});

export const LeaveAccrueRequestSchema = z.object({ year: YearSchema.optional() });
export const LeaveAccrueResponseSchema = z.object({
  year: z.number().int(),
  employees: z.number().int(),
  balances: z.number().int(),
});

export const LoadLeaveTypesResponseSchema = z.object({
  added: z.array(z.string()),
  skipped: z.number().int(),
});

export const HOLIDAY_KINDS = ['national', 'festival', 'company', 'other'] as const;

export const HolidaysResponseSchema = z.object({
  year: z.number().int(),
  items: z.array(
    z.object({
      id: z.uuid(),
      date: IsoDate,
      name: z.string(),
      nameBn: z.string().nullable(),
      kind: z.enum(HOLIDAY_KINDS),
      note: z.string().nullable(),
    }),
  ),
});
export type HolidaysResponse = z.infer<typeof HolidaysResponseSchema>;

export const LoadHolidaysRequestSchema = z.object({ year: YearSchema });
export const LoadHolidaysResponseSchema = z.object({
  year: z.number().int(),
  added: z.number().int(),
  skipped: z.number().int(),
});
