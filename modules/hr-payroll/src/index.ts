// @nexus/module-hr-payroll — HR & Payroll (hr_payroll): org structure (departments, designations,
// grades, shifts), the employee master with a linked party, lifecycle events with approval,
// holidays, leave types, balances and applications; attendance imports, corrections and the
// monthly summary; salary components, structures and employees' salaries; payroll runs, loans,
// income tax and payslips (docs/08-MODULES/hr-payroll.md). Public surface for erp-api and
// erp-worker: the services, hooks, routes, the accrual job and the payroll compute handler.
import { fileURLToPath } from 'node:url';

export {
  type AttendanceSummary,
  dayResult,
  parseDate,
  parseTime,
  suggestAttendanceMapping,
  summarize,
} from './attendance-rules.js';
export {
  ADJUSTMENT_ENTITY,
  ATTENDANCE_ENTITY,
  ATTENDANCE_SETTINGS,
  AttendanceService,
  MAX_IMPORT_DAYS,
} from './attendance-service.js';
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
export { leaveAccrualJob, type LeaveAccrualJobDeps, payrollComputeHandler } from './jobs.js';
export {
  HOLIDAY_ENTITY,
  HR_SETTINGS,
  LEAVE_ACCRUAL_JOB,
  LEAVE_ENTITY,
  LEAVE_TYPE_ENTITY,
  LeaveService,
} from './leave-service.js';
export { manifest } from './manifest.js';
export { PAYSLIP_PRINT } from './metadata-payroll.js';
export {
  annualTax,
  bankAdvice,
  bdStandardSlabs,
  computePayslip,
  monthlyTax,
  payrollJournal,
} from './payroll-rules.js';
export {
  maskAccount,
  PAYROLL_ENTITIES,
  PAYROLL_MAPPINGS,
  PAYROLL_SETTINGS,
  type PayrollAccountingPort,
  payrollComputeRequested,
  type PayrollDeps,
  PayrollService,
  type PayslipMessagePort,
} from './payroll-service.js';
export { hrRoutes, type HrRouteServices, type RouteKit, type SheetReader } from './routes.js';
export {
  accrued,
  BD_FIXED_HOLIDAYS,
  BD_LEAVE_TYPES,
  carryForward,
  leaveDays,
  WEEKLY_OFF,
  weeklyOffDays,
} from './rules.js';
export {
  bdStandardComponents,
  checkStructure,
  computeSalary,
  SalaryError,
} from './salary-rules.js';
export { SALARY_ENTITIES, SALARY_SETTINGS, SalaryService } from './salary-service.js';
export type { EntityHookContext, EntityHookSet, TransitionHookContext } from './shared.js';

/**
 * This module's migrations: departments, designations, employees, attendance, payroll runs;
 * grades, shifts, lifecycle events, holidays, leave types, balances and applications; attendance
 * imports and corrections, salary components, structures and employees' salaries; payroll run
 * payslips, adjustments, loans, tax slabs and declarations, the payroll report views.
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
