// Salary metadata (P7-04, feature hr_payroll.payroll): salary components, structures (their
// lines may override a component's calculation; the coded card `hr.SalaryPreview` tries a gross),
// employees' salaries with the computed breakdown and the approval workflow. The employee's pay
// tab shows the coded card `hr.EmployeeSalary` (current breakdown and every salary on record).
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HR_DOC_TYPES } from './employee-service.js';
import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { EVENT_STATES, statusField } from './metadata-org.js';
import { SALARY_ENTITIES } from './salary-service.js';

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

const KIND_OPTIONS = [
  { value: 'earning', label: t('Earning', 'আয়') },
  { value: 'deduction', label: t('Deduction', 'কর্তন') },
];
const ROLE_OPTIONS = [
  { value: 'basic', label: t('Basic salary', 'মূল বেতন') },
  { value: 'house_rent', label: t('House rent', 'বাড়িভাড়া') },
  { value: 'medical', label: t('Medical', 'চিকিৎসা') },
  { value: 'conveyance', label: t('Conveyance', 'যাতায়াত') },
  { value: 'overtime', label: t('Overtime', 'অতিরিক্ত কাজ') },
  { value: 'allowance', label: t('Other allowance', 'অন্যান্য ভাতা') },
  { value: 'pf', label: t('Provident fund', 'ভবিষ্য তহবিল') },
  { value: 'tax', label: t('Income tax', 'আয়কর') },
  { value: 'loan', label: t('Loan installment', 'ঋণের কিস্তি') },
  { value: 'advance', label: t('Advance', 'অগ্রিম') },
  { value: 'absence', label: t('Absence', 'অনুপস্থিতি') },
  { value: 'other', label: t('Other', 'অন্যান্য') },
];
const CALC_OPTIONS = [
  { value: 'fixed', label: t('Fixed amount', 'নির্দিষ্ট অঙ্ক') },
  { value: 'pct_basic', label: t('% of basic', 'মূল বেতনের %') },
  { value: 'pct_gross', label: t('% of gross', 'মোট বেতনের %') },
  { value: 'formula', label: t('Formula', 'সূত্র') },
  { value: 'remainder', label: t('The rest of gross', 'মোট বেতনের বাকি অংশ') },
  { value: 'payroll', label: t('Worked out by the payroll run', 'বেতন প্রস্তুতিতে হিসাব') },
];
const FORMULA_HELP = t(
  'JSONLogic, e.g. {"*": [{"var": "basic"}, 0.1]}. Reads gross, basic, pf_member, the payroll run’s absent_days, late_absent_days, payable_days, ot_hours, days_in_month, and components listed before it by code in small letters.',
  'JSONLogic, যেমন {"*": [{"var": "basic"}, 0.1]}। পড়তে পারে gross, basic, pf_member, বেতন প্রস্তুতির absent_days, late_absent_days, payable_days, ot_hours, days_in_month এবং আগে থাকা উপাদান (কোড ছোট হাতের অক্ষরে)।',
);
const calcIs = (...calcs: string[]) => ({
  hidden: { '!': { in: [{ var: 'calc' }, calcs] } },
});

export const salaryComponent = {
  key: SALARY_ENTITIES.component,
  module: 'hr_payroll',
  table: 'hr_salary_components',
  label: t('Salary component', 'বেতনের উপাদান'),
  labelPlural: t('Salary components', 'বেতনের উপাদানসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'hr.salary_component',
  auditLevel: 'full',
  hooks: [SALARY_ENTITIES.component],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z][A-Z0-9_]*$' },
      help: t(
        'Capitals, e.g. HOUSE_RENT; formulas read it as house_rent.',
        'বড় হাতের অক্ষর, যেমন HOUSE_RENT; সূত্রে house_rent।',
      ),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 80 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 80 } }),
    f('kind', 'select', t('Earning or deduction', 'আয় না কর্তন'), {
      required: true,
      default: 'earning',
      options: KIND_OPTIONS,
    }),
    f('role', 'select', t('Used by payroll as', 'বেতনে যে হিসেবে'), {
      required: true,
      default: 'allowance',
      options: ROLE_OPTIONS,
    }),
    f('calc', 'select', t('Worked out as', 'হিসাবের ধরন'), {
      required: true,
      default: 'fixed',
      options: CALC_OPTIONS,
    }),
    f('value', 'decimal', t('Amount or %', 'অঙ্ক বা %'), {
      default: '0',
      precision: 4,
      validation: { min: 0 },
      ...calcIs('fixed', 'pct_basic', 'pct_gross'),
    }),
    f('formula', 'json', t('Formula', 'সূত্র'), { help: FORMULA_HELP, ...calcIs('formula') }),
    f('in_gross', 'boolean', t('Part of gross', 'মোট বেতনের অংশ'), {
      default: true,
      help: t(
        'Overtime and bonuses are paid on top of gross.',
        'অতিরিক্ত কাজ ও বোনাস মোট বেতনের বাইরে।',
      ),
    }),
    f('taxable', 'boolean', t('Taxable', 'করযোগ্য'), { default: true }),
    f('sort_order', 'int', t('Order', 'ক্রম'), { default: 100, validation: { min: 0, max: 9999 } }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
  ],
} satisfies EntityDefinitionInput;

