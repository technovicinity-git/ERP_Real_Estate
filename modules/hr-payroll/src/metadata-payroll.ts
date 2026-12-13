// Payroll run metadata (P7-05, feature hr_payroll.payroll): the run (its page is the coded screen
// /hr/payroll/runs/:id; the generic record carries the workflow), payslips with their lines
// (read-only, printed EN/BN with the amount in words), staff loans and salary advances with
// their approval, income tax slabs and employees' investment declarations, the payroll settings,
// the payslip e-mail and the payroll reports. Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  ReportDefinitionInput,
  SettingDefinition,
  Translation,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HR_DOC_TYPES } from './employee-service.js';
import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { PAYROLL_ENTITIES, PAYROLL_SETTINGS, PAYSLIP_EMAIL_TEMPLATE } from './payroll-service.js';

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
const employeeLookup = { entity: HOOK_KEYS.employee, displayField: 'full_name' };
const PERIOD = '^\\d{4}-(0[1-9]|1[0-2])$';
const INCOME_YEAR = '^\\d{4}-\\d{2}$';

export const PAYSLIP_LINE_ENTITY = 'hr_payroll.payslip_line';

const RUN_STATES = {
  draft: { label: t('Draft', 'খসড়া'), color: 'neutral' },
  pending_approval: { label: t('Awaiting approval', 'অনুমোদনের অপেক্ষায়'), color: 'warning' },
  approved: { label: t('Approved', 'অনুমোদিত'), color: 'info' },
  posted: { label: t('Posted', 'পোস্টেড'), color: 'success' },
  paid: { label: t('Paid', 'পরিশোধিত'), color: 'success' },
  cancelled: { label: t('Cancelled', 'বাতিল'), color: 'danger' },
} as const;
const LOAN_STATES = {
  draft: RUN_STATES.draft,
  pending_approval: RUN_STATES.pending_approval,
  approved: { label: t('Being recovered', 'আদায় চলছে'), color: 'info' },
  closed: { label: t('Repaid', 'পরিশোধিত'), color: 'success' },
  cancelled: RUN_STATES.cancelled,
} as const;
const RUN_TYPE_OPTIONS = [
  { value: 'salary', label: t('Salary', 'বেতন') },
  { value: 'bonus', label: t('Festival bonus', 'উৎসব ভাতা') },
];
export const TAX_CATEGORY_OPTIONS = [
  { value: 'general', label: t('General', 'সাধারণ') },
  {
    value: 'female_senior',
    label: t('Women and people 65 or older', 'নারী ও ৬৫ বছর বা তদূর্ধ্ব'),
  },
  { value: 'disabled', label: t('Person with a disability', 'প্রতিবন্ধী ব্যক্তি') },
  { value: 'freedom_fighter', label: t('Gazetted freedom fighter', 'গেজেটভুক্ত মুক্তিযোদ্ধা') },
];

// ------------------------------------------------------------------ entities

