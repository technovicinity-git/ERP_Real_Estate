// Payroll runs (P7-05, feature hr_payroll.payroll; 08-MODULES/hr-payroll.md "Payroll",
// docs/wireframes/hr-payroll-run.md):
//   - a run per company, month and type (salary or festival bonus); creating one copies the
//     recurring adjustments of the last run and asks the worker to compute it;
//   - computing (`hr_payroll.payroll.compute_requested`, the worker): every employee on the
//     payroll that month gets a payslip in their own transaction — the approved salary on the
//     month's last day (or their last day), the month's attendance and unpaid leave, adjustments,
//     loan and advance installments, income tax from the year's projection, PF; an employee who
//     can't be computed gets an error payslip and the others go on. Progress is kept on the run.
//     Recompute is idempotent (payslips are rewritten; adjustments stay). Anything that changes
//     a computed draft's inputs (salaries, attendance, leave, loans, the employee, an adjustment)
//     marks it "recompute needed", which blocks submitting;
//   - workflow `hr_payroll_run`: submit (approval `hr.payroll_run.approve`, a second step
//     `hr.payroll_run.approve_high` above the setting's amount) → approved (locked; reopen to
//     draft before posting) → post (the payroll journal through accounting; loans' recovered
//     amounts go up) → pay (payment voucher from the bank and cash accounts set on the run;
//     payslips e-mailed unless switched off) → paid. A draft is cancelled with a reason;
//   - staff loans and salary advances (series `LN`, workflow `hr_loan`): approval pays them out
//     (Dr staff advances for the employee / Cr the cash or bank account); runs recover the
//     installment from the start month until repaid;
//   - income tax slabs per income year and category ("load standard" adds the Finance Act
//     2025 bands) and employees' investment declarations.
import { Decimal, todayIn } from '@nexus/contracts';
import { defineEvent, publish } from '@nexus/core-events';
import { type Database, newId, type RepoContext, withTenant } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { AttendanceService } from './attendance-service.js';
import type { NumberIssuer, PartyPort } from './employee-service.js';
import {
  type AttentionCode,
  bankAdvice,
  bdStandardSlabs,
  BLOCKING_ATTENTION,
  bonusAmount,
  bonusTax,
  computePayslip,
  daysInMonthOf,
  employedSpan,
  hasBank,
  incomeYearOf,
  incomeYearSpan,
  journalTotals,
  monthEndOf,
  monthlyTax,
  monthStart,
  type PayrollAccounts,
  payrollJournal,
  type PayslipLine,
  type PayslipTerms,
  previousPeriod,
  serviceMonths,
  TAX_CATEGORIES,
  type TaxCategory,
  type TaxRules,
  type TaxSlab,
} from './payroll-rules.js';
import type { DecValue } from './rules.js';
import { computeSalary, SalaryError } from './salary-rules.js';
import type { SalaryService } from './salary-service.js';
import {
  hrAttendance,
  hrDepartments,
  hrDesignations,
  hrEmployees,
  hrLeaves,
  hrLeaveTypes,
  hrLoans,
  hrPayAdjustments,
  hrPayrollRuns,
  hrPayslipLines,
  hrPayslips,
  hrTaxDeclarations,
  hrTaxSlabs,
} from './schema.js';
import {
  audit,
  companyOf,
  type EntityHookContext,
  fieldError,
  notFound,
  rule,
  str,
  type TransitionHookContext,
  valueOf,
} from './shared.js';

export const PAYROLL_ENTITIES = {
  run: 'hr_payroll.payroll_run',
  payslip: 'hr_payroll.payslip',
  loan: 'hr_payroll.loan',
  taxSlab: 'hr_payroll.tax_slab',
  taxDeclaration: 'hr_payroll.tax_declaration',
} as const;

export const PAYROLL_SETTINGS = {
  pfEmployerPercent: 'hr_payroll.payroll.pf_employer_percent',
  pfInvestment: 'hr_payroll.payroll.pf_counts_as_investment',
  minimumTax: 'hr_payroll.payroll.minimum_tax',
  exemptCap: 'hr_payroll.payroll.tax_exempt_cap',
  rebateCap: 'hr_payroll.payroll.rebate_cap',
  bonusPercent: 'hr_payroll.payroll.bonus_percent',
  bonusMinMonths: 'hr_payroll.payroll.bonus_min_service_months',
  approvalLimit: 'hr_payroll.payroll.approval_limit',
} as const;

/** Posting accounts the client maps per company (P4-06). */
export const PAYROLL_MAPPINGS = {
  salaryExpense: 'hr.salary_expense',
  salaryPayable: 'hr.salary_payable',
  taxPayable: 'hr.tax_payable',
  pfExpense: 'hr.pf_expense',
  pfPayable: 'hr.pf_payable',
  staffAdvances: 'hr.staff_advances',
} as const;

export const PAYSLIP_EMAIL_TEMPLATE = 'hr.payslip_ready';

/** The worker computes a run (payload: the run). */
export const payrollComputeRequested = defineEvent(
  'hr_payroll.payroll.compute_requested',
  z.object({ runId: z.uuid(), companyId: z.uuid() }),
);

/** Fields the service keeps on a run (not written through the generic API). */
export const RUN_SYSTEM_FIELDS = [
  'status',
  'compute_status',
  'compute_progress',
  'compute_requested_at',
  'computed_at',
  'compute_error',
  'needs_recompute',
  'employee_count',
  'error_count',
  'blocked_count',
  'attention_count',
  'cash_count',
  'total_gross',
  'total_earnings',
  'total_deductions',
  'total_net',
  'total_tax',
  'total_pf_employee',
  'total_pf_employer',
  'total_employer_cost',
  'total_cash',
  'approved_on',
  'voucher_id',
  'voucher_no',
  'posted_on',
  'pay_date',
  'pay_bank_account_id',
  'pay_cash_account_id',
  'email_payslips',
  'payment_voucher_id',
  'payment_voucher_no',
  'paid_on',
  'cancelled_on',
  'cancel_reason',
  'excluded_employee_ids',
  'employee_ids',
  'period',
  'run_type',
];

export const LOAN_SYSTEM_FIELDS = [
  'status',
  'recovered',
  'voucher_id',
  'voucher_no',
  'approved_on',
  'closed_on',
  'cancelled_on',
  'cancel_reason',
];

/** accounting's public service (structural). */
export interface PayrollAccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal';
      postingDate: string;
      narration?: string | null;
      partyId?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: {
        accountId: string;
        partyId?: string | null;
        costCenterId?: string | null;
        debit?: string | null;
        credit?: string | null;
        narration?: string | null;
      }[];
    },
  ): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
  accountNames(
    repo: RepoContext,
    ids: readonly string[],
  ): Promise<Map<string, { code: string; name: string; nameBn: string | null }>>;
  cashBankAccounts(
    repo: RepoContext,
  ): Promise<
    { id: string; code: string; name: string; nameBn: string | null; kind: 'cash' | 'bank' }[]
  >;
}

/** Queues an e-mail through the client's providers (engine MessagePort, structural). */
export interface PayslipMessagePort {
  queue(
    repo: RepoContext,
    input: {
      channel: 'email';
      to: string;
      template: string;
      vars: Record<string, string>;
      locale: 'en' | 'bn';
      entity: string;
      recordId: string;
    },
  ): Promise<string>;
}

export interface PayrollDeps {
  attendance: AttendanceService;
  salaries: SalaryService;
  accounting?: PayrollAccountingPort | undefined;
  costCenters?: Pick<PartyPort, 'costCenter'> | undefined;
  numbering?: NumberIssuer | undefined;
  settings?: ((tenantId: string) => Promise<Record<string, unknown>>) | undefined;
  messages?: PayslipMessagePort | undefined;
  /** Whether a feature is on (attendance). */
  hasFeature?: ((key: string) => boolean) | undefined;
}

type Run = typeof hrPayrollRuns.$inferSelect;
type Employee = typeof hrEmployees.$inferSelect;
type Payslip = typeof hrPayslips.$inferSelect;
type Loan = typeof hrLoans.$inferSelect;

const toMoney = (d: DecValue) =>
  new Decimal(d).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const sumOf = <T>(rows: readonly T[], f: (r: T) => DecValue) =>
  rows.reduce((s, r) => s.plus(f(r)), new Decimal(0));
const isoOf = (d: Date | null) => d?.toISOString() ?? null;
/** A form may send read-only money as 0 / "0.00" on create. */
const isZero = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && new Decimal(v || 0).isZero();
/** A run whose compute was asked for this long ago without finishing may be asked again. */
const STUCK_MS = 15 * 60_000;

export class PayrollService {
  constructor(private readonly deps: PayrollDeps) {}

  // ------------------------------------------------------------------ settings

  private async settings(repo: RepoContext) {
    const all = (await this.deps.settings?.(repo.tenantId)) ?? {};
    const num = (key: string, d: number) => {
      const v = all[key];
      const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
      return Number.isFinite(n) && n >= 0 ? n : d;
    };
    const rules: TaxRules = {
      minimumTax: num(PAYROLL_SETTINGS.minimumTax, 5000),
      exemptCap: num(PAYROLL_SETTINGS.exemptCap, 450_000),
      rebateCap: num(PAYROLL_SETTINGS.rebateCap, 1_000_000),
    };
    return {
      rules,
      pfEmployerPercent: num(PAYROLL_SETTINGS.pfEmployerPercent, 100),
      pfInvestment: all[PAYROLL_SETTINGS.pfInvestment] !== false,
      bonusPercent: num(PAYROLL_SETTINGS.bonusPercent, 100),
      bonusMinMonths: num(PAYROLL_SETTINGS.bonusMinMonths, 12),
    };
  }

