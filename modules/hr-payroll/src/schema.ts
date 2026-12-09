// Drizzle definitions of the HR tables the services query (P7-01, P7-02). The DDL is the module's
// own SQL migrations (0000_hr_core.sql; 0001_hr_org_leave.sql adds the organisation, the full
// employee record, lifecycle events, holidays, leave types, balances and applications); these
// must match.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  time,
  uuid,
} from 'drizzle-orm/pg-core';

const days = (name: string) => numeric(name, { precision: 6, scale: 1 });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });

export const hrDepartments = pgTable('hr_departments', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  parentId: uuid('parent_id'),
  active: boolean('active').notNull().default(true),
});

export const hrDesignations = pgTable('hr_designations', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  active: boolean('active').notNull().default(true),
});

export const hrGrades = pgTable('hr_grades', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  level: integer('level'),
  active: boolean('active').notNull().default(true),
});

export const hrShifts = pgTable('hr_shifts', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  startTime: time('start_time').notNull(),
  endTime: time('end_time').notNull(),
  graceMinutes: integer('grace_minutes').notNull().default(10),
  active: boolean('active').notNull().default(true),
});

export const hrEmployees = pgTable('hr_employees', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  fullName: text('full_name').notNull(),
  fullNameBn: text('full_name_bn'),
  departmentId: uuid('department_id'),
  designationId: uuid('designation_id'),
  employmentType: text('employment_type').notNull().default('permanent'),
  joiningDate: date('joining_date').notNull(),
  phone: text('phone'),
  nid: text('nid'),
  status: text('status').notNull().default('active'),
  grossSalary: money('gross_salary'),
  pfMember: boolean('pf_member').notNull().default(false),
  partyId: uuid('party_id'),
  email: text('email'),
  gender: text('gender'),
  dob: date('dob'),
  bloodGroup: text('blood_group'),
  tin: text('tin'),
  presentAddress: text('present_address'),
  gradeId: uuid('grade_id'),
  shiftId: uuid('shift_id'),
  costCenterId: uuid('cost_center_id'),
  reportingManagerId: uuid('reporting_manager_id'),
  confirmationDate: date('confirmation_date'),
  lastWorkingDay: date('last_working_day'),
  separationReason: text('separation_reason'),
});

export const hrEmployeeEvents = pgTable('hr_employee_events', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  employeeId: uuid('employee_id').notNull(),
  eventType: text('event_type').notNull(),
  effectiveDate: date('effective_date').notNull(),
  reason: text('reason'),
  fromDepartmentId: uuid('from_department_id'),
  toDepartmentId: uuid('to_department_id'),
  fromDesignationId: uuid('from_designation_id'),
  toDesignationId: uuid('to_designation_id'),
  fromGradeId: uuid('from_grade_id'),
  toGradeId: uuid('to_grade_id'),
  fromCostCenterId: uuid('from_cost_center_id'),
  toCostCenterId: uuid('to_cost_center_id'),
  fromGross: money('from_gross'),
  newGross: money('new_gross'),
  separationKind: text('separation_kind'),
  lastWorkingDay: date('last_working_day'),
  status: text('status').notNull().default('draft'),
  appliedOn: date('applied_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const hrHolidays = pgTable('hr_holidays', {
  ...standardColumns({ companyScoped: true }),
  holidayDate: date('holiday_date').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull().default('national'),
  note: text('note'),
});

