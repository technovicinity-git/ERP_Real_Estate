// BD compliance metadata (08-MODULES/reports-bd-payments.md B, P8-01, P8-03): VAT rates (with
// property VAT by kind, size and district), VDS / TDS rates with amount steps, suppliers' tax
// profiles, the withholding register (read-only), treasury challans and certificates with their
// workflows, the property VAT setting, forms and lists. Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { BD_SETTINGS, DOC_TYPES, ENTITIES, MODULE } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';

export const t = (en: string, bn: string) => ({ en, bn });
type Text = { en: string; bn: string };
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Text,
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const ro = (key: string, type: FieldDefinitionInput['type'], label: Text, extra: Extra = {}) =>
  f(key, type, label, { readOnly: true, ...extra });
const lookup = (entity: string) => ({ lookup: { entity } });
const pct = (key: string, label: Text, extra: Extra = {}) =>
  f(key, 'percent', label, { precision: 2, validation: { min: 0, max: 100 }, ...extra });
const opt = (value: string, en: string, bn: string) => ({ value, label: t(en, bn) });
const state = (
  key: string,
  en: string,
  bn: string,
  color: 'neutral' | 'info' | 'warning' | 'success' | 'danger',
) => ({ value: key, label: t(en, bn), color });

const DRAFT = state('draft', 'Draft', 'খসড়া', 'neutral');
const POSTED = state('posted', 'Posted', 'পোস্ট করা', 'success');
const ISSUED = state('issued', 'Issued', 'জারি করা', 'success');
const CANCELLED = state('cancelled', 'Cancelled', 'বাতিল', 'danger');

const KINDS = [
  opt('vds', 'VDS (VAT deducted at source)', 'ভিডিএস (উৎসে কর্তিত ভ্যাট)'),
  opt('tds', 'TDS (tax deducted at source)', 'টিডিএস (উৎসে কর্তিত আয়কর)'),
];
const NOTE = f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } });
const VALIDITY = [
  f('valid_from', 'date', t('In force from', 'কার্যকর শুরু')),
  f('valid_to', 'date', t('In force to', 'কার্যকর শেষ')),
  f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
];
const supplierLookup = {
  lookup: {
    entity: 'core_admin.party',
    filter: { field: 'party_type', op: 'in' as const, value: ['supplier', 'contractor'] },
  },
};
const cashBankLookup = {
  lookup: {
    entity: 'accounting.account',
    displayField: 'name',
    filter: {
      and: [
        { field: 'cash_bank', op: 'in' as const, value: ['cash', 'bank'] },
        { field: 'is_group', op: 'eq' as const, value: false },
      ],
    },
  },
};
const rateOf = (kind: 'vds' | 'tds') => ({
  lookup: {
    entity: ENTITIES.withholdingRate,
    displayField: 'name',
    filter: {
      and: [
        { field: 'kind', op: 'eq' as const, value: kind },
        { field: 'active', op: 'eq' as const, value: true },
      ],
    },
  },
});
const notProperty = { '!=': [{ var: 'kind' }, 'property'] };

// ------------------------------------------------------------------ VAT rates