  // ------------------------------------------------------------------ runs

  private async run(repo: RepoContext, id: string, lock = false): Promise<Run> {
    const q = repo.tx
      .select()
      .from(hrPayrollRuns)
      .where(
        and(
          eq(hrPayrollRuns.id, id),
          eq(hrPayrollRuns.companyId, companyOf(repo)),
          isNull(hrPayrollRuns.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound('Payroll run');
    return r;
  }

  /** Employees on the payroll in a month (joined by its end, not gone before it starts). */
  private async payrollEmployees(repo: RepoContext, period: string, runType: string) {
    const first = monthStart(period);
    const last = monthEndOf(period);
    return repo.tx
      .select()
      .from(hrEmployees)
      .where(
        and(
          eq(hrEmployees.companyId, companyOf(repo)),
          isNull(hrEmployees.deletedAt),
          lte(hrEmployees.joiningDate, last),
          runType === 'bonus'
            ? eq(hrEmployees.status, 'active')
            : or(eq(hrEmployees.status, 'active'), gte(hrEmployees.lastWorkingDay, first)),
        ),
      )
      .orderBy(asc(hrEmployees.code));
  }

  private async liveRun(repo: RepoContext, period: string, runType: string) {
    const [r] = await repo.tx
      .select({ id: hrPayrollRuns.id })
      .from(hrPayrollRuns)
      .where(
        and(
          eq(hrPayrollRuns.companyId, companyOf(repo)),
          eq(hrPayrollRuns.period, period),
          eq(hrPayrollRuns.runType, runType),
          ne(hrPayrollRuns.status, 'cancelled'),
          isNull(hrPayrollRuns.deletedAt),
        ),
      );
    return r?.id ?? null;
  }

  /** The run before this one of the same type (not cancelled). */
  private async previousRun(repo: RepoContext, period: string, runType: string) {
    const [r] = await repo.tx
      .select()
      .from(hrPayrollRuns)
      .where(
        and(
          eq(hrPayrollRuns.companyId, companyOf(repo)),
          eq(hrPayrollRuns.runType, runType),
          lt(hrPayrollRuns.period, period),
          ne(hrPayrollRuns.status, 'cancelled'),
          isNull(hrPayrollRuns.deletedAt),
        ),
      )
      .orderBy(desc(hrPayrollRuns.period))
      .limit(1);
    return r ?? null;
  }

  /** What the new run dialog checks before a run is created. */
  async prepare(repo: RepoContext, period: string, runType: 'salary' | 'bonus') {
    const emps = await this.payrollEmployees(repo, period, runType);
    const last = monthEndOf(period);
    const withoutSalary: { id: string; code: string; name: string }[] = [];
    for (const e of emps)
      if (!(await this.deps.salaries.current(repo, e.id, last)))
        withoutSalary.push({ id: e.id, code: e.code, name: e.fullName });
    const [att] = await repo.tx
      .select({ n: sql<number>`count(distinct ${hrAttendance.employeeId})::int` })
      .from(hrAttendance)
      .where(
        and(
          eq(hrAttendance.companyId, companyOf(repo)),
          isNull(hrAttendance.deletedAt),
          gte(hrAttendance.workDate, monthStart(period)),
          lte(hrAttendance.workDate, last),
        ),
      );
    const prev = await this.previousRun(repo, period, runType);
    const recurring = prev
      ? (
          await repo.tx
            .select({ id: hrPayAdjustments.id })
            .from(hrPayAdjustments)
            .where(
              and(
                eq(hrPayAdjustments.runId, prev.id),
                eq(hrPayAdjustments.recurring, true),
                isNull(hrPayAdjustments.deletedAt),
              ),
            )
        ).length
      : 0;
    return {
      period,
      runType,
      activeEmployees: emps.length,
      withoutSalary,
      attendanceEmployees: att?.n ?? 0,
      attendanceFeature: this.deps.hasFeature?.('hr_payroll.attendance') ?? true,
      existingRunId: await this.liveRun(repo, period, runType),
      recurringAdjustments: recurring,
      postingDate: last,
      incomeYear: incomeYearOf(period),
      taxSlabsMissing: !(await this.hasSlabs(repo, incomeYearOf(period))),
    };
  }

  /** A new run (draft) with the last run's recurring adjustments; the worker computes it. */
  async create(
    repo: RepoContext,
    input: {
      period: string;
      runType: 'salary' | 'bonus';
      bonusName?: string | undefined;
      postingDate?: string | undefined;
      employeeIds?: string[] | null | undefined;
      note?: string | undefined;
    },
  ) {
    const companyId = companyOf(repo);
    const existing = await this.liveRun(repo, input.period, input.runType);
    if (existing)
      throw rule(
        'run_exists',
        `There is a ${input.runType} run for ${input.period} already: open it`,
        'period',
      );
    if (input.runType === 'bonus' && !input.bonusName)
      throw fieldError('bonusName', 'required', 'Name the bonus, e.g. Eid-ul-Fitr bonus');
    if (input.employeeIds?.length) {
      const found = await repo.tx
        .select({ id: hrEmployees.id })
        .from(hrEmployees)
        .where(
          and(
            eq(hrEmployees.companyId, companyId),
            inArray(hrEmployees.id, input.employeeIds),
            isNull(hrEmployees.deletedAt),
          ),
        );
      if (found.length !== new Set(input.employeeIds).size)
        throw fieldError('employeeIds', 'not_found', 'Some employees are not in this company');
    }
    const id = newId();
    await repo.tx.insert(hrPayrollRuns).values({
      id,
      tenantId: repo.tenantId,
      companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      period: input.period,
      runType: input.runType,
      bonusName: input.runType === 'bonus' ? (input.bonusName ?? null) : null,
      postingDate: input.postingDate ?? monthEndOf(input.period),
      employeeIds: input.employeeIds?.length ? [...new Set(input.employeeIds)] : null,
      note: input.note ?? null,
      status: 'draft',
    });
    // Recurring adjustments carry over from the last run of the same type.
    const prev = await this.previousRun(repo, input.period, input.runType);
    if (prev) {
      const rows = await repo.tx
        .select()
        .from(hrPayAdjustments)
        .where(
          and(
            eq(hrPayAdjustments.runId, prev.id),
            eq(hrPayAdjustments.recurring, true),
            isNull(hrPayAdjustments.deletedAt),
          ),
        );
      for (const a of rows)
        await repo.tx.insert(hrPayAdjustments).values({
          id: newId(),
          tenantId: repo.tenantId,
          companyId,
          createdBy: repo.userId,
          updatedBy: repo.userId,
          runId: id,
          employeeId: a.employeeId,
          kind: a.kind,
          name: a.name,
          amount: a.amount,
          reason: a.reason,
          taxable: a.taxable,
          recurring: true,
          copiedFrom: a.id,
        });
    }
    await audit(repo, 'create', PAYROLL_ENTITIES.run, id, {
      period: input.period,
      runType: input.runType,
      bonusName: input.bonusName ?? null,
    });
    await this.requestCompute(repo, id);
    return { id };
  }

  /** Asks the worker to (re)compute a draft run. */
  async requestCompute(repo: RepoContext, id: string) {
    const r = await this.run(repo, id, true);
    if (r.status !== 'draft')
      throw rule('run_locked', 'Only a draft run is computed: reopen it first');
    const busy =
      (r.computeStatus === 'queued' || r.computeStatus === 'running') &&
      r.computeRequestedAt &&
      Date.now() - r.computeRequestedAt.getTime() < STUCK_MS;
    if (busy) throw rule('compute_running', 'The run is being computed: wait for it to finish');
    await repo.tx
      .update(hrPayrollRuns)
      .set({
        computeStatus: 'queued',
        computeProgress: 0,
        computeRequestedAt: new Date(),
        computeError: null,
        updatedAt: new Date(),
        updatedBy: repo.userId,
        version: r.version + 1,
      })
      .where(eq(hrPayrollRuns.id, r.id));
    await audit(repo, 'update', PAYROLL_ENTITIES.run, r.id, { compute: 'queued' });
    await publish(
      repo,
      payrollComputeRequested,
      { runId: r.id, companyId: r.companyId },
      { aggregate: PAYROLL_ENTITIES.run, aggregateId: r.id },
    );
  }

  /** Marks computed draft runs "recompute needed" (their inputs changed). */
  async markStale(repo: RepoContext) {
    if (!repo.companyId) return;
    await repo.tx
      .update(hrPayrollRuns)
      .set({ needsRecompute: true })
      .where(
        and(
          eq(hrPayrollRuns.companyId, repo.companyId),
          eq(hrPayrollRuns.status, 'draft'),
          inArray(hrPayrollRuns.computeStatus, ['done', 'failed']),
          eq(hrPayrollRuns.needsRecompute, false),
          isNull(hrPayrollRuns.deletedAt),
        ),
      );
  }

  // ------------------------------------------------------------------ computing (the worker)

  /**
   * The worker's handler: computes the run, one transaction per employee. A newer request
   * during the computation leaves the run queued for the next event.
   */
  async compute(
    db: Database,
    tenantId: string,
    runId: string,
    companyId: string,
    actor: string | null,
  ) {
    const ctx = (tx: RepoContext['tx']): RepoContext => ({
      tx,
      tenantId,
      companyId,
      companyIds: [companyId],
      userId: actor,
    });
    const start = await withTenant({ db, tenantId }, async (tx) => {
      const repo = ctx(tx);
      const [r] = await tx
        .select()
        .from(hrPayrollRuns)
        .where(and(eq(hrPayrollRuns.id, runId), isNull(hrPayrollRuns.deletedAt)))
        .for('update');
      if (!r || r.status !== 'draft' || !['queued', 'running'].includes(r.computeStatus))
        return null;
      await tx
        .update(hrPayrollRuns)
        .set({ computeStatus: 'running', computeProgress: 0 })
        .where(eq(hrPayrollRuns.id, r.id));
      await tx.delete(hrPayslips).where(eq(hrPayslips.runId, r.id));
      const all = await this.payrollEmployees(repo, r.period, r.runType);
      const excluded = new Set(r.excludedEmployeeIds);
      const chosen = r.employeeIds ? new Set(r.employeeIds) : null;
      const ids = all
        .filter((e) => !excluded.has(e.id) && (!chosen || chosen.has(e.id)))
        .map((e) => e.id);
      return { run: r, ids, requestedAt: r.computeRequestedAt?.getTime() ?? 0 };
    });
    if (!start) return;
    try {
      const settings = await withTenant({ db, tenantId }, (tx) => this.settings(ctx(tx)));
      let done = 0;
      for (const employeeId of start.ids) {
        await withTenant({ db, tenantId }, async (tx) => {
          const repo = ctx(tx);
          await tx.execute(sql`savepoint payslip`);
          try {
            await this.computeEmployee(repo, start.run, employeeId, settings);
            await tx.execute(sql`release savepoint payslip`);
          } catch (e) {
            await tx.execute(sql`rollback to savepoint payslip`);
            await this.errorPayslip(repo, start.run, employeeId, e);
          }
          done += 1;
          await tx
            .update(hrPayrollRuns)
            .set({ computeProgress: Math.floor((done * 99) / Math.max(1, start.ids.length)) })
            .where(eq(hrPayrollRuns.id, runId));
        });
      }
      await withTenant({ db, tenantId }, async (tx) => {
        const [r] = await tx
          .select()
          .from(hrPayrollRuns)
          .where(eq(hrPayrollRuns.id, runId))
          .for('update');
        if (!r || (r.computeRequestedAt?.getTime() ?? 0) !== start.requestedAt) return;
        await this.finish(ctx(tx), r);
      });
    } catch (e) {
      await withTenant({ db, tenantId }, (tx) =>
        tx
          .update(hrPayrollRuns)
          .set({
            computeStatus: 'failed',
            computeError: e instanceof Error ? e.message.slice(0, 500) : 'Compute failed',
          })
          .where(eq(hrPayrollRuns.id, runId)),
      );
      throw e;
    }
  }

  private async errorPayslip(repo: RepoContext, run: Run, employeeId: string, e: unknown) {
    const message =
      e instanceof SalaryError
        ? e.problem.message
        : e instanceof Error
          ? e.message.slice(0, 500)
          : 'Could not be computed';
    await repo.tx.insert(hrPayslips).values({
      id: newId(),
      tenantId: repo.tenantId,
      companyId: run.companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      runId: run.id,
      employeeId,
      period: run.period,
      runType: run.runType,
      status: 'error',
      error: message,
    });
  }

  /** The run's totals from its payslips; the computation is done. */
  private async finish(repo: RepoContext, r: Run) {
    const slips = await repo.tx
      .select()
      .from(hrPayslips)
      .where(and(eq(hrPayslips.runId, r.id), isNull(hrPayslips.deletedAt)));
    const ok = slips.filter((s) => s.status === 'ok');
    const cash = ok.filter((s) => s.payMethod === 'cash' && new Decimal(s.net).gt(0));
    const t = this.totalsOf(ok);
    await repo.tx
      .update(hrPayrollRuns)
      .set({
        computeStatus: 'done',
        computeProgress: 100,
        computedAt: new Date(),
        computeError: null,
        needsRecompute: false,
        employeeCount: ok.length,
        errorCount: slips.length - ok.length,
        blockedCount: ok.filter((s) =>
          s.attention.some((a) => BLOCKING_ATTENTION.includes(a as AttentionCode)),
        ).length,
        attentionCount: ok.filter((s) => s.attention.length > 0).length,
        cashCount: cash.length,
        totalGross: t.gross,
        totalEarnings: t.earnings,
        totalDeductions: t.deductions,
        totalNet: t.net,
        totalTax: t.tax,
        totalPfEmployee: t.pfEmployee,
        totalPfEmployer: t.pfEmployer,
        totalEmployerCost: t.employerCost,
        totalCash: t.cash,
        version: r.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(hrPayrollRuns.id, r.id));
    await audit(repo, 'update', PAYROLL_ENTITIES.run, r.id, {
      compute: 'done',
      employees: ok.length,
      errors: slips.length - ok.length,
      net: t.net,
    });
  }

  private totalsOf(ok: Payslip[]) {
    const s = (f: (p: Payslip) => DecValue) => toMoney(sumOf(ok, f));
    const cash = ok.filter((p) => p.payMethod === 'cash' && new Decimal(p.net).gt(0));
    return {
      employees: ok.length,
      gross: s((p) => p.gross),
      earnings: s((p) => p.earnings),
      deductions: s((p) => p.deductions),
      tax: s((p) => p.tax),
      pfEmployee: s((p) => p.pfEmployee),
      pfEmployer: s((p) => p.pfEmployer),
      net: s((p) => p.net),
      employerCost: s((p) => new Decimal(p.earnings).minus(p.costDeductions).plus(p.pfEmployer)),
      cash: toMoney(sumOf(cash, (p) => p.net)),
      cashCount: cash.length,
    };
  }

  private taxCategory(e: Employee, incomeYearStart: string): TaxCategory {
    if (e.taxCategory && (TAX_CATEGORIES as readonly string[]).includes(e.taxCategory))
      return e.taxCategory as TaxCategory;
    if (e.gender === 'female') return 'female_senior';
    if (e.dob && serviceMonths(e.dob, incomeYearStart) >= 65 * 12) return 'female_senior';
    return 'general';
  }

  private async slabs(repo: RepoContext, incomeYear: string, category: TaxCategory) {
    const rows = await repo.tx
      .select()
      .from(hrTaxSlabs)
      .where(
        and(
          eq(hrTaxSlabs.companyId, companyOf(repo)),
          eq(hrTaxSlabs.incomeYear, incomeYear),
          isNull(hrTaxSlabs.deletedAt),
        ),
      )
      .orderBy(asc(hrTaxSlabs.sortOrder));
    const of = (c: string): TaxSlab[] =>
      rows.filter((r) => r.category === c).map((r) => ({ limit: r.bandLimit, rate: r.rate }));
    const slabs = of(category).length ? of(category) : of('general');
    if (!slabs.length)
      throw rule(
        'no_tax_slabs',
        `No income tax slabs for ${incomeYear}: load the standard slabs under Tax slabs`,
      );
    return slabs;
  }

  private async hasSlabs(repo: RepoContext, incomeYear: string) {
    const [row] = await repo.tx
      .select({ id: hrTaxSlabs.id })
      .from(hrTaxSlabs)
      .where(
        and(
          eq(hrTaxSlabs.companyId, companyOf(repo)),
          eq(hrTaxSlabs.incomeYear, incomeYear),
          isNull(hrTaxSlabs.deletedAt),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Taxable pay, tax and PF posted earlier this income year (other runs). */
  private async yearToDate(repo: RepoContext, employeeId: string, period: string, runId: string) {
    const span = incomeYearSpan(period);
    const [row] = await repo.tx
      .select({
        taxable: sql<string>`coalesce(sum(${hrPayslips.taxable}), 0)::text`,
        tax: sql<string>`coalesce(sum(${hrPayslips.tax}), 0)::text`,
        pf: sql<string>`coalesce(sum(${hrPayslips.pfEmployee}), 0)::text`,
      })
      .from(hrPayslips)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayslips.runId))
      .where(
        and(
          eq(hrPayslips.employeeId, employeeId),
          eq(hrPayslips.status, 'ok'),
          isNull(hrPayslips.deletedAt),
          isNull(hrPayrollRuns.deletedAt),
          inArray(hrPayrollRuns.status, ['posted', 'paid']),
          gte(hrPayrollRuns.period, span.firstPeriod),
          lte(hrPayrollRuns.period, span.lastPeriod),
          ne(hrPayrollRuns.id, runId),
        ),
      );
    return { taxable: row?.taxable ?? '0', tax: row?.tax ?? '0', pf: row?.pf ?? '0' };
  }

  private async salaryPostedFor(repo: RepoContext, employeeId: string, period: string) {
    const [row] = await repo.tx
      .select({ id: hrPayslips.id })
      .from(hrPayslips)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayslips.runId))
      .where(
        and(
          eq(hrPayslips.employeeId, employeeId),
          eq(hrPayslips.status, 'ok'),
          eq(hrPayrollRuns.period, period),
          eq(hrPayrollRuns.runType, 'salary'),
          inArray(hrPayrollRuns.status, ['posted', 'paid']),
          isNull(hrPayrollRuns.deletedAt),
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  /** Unpaid leave days in a span (attendance days on leave of an unpaid type). */
  private async unpaidLeaveDays(repo: RepoContext, employeeId: string, from: string, to: string) {
    const [row] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(hrAttendance)
      .innerJoin(hrLeaves, eq(hrLeaves.id, hrAttendance.leaveId))
      .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaves.leaveTypeId))
      .where(
        and(
          eq(hrAttendance.employeeId, employeeId),
          eq(hrAttendance.status, 'leave'),
          isNull(hrAttendance.deletedAt),
          gte(hrAttendance.workDate, from),
          lte(hrAttendance.workDate, to),
          eq(hrLeaveTypes.paid, false),
        ),
      );
    return row?.n ?? 0;
  }

  /** Approved loans and advances being recovered in a month, with this month's installment. */
  private async installments(repo: RepoContext, employeeId: string, period: string) {
    const loans = await repo.tx
      .select()
      .from(hrLoans)
      .where(
        and(
          eq(hrLoans.employeeId, employeeId),
          eq(hrLoans.status, 'approved'),
          lte(hrLoans.startPeriod, period),
          isNull(hrLoans.deletedAt),
        ),
      )
      .orderBy(asc(hrLoans.startPeriod), asc(hrLoans.createdAt));
    return loans
      .map((l) => {
        const left = new Decimal(l.amount).minus(l.recovered);
        return {
          loanId: l.id,
          kind: l.kind as 'loan' | 'advance',
          docNo: l.docNo,
          amount: toMoney(Decimal.min(left, l.installment)),
        };
      })
      .filter((i) => new Decimal(i.amount).gt(0));
  }

  private async computeEmployee(
    repo: RepoContext,
    run: Run,
    employeeId: string,
    s: Awaited<ReturnType<PayrollService['settings']>>,
  ) {
    const [emp] = await repo.tx.select().from(hrEmployees).where(eq(hrEmployees.id, employeeId));
    if (!emp) throw notFound('Employee');
    const span = employedSpan(run.period, emp.joiningDate, emp.lastWorkingDay);
    if (!span) return;
    const salary = await this.deps.salaries.current(repo, emp.id, span.to);
    if (!salary) throw rule('no_salary', `No approved salary on ${span.to}`);
    const terms: PayslipTerms[] = (
      await this.deps.salaries.structureTerms(repo, salary.structureId)
    ).map((t) => ({ ...t, taxable: t.taxable ?? t.kind === 'earning' }));
    const isBonus = run.runType === 'bonus';
    const summary = isBonus
      ? null
      : await this.deps.attendance.summary(repo, emp.id, span.from, span.to);
    const unpaid = isBonus ? 0 : await this.unpaidLeaveDays(repo, emp.id, span.from, span.to);
    const absent = new Decimal(summary?.absentDays ?? 0).plus(unpaid);
    const adjustments = await repo.tx
      .select()
      .from(hrPayAdjustments)
      .where(
        and(
          eq(hrPayAdjustments.runId, run.id),
          eq(hrPayAdjustments.employeeId, emp.id),
          isNull(hrPayAdjustments.deletedAt),
        ),
      )
      .orderBy(asc(hrPayAdjustments.createdAt));
    const installments = isBonus ? [] : await this.installments(repo, emp.id, run.period);
    const ySpan = incomeYearSpan(run.period);
    const hasTax = terms.some((t) => t.role === 'tax' && t.calc === 'payroll');
    const slabs = hasTax
      ? await this.slabs(repo, ySpan.year, this.taxCategory(emp, ySpan.firstDay))
      : [];
    const ytd = hasTax ? await this.yearToDate(repo, emp.id, run.period, run.id) : null;
    const [decl] = hasTax
      ? await repo.tx
          .select({ investment: hrTaxDeclarations.investment })
          .from(hrTaxDeclarations)
          .where(
            and(
              eq(hrTaxDeclarations.employeeId, emp.id),
              eq(hrTaxDeclarations.incomeYear, ySpan.year),
              isNull(hrTaxDeclarations.deletedAt),
            ),
          )
      : [];
    let bonus: string | undefined;
    let bonusMonthsLeft = ySpan.monthsLeft;
    if (isBonus) {
      const full = computeSalary(salary.gross, terms, { pfMember: emp.pfMember });
      const basic = full.lines.find((l) => l.role === 'basic')?.amount ?? '0';
      bonus = bonusAmount(basic, serviceMonths(emp.joiningDate, run.postingDate ?? span.to), {
        percent: s.bonusPercent,
        minServiceMonths: s.bonusMinMonths,
      });
      if (await this.salaryPostedFor(repo, emp.id, run.period)) bonusMonthsLeft -= 1;
    }
    const result = computePayslip({
      runType: isBonus ? 'bonus' : 'salary',
      gross: salary.gross,
      terms,
      pfMember: emp.pfMember,
      days: {
        inMonth: span.inMonth,
        employed: span.days,
        absent: absent.toFixed(1),
        lateAbsent: summary?.lateAbsentDays ?? 0,
        otHours: summary?.overtimeHours ?? '0',
      },
      adjustments: adjustments.map((a) => ({
        id: a.id,
        kind: a.kind as 'earning' | 'deduction',
        name: a.name,
        amount: a.amount,
        taxable: a.taxable,
      })),
      installments,
      pfEmployerPercent: s.pfEmployerPercent,
      ...(bonus !== undefined ? { bonus } : {}),
      tax: (p) => {
        if (!ytd) return null;
        const common = {
          ytdTaxable: ytd.taxable,
          ytdTax: ytd.tax,
          ytdPf: ytd.pf,
          monthTaxable: p.monthTaxable,
          monthPf: p.monthPf,
          declaredInvestment: decl?.investment ?? 0,
          pfCountsAsInvestment: s.pfInvestment,
          slabs,
          rules: s.rules,
        };
        const t = isBonus
          ? bonusTax({ ...common, monthsLeft: bonusMonthsLeft, bonus: p.bonus })
          : monthlyTax({ ...common, monthsLeft: ySpan.monthsLeft, thisTaxable: p.thisTaxable });
        return { ...t, incomeYear: ySpan.year };
      },
    });
    const bank = hasBank({ bankName: emp.bankName, bankAccountNo: emp.bankAccountNo });
    const attention = [...result.attention];
    if (!bank && new Decimal(result.net).gt(0)) attention.push('no_bank');
    const [prev] = await repo.tx
      .select({ net: hrPayslips.net })
      .from(hrPayslips)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayslips.runId))
      .where(
        and(
          eq(hrPayslips.employeeId, emp.id),
          eq(hrPayslips.status, 'ok'),
          eq(hrPayrollRuns.companyId, run.companyId),
          eq(hrPayrollRuns.period, previousPeriod(run.period)),
          eq(hrPayrollRuns.runType, run.runType),
          ne(hrPayrollRuns.status, 'cancelled'),
          isNull(hrPayrollRuns.deletedAt),
          isNull(hrPayslips.deletedAt),
        ),
      )
      .limit(1);
    const id = newId();
    await repo.tx.insert(hrPayslips).values({
      id,
      tenantId: repo.tenantId,
      companyId: run.companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      runId: run.id,
      employeeId: emp.id,
      period: run.period,
      runType: run.runType,
      status: 'ok',
      salaryId: salary.id,
      departmentId: emp.departmentId,
      designationId: emp.designationId,
      costCenterId: emp.costCenterId,
      partyId: emp.partyId,
      payMethod: bank ? 'bank' : 'cash',
      bankName: bank ? emp.bankName : null,
      bankBranch: bank ? emp.bankBranch : null,
      bankAccountName: bank ? emp.bankAccountName : null,
      bankAccountNo: bank ? emp.bankAccountNo : null,
      bankRoutingNo: bank ? emp.bankRoutingNo : null,
      daysInMonth: span.inMonth,
      employedDays: span.days,
      absentDays: absent.toFixed(1),
      payableDays: result.payableDays,
      otHours: summary?.overtimeHours ?? '0',
      gross: salary.gross,
      basic: result.basic,
      earnings: result.earnings,
      deductions: result.deductions,
      net: result.net,
      taxable: result.taxable,
      tax: result.tax,
      pfEmployee: result.pfEmployee,
      pfEmployer: result.pfEmployer,
      loanRecovery: result.loanRecovery,
      costDeductions: result.costDeductions,
      previousNet: prev?.net ?? null,
      attention,
      taxProjection: result.projection,
    });
    for (const l of result.lines) await this.insertLine(repo, run.companyId, id, l);
    if (result.lines.some((l) => l.loanId) && !emp.partyId)
      throw rule('no_party', `${emp.code} has no party for the advance`);
  }

  private async insertLine(
    repo: RepoContext,
    companyId: string,
    payslipId: string,
    l: PayslipLine,
  ) {
    await repo.tx.insert(hrPayslipLines).values({
      id: newId(),
      tenantId: repo.tenantId,
      companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      payslipId,
      componentId: l.componentId,
      code: l.code,
      name: l.name,
      nameBn: l.nameBn,
      kind: l.kind,
      role: l.role,
      calc: l.calc,
      value: l.value,
      source: l.source,
      amount: l.amount,
      taxable: l.taxable,
      prorated: l.prorated,
      loanId: l.loanId,
      adjustmentId: l.adjustmentId,
      sortOrder: l.sortOrder,
    });
  }

  // ------------------------------------------------------------------ reading

  private summary(r: Run) {
    return {
      id: r.id,
      period: r.period,
      runType: r.runType as 'salary' | 'bonus',
      bonusName: r.bonusName,
      status: r.status as 'draft',
      computeStatus: r.computeStatus as 'done',
      needsRecompute: r.needsRecompute,
      employeeCount: r.employeeCount,
      totalNet: r.totalNet,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async runs(repo: RepoContext) {
    const rows = await repo.tx
      .select()
      .from(hrPayrollRuns)
      .where(and(eq(hrPayrollRuns.companyId, companyOf(repo)), isNull(hrPayrollRuns.deletedAt)))
      .orderBy(
        desc(hrPayrollRuns.period),
        asc(hrPayrollRuns.runType),
        desc(hrPayrollRuns.createdAt),
      )
      .limit(240);
    return { runs: rows.map((r) => this.summary(r)) };
  }

  private async okSlips(repo: RepoContext, runId: string) {
    return repo.tx
      .select()
      .from(hrPayslips)
      .where(
        and(eq(hrPayslips.runId, runId), eq(hrPayslips.status, 'ok'), isNull(hrPayslips.deletedAt)),
      );
  }

  async detail(repo: RepoContext, id: string) {
    const r = await this.run(repo, id);
    const rows = await repo.tx
      .select({
        s: hrPayslips,
        code: hrEmployees.code,
        name: hrEmployees.fullName,
        department: hrDepartments.name,
        designation: hrDesignations.name,
      })
      .from(hrPayslips)
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayslips.employeeId))
      .leftJoin(hrDepartments, eq(hrDepartments.id, hrPayslips.departmentId))
      .leftJoin(hrDesignations, eq(hrDesignations.id, hrPayslips.designationId))
      .where(and(eq(hrPayslips.runId, r.id), isNull(hrPayslips.deletedAt)))
      .orderBy(asc(hrEmployees.code));
    const adj = await repo.tx
      .select({ employeeId: hrPayAdjustments.employeeId, n: sql<number>`count(*)::int` })
      .from(hrPayAdjustments)
      .where(and(eq(hrPayAdjustments.runId, r.id), isNull(hrPayAdjustments.deletedAt)))
      .groupBy(hrPayAdjustments.employeeId);
    const adjCount = new Map(adj.map((a) => [a.employeeId, a.n]));
    const excludedIds = r.excludedEmployeeIds;
    const excluded = excludedIds.length
      ? await repo.tx
          .select({ id: hrEmployees.id, code: hrEmployees.code, name: hrEmployees.fullName })
          .from(hrEmployees)
          .where(inArray(hrEmployees.id, excludedIds))
          .orderBy(asc(hrEmployees.code))
      : [];
    const prev = await this.previousRun(repo, r.period, r.runType);
    const prevTotals = prev ? this.totalsOf(await this.okSlips(repo, prev.id)) : null;
    return {
      run: {
        ...this.summary(r),
        version: r.version,
        postingDate: r.postingDate,
        computeProgress: r.computeProgress,
        computedAt: isoOf(r.computedAt),
        computeError: r.computeError,
        errorCount: r.errorCount,
        blockedCount: r.blockedCount,
        attentionCount: r.attentionCount,
        approvedOn: r.approvedOn,
        postedOn: r.postedOn,
        voucher: r.voucherId ? { id: r.voucherId, docNo: r.voucherNo } : null,
        payDate: r.payDate,
        payBankAccountId: r.payBankAccountId,
        payCashAccountId: r.payCashAccountId,
        emailPayslips: r.emailPayslips,
        paymentVoucher: r.paymentVoucherId
          ? { id: r.paymentVoucherId, docNo: r.paymentVoucherNo }
          : null,
        paidOn: r.paidOn,
        excluded,
        note: r.note,
      },
      totals: this.totalsOf(rows.filter((x) => x.s.status === 'ok').map((x) => x.s)),
      previousTotals: prevTotals,
      payslips: rows.map(({ s, code, name, department, designation }) => ({
        employeeId: s.employeeId,
        code,
        name,
        department,
        designation,
        status: s.status as 'ok' | 'error',
        error: s.error,
        payMethod: s.payMethod as 'bank' | 'cash',
        gross: s.gross,
        earnings: s.earnings,
        deductions: s.deductions,
        tax: s.tax,
        net: s.net,
        previousNet: s.previousNet,
        attention: s.attention as AttentionCode[],
        adjustments: adjCount.get(s.employeeId) ?? 0,
      })),
    };
  }

  private async employee(repo: RepoContext, id: string): Promise<Employee> {
    const [e] = await repo.tx
      .select()
      .from(hrEmployees)
      .where(
        and(
          eq(hrEmployees.id, id),
          eq(hrEmployees.companyId, companyOf(repo)),
          isNull(hrEmployees.deletedAt),
        ),
      );
    if (!e) throw notFound('Employee');
    return e;
  }

  private async adjustments(repo: RepoContext, runId: string, employeeId: string) {
    const rows = await repo.tx
      .select()
      .from(hrPayAdjustments)
      .where(
        and(
          eq(hrPayAdjustments.runId, runId),
          eq(hrPayAdjustments.employeeId, employeeId),
          isNull(hrPayAdjustments.deletedAt),
        ),
      )
      .orderBy(asc(hrPayAdjustments.createdAt));
    return rows.map((a) => ({
      id: a.id,
      kind: a.kind as 'earning' | 'deduction',
      name: a.name,
      amount: a.amount,
      reason: a.reason,
      taxable: a.taxable,
      recurring: a.recurring,
      copied: a.copiedFrom !== null,
    }));
  }

  /** One employee's payslip in a run (the drawer): lines, adjustments, tax, last month. */
  async payslip(repo: RepoContext, runId: string, employeeId: string) {
    const r = await this.run(repo, runId);
    const emp = await this.employee(repo, employeeId);
    const [s] = await repo.tx
      .select()
      .from(hrPayslips)
      .where(
        and(
          eq(hrPayslips.runId, r.id),
          eq(hrPayslips.employeeId, emp.id),
          isNull(hrPayslips.deletedAt),
        ),
      );
    const lines = s
      ? await repo.tx
          .select()
          .from(hrPayslipLines)
          .where(eq(hrPayslipLines.payslipId, s.id))
          .orderBy(desc(hrPayslipLines.kind), asc(hrPayslipLines.sortOrder))
      : [];
    const [prevSlip] = await repo.tx
      .select({ id: hrPayslips.id })
      .from(hrPayslips)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayslips.runId))
      .where(
        and(
          eq(hrPayslips.employeeId, emp.id),
          eq(hrPayslips.status, 'ok'),
          eq(hrPayrollRuns.period, previousPeriod(r.period)),
          eq(hrPayrollRuns.runType, r.runType),
          ne(hrPayrollRuns.status, 'cancelled'),
          isNull(hrPayrollRuns.deletedAt),
          isNull(hrPayslips.deletedAt),
        ),
      )
      .limit(1);
    const previousLines = prevSlip
      ? await repo.tx
          .select({
            code: hrPayslipLines.code,
            name: hrPayslipLines.name,
            amount: hrPayslipLines.amount,
          })
          .from(hrPayslipLines)
          .where(eq(hrPayslipLines.payslipId, prevSlip.id))
          .orderBy(desc(hrPayslipLines.kind), asc(hrPayslipLines.sortOrder))
      : [];
    const projection = s?.taxProjection as
      (ReturnType<typeof monthlyTax> & { incomeYear?: string }) | null | undefined;
    return {
      payslip: s
        ? {
            id: s.id,
            status: s.status as 'ok' | 'error',
            error: s.error,
            payMethod: s.payMethod as 'bank' | 'cash',
            bankName: s.bankName,
            daysInMonth: s.daysInMonth,
            employedDays: s.employedDays,
            absentDays: s.absentDays,
            payableDays: s.payableDays,
            otHours: s.otHours,
            gross: s.gross,
            earnings: s.earnings,
            deductions: s.deductions,
            net: s.net,
            taxable: s.taxable,
            tax: s.tax,
            pfEmployee: s.pfEmployee,
            pfEmployer: s.pfEmployer,
            previousNet: s.previousNet,
            attention: s.attention as AttentionCode[],
            lines: lines.map((l) => ({
              code: l.code,
              name: l.name,
              nameBn: l.nameBn,
              kind: l.kind as 'earning' | 'deduction',
              role: l.role,
              calc: l.calc,
              value: l.value,
              source: l.source as PayslipLine['source'],
              amount: l.amount,
              prorated: l.prorated,
            })),
            projection: projection
              ? {
                  incomeYear: projection.incomeYear ?? incomeYearOf(r.period),
                  ytdTaxable: projection.ytdTaxable,
                  ytdTax: projection.ytdTax,
                  monthsLeft: projection.monthsLeft,
                  projectedIncome: projection.projectedIncome,
                  annual: projection.annual,
                  tax: projection.tax,
                }
              : null,
          }
        : null,
      employee: { id: emp.id, code: emp.code, name: emp.fullName },
      previousLines,
      adjustments: await this.adjustments(repo, r.id, emp.id),
      stale: r.needsRecompute,
    };
  }