export const hrLeaveTypes = pgTable('hr_leave_types', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  entitlementDays: days('entitlement_days').notNull().default('0'),
  accrual: text('accrual').notNull().default('yearly'),
  daysPerLeaveDay: integer('days_per_leave_day'),
  carryForwardMax: days('carry_forward_max').notNull().default('0'),
  encashable: boolean('encashable').notNull().default(false),
  paid: boolean('paid').notNull().default(true),
  allowNegative: boolean('allow_negative').notNull().default(false),
  countOffDays: boolean('count_off_days').notNull().default(false),
  halfDayAllowed: boolean('half_day_allowed').notNull().default(true),
  gender: text('gender').notNull().default('any'),
  minServiceDays: integer('min_service_days').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const hrLeaveBalances = pgTable('hr_leave_balances', {
  ...standardColumns({ companyScoped: true }),
  employeeId: uuid('employee_id').notNull(),
  leaveTypeId: uuid('leave_type_id').notNull(),
  year: integer('year').notNull(),
  carried: days('carried').notNull().default('0'),
  accrued: days('accrued').notNull().default('0'),
  adjusted: days('adjusted').notNull().default('0'),
  used: days('used').notNull().default('0'),
  accruedTo: date('accrued_to'),
});

export const hrLeaves = pgTable('hr_leaves', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  employeeId: uuid('employee_id').notNull(),
  leaveTypeId: uuid('leave_type_id').notNull(),
  fromDate: date('from_date').notNull(),
  toDate: date('to_date').notNull(),
  halfDay: boolean('half_day').notNull().default(false),
  days: days('days').notNull().default('0'),
  reason: text('reason'),
  contactDuringLeave: text('contact_during_leave'),
  status: text('status').notNull().default('draft'),
  approvedOn: date('approved_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

// ------------------------------------------------------------------ attendance (P7-03)

export const hrAttendance = pgTable('hr_attendance', {
  ...standardColumns({ companyScoped: true }),
  employeeId: uuid('employee_id').notNull(),
  workDate: date('work_date').notNull(),
  status: text('status').notNull(),
  shiftId: uuid('shift_id'),
  inTime: time('in_time'),
  outTime: time('out_time'),
  workedMinutes: integer('worked_minutes'),
  lateMinutes: integer('late_minutes').notNull().default(0),
  earlyMinutes: integer('early_minutes').notNull().default(0),
  overtimeMinutes: integer('overtime_minutes').notNull().default(0),
  incomplete: boolean('incomplete').notNull().default(false),
  source: text('source').notNull().default('manual'),
  importId: uuid('import_id'),
  adjusted: boolean('adjusted').notNull().default(false),
  leaveId: uuid('leave_id'),
  note: text('note'),
});

export const hrAttendanceImports = pgTable('hr_attendance_imports', {
  ...standardColumns({ companyScoped: true }),
  fileId: uuid('file_id').notNull(),
  fileName: text('file_name').notNull(),
  format: text('format').notNull(),
  fromDate: date('from_date').notNull(),
  toDate: date('to_date').notNull(),
  markAbsent: boolean('mark_absent').notNull().default(true),
  totalRows: integer('total_rows').notNull().default(0),
  failedRows: integer('failed_rows').notNull().default(0),
  daysWritten: integer('days_written').notNull().default(0),
  daysKept: integer('days_kept').notNull().default(0),
  errors: jsonb('errors').$type<{ row: number; message: string }[]>().notNull().default([]),
});

export const hrAttendanceAdjustments = pgTable('hr_attendance_adjustments', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  employeeId: uuid('employee_id').notNull(),
  workDate: date('work_date').notNull(),
  inTime: time('in_time'),
  outTime: time('out_time'),
  newStatus: text('new_status'),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('draft'),
  appliedOn: date('applied_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

// ------------------------------------------------------------------ salary (P7-04)

export const hrSalaryComponents = pgTable('hr_salary_components', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull(),
  role: text('role').notNull().default('other'),
  calc: text('calc').notNull(),
  value: numeric('value', { precision: 18, scale: 4 }).notNull().default('0'),
  formula: jsonb('formula'),
  inGross: boolean('in_gross').notNull().default(true),
  taxable: boolean('taxable').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(100),
  active: boolean('active').notNull().default(true),
});

export const hrSalaryStructures = pgTable('hr_salary_structures', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  description: text('description'),
  active: boolean('active').notNull().default(true),
});

export const hrSalaryStructureLines = pgTable('hr_salary_structure_lines', {
  ...standardColumns({ companyScoped: true }),
  structureId: uuid('structure_id').notNull(),
  componentId: uuid('component_id').notNull(),
  calc: text('calc'),
  value: numeric('value', { precision: 18, scale: 4 }),
  formula: jsonb('formula'),
  sortOrder: integer('sort_order'),
});

export const hrEmployeeSalaries = pgTable('hr_employee_salaries', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  employeeId: uuid('employee_id').notNull(),
  structureId: uuid('structure_id').notNull(),
  gross: money('gross').notNull(),
  effectiveFrom: date('effective_from').notNull(),
  earnings: money('earnings').notNull().default('0'),
  deductions: money('deductions').notNull().default('0'),
  net: money('net').notNull().default('0'),
  source: text('source').notNull().default('manual'),
  eventId: uuid('event_id'),
  note: text('note'),
  status: text('status').notNull().default('draft'),
  approvedOn: date('approved_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const hrEmployeeSalaryLines = pgTable('hr_employee_salary_lines', {
  ...standardColumns({ companyScoped: true }),
  salaryId: uuid('salary_id').notNull(),
  componentId: uuid('component_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull(),
  role: text('role').notNull(),
  calc: text('calc').notNull(),
  amount: money('amount').notNull().default('0'),
  sortOrder: integer('sort_order').notNull().default(100),
});
