// Leave and holidays (P7-02; 08-MODULES/hr-payroll.md "HR"):
//   - company holidays per year; "Load fixed-date holidays" adds the year's dates of the template
//     (setting `hr_payroll.fixed_holidays`, the BD list by default); lunar holidays are entered;
//   - leave types per company; "Load standard leave types" adds the BD Labour Act 2006 set;
//   - balances per employee, type and year: carried (from last year, capped), earned (by the
//     type's accrual, recomputed — so the daily job and every application see the same figure),
//     adjusted (by `hr.leave.adjust`, with a reason in the audit log) and used (approved leave);
//   - an application counts working days (weekly off days and holidays left out unless the type
//     counts them; half days), stays inside one year, may not overlap another live application,
//     and needs the balance (less what is awaiting approval) unless the type allows going below
//     zero. Approval (`hr.leave.approve`, workflow `hr_leave`) uses the days; cancelling an
//     approved leave (a reason) gives them back.
import { Decimal, todayIn } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, gte, inArray, isNull, lte, ne } from 'drizzle-orm';

import {
  type Accrual,
  accrued,
  available,
  BD_FIXED_HOLIDAYS,
  BD_LEAVE_TYPES,
  carryForward,
  type DecValue,
  leaveDays,
  templateDates,
  weeklyOffDays,
} from './rules.js';
import { hrEmployees, hrHolidays, hrLeaveBalances, hrLeaves, hrLeaveTypes } from './schema.js';
import {
  audit,
  companyOf,
  type EntityHookContext,
  fieldError,
  idOf,
  notFound,
  rule,
  str,
  type TransitionHookContext,
  valueOf,
} from './shared.js';

export const LEAVE_ENTITY = 'hr_payroll.leave';
export const LEAVE_TYPE_ENTITY = 'hr_payroll.leave_type';
export const HOLIDAY_ENTITY = 'hr_payroll.holiday';
export const HR_SETTINGS = {
  weeklyOff: 'hr_payroll.weekly_off',
  fixedHolidays: 'hr_payroll.fixed_holidays',
} as const;
export const LEAVE_ACCRUAL_JOB = 'hr.leave_accrual';

/** Fields the service keeps on an application. */
export const LEAVE_SYSTEM_FIELDS = [
  'status',
  'days',
  'approved_on',
  'cancelled_on',
  'cancel_reason',
];

type LeaveType = typeof hrLeaveTypes.$inferSelect;
type Employee = typeof hrEmployees.$inferSelect;
type Balance = typeof hrLeaveBalances.$inferSelect;
type Leave = typeof hrLeaves.$inferSelect;

/** A form may send its read-only days as 0 / "0.0" on create. */
const zeroDays = (v: unknown) =>
  (typeof v === 'number' || typeof v === 'string') && new Decimal(v || 0).isZero();

const LIVE = ['draft', 'pending_approval', 'approved'];
const yearOf = (iso: string) => Number(iso.slice(0, 4));
const d1 = (v: DecValue) => new Decimal(v).toFixed(1);

export interface BalanceLine {
  leaveTypeId: string;
  code: string;
  name: string;
  nameBn: string | null;
  paid: boolean;
  allowNegative: boolean;
  carried: string;
  accrued: string;
  adjusted: string;
  used: string;
  pending: string;
  available: string;
}

/** Days of service worked in a year by a date (attendance, P7-03); null = not kept. */
export type ServiceDaysSource = (
  repo: RepoContext,
  emp: typeof hrEmployees.$inferSelect,
  year: number,
  asOf: string,
) => Promise<number | null>;

export class LeaveService {
  private serviceDaysOf: ServiceDaysSource | null = null;

  constructor(
    private readonly deps: {
      settings?: (tenantId: string) => Promise<Record<string, unknown>>;
    } = {},
  ) {}

  /** Earned leave counts days worked from attendance once it is kept (feature attendance). */
  useServiceDays(source: ServiceDaysSource) {
    this.serviceDaysOf = source;
  }

  private async setting(repo: RepoContext, key: string): Promise<unknown> {
    const values = (await this.deps.settings?.(repo.tenantId)) ?? {};
    return values[key];
  }