  // ------------------------------------------------------------------ adjustments, exclusions

  private async editable(repo: RepoContext, runId: string) {
    const r = await this.run(repo, runId, true);
    if (r.status !== 'draft')
      throw rule('run_locked', 'The run is locked after it is submitted: reopen it to change it');
    return r;
  }

  private async touched(repo: RepoContext, r: Run) {
    await repo.tx
      .update(hrPayrollRuns)
      .set({
        needsRecompute: r.computeStatus === 'done' || r.computeStatus === 'failed',
        version: r.version + 1,
        updatedAt: new Date(),
        updatedBy: repo.userId,
      })
      .where(eq(hrPayrollRuns.id, r.id));
  }

  async addAdjustment(
    repo: RepoContext,
    runId: string,
    input: {
      employeeId: string;
      kind: 'earning' | 'deduction';
      name: string;
      amount: string;
      reason: string;
      taxable: boolean;
      recurring: boolean;
    },
  ) {
    const r = await this.editable(repo, runId);
    const emp = await this.employee(repo, input.employeeId);
    const id = newId();
    await repo.tx.insert(hrPayAdjustments).values({
      id,
      tenantId: repo.tenantId,
      companyId: r.companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      runId: r.id,
      employeeId: emp.id,
      kind: input.kind,
      name: input.name,
      amount: toMoney(input.amount),
      reason: input.reason,
      taxable: input.kind === 'earning' && input.taxable,
      recurring: input.recurring,
    });
    await this.touched(repo, r);
    await audit(repo, 'update', PAYROLL_ENTITIES.run, r.id, {
      adjustment: 'added',
      employee: emp.code,
      kind: input.kind,
      name: input.name,
      amount: toMoney(input.amount),
      reason: input.reason,
    });
    return { adjustments: await this.adjustments(repo, r.id, emp.id) };
  }

