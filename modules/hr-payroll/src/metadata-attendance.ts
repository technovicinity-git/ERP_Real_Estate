// Attendance metadata (P7-03, feature hr_payroll.attendance): the day record (written by imports
// and approved corrections, or entered by hand where there is no device), attendance corrections
// with their approval workflow, the lists, the rule settings and the monthly report. The import
// screen is /hr/attendance/import; the employee's month is the coded card `hr.AttendanceMonth`.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ReportDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { ADJUSTMENT_ENTITY, ATTENDANCE_ENTITY, ATTENDANCE_SETTINGS } from './attendance-service.js';
import { HR_DOC_TYPES } from './employee-service.js';
import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { EVENT_STATES, statusField } from './metadata-org.js';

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
const employeeLookup = { lookup: { entity: HOOK_KEYS.employee, displayField: 'full_name' } };

export const ATTENDANCE_STATUS_LABELS = {
  present: { label: t('Present', 'উপস্থিত'), color: 'success' },
  late: { label: t('Late', 'দেরি'), color: 'warning' },
  half_day: { label: t('Half day', 'অর্ধদিবস'), color: 'warning' },
  absent: { label: t('Absent', 'অনুপস্থিত'), color: 'danger' },
  leave: { label: t('Leave', 'ছুটি'), color: 'info' },
  holiday: { label: t('Holiday', 'সরকারি ছুটি'), color: 'neutral' },
  weekly_off: { label: t('Day off', 'সাপ্তাহিক ছুটি'), color: 'neutral' },
} as const;
const statusOptions = (keys: (keyof typeof ATTENDANCE_STATUS_LABELS)[]) =>
  keys.map((value) => ({ value, ...ATTENDANCE_STATUS_LABELS[value] }));

export const attendance = {
  key: ATTENDANCE_ENTITY,
  module: 'hr_payroll',
  table: 'hr_attendance',
  label: t('Attendance', 'হাজিরা'),
  labelPlural: t('Attendance', 'হাজিরা'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'work_date',
  searchFields: ['note'],
  permissionsKey: 'hr.attendance',
  auditLevel: 'changes',
  hooks: [ATTENDANCE_ENTITY],
  fields: [
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), { required: true, ...employeeLookup }),
    f('work_date', 'date', t('Date', 'তারিখ'), { required: true }),
    f('in_time', 'time', t('In', 'প্রবেশ')),
    f('out_time', 'time', t('Out', 'প্রস্থান')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      required: true,
      default: 'present',
      options: statusOptions([
        'present',
        'late',
        'half_day',
        'absent',
        'leave',
        'holiday',
        'weekly_off',
      ]),
      help: t(
        'Worked out from the in and out times when they are entered.',
        'প্রবেশ ও প্রস্থানের সময় দিলে তা থেকে হিসাব হয়।',
      ),
    }),
    ro('shift_id', 'lookup', t('Shift', 'শিফট'), { lookup: { entity: HOOK_KEYS.shift } }),
    ro('worked_minutes', 'int', t('Minutes worked', 'কাজের মিনিট')),
    ro('late_minutes', 'int', t('Minutes late', 'দেরির মিনিট')),
    ro('early_minutes', 'int', t('Left early (minutes)', 'আগে প্রস্থান (মিনিট)')),
    ro('overtime_minutes', 'int', t('Overtime (minutes)', 'অতিরিক্ত কাজ (মিনিট)')),
    ro('incomplete', 'boolean', t('One punch only', 'শুধু একটি পাঞ্চ')),
    ro('source', 'select', t('Recorded by', 'যেভাবে রেকর্ড'), {
      default: 'manual',
      options: [
        { value: 'import', label: t('Device import', 'ডিভাইস থেকে আমদানি') },
        { value: 'manual', label: t('By hand', 'হাতে') },
        { value: 'adjustment', label: t('Correction', 'সংশোধন') },
        { value: 'system', label: t('System', 'সিস্টেম') },
      ],
    }),
    ro('adjusted', 'boolean', t('Corrected', 'সংশোধিত')),
    ro('note', 'text', t('Note', 'নোট')),
  ],
} satisfies EntityDefinitionInput;

const STATES = ['draft', 'pending_approval', 'approved', 'cancelled'] as const;

