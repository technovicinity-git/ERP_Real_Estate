// HR action endpoints (07 §4 "HR", P7-01, P7-02). Employees, departments, designations, grades,
// shifts, events, holidays, leave types and leave applications go through the generic
// `/e/:entity` API (approval through the workflow API); these are the employee's service record
// and leave balances, balance adjustment, the accrual run ("Run now" of the daily job), the
// standard leave types and the year's holidays with the fixed-date template. P7-03: attendance
// imports from an uploaded sheet (read through erp-api's import reader), an employee's month and
// the payroll summary; P7-04: the standard salary structure, a structure's preview for a gross
// and an employee's salary card; P7-05: payroll runs (prepare, create, compute, the run page,
// a payslip with its adjustments, leaving employees out, the posting preview, payment details,
// the bank advice) and the standard tax slabs. Approval, posting and paying go through the
// workflow API (`wf.hr_payroll_run.*`).
import {
  AppError,
  AttendanceImportPreviewRequestSchema,
  AttendanceImportPreviewResponseSchema,
  AttendanceImportRequestSchema,
  AttendanceImportResponseSchema,
  AttendanceImportsResponseSchema,
  AttendanceMonthResponseSchema,
  AttendanceSummaryQuerySchema,
  AttendanceSummarySchema,
  CreatePayrollRunRequestSchema,
  EmployeeHistoryResponseSchema,
  EmployeeSalaryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueRequestSchema,
  LeaveAccrueResponseSchema,
  LeaveAdjustRequestSchema,
  LeaveAdjustResponseSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysRequestSchema,
  LoadHolidaysResponseSchema,
  LoadLeaveTypesResponseSchema,
  LoadSalaryStandardResponseSchema,
  LoadTaxSlabsRequestSchema,
  LoadTaxSlabsResponseSchema,
  MonthSchema,
  PayAdjustmentRequestSchema,
  PayrollBankAdviceResponseSchema,
  PayrollExcludeRequestSchema,
  PayrollPayAccountsResponseSchema,
  PayrollPaymentRequestSchema,
  PayrollPostingPreviewResponseSchema,
  PayrollPrepareQuerySchema,
  PayrollPrepareResponseSchema,
  PayrollRunResponseSchema,
  PayrollRunsResponseSchema,
  PayslipDetailResponseSchema,
  SalaryPreviewRequestSchema,
  SalaryPreviewResponseSchema,
  todayIn,
  YearSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import { suggestAttendanceMapping } from './attendance-rules.js';
import { type AttendanceService, MAX_IMPORT_DAYS } from './attendance-service.js';
import type { EmployeeService } from './employee-service.js';
import type { LeaveService } from './leave-service.js';
import type { PayrollService } from './payroll-service.js';
import type { SalaryService } from './salary-service.js';

/** erp-api's plumbing (structural; the same shape the other modules use). */
export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  validated<B extends z.ZodType, P extends z.ZodType>(
    schemas: { body?: B; params?: P },
    handler: (
      input: { body: z.infer<B>; params: z.infer<P> },
      req: Request,
      res: Response,
    ) => Promise<void>,
  ): RequestHandler;
  transaction<T>(
    req: Request,
    permission: string | null,
    fn: (repo: RepoContext) => Promise<T>,
  ): Promise<T>;
}

/** erp-api's reader of an uploaded CSV/XLSX (the user's own file, scanned, with a header row). */
export type SheetReader = (
  req: Request,
  fileId: string,
) => Promise<{ name: string; headers: string[]; rows: string[][] }>;

export interface HrRouteServices {
  employees: EmployeeService;
  leave: LeaveService;
  attendance: AttendanceService;
  salaries: SalaryService;
  payroll?: PayrollService | undefined;
  sheets?: SheetReader | undefined;
}

const Id = z.object({ id: z.uuid() });
/** GET handlers: errors go to the error middleware. */
const handle =
  (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };
const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code: 'invalid', message }] });
const yearOf = (req: Request) => {
  const q = YearSchema.safeParse(req.query['year']);
  return q.success ? q.data : Number(todayIn().slice(0, 4));
};

