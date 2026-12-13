// Group housing metadata of P5b-04..06 (08-MODULES/group-housing.md §3–§5):
//   - land unit sales and their payments: read-only registers (made on the sale screens),
//     the payment's EN/BN receipt print;
//   - project requirements (amenities, parking, budget, apartment types);
//   - committees with seats held by roster members, and the registration workflow
//     (proposed → registered → dissolved).
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  Translation,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS } from './hooks.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const ro = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
) => f(key, type, label, { readOnly: true, ...extra });
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (
  entity: string,
  displayField?: string,
  filter?: { field: string; op: 'eq'; value: string },
) => ({
  lookup: { entity, ...(displayField ? { displayField } : {}), ...(filter ? { filter } : {}) },
});
const GROUP_PROJECTS = { field: 'delivery_model', op: 'eq', value: 'group' } as const;

export const PAYMENT_MODE_OPTIONS = opts(
  ['cash', 'Cash', 'নগদ'],
  ['cheque', 'Cheque', 'চেক'],
  ['pay_order', 'Pay order', 'পে-অর্ডার'],
  ['bank_transfer', 'Bank transfer', 'ব্যাংক ট্রান্সফার'],
  ['mobile_banking', 'Mobile banking', 'মোবাইল ব্যাংকিং'],
);

// ---------------------------------------------------------------- unit sales (P5b-04)

export const unitSale = {
  key: 'group_housing.unit_sale',
  module: 'group_housing',
  table: 'gh_unit_sales',
  label: t('Land unit sale', 'জমির ইউনিট বিক্রয়'),
  labelPlural: t('Land unit sales', 'জমির ইউনিট বিক্রয়'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 'gh.unit_sale',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.unitSale],
  fields: [
    ro('doc_no', 'text', t('Sale no.', 'বিক্রয় নং')),
    ro('sale_date', 'date', t('Sale date', 'বিক্রয়ের তারিখ')),
    ro('land_id', 'lookup', t('Land', 'জমি'), lookup('group_housing.land')),
    ro('member_id', 'lookup', t('Member', 'সদস্য'), lookup('group_housing.member')),
    ro('party_id', 'lookup', t('Buyer', 'ক্রেতা'), lookup('core_admin.party')),
    ro('group_id', 'lookup', t('Group', 'গ্রুপ'), lookup('group_housing.group')),
    ro('units_count', 'int', t('Units', 'ইউনিট')),
    ro('unit_price', 'money', t('Price per unit', 'ইউনিট প্রতি মূল্য')),
    ro('price', 'money', t('Price', 'মূল্য')),
    ro('land_cost', 'money', t('Land cost matched', 'মিলানো জমির খরচ')),
    ro('collected', 'money', t('Collected', 'আদায়')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'confirmed',
      options: opts(
        ['draft', 'Draft', 'খসড়া'],
        ['confirmed', 'Confirmed', 'নিশ্চিত'],
        ['cancelled', 'Cancelled', 'বাতিল'],
      ),
    }),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    ro('notes', 'textarea', t('Notes', 'নোট')),
  ],
} satisfies EntityDefinitionInput;

