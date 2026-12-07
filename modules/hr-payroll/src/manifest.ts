// hr_payroll manifest (docs/08-MODULES/hr-payroll.md, 04 §3.3, 09 §2.1). The feature tree lets
// the consultant deliver HR without payroll, payroll without PF, or no HR module at all; every
// table, route, menu, permission and report below disappears with its feature (P2-03).
// The HR core (departments, designations, employees) is the module's own; attendance and
// payroll are features. Full HR/payroll logic comes with the module's build phase.
import {
  CRUD_ACTIONS,
  defineModule,
  type EntityDefinitionInput,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

const t = (en: string, bn: string) => ({ en, bn });

const department = {
  key: 'hr_payroll.department',
  module: 'hr_payroll',
  table: 'hr_departments',
  label: t('Department', 'বিভাগ'),
  labelPlural: t('Departments', 'বিভাগসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name'],
  permissionsKey: 'hr.department',
  auditLevel: 'changes',
  fields: [
    {
      key: 'code',
      type: 'text',
      label: t('Code', 'কোড'),
      storage: 'column',
      system: true,
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
    },
    {
      key: 'name',
      type: 'text',
      label: t('Name', 'নাম'),
      storage: 'column',
      system: true,
      required: true,
      validation: { maxLength: 120 },
    },
  ],
} satisfies EntityDefinitionInput;

const designation = {
  ...department,
  key: 'hr_payroll.designation',
  table: 'hr_designations',
  label: t('Designation', 'পদবি'),
  labelPlural: t('Designations', 'পদবিসমূহ'),
  permissionsKey: 'hr.designation',
} satisfies EntityDefinitionInput;

const employee = {
  key: 'hr_payroll.employee',
  module: 'hr_payroll',
  table: 'hr_employees',
  label: t('Employee', 'কর্মী'),
  labelPlural: t('Employees', 'কর্মীবৃন্দ'),
  scope: 'company',
  kind: 'master',
  titleField: 'full_name',
  searchFields: ['code', 'full_name', 'phone'],
  permissionsKey: 'hr.employee',
  auditLevel: 'full',
  system: true,
  fields: [
    {
      key: 'code',
      type: 'text',
      label: t('Employee ID', 'কর্মী আইডি'),
      storage: 'column',
      system: true,
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
    },
    {
      key: 'full_name',
      type: 'text',
      label: t('Name', 'নাম'),
      storage: 'column',
      system: true,
      required: true,
      validation: { maxLength: 120 },
    },
    {
      key: 'full_name_bn',
      type: 'text',
      label: t('Name (Bangla)', 'নাম (বাংলা)'),
      storage: 'column',
      validation: { maxLength: 120 },
    },
    {
      key: 'department_id',
      type: 'lookup',
      label: t('Department', 'বিভাগ'),
      storage: 'column',
      lookup: { entity: 'hr_payroll.department', displayField: 'name' },
    },
    {
      key: 'designation_id',
      type: 'lookup',
      label: t('Designation', 'পদবি'),
      storage: 'column',
      lookup: { entity: 'hr_payroll.designation', displayField: 'name' },
    },
    {
      key: 'employment_type',
      type: 'select',
      label: t('Employment type', 'চাকরির ধরন'),
      storage: 'column',
      required: true,
      default: 'permanent',
      options: [
        { value: 'permanent', label: t('Permanent', 'স্থায়ী') },
        { value: 'probation', label: t('Probation', 'শিক্ষানবিশ') },
        { value: 'contract', label: t('Contract', 'চুক্তিভিত্তিক') },
        { value: 'daily', label: t('Daily', 'দৈনিক') },
      ],
    },
    {
      key: 'joining_date',
      type: 'date',
      label: t('Joining date', 'যোগদানের তারিখ'),
      storage: 'column',
      required: true,
    },
    {
      key: 'phone',
      type: 'phone',
      label: t('Phone', 'ফোন'),
      storage: 'column',
      sensitive: true,
    },
    {
      key: 'nid',
      type: 'nid',
      label: t('NID', 'এনআইডি'),
      storage: 'column',
      sensitive: true,
      defaultAccess: 'hidden',
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      default: 'active',
      options: [
        { value: 'active', label: t('Active', 'সক্রিয়'), color: 'success' },
        { value: 'resigned', label: t('Resigned', 'পদত্যাগী'), color: 'neutral' },
        { value: 'terminated', label: t('Terminated', 'বরখাস্ত'), color: 'danger' },
      ],
    },
    {
      key: 'gross_salary',
      type: 'money',
      label: t('Gross salary', 'মোট বেতন'),
      storage: 'column',
      fieldGroup: 'payroll',
      sensitive: true,
      defaultAccess: 'hidden',
      validation: { min: 0 },
    },
    {
      key: 'pf_member',
      type: 'boolean',
      label: t('PF member', 'পিএফ সদস্য'),
      storage: 'column',
      fieldGroup: 'pf',
      default: false,
    },
  ],
} satisfies EntityDefinitionInput;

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
        fieldGroups: { 'hr_payroll.employee': ['payroll'] },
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
  permissions: [
    ...entityPermissions('hr.department', t('departments', 'বিভাগ'), CRUD_ACTIONS),
    ...entityPermissions('hr.designation', t('designations', 'পদবি'), CRUD_ACTIONS),
    ...entityPermissions('hr.employee', t('employees', 'কর্মী'), [...CRUD_ACTIONS, 'import']),
    ...entityPermissions('hr.attendance', t('attendance', 'হাজিরা'), [...CRUD_ACTIONS, 'import']),
    ...entityPermissions('hr.payroll_run', t('payroll runs', 'বেতন প্রস্তুতি'), [
      ...CRUD_ACTIONS,
      'approve',
      'post',
    ]),
    ...entityPermissions('hr.pf', t('provident fund', 'প্রভিডেন্ট ফান্ড'), ['read', 'export']),
    ...menuPermissions([
      { key: 'hr.employees', label: t('Employees', 'কর্মীবৃন্দ') },
      { key: 'hr.departments', label: t('Departments', 'বিভাগসমূহ') },
      { key: 'hr.attendance', label: t('Attendance', 'হাজিরা') },
      { key: 'hr.payroll_runs', label: t('Payroll runs', 'বেতন প্রস্তুতি') },
    ]),
  ],
  metadata: {
    entities: [department, designation, employee, attendance, payrollRun],
    forms: [
      {
        key: 'employee.default',
        entity: 'hr_payroll.employee',
        mode: ['create', 'edit', 'view'],
        layout: {
          tabs: [
            {
              key: 'main',
              label: t('Employee', 'কর্মী'),
              sections: [
                {
                  key: 'basic',
                  columns: 2,
                  items: [
                    { field: 'code' },
                    { field: 'full_name' },
                    { field: 'full_name_bn' },
                    { field: 'phone' },
                    { field: 'nid' },
                    { field: 'status' },
                  ],
                },
                {
                  key: 'job',
                  label: t('Job', 'চাকরি'),
                  columns: 2,
                  items: [
                    { field: 'department_id' },
                    { field: 'designation_id' },
                    { field: 'employment_type' },
                    { field: 'joining_date' },
                  ],
                },
              ],
            },
            {
              key: 'pay',
              label: t('Pay', 'বেতন'),
              sections: [
                {
                  key: 'salary',
                  columns: 2,
                  items: [{ field: 'gross_salary' }, { field: 'pf_member' }],
                },
              ],
            },
          ],
        },
      },
    ],
    views: [
      {
        key: 'employee.list',
        entity: 'hr_payroll.employee',
        type: 'table',
        columns: [
          { field: 'code', width: 120 },
          { field: 'full_name' },
          { field: 'department_id' },
          { field: 'designation_id' },
          { field: 'status' },
          { field: 'gross_salary', aggregate: 'sum' },
        ],
        quickFilters: ['department_id', 'status'],
        sort: [{ field: 'code', dir: 'asc' }],
      },
      {
        key: 'attendance.list',
        entity: 'hr_payroll.attendance',
        type: 'table',
        columns: [{ field: 'work_date' }, { field: 'employee_id' }, { field: 'status' }],
        quickFilters: ['status'],
        sort: [{ field: 'work_date', dir: 'desc' }],
      },
    ],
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
            key: 'hr.departments',
            label: t('Departments', 'বিভাগসমূহ'),
            icon: 'building',
            path: '/e/hr_payroll/department',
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
      {
        key: 'hr_payroll.probation_months',
        type: 'int',
        label: t('Probation (months)', 'শিক্ষানবিশকাল (মাস)'),
        default: 6,
        min: 0,
        max: 12,
        group: 'employment',
      },
      {
        key: 'hr_payroll.payroll.basic_percent',
        type: 'percent',
        label: t('Basic as % of gross', 'মূল বেতন (মোটের %)'),
        default: 60,
        min: 50,
        max: 60,
        group: 'payroll',
      },
    ],
  },
});