export const salaryStructureLine = {
  key: SALARY_ENTITIES.structureLine,
  module: 'hr_payroll',
  table: 'hr_salary_structure_lines',
  label: t('Structure line', 'কাঠামোর লাইন'),
  labelPlural: t('Structure lines', 'কাঠামোর লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'component_id',
  permissionsKey: 'hr.salary_structure',
  fields: [
    f('structure_id', 'lookup', t('Structure', 'কাঠামো'), {
      lookup: { entity: SALARY_ENTITIES.structure },
    }),
    f('component_id', 'lookup', t('Component', 'উপাদান'), {
      required: true,
      lookup: { entity: SALARY_ENTITIES.component, displayField: 'name' },
    }),
    f('calc', 'select', t('Worked out as (blank = the component’s)', 'হিসাব (খালি = উপাদানের)'), {
      options: CALC_OPTIONS,
    }),
    f('value', 'decimal', t('Amount or %', 'অঙ্ক বা %'), {
      precision: 4,
      validation: { min: 0 },
    }),
    f('formula', 'json', t('Formula', 'সূত্র'), { help: FORMULA_HELP }),
    f('sort_order', 'int', t('Order', 'ক্রম'), { validation: { min: 0, max: 9999 } }),
  ],
} satisfies EntityDefinitionInput;

export const salaryStructure = {
  key: SALARY_ENTITIES.structure,
  module: 'hr_payroll',
  table: 'hr_salary_structures',
  label: t('Salary structure', 'বেতন কাঠামো'),
  labelPlural: t('Salary structures', 'বেতন কাঠামোসমূহ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'hr.salary_structure',
  auditLevel: 'full',
  hooks: [SALARY_ENTITIES.structure],
  children: [{ key: 'lines', entity: SALARY_ENTITIES.structureLine, parentField: 'structure_id' }],
  fields: [
    f('code', 'text', t('Code', 'কোড'), {
      required: true,
      unique: true,
      validation: { maxLength: 20, pattern: '^[A-Z0-9-]+$' },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
    f('description', 'textarea', t('Description', 'বিবরণ'), { validation: { maxLength: 500 } }),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    f('lines', 'table', t('Components', 'উপাদানসমূহ'), {
      table: { entity: SALARY_ENTITIES.structureLine, parentField: 'structure_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const employeeSalaryLine = {
  key: SALARY_ENTITIES.salaryLine,
  module: 'hr_payroll',
  table: 'hr_employee_salary_lines',
  label: t('Salary line', 'বেতনের লাইন'),
  labelPlural: t('Salary lines', 'বেতনের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'name',
  permissionsKey: 'hr.salary',
  fields: [
    ro('salary_id', 'lookup', t('Salary', 'বেতন'), { lookup: { entity: SALARY_ENTITIES.salary } }),
    ro('code', 'text', t('Code', 'কোড')),
    ro('name', 'text', t('Component', 'উপাদান')),
    ro('kind', 'select', t('Earning or deduction', 'আয় না কর্তন'), { options: KIND_OPTIONS }),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
  ],
} satisfies EntityDefinitionInput;

const STATES = ['draft', 'pending_approval', 'approved', 'cancelled'] as const;

export const employeeSalary = {
  key: SALARY_ENTITIES.salary,
  module: 'hr_payroll',
  table: 'hr_employee_salaries',
  label: t('Employee salary', 'কর্মীর বেতন'),
  labelPlural: t('Employee salaries', 'কর্মীদের বেতন'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'hr.salary',
  auditLevel: 'full',
  numberSeries: HR_DOC_TYPES.salary,
  hooks: [SALARY_ENTITIES.salary],
  workflow: 'hr_employee_salary',
  children: [{ key: 'lines', entity: SALARY_ENTITIES.salaryLine, parentField: 'salary_id' }],
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), {
      required: true,
      lookup: { entity: HOOK_KEYS.employee, displayField: 'full_name' },
    }),
    f('structure_id', 'lookup', t('Salary structure', 'বেতন কাঠামো'), {
      required: true,
      lookup: { entity: SALARY_ENTITIES.structure, displayField: 'name' },
    }),
    f('gross', 'money', t('Gross salary', 'মোট বেতন'), {
      required: true,
      validation: { min: 1 },
    }),
    f('effective_from', 'date', t('Effective from', 'কার্যকর তারিখ'), { required: true }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 200 } }),
    ro('earnings', 'money', t('Earnings', 'আয়')),
    ro('deductions', 'money', t('Deductions', 'কর্তন')),
    ro('net', 'money', t('Net pay', 'নিট বেতন')),
    ro('source', 'select', t('From', 'উৎস'), {
      default: 'manual',
      options: [
        { value: 'manual', label: t('Entered', 'প্রবিষ্ট') },
        { value: 'increment', label: t('Increment', 'বেতন বৃদ্ধি') },
      ],
    }),
    ro('event_id', 'lookup', t('Increment', 'বেতন বৃদ্ধি'), {
      lookup: { entity: HOOK_KEYS.event, displayField: 'doc_no' },
    }),
    statusField([...STATES]),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    ro('lines', 'table', t('Breakdown', 'বিভাজন'), {
      table: { entity: SALARY_ENTITIES.salaryLine, parentField: 'salary_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const salaryWorkflow: WorkflowDefinitionInput = {
  key: 'hr_employee_salary',
  entity: SALARY_ENTITIES.salary,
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
      condition: { '>': [{ var: 'net' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.salaryApprove,
      approval: {
        steps: [
          {
            name: t('Salary approval', 'বেতন অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.salary.approve' }],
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
      serviceHook: WORKFLOW_HOOKS.salaryCancel,
    },
  ],
};

export const salaryEntities = [
  salaryComponent,
  salaryStructureLine,
  salaryStructure,
  employeeSalaryLine,
  employeeSalary,
];

type Item = string | { component: string; colSpan: 1 };
const section = (key: string, label: Label | null, items: Item[], columns: 1 | 2 = 2) => ({
  key,
  ...(label ? { label } : {}),
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});

export const salaryForms: FormDefinitionInput[] = [
  {
    key: 'salary_structure.default',
    entity: SALARY_ENTITIES.structure,
    label: t('Salary structure', 'বেতন কাঠামো'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Salary structure', 'বেতন কাঠামো'),
          sections: [
            section('main', null, ['code', 'name', 'name_bn', 'active', 'description']),
            section('lines', null, ['lines'], 1),
            section('preview', null, [{ component: 'hr.SalaryPreview', colSpan: 1 }], 1),
          ],
        },
      ],
    },
  },
  {
    key: 'employee_salary.default',
    entity: SALARY_ENTITIES.salary,
    label: t('Employee salary', 'কর্মীর বেতন'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Employee salary', 'কর্মীর বেতন'),
          sections: [
            section('main', null, [
              'doc_no',
              'status',
              'employee_id',
              'structure_id',
              'gross',
              'effective_from',
              'note',
              'source',
              'event_id',
            ]),
            section('totals', t('Pay', 'বেতন'), ['earnings', 'deductions', 'net']),
            section('lines', null, ['lines'], 1),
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

export const salaryViews: ViewDefinitionInput[] = [
  {
    key: 'salary_component.list',
    entity: SALARY_ENTITIES.component,
    type: 'table',
    columns: [
      { field: 'sort_order' },
      { field: 'code' },
      { field: 'name' },
      { field: 'kind' },
      { field: 'role' },
      { field: 'calc' },
      { field: 'value' },
      { field: 'active' },
    ],
    quickFilters: ['kind', 'active'],
    sort: [{ field: 'sort_order', dir: 'asc' }],
  },
  {
    key: 'salary_structure.list',
    entity: SALARY_ENTITIES.structure,
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'active' }],
    quickFilters: ['active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'employee_salary.list',
    entity: SALARY_ENTITIES.salary,
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'employee_id' },
      { field: 'effective_from' },
      { field: 'structure_id' },
      { field: 'gross' },
      { field: 'net' },
      { field: 'source' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'employee_id', 'source'],
    sort: [{ field: 'effective_from', dir: 'desc' }],
  },
];