  async removeAdjustment(repo: RepoContext, runId: string, adjustmentId: string) {
    const r = await this.editable(repo, runId);
    const [a] = await repo.tx
      .select()
      .from(hrPayAdjustments)
      .where(
        and(
          eq(hrPayAdjustments.id, adjustmentId),
          eq(hrPayAdjustments.runId, r.id),
          isNull(hrPayAdjustments.deletedAt),
        ),
      );
    if (!a) throw notFound('Adjustment');
    await repo.tx
      .update(hrPayAdjustments)
      .set({ deletedAt: new Date(), updatedBy: repo.userId, updatedAt: new Date() })
      .where(eq(hrPayAdjustments.id, a.id));
    await this.touched(repo, r);
    await audit(
      repo,
      'update',
      PAYROLL_ENTITIES.run,
      r.id,
      { adjustment: 'removed', name: a.name, amount: a.amount },
      { adjustment: a.id },
    );
    return { adjustments: await this.adjustments(repo, r.id, a.employeeId) };
  }

  /** Leaves an employee out of the run (or back in); recompute to apply. */
  async exclude(repo: RepoContext, runId: string, employeeId: string, excluded: boolean) {
    const r = await this.editable(repo, runId);
    const emp = await this.employee(repo, employeeId);
    const set = new Set(r.excludedEmployeeIds);
    if (excluded) set.add(emp.id);
    else set.delete(emp.id);
    await repo.tx
      .update(hrPayrollRuns)
      .set({ excludedEmployeeIds: [...set] })
      .where(eq(hrPayrollRuns.id, r.id));
    if (excluded)
      await repo.tx
        .delete(hrPayslips)
        .where(and(eq(hrPayslips.runId, r.id), eq(hrPayslips.employeeId, emp.id)));
    const refreshed = await this.run(repo, r.id, true);
    if (excluded && refreshed.computeStatus === 'done') await this.finish(repo, refreshed);
    else await this.touched(repo, refreshed);
    await audit(repo, 'update', PAYROLL_ENTITIES.run, r.id, {
      employee: emp.code,
      excluded,
    });
  }

