// hr_payroll manifest (docs/08-MODULES/hr-payroll.md, 04 §3.3, 09 §2.1). The feature tree lets
// the consultant deliver HR without payroll, payroll without PF, or no HR module at all; every
// table, route, menu, permission and report below disappears with its feature (P2-03).
// P7-01: the organisation (departments as a tree, designations, grades, shifts; postings are
// cost centres), the full employee record with its party, lifecycle events approved through the
// inbox and the service record. P7-02 (feature hr_payroll.leave): leave types, balances, leave
// applications with approval and the leave calendar; company holidays (core: attendance uses
// them too). P7-03 (feature hr_payroll.attendance): device/sheet imports worked out by shift,
// holidays, weekly off and leave; days entered by hand; corrections with approval; the monthly
// summary. P7-04 (feature hr_payroll.payroll): salary components with formulas, structures,
// employees' salaries approved through the inbox and increments that make the next salary.
// P7-05 (feature hr_payroll.payroll): payroll runs computed in the background into payslips
// (BD income tax by projection, PF, loans and advances, adjustments), approved, posted, paid with
// the bank advice and e-mailed; loans and advances, tax slabs and investment declarations, the
// payslip print and the payroll reports.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { ADJUSTMENT_ENTITY } from './attendance-service.js';
import { EMPLOYEE_ENTITY, EVENT_ENTITY, HR_DOC_TYPES } from './employee-service.js';
import { WORKFLOW_HOOKS } from './hooks.js';
import { LEAVE_ACCRUAL_JOB, LEAVE_ENTITY, LEAVE_TYPE_ENTITY } from './leave-service.js';
import {
  adjustmentWorkflow,
  attendanceEntities,
  attendanceForms,
  attendanceReports,
  attendanceSettings,
  attendanceViews,
} from './metadata-attendance.js';
import {
  hrSettings,
  leaveEntities,
  leaveForms,
  leaveViews,
  leaveWorkflow,
} from './metadata-leave.js';
import { eventWorkflow, orgEntities, orgForms, orgViews } from './metadata-org.js';
import {
  loanWorkflow,
  payrollEntities,
  payrollForms,
  payrollReports,
  payrollRunWorkflow,
  payrollSettings,
  payrollViews,
  PAYSLIP_LINE_ENTITY,
  PAYSLIP_PRINT,
  payslipMessageTemplate,
  payslipPrintTemplate,
  payslipPrintTranslations,
} from './metadata-payroll.js';
import { salaryEntities, salaryForms, salaryViews, salaryWorkflow } from './metadata-salary.js';
import { PAYROLL_ENTITIES, PAYSLIP_EMAIL_TEMPLATE } from './payroll-service.js';
import { SALARY_ENTITIES } from './salary-service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Label = { en: string; bn: string };
const hook = (key: string, label: Label, entity: string) => ({ key, label, entity });