  /** The company's holidays between two dates. */
  async holidaySet(repo: RepoContext, from: string, to: string): Promise<Set<string>> {
    const rows = await repo.tx
      .select({ d: hrHolidays.holidayDate })
      .from(hrHolidays)
      .where(
        and(
          eq(hrHolidays.companyId, companyOf(repo)),
          isNull(hrHolidays.deletedAt),
          gte(hrHolidays.holidayDate, from),
          lte(hrHolidays.holidayDate, to),
        ),
      );
    return new Set(rows.map((r) => r.d));
  }

  async leaveType(repo: RepoContext, id: string): Promise<LeaveType> {
    const [t] = await repo.tx
      .select()
      .from(hrLeaveTypes)
      .where(and(eq(hrLeaveTypes.id, id), isNull(hrLeaveTypes.deletedAt)));
    if (!t) throw notFound('Leave type');
    return t;
  }

  private async employee(repo: RepoContext, id: string): Promise<Employee> {
    const [e] = await repo.tx
      .select()
      .from(hrEmployees)
      .where(and(eq(hrEmployees.id, id), isNull(hrEmployees.deletedAt)));
    if (!e) throw notFound('Employee');
    return e;
  }

  /** Working days of a leave for this type (weekly off days, holidays, half day). */
  async daysFor(
    repo: RepoContext,
    type: LeaveType,
    input: { from: string; to: string; halfDay: boolean },
  ): Promise<Decimal> {
    return leaveDays({
      ...input,
      countOffDays: type.countOffDays,
      weeklyOff: weeklyOffDays(await this.setting(repo, HR_SETTINGS.weeklyOff)),
      holidays: await this.holidaySet(repo, input.from, input.to),
    });
  }

  // ------------------------------------------------------------------ balances

  private terms(type: LeaveType) {
    return {
      entitlementDays: type.entitlementDays,
      accrual: type.accrual as Accrual,
      daysPerLeaveDay: type.daysPerLeaveDay,
      gender: type.gender as 'any' | 'female' | 'male',
      minServiceDays: type.minServiceDays,
    };
  }

  /** The date earnings are counted to for a year: today, the year's end, or its start. */
  private asOfFor(year: number) {
    const today = todayIn();
    if (yearOf(today) === year) return today;
    return yearOf(today) > year ? `${year}-12-31` : `${year}-01-01`;
  }

