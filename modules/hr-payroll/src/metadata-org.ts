// HR organisation and employee metadata (P7-01; 08-MODULES/hr-payroll.md "HR"): departments
// (a tree), designations, grades, shifts, the full employee record (profile, job, contacts,
// bank — NID, TIN, date of birth and bank account are sensitive: hidden unless a role's field
// access shows them), lifecycle events with their approval workflow, company holidays, and
// the forms and lists. The coded cards `hr.EmployeeHistory` (service record) and
// `hr.LeaveBalances` sit on the employee form. Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { EVENT_ENTITY, EVENT_TYPES, HR_DOC_TYPES } from './employee-service.js';
import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { HOLIDAY_ENTITY } from './leave-service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Label = { en: string; bn: string };
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Label,
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const ro = (key: string, type: FieldDefinitionInput['type'], label: Label, extra: Extra = {}) =>
  f(key, type, label, { readOnly: true, ...extra });
const lookup = (entity: string) => ({ lookup: { entity } });

const codeField = f('code', 'text', t('Code', 'কোড'), {
  required: true,
  unique: true,
  validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
});
const nameFields = [
  f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
  f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
];
const activeField = f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true });

const master = (
  key: string,
  table: string,
  label: Label,
  labelPlural: Label,
  permissionsKey: string,
  fields: FieldDefinitionInput[],
  hooks = true,
) =>
  ({
    key,
    module: 'hr_payroll',
    table,
    label,
    labelPlural,
    scope: 'company',
    kind: 'master',
    titleField: 'name',
    searchFields: ['code', 'name', 'name_bn'],
    permissionsKey,
    auditLevel: 'changes',
    ...(hooks ? { hooks: [key] } : {}),
    fields: [codeField, ...nameFields, ...fields, activeField],
  }) satisfies EntityDefinitionInput;

export const department = master(
  HOOK_KEYS.department,
  'hr_departments',
  t('Department', 'বিভাগ'),
  t('Departments', 'বিভাগসমূহ'),
  'hr.department',
  [
    f('parent_id', 'lookup', t('Part of', 'যার অধীন'), {
      ...lookup(HOOK_KEYS.department),
      help: t('Leave empty for a top-level department.', 'শীর্ষ বিভাগ হলে খালি রাখুন।'),
    }),
  ],
);

export const designation = master(
  HOOK_KEYS.designation,
  'hr_designations',
  t('Designation', 'পদবি'),
  t('Designations', 'পদবিসমূহ'),
  'hr.designation',
  [],
);

export const grade = master(
  HOOK_KEYS.grade,
  'hr_grades',
  t('Grade', 'গ্রেড'),
  t('Grades', 'গ্রেডসমূহ'),
  'hr.grade',
  [
    f('level', 'int', t('Level', 'স্তর'), {
      validation: { min: 0, max: 99 },
      help: t('Higher is more senior (for sorting).', 'বড় সংখ্যা মানে জ্যেষ্ঠ (সাজানোর জন্য)।'),
    }),
  ],
);

export const shift = master(
  HOOK_KEYS.shift,
  'hr_shifts',
  t('Shift', 'শিফট'),
  t('Shifts', 'শিফটসমূহ'),
  'hr.shift',
  [
    f('start_time', 'time', t('Starts', 'শুরু'), { required: true }),
    f('end_time', 'time', t('Ends', 'শেষ'), { required: true }),
    f('grace_minutes', 'int', t('Late after (minutes)', 'দেরি গণ্য (মিনিট পর)'), {
      required: true,
      default: 10,
      validation: { min: 0, max: 240 },
      help: t(
        'Arriving within these minutes of the start is not late (attendance).',
        'শুরুর এত মিনিটের মধ্যে এলে দেরি নয় (হাজিরা)।',
      ),
    }),
  ],
);

// ------------------------------------------------------------------ employee

const BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const sensitive = { sensitive: true, defaultAccess: 'hidden' as const };

