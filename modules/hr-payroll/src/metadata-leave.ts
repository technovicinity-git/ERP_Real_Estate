// Leave metadata (P7-02; 08-MODULES/hr-payroll.md "HR"): leave types with their terms (BD Labour
// Act 2006 defaults loaded on request), leave applications with the approval workflow, the
// lists (the leave calendar is the applications list by date) and the settings (weekly off days,
// the fixed-date holiday template). Studio may relabel and extend it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HR_DOC_TYPES } from './employee-service.js';
import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { HR_SETTINGS, LEAVE_ENTITY, LEAVE_TYPE_ENTITY } from './leave-service.js';
import { EVENT_STATES, statusField } from './metadata-org.js';
import { BD_FIXED_HOLIDAYS } from './rules.js';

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

export const leaveType = {
  key: LEAVE_TYPE_ENTITY,
  module: 'hr_payroll',
  table: 'hr_leave_types',
  label: t('Leave type', 'ছুটির ধরন'),
  labelPlural: t('Leave types', 'ছুটির ধরনসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'hr.leave_type',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.leaveType],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 10, pattern: '^[A-Z0-9-]+$' },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 80 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 80 } }),
    f('entitlement_days', 'decimal', t('Days a year', 'বছরে দিন'), {
      required: true,
      default: '0',
      precision: 1,
      validation: { min: 0, max: 366 },
      help: t(
        'Per days worked: the most a year (0 = no cap).',
        'কর্মদিবস অনুযায়ী হলে: বছরে সর্বোচ্চ (০ = সীমা নেই)।',
      ),
    }),
    f('accrual', 'select', t('Earned', 'অর্জন'), {
      required: true,
      default: 'yearly',
      options: [
        { value: 'yearly', label: t('All on 1 January', '১ জানুয়ারিতে সব') },
        { value: 'monthly', label: t('A twelfth each month', 'প্রতি মাসে এক-দ্বাদশাংশ') },
        { value: 'per_days_worked', label: t('By days worked', 'কর্মদিবস অনুযায়ী') },
        { value: 'none', label: t('No balance (e.g. unpaid)', 'ব্যালান্স নেই (যেমন বিনা বেতন)') },
      ],
    }),
    f('days_per_leave_day', 'int', t('Days worked for one day', 'এক দিনের জন্য কর্মদিবস'), {
      validation: { min: 1, max: 365 },
      hidden: { '!=': [{ var: 'accrual' }, 'per_days_worked'] },
      help: t('BD earned leave: 18.', 'বাংলাদেশে অর্জিত ছুটি: ১৮।'),
    }),
    f('carry_forward_max', 'decimal', t('Carry forward up to', 'পরের বছরে সর্বোচ্চ'), {
      required: true,
      default: '0',
      precision: 1,
      validation: { min: 0, max: 999 },
    }),
    f('min_service_days', 'int', t('After days of service', 'চাকরির কত দিন পর'), {
      required: true,
      default: 0,
      validation: { min: 0, max: 3650 },
    }),
    f('gender', 'select', t('For', 'যাদের জন্য'), {
      required: true,
      default: 'any',
      options: [
        { value: 'any', label: t('Everyone', 'সবার') },
        { value: 'female', label: t('Women', 'নারী') },
        { value: 'male', label: t('Men', 'পুরুষ') },
      ],
    }),
    f(
      'count_off_days',
      'boolean',
      t('Counts days off and holidays', 'সাপ্তাহিক ও সরকারি ছুটিও গণ্য'),
      {
        default: false,
        help: t('Maternity leave counts calendar days.', 'মাতৃত্বকালীন ছুটিতে সব দিন গণ্য হয়।'),
      },
    ),
    f('half_day_allowed', 'boolean', t('Half days', 'অর্ধদিবস'), { default: true }),
    f('allow_negative', 'boolean', t('May go below zero', 'শূন্যের নিচে যেতে পারে'), {
      default: false,
    }),
    f('paid', 'boolean', t('Paid', 'সবেতন'), { default: true }),
    f('encashable', 'boolean', t('Encashable', 'নগদায়নযোগ্য'), {
      default: false,
      help: t('Paid out at separation (payroll).', 'চাকরি ছাড়ার সময় পরিশোধ (বেতন)।'),
    }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
  ],
} satisfies EntityDefinitionInput;

const STATES = ['draft', 'pending_approval', 'approved', 'cancelled'] as const;

export const leave = {
  key: LEAVE_ENTITY,
  module: 'hr_payroll',
  table: 'hr_leaves',
  label: t('Leave application', 'ছুটির আবেদন'),
  labelPlural: t('Leave applications', 'ছুটির আবেদনসমূহ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reason'],
  permissionsKey: 'hr.leave',
  auditLevel: 'changes',
  numberSeries: HR_DOC_TYPES.leave,
  hooks: [HOOK_KEYS.leave],
  workflow: 'hr_leave',
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), {
      required: true,
      lookup: { entity: HOOK_KEYS.employee, displayField: 'full_name' },
    }),
    f('leave_type_id', 'lookup', t('Leave type', 'ছুটির ধরন'), {
      required: true,
      lookup: { entity: LEAVE_TYPE_ENTITY, displayField: 'name' },
    }),
    f('from_date', 'date', t('From', 'থেকে'), { required: true }),
    f('to_date', 'date', t('To', 'পর্যন্ত'), { required: true }),
    f('half_day', 'boolean', t('Half day', 'অর্ধদিবস'), { default: false }),
    ro('days', 'decimal', t('Days', 'দিন'), {
      precision: 1,
      help: t(
        'Working days, without weekly off days and holidays (worked out when saved).',
        'সাপ্তাহিক ও সরকারি ছুটি বাদে কর্মদিবস (সংরক্ষণে হিসাব হয়)।',
      ),
    }),
    f('reason', 'textarea', t('Reason', 'কারণ'), { validation: { maxLength: 500 } }),
    f('contact_during_leave', 'phone', t('Contact during leave', 'ছুটিতে যোগাযোগ')),
    statusField([...STATES]),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const leaveWorkflow: WorkflowDefinitionInput = {
  key: 'hr_leave',
  entity: LEAVE_ENTITY,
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
      condition: { '>': [{ var: 'days' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.leaveApprove,
      approval: {
        steps: [
          {
            name: t('Leave approval', 'ছুটি অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.leave.approve' }],
            rule: 'any',
            slaHours: 24,
          },
        ],
      },
    },
    {
      key: 'cancel',
      from: ['draft', 'approved'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.leaveCancel,
    },
  ],
};

export const leaveEntities = [leaveType, leave];

const section = (key: string, label: Label | null, items: string[]) => ({
  key,
  ...(label ? { label } : {}),
  columns: 2 as const,
  items: items.map((field) => ({ field })),
});

export const leaveForms: FormDefinitionInput[] = [
  {
    key: 'leave.default',
    entity: LEAVE_ENTITY,
    label: t('Leave application', 'ছুটির আবেদন'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Leave application', 'ছুটির আবেদন'),
          sections: [
            section('main', null, [
              'doc_no',
              'status',
              'employee_id',
              'leave_type_id',
              'from_date',
              'to_date',
              'half_day',
              'days',
              'reason',
              'contact_during_leave',
            ]),
            section('decision', t('Decision', 'সিদ্ধান্ত'), [
              'approved_on',
              'cancelled_on',
              'cancel_reason',
            ]),
          ],
        },
      ],
    },
  },
];

