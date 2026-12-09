// @nexus/module-hr-payroll — HR & Payroll (hr_payroll): org structure (departments, designations,
// grades, shifts), the employee master with a linked party, lifecycle events with approval,
// holidays, leave types, balances and applications (docs/08-MODULES/hr-payroll.md). Public
// surface for erp-api and erp-worker: the services, hooks, routes and the accrual job.
import { fileURLToPath } from 'node:url';

export {
  EMPLOYEE_ENTITY,
  EmployeeService,
  EVENT_ENTITY,
  EVENT_TYPES,
  type EventType,
  type HistoryEntry,
  HR_DOC_TYPES,
  type NumberIssuer,
  type PartyPort,
} from './employee-service.js';
export { HOOK_KEYS, hrHooks, WORKFLOW_HOOKS } from './hooks.js';
export { leaveAccrualJob, type LeaveAccrualJobDeps } from './jobs.js';
export {
  HOLIDAY_ENTITY,
  HR_SETTINGS,
  LEAVE_ACCRUAL_JOB,
  LEAVE_ENTITY,
  LEAVE_TYPE_ENTITY,
  LeaveService,
} from './leave-service.js';
export { manifest } from './manifest.js';
export { hrRoutes, type RouteKit } from './routes.js';
export {
  accrued,
  BD_FIXED_HOLIDAYS,
  BD_LEAVE_TYPES,
  carryForward,
  leaveDays,
  WEEKLY_OFF,
  weeklyOffDays,
} from './rules.js';
export type { EntityHookContext, EntityHookSet, TransitionHookContext } from './shared.js';

/**
 * This module's migrations: departments, designations, employees, attendance, payroll runs;
 * grades, shifts, lifecycle events, holidays, leave types, balances and applications.
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
