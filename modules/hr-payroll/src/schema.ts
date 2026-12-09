// Drizzle definitions of the HR tables the services query (P7-01, P7-02). The DDL is the module's
// own SQL migrations (0000_hr_core.sql; 0001_hr_org_leave.sql adds the organisation, the full
// employee record, lifecycle events, holidays, leave types, balances and applications); these
// must match.
import { standardColumns } from '@nexus/db';
import { boolean, date, integer, numeric, pgTable, text, time, uuid } from 'drizzle-orm/pg-core';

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