export const leaveViews: ViewDefinitionInput[] = [
  {
    key: 'leave.list',
    entity: LEAVE_ENTITY,
    label: t('Leave calendar', 'ছুটির ক্যালেন্ডার'),
    type: 'table',
    columns: [
      { field: 'from_date' },
      { field: 'to_date' },
      { field: 'employee_id' },
      { field: 'leave_type_id' },
      { field: 'days', aggregate: 'sum' },
      { field: 'status' },
      { field: 'doc_no' },
    ],
    quickFilters: ['status', 'leave_type_id', 'employee_id'],
    sort: [{ field: 'from_date', dir: 'desc' }],
  },
  {
    key: 'leave_type.list',
    entity: LEAVE_TYPE_ENTITY,
    type: 'table',
    columns: [
      { field: 'code' },
      { field: 'name' },
      { field: 'entitlement_days' },
      { field: 'accrual' },
      { field: 'carry_forward_max' },
      { field: 'paid' },
      { field: 'active' },
    ],
    quickFilters: ['active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
];

export const hrSettings: SettingDefinition[] = [
  {
    key: HR_SETTINGS.weeklyOff,
    type: 'select',
    label: t('Weekly off days', 'সাপ্তাহিক ছুটি'),
    help: t(
      'Not counted as leave days (unless the leave type counts them) nor as absence.',
      'ছুটির দিনে গণ্য হয় না (ধরন গণ্য না করলে), অনুপস্থিতিও নয়।',
    ),
    default: 'fri',
    options: [
      { value: 'fri', label: t('Friday', 'শুক্রবার') },
      { value: 'fri_sat', label: t('Friday and Saturday', 'শুক্র ও শনিবার') },
      { value: 'sat_sun', label: t('Saturday and Sunday', 'শনি ও রবিবার') },
      { value: 'sun', label: t('Sunday', 'রবিবার') },
      { value: 'none', label: t('None', 'নেই') },
    ],
    vendorLocked: false,
    group: 'leave',
  },
  {
    key: HR_SETTINGS.fixedHolidays,
    type: 'json',
    label: t('Fixed-date holidays', 'নির্দিষ্ট তারিখের ছুটি'),
    help: t(
      'The list "Load fixed-date holidays" adds each year: date as MM-DD, name and Bangla name. Lunar holidays (Eid, Puja…) are added yearly.',
      '"নির্দিষ্ট তারিখের ছুটি যোগ" প্রতি বছর যে তালিকা যোগ করে: তারিখ MM-DD, নাম ও বাংলা নাম। চান্দ্র ছুটি (ঈদ, পূজা…) প্রতি বছর যোগ করুন।',
    ),
    default: BD_FIXED_HOLIDAYS,
    vendorLocked: false,
    group: 'leave',
  },
];
