// HR (08-MODULES/hr-payroll.md "HR"; P7-01 to P7-04): the employee's service record, leave
// balances and their adjustment, the leave accrual run, standard leave types and company
// holidays with the fixed-date template. Employees, departments, events, leave types and
// applications use the generic entity API (approval through the workflow API). Attendance
// imports, an employee's month and the payroll summary (P7-03); the salary preview, the standard
// structure and an employee's salary card (P7-04).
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

// ---------------------------------------------------------------- attendance (P7-03)

export const ATTENDANCE_STATUSES = [
  'present',
  'late',
  'half_day',
  'absent',
  'leave',
  'holiday',
  'weekly_off',
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];
const Month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const Hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const Column = z.string().trim().min(1).max(120);

/** Which columns of the sheet hold what: a daily sheet (date, in, out) or a punch log. */
export const AttendanceMappingSchema = z
  .object({
    employee: Column,
    date: Column.optional(),
    in: Column.optional(),
    out: Column.optional(),
    punch: Column.optional(),
  })
  .refine((m) => Boolean(m.punch) || (Boolean(m.date) && Boolean(m.in)), {
    message: 'Map the punch column, or the date and in-time columns',
    path: ['punch'],
  });
export type AttendanceMapping = z.infer<typeof AttendanceMappingSchema>;

export const AttendanceImportPreviewRequestSchema = z.object({ fileId: z.uuid() });
export const AttendanceImportPreviewResponseSchema = z.object({
  fileName: z.string(),
  headers: z.array(z.string()),
  sample: z.array(z.array(z.string())),
  rowCount: z.number().int(),
  suggested: z.object({
    employee: z.string().optional(),
    date: z.string().optional(),
    in: z.string().optional(),
    out: z.string().optional(),
    punch: z.string().optional(),
  }),
});
export type AttendanceImportPreviewResponse = z.infer<typeof AttendanceImportPreviewResponseSchema>;

export const AttendanceImportRequestSchema = z
  .object({
    fileId: z.uuid(),
    mapping: AttendanceMappingSchema,
    from: IsoDate.optional(),
    to: IsoDate.optional(),
    markAbsent: z.boolean().default(true),
  })
  .refine((b) => !b.from || !b.to || b.from <= b.to, {
    message: 'The period ends on or after it starts',
    path: ['to'],
  });
export type AttendanceImportRequest = z.input<typeof AttendanceImportRequestSchema>;

const ImportFormat = z.enum(['daily', 'punches']);
export const AttendanceImportResponseSchema = z.object({
  importId: z.uuid(),
  format: ImportFormat,
  from: IsoDate,
  to: IsoDate,
  totalRows: z.number().int(),
  failedRows: z.number().int(),
  employees: z.number().int(),
  daysWritten: z.number().int(),
  daysKept: z.number().int(),
  errors: z.array(z.object({ row: z.number().int(), message: z.string() })),
});
export type AttendanceImportResponse = z.infer<typeof AttendanceImportResponseSchema>;

export const AttendanceImportsResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string(),
      format: ImportFormat,
      from: IsoDate,
      to: IsoDate,
      totalRows: z.number().int(),
      failedRows: z.number().int(),
      daysWritten: z.number().int(),
      daysKept: z.number().int(),
      at: z.string(),
    }),
  ),
});
export type AttendanceImportsResponse = z.infer<typeof AttendanceImportsResponseSchema>;

const Decimal1 = z.string().regex(/^-?\d+\.\d$/);
export const AttendanceSummarySchema = z.object({
  days: z.number().int(),
  present: z.number().int(),
  late: z.number().int(),
  halfDay: z.number().int(),
  absent: z.number().int(),
  leave: z.number().int(),
  holiday: z.number().int(),
  weeklyOff: z.number().int(),
  lateAbsentDays: z.number().int(),
  absentDays: Decimal1,
  payableDays: Decimal1,
  overtimeMinutes: z.number().int(),
  overtimeHours: z.string().regex(/^\d+\.\d{2}$/),
});
export type AttendanceSummary = z.infer<typeof AttendanceSummarySchema>;

export const AttendanceSummaryQuerySchema = z.object({
  employeeId: z.uuid(),
  from: IsoDate,
  to: IsoDate,
});

export const AttendanceMonthResponseSchema = z.object({
  employee: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  month: Month,
  from: IsoDate,
  to: IsoDate,
  days: z.array(
    z.object({
      date: IsoDate,
      status: z.enum(ATTENDANCE_STATUSES),
      inTime: Hhmm.nullable(),
      outTime: Hhmm.nullable(),
      workedMinutes: z.number().int().nullable(),
      lateMinutes: z.number().int(),
      earlyMinutes: z.number().int(),
      overtimeMinutes: z.number().int(),
      incomplete: z.boolean(),
      adjusted: z.boolean(),
      source: z.enum(['import', 'manual', 'adjustment', 'system']),
    }),
  ),
  summary: AttendanceSummarySchema,
});
export type AttendanceMonthResponse = z.infer<typeof AttendanceMonthResponseSchema>;
export const MonthSchema = Month;

// ---------------------------------------------------------------- salary (P7-04)

const Money = z.string().regex(/^-?\d+\.\d{2}$/);
export const SALARY_CALCS = [
  'fixed',
  'pct_basic',
  'pct_gross',
  'formula',
  'remainder',
  'payroll',
] as const;
const SalaryLine = z.object({
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  kind: z.enum(['earning', 'deduction']),
  role: z.string(),
  calc: z.enum(SALARY_CALCS),
  amount: Money,
});

export const SalaryPreviewRequestSchema = z.object({
  structureId: z.uuid(),
  gross: z
    .string()
    .trim()
    .regex(/^\d{1,16}(\.\d{1,2})?$/, 'A positive amount')
    .refine((v) => Number(v) > 0, 'A positive amount'),
  pfMember: z.boolean().default(false),
});
export type SalaryPreviewRequest = z.input<typeof SalaryPreviewRequestSchema>;

export const SalaryPreviewResponseSchema = z.object({
  lines: z.array(SalaryLine.extend({ inGross: z.boolean() })),
  earnings: Money,
  deductions: Money,
  net: Money,
  grossEarnings: Money,
});
export type SalaryPreviewResponse = z.infer<typeof SalaryPreviewResponseSchema>;

export const LoadSalaryStandardResponseSchema = z.object({
  componentsAdded: z.array(z.string()),
  structureCreated: z.boolean(),
  structureId: z.uuid(),
});
export type LoadSalaryStandardResponse = z.infer<typeof LoadSalaryStandardResponseSchema>;

export const EmployeeSalaryResponseSchema = z.object({
  employee: z.object({ id: z.uuid(), code: z.string(), name: z.string(), pfMember: z.boolean() }),
  current: z
    .object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      effectiveFrom: IsoDate,
      gross: Money,
      earnings: Money,
      deductions: Money,
      net: Money,
      lines: z.array(SalaryLine),
    })
    .nullable(),
  history: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      effectiveFrom: IsoDate,
      gross: Money,
      net: Money,
      structure: z.string(),
      status: z.enum(['draft', 'pending_approval', 'approved', 'cancelled']),
      source: z.enum(['manual', 'increment']),
      current: z.boolean(),
    }),
  ),
});
export type EmployeeSalaryResponse = z.infer<typeof EmployeeSalaryResponseSchema>;