  // ------------------------------------------------------------------ the workflow

  /** Draft rules of a run saved through the generic API (posting date and note only). */
  checkRun(ctx: EntityHookContext) {
    if (!ctx.previous) throw rule('use_new_run', 'Start a payroll run from Payroll runs → New run');
    const system = ctx.changed.find((k) => RUN_SYSTEM_FIELDS.includes(k));
    if (system) throw fieldError(system, 'read_only', 'Worked out by the system');
    if (ctx.previous['status'] !== 'draft')
      throw rule('run_locked', 'The run is locked after it is submitted: reopen it to change it');
  }

  /** Approved: everything checked again (nothing changed since computing). */
  async onApprove(ctx: TransitionHookContext) {
    const r = await this.run(ctx.repo, ctx.recordId, true);
    if (r.computeStatus !== 'done') throw rule('not_computed', 'Compute the run first');
    if (r.needsRecompute)
      throw rule('recompute_needed', 'Something changed after the run was computed: recompute it');
    if (r.errorCount > 0)
      throw rule(
        'payslip_errors',
        `${r.errorCount} employees could not be computed: fix or leave them out`,
      );
    if (r.blockedCount > 0)
      throw rule('negative_net', `${r.blockedCount} employees have a negative net pay`);
    await ctx.repo.tx
      .update(hrPayrollRuns)
      .set({ approvedOn: todayIn() })
      .where(eq(hrPayrollRuns.id, r.id));
  }

