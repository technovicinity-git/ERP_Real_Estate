// hr_payroll manifest (docs/08-MODULES/hr-payroll.md, 04 §3.3, 09 §2.1). The feature tree lets
// the consultant deliver HR without payroll, payroll without PF, or no HR module at all; every
// table, route, menu, permission and report below disappears with its feature (P2-03).
// P7-01: the organisation (departments as a tree, designations, grades, shifts; postings are
// cost centres), the full employee record with its party, lifecycle events approved through the
// inbox and the service record. P7-02 (feature hr_payroll.leave): leave types, balances, leave
// applications with approval and the leave calendar; company holidays (core: attendance uses
// them too). Attendance and payroll are features; their logic comes with P7-03 to P7-05.
import {
  CRUD_ACTIONS,
  defineModule,
  type EntityDefinitionInput,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { EMPLOYEE_ENTITY, EVENT_ENTITY, HR_DOC_TYPES } from './employee-service.js';
import { WORKFLOW_HOOKS } from './hooks.js';
import { LEAVE_ACCRUAL_JOB, LEAVE_ENTITY, LEAVE_TYPE_ENTITY } from './leave-service.js';
import {
  hrSettings,
  leaveEntities,
  leaveForms,
  leaveViews,
  leaveWorkflow,
} from './metadata-leave.js';
import { eventWorkflow, orgEntities, orgForms, orgViews } from './metadata-org.js';

const t = (en: string, bn: string) => ({ en, bn });
type Label = { en: string; bn: string };
const hook = (key: string, label: Label, entity: string) => ({ key, label, entity });

const attendance = {
  key: 'hr_payroll.attendance',
  module: 'hr_payroll',
  table: 'hr_attendance',
  label: t('Attendance', 'হাজিরা'),
  labelPlural: t('Attendance', 'হাজিরা'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'work_date',
  searchFields: [],
  permissionsKey: 'hr.attendance',
  auditLevel: 'changes',
  fields: [
    {
      key: 'employee_id',
      type: 'lookup',
      label: t('Employee', 'কর্মী'),
      storage: 'column',
      required: true,
      lookup: { entity: 'hr_payroll.employee', displayField: 'full_name' },
    },
    {
      key: 'work_date',
      type: 'date',
      label: t('Date', 'তারিখ'),
      storage: 'column',
      required: true,
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      required: true,
      options: [
        { value: 'present', label: t('Present', 'উপস্থিত') },
        { value: 'late', label: t('Late', 'দেরি') },
        { value: 'absent', label: t('Absent', 'অনুপস্থিত') },
        { value: 'leave', label: t('Leave', 'ছুটি') },
      ],
    },
  ],
} satisfies EntityDefinitionInput;

const payrollRun = {
  key: 'hr_payroll.payroll_run',
  module: 'hr_payroll',
  table: 'hr_payroll_runs',
  label: t('Payroll run', 'বেতন প্রস্তুতি'),
  labelPlural: t('Payroll runs', 'বেতন প্রস্তুতি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'period',
  searchFields: ['period'],
  permissionsKey: 'hr.payroll_run',
  auditLevel: 'full',
  fields: [
    {
      key: 'period',
      type: 'text',
      label: t('Month', 'মাস'),
      help: t(
        'Year and month as YYYY-MM, for example 2026-12 for December 2026.',
        'বছর ও মাস YYYY-MM আকারে, যেমন ডিসেম্বর ২০২৬-এর জন্য 2026-12।',
      ),
      storage: 'column',
      required: true,
      validation: { pattern: '^\\d{4}-(0[1-9]|1[0-2])$' },
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      default: 'draft',
      options: [
        { value: 'draft', label: t('Draft', 'খসড়া') },
        { value: 'approved', label: t('Approved', 'অনুমোদিত') },
        { value: 'posted', label: t('Posted', 'পোস্টেড') },
      ],
    },
    {
      key: 'total_net',
      type: 'money',
      label: t('Net pay', 'নিট বেতন'),
      storage: 'column',
      readOnly: true,
    },
  ],
} satisfies EntityDefinitionInput;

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
        entities: ['hr_payroll.attendance'],
        menus: ['hr.attendance'],
        views: ['attendance.list'],
        reports: ['hr.attendance_summary'],
        routes: ['/hr/attendance*'],
      },
    },
    {
      key: 'hr_payroll.payroll',
      label: t('Payroll', 'বেতন'),
      owns: {
        entities: ['hr_payroll.payroll_run'],
        fieldGroups: {
          'hr_payroll.employee': ['payroll'],
          'hr_payroll.employee_event': ['payroll'],
        },
        menus: ['hr.payroll_runs'],
        reports: ['hr.salary_sheet'],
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
  ],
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
    ...entityPermissions('hr.attendance', t('attendance', 'হাজিরা'), [...CRUD_ACTIONS, 'import']),
    ...entityPermissions('hr.payroll_run', t('payroll runs', 'বেতন প্রস্তুতি'), [
      ...CRUD_ACTIONS,
      'approve',
      'post',
    ]),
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
      { key: 'hr.payroll_runs', label: t('Payroll runs', 'বেতন প্রস্তুতি') },
    ]),
  ],
  metadata: {
    entities: [...orgEntities, ...leaveEntities, attendance, payrollRun],
    forms: [...orgForms, ...leaveForms],
    views: [
      ...orgViews,
      ...leaveViews,
      {
        key: 'attendance.list',
        entity: 'hr_payroll.attendance',
        type: 'table',
        columns: [{ field: 'work_date' }, { field: 'employee_id' }, { field: 'status' }],
        quickFilters: ['status'],
        sort: [{ field: 'work_date', dir: 'desc' }],
      },
    ],
    workflows: [eventWorkflow, leaveWorkflow],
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
      {
        key: 'hr.attendance_summary',
        label: t('Attendance summary', 'হাজিরা সারাংশ'),
        category: 'hr',
        source: { entity: 'hr_payroll.attendance', joins: [] },
        columns: [
          { key: 'status', expr: 'status', label: t('Status', 'অবস্থা') },
          { key: 'days', expr: 'count(*)', label: t('Days', 'দিন'), format: 'number' },
        ],
        groupBy: ['status'],
      },
      {
        key: 'hr.salary_sheet',
        label: t('Salary sheet', 'বেতন শিট'),
        category: 'hr',
        source: { entity: 'hr_payroll.employee', joins: [] },
        columns: [
          { key: 'name', expr: 'full_name', label: t('Name', 'নাম') },
          {
            key: 'gross',
            expr: 'gross_salary',
            label: t('Gross', 'মোট'),
            format: 'money',
          },
        ],
      },
      {
        key: 'hr.pf_ledger',
        label: t('PF ledger', 'পিএফ খতিয়ান'),
        category: 'hr',
        source: { entity: 'hr_payroll.employee', joins: [] },
        columns: [
          { key: 'name', expr: 'full_name', label: t('Name', 'নাম') },
          { key: 'member', expr: 'pf_member', label: t('Member', 'সদস্য') },
        ],
      },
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
            key: 'hr.payroll_runs',
            label: t('Payroll runs', 'বেতন প্রস্তুতি'),
            icon: 'payroll',
            path: '/e/hr_payroll/payroll_run',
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
    ],
  },
});
