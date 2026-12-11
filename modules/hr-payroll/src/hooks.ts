// Coded hooks the generic engine calls for HR entities (`/e/:entity`, P7-01, P7-02):
//   - departments: the parent is another department and no loop forms; one in use (employees,
//     sub-departments) is not deleted; designations, grades and shifts in use are not deleted;
//   - employees: the ID from the series when left empty, the linked party, job fields changed
//     only through lifecycle events, a reporting manager without loops (employee-service.ts);
//   - lifecycle events: draft rules, applied on approval (workflow `hr_employee_event`);
//   - leave types in use keep their accrual and aren't deleted; holidays are unique per date;
//   - leave applications: draft rules, the days they take, approval uses the balance and
//     cancelling gives it back (workflow `hr_leave`, leave-service.ts);
//   - attendance days entered by hand are checked and worked out; days from the device or a
//     correction change only through an attendance correction (workflow
//     `hr_attendance_adjustment`, attendance-service.ts, P7-03);
//   - salary components in use keep their kind and role; structures are checked as a whole;
//     employees' salaries are broken down on save and take effect on approval (workflow
//     `hr_employee_salary`); an approved increment event makes the next salary, and once an
//     employee's pay comes from a salary their gross isn't edited by hand (salary-service.ts,
//     P7-04);
//   - payroll runs change only through their screen and workflow; staff loans are checked and
//     paid out on approval; anything that changes a computed draft run's inputs (an employee,
//     approved events, salaries, leave, attendance) marks it "recompute needed"
//     (payroll-service.ts, P7-05).
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

import {
  ADJUSTMENT_ENTITY,
  ATTENDANCE_ENTITY,
  type AttendanceService,
} from './attendance-service.js';
import { EMPLOYEE_ENTITY, type EmployeeService, EVENT_ENTITY } from './employee-service.js';
import { LEAVE_ENTITY, LEAVE_TYPE_ENTITY, type LeaveService } from './leave-service.js';
import { PAYROLL_ENTITIES, type PayrollService } from './payroll-service.js';
import { SALARY_ENTITIES, type SalaryService } from './salary-service.js';
import {
  hrDepartments,
  hrEmployees,
  hrEmployeeSalaries,
  hrLeaveBalances,
  hrLeaves,
} from './schema.js';
import {
  type EntityHookContext,
  type EntityHookSet,
  fieldError,
  idOf,
  rule,
  str,
  type TransitionHookContext,
  valueOf,
} from './shared.js';

export const HOOK_KEYS = {
  department: 'hr_payroll.department',
  designation: 'hr_payroll.designation',
  grade: 'hr_payroll.grade',
  shift: 'hr_payroll.shift',
  employee: EMPLOYEE_ENTITY,
  event: EVENT_ENTITY,
  leaveType: LEAVE_TYPE_ENTITY,
  leave: LEAVE_ENTITY,
  attendance: ATTENDANCE_ENTITY,
  attendanceAdjustment: ADJUSTMENT_ENTITY,
  salaryComponent: SALARY_ENTITIES.component,
  salaryStructure: SALARY_ENTITIES.structure,
  salary: SALARY_ENTITIES.salary,
  payrollRun: PAYROLL_ENTITIES.run,
  loan: PAYROLL_ENTITIES.loan,
} as const;

/** Workflow service hooks. */
export const WORKFLOW_HOOKS = {
  eventApprove: 'hr.event.apply',
  eventCancel: 'hr.event.cancel',
  leaveApprove: 'hr.leave.approve_days',
  leaveCancel: 'hr.leave.cancel',
  adjustmentApprove: 'hr.attendance_adjustment.apply',
  adjustmentCancel: 'hr.attendance_adjustment.cancel',
  salaryApprove: 'hr.salary.apply',
  salaryCancel: 'hr.salary.cancel',
  payrollApprove: 'hr.payroll_run.approve_run',
  payrollReopen: 'hr.payroll_run.reopen',
  payrollPost: 'hr.payroll_run.post_run',
  payrollPay: 'hr.payroll_run.pay',
  payrollCancel: 'hr.payroll_run.cancel',
  loanApprove: 'hr.loan.pay_out',
  loanCancel: 'hr.loan.cancel',
} as const;