  private async balanceRow(
    repo: RepoContext,
    employeeId: string,
    typeId: string,
    year: number,
    lock: boolean,
  ): Promise<Balance | undefined> {
    const q = repo.tx
      .select()
      .from(hrLeaveBalances)
      .where(
        and(
          eq(hrLeaveBalances.employeeId, employeeId),
          eq(hrLeaveBalances.leaveTypeId, typeId),
          eq(hrLeaveBalances.year, year),
          isNull(hrLeaveBalances.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    return row;
  }

  /** Carried and earned as they stand now (not written). */
  private async fresh(repo: RepoContext, emp: Employee, type: LeaveType, year: number) {
    const prev = await this.balanceRow(repo, emp.id, type.id, year - 1, false);
    const asOf = this.asOfFor(year);
    const served =
      type.accrual === 'per_days_worked' && this.serviceDaysOf
        ? await this.serviceDaysOf(repo, emp, year, asOf)
        : null;
    return {
      carried: carryForward(prev ?? null, type.carryForwardMax),
      accrued: accrued(
        this.terms(type),
        { joiningDate: emp.joiningDate, lastWorkingDay: emp.lastWorkingDay, gender: emp.gender },
        year,
        asOf,
        served,
      ),
    };
  }

  /**
   * The balance row of an employee, type and year with carried and earned brought up to date
   * (created when missing), locked for the caller's change.
   */
  async ensureBalance(repo: RepoContext, emp: Employee, type: LeaveType, year: number) {
    const now = await this.fresh(repo, emp, type, year);
    const row = await this.balanceRow(repo, emp.id, type.id, year, true);
    const asOf = this.asOfFor(year);
    if (!row) {
      const id = newId();
      await repo.tx.insert(hrLeaveBalances).values({
        id,
        tenantId: repo.tenantId,
        companyId: companyOf(repo),
        createdBy: repo.userId,
        updatedBy: repo.userId,
        employeeId: emp.id,
        leaveTypeId: type.id,
        year,
        carried: d1(now.carried),
        accrued: d1(now.accrued),
        accruedTo: asOf,
      });
      return (await this.balanceRow(repo, emp.id, type.id, year, true))!;
    }
    if (!now.carried.eq(row.carried) || !now.accrued.eq(row.accrued) || row.accruedTo !== asOf) {
      await repo.tx
        .update(hrLeaveBalances)
        .set({
          carried: d1(now.carried),
          accrued: d1(now.accrued),
          accruedTo: asOf,
          updatedAt: new Date(),
          updatedBy: repo.userId,
        })
        .where(eq(hrLeaveBalances.id, row.id));
      return { ...row, carried: d1(now.carried), accrued: d1(now.accrued), accruedTo: asOf };
    }
    return row;
  }

  /** Days awaiting approval for this employee, type and year (other than `exceptId`). */
  private async pendingDays(
    repo: RepoContext,
    employeeId: string,
    typeId: string,
    year: number,
    exceptId: string | null,
  ) {
    const rows = await repo.tx
      .select({ id: hrLeaves.id, days: hrLeaves.days })
      .from(hrLeaves)
      .where(
        and(
          eq(hrLeaves.employeeId, employeeId),
          eq(hrLeaves.leaveTypeId, typeId),
          eq(hrLeaves.status, 'pending_approval'),
          isNull(hrLeaves.deletedAt),
          gte(hrLeaves.fromDate, `${year}-01-01`),
          lte(hrLeaves.fromDate, `${year}-12-31`),
        ),
      );
    return rows.filter((r) => r.id !== exceptId).reduce((s, r) => s.plus(r.days), new Decimal(0));
  }

  /**
   * Brings every active employee's balances for the year up to date (the daily job
   * `hr.leave_accrual` and "Run now"): new rows on 1 January carry last year's days forward.
   */
  async accrue(repo: RepoContext, year = yearOf(todayIn())) {
    const companyId = companyOf(repo);
    const emps = await repo.tx
      .select()
      .from(hrEmployees)
      .where(
        and(
          eq(hrEmployees.companyId, companyId),
          eq(hrEmployees.status, 'active'),
          isNull(hrEmployees.deletedAt),
          lte(hrEmployees.joiningDate, `${year}-12-31`),
        ),
      )
      .orderBy(asc(hrEmployees.code));
    const types = await this.activeTypes(repo);
    let balances = 0;
    for (const emp of emps)
      for (const type of types) {
        await this.ensureBalance(repo, emp, type, year);
        balances++;
      }
    return { year, employees: emps.length, balances };
  }

  private activeTypes(repo: RepoContext) {
    return repo.tx
      .select()
      .from(hrLeaveTypes)
      .where(
        and(
          eq(hrLeaveTypes.companyId, companyOf(repo)),
          eq(hrLeaveTypes.active, true),
          isNull(hrLeaveTypes.deletedAt),
        ),
      )
      .orderBy(asc(hrLeaveTypes.code));
  }

  /** The employee's balances for a year, every active type (as they stand now). */
  async balances(repo: RepoContext, employeeId: string, year: number) {
    const emp = await this.employee(repo, employeeId);
    const items: BalanceLine[] = [];
    for (const type of await this.activeTypes(repo)) {
      const row = await this.balanceRow(repo, emp.id, type.id, year, false);
      const now = await this.fresh(repo, emp, type, year);
      const pending = await this.pendingDays(repo, emp.id, type.id, year, null);
      const figures = {
        carried: now.carried,
        accrued: now.accrued,
        adjusted: row?.adjusted ?? '0',
        used: row?.used ?? '0',
      };
      items.push({
        leaveTypeId: type.id,
        code: type.code,
        name: type.name,
        nameBn: type.nameBn,
        paid: type.paid,
        allowNegative: type.allowNegative,
        carried: d1(figures.carried),
        accrued: d1(figures.accrued),
        adjusted: d1(figures.adjusted),
        used: d1(figures.used),
        pending: d1(pending),
        available: d1(available(figures)),
      });
    }
    return {
      employee: { id: emp.id, code: emp.code, name: emp.fullName },
      year,
      items,
    };
  }

  /** A manual change of a balance (`hr.leave.adjust`): + adds days, − takes them away. */
  async adjust(
    repo: RepoContext,
    input: { employeeId: string; leaveTypeId: string; year: number; days: string; reason: string },
  ) {
    const emp = await this.employee(repo, input.employeeId);
    const type = await this.leaveType(repo, input.leaveTypeId);
    const days = new Decimal(input.days);
    if (days.isZero() || !days.times(2).isInteger())
      throw fieldError('days', 'half_days', 'Whole or half days, not zero');
    const reason = input.reason.trim();
    if (!reason) throw fieldError('reason', 'required', 'Say why the balance changes');
    const row = await this.ensureBalance(repo, emp, type, input.year);
    const adjusted = new Decimal(row.adjusted).plus(days);
    const after = available({ ...row, adjusted });
    if (after.lt(0) && !type.allowNegative)
      throw rule(
        'below_zero',
        `That leaves ${d1(after)} days: the balance can't go below zero`,
        'days',
      );
    await repo.tx
      .update(hrLeaveBalances)
      .set({ adjusted: d1(adjusted), updatedAt: new Date(), updatedBy: repo.userId })
      .where(eq(hrLeaveBalances.id, row.id));
    await audit(
      repo,
      'update',
      'hr_payroll.leave_balance',
      row.id,
      { employee: emp.code, leaveType: type.code, year: input.year, days: d1(days), reason },
      { adjusted: row.adjusted },
    );
    return { balanceId: row.id, adjusted: d1(adjusted), available: d1(after) };
  }

  // ------------------------------------------------------------------ applications

  /** Draft rules of a leave application (see the file comment). */
  async checkLeave(ctx: EntityHookContext) {
    const system = ctx.previous
      ? ctx.changed.find((k) => LEAVE_SYSTEM_FIELDS.includes(k))
      : LEAVE_SYSTEM_FIELDS.find(
          (k) =>
            k !== 'status' &&
            ctx.record[k] !== undefined &&
            ctx.record[k] !== null &&
            !(k === 'days' && zeroDays(ctx.record[k])),
        );
    if (system) throw fieldError(system, 'read_only', 'Worked out by the system');
    if (ctx.previous && ctx.previous['status'] !== 'draft')
      throw rule('leave_not_draft', 'Only a draft application is changed');
    const employeeId = str(valueOf(ctx, 'employee_id'));
    const typeId = str(valueOf(ctx, 'leave_type_id'));
    const from = str(valueOf(ctx, 'from_date'));
    const to = str(valueOf(ctx, 'to_date'));
    if (!employeeId || !typeId || !from || !to) return;
    await this.checkApplication(ctx.repo, {
      id: idOf(ctx),
      employeeId,
      typeId,
      from,
      to,
      halfDay: valueOf(ctx, 'half_day') === true,
      reserve: false,
    });
  }

  beforeDeleteLeave(ctx: EntityHookContext) {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule('leave_not_draft', 'Only a draft application is deleted: cancel it instead');
  }

  /** After a save: the days the application takes. */
  async recomputeDays(repo: RepoContext, id: string) {
    const [l] = await repo.tx.select().from(hrLeaves).where(eq(hrLeaves.id, id));
    if (!l) return;
    const type = await this.leaveType(repo, l.leaveTypeId);
    const days = await this.daysFor(repo, type, {
      from: l.fromDate,
      to: l.toDate,
      halfDay: l.halfDay,
    });
    if (!days.eq(l.days))
      await repo.tx
        .update(hrLeaves)
        .set({ days: d1(days) })
        .where(eq(hrLeaves.id, id));
  }

  private async checkApplication(
    repo: RepoContext,
    a: {
      id: string | null;
      employeeId: string;
      typeId: string;
      from: string;
      to: string;
      halfDay: boolean;
      reserve: boolean;
    },
  ): Promise<{ emp: Employee; type: LeaveType; days: Decimal; year: number }> {
    if (a.to < a.from) throw fieldError('to_date', 'before_from', 'On or after the first day');
    if (yearOf(a.from) !== yearOf(a.to))
      throw fieldError(
        'to_date',
        'crosses_year',
        'One application per year: split it at 31 December',
      );
    const emp = await this.employee(repo, a.employeeId);
    const type = await this.leaveType(repo, a.typeId);
    if (!type.active)
      throw fieldError('leave_type_id', 'inactive', 'This leave type is not in use');
    if (a.halfDay && (a.from !== a.to || !type.halfDayAllowed))
      throw fieldError(
        'half_day',
        'not_allowed',
        type.halfDayAllowed ? 'A half day is a single day' : `${type.name} is taken in whole days`,
      );
    if (emp.status !== 'active' || (emp.lastWorkingDay && a.to > emp.lastWorkingDay))
      throw rule('employee_separated', `${emp.code} ${emp.fullName} has left`, 'employee_id');
    if (a.from < emp.joiningDate)
      throw fieldError('from_date', 'before_joining', 'On or after the joining date');
    if (type.gender !== 'any' && emp.gender !== type.gender)
      throw fieldError(
        'leave_type_id',
        'not_eligible',
        `${type.name} doesn't apply to this employee`,
      );
    const year = yearOf(a.from);
    const days = await this.daysFor(repo, type, a);
    if (days.isZero())
      throw fieldError('to_date', 'no_working_days', 'These days are all holidays or days off');

    const clash = await repo.tx
      .select({
        id: hrLeaves.id,
        docNo: hrLeaves.docNo,
        from: hrLeaves.fromDate,
        to: hrLeaves.toDate,
      })
      .from(hrLeaves)
      .where(
        and(
          eq(hrLeaves.employeeId, emp.id),
          inArray(hrLeaves.status, LIVE),
          isNull(hrLeaves.deletedAt),
          lte(hrLeaves.fromDate, a.to),
          gte(hrLeaves.toDate, a.from),
          ...(a.id ? [ne(hrLeaves.id, a.id)] : []),
        ),
      )
      .limit(1);
    if (clash[0])
      throw rule(
        'overlapping_leave',
        `Overlaps ${clash[0].docNo ?? 'another application'} (${clash[0].from} to ${clash[0].to})`,
        'from_date',
      );

    if (!type.allowNegative) {
      const bal = await this.ensureBalance(repo, emp, type, year);
      const pending = await this.pendingDays(repo, emp.id, type.id, year, a.id);
      const left = available(bal).minus(pending);
      if (days.gt(left))
        throw rule(
          'insufficient_balance',
          `${type.name}: ${d1(Decimal.max(left, 0))} days left${pending.gt(0) ? ` (${d1(pending)} awaiting approval)` : ''}, this takes ${d1(days)}`,
          'leave_type_id',
        );
    } else if (a.reserve) {
      await this.ensureBalance(repo, emp, type, year);
    }
    if (type.minServiceDays > 0) {
      const served = (Date.parse(a.from) - Date.parse(emp.joiningDate)) / 86_400_000 + 1;
      if (served < type.minServiceDays)
        throw fieldError(
          'leave_type_id',
          'not_eligible',
          `${type.name} after ${type.minServiceDays} days of service`,
        );
    }
    return { emp, type, days, year };
  }

  private async leave(repo: RepoContext, id: string): Promise<Leave> {
    const [l] = await repo.tx
      .select()
      .from(hrLeaves)
      .where(and(eq(hrLeaves.id, id), isNull(hrLeaves.deletedAt)))
      .for('update');
    if (!l) throw notFound('Leave application');
    return l;
  }

  /** Approved (workflow `hr_leave`): checked again, the days are used. */
  async onApprove(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const l = await this.leave(repo, ctx.recordId);
    if (l.approvedOn)
      throw rule('already_approved', `${l.docNo ?? 'The leave'} is approved already`);
    const { emp, type, days, year } = await this.checkApplication(repo, {
      id: l.id,
      employeeId: l.employeeId,
      typeId: l.leaveTypeId,
      from: l.fromDate,
      to: l.toDate,
      halfDay: l.halfDay,
      reserve: true,
    });
    const bal = await this.ensureBalance(repo, emp, type, year);
    await repo.tx
      .update(hrLeaveBalances)
      .set({
        used: d1(new Decimal(bal.used).plus(days)),
        updatedAt: new Date(),
        updatedBy: repo.userId,
      })
      .where(eq(hrLeaveBalances.id, bal.id));
    await repo.tx
      .update(hrLeaves)
      .set({ days: d1(days), approvedOn: todayIn() })
      .where(eq(hrLeaves.id, l.id));
  }

  /** Cancelled (a reason): an approved leave gives its days back. */
  async onCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const l = await this.leave(repo, ctx.recordId);
    if (l.cancelledOn) throw rule('already_cancelled', 'This leave is cancelled already');
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why it is cancelled');
    if (l.approvedOn) {
      const bal = await this.balanceRow(
        repo,
        l.employeeId,
        l.leaveTypeId,
        yearOf(l.fromDate),
        true,
      );
      if (bal)
        await repo.tx
          .update(hrLeaveBalances)
          .set({
            used: d1(Decimal.max(0, new Decimal(bal.used).minus(l.days))),
            updatedAt: new Date(),
            updatedBy: repo.userId,
          })
          .where(eq(hrLeaveBalances.id, bal.id));
    }
    await repo.tx
      .update(hrLeaves)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrLeaves.id, l.id));
  }

