// Drizzle definitions of the HR tables the services query (P7-01 … P7-05). The DDL is the module's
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
  timestamp,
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
  bankName: text('bank_name'),
  bankBranch: text('bank_branch'),
  bankAccountName: text('bank_account_name'),
  bankAccountNo: text('bank_account_no'),
  bankRoutingNo: text('bank_routing_no'),
  taxCategory: text('tax_category'),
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

// ------------------------------------------------------------------ payroll runs (P7-05)

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const hrPayrollRuns = pgTable('hr_payroll_runs', {
  ...standardColumns({ companyScoped: true }),
  period: text('period').notNull(),
  status: text('status').notNull().default('draft'),
  runType: text('run_type').notNull().default('salary'),
  bonusName: text('bonus_name'),
  postingDate: date('posting_date'),
  employeeIds: jsonb('employee_ids').$type<string[] | null>(),
  excludedEmployeeIds: jsonb('excluded_employee_ids').$type<string[]>().notNull().default([]),
  computeStatus: text('compute_status').notNull().default('not_started'),
  computeProgress: integer('compute_progress').notNull().default(0),
  computeRequestedAt: ts('compute_requested_at'),
  computedAt: ts('computed_at'),
  computeError: text('compute_error'),
  needsRecompute: boolean('needs_recompute').notNull().default(false),
  employeeCount: integer('employee_count').notNull().default(0),
  errorCount: integer('error_count').notNull().default(0),
  blockedCount: integer('blocked_count').notNull().default(0),
  attentionCount: integer('attention_count').notNull().default(0),
  cashCount: integer('cash_count').notNull().default(0),
  totalGross: money('total_gross').notNull().default('0'),
  totalEarnings: money('total_earnings').notNull().default('0'),
  totalDeductions: money('total_deductions').notNull().default('0'),
  totalNet: money('total_net').notNull().default('0'),
  totalTax: money('total_tax').notNull().default('0'),
  totalPfEmployee: money('total_pf_employee').notNull().default('0'),
  totalPfEmployer: money('total_pf_employer').notNull().default('0'),
  totalEmployerCost: money('total_employer_cost').notNull().default('0'),
  totalCash: money('total_cash').notNull().default('0'),
  approvedOn: date('approved_on'),
  voucherId: uuid('voucher_id'),
  voucherNo: text('voucher_no'),
  postedOn: date('posted_on'),
  payDate: date('pay_date'),
  payBankAccountId: uuid('pay_bank_account_id'),
  payCashAccountId: uuid('pay_cash_account_id'),
  emailPayslips: boolean('email_payslips').notNull().default(true),
  paymentVoucherId: uuid('payment_voucher_id'),
  paymentVoucherNo: text('payment_voucher_no'),
  paidOn: date('paid_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
  note: text('note'),
});

export const hrPayslips = pgTable('hr_payslips', {
  ...standardColumns({ companyScoped: true }),
  runId: uuid('run_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  period: text('period').notNull(),
  runType: text('run_type').notNull(),
  status: text('status').notNull().default('ok'),
  error: text('error'),
  salaryId: uuid('salary_id'),
  departmentId: uuid('department_id'),
  designationId: uuid('designation_id'),
  costCenterId: uuid('cost_center_id'),
  partyId: uuid('party_id'),
  payMethod: text('pay_method').notNull().default('cash'),
  bankName: text('bank_name'),
  bankBranch: text('bank_branch'),
  bankAccountName: text('bank_account_name'),
  bankAccountNo: text('bank_account_no'),
  bankRoutingNo: text('bank_routing_no'),
  daysInMonth: integer('days_in_month').notNull().default(0),
  employedDays: integer('employed_days').notNull().default(0),
  absentDays: days('absent_days').notNull().default('0'),
  payableDays: days('payable_days').notNull().default('0'),
  otHours: numeric('ot_hours', { precision: 8, scale: 2 }).notNull().default('0'),
  gross: money('gross').notNull().default('0'),
  basic: money('basic').notNull().default('0'),
  earnings: money('earnings').notNull().default('0'),
  deductions: money('deductions').notNull().default('0'),
  net: money('net').notNull().default('0'),
  taxable: money('taxable').notNull().default('0'),
  tax: money('tax').notNull().default('0'),
  pfEmployee: money('pf_employee').notNull().default('0'),
  pfEmployer: money('pf_employer').notNull().default('0'),
  loanRecovery: money('loan_recovery').notNull().default('0'),
  costDeductions: money('cost_deductions').notNull().default('0'),
  previousNet: money('previous_net'),
  attention: jsonb('attention').$type<string[]>().notNull().default([]),
  taxProjection: jsonb('tax_projection'),
  emailedAt: ts('emailed_at'),
});

export const hrPayslipLines = pgTable('hr_payslip_lines', {
  ...standardColumns({ companyScoped: true }),
  payslipId: uuid('payslip_id').notNull(),
  componentId: uuid('component_id'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  kind: text('kind').notNull(),
  role: text('role').notNull(),
  calc: text('calc').notNull(),
  value: numeric('value', { precision: 18, scale: 4 }),
  source: text('source').notNull(),
  amount: money('amount').notNull().default('0'),
  taxable: boolean('taxable').notNull().default(false),
  prorated: boolean('prorated').notNull().default(false),
  loanId: uuid('loan_id'),
  adjustmentId: uuid('adjustment_id'),
  sortOrder: integer('sort_order').notNull().default(100),
});

export const hrPayAdjustments = pgTable('hr_pay_adjustments', {
  ...standardColumns({ companyScoped: true }),
  runId: uuid('run_id').notNull(),
  employeeId: uuid('employee_id').notNull(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  taxable: boolean('taxable').notNull().default(true),
  recurring: boolean('recurring').notNull().default(false),
  copiedFrom: uuid('copied_from'),
});

export const hrLoans = pgTable('hr_loans', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  employeeId: uuid('employee_id').notNull(),
  kind: text('kind').notNull().default('loan'),
  amount: money('amount').notNull(),
  installment: money('installment').notNull(),
  startPeriod: text('start_period').notNull(),
  payFromAccountId: uuid('pay_from_account_id'),
  disbursedOn: date('disbursed_on').notNull(),
  reason: text('reason'),
  recovered: money('recovered').notNull().default('0'),
  status: text('status').notNull().default('draft'),
  voucherId: uuid('voucher_id'),
  voucherNo: text('voucher_no'),
  approvedOn: date('approved_on'),
  closedOn: date('closed_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const hrTaxSlabs = pgTable('hr_tax_slabs', {
  ...standardColumns({ companyScoped: true }),
  incomeYear: text('income_year').notNull(),
  category: text('category').notNull().default('general'),
  sortOrder: integer('sort_order').notNull(),
  bandLimit: money('band_limit'),
  rate: numeric('rate', { precision: 5, scale: 2 }).notNull(),
});

export const hrTaxDeclarations = pgTable('hr_tax_declarations', {
  ...standardColumns({ companyScoped: true }),
  employeeId: uuid('employee_id').notNull(),
  incomeYear: text('income_year').notNull(),
  investment: money('investment').notNull().default('0'),
  note: text('note'),
});
