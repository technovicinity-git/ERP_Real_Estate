// Coded hooks the generic engine calls for HR entities (`/e/:entity`, P7-01, P7-02):
//   - departments: the parent is another department and no loop forms; one in use (employees,
//     sub-departments) is not deleted; designations, grades and shifts in use are not deleted;
//   - employees: the ID from the series when left empty, the linked party, job fields changed
//     only through lifecycle events, a reporting manager without loops (employee-service.ts);
//   - lifecycle events: draft rules, applied on approval (workflow `hr_employee_event`);
//   - leave types in use keep their accrual and aren't deleted; holidays are unique per date;
//   - leave applications: draft rules, the days they take, approval uses the balance and
//     cancelling gives it back (workflow `hr_leave`, leave-service.ts).
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';

import { EMPLOYEE_ENTITY, type EmployeeService, EVENT_ENTITY } from './employee-service.js';
import { LEAVE_ENTITY, LEAVE_TYPE_ENTITY, type LeaveService } from './leave-service.js';
import { hrDepartments, hrEmployees, hrLeaveBalances, hrLeaves } from './schema.js';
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
} as const;

/** Workflow service hooks. */
export const WORKFLOW_HOOKS = {
  eventApprove: 'hr.event.apply',
  eventCancel: 'hr.event.cancel',
  leaveApprove: 'hr.leave.approve_days',
  leaveCancel: 'hr.leave.cancel',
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
): {
  entityHooks: Record<string, EntityHookSet>;
  workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>>;
} {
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
    beforeUpdate: (ctx) => employees.beforeUpdateEmployee(ctx),
    afterUpdate: (ctx) => employees.afterUpdateEmployee(ctx),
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
    },
    workflowHooks: {
      [WORKFLOW_HOOKS.eventApprove]: (ctx) => employees.onApprove(ctx),
      [WORKFLOW_HOOKS.eventCancel]: (ctx) => employees.onCancel(ctx),
      [WORKFLOW_HOOKS.leaveApprove]: (ctx) => leave.onApprove(ctx),
      [WORKFLOW_HOOKS.leaveCancel]: (ctx) => leave.onCancel(ctx),
    },
  };
}