const vatRate = {
  key: ENTITIES.vatRate,
  module: MODULE,
  table: 'bd_vat_rates',
  label: t('VAT rate', 'ভ্যাট হার'),
  labelPlural: t('VAT rates', 'ভ্যাট হার'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'bd.vat_rate',
  auditLevel: 'changes',
  hooks: [ENTITIES.vatRate],
  fields: [
    f('code', 'text', t('Code', 'কোড'), { required: true, validation: { maxLength: 30 } }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
    f('kind', 'select', t('Kind', 'ধরন'), {
      required: true,
      default: 'standard',
      options: [
        opt('standard', 'Standard', 'সাধারণ'),
        opt('reduced', 'Reduced', 'হ্রাসকৃত'),
        opt('zero', 'Zero rated', 'শূন্য হার'),
        opt('exempt', 'Exempt', 'অব্যাহতিপ্রাপ্ত'),
        opt('property', 'Property sale', 'সম্পত্তি বিক্রয়'),
      ],
    }),
    pct('rate', t('Rate %', 'হার %'), { required: true }),
    f('property_kind', 'select', t('Property', 'সম্পত্তি'), {
      hidden: notProperty,
      required: { '==': [{ var: 'kind' }, 'property'] },
      options: [
        opt('apartment', 'Apartment', 'অ্যাপার্টমেন্ট'),
        opt('plot', 'Plot', 'প্লট'),
        opt('commercial', 'Commercial space', 'বাণিজ্যিক স্থান'),
        opt('parking', 'Parking or storage', 'পার্কিং বা স্টোরেজ'),
      ],
    }),
    f('area_from', 'decimal', t('Size from (sft)', 'আয়তন থেকে (বর্গফুট)'), {
      precision: 2,
      hidden: notProperty,
      validation: { min: 0 },
      help: t('Empty = any size. Bounds are included.', 'খালি = যেকোনো আয়তন। সীমা অন্তর্ভুক্ত।'),
    }),
    f('area_to', 'decimal', t('Size to (sft)', 'আয়তন পর্যন্ত (বর্গফুট)'), {
      precision: 2,
      hidden: notProperty,
      validation: { min: 0 },
    }),
    f('districts', 'text', t('Districts', 'জেলা'), {
      hidden: notProperty,
      validation: { maxLength: 300 },
      help: t(
        'Only for projects in these districts (comma separated). Empty = anywhere; a district rate wins.',
        'শুধু এসব জেলার প্রকল্পে (কমা দিয়ে আলাদা)। খালি = যেকোনো স্থানে; জেলার হার অগ্রাধিকার পায়।',
      ),
    }),
    ...VALIDITY,
    NOTE,
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ VDS / TDS rates

const withholdingSlab = {
  key: ENTITIES.withholdingSlab,
  module: MODULE,
  table: 'bd_withholding_slabs',
  label: t('Step', 'ধাপ'),
  labelPlural: t('Steps by amount', 'অঙ্ক অনুযায়ী ধাপ'),
  scope: 'company',
  kind: 'child',
  titleField: 'amount_from',
  permissionsKey: 'bd.withholding_rate',
  fields: [
    f('rate_id', 'lookup', t('Rate', 'হার'), lookup(ENTITIES.withholdingRate)),
    f('amount_from', 'money', t('Bill from', 'বিল থেকে'), { required: true, default: '0' }),
    f('amount_to', 'money', t('Bill up to', 'বিল পর্যন্ত'), {
      help: t('Empty = no upper limit.', 'খালি = কোনো ঊর্ধ্বসীমা নেই।'),
    }),
    pct('rate', t('Rate %', 'হার %'), { required: true }),
  ],
} satisfies EntityDefinitionInput;

const withholdingRate = {
  key: ENTITIES.withholdingRate,
  module: MODULE,
  table: 'bd_withholding_rates',
  label: t('VDS / TDS rate', 'ভিডিএস / টিডিএস হার'),
  labelPlural: t('VDS and TDS rates', 'ভিডিএস ও টিডিএস হার'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'bd.withholding_rate',
  auditLevel: 'changes',
  hooks: [ENTITIES.withholdingRate],
  children: [{ key: 'slabs', entity: ENTITIES.withholdingSlab, parentField: 'rate_id' }],
  fields: [
    f('kind', 'select', t('Deduction', 'কর্তন'), { required: true, default: 'vds', options: KINDS }),
    f('code', 'text', t('Service code or section', 'সেবা কোড বা ধারা'), {
      required: true,
      validation: { maxLength: 30 },
    }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 120 } }),
    f('applies_to', 'select', t('Bills for', 'যে বিলের জন্য'), {
      required: true,
      default: 'both',
      options: [
        opt('goods', 'Goods', 'পণ্য'),
        opt('services', 'Services', 'সেবা'),
        opt('both', 'Goods and services', 'পণ্য ও সেবা'),
      ],
    }),
    f('is_default', 'boolean', t('Default', 'ডিফল্ট'), {
      default: false,
      help: t(
        'Used for suppliers without a tax profile.',
        'কর প্রোফাইল নেই এমন সরবরাহকারীর জন্য ব্যবহৃত।',
      ),
    }),
    pct('rate', t('Rate %', 'হার %'), { required: true }),
    pct('rate_no_tin', t('Rate without TIN %', 'টিআইএন না থাকলে হার %'), {
      hidden: { '!=': [{ var: 'kind' }, 'tds'] },
      help: t(
        'For payees without a TIN; empty = the same rate.',
        'টিআইএন নেই এমন প্রাপকের জন্য; খালি = একই হার।',
      ),
    }),
    f('min_amount', 'money', t('Nothing withheld below', 'এর কম হলে কর্তন নেই'), {
      default: '0',
      validation: { min: 0 },
    }),
    ...VALIDITY,
    ro('slab_count', 'int', t('Steps', 'ধাপ')),
    NOTE,
    f('slabs', 'table', t('Steps by bill amount', 'বিলের অঙ্ক অনুযায়ী ধাপ'), {
      table: { entity: ENTITIES.withholdingSlab, parentField: 'rate_id' },
      help: t(
        'The step holding the bill’s value (before VAT) sets the rate.',
        'বিলের মূল্য (ভ্যাট ছাড়া) যে ধাপে পড়ে সেটিই হার ঠিক করে।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

const taxProfile = {
  key: ENTITIES.taxProfile,
  module: MODULE,
  table: 'bd_party_tax_profiles',
  label: t('Supplier tax profile', 'সরবরাহকারীর কর প্রোফাইল'),
  labelPlural: t('Supplier tax profiles', 'সরবরাহকারীর কর প্রোফাইল'),
  scope: 'company',
  kind: 'master',
  titleField: 'party_id',
  permissionsKey: 'bd.tax_profile',
  auditLevel: 'changes',
  hooks: [ENTITIES.taxProfile],
  fields: [
    f('party_id', 'lookup', t('Supplier or contractor', 'সরবরাহকারী বা ঠিকাদার'), {
      required: true,
      ...supplierLookup,
    }),
    f('vds_rate_id', 'lookup', t('VDS rate', 'ভিডিএস হার'), {
      ...rateOf('vds'),
      help: t('Empty = the default VDS rate.', 'খালি = ডিফল্ট ভিডিএস হার।'),
    }),
    f('vds_exempt', 'boolean', t('No VDS', 'ভিডিএস নেই'), { default: false }),
    f('tds_rate_id', 'lookup', t('TDS rate', 'টিডিএস হার'), {
      ...rateOf('tds'),
      help: t('Empty = the default TDS rate.', 'খালি = ডিফল্ট টিডিএস হার।'),
    }),
    f('tds_exempt', 'boolean', t('No TDS', 'টিডিএস নেই'), {
      default: false,
      help: t('E.g. with an exemption certificate.', 'যেমন অব্যাহতি সনদ থাকলে।'),
    }),
    NOTE,
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ the register

const SOURCES = [
  opt('purchase.bill', 'Supplier bill', 'সরবরাহকারীর বিল'),
  opt('purchase.running_bill', 'Contractor running bill', 'ঠিকাদারের চলতি বিল'),
];
const withholding = {
  key: ENTITIES.withholding,
  module: MODULE,
  table: 'bd_withholdings',
  label: t('Deduction at source', 'উৎসে কর্তন'),
  labelPlural: t('Deductions at source', 'উৎসে কর্তন'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'source_doc_no',
  searchFields: ['source_doc_no'],
  permissionsKey: 'bd.withholding',
  hooks: [ENTITIES.withholding],
  fields: [
    ro('kind', 'select', t('Deduction', 'কর্তন'), { options: KINDS }),
    ro('party_id', 'lookup', t('Supplier', 'সরবরাহকারী'), lookup('core_admin.party')),
    ro('source_entity', 'select', t('From', 'উৎস'), { options: SOURCES }),
    ro('source_doc_no', 'text', t('Document', 'নথি')),
    ro('source_date', 'date', t('Date', 'তারিখ')),
    ro('base_amount', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('rate', 'percent', t('Rate %', 'হার %'), { precision: 2 }),
    ro('amount', 'money', t('Withheld', 'কর্তিত')),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      options: [
        state('open', 'Not deposited', 'জমা হয়নি', 'warning'),
        state('deposited', 'Deposited', 'জমা হয়েছে', 'success'),
        state('cancelled', 'Cancelled', 'বাতিল', 'danger'),
      ],
    }),
    ro('deposit_id', 'lookup', t('Challan', 'চালান'), lookup(ENTITIES.deposit)),
    ro('certificate_id', 'lookup', t('Certificate', 'সনদ'), lookup(ENTITIES.certificate)),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ challans and certificates

const doc = () =>
  ro('doc_no', 'text', t('Number', 'নম্বর'), {
    help: t('Given when saved.', 'সংরক্ষণের সময় দেওয়া হয়।'),
  });
const deductionLookup = {
  lookup: {
    entity: ENTITIES.withholding,
    displayField: 'source_doc_no',
    filter: { field: 'status', op: 'ne' as const, value: 'cancelled' },
  },
};

const depositLine = {
  key: ENTITIES.depositLine,
  module: MODULE,
  table: 'bd_tax_deposit_lines',
  label: t('Deduction deposited', 'জমাকৃত কর্তন'),
  labelPlural: t('Deductions deposited', 'জমাকৃত কর্তন'),
  scope: 'company',
  kind: 'child',
  titleField: 'source_doc_no',
  permissionsKey: 'bd.tax_deposit',
  fields: [
    f('deposit_id', 'lookup', t('Challan', 'চালান'), lookup(ENTITIES.deposit)),
    f('withholding_id', 'lookup', t('Deduction', 'কর্তন'), { required: true, ...deductionLookup }),
    ro('party_id', 'lookup', t('Supplier', 'সরবরাহকারী'), lookup('core_admin.party')),
    ro('source_doc_no', 'text', t('Document', 'নথি')),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
  ],
} satisfies EntityDefinitionInput;

const PERIOD = [
  f('period_from', 'date', t('Deductions from', 'কর্তন থেকে')),
  f('period_to', 'date', t('Deductions to', 'কর্তন পর্যন্ত')),
];

const deposit = {
  key: ENTITIES.deposit,
  module: MODULE,
  table: 'bd_tax_deposits',
  label: t('Tax challan', 'কর চালান'),
  labelPlural: t('Tax challans', 'কর চালান'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'challan_no', 'note'],
  permissionsKey: 'bd.tax_deposit',
  numberSeries: DOC_TYPES.deposit,
  auditLevel: 'changes',
  hooks: [ENTITIES.deposit],
  workflow: 'bd_tax_deposit',
  children: [{ key: 'lines', entity: ENTITIES.depositLine, parentField: 'deposit_id' }],
  fields: [
    doc(),
    f('kind', 'select', t('Deposits', 'জমা'), { required: true, default: 'vds', options: KINDS }),
    f('deposit_date', 'date', t('Deposited on', 'জমার তারিখ'), { required: true }),
    ...PERIOD,
    f('challan_no', 'text', t('Challan number', 'চালান নম্বর'), {
      validation: { maxLength: 60 },
      help: t(
        'Treasury or e-challan number; needed to post.',
        'ট্রেজারি বা ই-চালান নম্বর; পোস্টের জন্য প্রয়োজন।',
      ),
    }),
    f('challan_date', 'date', t('Challan date', 'চালানের তারিখ')),
    f('bank_name', 'text', t('Bank / branch', 'ব্যাংক / শাখা'), { validation: { maxLength: 120 } }),
    f('account_id', 'lookup', t('Paid from', 'যেখান থেকে পরিশোধ'), {
      required: true,
      ...cashBankLookup,
    }),
    NOTE,
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, POSTED, CANCELLED],
    }),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
    ro('line_count', 'int', t('Deductions', 'কর্তন')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Deductions deposited', 'জমাকৃত কর্তন'), {
      table: { entity: ENTITIES.depositLine, parentField: 'deposit_id' },
      help: t(
        'Empty = every deduction of this kind in the period not yet deposited.',
        'খালি = এই সময়ের এই ধরনের জমা না হওয়া সব কর্তন।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

const certificateLine = {
  key: ENTITIES.certificateLine,
  module: MODULE,
  table: 'bd_certificate_lines',
  label: t('Deduction certified', 'প্রত্যয়িত কর্তন'),
  labelPlural: t('Deductions certified', 'প্রত্যয়িত কর্তন'),
  scope: 'company',
  kind: 'child',
  titleField: 'source_doc_no',
  permissionsKey: 'bd.certificate',
  fields: [
    f('certificate_id', 'lookup', t('Certificate', 'সনদ'), lookup(ENTITIES.certificate)),
    f('withholding_id', 'lookup', t('Deduction', 'কর্তন'), { required: true, ...deductionLookup }),
    ro('source_doc_no', 'text', t('Document', 'নথি')),
    ro('source_date', 'date', t('Date', 'তারিখ')),
    ro('base_amount', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('amount', 'money', t('Withheld', 'কর্তিত')),
  ],
} satisfies EntityDefinitionInput;

const certificate = {
  key: ENTITIES.certificate,
  module: MODULE,
  table: 'bd_certificates',
  label: t('Deduction certificate', 'কর্তন সনদ'),
  labelPlural: t('Deduction certificates', 'কর্তন সনদ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'bd.certificate',
  numberSeries: DOC_TYPES.certificate,
  auditLevel: 'changes',
  hooks: [ENTITIES.certificate],
  workflow: 'bd_certificate',
  children: [{ key: 'lines', entity: ENTITIES.certificateLine, parentField: 'certificate_id' }],
  fields: [
    doc(),
    f('kind', 'select', t('Certifies', 'প্রত্যয়ন'), {
      required: true,
      default: 'vds',
      options: KINDS,
    }),
    f('party_id', 'lookup', t('Supplier or contractor', 'সরবরাহকারী বা ঠিকাদার'), {
      required: true,
      ...supplierLookup,
    }),
    f('issue_date', 'date', t('Issued on', 'জারির তারিখ'), { required: true }),
    ...PERIOD,
    NOTE,
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, ISSUED, CANCELLED],
    }),
    ro('base_amount', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('amount', 'money', t('Withheld', 'কর্তিত')),
    ro('line_count', 'int', t('Deductions', 'কর্তন')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Deductions certified', 'প্রত্যয়িত কর্তন'), {
      table: { entity: ENTITIES.certificateLine, parentField: 'certificate_id' },
      help: t(
        'Empty = the supplier’s deductions of this kind in the period not yet certified.',
        'খালি = এই সময়ে সরবরাহকারীর এই ধরনের প্রত্যয়ন না হওয়া কর্তন।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [
  vatRate,
  withholdingRate,
  withholdingSlab,
  taxProfile,
  withholding,
  deposit,
  depositLine,
  certificate,
  certificateLine,
];

// ------------------------------------------------------------------ workflows

const wfState = (
  s: ReturnType<typeof state>,
  extra: { editable?: boolean; final?: boolean } = {},
) => ({
  key: s.value,
  label: s.label,
  color: s.color,
  editable: false,
  ...extra,
});
const hasLines = { '>': [{ var: 'line_count' }, 0] };

export const depositWorkflow: WorkflowDefinitionInput = {
  key: 'bd_tax_deposit',
  entity: ENTITIES.deposit,
  stateField: 'status',
  initial: 'draft',
  states: [
    wfState(DRAFT, { editable: true }),
    wfState(POSTED),
    wfState(CANCELLED, { final: true }),
  ],
  transitions: [
    {
      key: 'post',
      from: ['draft'],
      to: 'posted',
      label: t('Post the challan', 'চালান পোস্ট করুন'),
      condition: hasLines,
      serviceHook: WORKFLOW_HOOKS.depositPost,
    },
    {
      key: 'cancel',
      from: ['draft', 'posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.depositCancel,
    },
  ],
};

export const certificateWorkflow: WorkflowDefinitionInput = {
  key: 'bd_certificate',
  entity: ENTITIES.certificate,
  stateField: 'status',
  initial: 'draft',
  states: [
    wfState(DRAFT, { editable: true }),
    wfState(ISSUED),
    wfState(CANCELLED, { final: true }),
  ],
  transitions: [
    {
      key: 'issue',
      from: ['draft'],
      to: 'issued',
      label: t('Issue the certificate', 'সনদ জারি করুন'),
      condition: hasLines,
      serviceHook: WORKFLOW_HOOKS.certificateIssue,
    },
    {
      key: 'cancel',
      from: ['draft', 'issued'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.certificateCancel,
    },
  ],
};

export const workflows = [depositWorkflow, certificateWorkflow];

// ------------------------------------------------------------------ settings

export const settings: SettingDefinition[] = [
  {
    key: BD_SETTINGS.propertyVat,
    type: 'select',
    label: t('VAT on property sales', 'সম্পত্তি বিক্রয়ে ভ্যাট'),
    help: t(
      'Added on top: each price due of a new booking gets a VAT due at the property VAT rate (by size and district). None: no VAT on property sales.',
      'উপরে যোগ: নতুন বুকিংয়ের প্রতিটি মূল্য-কিস্তির সঙ্গে সম্পত্তির ভ্যাট হারে (আয়তন ও জেলা অনুযায়ী) ভ্যাট কিস্তি। নেই: সম্পত্তি বিক্রয়ে ভ্যাট নেই।',
    ),
    options: [
      opt('added', 'Added on top of the price', 'মূল্যের উপরে যোগ'),
      opt('none', 'None', 'নেই'),
    ],
    default: 'added',
    vendorLocked: false,
    group: 'bd_compliance',
  },
];

// ------------------------------------------------------------------ forms and views

const section = (key: string, items: string[], columns: 1 | 2 = 2) => ({
  key,
  columns,
  items: items.map((i) => ({ field: i })),
});
const form = (
  key: string,
  entity: string,
  label: Text,
  sections: ReturnType<typeof section>[],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'],
  layout: { tabs: [{ key: 'main', label, sections }] },
});

export const forms: FormDefinitionInput[] = [
  form('bd_vat_rate.default', ENTITIES.vatRate, t('VAT rate', 'ভ্যাট হার'), [
    section('main', ['code', 'name', 'name_bn', 'kind', 'rate']),
    section('property', ['property_kind', 'area_from', 'area_to', 'districts']),
    section('validity', ['valid_from', 'valid_to', 'active']),
    section('note', ['note'], 1),
  ]),
  form(
    'bd_withholding_rate.default',
    ENTITIES.withholdingRate,
    t('VDS / TDS rate', 'ভিডিএস / টিডিএস হার'),
    [
      section('main', ['kind', 'code', 'name', 'name_bn', 'applies_to', 'is_default']),
      section('rates', ['rate', 'rate_no_tin', 'min_amount', 'slab_count']),
      section('slabs', ['slabs'], 1),
      section('validity', ['valid_from', 'valid_to', 'active']),
      section('note', ['note'], 1),
    ],
  ),
  form(
    'bd_tax_profile.default',
    ENTITIES.taxProfile,
    t('Supplier tax profile', 'সরবরাহকারীর কর প্রোফাইল'),
    [
      section('main', ['party_id']),
      section('rates', ['vds_rate_id', 'vds_exempt', 'tds_rate_id', 'tds_exempt']),
      section('note', ['note'], 1),
    ],
  ),
  form('bd_withholding.default', ENTITIES.withholding, t('Deduction at source', 'উৎসে কর্তন'), [
    section('main', [
      'kind',
      'party_id',
      'source_entity',
      'source_doc_no',
      'source_date',
      'status',
    ]),
    section('amounts', ['base_amount', 'rate', 'amount']),
    section('settled', ['deposit_id', 'certificate_id', 'cancelled_on']),
  ]),
  form('bd_tax_deposit.default', ENTITIES.deposit, t('Tax challan', 'কর চালান'), [
    section('main', ['doc_no', 'kind', 'deposit_date', 'status', 'period_from', 'period_to']),
    section('challan', ['challan_no', 'challan_date', 'bank_name', 'account_id']),
    section('lines', ['lines'], 1),
    section('totals', ['amount', 'line_count', 'posted_on', 'cancel_reason']),
    section('note', ['note'], 1),
  ]),
  form('bd_certificate.default', ENTITIES.certificate, t('Deduction certificate', 'কর্তন সনদ'), [
    section('main', [
      'doc_no',
      'kind',
      'party_id',
      'issue_date',
      'status',
      'period_from',
      'period_to',
    ]),
    section('lines', ['lines'], 1),
    section('totals', ['base_amount', 'amount', 'line_count', 'cancel_reason']),
    section('note', ['note'], 1),
  ]),
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'bd_vat_rate.list',
    entity: ENTITIES.vatRate,
    label: t('VAT rates', 'ভ্যাট হার'),
    type: 'table',
    columns: [
      { field: 'code', width: 130 },
      { field: 'name' },
      { field: 'kind' },
      { field: 'rate' },
      { field: 'property_kind' },
      { field: 'area_from' },
      { field: 'area_to' },
      { field: 'valid_from' },
      { field: 'active' },
    ],
    quickFilters: ['kind', 'active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'bd_withholding_rate.list',
    entity: ENTITIES.withholdingRate,
    label: t('VDS and TDS rates', 'ভিডিএস ও টিডিএস হার'),
    type: 'table',
    columns: [
      { field: 'kind' },
      { field: 'code', width: 110 },
      { field: 'name' },
      { field: 'applies_to' },
      { field: 'rate' },
      { field: 'slab_count' },
      { field: 'is_default' },
      { field: 'active' },
    ],
    quickFilters: ['kind', 'active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'bd_tax_profile.list',
    entity: ENTITIES.taxProfile,
    label: t('Supplier tax profiles', 'সরবরাহকারীর কর প্রোফাইল'),
    type: 'table',
    columns: [
      { field: 'party_id' },
      { field: 'vds_rate_id' },
      { field: 'vds_exempt' },
      { field: 'tds_rate_id' },
      { field: 'tds_exempt' },
    ],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'bd_withholding.list',
    entity: ENTITIES.withholding,
    label: t('Deductions at source', 'উৎসে কর্তন'),
    type: 'table',
    columns: [
      { field: 'source_date' },
      { field: 'kind' },
      { field: 'party_id' },
      { field: 'source_doc_no', width: 140 },
      { field: 'base_amount' },
      { field: 'amount' },
      { field: 'status' },
      { field: 'deposit_id' },
      { field: 'certificate_id' },
    ],
    quickFilters: ['kind', 'status', 'party_id'],
    sort: [{ field: 'source_date', dir: 'desc' }],
  },
  {
    key: 'bd_tax_deposit.list',
    entity: ENTITIES.deposit,
    label: t('Tax challans', 'কর চালান'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'kind' },
      { field: 'deposit_date' },
      { field: 'challan_no' },
      { field: 'amount' },
      { field: 'line_count' },
      { field: 'status' },
    ],
    quickFilters: ['kind', 'status'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'bd_certificate.list',
    entity: ENTITIES.certificate,
    label: t('Deduction certificates', 'কর্তন সনদ'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'kind' },
      { field: 'party_id' },
      { field: 'issue_date' },
      { field: 'period_from' },
      { field: 'period_to' },
      { field: 'amount' },
      { field: 'status' },
    ],
    quickFilters: ['kind', 'status', 'party_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