export const payrollRun = {
  key: PAYROLL_ENTITIES.run,
  module: 'hr_payroll',
  table: 'hr_payroll_runs',
  label: t('Payroll run', 'বেতন প্রস্তুতি'),
  labelPlural: t('Payroll runs', 'বেতন প্রস্তুতি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'period',
  searchFields: ['period', 'bonus_name'],
  permissionsKey: 'hr.payroll_run',
  auditLevel: 'full',
  hooks: [PAYROLL_ENTITIES.run],
  workflow: 'hr_payroll_run',
  fields: [
    ro('period', 'text', t('Month', 'মাস'), {
      required: true,
      validation: { pattern: PERIOD },
      help: t('Year and month, e.g. 2026-12.', 'বছর ও মাস, যেমন 2026-12।'),
    }),
    ro('run_type', 'select', t('Run', 'ধরন'), { default: 'salary', options: RUN_TYPE_OPTIONS }),
    ro('bonus_name', 'text', t('Bonus', 'ভাতা')),
    f('posting_date', 'date', t('Posting date', 'পোস্টিংয়ের তারিখ'), {
      help: t(
        'The payroll journal’s date (the month’s last day by default).',
        'বেতনের জার্নালের তারিখ (সাধারণত মাসের শেষ দিন)।',
      ),
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: Object.entries(RUN_STATES).map(([value, s]) => ({ value, ...s })),
    }),
    ro('compute_status', 'select', t('Computed', 'হিসাব'), {
      default: 'not_started',
      options: [
        { value: 'not_started', label: t('Not yet', 'এখনো নয়') },
        { value: 'queued', label: t('Waiting', 'অপেক্ষমাণ') },
        { value: 'running', label: t('Computing', 'হিসাব চলছে') },
        { value: 'done', label: t('Done', 'সম্পন্ন') },
        { value: 'failed', label: t('Failed', 'ব্যর্থ') },
      ],
    }),
    ro('needs_recompute', 'boolean', t('Recompute needed', 'পুনরায় হিসাব দরকার')),
    ro('employee_count', 'int', t('Employees', 'কর্মী')),
    ro('error_count', 'int', t('Could not compute', 'হিসাব হয়নি')),
    ro('blocked_count', 'int', t('Negative net pay', 'ঋণাত্মক নিট বেতন')),
    ro('attention_count', 'int', t('Need attention', 'মনোযোগ দরকার')),
    ro('total_gross', 'money', t('Gross', 'মোট বেতন')),
    ro('total_earnings', 'money', t('Earnings', 'আয়')),
    ro('total_deductions', 'money', t('Deductions', 'কর্তন')),
    ro('total_tax', 'money', t('Income tax', 'আয়কর')),
    ro('total_pf_employee', 'money', t('PF (employees)', 'পিএফ (কর্মী)')),
    ro('total_pf_employer', 'money', t('PF (company)', 'পিএফ (কোম্পানি)')),
    ro('total_net', 'money', t('Net pay', 'নিট বেতন')),
    ro('total_employer_cost', 'money', t('Cost to the company', 'কোম্পানির ব্যয়')),
    ro('total_cash', 'money', t('Paid in cash', 'নগদে প্রদেয়')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('voucher_no', 'text', t('Payroll voucher', 'বেতনের ভাউচার')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('pay_date', 'date', t('Pay date', 'পরিশোধের তারিখ')),
    ro('payment_voucher_no', 'text', t('Payment voucher', 'পরিশোধের ভাউচার')),
    ro('paid_on', 'date', t('Paid on', 'পরিশোধিত')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const payslipLine = {
  key: PAYSLIP_LINE_ENTITY,
  module: 'hr_payroll',
  table: 'hr_payslip_lines',
  label: t('Payslip line', 'পে-স্লিপের লাইন'),
  labelPlural: t('Payslip lines', 'পে-স্লিপের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'name',
  permissionsKey: 'hr.payslip',
  fields: [
    ro('payslip_id', 'lookup', t('Payslip', 'পে-স্লিপ'), {
      lookup: { entity: PAYROLL_ENTITIES.payslip },
    }),
    ro('code', 'text', t('Code', 'কোড')),
    ro('name', 'text', t('Item', 'বিবরণ')),
    ro('kind', 'select', t('Earning or deduction', 'আয় না কর্তন'), {
      options: [
        { value: 'earning', label: t('Earning', 'আয়') },
        { value: 'deduction', label: t('Deduction', 'কর্তন') },
      ],
    }),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
  ],
} satisfies EntityDefinitionInput;

export const payslip = {
  key: PAYROLL_ENTITIES.payslip,
  module: 'hr_payroll',
  table: 'hr_payslips',
  label: t('Payslip', 'পে-স্লিপ'),
  labelPlural: t('Payslips', 'পে-স্লিপ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'period',
  searchFields: ['period'],
  permissionsKey: 'hr.payslip',
  auditLevel: 'changes',
  children: [{ key: 'lines', entity: PAYSLIP_LINE_ENTITY, parentField: 'payslip_id' }],
  fields: [
    ro('run_id', 'lookup', t('Payroll run', 'বেতন প্রস্তুতি'), {
      lookup: { entity: PAYROLL_ENTITIES.run, displayField: 'period' },
    }),
    ro('employee_id', 'lookup', t('Employee', 'কর্মী'), { lookup: employeeLookup }),
    ro('period', 'text', t('Month', 'মাস')),
    ro('run_type', 'select', t('Run', 'ধরন'), { options: RUN_TYPE_OPTIONS }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      options: [
        { value: 'ok', label: t('Computed', 'হিসাবকৃত') },
        { value: 'error', label: t('Could not compute', 'হিসাব হয়নি') },
      ],
    }),
    ro('error', 'text', t('Why', 'কারণ')),
    ro('pay_method', 'select', t('Paid by', 'পরিশোধের মাধ্যম'), {
      options: [
        { value: 'bank', label: t('Bank', 'ব্যাংক') },
        { value: 'cash', label: t('Cash', 'নগদ') },
      ],
    }),
    ro('days_in_month', 'int', t('Days in month', 'মাসের দিন')),
    ro('employed_days', 'int', t('Days employed', 'চাকরির দিন')),
    ro('absent_days', 'decimal', t('Absent days', 'অনুপস্থিত দিন')),
    ro('payable_days', 'decimal', t('Payable days', 'প্রদেয় দিন')),
    ro('ot_hours', 'decimal', t('Overtime hours', 'অতিরিক্ত কাজের ঘণ্টা')),
    ro('gross', 'money', t('Gross salary', 'মোট বেতন')),
    ro('earnings', 'money', t('Earnings', 'আয়')),
    ro('deductions', 'money', t('Deductions', 'কর্তন')),
    ro('tax', 'money', t('Income tax', 'আয়কর')),
    ro('pf_employee', 'money', t('PF', 'পিএফ')),
    ro('pf_employer', 'money', t('PF (company)', 'পিএফ (কোম্পানি)')),
    ro('net', 'money', t('Net pay', 'নিট বেতন')),
    ro('lines', 'table', t('Earnings and deductions', 'আয় ও কর্তন'), {
      table: { entity: PAYSLIP_LINE_ENTITY, parentField: 'payslip_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const loan = {
  key: PAYROLL_ENTITIES.loan,
  module: 'hr_payroll',
  table: 'hr_loans',
  label: t('Loan or advance', 'ঋণ বা অগ্রিম'),
  labelPlural: t('Loans and advances', 'ঋণ ও অগ্রিম'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reason'],
  permissionsKey: 'hr.loan',
  auditLevel: 'full',
  numberSeries: HR_DOC_TYPES.loan,
  hooks: [PAYROLL_ENTITIES.loan],
  workflow: 'hr_loan',
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), { required: true, lookup: employeeLookup }),
    f('kind', 'select', t('Loan or advance', 'ঋণ না অগ্রিম'), {
      required: true,
      default: 'loan',
      options: [
        { value: 'loan', label: t('Staff loan (installments)', 'কর্মী ঋণ (কিস্তিতে)') },
        { value: 'advance', label: t('Salary advance (next salary)', 'বেতন অগ্রিম (পরের বেতনে)') },
      ],
    }),
    f('amount', 'money', t('Amount', 'অঙ্ক'), { required: true, validation: { min: 1 } }),
    f('installment', 'money', t('Monthly installment', 'মাসিক কিস্তি'), {
      required: true,
      validation: { min: 1 },
      help: t('A salary advance is recovered in one month.', 'বেতন অগ্রিম এক মাসেই আদায় হয়।'),
    }),
    f('disbursed_on', 'date', t('Paid on', 'প্রদানের তারিখ'), { required: true }),
    f('start_period', 'text', t('Recover from (month)', 'আদায় শুরু (মাস)'), {
      required: true,
      validation: { pattern: PERIOD },
      help: t('Year and month, e.g. 2027-01.', 'বছর ও মাস, যেমন 2027-01।'),
    }),
    f('pay_from_account_id', 'lookup', t('Paid from', 'যে হিসাব থেকে প্রদান'), {
      required: true,
      lookup: {
        entity: 'accounting.account',
        displayField: 'name',
        filter: {
          and: [
            { field: 'cash_bank', op: 'in', value: ['cash', 'bank'] },
            { field: 'is_group', op: 'eq', value: false },
          ],
        },
      },
    }),
    f('reason', 'text', t('Purpose', 'উদ্দেশ্য'), { validation: { maxLength: 300 } }),
    ro('recovered', 'money', t('Recovered', 'আদায়কৃত'), { default: '0' }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: Object.entries(LOAN_STATES).map(([value, s]) => ({ value, ...s })),
    }),
    ro('voucher_no', 'text', t('Voucher', 'ভাউচার')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('closed_on', 'date', t('Repaid on', 'পরিশোধের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

export const taxSlab = {
  key: PAYROLL_ENTITIES.taxSlab,
  module: 'hr_payroll',
  table: 'hr_tax_slabs',
  label: t('Income tax slab', 'আয়করের স্তর'),
  labelPlural: t('Income tax slabs', 'আয়করের স্তর'),
  scope: 'company',
  kind: 'master',
  titleField: 'income_year',
  searchFields: ['income_year'],
  permissionsKey: 'hr.tax_slab',
  auditLevel: 'full',
  fields: [
    f('income_year', 'text', t('Income year', 'আয়বর্ষ'), {
      required: true,
      validation: { pattern: INCOME_YEAR },
      help: t('July to June, e.g. 2026-27.', 'জুলাই থেকে জুন, যেমন 2026-27।'),
    }),
    f('category', 'select', t('Taxpayer', 'করদাতা'), {
      required: true,
      default: 'general',
      options: TAX_CATEGORY_OPTIONS,
    }),
    f('sort_order', 'int', t('Order', 'ক্রম'), { required: true, validation: { min: 1 } }),
    f('band_limit', 'money', t('Band (taka)', 'স্তর (টাকা)'), {
      validation: { min: 1 },
      help: t(
        'Width of the band; empty = the rest of the income.',
        'স্তরের পরিমাণ; খালি = বাকি সব আয়।',
      ),
    }),
    f('rate', 'percent', t('Rate', 'হার'), { required: true, validation: { min: 0, max: 100 } }),
  ],
} satisfies EntityDefinitionInput;

export const taxDeclaration = {
  key: PAYROLL_ENTITIES.taxDeclaration,
  module: 'hr_payroll',
  table: 'hr_tax_declarations',
  label: t('Investment declaration', 'বিনিয়োগ ঘোষণা'),
  labelPlural: t('Investment declarations', 'বিনিয়োগ ঘোষণা'),
  scope: 'company',
  kind: 'master',
  titleField: 'income_year',
  searchFields: ['income_year', 'note'],
  permissionsKey: 'hr.tax_slab',
  auditLevel: 'full',
  fields: [
    f('employee_id', 'lookup', t('Employee', 'কর্মী'), { required: true, lookup: employeeLookup }),
    f('income_year', 'text', t('Income year', 'আয়বর্ষ'), {
      required: true,
      validation: { pattern: INCOME_YEAR },
    }),
    f('investment', 'money', t('Eligible investment', 'যোগ্য বিনিয়োগ'), {
      required: true,
      validation: { min: 0 },
      help: t(
        'Savings certificates, DPS, life insurance… The employee’s PF is counted by payroll.',
        'সঞ্চয়পত্র, ডিপিএস, জীবন বীমা… কর্মীর পিএফ বেতন প্রস্তুতিতে ধরা হয়।',
      ),
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const payrollEntities = [payrollRun, payslipLine, payslip, loan, taxSlab, taxDeclaration];

// ------------------------------------------------------------------ workflows

const statesOf = (
  s: Record<string, { label: Label; color: string }>,
  editable: string[],
  final: string[],
) =>
  Object.entries(s).map(([key, v]) => ({
    key,
    label: v.label,
    color: v.color as 'neutral',
    editable: editable.includes(key),
    ...(final.includes(key) ? { final: true } : {}),
  }));

export const payrollRunWorkflow: WorkflowDefinitionInput = {
  key: 'hr_payroll_run',
  entity: PAYROLL_ENTITIES.run,
  stateField: 'status',
  initial: 'draft',
  states: statesOf(RUN_STATES, ['draft'], ['paid', 'cancelled']),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      // Computed, nothing changed since, every payslip fine (the hook checks again).
      condition: {
        and: [
          { '==': [{ var: 'compute_status' }, 'done'] },
          { '!': { var: 'needs_recompute' } },
          { '==': [{ var: 'error_count' }, 0] },
          { '==': [{ var: 'blocked_count' }, 0] },
          { '>': [{ var: 'employee_count' }, 0] },
        ],
      },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.payrollApprove,
      approval: {
        steps: [
          {
            name: t('Payroll approval', 'বেতন অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.payroll_run.approve' }],
            rule: 'any',
            slaHours: 48,
          },
          {
            name: t('Management approval (large payroll)', 'ব্যবস্থাপনার অনুমোদন (বড় বেতন)'),
            approvers: [{ type: 'permission', value: 'hr.payroll_run.approve_high' }],
            rule: 'any',
            condition: {
              '>': [{ var: 'total_net' }, { var: `settings.${PAYROLL_SETTINGS.approvalLimit}` }],
            },
            slaHours: 48,
          },
        ],
      },
    },
    {
      key: 'reopen',
      from: ['approved'],
      to: 'draft',
      label: t('Reopen', 'পুনরায় খুলুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.payrollReopen,
    },
    {
      key: 'post',
      from: ['approved'],
      to: 'posted',
      label: t('Post to accounts', 'হিসাবে পোস্ট করুন'),
      serviceHook: WORKFLOW_HOOKS.payrollPost,
    },
    {
      key: 'pay',
      from: ['posted'],
      to: 'paid',
      label: t('Mark paid', 'পরিশোধিত চিহ্নিত করুন'),
      condition: { '!!': { var: 'pay_date' } },
      serviceHook: WORKFLOW_HOOKS.payrollPay,
    },
    {
      key: 'cancel',
      from: ['draft'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.payrollCancel,
    },
  ],
};

export const loanWorkflow: WorkflowDefinitionInput = {
  key: 'hr_loan',
  entity: PAYROLL_ENTITIES.loan,
  stateField: 'status',
  initial: 'draft',
  states: statesOf(LOAN_STATES, ['draft'], ['closed', 'cancelled']),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.loanApprove,
      approval: {
        steps: [
          {
            name: t('Loan approval', 'ঋণ অনুমোদন'),
            approvers: [{ type: 'permission', value: 'hr.loan.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    {
      // Payroll closes a loan when the last installment is posted; this closes one settled
      // otherwise once nothing is left.
      key: 'close',
      from: ['approved'],
      to: 'closed',
      label: t('Close (repaid)', 'বন্ধ করুন (পরিশোধিত)'),
      condition: { '==': [{ var: 'recovered' }, { var: 'amount' }] },
    },
    {
      key: 'cancel',
      from: ['draft'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.loanCancel,
    },
  ],
};

// ------------------------------------------------------------------ forms and lists

type Item = string | { component: string; colSpan: 1 };
const section = (key: string, label: Label | null, items: Item[], columns: 1 | 2 = 2) => ({
  key,
  ...(label ? { label } : {}),
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});

export const payrollForms: FormDefinitionInput[] = [
  {
    key: 'loan.default',
    entity: PAYROLL_ENTITIES.loan,
    label: t('Loan or advance', 'ঋণ বা অগ্রিম'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Loan or advance', 'ঋণ বা অগ্রিম'),
          sections: [
            section('main', null, [
              'doc_no',
              'status',
              'employee_id',
              'kind',
              'amount',
              'installment',
              'disbursed_on',
              'start_period',
              'pay_from_account_id',
              'reason',
            ]),
            section('recovery', t('Recovery', 'আদায়'), [
              'recovered',
              'voucher_no',
              'approved_on',
              'closed_on',
              'cancelled_on',
              'cancel_reason',
            ]),
          ],
        },
      ],
    },
  },
  {
    key: 'payslip.default',
    entity: PAYROLL_ENTITIES.payslip,
    label: t('Payslip', 'পে-স্লিপ'),
    mode: ['view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Payslip', 'পে-স্লিপ'),
          sections: [
            section('main', null, [
              'employee_id',
              'period',
              'run_type',
              'status',
              'pay_method',
              'error',
            ]),
            section('days', t('Days', 'দিন'), [
              'days_in_month',
              'employed_days',
              'absent_days',
              'payable_days',
              'ot_hours',
            ]),
            section('lines', null, ['lines'], 1),
            section('totals', t('Pay', 'বেতন'), [
              'gross',
              'earnings',
              'deductions',
              'tax',
              'pf_employee',
              'pf_employer',
              'net',
            ]),
          ],
        },
      ],
    },
  },
];

export const payrollViews: ViewDefinitionInput[] = [
  {
    key: 'payroll_run.list',
    entity: PAYROLL_ENTITIES.run,
    type: 'table',
    columns: [
      { field: 'period' },
      { field: 'run_type' },
      { field: 'bonus_name' },
      { field: 'employee_count' },
      { field: 'total_net' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'run_type'],
    sort: [{ field: 'period', dir: 'desc' }],
  },
  {
    key: 'payslip.list',
    entity: PAYROLL_ENTITIES.payslip,
    type: 'table',
    columns: [
      { field: 'period' },
      { field: 'run_type' },
      { field: 'employee_id' },
      { field: 'earnings' },
      { field: 'deductions' },
      { field: 'net' },
      { field: 'pay_method' },
    ],
    quickFilters: ['period', 'employee_id', 'run_type'],
    sort: [{ field: 'period', dir: 'desc' }],
  },
  {
    key: 'loan.list',
    entity: PAYROLL_ENTITIES.loan,
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'employee_id' },
      { field: 'kind' },
      { field: 'amount' },
      { field: 'installment' },
      { field: 'recovered' },
      { field: 'start_period' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'kind', 'employee_id'],
    sort: [{ field: 'disbursed_on', dir: 'desc' }],
  },
  {
    key: 'tax_slab.list',
    entity: PAYROLL_ENTITIES.taxSlab,
    type: 'table',
    columns: [
      { field: 'income_year' },
      { field: 'category' },
      { field: 'sort_order' },
      { field: 'band_limit' },
      { field: 'rate' },
    ],
    quickFilters: ['income_year', 'category'],
    sort: [
      { field: 'income_year', dir: 'desc' },
      { field: 'sort_order', dir: 'asc' },
    ],
  },
  {
    key: 'tax_declaration.list',
    entity: PAYROLL_ENTITIES.taxDeclaration,
    type: 'table',
    columns: [
      { field: 'income_year' },
      { field: 'employee_id' },
      { field: 'investment' },
      { field: 'note' },
    ],
    quickFilters: ['income_year', 'employee_id'],
    sort: [{ field: 'income_year', dir: 'desc' }],
  },
];

// ------------------------------------------------------------------ settings

export const payrollSettings: SettingDefinition[] = [
  {
    key: PAYROLL_SETTINGS.pfEmployerPercent,
    type: 'percent',
    label: t('Company’s PF (% of the employee’s)', 'কোম্পানির পিএফ (কর্মীর অংশের %)'),
    default: 100,
    min: 0,
    max: 200,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.pfInvestment,
    type: 'boolean',
    label: t(
      'Employees’ PF counts as investment for the tax rebate (recognised fund)',
      'কর রেয়াতে কর্মীর পিএফ বিনিয়োগ হিসেবে গণ্য (স্বীকৃত তহবিল)',
    ),
    default: true,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.minimumTax,
    type: 'money',
    label: t('Minimum income tax', 'ন্যূনতম আয়কর'),
    default: '5000.00',
    min: 0,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.exemptCap,
    type: 'money',
    label: t('Salary exemption cap (⅓ of income up to)', 'বেতনের করমুক্ত সীমা (আয়ের ⅓, সর্বোচ্চ)'),
    default: '450000.00',
    min: 0,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.rebateCap,
    type: 'money',
    label: t('Investment rebate cap', 'বিনিয়োগ রেয়াতের সর্বোচ্চ সীমা'),
    default: '1000000.00',
    min: 0,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.bonusPercent,
    type: 'percent',
    label: t('Festival bonus (% of basic)', 'উৎসব ভাতা (মূল বেতনের %)'),
    default: 100,
    min: 0,
    max: 200,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.bonusMinMonths,
    type: 'int',
    label: t('Festival bonus after (months of service)', 'উৎসব ভাতা (চাকরির ন্যূনতম মাস)'),
    default: 12,
    min: 0,
    max: 60,
    vendorLocked: false,
    group: 'payroll',
  },
  {
    key: PAYROLL_SETTINGS.approvalLimit,
    type: 'money',
    label: t(
      'Payroll above this net needs management approval',
      'এর বেশি নিট বেতনে ব্যবস্থাপনার অনুমোদন লাগে',
    ),
    default: '5000000.00',
    min: 0,
    vendorLocked: false,
    group: 'payroll',
  },
];

// ------------------------------------------------------------------ the payslip e-mail

export const payslipMessageTemplate = {
  key: PAYSLIP_EMAIL_TEMPLATE,
  label: t('Payslip', 'পে-স্লিপ'),
  variables: [
    { name: 'employeeName', label: t('Employee', 'কর্মী'), example: 'Karim Ahmed' },
    { name: 'runName', label: t('Payroll', 'বেতন'), example: 'Salary 2026-12' },
    { name: 'month', label: t('Month', 'মাস'), example: '2026-12' },
    { name: 'earnings', label: t('Earnings', 'আয়'), example: '50000.00' },
    { name: 'deductions', label: t('Deductions', 'কর্তন'), example: '3417.00' },
    { name: 'net', label: t('Net pay', 'নিট বেতন'), example: '46583.00' },
    { name: 'payDate', label: t('Pay date', 'পরিশোধের তারিখ'), example: '2027-01-05' },
  ],
  defaults: {
    email: {
      en: {
        subject: 'Your payslip — {{runName}}',
        body: 'Dear {{employeeName}},\n\nYour pay for {{runName}} was paid on {{payDate|date}}.\n\nEarnings: {{earnings|money}}\nDeductions: {{deductions|money}}\nNet pay: {{net|money}}\n\nAsk HR for the printed payslip if you need it.',
      },
      bn: {
        subject: 'আপনার পে-স্লিপ — {{runName}}',
        body: 'প্রিয় {{employeeName}},\n\n{{runName}}-এর বেতন {{payDate|date}} তারিখে পরিশোধ করা হয়েছে।\n\nআয়: {{earnings|money}}\nকর্তন: {{deductions|money}}\nনিট বেতন: {{net|money}}\n\nছাপা পে-স্লিপ দরকার হলে এইচআর-এর কাছে চান।',
      },
    },
  },
};

// ------------------------------------------------------------------ the payslip print

export const PAYSLIP_PRINT = 'hr_payslip';

export const payslipPrintTemplate: PrintTemplateInput = {
  key: PAYSLIP_PRINT,
  entity: PAYROLL_ENTITIES.payslip,
  label: t('Payslip', 'পে-স্লিপ'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 12, right: 12, bottom: 12, left: 12 },
  pageNumbers: false,
  locale: 'user',
  html: `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
  </div>
  <div class="right">
    <h1>{{#ifEq run.runType "bonus"}}{{run.bonusName}}{{else}}{{t "title"}}{{/ifEq}}</h1>
    <div><strong>{{t "month"}}: {{run.period}}</strong></div>
    {{#if run.paidOn}}<div class="muted">{{t "paid_on"}}: {{date run.paidOn}}</div>{{/if}}
  </div>
</header>
{{#ifEq run.status "draft"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
{{#ifEq run.status "pending_approval"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
<table class="info">
  <tr><td>{{t "employee"}}</td><td><strong>{{employee.code}} — {{employee.name}}</strong></td>
      <td>{{t "designation"}}</td><td>{{employee.designation}}</td></tr>
  <tr><td>{{t "department"}}</td><td>{{employee.department}}</td>
      <td>{{t "joined"}}</td><td>{{date employee.joiningDate}}</td></tr>
  <tr><td>{{t "days"}}</td><td>{{number record.payable_days}} / {{number record.days_in_month}}</td>
      <td>{{t "paid_by"}}</td><td>{{#if bank}}{{t "bank"}} — {{bank.name}} {{bank.accountNo}}{{else}}{{t "cash"}}{{/if}}</td></tr>
  {{#if employee.tin}}<tr><td>{{t "tin"}}</td><td>{{employee.tin}}</td><td></td><td></td></tr>{{/if}}
</table>
<div class="cols">
  <table class="lines">
    <thead><tr><th>{{t "earnings"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
    <tbody>{{#each earnings}}<tr><td>{{name}}</td><td class="num">{{money amount}}</td></tr>{{/each}}</tbody>
    <tfoot><tr><td>{{t "total_earnings"}}</td><td class="num">{{money record.earnings}}</td></tr></tfoot>
  </table>
  <table class="lines">
    <thead><tr><th>{{t "deductions"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
    <tbody>{{#each deductions}}<tr><td>{{name}}</td><td class="num">{{money amount}}</td></tr>{{/each}}</tbody>
    <tfoot><tr><td>{{t "total_deductions"}}</td><td class="num">{{money record.deductions}}</td></tr></tfoot>
  </table>
</div>
<table class="sum">
  <tr class="strong"><td>{{t "net"}}</td><td class="num">{{money record.net}}</td></tr>
</table>
<p><strong>{{t "in_words"}}:</strong> {{amountInWords record.net}}</p>
{{#if record.pf_employer}}<p class="muted">{{t "company_pf"}}: {{money record.pf_employer}}</p>{{/if}}
<div class="signs"><div>{{t "prepared_by"}}</div><div>{{t "employee_sign"}}</div><div>{{t "authorised"}}</div></div>`,
  css: `
body { font-size: 10pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 9pt; }
.right { text-align: right; }
h1 { font-size: 15pt; margin: 0 0 1mm; }
table { width: 100%; border-collapse: collapse; }
.info td { padding: 1mm 1.5mm; border-bottom: 1px solid #eee; }
.info td:nth-child(odd) { color: #555; width: 18%; }
.cols { display: flex; gap: 4mm; margin: 4mm 0; align-items: flex-start; }
.lines th { background: #f2f2f2; font-weight: 600; }
.lines th, .lines td { border: 1px solid #ccc; padding: 1.2mm 1.5mm; text-align: left; }
.lines tfoot td { font-weight: 700; }
.sum { width: 50%; margin: 0 0 3mm auto; }
.sum td { border-bottom: 1px solid #ddd; padding: 1.5mm; font-size: 12pt; }
.sum .strong td { font-weight: 700; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.warn { border: 1px solid #b45309; color: #b45309; padding: 2mm; font-weight: 600; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 20mm; }
.signs div { flex: 1; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; }
`,
};

const TEXT: Record<string, [string, string]> = {
  title: ['Payslip', 'পে-স্লিপ'],
  month: ['Month', 'মাস'],
  paid_on: ['Paid on', 'পরিশোধের তারিখ'],
  draft: ['DRAFT — not yet approved', 'খসড়া — এখনো অনুমোদিত নয়'],
  employee: ['Employee', 'কর্মী'],
  designation: ['Designation', 'পদবি'],
  department: ['Department', 'বিভাগ'],
  joined: ['Joined', 'যোগদান'],
  days: ['Payable days', 'প্রদেয় দিন'],
  paid_by: ['Paid by', 'পরিশোধের মাধ্যম'],
  bank: ['Bank', 'ব্যাংক'],
  cash: ['Cash', 'নগদ'],
  tin: ['TIN', 'টিআইএন'],
  earnings: ['Earnings', 'আয়'],
  deductions: ['Deductions', 'কর্তন'],
  amount: ['Taka', 'টাকা'],
  total_earnings: ['Total earnings', 'মোট আয়'],
  total_deductions: ['Total deductions', 'মোট কর্তন'],
  net: ['Net pay', 'নিট বেতন'],
  in_words: ['In words', 'কথায়'],
  company_pf: ['Company’s PF contribution', 'কোম্পানির পিএফ অবদান'],
  prepared_by: ['Prepared by', 'প্রস্তুতকারী'],
  employee_sign: ['Employee', 'কর্মী'],
  authorised: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const payslipPrintTranslations: Translation[] = Object.entries(TEXT).flatMap(
  ([key, [en, bn]]) => [
    { locale: 'en' as const, key: `${PAYSLIP_PRINT}.${key}`, text: en },
    { locale: 'bn' as const, key: `${PAYSLIP_PRINT}.${key}`, text: bn },
  ],
);

// ------------------------------------------------------------------ reports

const money = (key: string, label: Label) => ({ key, expr: key, label, format: 'money' as const });
const monthParams = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];
const monthFilters = [
  { field: 'first_day', op: 'gte' as const, param: 'from' },
  { field: 'first_day', op: 'lte' as const, param: 'to' },
];
const employeeParam = {
  key: 'employee',
  type: 'lookup' as const,
  label: t('Employee', 'কর্মী'),
  lookupEntity: HOOK_KEYS.employee,
};

export const payrollReports: ReportDefinitionInput[] = [
  {
    key: 'hr.salary_sheet',
    label: t('Salary sheet', 'বেতন শিট'),
    description: t(
      'Each approved run’s payslips: days, gross, earnings, tax, PF, other deductions and net pay.',
      'প্রতিটি অনুমোদিত বেতন প্রস্তুতির পে-স্লিপ: দিন, মোট বেতন, আয়, কর, পিএফ, অন্যান্য কর্তন ও নিট বেতন।',
    ),
    category: 'hr',
    source: { sqlView: 'rpt_hr_salary_sheet', scope: { permission: 'hr.payroll_run.read' } },
    params: [...monthParams, employeeParam],
    filters: [...monthFilters, { field: 'employee_id', op: 'eq', param: 'employee' }],
    columns: [
      { key: 'period', expr: 'period', label: t('Month', 'মাস') },
      { key: 'run_type', expr: 'run_type', label: t('Run', 'ধরন') },
      { key: 'employee_code', expr: 'employee_code', label: t('Employee ID', 'কর্মী আইডি') },
      { key: 'employee_name', expr: 'employee_name', label: t('Name', 'নাম') },
      { key: 'department_name', expr: 'department_name', label: t('Department', 'বিভাগ') },
      { key: 'payable_days', expr: 'payable_days', label: t('Days', 'দিন'), format: 'number' },
      money('gross', t('Gross', 'মোট বেতন')),
      money('earnings', t('Earnings', 'আয়')),
      money('tax', t('Income tax', 'আয়কর')),
      money('pf_employee', t('PF', 'পিএফ')),
      money('loan_recovery', t('Loans', 'ঋণ')),
      money('deductions', t('All deductions', 'মোট কর্তন')),
      money('net', t('Net pay', 'নিট বেতন')),
      { key: 'pay_method', expr: 'pay_method', label: t('Paid by', 'মাধ্যম') },
    ],
    orderBy: [
      { expr: 'period', dir: 'desc' },
      { expr: 'employee_code', dir: 'asc' },
    ],
  },
  {
    key: 'hr.pf_ledger',
    label: t('PF ledger', 'পিএফ খতিয়ান'),
    description: t(
      'Each member’s provident fund by month: their share, the company’s and the running balance.',
      'প্রত্যেক সদস্যের মাসভিত্তিক ভবিষ্য তহবিল: কর্মীর অংশ, কোম্পানির অংশ ও চলতি স্থিতি।',
    ),
    category: 'hr',
    source: { sqlView: 'rpt_hr_pf_ledger', scope: { permission: 'hr.pf.read' } },
    params: [...monthParams, employeeParam],
    filters: [...monthFilters, { field: 'employee_id', op: 'eq', param: 'employee' }],
    columns: [
      { key: 'employee_code', expr: 'employee_code', label: t('Employee ID', 'কর্মী আইডি') },
      { key: 'employee_name', expr: 'employee_name', label: t('Name', 'নাম') },
      { key: 'period', expr: 'period', label: t('Month', 'মাস') },
      money('basic', t('Basic', 'মূল বেতন')),
      money('pf_employee', t('Employee', 'কর্মী')),
      money('pf_employer', t('Company', 'কোম্পানি')),
      money('pf_total', t('Total', 'মোট')),
      money('balance', t('Balance', 'স্থিতি')),
    ],
    orderBy: [
      { expr: 'employee_code', dir: 'asc' },
      { expr: 'period', dir: 'asc' },
    ],
  },
  {
    key: 'hr.tax_deductions',
    label: t('Income tax deducted from salaries', 'বেতন থেকে কর্তিত আয়কর'),
    description: t(
      'Tax withheld per employee and month with their TIN, for the return under section 152.',
      'টিআইএনসহ কর্মী ও মাসভিত্তিক কর্তিত কর, ধারা ১৫২-এর রিটার্নের জন্য।',
    ),
    category: 'hr',
    source: { sqlView: 'rpt_hr_tax_deductions', scope: { permission: 'hr.payroll_run.read' } },
    params: [...monthParams, employeeParam],
    filters: [...monthFilters, { field: 'employee_id', op: 'eq', param: 'employee' }],
    columns: [
      { key: 'period', expr: 'period', label: t('Month', 'মাস') },
      { key: 'employee_code', expr: 'employee_code', label: t('Employee ID', 'কর্মী আইডি') },
      { key: 'employee_name', expr: 'employee_name', label: t('Name', 'নাম') },
      { key: 'tin', expr: 'tin', label: t('TIN', 'টিআইএন') },
      money('taxable', t('Taxable pay', 'করযোগ্য বেতন')),
      money('tax', t('Tax deducted', 'কর্তিত কর')),
    ],
    orderBy: [
      { expr: 'period', dir: 'desc' },
      { expr: 'employee_code', dir: 'asc' },
    ],
  },
  {
    key: 'hr.payroll_cost',
    label: t('Payroll cost by cost centre', 'খরচ কেন্দ্রভিত্তিক বেতন ব্যয়'),
    description: t(
      'Posted payroll by month and cost centre (project or office): salaries, the company’s PF and net pay.',
      'মাস ও খরচ কেন্দ্রভিত্তিক (প্রকল্প বা অফিস) পোস্টকৃত বেতন: বেতন, কোম্পানির পিএফ ও নিট বেতন।',
    ),
    category: 'hr',
    source: { sqlView: 'rpt_hr_payroll_cost', scope: { permission: 'hr.payroll_run.read' } },
    params: monthParams,
    filters: monthFilters,
    columns: [
      { key: 'period', expr: 'period', label: t('Month', 'মাস') },
      { key: 'run_type', expr: 'run_type', label: t('Run', 'ধরন') },
      { key: 'cost_center_code', expr: 'cost_center_code', label: t('Cost centre', 'খরচ কেন্দ্র') },
      { key: 'cost_center_name', expr: 'cost_center_name', label: t('Name', 'নাম') },
      { key: 'employees', expr: 'employees', label: t('Employees', 'কর্মী'), format: 'number' },
      money('salary_cost', t('Salaries', 'বেতন')),
      money('employer_pf', t('Company’s PF', 'কোম্পানির পিএফ')),
      money('total_cost', t('Total cost', 'মোট ব্যয়')),
      money('net_pay', t('Net pay', 'নিট বেতন')),
    ],
    orderBy: [
      { expr: 'period', dir: 'desc' },
      { expr: 'cost_center_code', dir: 'asc' },
    ],
  },
];
