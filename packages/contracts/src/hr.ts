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

// ---------------------------------------------------------------- payroll runs (P7-05)

export const PAYROLL_RUN_TYPES = ['salary', 'bonus'] as const;
export const PAYROLL_RUN_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'posted',
  'paid',
  'cancelled',
] as const;
export const PAYROLL_COMPUTE_STATUSES = [
  'not_started',
  'queued',
  'running',
  'done',
  'failed',
] as const;
export const PAYSLIP_ATTENTION = ['negative_net', 'no_bank', 'prorated', 'not_eligible'] as const;
const PositiveAmount = z
  .string()
  .trim()
  .regex(/^\d{1,16}(\.\d{1,2})?$/, 'A positive amount')
  .refine((v) => Number(v) > 0, 'A positive amount');
const RunType = z.enum(PAYROLL_RUN_TYPES);

export const PayrollPrepareQuerySchema = z.object({
  period: Month,
  runType: RunType.default('salary'),
});
export const PayrollPrepareResponseSchema = z.object({
  period: Month,
  runType: RunType,
  activeEmployees: z.number().int(),
  withoutSalary: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
  attendanceEmployees: z.number().int(),
  attendanceFeature: z.boolean(),
  existingRunId: z.uuid().nullable(),
  recurringAdjustments: z.number().int(),
  postingDate: IsoDate,
  incomeYear: z.string(),
  taxSlabsMissing: z.boolean(),
});
export type PayrollPrepareResponse = z.infer<typeof PayrollPrepareResponseSchema>;

export const CreatePayrollRunRequestSchema = z.object({
  period: Month,
  runType: RunType.default('salary'),
  bonusName: z.string().trim().min(1).max(120).optional(),
  postingDate: IsoDate.optional(),
  /** Null/absent: every active employee. */
  employeeIds: z.array(z.uuid()).min(1).max(5000).nullable().optional(),
  note: z.string().trim().max(500).optional(),
});
export type CreatePayrollRunRequest = z.input<typeof CreatePayrollRunRequestSchema>;

const RunTotals = z.object({
  employees: z.number().int(),
  gross: Money,
  earnings: Money,
  deductions: Money,
  tax: Money,
  pfEmployee: Money,
  pfEmployer: Money,
  net: Money,
  employerCost: Money,
  cash: Money,
  cashCount: z.number().int(),
});

export const PayrollRunSummarySchema = z.object({
  id: z.uuid(),
  period: Month,
  runType: RunType,
  bonusName: z.string().nullable(),
  status: z.enum(PAYROLL_RUN_STATUSES),
  computeStatus: z.enum(PAYROLL_COMPUTE_STATUSES),
  needsRecompute: z.boolean(),
  employeeCount: z.number().int(),
  totalNet: Money,
  createdAt: z.string(),
});
export type PayrollRunSummary = z.infer<typeof PayrollRunSummarySchema>;
export const PayrollRunsResponseSchema = z.object({ runs: z.array(PayrollRunSummarySchema) });
export type PayrollRunsResponse = z.infer<typeof PayrollRunsResponseSchema>;

export const PayslipRowSchema = z.object({
  employeeId: z.uuid(),
  code: z.string(),
  name: z.string(),
  department: z.string().nullable(),
  designation: z.string().nullable(),
  status: z.enum(['ok', 'error']),
  error: z.string().nullable(),
  payMethod: z.enum(['bank', 'cash']),
  gross: Money,
  earnings: Money,
  deductions: Money,
  tax: Money,
  net: Money,
  previousNet: Money.nullable(),
  attention: z.array(z.enum(PAYSLIP_ATTENTION)),
  adjustments: z.number().int(),
});
export type PayslipRow = z.infer<typeof PayslipRowSchema>;

export const PayrollRunResponseSchema = z.object({
  run: PayrollRunSummarySchema.extend({
    version: z.number().int(),
    postingDate: IsoDate.nullable(),
    computeProgress: z.number().int(),
    computedAt: z.string().nullable(),
    computeError: z.string().nullable(),
    errorCount: z.number().int(),
    blockedCount: z.number().int(),
    attentionCount: z.number().int(),
    approvedOn: IsoDate.nullable(),
    postedOn: IsoDate.nullable(),
    voucher: z.object({ id: z.uuid(), docNo: z.string().nullable() }).nullable(),
    payDate: IsoDate.nullable(),
    payBankAccountId: z.uuid().nullable(),
    payCashAccountId: z.uuid().nullable(),
    emailPayslips: z.boolean(),
    paymentVoucher: z.object({ id: z.uuid(), docNo: z.string().nullable() }).nullable(),
    paidOn: IsoDate.nullable(),
    excluded: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
    note: z.string().nullable(),
  }),
  totals: RunTotals,
  previousTotals: RunTotals.nullable(),
  payslips: z.array(PayslipRowSchema),
});
export type PayrollRunResponse = z.infer<typeof PayrollRunResponseSchema>;

