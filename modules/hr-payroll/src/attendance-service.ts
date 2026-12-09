// Attendance (P7-03, feature hr_payroll.attendance; 08-MODULES/hr-payroll.md "Attendance"):
//   - import of a device export (CSV/XLSX, read by erp-api's import reader): either one row per
//     employee and day (employee ID, date, in, out) or the raw punch log (employee ID, date and
//     time; the day's first punch is in, the last out). Rows that can't be read are listed, the
//     rest are written. With "mark absent" every active employee gets every day of the period;
//     otherwise only those in the file. Future days are left out; at most 62 days at a time;
//   - each day's status by rule (attendance-rules.ts) from the punches, the employee's shift,
//     company holidays, the weekly off days and approved leave; days corrected by an approved
//     adjustment are kept as they are on re-import;
//   - corrections (`hr_payroll.attendance_adjustment`, series `ATA`): a day's in/out times and/or
//     status with a reason, approved through the inbox (`hr.attendance.approve`, never by the
//     requester); applied on approval; an approved correction stays (a new one corrects it);
//   - the employee's month (calendar card) and the summary payroll uses (summary()).
import { todayIn } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';

import {
  ADJUSTABLE_STATUSES,
  type AttendanceStatus,
  type AttendanceTerms,
  dayResult,
  parseDate,
  parseDateTime,
  parseTime,
  summarize,
  WORKED_STATUSES,
} from './attendance-rules.js';
import type { LeaveService } from './leave-service.js';
import { HR_SETTINGS } from './leave-service.js';
import { addDays, daysBetween, weekdayOf, weeklyOffDays } from './rules.js';
import {
  hrAttendance,
  hrAttendanceAdjustments,
  hrAttendanceImports,
  hrEmployees,
  hrLeaves,
  hrLeaveTypes,
  hrShifts,
} from './schema.js';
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

export const ATTENDANCE_ENTITY = 'hr_payroll.attendance';
export const ADJUSTMENT_ENTITY = 'hr_payroll.attendance_adjustment';
export const ATTENDANCE_SETTINGS = {
  halfDayMinutes: 'hr_payroll.attendance.half_day_minutes',
  overtimeMinMinutes: 'hr_payroll.attendance.overtime_min_minutes',
  latesPerAbsent: 'hr_payroll.attendance.lates_per_absent',
} as const;
export const MAX_IMPORT_DAYS = 62;
const MAX_ERRORS_KEPT = 200;

/** Fields the service keeps on a correction. */
export const ADJUSTMENT_SYSTEM_FIELDS = ['status', 'applied_on', 'cancelled_on', 'cancel_reason'];

export interface AttendanceMapping {
  employee: string;
  date?: string | undefined;
  in?: string | undefined;
  out?: string | undefined;
  /** Raw punch log: one column with date and time. */
  punch?: string | undefined;
}

export interface ImportInput {
  fileId: string;
  fileName: string;
  sheet: { headers: string[]; rows: string[][] };
  mapping: AttendanceMapping;
  from?: string | undefined;
  to?: string | undefined;
  markAbsent: boolean;
}

