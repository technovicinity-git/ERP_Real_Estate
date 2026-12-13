// Metadata of budgets, fixed assets and the report-builder reports (P4-07, P4-08). Budgets and
// assets are features (accounting.budgets, accounting.fixed_assets): deselected, all of this
// disappears with them (AGENTS rule 12).
import type {
  EntityDefinitionInput,
  FormDefinitionInput,
  ReportDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';
import { MONTH_KEYS } from './report-rules.js';

const t = (en: string, bn: string) => ({ en, bn });
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const bnNumber = (n: number) =>
  String(n)
    .split('')
    .map((d) => BN_DIGITS[Number(d)])
    .join('');

const ledgerAccount = (type?: string) => ({
  entity: 'accounting.account',
  displayField: 'name',
  filter: {
    and: [
      { field: 'is_group', op: 'eq' as const, value: false },
      ...(type ? [{ field: 'account_type', op: 'eq' as const, value: type }] : []),
    ],
  },
});

// ---------------------------------------------------------------- budgets

export const budgetLine = {
  key: 'accounting.budget_line',
  module: 'accounting',
  table: 'acc_budget_lines',
  label: t('Budget line', 'বাজেট লাইন'),
  labelPlural: t('Budget lines', 'বাজেট লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'account_id',
  permissionsKey: 'acc.budget',
  fields: [
    {
      key: 'budget_id',
      type: 'lookup',
      label: t('Budget', 'বাজেট'),
      storage: 'column',
      system: true,
      lookup: { entity: 'accounting.budget' },
    },
    {
      key: 'line_no',
      type: 'int',
      label: t('#', '#'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'account_id',
      type: 'lookup',
      label: t('Account', 'হিসাব খাত'),
      storage: 'column',
      system: true,
      required: true,
      lookup: ledgerAccount(),
    },
    {
      key: 'cost_center_id',
      type: 'lookup',
      label: t('Cost centre', 'খরচ কেন্দ্র'),
      help: t('Empty = the whole account.', 'খালি = পুরো হিসাব।'),
      storage: 'column',
      system: true,
      lookup: { entity: 'core_admin.cost_center' },
    },
    {
      key: 'annual',
      type: 'money',
      label: t('Annual budget', 'বার্ষিক বাজেট'),
      help: t('Leave the months empty to spread it evenly.', 'সমানভাবে ভাগ করতে মাসগুলো খালি রাখুন।'),
      storage: 'column',
      system: true,
      validation: { min: 0 },
    },
    ...MONTH_KEYS.map((key, i) => ({
      key,
      type: 'money' as const,
      label: t(`Month ${i + 1}`, `মাস ${bnNumber(i + 1)}`),
      storage: 'column' as const,
      system: true,
      validation: { min: 0 },
    })),
  ],
} satisfies EntityDefinitionInput;

export const budget = {
  key: 'accounting.budget',
  module: 'accounting',
  table: 'acc_budgets',
  label: t('Budget', 'বাজেট'),
  labelPlural: t('Budgets', 'বাজেট'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'name',
  searchFields: ['name'],
  permissionsKey: 'acc.budget',
  workflow: 'budget',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.budget],
  children: [{ key: 'lines', entity: 'accounting.budget_line', parentField: 'budget_id' }],
  fields: [
    {
      key: 'name',
      type: 'text',
      label: t('Name', 'নাম'),
      storage: 'column',
      system: true,
      required: true,
      validation: { maxLength: 120 },
    },
    {
      key: 'fiscal_year_id',
      type: 'lookup',
      label: t('Fiscal year', 'অর্থবছর'),
      storage: 'column',
      system: true,
      required: true,
      lookup: { entity: 'accounting.fiscal_year', displayField: 'name' },
    },
    {
      key: 'check_mode',
      type: 'select',
      label: t('When a voucher goes over', 'ভাউচার বাজেট ছাড়ালে'),
      storage: 'column',
      system: true,
      required: true,
      default: 'warn',
      options: [
        { value: 'none', label: t('Do nothing', 'কিছু না') },
        { value: 'warn', label: t('Warn', 'সতর্ক করুন') },
        { value: 'block', label: t('Block submit and post', 'জমা ও পোস্ট আটকান') },
      ],
    },
    {
      key: 'lines',
      type: 'table',
      label: t('Lines', 'লাইন'),
      storage: 'column',
      system: true,
      table: { entity: 'accounting.budget_line', parentField: 'budget_id' },
    },
    {
      key: 'total',
      type: 'money',
      label: t('Total', 'মোট'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      readOnly: true,
      default: 'draft',
      options: [
        { value: 'draft', label: t('Draft', 'খসড়া') },
        { value: 'approved', label: t('Approved', 'অনুমোদিত') },
      ],
    },
    {
      key: 'approved_at',
      type: 'datetime',
      label: t('Approved at', 'অনুমোদনের সময়'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
  ],
} satisfies EntityDefinitionInput;

/** Fiscal years as a lookup target (read only: managed on the Fiscal years screen). */
export const fiscalYear = {
  key: 'accounting.fiscal_year',
  module: 'accounting',
  table: 'acc_fiscal_years',
  label: t('Fiscal year', 'অর্থবছর'),
  labelPlural: t('Fiscal years', 'অর্থবছর'),
  scope: 'company',
  kind: 'setting',
  titleField: 'name',
  searchFields: ['name'],
  permissionsKey: 'acc.period',
  fields: [
    {
      key: 'name',
      type: 'text',
      label: t('Name', 'নাম'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'start_date',
      type: 'date',
      label: t('Starts', 'শুরু'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'end_date',
      type: 'date',
      label: t('Ends', 'শেষ'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      readOnly: true,
      options: [
        { value: 'open', label: t('Open', 'খোলা') },
        { value: 'closed', label: t('Closed', 'বন্ধ') },
      ],
    },
  ],
} satisfies EntityDefinitionInput;

export const budgetWorkflow: WorkflowDefinitionInput = {
  key: 'budget',
  entity: 'accounting.budget',
  stateField: 'status',
  initial: 'draft',
  states: [
    { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
    { key: 'approved', label: t('Approved', 'অনুমোদিত'), color: 'success', editable: false },
  ],
  transitions: [
    {
      key: 'approve',
      from: ['draft'],
      to: 'approved',
      label: t('Approve', 'অনুমোদন করুন'),
      condition: { '>': [{ var: 'total' }, 0] },
      serviceHook: HOOK_KEYS.budgetApprove,
    },
    {
      key: 'reopen',
      from: ['approved'],
      to: 'draft',
      label: t('Reopen for changes', 'পরিবর্তনের জন্য খুলুন'),
      requireComment: true,
      serviceHook: HOOK_KEYS.budgetReopen,
    },
  ],
};

// ---------------------------------------------------------------- fixed assets

export const asset = {
  key: 'accounting.asset',
  module: 'accounting',
  table: 'acc_assets',
  label: t('Fixed asset', 'স্থায়ী সম্পদ'),
  labelPlural: t('Fixed assets', 'স্থায়ী সম্পদ'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'category', 'location'],
  permissionsKey: 'acc.asset',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.asset],
  fields: [
    {
      key: 'code',
      type: 'text',
      label: t('Asset code', 'সম্পদ কোড'),
      storage: 'column',
      system: true,
      required: true,
      unique: true,
      validation: { maxLength: 30, pattern: '^[0-9A-Za-z/-]+$' },
    },
    {
      key: 'name',
      type: 'text',
      label: t('Name', 'নাম'),
      storage: 'column',
      system: true,
      required: true,
      validation: { maxLength: 160 },
    },
    {
      key: 'category',
      type: 'text',
      label: t('Category', 'শ্রেণি'),
      storage: 'column',
      system: true,
      validation: { maxLength: 80 },
    },
    {
      key: 'location',
      type: 'text',
      label: t('Location', 'অবস্থান'),
      storage: 'column',
      system: true,
      validation: { maxLength: 120 },
    },
    {
      key: 'cost_center_id',
      type: 'lookup',
      label: t('Cost centre', 'খরচ কেন্দ্র'),
      storage: 'column',
      system: true,
      lookup: { entity: 'core_admin.cost_center' },
    },
    {
      key: 'asset_account_id',
      type: 'lookup',
      label: t('Asset account', 'সম্পদ হিসাব'),
      storage: 'column',
      system: true,
      required: true,
      lookup: ledgerAccount('asset'),
    },
    {
      key: 'accum_account_id',
      type: 'lookup',
      label: t('Accumulated depreciation account', 'পুঞ্জীভূত অবচয় হিসাব'),
      storage: 'column',
      system: true,
      required: true,
      lookup: ledgerAccount('asset'),
    },
    {
      key: 'expense_account_id',
      type: 'lookup',
      label: t('Depreciation expense account', 'অবচয় ব্যয় হিসাব'),
      storage: 'column',
      system: true,
      required: true,
      lookup: ledgerAccount('expense'),
    },
    {
      key: 'acquired_on',
      type: 'date',
      label: t('Acquired on', 'অর্জনের তারিখ'),
      storage: 'column',
      system: true,
      required: true,
      default: { var: 'today' },
    },
    {
      key: 'depreciate_from',
      type: 'date',
      label: t('Depreciate from', 'অবচয় শুরু'),
      help: t('Empty = the month acquired.', 'খালি = অর্জনের মাস।'),
      storage: 'column',
      system: true,
    },
    {
      key: 'cost',
      type: 'money',
      label: t('Cost', 'ক্রয়মূল্য'),
      storage: 'column',
      system: true,
      required: true,
      validation: { min: 0 },
    },
    {
      key: 'salvage_value',
      type: 'money',
      label: t('Salvage value', 'অবশিষ্ট মূল্য'),
      storage: 'column',
      system: true,
      default: '0.00',
      validation: { min: 0 },
    },
    {
      key: 'method',
      type: 'select',
      label: t('Method', 'পদ্ধতি'),
      storage: 'column',
      system: true,
      required: true,
      default: 'straight_line',
      options: [
        { value: 'straight_line', label: t('Straight line', 'সরল রৈখিক') },
        { value: 'reducing_balance', label: t('Reducing balance', 'ক্রমহ্রাসমান জের') },
      ],
    },
    {
      key: 'useful_life_months',
      type: 'int',
      label: t('Useful life (months)', 'ব্যবহারকাল (মাস)'),
      storage: 'column',
      system: true,
      validation: { min: 1, max: 1200 },
      hidden: { '!=': [{ var: 'method' }, 'straight_line'] },
      required: { '==': [{ var: 'method' }, 'straight_line'] },
    },
    {
      key: 'rate_percent',
      type: 'decimal',
      label: t('Rate per year (%)', 'বার্ষিক হার (%)'),
      storage: 'column',
      system: true,
      validation: { min: 0, max: 100 },
      hidden: { '!=': [{ var: 'method' }, 'reducing_balance'] },
      required: { '==': [{ var: 'method' }, 'reducing_balance'] },
    },
    {
      key: 'opening_depreciation',
      type: 'money',
      label: t('Depreciation before go-live', 'চালুর আগের অবচয়'),
      help: t(
        'Accumulated depreciation already in the opening balances.',
        'প্রারম্ভিক জেরে থাকা পুঞ্জীভূত অবচয়।',
      ),
      storage: 'column',
      system: true,
      default: '0.00',
      validation: { min: 0 },
    },
    {
      key: 'accumulated_depreciation',
      type: 'money',
      label: t('Accumulated depreciation', 'পুঞ্জীভূত অবচয়'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'depreciated_to',
      type: 'date',
      label: t('Depreciated up to', 'অবচয় হয়েছে যে পর্যন্ত'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'status',
      type: 'select',
      label: t('Status', 'অবস্থা'),
      storage: 'column',
      system: true,
      readOnly: true,
      default: 'active',
      options: [
        { value: 'active', label: t('In use', 'ব্যবহৃত') },
        { value: 'fully_depreciated', label: t('Fully depreciated', 'সম্পূর্ণ অবচয়িত') },
        { value: 'disposed', label: t('Disposed', 'নিষ্পত্তি') },
      ],
    },
    {
      key: 'disposed_on',
      type: 'date',
      label: t('Disposed on', 'নিষ্পত্তির তারিখ'),
      storage: 'column',
      system: true,
      readOnly: true,
    },
    {
      key: 'disposal_voucher_id',
      type: 'lookup',
      label: t('Disposal voucher', 'নিষ্পত্তির ভাউচার'),
      storage: 'column',
      system: true,
      readOnly: true,
      lookup: { entity: 'accounting.voucher', displayField: 'doc_no' },
    },
  ],
} satisfies EntityDefinitionInput;

export const periodEndForms: FormDefinitionInput[] = [
  {
    key: 'budget.default',
    entity: 'accounting.budget',
    label: t('Budget', 'বাজেট'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Budget', 'বাজেট'),
          sections: [
            {
              key: 'header',
              columns: 3,
              items: [
                { field: 'name' },
                { field: 'fiscal_year_id' },
                { field: 'check_mode' },
                { field: 'total' },
                { field: 'status' },
              ],
            },
            {
              key: 'lines',
              label: t('Accounts', 'হিসাব খাত'),
              columns: 1,
              items: [
                {
                  childTable: 'lines',
                  columns: ['account_id', 'cost_center_id', 'annual', ...MONTH_KEYS],
                  editable: true,
                },
              ],
            },
          ],
        },
      ],
    },
  },
  {
    key: 'asset.default',
    entity: 'accounting.asset',
    label: t('Fixed asset', 'স্থায়ী সম্পদ'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Asset', 'সম্পদ'),
          sections: [
            {
              key: 'asset',
              columns: 2,
              items: [
                { field: 'code' },
                { field: 'name' },
                { field: 'category' },
                { field: 'location' },
                { field: 'cost_center_id' },
                { field: 'status' },
              ],
            },
            {
              key: 'depreciation',
              label: t('Depreciation', 'অবচয়'),
              columns: 2,
              items: [
                { field: 'acquired_on' },
                { field: 'depreciate_from' },
                { field: 'cost' },
                { field: 'salvage_value' },
                { field: 'method' },
                { field: 'useful_life_months' },
                { field: 'rate_percent' },
                { field: 'opening_depreciation' },
                { field: 'accumulated_depreciation' },
                { field: 'depreciated_to' },
              ],
            },
            {
              key: 'accounts',
              label: t('Accounts', 'হিসাব খাত'),
              columns: 3,
              items: [
                { field: 'asset_account_id' },
                { field: 'accum_account_id' },
                { field: 'expense_account_id' },
              ],
            },
          ],
        },
      ],
    },
  },
];

export const periodEndViews: ViewDefinitionInput[] = [
  {
    key: 'budget.list',
    entity: 'accounting.budget',
    label: t('Budgets', 'বাজেট'),
    type: 'table',
    columns: [
      { field: 'name' },
      { field: 'fiscal_year_id' },
      { field: 'check_mode' },
      { field: 'total' },
      { field: 'status' },
    ],
    quickFilters: ['fiscal_year_id', 'status'],
  },
  {
    key: 'asset.list',
    entity: 'accounting.asset',
    label: t('Fixed assets', 'স্থায়ী সম্পদ'),
    type: 'table',
    columns: [
      { field: 'code', width: 110 },
      { field: 'name' },
      { field: 'category' },
      { field: 'acquired_on', width: 120 },
      { field: 'cost', aggregate: 'sum' },
      { field: 'accumulated_depreciation', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['category', 'status'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'fiscal_year.list',
    entity: 'accounting.fiscal_year',
    type: 'table',
    columns: [
      { field: 'name' },
      { field: 'start_date' },
      { field: 'end_date' },
      { field: 'status' },
    ],
    sort: [{ field: 'start_date', dir: 'desc' }],
  },
];

// ---------------------------------------------------------------- report builder reports

const dateRange = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];

export const reports: ReportDefinitionInput[] = [
  {
    key: 'acc.ledger_lines',
    label: t('Ledger lines', 'খতিয়ানের লাইন'),
    category: 'accounting',
    source: { sqlView: 'rpt_acc_ledger' },
    columns: [
      { key: 'posting_date', expr: 'posting_date', label: t('Date', 'তারিখ'), format: 'date' },
      { key: 'doc_no', expr: 'doc_no', label: t('Voucher', 'ভাউচার') },
      { key: 'account_code', expr: 'account_code', label: t('Code', 'কোড') },
      { key: 'account_name', expr: 'account_name', label: t('Account', 'হিসাব খাত') },
      { key: 'party_name', expr: 'party_name', label: t('Party', 'পক্ষ') },
      { key: 'cost_center_name', expr: 'cost_center_name', label: t('Cost centre', 'খরচ কেন্দ্র') },
      { key: 'narration', expr: 'narration', label: t('Narration', 'বিবরণ') },
      {
        key: 'debit',
        expr: 'base_debit',
        label: t('Debit', 'ডেবিট'),
        format: 'money',
        aggregate: 'sum',
      },
      {
        key: 'credit',
        expr: 'base_credit',
        label: t('Credit', 'ক্রেডিট'),
        format: 'money',
        aggregate: 'sum',
      },
    ],
    params: [...dateRange, { key: 'account', type: 'text', label: t('Account code', 'হিসাব কোড') }],
    filters: [
      { field: 'posting_date', op: 'gte', param: 'from' },
      { field: 'posting_date', op: 'lte', param: 'to' },
      { field: 'account_code', op: 'eq', param: 'account' },
    ],
    orderBy: [
      { expr: 'posting_date', dir: 'asc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'acc.expense_by_account',
    label: t('Expenses by account', 'হিসাব অনুযায়ী ব্যয়'),
    category: 'accounting',
    source: { sqlView: 'rpt_acc_ledger' },
    columns: [
      { key: 'account_code', expr: 'account_code', label: t('Code', 'কোড') },
      { key: 'account_name', expr: 'account_name', label: t('Account', 'হিসাব খাত') },
      { key: 'amount', expr: 'sum(net)', label: t('Amount', 'পরিমাণ'), format: 'money' },
    ],
    params: [
      ...dateRange,
      { key: 'type', type: 'text', label: t('Type', 'ধরন'), default: 'expense' },
    ],
    filters: [
      { field: 'posting_date', op: 'gte', param: 'from' },
      { field: 'posting_date', op: 'lte', param: 'to' },
      { field: 'account_type', op: 'eq', param: 'type' },
    ],
    groupBy: ['account_code', 'account_name'],
    orderBy: [{ expr: 'account_code', dir: 'asc' }],
    chart: { type: 'bar', x: 'account_name', y: ['amount'] },
  },
  {
    key: 'acc.cheque_list',
    label: t('Cheque list', 'চেকের তালিকা'),
    category: 'accounting',
    source: { sqlView: 'rpt_acc_cheques' },
    columns: [
      { key: 'cheque_no', expr: 'cheque_no', label: t('Cheque no.', 'চেক নং') },
      {
        key: 'cheque_date',
        expr: 'cheque_date',
        label: t('Cheque date', 'চেকের তারিখ'),
        format: 'date',
      },
      { key: 'direction', expr: 'direction', label: t('Direction', 'দিক') },
      { key: 'status', expr: 'status', label: t('Status', 'অবস্থা') },
      { key: 'party_name', expr: 'party_name', label: t('Party', 'পক্ষ') },
      { key: 'bank_name', expr: 'bank_name', label: t('Bank', 'ব্যাংক') },
      {
        key: 'amount',
        expr: 'amount',
        label: t('Amount', 'পরিমাণ'),
        format: 'money',
        aggregate: 'sum',
      },
    ],
    params: [...dateRange, { key: 'status', type: 'text', label: t('Status', 'অবস্থা') }],
    filters: [
      { field: 'cheque_date', op: 'gte', param: 'from' },
      { field: 'cheque_date', op: 'lte', param: 'to' },
      { field: 'status', op: 'eq', param: 'status' },
    ],
    orderBy: [{ expr: 'cheque_date', dir: 'asc' }],
  },
  {
    key: 'acc.voucher_register',
    label: t('Voucher register', 'ভাউচার রেজিস্টার'),
    category: 'accounting',
    source: { entity: 'accounting.voucher', joins: [] },
    columns: [
      { key: 'posting_date', expr: 'posting_date', label: t('Date', 'তারিখ'), format: 'date' },
      { key: 'doc_no', expr: 'doc_no', label: t('Voucher', 'ভাউচার') },
      { key: 'voucher_type', expr: 'voucher_type', label: t('Type', 'ধরন') },
      { key: 'narration', expr: 'narration', label: t('Narration', 'বিবরণ') },
      { key: 'status', expr: 'status', label: t('Status', 'অবস্থা') },
      {
        key: 'amount',
        expr: 'amount',
        label: t('Amount', 'পরিমাণ'),
        format: 'money',
        aggregate: 'sum',
      },
    ],
    params: [...dateRange, { key: 'type', type: 'text', label: t('Type', 'ধরন') }],
    filters: [
      { field: 'posting_date', op: 'gte', param: 'from' },
      { field: 'posting_date', op: 'lte', param: 'to' },
      { field: 'voucher_type', op: 'eq', param: 'type' },
    ],
    orderBy: [{ expr: 'posting_date', dir: 'asc' }],
  },
];
