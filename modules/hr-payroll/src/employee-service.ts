// Employees and their lifecycle (P7-01; 08-MODULES/hr-payroll.md "HR"):
//   - every employee gets a party of type employee (code EMP-000001) so salaries payable, staff
//     advances and loans can be kept per person in accounting's sub-ledgers; the employee ID is
//     typed in or numbered from the `hr.employee` series when left empty;
//   - once created, the job fields (department, designation, grade, posting) and the employment
//     status change only through lifecycle events — confirmation, promotion, transfer, increment,
//     separation — each a document that is submitted and approved (`hr.event.approve`, never by
//     the person who submitted it). Approval snapshots what the employee had ("from") and applies
//     the change; a separated employee takes no further events;
//   - the service record ("history") lists the events with what changed.
import { AppError, Decimal, todayIn } from '@nexus/contracts';
import type { RepoContext, Transaction } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, ne } from 'drizzle-orm';

import {
  hrDepartments,
  hrDesignations,
  hrEmployeeEvents,
  hrEmployees,
  hrGrades,
  hrLeaves,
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

export const EMPLOYEE_ENTITY = 'hr_payroll.employee';
export const EVENT_ENTITY = 'hr_payroll.employee_event';
export const HR_DOC_TYPES = {
  employee: 'hr.employee',
  event: 'hr.event',
  leave: 'hr.leave',
  attendanceAdjustment: 'hr.attendance_adjustment',
  salary: 'hr.salary',
  loan: 'hr.loan',
} as const;
export const EVENT_TYPES = [
  'confirmation',
  'promotion',
  'transfer',
  'increment',
  'separation',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Employee fields only lifecycle events change once the employee exists. */
export const EVENT_MANAGED_FIELDS = [
  'department_id',
  'designation_id',
  'grade_id',
  'cost_center_id',
  'status',
  'confirmation_date',
  'last_working_day',
  'separation_reason',
] as const;
/** Fields the service keeps on an event (snapshot of what the employee had, approval). */
export const EVENT_SYSTEM_FIELDS = [
  'status',
  'from_department_id',
  'from_designation_id',
  'from_grade_id',
  'from_cost_center_id',
  'from_gross',
  'applied_on',
  'cancelled_on',
  'cancel_reason',
];

export interface PartyPort {
  createParty(
    repo: RepoContext,
    input: {
      name: string;
      nameBn?: string | null;
      partyType: 'employee';
      phone?: string | null;
      email?: string | null;
      nid?: string | null;
    },
  ): Promise<{ id: string; code: string }>;
  updateContact(
    repo: RepoContext,
    partyId: string,
    input: { phone?: string | null; email?: string | null },
  ): Promise<unknown>;
  /** A live cost centre of the company (postings), or null. */
  costCenter(
    repo: RepoContext,
    id: string,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null } | null>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

type EmployeeRow = typeof hrEmployees.$inferSelect;
type EventRow = typeof hrEmployeeEvents.$inferSelect;

export interface HistoryEntry {
  id: string | null;
  docNo: string | null;
  type: EventType | 'joined';
  status: string;
  effectiveDate: string;
  reason: string | null;
  changes: { field: string; from: string | null; to: string | null }[];
}

export class EmployeeService {
  constructor(private readonly deps: { parties: PartyPort; numbering?: NumberIssuer }) {}

  async employee(repo: RepoContext, id: string, lock = false): Promise<EmployeeRow> {
    const q = repo.tx
      .select()
      .from(hrEmployees)
      .where(and(eq(hrEmployees.id, id), isNull(hrEmployees.deletedAt)));
    const [e] = lock ? await q.for('update') : await q;
    if (!e) throw notFound('Employee');
    return e;
  }

  // ------------------------------------------------------------------ employee hooks

  /** Before an employee is created: the ID from the series when empty, a valid manager. */
  async beforeCreateEmployee(ctx: EntityHookContext) {
    if (!str(ctx.record['code'])) {
      if (!this.deps.numbering) throw fieldError('code', 'required', 'Enter the employee ID');
      try {
        const { number } = await this.deps.numbering.next(ctx.repo.tx, {
          companyId: companyOf(ctx.repo),
          docType: HR_DOC_TYPES.employee,
        });
        ctx.record['code'] = number;
      } catch (e) {
        if (e instanceof AppError && e.details?.some((d) => d.code === 'no_number_series'))
          throw fieldError(
            'code',
            'required',
            'Enter the employee ID, or set up a number series for employees',
          );
        throw e;
      }
    }
    for (const k of ['status', 'last_working_day', 'separation_reason', 'party_id'])
      if (
        k !== 'status' ? ctx.record[k] != null : ctx.record[k] != null && ctx.record[k] !== 'active'
      )
        throw fieldError(k, 'read_only', 'Set by lifecycle events');
    await this.checkManager(ctx);
    this.checkDates(ctx);
  }

  async beforeUpdateEmployee(ctx: EntityHookContext) {
    const locked = ctx.changed.find((k) =>
      [...EVENT_MANAGED_FIELDS, 'party_id'].includes(k as (typeof EVENT_MANAGED_FIELDS)[number]),
    );
    if (locked)
      throw fieldError(
        locked,
        'read_only',
        locked === 'party_id'
          ? 'The employee’s party is linked once'
          : 'Changed through a lifecycle event (promotion, transfer, confirmation, separation)',
      );
    if (ctx.changed.includes('reporting_manager_id')) await this.checkManager(ctx);
    this.checkDates(ctx);
  }

  async beforeDeleteEmployee(ctx: EntityHookContext) {
    const id = idOf(ctx);
    if (!id) return;
    const [ev] = await ctx.repo.tx
      .select({ id: hrEmployeeEvents.id })
      .from(hrEmployeeEvents)
      .where(and(eq(hrEmployeeEvents.employeeId, id), isNull(hrEmployeeEvents.deletedAt)))
      .limit(1);
    const [lv] = await ctx.repo.tx
      .select({ id: hrLeaves.id })
      .from(hrLeaves)
      .where(and(eq(hrLeaves.employeeId, id), isNull(hrLeaves.deletedAt)))
      .limit(1);
    if (ev || lv)
      throw rule(
        'employee_in_use',
        'This employee has events or leave on record: separate them instead of deleting',
      );
  }

  /** After create: the employee's party (sub-ledgers), linked once. */
  async afterCreateEmployee(ctx: EntityHookContext) {
    const id = str(ctx.record['id']);
    if (!id) return;
    const party = await this.deps.parties.createParty(ctx.repo, {
      name: String(ctx.record['full_name']),
      nameBn: str(ctx.record['full_name_bn']),
      partyType: 'employee',
      phone: str(ctx.record['phone']),
      email: str(ctx.record['email']),
      nid: str(ctx.record['nid']),
    });
    await ctx.repo.tx.update(hrEmployees).set({ partyId: party.id }).where(eq(hrEmployees.id, id));
  }

  /** Phone and e-mail follow onto the party. */
  async afterUpdateEmployee(ctx: EntityHookContext) {
    if (!ctx.changed.includes('phone') && !ctx.changed.includes('email')) return;
    const partyId = str(ctx.previous?.['party_id']);
    if (!partyId) return;
    await this.deps.parties.updateContact(ctx.repo, partyId, {
      ...(ctx.changed.includes('phone') ? { phone: str(ctx.record['phone']) } : {}),
      ...(ctx.changed.includes('email') ? { email: str(ctx.record['email']) } : {}),
    });
  }

  private checkDates(ctx: EntityHookContext) {
    const joined = str(valueOf(ctx, 'joining_date'));
    const confirmed = str(valueOf(ctx, 'confirmation_date'));
    const dob = str(valueOf(ctx, 'dob'));
    if (joined && confirmed && confirmed < joined)
      throw fieldError('confirmation_date', 'before_joining', 'On or after the joining date');
    if (joined && dob && dob >= joined)
      throw fieldError('dob', 'after_joining', 'Before the joining date');
  }

  /** The reporting manager is another live employee of the company, and no loop forms. */
  private async checkManager(ctx: EntityHookContext) {
    const manager = str(valueOf(ctx, 'reporting_manager_id'));
    if (!manager) return;
    const self = idOf(ctx);
    if (manager === self)
      throw fieldError('reporting_manager_id', 'self', 'Someone other than this employee');
    let cursor: string | null = manager;
    for (let depth = 0; cursor && depth < 50; depth++) {
      const [m] = await ctx.repo.tx
        .select({ id: hrEmployees.id, next: hrEmployees.reportingManagerId })
        .from(hrEmployees)
        .where(and(eq(hrEmployees.id, cursor), isNull(hrEmployees.deletedAt)));
      if (!m)
        throw fieldError('reporting_manager_id', 'not_found', 'Choose an employee of this company');
      if (self && m.next === self)
        throw fieldError(
          'reporting_manager_id',
          'manager_loop',
          'This employee already manages that person (directly or through others)',
        );
      cursor = m.next;
    }
  }

  // ------------------------------------------------------------------ lifecycle events

  /** Draft rules of an event: what each type needs, a live employee, dates. */
  async checkEvent(ctx: EntityHookContext) {
    const system = ctx.previous
      ? ctx.changed.find((k) => EVENT_SYSTEM_FIELDS.includes(k))
      : EVENT_SYSTEM_FIELDS.find(
          (k) => k !== 'status' && ctx.record[k] !== undefined && ctx.record[k] !== null,
        );
    if (system) throw fieldError(system, 'read_only', 'Taken from the employee when approved');
    if (ctx.previous && ctx.previous['status'] !== 'draft')
      throw rule('event_not_draft', 'Only a draft event is changed');
    const employeeId = str(valueOf(ctx, 'employee_id'));
    if (!employeeId) return;
    const emp = await this.employee(ctx.repo, employeeId);
    this.checkEventFor(emp, {
      type: valueOf(ctx, 'event_type') as EventType,
      effectiveDate: str(valueOf(ctx, 'effective_date')),
      toDepartmentId: str(valueOf(ctx, 'to_department_id')),
      toDesignationId: str(valueOf(ctx, 'to_designation_id')),
      toGradeId: str(valueOf(ctx, 'to_grade_id')),
      toCostCenterId: str(valueOf(ctx, 'to_cost_center_id')),
      newGross: str(valueOf(ctx, 'new_gross')),
      separationKind: str(valueOf(ctx, 'separation_kind')),
      lastWorkingDay: str(valueOf(ctx, 'last_working_day')),
    });
  }

  beforeDeleteEvent(ctx: EntityHookContext) {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule('event_not_draft', 'Only a draft event is deleted');
  }

  private checkEventFor(
    emp: EmployeeRow,
    e: {
      type: EventType;
      effectiveDate: string | null;
      toDepartmentId: string | null;
      toDesignationId: string | null;
      toGradeId: string | null;
      toCostCenterId: string | null;
      newGross: string | null;
      separationKind: string | null;
      lastWorkingDay: string | null;
    },
  ) {
    if (emp.status !== 'active')
      throw rule(
        'employee_separated',
        `${emp.code} ${emp.fullName} has left: no further events`,
        'employee_id',
      );
    if (e.effectiveDate && e.effectiveDate < emp.joiningDate)
      throw fieldError('effective_date', 'before_joining', 'On or after the joining date');
    switch (e.type) {
      case 'confirmation':
        if (emp.confirmationDate)
          throw rule('already_confirmed', `${emp.code} is confirmed already`, 'employee_id');
        break;
      case 'promotion':
        if (!e.toDesignationId && !e.toGradeId)
          throw fieldError('to_designation_id', 'required', 'Choose the new designation or grade');
        if (
          (e.toDesignationId ?? emp.designationId) === emp.designationId &&
          (e.toGradeId ?? emp.gradeId) === emp.gradeId
        )
          throw fieldError(
            'to_designation_id',
            'no_change',
            'Already the employee’s designation and grade',
          );
        break;
      case 'transfer':
        if (!e.toDepartmentId && !e.toCostCenterId)
          throw fieldError('to_department_id', 'required', 'Choose the new department or posting');
        if (
          (e.toDepartmentId ?? emp.departmentId) === emp.departmentId &&
          (e.toCostCenterId ?? emp.costCenterId) === emp.costCenterId
        )
          throw fieldError(
            'to_department_id',
            'no_change',
            'Already the employee’s department and posting',
          );
        break;
      case 'increment':
        if (!e.newGross) throw fieldError('new_gross', 'required', 'Enter the new gross salary');
        if (emp.grossSalary && new Decimal(e.newGross).lte(emp.grossSalary))
          throw fieldError(
            'new_gross',
            'not_an_increase',
            `More than the present gross (${emp.grossSalary})`,
          );
        break;
      case 'separation':
        if (!e.separationKind)
          throw fieldError('separation_kind', 'required', 'Resigned or terminated');
        if (!e.lastWorkingDay)
          throw fieldError('last_working_day', 'required', 'Enter the last working day');
        if (e.lastWorkingDay < emp.joiningDate)
          throw fieldError('last_working_day', 'before_joining', 'On or after the joining date');
        break;
      default:
        throw fieldError('event_type', 'invalid', 'Choose the kind of event');
    }
  }

  private async event(repo: RepoContext, id: string): Promise<EventRow> {
    const [e] = await repo.tx
      .select()
      .from(hrEmployeeEvents)
      .where(and(eq(hrEmployeeEvents.id, id), isNull(hrEmployeeEvents.deletedAt)))
      .for('update');
    if (!e) throw notFound('Event');
    return e;
  }

  /**
   * Approved (workflow `hr_employee_event`, transition submit after its approval): what the
   * employee has now is kept on the event ("from") and the change is applied.
   */
  async onApprove(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const ev = await this.event(repo, ctx.recordId);
    if (ev.appliedOn)
      throw rule('already_applied', `${ev.docNo ?? 'The event'} is applied already`);
    const emp = await this.employee(repo, ev.employeeId, true);
    this.checkEventFor(emp, {
      type: ev.eventType as EventType,
      effectiveDate: ev.effectiveDate,
      toDepartmentId: ev.toDepartmentId,
      toDesignationId: ev.toDesignationId,
      toGradeId: ev.toGradeId,
      toCostCenterId: ev.toCostCenterId,
      newGross: ev.newGross,
      separationKind: ev.separationKind,
      lastWorkingDay: ev.lastWorkingDay,
    });
    const today = todayIn();
    const change: Partial<typeof hrEmployees.$inferInsert> = {};
    switch (ev.eventType as EventType) {
      case 'confirmation':
        change.confirmationDate = ev.effectiveDate;
        if (emp.employmentType === 'probation') change.employmentType = 'permanent';
        break;
      case 'promotion':
        if (ev.toDesignationId) change.designationId = ev.toDesignationId;
        if (ev.toGradeId) change.gradeId = ev.toGradeId;
        break;
      case 'transfer':
        if (ev.toDepartmentId) change.departmentId = ev.toDepartmentId;
        if (ev.toCostCenterId) change.costCenterId = ev.toCostCenterId;
        break;
      case 'increment':
        change.grossSalary = ev.newGross;
        break;
      case 'separation':
        change.status = ev.separationKind!;
        change.lastWorkingDay = ev.lastWorkingDay;
        change.separationReason = ev.reason;
        break;
    }
    await repo.tx
      .update(hrEmployeeEvents)
      .set({
        fromDepartmentId: emp.departmentId,
        fromDesignationId: emp.designationId,
        fromGradeId: emp.gradeId,
        fromCostCenterId: emp.costCenterId,
        fromGross: emp.grossSalary,
        appliedOn: today,
      })
      .where(eq(hrEmployeeEvents.id, ev.id));
    const before = Object.fromEntries(
      Object.keys(change).map((k) => [k, emp[k as keyof EmployeeRow] ?? null]),
    );
    await repo.tx
      .update(hrEmployees)
      .set({ ...change, updatedAt: new Date(), updatedBy: repo.userId, version: emp.version + 1 })
      .where(eq(hrEmployees.id, emp.id));
    await audit(repo, 'update', EMPLOYEE_ENTITY, emp.id, { ...change, event: ev.docNo }, before);
  }

  /** Cancelled before approval (a reason). */
  async onCancel(ctx: TransitionHookContext) {
    const ev = await this.event(ctx.repo, ctx.recordId);
    if (ev.appliedOn) throw rule('already_applied', 'An approved event stays on record');
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why it is cancelled');
    await ctx.repo.tx
      .update(hrEmployeeEvents)
      .set({ cancelledOn: todayIn(), cancelReason: reason })
      .where(eq(hrEmployeeEvents.id, ev.id));
  }

  // ------------------------------------------------------------------ service record

  /** The employee's service record: joining, then every live event, latest first. */
  async history(
    repo: RepoContext,
    employeeId: string,
  ): Promise<{
    employee: { id: string; code: string; name: string; status: string };
    entries: HistoryEntry[];
  }> {
    const emp = await this.employee(repo, employeeId);
    const events = await repo.tx
      .select()
      .from(hrEmployeeEvents)
      .where(
        and(
          eq(hrEmployeeEvents.employeeId, employeeId),
          isNull(hrEmployeeEvents.deletedAt),
          ne(hrEmployeeEvents.status, 'cancelled'),
        ),
      )
      .orderBy(desc(hrEmployeeEvents.effectiveDate), desc(hrEmployeeEvents.createdAt));
    const ids = (pick: (e: EventRow) => (string | null)[]) => [
      ...new Set(events.flatMap(pick).filter((v): v is string => Boolean(v))),
    ];
    // Names of what changed; a pending event shows what the employee has now as "from".
    const [deps, desigs, grades, ccs] = await Promise.all([
      this.names(
        repo,
        hrDepartments,
        ids((e) => [e.fromDepartmentId, e.toDepartmentId, emp.departmentId]),
      ),
      this.names(
        repo,
        hrDesignations,
        ids((e) => [e.fromDesignationId, e.toDesignationId, emp.designationId]),
      ),
      this.names(
        repo,
        hrGrades,
        ids((e) => [e.fromGradeId, e.toGradeId, emp.gradeId]),
      ),
      this.costCentres(
        repo,
        ids((e) => [e.fromCostCenterId, e.toCostCenterId, emp.costCenterId]),
      ),
    ]);
    const pair = (
      field: string,
      map: Map<string, string>,
      from: string | null,
      to: string | null,
      current: string | null,
    ) =>
      to ? [{ field, from: map.get(from ?? current ?? '') ?? null, to: map.get(to) ?? null }] : [];
    const entries: HistoryEntry[] = events.map((e) => {
      const pending = !e.appliedOn;
      const changes: HistoryEntry['changes'] = [];
      switch (e.eventType as EventType) {
        case 'promotion':
          changes.push(
            ...pair(
              'designation',
              desigs,
              e.fromDesignationId,
              e.toDesignationId,
              pending ? emp.designationId : null,
            ),
            ...pair('grade', grades, e.fromGradeId, e.toGradeId, pending ? emp.gradeId : null),
          );
          break;
        case 'transfer':
          changes.push(
            ...pair(
              'department',
              deps,
              e.fromDepartmentId,
              e.toDepartmentId,
              pending ? emp.departmentId : null,
            ),
            ...pair(
              'posting',
              ccs,
              e.fromCostCenterId,
              e.toCostCenterId,
              pending ? emp.costCenterId : null,
            ),
          );
          break;
        case 'increment':
          changes.push({
            field: 'gross',
            from: e.fromGross ?? (pending ? emp.grossSalary : null),
            to: e.newGross,
          });
          break;
        case 'separation':
          changes.push({ field: 'lastWorkingDay', from: null, to: e.lastWorkingDay });
          break;
        case 'confirmation':
          break;
      }
      return {
        id: e.id,
        docNo: e.docNo,
        type: e.eventType as EventType,
        status: e.status,
        effectiveDate: e.effectiveDate,
        reason: e.reason,
        changes,
      };
    });
    entries.push({
      id: null,
      docNo: null,
      type: 'joined',
      status: 'approved',
      effectiveDate: emp.joiningDate,
      reason: null,
      changes: [],
    });
    return {
      employee: { id: emp.id, code: emp.code, name: emp.fullName, status: emp.status },
      entries,
    };
  }

  private async names(
    repo: RepoContext,
    table: typeof hrDepartments | typeof hrDesignations | typeof hrGrades,
    ids: string[],
  ): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const rows = await repo.tx
      .select({ id: table.id, name: table.name })
      .from(table)
      .where(inArray(table.id, ids))
      .orderBy(asc(table.name));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private async costCentres(repo: RepoContext, ids: string[]): Promise<Map<string, string>> {
    if (!ids.length) return new Map();
    const out = new Map<string, string>();
    for (const id of ids) {
      const cc = await this.deps.parties.costCenter(repo, id);
      if (cc) out.set(id, `${cc.code} · ${cc.name}`);
    }
    return out;
  }
}