export const manifest = defineModule({
  key: 'hr_payroll',
  permissionPrefix: 'hr',
  label: t('HR & payroll', 'এইচআর ও বেতন'),
  version: '1.0.0',
  dependsOn: ['core_admin', 'accounting'],
  routePrefix: '/hr',
  features: [
    {
      key: 'hr_payroll.leave',
      label: t('Leave', 'ছুটি'),
      owns: {
        entities: [LEAVE_TYPE_ENTITY, LEAVE_ENTITY],
        documentTypes: [HR_DOC_TYPES.leave],
        permissions: ['hr.leave.*', 'hr.leave_type.*', 'menu.hr.leaves', 'menu.hr.leave_types'],
        workflows: ['hr_leave'],
        forms: ['leave.default'],
        views: ['leave.list', 'leave_type.list'],
        menus: ['hr.leaves', 'hr.leave_types'],
        jobs: [LEAVE_ACCRUAL_JOB],
        routes: ['/hr/leave*'],
      },
    },
    {
      key: 'hr_payroll.attendance',
      label: t('Attendance', 'হাজিরা'),
      owns: {
        entities: ['hr_payroll.attendance', ADJUSTMENT_ENTITY],
        documentTypes: [HR_DOC_TYPES.attendanceAdjustment],
        permissions: [
          'hr.attendance.*',
          'hr.attendance_adjustment.*',
          'menu.hr.attendance',
          'menu.hr.attendance_adjustments',
          'menu.hr.attendance_import',
        ],
        workflows: ['hr_attendance_adjustment'],
        forms: ['attendance.default', 'attendance_adjustment.default'],
        views: ['attendance.list', 'attendance_adjustment.list'],
        menus: ['hr.attendance', 'hr.attendance_adjustments', 'hr.attendance_import'],
        reports: ['hr.attendance_summary'],
        settings: ['hr_payroll.attendance.*'],
        routes: ['/hr/attendance*'],
      },
    },
    {
      key: 'hr_payroll.payroll',
      label: t('Payroll', 'বেতন'),
      owns: {
        entities: [
          PAYROLL_ENTITIES.run,
          PAYROLL_ENTITIES.payslip,
          PAYSLIP_LINE_ENTITY,
          PAYROLL_ENTITIES.loan,
          PAYROLL_ENTITIES.taxSlab,
          PAYROLL_ENTITIES.taxDeclaration,
          SALARY_ENTITIES.component,
          SALARY_ENTITIES.structure,
          SALARY_ENTITIES.structureLine,
          SALARY_ENTITIES.salary,
          SALARY_ENTITIES.salaryLine,
        ],
        documentTypes: [HR_DOC_TYPES.salary, HR_DOC_TYPES.loan],
        permissions: [
          'hr.salary_component.*',
          'hr.salary_structure.*',
          'hr.salary.*',
          'hr.payroll_run.*',
          'hr.payslip.*',
          'hr.loan.*',
          'hr.tax_slab.*',
          'menu.hr.salary_components',
          'menu.hr.salary_structures',
          'menu.hr.salaries',
          'menu.hr.payroll_runs',
          'menu.hr.loans',
          'menu.hr.tax_slabs',
          'menu.hr.tax_declarations',
        ],
        workflows: ['hr_employee_salary', 'hr_payroll_run', 'hr_loan'],
        forms: [
          'salary_structure.default',
          'employee_salary.default',
          'loan.default',
          'payslip.default',
        ],
        views: [
          'salary_component.list',
          'salary_structure.list',
          'employee_salary.list',
          'payroll_run.list',
          'payslip.list',
          'loan.list',
          'tax_slab.list',
          'tax_declaration.list',
        ],
        fieldGroups: {
          'hr_payroll.employee': ['payroll'],
          'hr_payroll.employee_event': ['payroll'],
        },
        menus: [
          'hr.payroll_runs',
          'hr.loans',
          'hr.tax_slabs',
          'hr.tax_declarations',
          'hr.salary_components',
          'hr.salary_structures',
          'hr.salaries',
        ],
        reports: ['hr.salary_sheet', 'hr.tax_deductions', 'hr.payroll_cost'],
        printTemplates: [PAYSLIP_PRINT],
        messageTemplates: [PAYSLIP_EMAIL_TEMPLATE],
        settings: ['hr_payroll.payroll.*'],
        routes: ['/hr/payroll*'],
      },
    },
    {
      key: 'hr_payroll.payroll.pf',
      label: t('Provident fund', 'প্রভিডেন্ট ফান্ড'),
      dependsOn: ['hr_payroll.payroll'],
      owns: {
        permissions: ['hr.pf.*'],
        fieldGroups: { 'hr_payroll.employee': ['pf'] },
        reports: ['hr.pf_ledger'],
      },
    },
  ],
  // Posting accounts the client maps per company (P4-06).
  accountMappings: [
    {
      key: 'hr.salary_expense',
      label: { en: 'Salaries and allowances', bn: 'বেতন ও ভাতা' },
      accountType: 'expense',
    },
    {
      key: 'hr.salary_payable',
      label: { en: 'Salaries payable', bn: 'প্রদেয় বেতন' },
      accountType: 'liability',
    },
    {
      key: 'hr.tax_payable',
      label: { en: 'Income tax deducted from salaries', bn: 'বেতন থেকে কর্তিত আয়কর' },
      accountType: 'liability',
    },
    {
      key: 'hr.pf_expense',
      label: { en: 'Company’s PF contribution', bn: 'কোম্পানির পিএফ অবদান' },
      accountType: 'expense',
    },
    {
      key: 'hr.pf_payable',
      label: { en: 'Provident fund payable', bn: 'প্রদেয় ভবিষ্য তহবিল' },
      accountType: 'liability',
    },
    {
      key: 'hr.staff_advances',
      label: { en: 'Staff loans and advances', bn: 'কর্মী ঋণ ও অগ্রিম' },
      accountType: 'asset',
    },
  ],
  documentTypes: [
    {
      key: HR_DOC_TYPES.employee,
      label: t('Employee ID', 'কর্মী আইডি'),
      prefix: 'EMP',
      defaultFormat: '{PREFIX}-{#####}',
      defaultReset: 'never',
    },
    {
      key: HR_DOC_TYPES.event,
      label: t('Employee event', 'কর্মীর ঘটনা'),
      prefix: 'HRE',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: HR_DOC_TYPES.leave,
      label: t('Leave application', 'ছুটির আবেদন'),
      prefix: 'LV',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: HR_DOC_TYPES.attendanceAdjustment,
      label: t('Attendance correction', 'হাজিরা সংশোধন'),
      prefix: 'ATA',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: HR_DOC_TYPES.salary,
      label: t('Salary assignment', 'বেতন নির্ধারণ'),
      prefix: 'SAL',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
    {
      key: HR_DOC_TYPES.loan,
      label: t('Staff loan or advance', 'কর্মী ঋণ বা অগ্রিম'),
      prefix: 'LN',
      defaultFormat: '{PREFIX}-{FY}-{#####}',
      defaultReset: 'fiscal_yearly',
    },
  ],
  messageTemplates: [payslipMessageTemplate],
  components: [
    {
      key: 'hr.EmployeeHistory',
      label: t('Service record (lifecycle events)', 'চাকরির ইতিহাস (জীবনচক্রের ঘটনা)'),
      entity: EMPLOYEE_ENTITY,
    },
    {
      key: 'hr.LeaveBalances',
      label: t('Leave balances of the year', 'বছরের ছুটির ব্যালান্স'),
      entity: EMPLOYEE_ENTITY,
    },
    {
      key: 'hr.AttendanceMonth',
      label: t('Attendance of a month', 'মাসের হাজিরা'),
      entity: EMPLOYEE_ENTITY,
    },
    {
      key: 'hr.EmployeeSalary',
      label: t('Current salary and its history', 'বর্তমান বেতন ও এর ইতিহাস'),
      entity: EMPLOYEE_ENTITY,
    },
    {
      key: 'hr.SalaryPreview',
      label: t('Try a gross on the structure', 'কাঠামোতে মোট বেতন যাচাই'),
      entity: SALARY_ENTITIES.structure,
    },
  ],
  hooks: [
    hook(
      WORKFLOW_HOOKS.eventApprove,
      t(
        'Apply an approved event to the employee (designation, department, posting, pay, status)',
        'অনুমোদিত ঘটনা কর্মীর তথ্যে প্রয়োগ (পদবি, বিভাগ, কর্মস্থল, বেতন, অবস্থা)',
      ),
      EVENT_ENTITY,
    ),
    hook(WORKFLOW_HOOKS.eventCancel, t('Cancel a draft event', 'খসড়া ঘটনা বাতিল'), EVENT_ENTITY),
    hook(
      WORKFLOW_HOOKS.leaveApprove,
      t('Approve leave: the days come off the balance', 'ছুটি অনুমোদন: দিন ব্যালান্স থেকে কমে'),
      LEAVE_ENTITY,
    ),
    hook(
      WORKFLOW_HOOKS.leaveCancel,
      t('Cancel leave: approved days go back', 'ছুটি বাতিল: অনুমোদিত দিন ফেরত'),
      LEAVE_ENTITY,
    ),
    hook(
      WORKFLOW_HOOKS.adjustmentApprove,
      t('Apply an approved attendance correction to the day', 'অনুমোদিত হাজিরা সংশোধন দিনে প্রয়োগ'),
      ADJUSTMENT_ENTITY,
    ),
    hook(
      WORKFLOW_HOOKS.adjustmentCancel,
      t('Cancel a draft attendance correction', 'খসড়া হাজিরা সংশোধন বাতিল'),
      ADJUSTMENT_ENTITY,
    ),
    hook(
      WORKFLOW_HOOKS.salaryApprove,
      t(
        'Approve a salary: it takes effect and sets the employee’s gross',
        'বেতন অনুমোদন: কার্যকর হয় ও কর্মীর মোট বেতন নির্ধারণ করে',
      ),
      SALARY_ENTITIES.salary,
    ),
    hook(
      WORKFLOW_HOOKS.salaryCancel,
      t('Cancel a draft salary', 'খসড়া বেতন বাতিল'),
      SALARY_ENTITIES.salary,
    ),
    hook(
      WORKFLOW_HOOKS.payrollApprove,
      t(
        'Approve a payroll run (computed, nothing changed since)',
        'বেতন প্রস্তুতি অনুমোদন (হিসাবের পর কিছু বদলায়নি)',
      ),
      PAYROLL_ENTITIES.run,
    ),
    hook(
      WORKFLOW_HOOKS.payrollReopen,
      t('Reopen an approved run before posting', 'পোস্টের আগে অনুমোদিত বেতন প্রস্তুতি আবার খোলা'),
      PAYROLL_ENTITIES.run,
    ),
    hook(
      WORKFLOW_HOOKS.payrollPost,
      t(
        'Post the payroll journal and recover loan installments',
        'বেতনের জার্নাল পোস্ট ও ঋণের কিস্তি আদায়',
      ),
      PAYROLL_ENTITIES.run,
    ),
    hook(
      WORKFLOW_HOOKS.payrollPay,
      t('Post the salary payment and e-mail payslips', 'বেতন পরিশোধ পোস্ট ও পে-স্লিপ ই-মেইল'),
      PAYROLL_ENTITIES.run,
    ),
    hook(
      WORKFLOW_HOOKS.payrollCancel,
      t('Cancel a draft payroll run', 'খসড়া বেতন প্রস্তুতি বাতিল'),
      PAYROLL_ENTITIES.run,
    ),
    hook(
      WORKFLOW_HOOKS.loanApprove,
      t('Pay out an approved loan or advance', 'অনুমোদিত ঋণ বা অগ্রিম প্রদান'),
      PAYROLL_ENTITIES.loan,
    ),
    hook(
      WORKFLOW_HOOKS.loanCancel,
      t('Cancel a draft loan or advance', 'খসড়া ঋণ বা অগ্রিম বাতিল'),
      PAYROLL_ENTITIES.loan,
    ),
  ],
  permissions: [
    ...entityPermissions('hr.department', t('departments', 'বিভাগ'), CRUD_ACTIONS),
    ...entityPermissions('hr.designation', t('designations', 'পদবি'), CRUD_ACTIONS),
    ...entityPermissions('hr.grade', t('grades', 'গ্রেড'), CRUD_ACTIONS),
    ...entityPermissions('hr.shift', t('shifts', 'শিফট'), CRUD_ACTIONS),
    ...entityPermissions('hr.employee', t('employees', 'কর্মী'), [...CRUD_ACTIONS, 'import']),
    ...entityPermissions('hr.event', t('employee events', 'কর্মীর ঘটনা'), [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: t(
          'Approve promotions, transfers, increments and separations',
          'পদোন্নতি, বদলি, বেতন বৃদ্ধি ও চাকরি ছাড়া অনুমোদন',
        ),
        risk: 'high',
      },
    ]),
    ...entityPermissions('hr.holiday', t('holidays', 'ছুটির দিন'), CRUD_ACTIONS),
    ...entityPermissions('hr.leave_type', t('leave types', 'ছুটির ধরন'), CRUD_ACTIONS),
    ...entityPermissions('hr.leave', t('leave applications', 'ছুটির আবেদন'), [
      ...CRUD_ACTIONS,
      { action: 'approve', label: t('Approve leave', 'ছুটি অনুমোদন') },
      {
        action: 'adjust',
        label: t('Adjust leave balances', 'ছুটির ব্যালান্স সমন্বয়'),
        risk: 'high',
      },
    ]),
    ...entityPermissions('hr.attendance', t('attendance', 'হাজিরা'), [
      ...CRUD_ACTIONS,
      'import',
      { action: 'approve', label: t('Approve attendance corrections', 'হাজিরা সংশোধন অনুমোদন') },
    ]),
    ...entityPermissions(
      'hr.attendance_adjustment',
      t('attendance corrections', 'হাজিরা সংশোধন'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions(
      'hr.salary_component',
      t('salary components', 'বেতনের উপাদান'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions(
      'hr.salary_structure',
      t('salary structures', 'বেতন কাঠামো'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions('hr.salary', t('employees’ salaries', 'কর্মীদের বেতন'), [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: t('Approve employees’ salaries', 'কর্মীদের বেতন অনুমোদন'),
        risk: 'high',
      },
    ]),
    ...entityPermissions('hr.payroll_run', t('payroll runs', 'বেতন প্রস্তুতি'), [
      ...CRUD_ACTIONS,
      { action: 'approve', label: t('Approve payroll runs', 'বেতন প্রস্তুতি অনুমোদন'), risk: 'high' },
      {
        action: 'approve_high',
        label: t(
          'Approve payroll runs above the management limit',
          'ব্যবস্থাপনার সীমার বেশি বেতন প্রস্তুতি অনুমোদন',
        ),
        risk: 'high',
      },
    ]),
    ...entityPermissions('hr.payslip', t('payslips', 'পে-স্লিপ'), ['read']),
    ...entityPermissions('hr.loan', t('staff loans and advances', 'কর্মী ঋণ ও অগ্রিম'), [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: t('Approve and pay out staff loans and advances', 'কর্মী ঋণ ও অগ্রিম অনুমোদন ও প্রদান'),
        risk: 'high',
      },
    ]),
    ...entityPermissions(
      'hr.tax_slab',
      t('income tax slabs and declarations', 'আয়করের স্তর ও ঘোষণা'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions('hr.pf', t('provident fund', 'প্রভিডেন্ট ফান্ড'), ['read', 'export']),
    ...menuPermissions([
      { key: 'hr.employees', label: t('Employees', 'কর্মীবৃন্দ') },
      { key: 'hr.events', label: t('Promotions & transfers', 'পদোন্নতি ও বদলি') },
      { key: 'hr.departments', label: t('Departments', 'বিভাগসমূহ') },
      { key: 'hr.designations', label: t('Designations', 'পদবিসমূহ') },
      { key: 'hr.grades', label: t('Grades', 'গ্রেডসমূহ') },
      { key: 'hr.shifts', label: t('Shifts', 'শিফটসমূহ') },
      { key: 'hr.holidays', label: t('Holidays', 'ছুটির দিনসমূহ') },
      { key: 'hr.leaves', label: t('Leave', 'ছুটি') },
      { key: 'hr.leave_types', label: t('Leave types', 'ছুটির ধরনসমূহ') },
      { key: 'hr.attendance', label: t('Attendance', 'হাজিরা') },
      { key: 'hr.attendance_adjustments', label: t('Attendance corrections', 'হাজিরা সংশোধন') },
      { key: 'hr.attendance_import', label: t('Import attendance', 'হাজিরা ইমপোর্ট') },
      { key: 'hr.salary_components', label: t('Salary components', 'বেতনের উপাদানসমূহ') },
      { key: 'hr.salary_structures', label: t('Salary structures', 'বেতন কাঠামো') },
      { key: 'hr.salaries', label: t('Employees’ salaries', 'কর্মীদের বেতন') },
      { key: 'hr.payroll_runs', label: t('Payroll runs', 'বেতন প্রস্তুতি') },
      { key: 'hr.loans', label: t('Loans and advances', 'ঋণ ও অগ্রিম') },
      { key: 'hr.tax_slabs', label: t('Income tax slabs', 'আয়করের স্তর') },
      { key: 'hr.tax_declarations', label: t('Investment declarations', 'বিনিয়োগ ঘোষণা') },
    ]),
  ],
  metadata: {
    entities: [
      ...orgEntities,
      ...leaveEntities,
      ...attendanceEntities,
      ...salaryEntities,
      ...payrollEntities,
    ],
    forms: [...orgForms, ...leaveForms, ...attendanceForms, ...salaryForms, ...payrollForms],
    views: [...orgViews, ...leaveViews, ...attendanceViews, ...salaryViews, ...payrollViews],
    workflows: [
      eventWorkflow,
      leaveWorkflow,
      adjustmentWorkflow,
      salaryWorkflow,
      payrollRunWorkflow,
      loanWorkflow,
    ],
    printTemplates: [payslipPrintTemplate],
    translations: payslipPrintTranslations,
    reports: [
      {
        key: 'hr.employee_list',
        label: t('Employee list', 'কর্মী তালিকা'),
        category: 'hr',
        source: { entity: 'hr_payroll.employee', joins: [] },
        columns: [
          { key: 'code', expr: 'code', label: t('Employee ID', 'কর্মী আইডি') },
          { key: 'name', expr: 'full_name', label: t('Name', 'নাম') },
          { key: 'status', expr: 'status', label: t('Status', 'অবস্থা') },
        ],
        orderBy: [{ expr: 'code', dir: 'asc' }],
      },
      ...attendanceReports,
      ...payrollReports,
    ],
    menus: [
      {
        key: 'hr',
        label: t('HR & payroll', 'এইচআর ও বেতন'),
        items: [
          {
            key: 'hr.employees',
            label: t('Employees', 'কর্মীবৃন্দ'),
            icon: 'employee',
            path: '/e/hr_payroll/employee',
          },
          {
            key: 'hr.events',
            label: t('Promotions & transfers', 'পদোন্নতি ও বদলি'),
            icon: 'history',
            path: '/e/hr_payroll/employee_event',
          },
          {
            key: 'hr.leaves',
            label: t('Leave', 'ছুটি'),
            icon: 'check',
            path: '/e/hr_payroll/leave',
          },
          {
            key: 'hr.holidays',
            label: t('Holidays', 'ছুটির দিনসমূহ'),
            icon: 'star',
            path: '/hr/holidays',
          },
          {
            key: 'hr.departments',
            label: t('Departments', 'বিভাগসমূহ'),
            icon: 'building',
            path: '/e/hr_payroll/department',
          },
          {
            key: 'hr.designations',
            label: t('Designations', 'পদবিসমূহ'),
            icon: 'employee',
            path: '/e/hr_payroll/designation',
          },
          {
            key: 'hr.grades',
            label: t('Grades', 'গ্রেডসমূহ'),
            icon: 'filter',
            path: '/e/hr_payroll/grade',
          },
          {
            key: 'hr.shifts',
            label: t('Shifts', 'শিফটসমূহ'),
            icon: 'history',
            path: '/e/hr_payroll/shift',
          },
          {
            key: 'hr.leave_types',
            label: t('Leave types', 'ছুটির ধরনসমূহ'),
            icon: 'settings',
            path: '/e/hr_payroll/leave_type',
          },
          {
            key: 'hr.attendance',
            label: t('Attendance', 'হাজিরা'),
            icon: 'history',
            path: '/e/hr_payroll/attendance',
          },
          {
            key: 'hr.attendance_adjustments',
            label: t('Attendance corrections', 'হাজিরা সংশোধন'),
            icon: 'edit',
            path: '/e/hr_payroll/attendance_adjustment',
          },
          {
            key: 'hr.attendance_import',
            label: t('Import attendance', 'হাজিরা ইমপোর্ট'),
            icon: 'upload',
            path: '/hr/attendance/import',
          },
          {
            key: 'hr.salaries',
            label: t('Employees’ salaries', 'কর্মীদের বেতন'),
            icon: 'payroll',
            path: '/e/hr_payroll/employee_salary',
          },
          {
            key: 'hr.salary_structures',
            label: t('Salary structures', 'বেতন কাঠামো'),
            icon: 'settings',
            path: '/e/hr_payroll/salary_structure',
          },
          {
            key: 'hr.salary_components',
            label: t('Salary components', 'বেতনের উপাদানসমূহ'),
            icon: 'settings',
            path: '/e/hr_payroll/salary_component',
          },
          {
            key: 'hr.payroll_runs',
            label: t('Payroll runs', 'বেতন প্রস্তুতি'),
            icon: 'payroll',
            path: '/hr/payroll/runs',
          },
          {
            key: 'hr.loans',
            label: t('Loans and advances', 'ঋণ ও অগ্রিম'),
            icon: 'payroll',
            path: '/e/hr_payroll/loan',
          },
          {
            key: 'hr.tax_slabs',
            label: t('Income tax slabs', 'আয়করের স্তর'),
            icon: 'settings',
            path: '/e/hr_payroll/tax_slab',
          },
          {
            key: 'hr.tax_declarations',
            label: t('Investment declarations', 'বিনিয়োগ ঘোষণা'),
            icon: 'edit',
            path: '/e/hr_payroll/tax_declaration',
          },
        ],
      },
    ],
    featureFlags: [
      {
        key: 'hr_payroll.attendance_location',
        label: t('Record attendance location', 'হাজিরার অবস্থান সংরক্ষণ'),
        default: false,
      },
    ],
    settings: [
      ...hrSettings,
      ...attendanceSettings,
      {
        key: 'hr_payroll.probation_months',
        type: 'int',
        label: t('Probation (months)', 'শিক্ষানবিশকাল (মাস)'),
        default: 6,
        min: 0,
        max: 12,
        vendorLocked: false,
        group: 'employment',
      },
      {
        key: 'hr_payroll.payroll.basic_percent',
        type: 'percent',
        label: t('Basic as % of gross', 'মূল বেতন (মোটের %)'),
        default: 60,
        min: 50,
        max: 60,
        vendorLocked: false,
        group: 'payroll',
      },
      ...payrollSettings,
    ],
  },
});