async function inUse(repo: RepoContext, table: PgTable, column: PgColumn, id: string) {
  const deleted = (table as unknown as { deletedAt: PgColumn }).deletedAt;
  const [row] = await repo.tx
    .select({ id: column })
    .from(table)
    .where(and(eq(column, id), isNull(deleted)))
    .limit(1);
  return Boolean(row);
}

/** Not deleted while employees refer to it. */
const usedByEmployees = (column: PgColumn, what: string): EntityHookSet => ({
  async beforeDelete(ctx) {
    const id = idOf(ctx);
    if (id && (await inUse(ctx.repo, hrEmployees, column, id)))
      throw rule('in_use', `Employees are on this ${what}: make it inactive instead`);
  },
});

export function hrHooks(
  employees: EmployeeService,
  leave: LeaveService,
  attendance: AttendanceService,
  salaries: SalaryService,
  payroll?: PayrollService,
): {
  entityHooks: Record<string, EntityHookSet>;
  workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>>;
} {
  /** A computed draft payroll run whose inputs changed needs recomputing. */
  const stale = async (repo: RepoContext) => {
    await payroll?.markStale(repo);
  };

  const department: EntityHookSet = {
    async beforeCreate(ctx) {
      await checkParent(ctx);
    },
    async beforeUpdate(ctx) {
      if (ctx.changed.includes('parent_id')) await checkParent(ctx);
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (!id) return;
      if (await inUse(ctx.repo, hrEmployees, hrEmployees.departmentId, id))
        throw rule('in_use', 'Employees are in this department: make it inactive instead');
      if (await inUse(ctx.repo, hrDepartments, hrDepartments.parentId, id))
        throw rule('in_use', 'Other departments are under this one');
    },
  };

  /** The parent is another live department and the tree has no loop. */
  async function checkParent(ctx: EntityHookContext) {
    const parent = str(valueOf(ctx, 'parent_id'));
    if (!parent) return;
    const self = idOf(ctx);
    let cursor: string | null = parent;
    for (let depth = 0; cursor && depth < 50; depth++) {
      if (cursor === self)
        throw fieldError(
          'parent_id',
          'loop',
          'A department can’t be under itself or its own sub-department',
        );
      const [d] = await ctx.repo.tx
        .select({ parent: hrDepartments.parentId })
        .from(hrDepartments)
        .where(and(eq(hrDepartments.id, cursor), isNull(hrDepartments.deletedAt)));
      if (!d) throw fieldError('parent_id', 'not_found', 'Choose a department of this company');
      cursor = d.parent;
    }
  }

  const employee: EntityHookSet = {
    beforeCreate: (ctx) => employees.beforeCreateEmployee(ctx),
    afterCreate: (ctx) => employees.afterCreateEmployee(ctx),
    async beforeUpdate(ctx) {
      const id = idOf(ctx);
      if (ctx.changed.includes('gross_salary') && id && (await salaries.hasSalary(ctx.repo, id)))
        throw fieldError(
          'gross_salary',
          'salary_by_assignment',
          'Pay comes from the employee’s salary: assign a new salary or record an increment',
        );
      await employees.beforeUpdateEmployee(ctx);
    },
    async afterUpdate(ctx) {
      await employees.afterUpdateEmployee(ctx);
      await stale(ctx.repo);
    },
    beforeDelete: (ctx) => employees.beforeDeleteEmployee(ctx),
  };

  const event: EntityHookSet = {
    beforeCreate: (ctx) => employees.checkEvent(ctx),
    beforeUpdate: (ctx) => employees.checkEvent(ctx),
    beforeDelete: (ctx) => employees.beforeDeleteEvent(ctx),
  };

  const leaveType: EntityHookSet = {
    async beforeUpdate(ctx) {
      const id = idOf(ctx);
      const terms = ['accrual', 'days_per_leave_day', 'count_off_days'].find((k) =>
        ctx.changed.includes(k),
      );
      if (terms && id && (await inUse(ctx.repo, hrLeaves, hrLeaves.leaveTypeId, id)))
        throw rule(
          'leave_type_in_use',
          'Leave of this type is on record: its accrual and counting stay as they are',
          terms,
        );
      const accrual = valueOf(ctx, 'accrual');
      const per = valueOf(ctx, 'days_per_leave_day');
      if (accrual === 'per_days_worked' && !(typeof per === 'number' && per > 0))
        throw fieldError('days_per_leave_day', 'required', 'Days of service for one day of leave');
    },
    beforeCreate(ctx) {
      const per = ctx.record['days_per_leave_day'];
      if (ctx.record['accrual'] === 'per_days_worked' && !(typeof per === 'number' && per > 0))
        throw fieldError('days_per_leave_day', 'required', 'Days of service for one day of leave');
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (
        id &&
        ((await inUse(ctx.repo, hrLeaves, hrLeaves.leaveTypeId, id)) ||
          (await inUse(ctx.repo, hrLeaveBalances, hrLeaveBalances.leaveTypeId, id)))
      )
        throw rule(
          'leave_type_in_use',
          'Leave of this type is on record: make it inactive instead',
        );
    },
  };

  const leaveHooks: EntityHookSet = {
    beforeCreate: (ctx) => leave.checkLeave(ctx),
    beforeUpdate: (ctx) => leave.checkLeave(ctx),
    beforeDelete: (ctx) => leave.beforeDeleteLeave(ctx),
    async afterCreate(ctx) {
      const id = str(ctx.record['id']);
      if (id) await leave.recomputeDays(ctx.repo, id);
    },
    async afterUpdate(ctx) {
      const id = idOf(ctx);
      if (id) await leave.recomputeDays(ctx.repo, id);
    },
  };

  const attendanceDay: EntityHookSet = {
    beforeCreate: (ctx) => attendance.checkManual(ctx),
    beforeUpdate: (ctx) => attendance.checkManual(ctx),
    beforeDelete(ctx) {
      if (ctx.previous?.['source'] !== 'manual' || ctx.previous['adjusted'] === true)
        throw rule(
          'attendance_locked',
          'This day came from the device or a correction: raise an attendance correction to change it',
        );
    },
    async afterCreate(ctx) {
      const id = str(ctx.record['id']);
      if (id) await attendance.recomputeManual(ctx.repo, id);
      await stale(ctx.repo);
    },
    async afterUpdate(ctx) {
      const id = idOf(ctx);
      if (id) await attendance.recomputeManual(ctx.repo, id);
      await stale(ctx.repo);
    },
  };

  const adjustment: EntityHookSet = {
    beforeCreate: (ctx) => attendance.checkAdjustment(ctx),
    beforeUpdate: (ctx) => attendance.checkAdjustment(ctx),
    beforeDelete: (ctx) => attendance.beforeDeleteAdjustment(ctx),
  };

  const salaryComponent: EntityHookSet = {
    beforeCreate: (ctx) => salaries.checkComponent(ctx),
    async beforeUpdate(ctx) {
      const id = idOf(ctx);
      const locked = ['kind', 'role'].find((k) => ctx.changed.includes(k));
      if (locked && id && (await salaries.componentInUse(ctx.repo, id)))
        throw rule(
          'component_in_use',
          'Structures or salaries use this component: its kind and role stay as they are',
          locked,
        );
      salaries.checkComponent(ctx);
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (id && (await salaries.componentInUse(ctx.repo, id)))
        throw rule(
          'component_in_use',
          'Structures or salaries use this component: make it inactive instead',
        );
    },
  };

  const salaryStructure: EntityHookSet = {
    async afterCreate(ctx) {
      const id = str(ctx.record['id']);
      if (id) await salaries.checkStructureLines(ctx.repo, id);
    },
    async afterUpdate(ctx) {
      const id = idOf(ctx);
      if (id) await salaries.checkStructureLines(ctx.repo, id);
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (id && (await inUse(ctx.repo, hrEmployeeSalaries, hrEmployeeSalaries.structureId, id)))
        throw rule('structure_in_use', 'Salaries use this structure: make it inactive instead');
    },
  };

  const salary: EntityHookSet = {
    beforeCreate: (ctx) => salaries.checkSalary(ctx),
    beforeUpdate: (ctx) => salaries.checkSalary(ctx),
    beforeDelete: (ctx) => salaries.beforeDeleteSalary(ctx),
    async afterCreate(ctx) {
      const id = str(ctx.record['id']);
      if (id) await salaries.afterSaveSalary(ctx.repo, id);
    },
    async afterUpdate(ctx) {
      const id = idOf(ctx);
      if (id) await salaries.afterSaveSalary(ctx.repo, id);
    },
  };

  const payrollRun: EntityHookSet = {
    beforeCreate: (ctx) => payroll?.checkRun(ctx),
    beforeUpdate: (ctx) => payroll?.checkRun(ctx),
    beforeDelete() {
      throw rule('run_not_deleted', 'A payroll run is cancelled, not deleted');
    },
  };
  const loan: EntityHookSet = {
    beforeCreate: (ctx) => payroll?.checkLoan(ctx),
    beforeUpdate: (ctx) => payroll?.checkLoan(ctx),
    beforeDelete: (ctx) => payroll?.beforeDeleteLoan(ctx),
  };
  const need = () => {
    if (!payroll) throw rule('no_payroll', 'Payroll is not available');
    return payroll;
  };

  return {
    entityHooks: {
      [HOOK_KEYS.department]: department,
      [HOOK_KEYS.designation]: usedByEmployees(hrEmployees.designationId, 'designation'),
      [HOOK_KEYS.grade]: usedByEmployees(hrEmployees.gradeId, 'grade'),
      [HOOK_KEYS.shift]: usedByEmployees(hrEmployees.shiftId, 'shift'),
      [HOOK_KEYS.employee]: employee,
      [HOOK_KEYS.event]: event,
      [HOOK_KEYS.leaveType]: leaveType,
      [HOOK_KEYS.leave]: leaveHooks,
      [HOOK_KEYS.attendance]: attendanceDay,
      [HOOK_KEYS.attendanceAdjustment]: adjustment,
      [HOOK_KEYS.salaryComponent]: salaryComponent,
      [HOOK_KEYS.salaryStructure]: salaryStructure,
      [HOOK_KEYS.salary]: salary,
      [HOOK_KEYS.payrollRun]: payrollRun,
      [HOOK_KEYS.loan]: loan,
    },
    workflowHooks: {
      async [WORKFLOW_HOOKS.eventApprove](ctx) {
        await employees.onApprove(ctx);
        await salaries.applyIncrement(ctx.repo, ctx.recordId);
        await stale(ctx.repo);
      },
      [WORKFLOW_HOOKS.eventCancel]: (ctx) => employees.onCancel(ctx),
      async [WORKFLOW_HOOKS.leaveApprove](ctx) {
        await leave.onApprove(ctx);
        await stale(ctx.repo);
      },
      async [WORKFLOW_HOOKS.leaveCancel](ctx) {
        await leave.onCancel(ctx);
        await stale(ctx.repo);
      },
      async [WORKFLOW_HOOKS.adjustmentApprove](ctx) {
        await attendance.onApproveAdjustment(ctx);
        await stale(ctx.repo);
      },
      [WORKFLOW_HOOKS.adjustmentCancel]: (ctx) => attendance.onCancelAdjustment(ctx),
      async [WORKFLOW_HOOKS.salaryApprove](ctx) {
        await salaries.onApprove(ctx);
        await stale(ctx.repo);
      },
      [WORKFLOW_HOOKS.salaryCancel]: (ctx) => salaries.onCancel(ctx),
      [WORKFLOW_HOOKS.payrollApprove]: (ctx) => need().onApprove(ctx),
      [WORKFLOW_HOOKS.payrollReopen]: (ctx) => need().onReopen(ctx),
      [WORKFLOW_HOOKS.payrollPost]: (ctx) => need().onPost(ctx),
      [WORKFLOW_HOOKS.payrollPay]: (ctx) => need().onPay(ctx),
      [WORKFLOW_HOOKS.payrollCancel]: (ctx) => need().onCancel(ctx),
      [WORKFLOW_HOOKS.loanApprove]: (ctx) => need().onApproveLoan(ctx),
      [WORKFLOW_HOOKS.loanCancel]: (ctx) => need().onCancelLoan(ctx),
    },
  };
}