export const unitSalePayment = {
  key: 'group_housing.unit_sale_payment',
  module: 'group_housing',
  table: 'gh_unit_sale_payments',
  label: t('Land unit receipt', 'জমির ইউনিটের রসিদ'),
  labelPlural: t('Land unit receipts', 'জমির ইউনিটের রসিদ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'cheque_no', 'reference_no'],
  permissionsKey: 'gh.unit_sale',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.unitSalePayment],
  fields: [
    ro('doc_no', 'text', t('Receipt no.', 'রসিদ নং')),
    ro('payment_date', 'date', t('Date', 'তারিখ')),
    ro('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup('group_housing.unit_sale')),
    ro('member_id', 'lookup', t('Member', 'সদস্য'), lookup('group_housing.member')),
    ro('party_id', 'lookup', t('Received from', 'প্রদানকারী'), lookup('core_admin.party')),
    ro('land_id', 'lookup', t('Land', 'জমি'), lookup('group_housing.land')),
    ro('amount', 'money', t('Amount', 'পরিমাণ')),
    ro('mode', 'select', t('Paid by', 'পরিশোধের মাধ্যম'), { options: PAYMENT_MODE_OPTIONS }),
    ro('account_id', 'lookup', t('Into', 'যে হিসাবে'), lookup('accounting.account')),
    ro('cheque_no', 'text', t('Cheque no.', 'চেক নং')),
    ro('cheque_date', 'date', t('Cheque date', 'চেকের তারিখ')),
    ro('bank_name', 'text', t('Bank', 'ব্যাংক')),
    ro('reference_no', 'text', t('Reference', 'রেফারেন্স')),
    ro('remarks', 'textarea', t('Remarks', 'মন্তব্য')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'received',
      options: opts(['received', 'Received', 'গৃহীত'], ['cancelled', 'Cancelled', 'বাতিল']),
    }),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- requirements (P5b-05)

export const requirement = {
  key: 'group_housing.project_requirement',
  module: 'group_housing',
  table: 'gh_project_requirements',
  label: t('Project requirements', 'প্রকল্পের চাহিদা'),
  labelPlural: t('Project requirements', 'প্রকল্পের চাহিদা'),
  scope: 'company',
  kind: 'master',
  titleField: 'project_id',
  searchFields: [],
  permissionsKey: 'gh.project',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.requirement],
  children: [
    {
      key: 'apartment_types',
      entity: 'group_housing.apartment_type',
      parentField: 'requirement_id',
    },
  ],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project', undefined, GROUP_PROJECTS),
    }),
    f('apartment_types', 'table', t('Apartment types', 'ফ্ল্যাটের ধরন'), {
      table: { entity: 'group_housing.apartment_type', parentField: 'requirement_id' },
    }),
    f('parking_count', 'int', t('Parking spaces', 'পার্কিং'), { validation: { min: 0 } }),
    f('budget_expectation', 'money', t('Expected budget', 'প্রত্যাশিত বাজেট'), {
      validation: { min: 0 },
    }),
    f('amenities', 'textarea', t('Amenities', 'সুবিধাসমূহ'), {
      validation: { maxLength: 2000 },
      help: t('E.g. lift, generator, rooftop garden.', 'যেমন লিফট, জেনারেটর, ছাদবাগান।'),
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
    f('overrun_policy', 'select', t('Cost overrun policy', 'অতিরিক্ত ব্যয়ের নীতি'), {
      required: true,
      default: 'contingency_first',
      options: opts(
        ['contingency_first', 'Draw the contingency first', 'প্রথমে আকস্মিক ব্যয় থেকে'],
        ['member_call', 'Extra installment from members', 'সদস্যদের থেকে অতিরিক্ত কিস্তি'],
        ['company_cover', 'The company covers it (transfer)', 'কোম্পানি বহন করবে (স্থানান্তর)'],
        ['block', 'Block spending above plan', 'পরিকল্পনার বেশি খরচ বন্ধ'],
      ),
      help: t(
        'How a task’s cost above plan is covered (always through an approval).',
        'কাজের পরিকল্পনার বেশি খরচ কীভাবে মেটানো হবে (সবসময় অনুমোদনের মাধ্যমে)।',
      ),
    }),
    f(
      'show_member_amounts',
      'boolean',
      t('Committee sees member amounts', 'কমিটি সদস্যদের অর্থ দেখবে'),
      {
        default: false,
      },
    ),
    f(
      'default_after_months',
      'int',
      t('Defaulter after (months overdue)', 'কত মাস বকেয়া হলে খেলাপি'),
      {
        required: true,
        default: 2,
        validation: { min: 1, max: 24 },
      },
    ),
    f('default_after_amount', 'money', t('…or after an overdue amount of', '…অথবা বকেয়ার পরিমাণ'), {
      validation: { min: 0 },
    }),
    f('forfeiture_pct', 'decimal', t('Forfeiture on replacement (%)', 'প্রতিস্থাপনে বাজেয়াপ্ত (%)'), {
      required: true,
      default: 10,
      validation: { min: 0, max: 100 },
    }),
    f('forfeiture_fixed', 'money', t('…or a fixed forfeiture', '…অথবা নির্দিষ্ট বাজেয়াপ্ত অঙ্ক'), {
      validation: { min: 0 },
    }),
    f('admin_fee', 'money', t('Replacement admin fee', 'প্রতিস্থাপনের প্রশাসনিক ফি'), {
      default: 0,
      validation: { min: 0 },
    }),
    f('min_witnesses', 'int', t('Lottery witnesses (at least)', 'লটারির সাক্ষী (কমপক্ষে)'), {
      required: true,
      default: 2,
      validation: { min: 1, max: 20 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const apartmentType = {
  key: 'group_housing.apartment_type',
  module: 'group_housing',
  table: 'gh_apartment_types',
  label: t('Apartment type', 'ফ্ল্যাটের ধরন'),
  labelPlural: t('Apartment types', 'ফ্ল্যাটের ধরন'),
  scope: 'company',
  kind: 'child',
  titleField: 'type',
  searchFields: [],
  permissionsKey: 'gh.project',
  fields: [
    f('requirement_id', 'lookup', t('Requirements', 'চাহিদা'), {
      required: true,
      ...lookup('group_housing.project_requirement'),
    }),
    f('type', 'text', t('Type', 'ধরন'), {
      required: true,
      validation: { maxLength: 60 },
      help: t('E.g. “3 bed”.', 'যেমন “৩ বেড”।'),
    }),
    f('size_sft', 'decimal', t('Size (sft)', 'আয়তন (বর্গফুট)'), {
      required: true,
      validation: { min: 1 },
    }),
    f('apartments', 'int', t('Apartments', 'ফ্ল্যাট সংখ্যা'), {
      required: true,
      validation: { min: 1 },
    }),
  ],
} satisfies EntityDefinitionInput;

// ---------------------------------------------------------------- committees (P5b-06)

export const SEAT_OPTIONS = opts(
  ['chairman', 'Chairman', 'সভাপতি'],
  ['vice_chairman', 'Vice chairman', 'সহ-সভাপতি'],
  ['secretary', 'Secretary', 'সম্পাদক'],
  ['treasurer', 'Treasurer', 'কোষাধ্যক্ষ'],
  ['member', 'Member', 'সদস্য'],
);

export const committee = {
  key: 'group_housing.committee',
  module: 'group_housing',
  table: 'gh_committees',
  label: t('Committee', 'কমিটি'),
  labelPlural: t('Committees', 'কমিটি'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['name'],
  permissionsKey: 'gh.committee',
  scopeFields: { project: 'project_id' },
  workflow: 'committee_registration',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.committee],
  children: [{ key: 'seats', entity: 'group_housing.committee_seat', parentField: 'committee_id' }],
  fields: [
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project', undefined, GROUP_PROJECTS),
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
    f('purpose', 'text', t('Purpose', 'উদ্দেশ্য'), {
      validation: { maxLength: 200 },
      help: t('E.g. “Managing committee”.', 'যেমন “ব্যবস্থাপনা কমিটি”।'),
    }),
    f('formed_on', 'date', t('Formed on', 'গঠনের তারিখ'), { required: true }),
    f('term_until', 'date', t('Term until', 'মেয়াদ পর্যন্ত')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      readOnly: true,
      default: 'proposed',
      options: opts(
        ['proposed', 'Proposed', 'প্রস্তাবিত'],
        ['registered', 'Registered', 'নিবন্ধিত'],
        ['dissolved', 'Dissolved', 'বিলুপ্ত'],
      ),
    }),
    f('registered_on', 'date', t('Registered on', 'নিবন্ধনের তারিখ'), { readOnly: true }),
    f('document_file_id', 'file', t('Registration document', 'নিবন্ধনের দলিল')),
    f('seats', 'table', t('Seats', 'পদ'), {
      table: { entity: 'group_housing.committee_seat', parentField: 'committee_id' },
    }),
    f('notes', 'textarea', t('Notes', 'নোট'), { validation: { maxLength: 2000 } }),
  ],
} satisfies EntityDefinitionInput;

export const committeeSeat = {
  key: 'group_housing.committee_seat',
  module: 'group_housing',
  table: 'gh_committee_seats',
  label: t('Seat', 'পদ'),
  labelPlural: t('Seats', 'পদ'),
  scope: 'company',
  kind: 'child',
  titleField: 'seat',
  searchFields: [],
  permissionsKey: 'gh.committee',
  fields: [
    f('committee_id', 'lookup', t('Committee', 'কমিটি'), {
      required: true,
      ...lookup('group_housing.committee'),
    }),
    f('seat', 'select', t('Seat', 'পদ'), { required: true, options: SEAT_OPTIONS }),
    f('roster_id', 'lookup', t('Roster member', 'তালিকাভুক্ত সদস্য'), {
      required: true,
      ...lookup('group_housing.roster', 'display_name', {
        field: 'status',
        op: 'eq',
        value: 'active',
      }),
      help: t('Only active members on this project’s roster.', 'শুধু এই প্রকল্পের তালিকার সক্রিয় সদস্য।'),
    }),
    f('from_date', 'date', t('From', 'থেকে'), { required: true }),
    f('to_date', 'date', t('To', 'পর্যন্ত')),
  ],
} satisfies EntityDefinitionInput;

export const projectEntities = [
  unitSale,
  unitSalePayment,
  requirement,
  apartmentType,
  committee,
  committeeSeat,
];

const section = (
  key: string,
  items: (string | { field: string; colSpan?: number })[],
  columns: 1 | 2 | 3 | 4 = 2,
) => ({
  key,
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});
const form = (
  key: string,
  entity: string,
  label: { en: string; bn: string },
  sections: ReturnType<typeof section>[],
  mode: ('create' | 'edit' | 'view')[] = ['create', 'edit', 'view'],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode,
  layout: { tabs: [{ key: 'main', label, sections }] },
});

export const projectForms: FormDefinitionInput[] = [
  form(
    'gh_unit_sale.default',
    'group_housing.unit_sale',
    t('Land unit sale', 'জমির ইউনিট বিক্রয়'),
    [
      section('main', [
        'doc_no',
        'sale_date',
        'land_id',
        'member_id',
        'group_id',
        'units_count',
        'unit_price',
        'price',
        'collected',
        'land_cost',
        'status',
        'cancelled_on',
        { field: 'cancel_reason', colSpan: 2 },
        { field: 'notes', colSpan: 2 },
      ]),
    ],
    ['view'],
  ),
  form(
    'gh_unit_sale_payment.default',
    'group_housing.unit_sale_payment',
    t('Land unit receipt', 'জমির ইউনিটের রসিদ'),
    [
      section('main', [
        'doc_no',
        'payment_date',
        'sale_id',
        'member_id',
        'land_id',
        'amount',
        'mode',
        'account_id',
        'cheque_no',
        'cheque_date',
        'bank_name',
        'reference_no',
        'status',
        'cancelled_on',
        { field: 'remarks', colSpan: 2 },
        { field: 'cancel_reason', colSpan: 2 },
      ]),
    ],
    ['view'],
  ),
  form(
    'gh_project_requirement.default',
    'group_housing.project_requirement',
    t('Project requirements', 'প্রকল্পের চাহিদা'),
    [
      section('main', ['project_id', 'parking_count', 'budget_expectation']),
      section('policies', ['overrun_policy', 'show_member_amounts']),
      section('defaults', [
        'default_after_months',
        'default_after_amount',
        'forfeiture_pct',
        'forfeiture_fixed',
        'admin_fee',
        'min_witnesses',
      ]),
      section('types', [{ field: 'apartment_types', colSpan: 1 }], 1),
      section(
        'more',
        [
          { field: 'amenities', colSpan: 1 },
          { field: 'notes', colSpan: 1 },
        ],
        1,
      ),
    ],
  ),
  form('gh_committee.default', 'group_housing.committee', t('Committee', 'কমিটি'), [
    section('main', [
      'project_id',
      'name',
      'purpose',
      'formed_on',
      'term_until',
      'status',
      'registered_on',
      'document_file_id',
    ]),
    section('seats', [{ field: 'seats', colSpan: 1 }], 1),
    section('notes', [{ field: 'notes', colSpan: 1 }], 1),
  ]),
];

export const projectViews: ViewDefinitionInput[] = [
  {
    key: 'gh_unit_sale.list',
    entity: 'group_housing.unit_sale',
    label: t('Land unit sales', 'জমির ইউনিট বিক্রয়'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 120 },
      { field: 'sale_date' },
      { field: 'land_id' },
      { field: 'member_id' },
      { field: 'units_count', width: 80 },
      { field: 'price' },
      { field: 'collected' },
      { field: 'status' },
    ],
    quickFilters: ['land_id', 'status'],
    sort: [{ field: 'sale_date', dir: 'desc' }],
  },
  {
    key: 'gh_unit_sale_payment.list',
    entity: 'group_housing.unit_sale_payment',
    label: t('Land unit receipts', 'জমির ইউনিটের রসিদ'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 120 },
      { field: 'payment_date' },
      { field: 'sale_id' },
      { field: 'member_id' },
      { field: 'amount' },
      { field: 'mode' },
      { field: 'status' },
    ],
    quickFilters: ['mode', 'status'],
    sort: [{ field: 'payment_date', dir: 'desc' }],
  },
  {
    key: 'gh_project_requirement.list',
    entity: 'group_housing.project_requirement',
    label: t('Project requirements', 'প্রকল্পের চাহিদা'),
    type: 'table',
    columns: [
      { field: 'project_id' },
      { field: 'parking_count', width: 100 },
      { field: 'budget_expectation' },
    ],
    quickFilters: ['project_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'gh_committee.list',
    entity: 'group_housing.committee',
    label: t('Committees', 'কমিটি'),
    type: 'table',
    columns: [
      { field: 'name' },
      { field: 'project_id' },
      { field: 'purpose' },
      { field: 'formed_on' },
      { field: 'registered_on' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'formed_on', dir: 'desc' }],
  },
];

export const committeeWorkflow: WorkflowDefinitionInput = {
  key: 'committee_registration',
  entity: 'group_housing.committee',
  stateField: 'status',
  initial: 'proposed',
  states: [
    { key: 'proposed', label: t('Proposed', 'প্রস্তাবিত'), color: 'neutral', editable: true },
    { key: 'registered', label: t('Registered', 'নিবন্ধিত'), color: 'success', editable: true },
    {
      key: 'dissolved',
      label: t('Dissolved', 'বিলুপ্ত'),
      color: 'danger',
      editable: false,
      final: true,
    },
  ],
  transitions: [
    {
      key: 'register',
      from: ['proposed'],
      to: 'registered',
      label: t('Register the committee', 'কমিটি নিবন্ধন করুন'),
      serviceHook: HOOK_KEYS.committeeRegister,
    },
    {
      key: 'dissolve',
      from: ['proposed', 'registered'],
      to: 'dissolved',
      label: t('Dissolve', 'বিলুপ্ত করুন'),
      requireComment: true,
    },
  ],
};

// ---------------------------------------------------------------- receipt print (P5b-04)

const half = (copy: string) => `
<section class="copy">
  <header>
    <div>
      <div class="company">{{company.name}}</div>
      <div class="muted">{{company.address}}</div>
    </div>
    <div class="right">
      <div class="title">{{t "title"}}</div>
      <div class="muted">{{t "${copy}"}}</div>
    </div>
  </header>
  <table class="facts">
    <tr><th>{{t "no"}}</th><td>{{record.doc_no}}</td><th>{{t "date"}}</th><td>{{date record.payment_date}}</td></tr>
    <tr><th>{{t "from"}}</th><td colspan="3">{{title "party_id" record.party_id}} · {{title "member_id" record.member_id}}</td></tr>
    <tr><th>{{t "land"}}</th><td>{{title "land_id" record.land_id}}</td><th>{{t "sale"}}</th><td>{{title "sale_id" record.sale_id}}</td></tr>
    <tr><th>{{t "amount"}}</th><td colspan="3"><strong>{{money record.amount}}</strong></td></tr>
    <tr><th>{{t "words"}}</th><td colspan="3">{{amountInWords record.amount}}</td></tr>
    <tr><th>{{t "mode"}}</th><td colspan="3">{{#ifEq record.mode "cash"}}{{t "cash"}}{{/ifEq}}{{#ifEq record.mode "cheque"}}{{t "cheque"}}{{/ifEq}}{{#ifEq record.mode "pay_order"}}{{t "pay_order"}}{{/ifEq}}{{#ifEq record.mode "bank_transfer"}}{{t "bank_transfer"}}{{/ifEq}}{{#ifEq record.mode "mobile_banking"}}{{t "mobile_banking"}}{{/ifEq}}{{#if record.cheque_no}} · {{t "cheque_no"}} {{record.cheque_no}} ({{date record.cheque_date}}){{#if record.bank_name}}, {{record.bank_name}}{{/if}}{{/if}}{{#if record.reference_no}} · {{t "reference"}} {{record.reference_no}}{{/if}}</td></tr>
    <tr><th>{{t "for"}}</th><td colspan="3">{{t "for_text"}}</td></tr>
  </table>
  {{#ifEq record.status "cancelled"}}<p class="void">{{t "cancelled"}}</p>{{/ifEq}}
  {{#if record.cheque_no}}<p class="muted">{{t "cheque_note"}}</p>{{/if}}
  <footer><span>{{t "received_by"}}: {{user.username}}</span><span>{{t "signature"}}</span></footer>
</section>`;

export const unitSaleReceiptTemplate: PrintTemplateInput = {
  key: 'gh_unit_sale_receipt',
  entity: 'group_housing.unit_sale_payment',
  label: t('Land unit money receipt', 'জমির ইউনিটের মানি রিসিট'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 10, right: 12, bottom: 10, left: 12 },
  pageNumbers: false,
  locale: 'user',
  html: `${half('office_copy')}<div class="cut"></div>${half('member_copy')}`,
  css: `
.copy { height: 132mm; display: flex; flex-direction: column; gap: 3mm; font-size: 10pt; }
header { display: flex; justify-content: space-between; border-bottom: 1px solid #333; padding-bottom: 2mm; }
.company { font-size: 13pt; font-weight: 700; }
.title { font-size: 13pt; font-weight: 700; text-align: right; }
.right { text-align: right; }
.muted { color: #555; font-size: 8.5pt; }
.void { color: #b00020; font-weight: 700; font-size: 12pt; }
table { width: 100%; border-collapse: collapse; }
.facts th { text-align: left; font-weight: 600; width: 22%; padding: 1mm 0; vertical-align: top; }
.facts td { padding: 1mm 0; }
footer { margin-top: auto; display: flex; justify-content: space-between; padding-top: 8mm; }
footer span:last-child { border-top: 1px solid #333; min-width: 45mm; text-align: center; }
.cut { border-top: 1px dashed #999; margin: 4mm 0; }
`,
};

const RECEIPT_TEXT: Record<string, [string, string]> = {
  title: ['Money receipt', 'মানি রিসিট'],
  office_copy: ['Office copy', 'অফিস কপি'],
  member_copy: ['Member copy', 'সদস্য কপি'],
  no: ['Receipt no.', 'রসিদ নং'],
  date: ['Date', 'তারিখ'],
  from: ['Received from', 'গ্রহণ করা হলো'],
  land: ['Land', 'জমি'],
  sale: ['Sale no.', 'বিক্রয় নং'],
  amount: ['Amount', 'পরিমাণ'],
  words: ['In words', 'কথায়'],
  mode: ['Paid by', 'পরিশোধের মাধ্যম'],
  cash: ['Cash', 'নগদ'],
  cheque: ['Cheque', 'চেক'],
  pay_order: ['Pay order', 'পে-অর্ডার'],
  bank_transfer: ['Bank transfer', 'ব্যাংক ট্রান্সফার'],
  mobile_banking: ['Mobile banking', 'মোবাইল ব্যাংকিং'],
  cheque_no: ['Cheque no.', 'চেক নং'],
  reference: ['Ref.', 'রেফ.'],
  for: ['For', 'বাবদ'],
  for_text: ['Price of land units', 'জমির ইউনিটের মূল্য'],
  cancelled: ['CANCELLED', 'বাতিল'],
  cheque_note: ['Subject to the cheque being cleared.', 'চেক নগদায়নের সাপেক্ষে।'],
  received_by: ['Received by', 'গ্রহণকারী'],
  signature: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const projectTranslations: Translation[] = Object.entries(RECEIPT_TEXT).flatMap(
  ([key, [en, bn]]) => [
    { locale: 'en' as const, key: `gh_unit_sale_receipt.${key}`, text: en },
    { locale: 'bn' as const, key: `gh_unit_sale_receipt.${key}`, text: bn },
  ],
);