  // ------------------------------------------------------------------ set-up actions

  /** Adds the BD Labour Act leave types the company doesn't have yet (by code). */
  async loadStandardTypes(repo: RepoContext) {
    const companyId = companyOf(repo);
    const have = await repo.tx
      .select({ code: hrLeaveTypes.code })
      .from(hrLeaveTypes)
      .where(and(eq(hrLeaveTypes.companyId, companyId), isNull(hrLeaveTypes.deletedAt)));
    const codes = new Set(have.map((h) => h.code));
    const added: string[] = [];
    for (const t of BD_LEAVE_TYPES) {
      if (codes.has(t.code)) continue;
      const id = newId();
      await repo.tx.insert(hrLeaveTypes).values({
        id,
        tenantId: repo.tenantId,
        companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        code: t.code,
        name: t.name,
        nameBn: t.nameBn,
        entitlementDays: t.entitlementDays,
        accrual: t.accrual,
        daysPerLeaveDay: t.daysPerLeaveDay,
        carryForwardMax: t.carryForwardMax,
        encashable: t.encashable,
        paid: t.paid,
        allowNegative: t.allowNegative,
        countOffDays: t.countOffDays,
        halfDayAllowed: t.halfDayAllowed,
        gender: t.gender,
        minServiceDays: t.minServiceDays,
      });
      await audit(repo, 'create', LEAVE_TYPE_ENTITY, id, { code: t.code, name: t.name });
      added.push(t.code);
    }
    return { added, skipped: BD_LEAVE_TYPES.length - added.length };
  }