export const employee = {
  key: HOOK_KEYS.employee,
  module: 'hr_payroll',
  table: 'hr_employees',
  label: t('Employee', 'কর্মী'),
  labelPlural: t('Employees', 'কর্মীবৃন্দ'),
  scope: 'company',
  kind: 'master',
  titleField: 'full_name',
  searchFields: ['code', 'full_name', 'full_name_bn', 'phone'],
  permissionsKey: 'hr.employee',
  auditLevel: 'full',
  system: true,
  hooks: [HOOK_KEYS.employee],
  fields: [
    f('code', 'text', t('Employee ID', 'কর্মী আইডি'), {
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
      help: t(
        'Leave empty to number it from the employee series.',
        'কর্মী সিরিজ থেকে নম্বর দিতে খালি রাখুন।',
      ),
    }),
    f('full_name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('full_name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), {
      validation: { maxLength: 120 },
    }),
    f('gender', 'select', t('Gender', 'লিঙ্গ'), {
      options: [
        { value: 'female', label: t('Female', 'নারী') },
        { value: 'male', label: t('Male', 'পুরুষ') },
        { value: 'other', label: t('Other', 'অন্যান্য') },
      ],
      help: t('Decides which leave applies (maternity).', 'কোন ছুটি প্রযোজ্য তা ঠিক করে (মাতৃত্ব)।'),
    }),
    f('dob', 'date', t('Date of birth', 'জন্মতারিখ'), sensitive),
    f('blood_group', 'select', t('Blood group', 'রক্তের গ্রুপ'), {
      options: BLOOD_GROUPS.map((g) => ({ value: g, label: t(g, g) })),
    }),
    f('nid', 'nid', t('NID', 'এনআইডি'), sensitive),
    f('tin', 'text', t('TIN', 'টিআইএন'), {
      ...sensitive,
      validation: { pattern: '^[0-9]{12}$' },
      help: t('12-digit e-TIN.', '১২ অঙ্কের ই-টিআইএন।'),
    }),
    // Contacts
    f('phone', 'phone', t('Phone', 'ফোন'), { sensitive: true }),
    f('email', 'email', t('E-mail', 'ই-মেইল'), { validation: { maxLength: 200 } }),
    f('present_address', 'textarea', t('Present address', 'বর্তমান ঠিকানা'), {
      validation: { maxLength: 500 },
    }),
    f('permanent_address', 'textarea', t('Permanent address', 'স্থায়ী ঠিকানা'), {
      validation: { maxLength: 500 },
    }),
    f('emergency_name', 'text', t('Emergency contact', 'জরুরি যোগাযোগ'), {
      validation: { maxLength: 120 },
    }),
    f('emergency_relation', 'text', t('Relation', 'সম্পর্ক'), { validation: { maxLength: 60 } }),
    f('emergency_phone', 'phone', t('Emergency phone', 'জরুরি ফোন'), { sensitive: true }),
    // Job
    f('department_id', 'lookup', t('Department', 'বিভাগ'), {
      ...lookup(HOOK_KEYS.department),
      help: t('Changed later by a transfer.', 'পরে বদলি দিয়ে বদলায়।'),
    }),
    f('designation_id', 'lookup', t('Designation', 'পদবি'), {
      ...lookup(HOOK_KEYS.designation),
      help: t('Changed later by a promotion.', 'পরে পদোন্নতি দিয়ে বদলায়।'),
    }),
    f('grade_id', 'lookup', t('Grade', 'গ্রেড'), lookup(HOOK_KEYS.grade)),
    f('cost_center_id', 'lookup', t('Posted at', 'কর্মস্থল'), {
      ...lookup('core_admin.cost_center'),
      help: t(
        'The branch or project (cost centre) the salary is charged to.',
        'যে শাখা বা প্রকল্পে (কস্ট সেন্টার) বেতন খরচ হয়।',
      ),
    }),
    f('shift_id', 'lookup', t('Shift', 'শিফট'), lookup(HOOK_KEYS.shift)),
    f('reporting_manager_id', 'lookup', t('Reports to', 'যার কাছে রিপোর্ট করেন'), {
      lookup: { entity: HOOK_KEYS.employee, displayField: 'full_name' },
    }),
    f('employment_type', 'select', t('Employment type', 'চাকরির ধরন'), {
      required: true,
      default: 'permanent',
      options: [
        { value: 'permanent', label: t('Permanent', 'স্থায়ী') },
        { value: 'probation', label: t('Probation', 'শিক্ষানবিশ') },
        { value: 'contract', label: t('Contract', 'চুক্তিভিত্তিক') },
        { value: 'daily', label: t('Daily', 'দৈনিক') },
      ],
    }),
    f('joining_date', 'date', t('Joining date', 'যোগদানের তারিখ'), { required: true }),
    f('confirmation_date', 'date', t('Confirmed on', 'স্থায়ীকরণের তারিখ'), {
      help: t(
        'For staff already confirmed; later set by a confirmation.',
        'আগে থেকে স্থায়ী কর্মীর জন্য; পরে স্থায়ীকরণ দিয়ে বসে।',
      ),
    }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'active',
      options: [
        { value: 'active', label: t('Active', 'সক্রিয়'), color: 'success' },
        { value: 'resigned', label: t('Resigned', 'পদত্যাগী'), color: 'neutral' },
        { value: 'terminated', label: t('Terminated', 'বরখাস্ত'), color: 'danger' },
      ],
    }),
    ro('last_working_day', 'date', t('Last working day', 'শেষ কর্মদিবস')),
    ro('separation_reason', 'text', t('Why they left', 'চলে যাওয়ার কারণ')),
    ro('party_id', 'lookup', t('Party (ledgers)', 'পার্টি (খতিয়ান)'), {
      ...lookup('core_admin.party'),
      help: t(
        'Created with the employee: salary payable and advances are kept against it.',
        'কর্মীর সঙ্গে তৈরি হয়: প্রদেয় বেতন ও অগ্রিম এর বিপরীতে রাখা হয়।',
      ),
    }),
    // Bank
    f('bank_name', 'text', t('Bank', 'ব্যাংক'), { validation: { maxLength: 120 } }),
    f('bank_branch', 'text', t('Branch', 'শাখা'), { validation: { maxLength: 120 } }),
    f('bank_account_name', 'text', t('Account name', 'হিসাবের নাম'), {
      validation: { maxLength: 120 },
    }),
    f('bank_account_no', 'text', t('Account number', 'হিসাব নম্বর'), {
      ...sensitive,
      validation: { maxLength: 30, pattern: '^[0-9-]+$' },
    }),
    f('bank_routing_no', 'text', t('Routing number', 'রাউটিং নম্বর'), {
      validation: { pattern: '^[0-9]{9}$' },
      help: t('9-digit BEFTN routing number.', '৯ অঙ্কের বিইএফটিএন রাউটিং নম্বর।'),
    }),
    // Payroll (feature-owned field groups)
    f('gross_salary', 'money', t('Gross salary', 'মোট বেতন'), {
      fieldGroup: 'payroll',
      sensitive: true,
      defaultAccess: 'hidden',
      validation: { min: 0 },
      help: t('Raised later by an increment.', 'পরে বেতন বৃদ্ধি দিয়ে বাড়ে।'),
    }),
    f('pf_member', 'boolean', t('PF member', 'পিএফ সদস্য'), { fieldGroup: 'pf', default: false }),
    f('tax_category', 'select', t('Income tax category', 'আয়করের শ্রেণি'), {
      fieldGroup: 'payroll',
      options: [
        { value: 'general', label: t('General', 'সাধারণ') },
        {
          value: 'female_senior',
          label: t('Women and people 65 or older', 'নারী ও ৬৫ বছর বা তদূর্ধ্ব'),
        },
        { value: 'disabled', label: t('Person with a disability', 'প্রতিবন্ধী ব্যক্তি') },
        { value: 'freedom_fighter', label: t('Gazetted freedom fighter', 'গেজেটভুক্ত মুক্তিযোদ্ধা') },
      ],
      help: t(
        'Decides the tax-free band. Empty: women and people 65 or older by gender and date of birth, otherwise general.',
        'করমুক্ত সীমা ঠিক করে। খালি থাকলে লিঙ্গ ও জন্মতারিখ দেখে নারী/৬৫+ নয়তো সাধারণ।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ lifecycle events

const EVENT_LABELS: Record<(typeof EVENT_TYPES)[number], Label> = {
  confirmation: t('Confirmation', 'স্থায়ীকরণ'),
  promotion: t('Promotion', 'পদোন্নতি'),
  transfer: t('Transfer', 'বদলি'),
  increment: t('Increment', 'বেতন বৃদ্ধি'),
  separation: t('Separation', 'চাকরি ছাড়া'),
};
const onlyFor = (...types: string[]) => ({
  hidden: { '!': { in: [{ var: 'event_type' }, types] } },
});

export const EVENT_STATES = {
  draft: { label: t('Draft', 'খসড়া'), color: 'neutral' },
  pending_approval: { label: t('Awaiting approval', 'অনুমোদনের অপেক্ষায়'), color: 'warning' },
  approved: { label: t('Approved', 'অনুমোদিত'), color: 'success' },
  cancelled: { label: t('Cancelled', 'বাতিল'), color: 'danger' },
} as const;
type State = keyof typeof EVENT_STATES;
export const statusField = (states: State[]) =>
  ro('status', 'select', t('Status', 'অবস্থা'), {
    default: 'draft',
    options: states.map((s) => ({ value: s, ...EVENT_STATES[s] })),
  });
const STATES: State[] = ['draft', 'pending_approval', 'approved', 'cancelled'];

export const employeeEvent = {
  key: EVENT_ENTITY,
  module: 'hr_payroll',
  table: 'hr_employee_events',
  label: t('Employee event', 'কর্মীর ঘটনা'),
  labelPlural: t('Employee events', 'কর্মীর ঘটনাসমূহ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reason'],
  permissionsKey: 'hr.event',
  auditLevel: 'full',
  numberSeries: HR_DOC_TYPES.event,
  hooks: [HOOK_KEYS.event],
  workflow: 'hr_employee_event',
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), {
      required: true,
      lookup: { entity: HOOK_KEYS.employee, displayField: 'full_name' },
    }),
    f('event_type', 'select', t('Event', 'ঘটনা'), {
      required: true,
      default: 'promotion',
      options: EVENT_TYPES.map((v) => ({ value: v, label: EVENT_LABELS[v] })),
    }),
    f('effective_date', 'date', t('Effective from', 'কার্যকর তারিখ'), { required: true }),
    f('to_designation_id', 'lookup', t('New designation', 'নতুন পদবি'), {
      ...lookup(HOOK_KEYS.designation),
      ...onlyFor('promotion'),
    }),
    f('to_grade_id', 'lookup', t('New grade', 'নতুন গ্রেড'), {
      ...lookup(HOOK_KEYS.grade),
      ...onlyFor('promotion'),
    }),
    f('to_department_id', 'lookup', t('New department', 'নতুন বিভাগ'), {
      ...lookup(HOOK_KEYS.department),
      ...onlyFor('transfer'),
    }),
    f('to_cost_center_id', 'lookup', t('New posting', 'নতুন কর্মস্থল'), {
      ...lookup('core_admin.cost_center'),
      ...onlyFor('transfer'),
    }),
    f('new_gross', 'money', t('New gross salary', 'নতুন মোট বেতন'), {
      ...onlyFor('increment'),
      validation: { min: 0 },
      help: t(
        'Applied to the employee’s gross on approval; the salary structure follows it (payroll).',
        'অনুমোদনে কর্মীর মোট বেতনে বসে; বেতন কাঠামো তা অনুসরণ করে (বেতন)।',
      ),
    }),
    f('separation_kind', 'select', t('Leaving by', 'যেভাবে ছাড়ছেন'), {
      ...onlyFor('separation'),
      options: [
        { value: 'resigned', label: t('Resignation', 'পদত্যাগ') },
        { value: 'terminated', label: t('Termination', 'বরখাস্ত') },
      ],
    }),
    f('last_working_day', 'date', t('Last working day', 'শেষ কর্মদিবস'), onlyFor('separation')),
    f('reason', 'textarea', t('Reason / remarks', 'কারণ / মন্তব্য'), {
      validation: { maxLength: 1000 },
    }),
    statusField(STATES),
    ro(
      'from_designation_id',
      'lookup',
      t('Designation before', 'আগের পদবি'),
      lookup(HOOK_KEYS.designation),
    ),
    ro('from_grade_id', 'lookup', t('Grade before', 'আগের গ্রেড'), lookup(HOOK_KEYS.grade)),
    ro(
      'from_department_id',
      'lookup',
      t('Department before', 'আগের বিভাগ'),
      lookup(HOOK_KEYS.department),
    ),
    ro(
      'from_cost_center_id',
      'lookup',
      t('Posting before', 'আগের কর্মস্থল'),
      lookup('core_admin.cost_center'),
    ),
    ro('from_gross', 'money', t('Gross before', 'আগের মোট বেতন'), {
      fieldGroup: 'payroll',
      sensitive: true,
      defaultAccess: 'hidden',
    }),
    ro('applied_on', 'date', t('Applied on', 'কার্যকর হয়েছে')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const eventWorkflow: WorkflowDefinitionInput = {
  key: 'hr_employee_event',
  entity: EVENT_ENTITY,
  stateField: 'status',
  initial: 'draft',
  states: STATES.map((s) => ({
    key: s,
    label: EVENT_STATES[s].label,
    color: EVENT_STATES[s].color,
    editable: s === 'draft',
    ...(s === 'cancelled' ? { final: true } : {}),
  })),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.eventApprove,
      approval: {
        steps: [
          {
            name: t('HR approval', 'এইচআর অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.event.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    {
      key: 'cancel',
      from: ['draft'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.eventCancel,
    },
  ],
};

// ------------------------------------------------------------------ holidays

export const holiday = {
  key: HOLIDAY_ENTITY,
  module: 'hr_payroll',
  table: 'hr_holidays',
  label: t('Holiday', 'ছুটির দিন'),
  labelPlural: t('Holidays', 'ছুটির দিনসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['name', 'name_bn'],
  permissionsKey: 'hr.holiday',
  auditLevel: 'changes',
  fields: [
    f('holiday_date', 'date', t('Date', 'তারিখ'), { required: true, unique: true }),
    ...nameFields,
    f('kind', 'select', t('Kind', 'ধরন'), {
      required: true,
      default: 'national',
      options: [
        { value: 'national', label: t('National', 'জাতীয়') },
        { value: 'festival', label: t('Festival (lunar)', 'উৎসব (চান্দ্র)') },
        { value: 'company', label: t('Company', 'প্রতিষ্ঠানের') },
        { value: 'other', label: t('Other', 'অন্যান্য') },
      ],
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const orgEntities = [
  department,
  designation,
  grade,
  shift,
  employee,
  employeeEvent,
  holiday,
];

// ------------------------------------------------------------------ forms and lists

const section = (
  key: string,
  label: Label | null,
  items: (string | { component: string; colSpan: 1 })[],
  columns: 1 | 2 = 2,
) => ({
  key,
  ...(label ? { label } : {}),
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});

export const orgForms: FormDefinitionInput[] = [
  {
    key: 'employee.default',
    entity: HOOK_KEYS.employee,
    label: t('Employee', 'কর্মী'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Profile', 'প্রোফাইল'),
          sections: [
            section('basic', null, [
              'code',
              'full_name',
              'full_name_bn',
              'gender',
              'dob',
              'blood_group',
              'nid',
              'tin',
              'status',
            ]),
          ],
        },
        {
          key: 'job',
          label: t('Job', 'চাকরি'),
          sections: [
            section('job', null, [
              'department_id',
              'designation_id',
              'grade_id',
              'cost_center_id',
              'shift_id',
              'reporting_manager_id',
              'employment_type',
              'joining_date',
              'confirmation_date',
              'last_working_day',
              'separation_reason',
              'party_id',
            ]),
          ],
        },
        {
          key: 'contacts',
          label: t('Contacts', 'যোগাযোগ'),
          sections: [
            section('contacts', null, ['phone', 'email', 'present_address', 'permanent_address']),
            section('emergency', t('In an emergency', 'জরুরি অবস্থায়'), [
              'emergency_name',
              'emergency_relation',
              'emergency_phone',
            ]),
          ],
        },
        {
          key: 'bank',
          label: t('Bank and pay', 'ব্যাংক ও বেতন'),
          sections: [
            section('bank', null, [
              'bank_name',
              'bank_branch',
              'bank_account_name',
              'bank_account_no',
              'bank_routing_no',
            ]),
            section('salary', t('Pay', 'বেতন'), ['gross_salary', 'pf_member', 'tax_category']),
            section('salary_breakdown', null, [{ component: 'hr.EmployeeSalary', colSpan: 1 }], 1),
          ],
        },
        {
          key: 'service',
          label: t('Service record', 'চাকরির ইতিহাস'),
          sections: [
            section('history', null, [{ component: 'hr.EmployeeHistory', colSpan: 1 }], 1),
          ],
        },
        {
          key: 'leave',
          label: t('Leave', 'ছুটি'),
          sections: [section('balances', null, [{ component: 'hr.LeaveBalances', colSpan: 1 }], 1)],
        },
        {
          key: 'attendance',
          label: t('Attendance', 'হাজিরা'),
          sections: [section('month', null, [{ component: 'hr.AttendanceMonth', colSpan: 1 }], 1)],
        },
      ],
    },
  },
  {
    key: 'employee_event.default',
    entity: EVENT_ENTITY,
    label: t('Employee event', 'কর্মীর ঘটনা'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Employee event', 'কর্মীর ঘটনা'),
          sections: [
            section('main', null, [
              'doc_no',
              'employee_id',
              'event_type',
              'effective_date',
              'status',
            ]),
            section('change', t('The change', 'পরিবর্তন'), [
              'to_designation_id',
              'to_grade_id',
              'to_department_id',
              'to_cost_center_id',
              'new_gross',
              'separation_kind',
              'last_working_day',
              'reason',
            ]),
            section('before', t('Before (kept on approval)', 'আগে (অনুমোদনে সংরক্ষিত)'), [
              'from_designation_id',
              'from_grade_id',
              'from_department_id',
              'from_cost_center_id',
              'from_gross',
              'applied_on',
              'cancelled_on',
              'cancel_reason',
            ]),
          ],
        },
      ],
    },
  },
];

export const orgViews: ViewDefinitionInput[] = [
  {
    key: 'employee.list',
    entity: HOOK_KEYS.employee,
    type: 'table',
    columns: [
      { field: 'code', width: 120 },
      { field: 'full_name' },
      { field: 'department_id' },
      { field: 'designation_id' },
      { field: 'cost_center_id' },
      { field: 'joining_date' },
      { field: 'status' },
    ],
    quickFilters: ['department_id', 'designation_id', 'cost_center_id', 'status'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'department.list',
    entity: HOOK_KEYS.department,
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'parent_id' }, { field: 'active' }],
    quickFilters: ['active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'employee_event.list',
    entity: EVENT_ENTITY,
    label: t('Employee events', 'কর্মীর ঘটনাসমূহ'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'employee_id' },
      { field: 'event_type' },
      { field: 'effective_date' },
      { field: 'status' },
    ],
    quickFilters: ['event_type', 'status'],
    sort: [{ field: 'effective_date', dir: 'desc' }],
  },
  {
    key: 'holiday.list',
    entity: HOLIDAY_ENTITY,
    type: 'table',
    columns: [
      { field: 'holiday_date' },
      { field: 'name' },
      { field: 'name_bn' },
      { field: 'kind' },
    ],
    quickFilters: ['kind'],
    sort: [{ field: 'holiday_date', dir: 'asc' }],
  },
];