type Employee = typeof hrEmployees.$inferSelect;
type Day = typeof hrAttendance.$inferSelect;
type Punch = { in: string | null; out: string | null };

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
/** The last day of a month "YYYY-MM". */
export const monthEnd = (month: string) => {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  return addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`, -1);
};
const intSetting = (v: unknown, fallback: number, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : fallback;

export class AttendanceService {
  constructor(
    private readonly deps: {
      leave: LeaveService;
      settings?: (tenantId: string) => Promise<Record<string, unknown>>;
    },
  ) {}

  private async settings(repo: RepoContext) {
    const s = (await this.deps.settings?.(repo.tenantId)) ?? {};
    return {
      terms: {
        halfDayMinutes: intSetting(s[ATTENDANCE_SETTINGS.halfDayMinutes], 240, 0, 1440),
        overtimeMinMinutes: intSetting(s[ATTENDANCE_SETTINGS.overtimeMinMinutes], 30, 0, 600),
      } satisfies AttendanceTerms,
      latesPerAbsent: intSetting(s[ATTENDANCE_SETTINGS.latesPerAbsent], 3, 0, 31),
      weeklyOff: weeklyOffDays(s[HR_SETTINGS.weeklyOff]),
    };
  }

  private async employee(repo: RepoContext, id: string, lock = false): Promise<Employee> {
    const q = repo.tx
      .select()
      .from(hrEmployees)
      .where(and(eq(hrEmployees.id, id), isNull(hrEmployees.deletedAt)));
    const [e] = lock ? await q.for('update') : await q;
    if (!e) throw notFound('Employee');
    return e;
  }

  // ------------------------------------------------------------------ import

  /** Reads the sheet and writes the period's days (see the file comment). */
  async import(repo: RepoContext, input: ImportInput) {
    const companyId = companyOf(repo);
    const { mapping, sheet } = input;
    const col = (key: keyof AttendanceMapping, required: boolean) => {
      const header = mapping[key];
      if (!header) {
        if (required) throw fieldError(`mapping.${key}`, 'required', 'Choose the column');
        return -1;
      }
      const i = sheet.headers.indexOf(header);
      if (i < 0)
        throw fieldError(`mapping.${key}`, 'unknown_column', `No column "${header}" in the file`);
      return i;
    };
    const format = mapping.punch ? ('punches' as const) : ('daily' as const);
    const cEmp = col('employee', true);
    const cPunch = format === 'punches' ? col('punch', true) : -1;
    const cDate = format === 'daily' ? col('date', true) : -1;
    const cIn = format === 'daily' ? col('in', true) : -1;
    const cOut = format === 'daily' ? col('out', false) : -1;
    if (input.from && input.to && input.to < input.from)
      throw fieldError('to', 'before_from', 'On or after the first day');

    const emps = await repo.tx
      .select()
      .from(hrEmployees)
      .where(and(eq(hrEmployees.companyId, companyId), isNull(hrEmployees.deletedAt)));
    const byCode = new Map(emps.map((e) => [e.code.trim().toUpperCase(), e]));

    const errors: { row: number; message: string }[] = [];
    const punches = new Map<string, { emp: Employee; date: string; times: string[] }>();
    const today = todayIn();
    sheet.rows.forEach((cells, i) => {
      const row = i + 2; // the header is row 1
      const code = (cells[cEmp] ?? '').trim().toUpperCase();
      const emp = byCode.get(code);
      if (!code) return errors.push({ row, message: 'No employee ID' });
      if (!emp) return errors.push({ row, message: `No employee ${code}` });
      let date: string | null;
      const times: string[] = [];
      if (format === 'punches') {
        const p = parseDateTime(cells[cPunch] ?? '');
        if (!p)
          return errors.push({ row, message: `Can't read the punch "${cells[cPunch] ?? ''}"` });
        date = p.date;
        times.push(p.time);
      } else {
        date = parseDate(cells[cDate] ?? '');
        if (!date)
          return errors.push({ row, message: `Can't read the date "${cells[cDate] ?? ''}"` });
        for (const [c, what] of [
          [cIn, 'in'],
          [cOut, 'out'],
        ] as const) {
          const raw = c >= 0 ? (cells[c] ?? '').trim() : '';
          if (!raw) continue;
          const t = parseTime(raw);
          if (!t) return errors.push({ row, message: `Can't read the ${what} time "${raw}"` });
          times.push(t);
        }
      }
      if (date > today) return errors.push({ row, message: `${date} is in the future` });
      if ((input.from && date < input.from) || (input.to && date > input.to))
        return errors.push({ row, message: `${date} is outside the period` });
      const key = `${emp.id}|${date}`;
      const entry = punches.get(key) ?? { emp, date, times: [] };
      entry.times.push(...times);
      punches.set(key, entry);
      return undefined;
    });

    const dates = [...punches.values()].map((p) => p.date).sort();
    const from = input.from ?? dates[0];
    let to = input.to ?? dates[dates.length - 1];
    if (!from || !to)
      throw rule(
        'nothing_to_import',
        `None of the ${sheet.rows.length} rows could be read`,
        'fileId',
      );
    if (to > today) to = today;
    if (to < from) throw rule('nothing_to_import', 'The period is in the future', 'to');
    if (daysBetween(from, to) + 1 > MAX_IMPORT_DAYS)
      throw rule(
        'period_too_long',
        `At most ${MAX_IMPORT_DAYS} days at a time (${from} to ${to})`,
        'to',
      );

    const day = new Map<string, Punch>();
    for (const [key, p] of punches) {
      const sorted = [...new Set(p.times)].sort();
      day.set(key, {
        in: sorted[0] ?? null,
        out: sorted.length > 1 ? sorted[sorted.length - 1]! : null,
      });
    }
    const targets = input.markAbsent
      ? emps.filter(
          (e) =>
            e.joiningDate <= to &&
            (e.status === 'active' || (e.lastWorkingDay !== null && e.lastWorkingDay >= from)),
        )
      : [...new Map([...punches.values()].map((p) => [p.emp.id, p.emp])).values()];

    const importId = newId();
    const written = await this.writeDays(repo, {
      employees: targets,
      from,
      to,
      punches: day,
      source: 'import',
      importId,
    });
    await repo.tx.insert(hrAttendanceImports).values({
      id: importId,
      tenantId: repo.tenantId,
      companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      fileId: input.fileId,
      fileName: input.fileName.slice(0, 255),
      format,
      fromDate: from,
      toDate: to,
      markAbsent: input.markAbsent,
      totalRows: sheet.rows.length,
      failedRows: errors.length,
      daysWritten: written.written,
      daysKept: written.kept,
      errors: errors.slice(0, MAX_ERRORS_KEPT),
    });
    await audit(repo, 'create', 'hr_payroll.attendance_import', importId, {
      file: input.fileName,
      format,
      from,
      to,
      rows: sheet.rows.length,
      failed: errors.length,
      written: written.written,
    });
    return {
      importId,
      format,
      from,
      to,
      totalRows: sheet.rows.length,
      failedRows: errors.length,
      employees: targets.length,
      daysWritten: written.written,
      daysKept: written.kept,
      errors: errors.slice(0, 50),
    };
  }

  /** The company's recent imports, newest first. */
  async imports(repo: RepoContext) {
    const rows = await repo.tx
      .select()
      .from(hrAttendanceImports)
      .where(
        and(
          eq(hrAttendanceImports.companyId, companyOf(repo)),
          isNull(hrAttendanceImports.deletedAt),
        ),
      )
      .orderBy(desc(hrAttendanceImports.createdAt))
      .limit(20);
    return {
      items: rows.map((r) => ({
        id: r.id,
        fileName: r.fileName,
        format: r.format as 'daily' | 'punches',
        from: r.fromDate,
        to: r.toDate,
        totalRows: r.totalRows,
        failedRows: r.failedRows,
        daysWritten: r.daysWritten,
        daysKept: r.daysKept,
        at: r.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Writes each employee's days from `from` to `to` (inside their employment): the status by
   * rule; a day corrected by an approved adjustment is kept.
   */
  private async writeDays(
    repo: RepoContext,
    input: {
      employees: Employee[];
      from: string;
      to: string;
      punches: Map<string, Punch>;
      source: 'import' | 'system';
      importId: string | null;
    },
  ) {
    if (input.employees.length === 0) return { written: 0, kept: 0 };
    const { terms, weeklyOff } = await this.settings(repo);
    const holidays = await this.deps.leave.holidaySet(repo, input.from, input.to);
    const ids = input.employees.map((e) => e.id);
    const shifts = new Map(
      (
        await repo.tx
          .select()
          .from(hrShifts)
          .where(and(eq(hrShifts.companyId, companyOf(repo)), isNull(hrShifts.deletedAt)))
      ).map((s) => [s.id, { start: s.startTime, end: s.endTime, graceMinutes: s.graceMinutes }]),
    );
    const leaves = await repo.tx
      .select({
        id: hrLeaves.id,
        employeeId: hrLeaves.employeeId,
        from: hrLeaves.fromDate,
        to: hrLeaves.toDate,
        countOffDays: hrLeaveTypes.countOffDays,
      })
      .from(hrLeaves)
      .innerJoin(hrLeaveTypes, eq(hrLeaveTypes.id, hrLeaves.leaveTypeId))
      .where(
        and(
          inArray(hrLeaves.employeeId, ids),
          eq(hrLeaves.status, 'approved'),
          isNull(hrLeaves.deletedAt),
          lte(hrLeaves.fromDate, input.to),
          gte(hrLeaves.toDate, input.from),
        ),
      );
    const existing = new Map<string, Day>(
      (
        await repo.tx
          .select()
          .from(hrAttendance)
          .where(
            and(
              inArray(hrAttendance.employeeId, ids),
              isNull(hrAttendance.deletedAt),
              gte(hrAttendance.workDate, input.from),
              lte(hrAttendance.workDate, input.to),
            ),
          )
      ).map((d) => [`${d.employeeId}|${d.workDate}`, d]),
    );
    let written = 0;
    let kept = 0;
    for (const emp of input.employees) {
      const start = emp.joiningDate > input.from ? emp.joiningDate : input.from;
      const end =
        emp.lastWorkingDay && emp.lastWorkingDay < input.to ? emp.lastWorkingDay : input.to;
      for (let d = start; d <= end; d = addDays(d, 1)) {
        const key = `${emp.id}|${d}`;
        const prev = existing.get(key);
        if (prev?.adjusted) {
          kept++;
          continue;
        }
        const offDay = weeklyOff.includes(weekdayOf(d));
        const holiday = holidays.has(d);
        const leave = leaves.find(
          (l) =>
            l.employeeId === emp.id &&
            l.from <= d &&
            l.to >= d &&
            (l.countOffDays || (!offDay && !holiday)),
        );
        const r = dayResult({
          punches: input.punches.get(key) ?? null,
          shift: emp.shiftId ? (shifts.get(emp.shiftId) ?? null) : null,
          offDay,
          holiday,
          onLeave: Boolean(leave),
          terms,
        });
        await this.saveDay(repo, emp, d, prev ?? null, {
          ...r,
          shiftId: emp.shiftId,
          source: input.source,
          importId: input.importId,
          leaveId: leave?.id ?? null,
          adjusted: false,
          note: null,
        });
        written++;
      }
    }
    return { written, kept };
  }

  private async saveDay(
    repo: RepoContext,
    emp: Employee,
    date: string,
    prev: Day | null,
    v: ReturnType<typeof dayResult> & {
      shiftId: string | null;
      source: 'import' | 'system' | 'adjustment';
      importId: string | null;
      leaveId: string | null;
      adjusted: boolean;
      note: string | null;
    },
  ) {
    const values = {
      status: v.status,
      shiftId: v.shiftId,
      inTime: v.inTime,
      outTime: v.outTime,
      workedMinutes: v.workedMinutes,
      lateMinutes: v.lateMinutes,
      earlyMinutes: v.earlyMinutes,
      overtimeMinutes: v.overtimeMinutes,
      incomplete: v.incomplete,
      source: v.source,
      importId: v.importId,
      leaveId: v.leaveId,
      adjusted: v.adjusted,
      note: v.note,
    };
    if (prev) {
      await repo.tx
        .update(hrAttendance)
        .set({
          ...values,
          updatedAt: new Date(),
          updatedBy: repo.userId,
          version: prev.version + 1,
        })
        .where(eq(hrAttendance.id, prev.id));
      return prev.id;
    }
    const id = newId();
    await repo.tx.insert(hrAttendance).values({
      id,
      tenantId: repo.tenantId,
      companyId: emp.companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      employeeId: emp.id,
      workDate: date,
      ...values,
    });
    return id;
  }

  // ------------------------------------------------------------------ reading

  private async days(repo: RepoContext, employeeId: string, from: string, to: string) {
    return repo.tx
      .select()
      .from(hrAttendance)
      .where(
        and(
          eq(hrAttendance.employeeId, employeeId),
          isNull(hrAttendance.deletedAt),
          gte(hrAttendance.workDate, from),
          lte(hrAttendance.workDate, to),
        ),
      )
      .orderBy(asc(hrAttendance.workDate));
  }

  /** The figures payroll uses for an employee and period (public service for P7-05). */
  async summary(repo: RepoContext, employeeId: string, from: string, to: string) {
    const { latesPerAbsent } = await this.settings(repo);
    const rows = await this.days(repo, employeeId, from, to);
    return summarize(rows, latesPerAbsent);
  }

  /** An employee's month ("YYYY-MM"): every recorded day and the summary. */
  async month(repo: RepoContext, employeeId: string, month: string) {
    const emp = await this.employee(repo, employeeId);
    const from = `${month}-01`;
    const to = monthEnd(month);
    const rows = await this.days(repo, emp.id, from, to);
    const { latesPerAbsent } = await this.settings(repo);
    return {
      employee: { id: emp.id, code: emp.code, name: emp.fullName },
      month,
      from,
      to,
      days: rows.map((d) => ({
        date: d.workDate,
        status: d.status as AttendanceStatus,
        inTime: hhmm(d.inTime),
        outTime: hhmm(d.outTime),
        workedMinutes: d.workedMinutes,
        lateMinutes: d.lateMinutes,
        earlyMinutes: d.earlyMinutes,
        overtimeMinutes: d.overtimeMinutes,
        incomplete: d.incomplete,
        adjusted: d.adjusted,
        source: d.source as 'import' | 'manual' | 'adjustment' | 'system',
      })),
      summary: summarize(rows, latesPerAbsent),
    };
  }

  /**
   * Days of service an employee worked in a year up to a date, for leave earned per days
   * worked: calendar days until the first recorded attendance of the year, then the days
   * recorded as present, late or half day. Null when no attendance is kept that year.
   */
  async serviceDays(repo: RepoContext, emp: Employee, year: number, asOf: string) {
    const jan1 = `${year}-01-01`;
    const start = emp.joiningDate > jan1 ? emp.joiningDate : jan1;
    let end = asOf < `${year}-12-31` ? asOf : `${year}-12-31`;
    if (emp.lastWorkingDay && emp.lastWorkingDay < end) end = emp.lastWorkingDay;
    if (end < start) return null;
    const rows = await repo.tx
      .select({ date: hrAttendance.workDate, status: hrAttendance.status })
      .from(hrAttendance)
      .where(
        and(
          eq(hrAttendance.employeeId, emp.id),
          isNull(hrAttendance.deletedAt),
          gte(hrAttendance.workDate, start),
          lte(hrAttendance.workDate, end),
        ),
      )
      .orderBy(asc(hrAttendance.workDate));
    const first = rows[0];
    if (!first) return null;
    const before = daysBetween(start, first.date);
    return before + rows.filter((r) => (WORKED_STATUSES as string[]).includes(r.status)).length;
  }

  // ------------------------------------------------------------------ entered by hand

  /**
   * A day entered by hand (no device): inside the employment, not in the future; days from an
   * import or a correction are changed only by a correction.
   */
  async checkManual(ctx: EntityHookContext) {
    if (ctx.previous && (ctx.previous['source'] !== 'manual' || ctx.previous['adjusted'] === true))
      throw rule(
        'attendance_locked',
        'This day came from the device or a correction: raise an attendance correction to change it',
      );
    const employeeId = str(valueOf(ctx, 'employee_id'));
    const date = str(valueOf(ctx, 'work_date'));
    if (!employeeId || !date) return;
    if (date > todayIn()) throw fieldError('work_date', 'future', 'Today or earlier');
    const emp = await this.employee(ctx.repo, employeeId);
    if (date < emp.joiningDate)
      throw fieldError('work_date', 'before_joining', 'On or after the joining date');
    if (emp.lastWorkingDay && date > emp.lastWorkingDay)
      throw fieldError('work_date', 'after_leaving', 'On or before the last working day');
    if (str(valueOf(ctx, 'out_time')) && !str(valueOf(ctx, 'in_time')))
      throw fieldError('in_time', 'required', 'Enter the in time too');
  }

  /** After a hand entry is saved: with times, the status and minutes by rule. */
  async recomputeManual(repo: RepoContext, id: string) {
    const [d] = await repo.tx.select().from(hrAttendance).where(eq(hrAttendance.id, id));
    if (!d) return;
    const emp = await this.employee(repo, d.employeeId);
    if (!d.inTime) {
      await repo.tx
        .update(hrAttendance)
        .set({
          shiftId: emp.shiftId,
          workedMinutes: null,
          lateMinutes: 0,
          earlyMinutes: 0,
          overtimeMinutes: 0,
          incomplete: false,
          source: 'manual',
        })
        .where(eq(hrAttendance.id, id));
      return;
    }
    const { terms, weeklyOff } = await this.settings(repo);
    const holidays = await this.deps.leave.holidaySet(repo, d.workDate, d.workDate);
    const [shift] = emp.shiftId
      ? await repo.tx.select().from(hrShifts).where(eq(hrShifts.id, emp.shiftId))
      : [];
    const r = dayResult({
      punches: { in: hhmm(d.inTime), out: hhmm(d.outTime) },
      shift: shift
        ? { start: shift.startTime, end: shift.endTime, graceMinutes: shift.graceMinutes }
        : null,
      offDay: weeklyOff.includes(weekdayOf(d.workDate)),
      holiday: holidays.has(d.workDate),
      onLeave: d.status === 'leave',
      terms,
    });
    await repo.tx
      .update(hrAttendance)
      .set({
        status: r.status,
        shiftId: emp.shiftId,
        workedMinutes: r.workedMinutes,
        lateMinutes: r.lateMinutes,
        earlyMinutes: r.earlyMinutes,
        overtimeMinutes: r.overtimeMinutes,
        incomplete: r.incomplete,
        source: 'manual',
      })
      .where(eq(hrAttendance.id, id));
  }

  // ------------------------------------------------------------------ corrections

  /** Draft rules of a correction (see the file comment). */
  async checkAdjustment(ctx: EntityHookContext) {
    const system = ctx.previous
      ? ctx.changed.find((k) => ADJUSTMENT_SYSTEM_FIELDS.includes(k))
      : ADJUSTMENT_SYSTEM_FIELDS.find(
          (k) => k !== 'status' && ctx.record[k] !== undefined && ctx.record[k] !== null,
        );
    if (system) throw fieldError(system, 'read_only', 'Worked out by the system');
    if (ctx.previous && ctx.previous['status'] !== 'draft')
      throw rule('adjustment_not_draft', 'Only a draft correction is changed');
    const employeeId = str(valueOf(ctx, 'employee_id'));
    const date = str(valueOf(ctx, 'work_date'));
    if (!employeeId || !date) return;
    const inT = str(valueOf(ctx, 'in_time'));
    const outT = str(valueOf(ctx, 'out_time'));
    const status = str(valueOf(ctx, 'new_status'));
    if (!inT && !outT && !status)
      throw fieldError('in_time', 'required', 'Enter the times, the status or both');
    if (outT && !inT) throw fieldError('in_time', 'required', 'Enter the in time too');
    if (status && !(ADJUSTABLE_STATUSES as readonly string[]).includes(status))
      throw fieldError('new_status', 'invalid', 'Present, late, half day or absent');
    if (date > todayIn()) throw fieldError('work_date', 'future', 'Today or earlier');
    const emp = await this.employee(ctx.repo, employeeId);
    if (date < emp.joiningDate)
      throw fieldError('work_date', 'before_joining', 'On or after the joining date');
    if (emp.lastWorkingDay && date > emp.lastWorkingDay)
      throw fieldError('work_date', 'after_leaving', 'On or before the last working day');
    const id = idOf(ctx);
    const [open] = await ctx.repo.tx
      .select({ id: hrAttendanceAdjustments.id, docNo: hrAttendanceAdjustments.docNo })
      .from(hrAttendanceAdjustments)
      .where(
        and(
          eq(hrAttendanceAdjustments.employeeId, employeeId),
          eq(hrAttendanceAdjustments.workDate, date),
          inArray(hrAttendanceAdjustments.status, ['draft', 'pending_approval']),
          isNull(hrAttendanceAdjustments.deletedAt),
        ),
      )
      .limit(2);
    if (open && open.id !== id)
      throw rule(
        'open_adjustment',
        `${open.docNo ?? 'Another correction'} for this day is still open`,
        'work_date',
      );
  }

  beforeDeleteAdjustment(ctx: EntityHookContext) {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule('adjustment_not_draft', 'Only a draft correction is deleted: cancel it instead');
  }

  private async adjustment(repo: RepoContext, id: string) {
    const [a] = await repo.tx
      .select()
      .from(hrAttendanceAdjustments)
      .where(and(eq(hrAttendanceAdjustments.id, id), isNull(hrAttendanceAdjustments.deletedAt)))
      .for('update');
    if (!a) throw notFound('Attendance correction');
    return a;
  }

  /** Approved (workflow `hr_attendance_adjustment`): the day is rewritten and kept from imports. */
  async onApproveAdjustment(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const a = await this.adjustment(repo, ctx.recordId);
    if (a.appliedOn)
      throw rule('already_applied', `${a.docNo ?? 'The correction'} is applied already`);
    const emp = await this.employee(repo, a.employeeId);
    const [prev] = await repo.tx
      .select()
      .from(hrAttendance)
      .where(
        and(
          eq(hrAttendance.employeeId, emp.id),
          eq(hrAttendance.workDate, a.workDate),
          isNull(hrAttendance.deletedAt),
        ),
      )
      .for('update');
    const { terms, weeklyOff } = await this.settings(repo);
    const holidays = await this.deps.leave.holidaySet(repo, a.workDate, a.workDate);
    const [shift] = emp.shiftId
      ? await repo.tx.select().from(hrShifts).where(eq(hrShifts.id, emp.shiftId))
      : [];
    const punches: Punch | null = a.inTime
      ? { in: hhmm(a.inTime), out: hhmm(a.outTime) }
      : prev?.inTime
        ? { in: hhmm(prev.inTime), out: hhmm(prev.outTime) }
        : null;
    const r = dayResult({
      punches,
      shift: shift
        ? { start: shift.startTime, end: shift.endTime, graceMinutes: shift.graceMinutes }
        : null,
      offDay: weeklyOff.includes(weekdayOf(a.workDate)),
      holiday: holidays.has(a.workDate),
      onLeave: false,
      terms,
    });
    const status = (a.newStatus as typeof r.status | null) ?? r.status;
    await this.saveDay(repo, emp, a.workDate, prev ?? null, {
      ...r,
      status,
      shiftId: emp.shiftId,
      source: 'adjustment',
      importId: null,
      leaveId: null,
      adjusted: true,
      note: `${a.docNo ?? ''} ${a.reason}`.trim().slice(0, 500),
    });
    await repo.tx
      .update(hrAttendanceAdjustments)
      .set({ appliedOn: todayIn() })
      .where(eq(hrAttendanceAdjustments.id, a.id));
    await audit(
      repo,
      'update',
      ATTENDANCE_ENTITY,
      prev?.id ?? a.id,
      { date: a.workDate, status, inTime: r.inTime, outTime: r.outTime, adjustment: a.docNo },
      prev ? { status: prev.status, inTime: prev.inTime, outTime: prev.outTime } : null,
    );
  }

  /** Cancelled before approval (a reason); an approved correction stays on record. */
  async onCancelAdjustment(ctx: TransitionHookContext) {
    const a = await this.adjustment(ctx.repo, ctx.recordId);
    if (a.appliedOn)
      throw rule(
        'already_applied',
        'An approved correction stays: raise a new one to change the day',
      );
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why it is cancelled');
    await ctx.repo.tx
      .update(hrAttendanceAdjustments)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrAttendanceAdjustments.id, a.id));
  }
}