  /** The company's holidays of a year, in date order. */
  async holidays(repo: RepoContext, year: number) {
    const rows = await repo.tx
      .select()
      .from(hrHolidays)
      .where(
        and(
          eq(hrHolidays.companyId, companyOf(repo)),
          isNull(hrHolidays.deletedAt),
          gte(hrHolidays.holidayDate, `${year}-01-01`),
          lte(hrHolidays.holidayDate, `${year}-12-31`),
        ),
      )
      .orderBy(asc(hrHolidays.holidayDate));
    return {
      year,
      items: rows.map((h) => ({
        id: h.id,
        date: h.holidayDate,
        name: h.name,
        nameBn: h.nameBn,
        kind: h.kind as 'national' | 'festival' | 'company' | 'other',
        note: h.note,
      })),
    };
  }

  /** Adds the template's fixed-date holidays of a year that aren't there yet. */
  async loadFixedHolidays(repo: RepoContext, year: number) {
    const companyId = companyOf(repo);
    const setting = await this.setting(repo, HR_SETTINGS.fixedHolidays);
    const list = templateDates(year, Array.isArray(setting) ? setting : BD_FIXED_HOLIDAYS);
    const existing = await this.holidaySet(repo, `${year}-01-01`, `${year}-12-31`);
    let added = 0;
    for (const h of list) {
      if (existing.has(h.iso)) continue;
      const id = newId();
      await repo.tx.insert(hrHolidays).values({
        id,
        tenantId: repo.tenantId,
        companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        holidayDate: h.iso,
        name: h.name,
        nameBn: h.nameBn ?? null,
        kind: 'national',
      });
      await audit(repo, 'create', HOLIDAY_ENTITY, id, { date: h.iso, name: h.name });
      added++;
    }
    return { year, added, skipped: list.length - added };
  }
}