  /** Back to draft before posting (a reason). */
  async onReopen(ctx: TransitionHookContext) {
    const r = await this.run(ctx.repo, ctx.recordId, true);
    if (r.voucherId) throw rule('already_posted', 'A posted run is not reopened');
    if (!ctx.comment?.trim()) throw rule('reason_required', 'Say why the run is reopened');
    await ctx.repo.tx
      .update(hrPayrollRuns)
      .set({ approvedOn: null })
      .where(eq(hrPayrollRuns.id, r.id));
  }

  async onCancel(ctx: TransitionHookContext) {
    const r = await this.run(ctx.repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the run is cancelled');
    await ctx.repo.tx
      .update(hrPayrollRuns)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrPayrollRuns.id, r.id));
  }

  private accounting() {
    if (!this.deps.accounting)
      throw rule('no_accounting', 'Accounting is not available: the run can’t be posted');
    return this.deps.accounting;
  }

  private async accounts(repo: RepoContext): Promise<PayrollAccounts> {
    const m = (k: string) => this.accounting().mapping(repo, k);
    return {
      salaryExpense: await m(PAYROLL_MAPPINGS.salaryExpense),
      salaryPayable: await m(PAYROLL_MAPPINGS.salaryPayable),
      taxPayable: await m(PAYROLL_MAPPINGS.taxPayable),
      pfExpense: await m(PAYROLL_MAPPINGS.pfExpense),
      pfPayable: await m(PAYROLL_MAPPINGS.pfPayable),
      staffAdvances: await m(PAYROLL_MAPPINGS.staffAdvances),
    };
  }

  private async journal(repo: RepoContext, r: Run) {
    const slips = await this.okSlips(repo, r.id);
    return { slips, lines: payrollJournal(slips, await this.accounts(repo)) };
  }

  /** What posting will write (the confirm step). */
  async postingPreview(repo: RepoContext, runId: string) {
    const r = await this.run(repo, runId);
    const { lines } = await this.journal(repo, r);
    const names = await this.accounting().accountNames(repo, [
      ...new Set(lines.map((l) => l.accountId)),
    ]);
    const ccIds = [
      ...new Set(lines.map((l) => l.costCenterId).filter((x): x is string => Boolean(x))),
    ];
    const ccNames = new Map<string, string>();
    for (const id of ccIds) {
      const cc = await this.deps.costCenters?.costCenter(repo, id);
      if (cc) ccNames.set(id, `${cc.code} ${cc.name}`);
    }
    const partyIds = [
      ...new Set(lines.map((l) => l.partyId).filter((x): x is string => Boolean(x))),
    ];
    const parties = new Map<string, string>();
    if (partyIds.length) {
      const emps = await repo.tx
        .select({
          partyId: hrEmployees.partyId,
          code: hrEmployees.code,
          name: hrEmployees.fullName,
        })
        .from(hrEmployees)
        .where(inArray(hrEmployees.partyId, partyIds));
      for (const e of emps) if (e.partyId) parties.set(e.partyId, `${e.code} ${e.name}`);
    }
    const totals = journalTotals(lines);
    return {
      postingDate: r.postingDate ?? monthEndOf(r.period),
      lines: lines.map((l) => {
        const a = names.get(l.accountId);
        return {
          account: {
            id: l.accountId,
            code: a?.code ?? '',
            name: a?.name ?? '',
            nameBn: a?.nameBn ?? null,
          },
          costCenter: l.costCenterId ? (ccNames.get(l.costCenterId) ?? null) : null,
          party: l.partyId ? (parties.get(l.partyId) ?? null) : null,
          debit: l.debit ?? null,
          credit: l.credit ?? null,
        };
      }),
      debit: totals.debit,
      credit: totals.credit,
      balanced: totals.debit === totals.credit,
    };
  }

  private label(r: Run) {
    return r.runType === 'bonus' ? `${r.bonusName ?? 'Bonus'} ${r.period}` : `Salary ${r.period}`;
  }

  /** Posted: the payroll journal; loans' recovered amounts go up. */
  async onPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const r = await this.run(repo, ctx.recordId, true);
    if (r.voucherId) throw rule('already_posted', 'The run is posted already');
    const { slips, lines } = await this.journal(repo, r);
    if (!slips.length || !lines.length)
      throw rule('nothing_to_post', 'The run has nothing to post');
    const postingDate = r.postingDate ?? monthEndOf(r.period);
    const v = await this.accounting().post(repo, {
      voucherType: 'journal',
      postingDate,
      narration: `Payroll — ${this.label(r)}`,
      sourceEntity: PAYROLL_ENTITIES.run,
      sourceId: r.id,
      lines: lines.map((l) => ({ ...l, narration: null })),
    });
    // Installments recovered.
    const recovered = await repo.tx
      .select({ loanId: hrPayslipLines.loanId, amount: hrPayslipLines.amount })
      .from(hrPayslipLines)
      .innerJoin(hrPayslips, eq(hrPayslips.id, hrPayslipLines.payslipId))
      .where(
        and(
          eq(hrPayslips.runId, r.id),
          eq(hrPayslips.status, 'ok'),
          eq(hrPayslipLines.source, 'loan'),
        ),
      );
    for (const x of recovered) {
      if (!x.loanId) continue;
      const [loan] = await repo.tx
        .select()
        .from(hrLoans)
        .where(eq(hrLoans.id, x.loanId))
        .for('update');
      if (!loan) continue;
      const total = Decimal.min(loan.amount, new Decimal(loan.recovered).plus(x.amount));
      const closed = total.eq(loan.amount);
      await repo.tx
        .update(hrLoans)
        .set({
          recovered: toMoney(total),
          ...(closed ? { status: 'closed', closedOn: postingDate } : {}),
          version: loan.version + 1,
          updatedAt: new Date(),
          updatedBy: repo.userId,
        })
        .where(eq(hrLoans.id, loan.id));
      await audit(repo, 'update', PAYROLL_ENTITIES.loan, loan.id, {
        recovered: toMoney(total),
        run: r.id,
        ...(closed ? { status: 'closed' } : {}),
      });
    }
    await repo.tx
      .update(hrPayrollRuns)
      .set({ voucherId: v.voucherId, voucherNo: v.docNo, postedOn: postingDate })
      .where(eq(hrPayrollRuns.id, r.id));
  }

  /** Cash and bank accounts the run is paid from. */
  async payAccounts(repo: RepoContext) {
    return { accounts: await this.accounting().cashBankAccounts(repo) };
  }

  /** How a posted run is paid (before "Mark paid"). */
  async setPayment(
    repo: RepoContext,
    runId: string,
    input: {
      payDate: string;
      bankAccountId: string | null;
      cashAccountId: string | null;
      emailPayslips: boolean;
      version: number;
    },
  ) {
    const r = await this.run(repo, runId, true);
    if (r.status !== 'posted') throw rule('not_posted', 'Post the run before paying it');
    if (r.version !== input.version)
      throw rule('stale_version', 'Someone changed the run: reload it');
    const accounts = await this.accounting().cashBankAccounts(repo);
    const slips = await this.okSlips(repo, r.id);
    const bankTotal = sumOf(
      slips.filter((s) => s.payMethod === 'bank'),
      (s) => s.net,
    );
    const cashTotal = sumOf(
      slips.filter((s) => s.payMethod === 'cash'),
      (s) => s.net,
    );
    if (bankTotal.gt(0)) {
      if (!input.bankAccountId)
        throw fieldError(
          'bankAccountId',
          'required',
          'Choose the bank account salaries are paid from',
        );
      if (!accounts.some((a) => a.id === input.bankAccountId && a.kind === 'bank'))
        throw fieldError('bankAccountId', 'not_bank', 'Choose a bank account');
    }
    if (cashTotal.gt(0)) {
      if (!input.cashAccountId)
        throw fieldError('cashAccountId', 'required', 'Choose the cash account for cash salaries');
      if (!accounts.some((a) => a.id === input.cashAccountId && a.kind === 'cash'))
        throw fieldError('cashAccountId', 'not_cash', 'Choose a cash account');
    }
    if (r.postedOn && input.payDate < r.postedOn)
      throw fieldError('payDate', 'before_posting', `On or after the posting date ${r.postedOn}`);
    await repo.tx
      .update(hrPayrollRuns)
      .set({
        payDate: input.payDate,
        payBankAccountId: bankTotal.gt(0) ? input.bankAccountId : null,
        payCashAccountId: cashTotal.gt(0) ? input.cashAccountId : null,
        emailPayslips: input.emailPayslips,
        version: r.version + 1,
        updatedAt: new Date(),
        updatedBy: repo.userId,
      })
      .where(eq(hrPayrollRuns.id, r.id));
    await audit(repo, 'update', PAYROLL_ENTITIES.run, r.id, {
      payDate: input.payDate,
      bankAccountId: input.bankAccountId,
      cashAccountId: input.cashAccountId,
      emailPayslips: input.emailPayslips,
    });
    return { version: r.version + 1 };
  }

  /** Paid: the payment voucher; payslips e-mailed when asked. */
  async onPay(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const r = await this.run(repo, ctx.recordId, true);
    if (r.paymentVoucherId) throw rule('already_paid', 'The run is paid already');
    if (!r.payDate) throw rule('payment_details', 'Enter the payment date and accounts first');
    const slips = await this.okSlips(repo, r.id);
    const bankTotal = sumOf(
      slips.filter((s) => s.payMethod === 'bank'),
      (s) => s.net,
    );
    const cashTotal = sumOf(
      slips.filter((s) => s.payMethod === 'cash'),
      (s) => s.net,
    );
    const net = bankTotal.plus(cashTotal);
    if ((bankTotal.gt(0) && !r.payBankAccountId) || (cashTotal.gt(0) && !r.payCashAccountId))
      throw rule('payment_details', 'Enter the payment date and accounts first');
    let voucher: { voucherId: string; docNo: string } | null = null;
    if (net.gt(0)) {
      const payable = await this.accounting().mapping(repo, PAYROLL_MAPPINGS.salaryPayable);
      voucher = await this.accounting().post(repo, {
        voucherType: 'journal',
        postingDate: r.payDate,
        narration: `Salaries paid — ${this.label(r)}`,
        sourceEntity: PAYROLL_ENTITIES.run,
        sourceId: r.id,
        lines: [
          { accountId: payable, debit: toMoney(net) },
          ...(bankTotal.gt(0)
            ? [{ accountId: r.payBankAccountId!, credit: toMoney(bankTotal) }]
            : []),
          ...(cashTotal.gt(0)
            ? [{ accountId: r.payCashAccountId!, credit: toMoney(cashTotal) }]
            : []),
        ],
      });
    }
    await repo.tx
      .update(hrPayrollRuns)
      .set({
        paymentVoucherId: voucher?.voucherId ?? null,
        paymentVoucherNo: voucher?.docNo ?? null,
        paidOn: r.payDate,
      })
      .where(eq(hrPayrollRuns.id, r.id));
    if (r.emailPayslips && this.deps.messages) await this.emailPayslips(repo, r, slips);
  }

  private async emailPayslips(repo: RepoContext, r: Run, slips: Payslip[]) {
    const emps = await repo.tx
      .select({ id: hrEmployees.id, name: hrEmployees.fullName, email: hrEmployees.email })
      .from(hrEmployees)
      .where(
        inArray(
          hrEmployees.id,
          slips.map((s) => s.employeeId),
        ),
      );
    const byId = new Map(emps.map((e) => [e.id, e]));
    for (const s of slips) {
      const e = byId.get(s.employeeId);
      if (!e?.email) continue;
      await this.deps.messages!.queue(repo, {
        channel: 'email',
        to: e.email,
        template: PAYSLIP_EMAIL_TEMPLATE,
        vars: {
          employeeName: e.name,
          month: r.period,
          runName: this.label(r),
          earnings: s.earnings,
          deductions: s.deductions,
          net: s.net,
          payDate: r.payDate ?? '',
        },
        locale: 'en',
        entity: PAYROLL_ENTITIES.payslip,
        recordId: s.id,
      });
      await repo.tx
        .update(hrPayslips)
        .set({ emailedAt: new Date() })
        .where(eq(hrPayslips.id, s.id));
    }
  }

  /** The bank advice per bank and the cash sheet. */
  async bankAdvice(repo: RepoContext, runId: string) {
    const r = await this.run(repo, runId);
    const rows = await repo.tx
      .select({ s: hrPayslips, code: hrEmployees.code, name: hrEmployees.fullName })
      .from(hrPayslips)
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayslips.employeeId))
      .where(
        and(eq(hrPayslips.runId, r.id), eq(hrPayslips.status, 'ok'), isNull(hrPayslips.deletedAt)),
      );
    return {
      period: r.period,
      ...bankAdvice(
        rows.map(({ s, code, name }) => ({
          employeeCode: code,
          employeeName: name,
          bankName: s.payMethod === 'bank' ? s.bankName : null,
          bankBranch: s.bankBranch,
          bankAccountName: s.bankAccountName,
          bankAccountNo: s.payMethod === 'bank' ? s.bankAccountNo : null,
          bankRoutingNo: s.bankRoutingNo,
          net: s.net,
        })),
      ),
    };
  }

  // ------------------------------------------------------------------ the payslip print

  async payslipPrintData(repo: RepoContext, payslipId: string) {
    const [row] = await repo.tx
      .select({ s: hrPayslips, r: hrPayrollRuns, e: hrEmployees })
      .from(hrPayslips)
      .innerJoin(hrPayrollRuns, eq(hrPayrollRuns.id, hrPayslips.runId))
      .innerJoin(hrEmployees, eq(hrEmployees.id, hrPayslips.employeeId))
      .where(and(eq(hrPayslips.id, payslipId), eq(hrPayslips.companyId, companyOf(repo))));
    if (!row) throw notFound('Payslip');
    const { s, r, e } = row;
    const lines = await repo.tx
      .select()
      .from(hrPayslipLines)
      .where(eq(hrPayslipLines.payslipId, s.id))
      .orderBy(asc(hrPayslipLines.sortOrder));
    const [dept] = s.departmentId
      ? await repo.tx
          .select({ name: hrDepartments.name, nameBn: hrDepartments.nameBn })
          .from(hrDepartments)
          .where(eq(hrDepartments.id, s.departmentId))
      : [];
    const [desig] = s.designationId
      ? await repo.tx
          .select({ name: hrDesignations.name, nameBn: hrDesignations.nameBn })
          .from(hrDesignations)
          .where(eq(hrDesignations.id, s.designationId))
      : [];
    const line = (l: (typeof lines)[number]) => ({
      code: l.code,
      name: l.name,
      nameBn: l.nameBn ?? l.name,
      amount: l.amount,
    });
    return {
      employee: {
        code: e.code,
        name: e.fullName,
        nameBn: e.fullNameBn ?? e.fullName,
        tin: e.tin,
        department: dept?.name ?? null,
        departmentBn: dept?.nameBn ?? dept?.name ?? null,
        designation: desig?.name ?? null,
        designationBn: desig?.nameBn ?? desig?.name ?? null,
        joiningDate: e.joiningDate,
      },
      run: {
        period: r.period,
        periodStart: monthStart(r.period),
        runType: r.runType,
        bonusName: r.bonusName,
        status: r.status,
        paidOn: r.paidOn,
      },
      earnings: lines.filter((l) => l.kind === 'earning').map(line),
      deductions: lines.filter((l) => l.kind === 'deduction').map(line),
      payMethod: s.payMethod,
      bank:
        s.payMethod === 'bank'
          ? { name: s.bankName, accountNo: maskAccount(s.bankAccountNo) }
          : null,
      daysInMonth: daysInMonthOf(r.period),
    };
  }

  // ------------------------------------------------------------------ loans

  async checkLoan(ctx: EntityHookContext) {
    const system = ctx.previous
      ? ctx.changed.find((k) => LOAN_SYSTEM_FIELDS.includes(k))
      : LOAN_SYSTEM_FIELDS.find(
          (k) =>
            k !== 'status' &&
            ctx.record[k] !== undefined &&
            ctx.record[k] !== null &&
            !(k === 'recovered' && isZero(ctx.record[k])),
        );
    if (system) throw fieldError(system, 'read_only', 'Worked out by the system');
    if (ctx.previous && ctx.previous['status'] !== 'draft')
      throw rule('loan_not_draft', 'Only a draft loan is changed');
    const employeeId = str(valueOf(ctx, 'employee_id'));
    if (employeeId) {
      const emp = await this.employee(ctx.repo, employeeId);
      if (emp.status !== 'active')
        throw rule('employee_separated', `${emp.code} ${emp.fullName} has left`, 'employee_id');
      if (!emp.partyId)
        throw rule('no_party', `${emp.code} has no party for the advance`, 'employee_id');
    }
    const amount = valueOf(ctx, 'amount');
    const inst = valueOf(ctx, 'installment');
    const dec = (v: unknown) =>
      new Decimal(typeof v === 'number' || typeof v === 'string' ? v || 0 : 0);
    if (valueOf(ctx, 'kind') === 'advance' && amount !== undefined && !dec(inst).eq(dec(amount)))
      throw fieldError(
        'installment',
        'advance_once',
        'A salary advance is recovered in one month: the installment is the amount',
      );
    if (dec(inst).gt(dec(amount)))
      throw fieldError('installment', 'more_than_amount', 'No more than the amount');
    const start = str(valueOf(ctx, 'start_period'));
    const disbursed = str(valueOf(ctx, 'disbursed_on'));
    if (start && disbursed && start < disbursed.slice(0, 7))
      throw fieldError(
        'start_period',
        'before_disbursement',
        'Recovery starts in or after the month it is paid',
      );
    const from = str(valueOf(ctx, 'pay_from_account_id'));
    if (from && this.deps.accounting) {
      const accounts = await this.deps.accounting.cashBankAccounts(ctx.repo);
      if (!accounts.some((a) => a.id === from))
        throw fieldError('pay_from_account_id', 'not_cash_bank', 'Pay from a cash or bank account');
    }
  }

  beforeDeleteLoan(ctx: EntityHookContext) {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule('loan_not_draft', 'Only a draft loan is deleted');
  }

  private async loan(repo: RepoContext, id: string): Promise<Loan> {
    const [l] = await repo.tx
      .select()
      .from(hrLoans)
      .where(and(eq(hrLoans.id, id), isNull(hrLoans.deletedAt)))
      .for('update');
    if (!l) throw notFound('Loan');
    return l;
  }

  /** Approved: paid out (Dr staff advances / Cr the cash or bank account). */
  async onApproveLoan(ctx: TransitionHookContext) {
    const l = await this.loan(ctx.repo, ctx.recordId);
    if (l.approvedOn)
      throw rule('already_approved', `${l.docNo ?? 'The loan'} is approved already`);
    if (!l.payFromAccountId)
      throw rule(
        'pay_from_required',
        'Choose the cash or bank account it is paid from',
        'pay_from_account_id',
      );
    const emp = await this.employee(ctx.repo, l.employeeId);
    if (!emp.partyId) throw rule('no_party', `${emp.code} has no party for the advance`);
    const advances = await this.accounting().mapping(ctx.repo, PAYROLL_MAPPINGS.staffAdvances);
    const v = await this.accounting().post(ctx.repo, {
      voucherType: 'journal',
      postingDate: l.disbursedOn,
      narration:
        `${l.kind === 'advance' ? 'Salary advance' : 'Staff loan'} ${l.docNo ?? ''} — ${emp.code} ${emp.fullName}`.trim(),
      partyId: emp.partyId,
      sourceEntity: PAYROLL_ENTITIES.loan,
      sourceId: l.id,
      lines: [
        { accountId: advances, partyId: emp.partyId, debit: l.amount },
        { accountId: l.payFromAccountId, credit: l.amount },
      ],
    });
    await ctx.repo.tx
      .update(hrLoans)
      .set({ voucherId: v.voucherId, voucherNo: v.docNo, approvedOn: todayIn() })
      .where(eq(hrLoans.id, l.id));
    await this.markStale(ctx.repo);
  }

  async onCancelLoan(ctx: TransitionHookContext) {
    const l = await this.loan(ctx.repo, ctx.recordId);
    if (l.approvedOn)
      throw rule('already_approved', 'An approved loan is recovered through payroll');
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why it is cancelled');
    await ctx.repo.tx
      .update(hrLoans)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrLoans.id, l.id));
  }

  // ------------------------------------------------------------------ tax slabs

  /** Adds the standard slabs of an income year for the categories that have none. */
  async loadTaxSlabs(repo: RepoContext, incomeYear: string) {
    const companyId = companyOf(repo);
    const have = await repo.tx
      .select({ category: hrTaxSlabs.category })
      .from(hrTaxSlabs)
      .where(
        and(
          eq(hrTaxSlabs.companyId, companyId),
          eq(hrTaxSlabs.incomeYear, incomeYear),
          isNull(hrTaxSlabs.deletedAt),
        ),
      );
    const done = new Set(have.map((h) => h.category));
    let added = 0;
    for (const category of TAX_CATEGORIES) {
      if (done.has(category)) continue;
      for (const [i, s] of bdStandardSlabs(category).entries()) {
        const id = newId();
        await repo.tx.insert(hrTaxSlabs).values({
          id,
          tenantId: repo.tenantId,
          companyId,
          createdBy: repo.userId,
          updatedBy: repo.userId,
          incomeYear,
          category,
          sortOrder: (i + 1) * 10,
          bandLimit: s.limit,
          rate: s.rate,
        });
        added += 1;
      }
      await audit(repo, 'create', PAYROLL_ENTITIES.taxSlab, companyId, { incomeYear, category });
    }
    if (added) await this.markStale(repo);
    return { incomeYear, added };
  }
}

/** Only the last four digits of an account number on a printed payslip. */
export function maskAccount(no: string | null) {
  if (!no) return null;
  const digits = no.replace(/\D/g, '');
  return digits.length > 4 ? `••••${digits.slice(-4)}` : no;
}