const PayslipLineSchema = z.object({
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  kind: z.enum(['earning', 'deduction']),
  role: z.string(),
  calc: z.string(),
  value: z.string().nullable(),
  source: z.enum(['structure', 'adjustment', 'loan', 'tax', 'bonus']),
  amount: Money,
  prorated: z.boolean(),
});
const AnnualTaxSchema = z.object({
  income: Money,
  exempt: Money,
  taxable: Money,
  grossTax: Money,
  investment: Money,
  rebate: Money,
  minimumApplied: z.boolean(),
  tax: Money,
});
export const PayAdjustmentSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['earning', 'deduction']),
  name: z.string(),
  amount: Money,
  reason: z.string(),
  taxable: z.boolean(),
  recurring: z.boolean(),
  copied: z.boolean(),
});
export type PayAdjustment = z.infer<typeof PayAdjustmentSchema>;

export const PayslipDetailResponseSchema = z.object({
  payslip: z
    .object({
      id: z.uuid(),
      status: z.enum(['ok', 'error']),
      error: z.string().nullable(),
      payMethod: z.enum(['bank', 'cash']),
      bankName: z.string().nullable(),
      daysInMonth: z.number().int(),
      employedDays: z.number().int(),
      absentDays: Decimal1,
      payableDays: Decimal1,
      otHours: z.string(),
      gross: Money,
      earnings: Money,
      deductions: Money,
      net: Money,
      taxable: Money,
      tax: Money,
      pfEmployee: Money,
      pfEmployer: Money,
      previousNet: Money.nullable(),
      attention: z.array(z.enum(PAYSLIP_ATTENTION)),
      lines: z.array(PayslipLineSchema),
      projection: z
        .object({
          incomeYear: z.string(),
          ytdTaxable: Money,
          ytdTax: Money,
          monthsLeft: z.number().int(),
          projectedIncome: Money,
          annual: AnnualTaxSchema,
          tax: Money,
        })
        .nullable(),
    })
    .nullable(),
  employee: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  previousLines: z.array(z.object({ code: z.string(), name: z.string(), amount: Money })),
  adjustments: z.array(PayAdjustmentSchema),
  stale: z.boolean(),
});
export type PayslipDetailResponse = z.infer<typeof PayslipDetailResponseSchema>;

export const PayAdjustmentRequestSchema = z.object({
  employeeId: z.uuid(),
  kind: z.enum(['earning', 'deduction']),
  name: z.string().trim().min(1).max(120),
  amount: PositiveAmount,
  reason: z.string().trim().min(3).max(500),
  taxable: z.boolean().default(true),
  recurring: z.boolean().default(false),
});
export type PayAdjustmentRequest = z.input<typeof PayAdjustmentRequestSchema>;

export const PayrollExcludeRequestSchema = z.object({
  employeeId: z.uuid(),
  excluded: z.boolean(),
});
export type PayrollExcludeRequest = z.input<typeof PayrollExcludeRequestSchema>;

export const PayrollPaymentRequestSchema = z.object({
  payDate: IsoDate,
  bankAccountId: z.uuid().nullable(),
  cashAccountId: z.uuid().nullable(),
  emailPayslips: z.boolean().default(true),
  version: z.number().int(),
});
export type PayrollPaymentRequest = z.input<typeof PayrollPaymentRequestSchema>;

export const PayrollPostingPreviewResponseSchema = z.object({
  postingDate: IsoDate,
  lines: z.array(
    z.object({
      account: z.object({
        id: z.uuid(),
        code: z.string(),
        name: z.string(),
        nameBn: z.string().nullable(),
      }),
      costCenter: z.string().nullable(),
      party: z.string().nullable(),
      debit: Money.nullable(),
      credit: Money.nullable(),
    }),
  ),
  debit: Money,
  credit: Money,
  balanced: z.boolean(),
});
export type PayrollPostingPreviewResponse = z.infer<typeof PayrollPostingPreviewResponseSchema>;

const AdviceRow = z.object({
  employeeCode: z.string(),
  employeeName: z.string(),
  bankName: z.string().nullable(),
  bankBranch: z.string().nullable(),
  bankAccountName: z.string().nullable(),
  bankAccountNo: z.string().nullable(),
  bankRoutingNo: z.string().nullable(),
  net: Money,
});
export const PayrollBankAdviceResponseSchema = z.object({
  period: Month,
  banks: z.array(
    z.object({ bank: z.string(), count: z.number().int(), total: Money, rows: z.array(AdviceRow) }),
  ),
  cash: z.object({ count: z.number().int(), total: Money, rows: z.array(AdviceRow) }),
});
export type PayrollBankAdviceResponse = z.infer<typeof PayrollBankAdviceResponseSchema>;

export const PayrollPayAccountsResponseSchema = z.object({
  accounts: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      kind: z.enum(['bank', 'cash']),
    }),
  ),
});
export type PayrollPayAccountsResponse = z.infer<typeof PayrollPayAccountsResponseSchema>;

export const LoadTaxSlabsRequestSchema = z.object({
  incomeYear: z.string().regex(/^\d{4}-\d{2}$/),
});
export const LoadTaxSlabsResponseSchema = z.object({
  incomeYear: z.string(),
  added: z.number().int(),
});
export type LoadTaxSlabsResponse = z.infer<typeof LoadTaxSlabsResponseSchema>;