export const attendanceAdjustment = {
  key: ADJUSTMENT_ENTITY,
  module: 'hr_payroll',
  table: 'hr_attendance_adjustments',
  label: t('Attendance correction', 'হাজিরা সংশোধন'),
  labelPlural: t('Attendance corrections', 'হাজিরা সংশোধনসমূহ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reason'],
  permissionsKey: 'hr.attendance_adjustment',
  auditLevel: 'full',
  numberSeries: HR_DOC_TYPES.attendanceAdjustment,
  hooks: [ADJUSTMENT_ENTITY],
  workflow: 'hr_attendance_adjustment',
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), { required: true, ...employeeLookup }),
    f('work_date', 'date', t('Date', 'তারিখ'), { required: true }),
    f('in_time', 'time', t('In', 'প্রবেশ')),
    f('out_time', 'time', t('Out', 'প্রস্থান')),
    f('new_status', 'select', t('Set the day to', 'দিনটি হবে'), {
      options: statusOptions(['present', 'late', 'half_day', 'absent']),
      help: t('Leave empty to work it out from the times.', 'সময় থেকে হিসাব করতে খালি রাখুন।'),
    }),
    f('reason', 'textarea', t('Reason', 'কারণ'), {
      required: true,
      validation: { maxLength: 500 },
    }),
    statusField([...STATES]),
    ro('applied_on', 'date', t('Applied on', 'প্রয়োগের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const adjustmentWorkflow: WorkflowDefinitionInput = {
  key: 'hr_attendance_adjustment',
  entity: ADJUSTMENT_ENTITY,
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
      serviceHook: WORKFLOW_HOOKS.adjustmentApprove,
      approval: {
        steps: [
          {
            name: t('Attendance correction approval', 'হাজিরা সংশোধন অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.attendance.approve' }],
            rule: 'any',
            slaHours: 24,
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
      serviceHook: WORKFLOW_HOOKS.adjustmentCancel,
    },
  ],
};

export const attendanceEntities = [attendance, attendanceAdjustment];

const section = (key: string, label: Label | null, items: string[]) => ({
  key,
  ...(label ? { label } : {}),
  columns: 2 as const,
  items: items.map((field) => ({ field })),
});

export const attendanceForms: FormDefinitionInput[] = [
  {
    key: 'attendance.default',
    entity: ATTENDANCE_ENTITY,
    label: t('Attendance', 'হাজিরা'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Attendance', 'হাজিরা'),
          sections: [
            section('day', null, ['employee_id', 'work_date', 'in_time', 'out_time', 'status']),
            section('worked', t('Worked out', 'হিসাব'), [
              'shift_id',
              'worked_minutes',
              'late_minutes',
              'early_minutes',
              'overtime_minutes',
              'incomplete',
              'source',
              'adjusted',
              'note',
            ]),
          ],
        },
      ],
    },
  },
  {
    key: 'attendance_adjustment.default',
    entity: ADJUSTMENT_ENTITY,
    label: t('Attendance correction', 'হাজিরা সংশোধন'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Attendance correction', 'হাজিরা সংশোধন'),
          sections: [
            section('main', null, [
              'doc_no',
              'status',
              'employee_id',
              'work_date',
              'in_time',
              'out_time',
              'new_status',
              'reason',
            ]),
            section('decision', t('Decision', 'সিদ্ধান্ত'), [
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

export const attendanceViews: ViewDefinitionInput[] = [
  {
    key: 'attendance.list',
    entity: ATTENDANCE_ENTITY,
    type: 'table',
    columns: [
      { field: 'work_date' },
      { field: 'employee_id' },
      { field: 'status' },
      { field: 'in_time' },
      { field: 'out_time' },
      { field: 'late_minutes' },
      { field: 'overtime_minutes', aggregate: 'sum' },
      { field: 'source' },
    ],
    quickFilters: ['status', 'employee_id', 'source'],
    sort: [{ field: 'work_date', dir: 'desc' }],
  },
  {
    key: 'attendance_adjustment.list',
    entity: ADJUSTMENT_ENTITY,
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'work_date' },
      { field: 'employee_id' },
      { field: 'in_time' },
      { field: 'out_time' },
      { field: 'new_status' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'employee_id'],
    sort: [{ field: 'work_date', dir: 'desc' }],
  },
];

export const attendanceSettings: SettingDefinition[] = [
  {
    key: ATTENDANCE_SETTINGS.halfDayMinutes,
    type: 'int',
    label: t('Half day below (minutes worked)', 'অর্ধদিবস (কাজের মিনিট এর কম)'),
    help: t(
      'A day with less work than this counts as half a day. 0 = never.',
      'এর কম কাজ হলে অর্ধদিবস গণ্য হয়। ০ = কখনো নয়।',
    ),
    default: 240,
    min: 0,
    max: 1440,
    vendorLocked: false,
    group: 'attendance',
  },
  {
    key: ATTENDANCE_SETTINGS.overtimeMinMinutes,
    type: 'int',
    label: t('Overtime from (minutes after the shift)', 'অতিরিক্ত কাজ (শিফটের পর মিনিট)'),
    help: t(
      'Staying on less than this after the shift ends is not overtime.',
      'শিফট শেষে এর কম সময় থাকলে অতিরিক্ত কাজ গণ্য হয় না।',
    ),
    default: 30,
    min: 0,
    max: 600,
    vendorLocked: false,
    group: 'attendance',
  },
  {
    key: ATTENDANCE_SETTINGS.latesPerAbsent,
    type: 'int',
    label: t('Late days for one day absent', 'কত দিন দেরিতে এক দিন অনুপস্থিত'),
    help: t(
      'Payroll counts one day absent for every so many late days in a month. 0 = never.',
      'মাসে এত দিন দেরি হলে বেতনে এক দিন অনুপস্থিত গণ্য হয়। ০ = কখনো নয়।',
    ),
    default: 3,
    min: 0,
    max: 31,
    vendorLocked: false,
    group: 'attendance',
  },
];

const n = (key: string, label: Label) => ({ key, expr: key, label, format: 'number' as const });

export const attendanceReports: ReportDefinitionInput[] = [
  {
    key: 'hr.attendance_summary',
    label: t('Attendance summary', 'হাজিরা সারাংশ'),
    description: t(
      'Each employee’s month: days present, late, half, absent, on leave, holidays and days off, and overtime hours.',
      'প্রত্যেক কর্মীর মাস: উপস্থিত, দেরি, অর্ধদিবস, অনুপস্থিত, ছুটি, সরকারি ও সাপ্তাহিক ছুটির দিন এবং অতিরিক্ত কাজের ঘণ্টা।',
    ),
    category: 'hr',
    source: { sqlView: 'rpt_hr_attendance_monthly', scope: { permission: 'hr.attendance.read' } },
    params: [
      { key: 'from', type: 'date', label: t('From', 'থেকে') },
      { key: 'to', type: 'date', label: t('To', 'পর্যন্ত') },
      {
        key: 'employee',
        type: 'lookup',
        label: t('Employee', 'কর্মী'),
        lookupEntity: HOOK_KEYS.employee,
      },
    ],
    filters: [
      { field: 'first_day', op: 'gte', param: 'from' },
      { field: 'first_day', op: 'lte', param: 'to' },
      { field: 'employee_id', op: 'eq', param: 'employee' },
    ],
    columns: [
      { key: 'month', expr: 'month', label: t('Month', 'মাস') },
      { key: 'employee_code', expr: 'employee_code', label: t('Employee ID', 'কর্মী আইডি') },
      { key: 'employee_name', expr: 'employee_name', label: t('Name', 'নাম') },
      n('present_days', t('Present', 'উপস্থিত')),
      n('late_days', t('Late', 'দেরি')),
      n('half_days', t('Half days', 'অর্ধদিবস')),
      n('absent_days', t('Absent', 'অনুপস্থিত')),
      n('leave_days', t('Leave', 'ছুটি')),
      n('holidays', t('Holidays', 'সরকারি ছুটি')),
      n('weekly_off_days', t('Days off', 'সাপ্তাহিক ছুটি')),
      n('overtime_hours', t('Overtime hours', 'অতিরিক্ত কাজের ঘণ্টা')),
      n('incomplete_days', t('One punch only', 'শুধু একটি পাঞ্চ')),
    ],
    orderBy: [
      { expr: 'month', dir: 'desc' },
      { expr: 'employee_code', dir: 'asc' },
    ],
  },
];