export function hrRoutes(services: HrRouteServices, kit: RouteKit): Router {
  const { employees, leave, attendance, salaries, payroll, sheets } = services;
  const r = Router();

  r.get(
    '/hr/employees/:id/history',
    kit.requirePermission('hr.event.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'hr.event.read', (repo) =>
        employees.history(repo, params.id),
      );
      res.json(EmployeeHistoryResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/leave/balances/:id',
    kit.requirePermission('hr.leave.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.read', (repo) =>
        leave.balances(repo, params.id, yearOf(req)),
      );
      res.json(LeaveBalancesResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/balances/adjust',
    kit.requirePermission('hr.leave.adjust'),
    kit.validated({ body: LeaveAdjustRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.adjust', (repo) => leave.adjust(repo, body));
      res.json(LeaveAdjustResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/accrue',
    kit.requirePermission('hr.leave.adjust'),
    kit.validated({ body: LeaveAccrueRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.leave.adjust', (repo) =>
        leave.accrue(repo, body.year),
      );
      res.json(LeaveAccrueResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/leave/types/load-standard',
    kit.requirePermission('hr.leave_type.create'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'hr.leave_type.create', (repo) =>
        leave.loadStandardTypes(repo),
      );
      res.json(LoadLeaveTypesResponseSchema.parse(out));
    }),
  );

  r.get('/hr/holidays', kit.requirePermission('hr.holiday.read'), async (req, res, next) => {
    try {
      const out = await kit.transaction(req, 'hr.holiday.read', (repo) =>
        leave.holidays(repo, yearOf(req)),
      );
      res.json(HolidaysResponseSchema.parse(out));
    } catch (e) {
      next(e);
    }
  });

  r.post(
    '/hr/holidays/load-fixed',
    kit.requirePermission('hr.holiday.create'),
    kit.validated({ body: LoadHolidaysRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.holiday.create', (repo) =>
        leave.loadFixedHolidays(repo, body.year),
      );
      res.json(LoadHolidaysResponseSchema.parse(out));
    }),
  );

  // ---------------------------------------------------------------- attendance (P7-03)

  r.post(
    '/hr/attendance/import/preview',
    kit.requirePermission('hr.attendance.import'),
    kit.validated({ body: AttendanceImportPreviewRequestSchema }, async ({ body }, req, res) => {
      if (!sheets) throw new AppError('NOT_FOUND', 'Imports are not available');
      const sheet = await sheets(req, body.fileId);
      res.json(
        AttendanceImportPreviewResponseSchema.parse({
          fileName: sheet.name,
          headers: sheet.headers,
          sample: sheet.rows.slice(0, 5),
          rowCount: sheet.rows.length,
          suggested: suggestAttendanceMapping(sheet.headers),
        }),
      );
    }),
  );

  r.post(
    '/hr/attendance/import',
    kit.requirePermission('hr.attendance.import'),
    kit.validated({ body: AttendanceImportRequestSchema }, async ({ body }, req, res) => {
      if (!sheets) throw new AppError('NOT_FOUND', 'Imports are not available');
      const sheet = await sheets(req, body.fileId);
      const out = await kit.transaction(req, 'hr.attendance.import', async (repo) => {
        const result = await attendance.import(repo, {
          fileId: body.fileId,
          fileName: sheet.name,
          sheet,
          mapping: body.mapping,
          from: body.from,
          to: body.to,
          markAbsent: body.markAbsent,
        });
        await payroll?.markStale(repo);
        return result;
      });
      res.json(AttendanceImportResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/attendance/imports',
    kit.requirePermission('hr.attendance.import'),
    handle(async (req, res) => {
      const out = await kit.transaction(req, 'hr.attendance.import', (repo) =>
        attendance.imports(repo),
      );
      res.json(AttendanceImportsResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/attendance/employees/:id/month',
    kit.requirePermission('hr.attendance.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const q = MonthSchema.safeParse(req.query['month']);
      const month = q.success ? q.data : todayIn().slice(0, 7);
      const out = await kit.transaction(req, 'hr.attendance.read', (repo) =>
        attendance.month(repo, params.id, month),
      );
      res.json(AttendanceMonthResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/attendance/summary',
    kit.requirePermission('hr.attendance.read'),
    handle(async (req, res) => {
      const q = AttendanceSummaryQuerySchema.safeParse(req.query);
      if (!q.success) throw invalid('from', 'Give the employee and the period');
      const { employeeId, from, to } = q.data;
      if (to < from) throw invalid('to', 'The period ends on or after it starts');
      if (Date.parse(to) - Date.parse(from) > (MAX_IMPORT_DAYS - 1) * 86_400_000)
        throw invalid('to', `At most ${MAX_IMPORT_DAYS} days`);
      const out = await kit.transaction(req, 'hr.attendance.read', (repo) =>
        attendance.summary(repo, employeeId, from, to),
      );
      res.json(AttendanceSummarySchema.parse(out));
    }),
  );

  // ---------------------------------------------------------------- salary (P7-04)

  r.post(
    '/hr/payroll/salary/standard',
    kit.requirePermission('hr.salary_structure.create'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'hr.salary_structure.create', (repo) =>
        salaries.loadStandard(repo),
      );
      res.json(LoadSalaryStandardResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/payroll/salary/preview',
    kit.requirePermission('hr.salary_structure.read'),
    kit.validated({ body: SalaryPreviewRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.salary_structure.read', (repo) =>
        salaries.preview(repo, body),
      );
      res.json(SalaryPreviewResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/payroll/employees/:id/salary',
    kit.requirePermission('hr.salary.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'hr.salary.read', (repo) =>
        salaries.employeeSalaries(repo, params.id),
      );
      res.json(EmployeeSalaryResponseSchema.parse(out));
    }),
  );

  // ---------------------------------------------------------------- payroll runs (P7-05)

  if (payroll) payrollRoutes(r, payroll, kit);
  return r;
}

const RunId = z.object({ id: z.uuid() });

function payrollRoutes(r: Router, payroll: PayrollService, kit: RouteKit) {
  const READ = 'hr.payroll_run.read';
  const CREATE = 'hr.payroll_run.create';
  const UPDATE = 'hr.payroll_run.update';
  const PAY = 'wf.hr_payroll_run.pay';

  r.get(
    '/hr/payroll/runs',
    kit.requirePermission(READ),
    handle(async (req, res) => {
      const out = await kit.transaction(req, READ, (repo) => payroll.runs(repo));
      res.json(PayrollRunsResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/payroll/prepare',
    kit.requirePermission(CREATE),
    handle(async (req, res) => {
      const q = PayrollPrepareQuerySchema.safeParse(req.query);
      if (!q.success) throw invalid('period', 'Choose the month');
      const out = await kit.transaction(req, CREATE, (repo) =>
        payroll.prepare(repo, q.data.period, q.data.runType),
      );
      res.json(PayrollPrepareResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/payroll/runs',
    kit.requirePermission(CREATE),
    kit.validated({ body: CreatePayrollRunRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, CREATE, (repo) => payroll.create(repo, body));
      res.status(201).json(out);
    }),
  );

  r.get(
    '/hr/payroll/runs/:id',
    kit.requirePermission(READ),
    kit.validated({ params: RunId }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, READ, (repo) => payroll.detail(repo, params.id));
      res.json(PayrollRunResponseSchema.parse(out));
    }),
  );

  r.post(
    '/hr/payroll/runs/:id/compute',
    kit.requirePermission(CREATE),
    kit.validated({ params: RunId }, async ({ params }, req, res) => {
      await kit.transaction(req, CREATE, (repo) => payroll.requestCompute(repo, params.id));
      res.status(202).json({ queued: true });
    }),
  );

  r.get(
    '/hr/payroll/runs/:id/payslips/:employeeId',
    kit.requirePermission(READ),
    kit.validated(
      { params: z.object({ id: z.uuid(), employeeId: z.uuid() }) },
      async ({ params }, req, res) => {
        const out = await kit.transaction(req, READ, (repo) =>
          payroll.payslip(repo, params.id, params.employeeId),
        );
        res.json(PayslipDetailResponseSchema.parse(out));
      },
    ),
  );

  r.post(
    '/hr/payroll/runs/:id/adjustments',
    kit.requirePermission(UPDATE),
    kit.validated(
      { params: RunId, body: PayAdjustmentRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, UPDATE, (repo) =>
          payroll.addAdjustment(repo, params.id, body),
        );
        res.status(201).json(out);
      },
    ),
  );

  r.delete(
    '/hr/payroll/runs/:id/adjustments/:adjustmentId',
    kit.requirePermission(UPDATE),
    kit.validated(
      { params: z.object({ id: z.uuid(), adjustmentId: z.uuid() }) },
      async ({ params }, req, res) => {
        const out = await kit.transaction(req, UPDATE, (repo) =>
          payroll.removeAdjustment(repo, params.id, params.adjustmentId),
        );
        res.json(out);
      },
    ),
  );

  r.post(
    '/hr/payroll/runs/:id/exclude',
    kit.requirePermission(UPDATE),
    kit.validated(
      { params: RunId, body: PayrollExcludeRequestSchema },
      async ({ params, body }, req, res) => {
        await kit.transaction(req, UPDATE, (repo) =>
          payroll.exclude(repo, params.id, body.employeeId, body.excluded),
        );
        res.json({ ok: true });
      },
    ),
  );

  r.get(
    '/hr/payroll/runs/:id/posting-preview',
    kit.requirePermission(READ),
    kit.validated({ params: RunId }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, READ, (repo) =>
        payroll.postingPreview(repo, params.id),
      );
      res.json(PayrollPostingPreviewResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/payroll/runs/:id/bank-advice',
    kit.requirePermission(READ),
    kit.validated({ params: RunId }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, READ, (repo) => payroll.bankAdvice(repo, params.id));
      res.json(PayrollBankAdviceResponseSchema.parse(out));
    }),
  );

  r.get(
    '/hr/payroll/pay-accounts',
    kit.requirePermission(PAY),
    handle(async (req, res) => {
      const out = await kit.transaction(req, PAY, (repo) => payroll.payAccounts(repo));
      res.json(PayrollPayAccountsResponseSchema.parse(out));
    }),
  );

  r.put(
    '/hr/payroll/runs/:id/payment',
    kit.requirePermission(PAY),
    kit.validated(
      { params: RunId, body: PayrollPaymentRequestSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, PAY, (repo) =>
          payroll.setPayment(repo, params.id, body),
        );
        res.json(out);
      },
    ),
  );

  r.post(
    '/hr/payroll/tax-slabs/standard',
    kit.requirePermission('hr.tax_slab.create'),
    kit.validated({ body: LoadTaxSlabsRequestSchema }, async ({ body }, req, res) => {
      const out = await kit.transaction(req, 'hr.tax_slab.create', (repo) =>
        payroll.loadTaxSlabs(repo, body.incomeYear),
      );
      res.json(LoadTaxSlabsResponseSchema.parse(out));
    }),
  );
}
