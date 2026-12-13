// Real-estate metadata for rental (08-MODULES/real-estate.md §11; P5-15): the lease (drafted and
// edited in the generic form; activated, billed, collected and ended on the lease page), its rent
// invoices and rent receipts (made by the rental service, read here) and their list views.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  ViewDefinitionInput,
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
const ro = { readOnly: true } as const;
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string) => ({ lookup: { entity } });

export const LEASE_STATUS_OPTIONS = opts(
  ['draft', 'Draft', 'খসড়া'],
  ['active', 'Active', 'চালু'],
  ['ended', 'Ended', 'সমাপ্ত'],
);
const INVOICE_STATUS_OPTIONS = opts(
  ['open', 'Unpaid', 'অপরিশোধিত'],
  ['partial', 'Part paid', 'আংশিক পরিশোধিত'],
  ['paid', 'Paid', 'পরিশোধিত'],
  ['cancelled', 'Cancelled', 'বাতিল'],
);
const RECEIPT_MODE_OPTIONS = opts(
  ['cash', 'Cash', 'নগদ'],
  ['cheque', 'Cheque', 'চেক'],
  ['bank_transfer', 'Bank transfer', 'ব্যাংক ট্রান্সফার'],
  ['mobile_banking', 'Mobile banking', 'মোবাইল ব্যাংকিং'],
);

export const lease = {
  key: 'real_estate.lease',
  module: 'real_estate',
  table: 're_leases',
  label: t('Lease', 'লিজ'),
  labelPlural: t('Leases', 'লিজ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 're.lease',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.lease],
  fields: [
    f('doc_no', 'text', t('Lease no.', 'লিজ নং'), {
      ...ro,
      help: t('Given when the lease is activated.', 'লিজ চালু হলে দেওয়া হয়।'),
    }),
    f('status', 'select', t('Status', 'অবস্থা'), {
      ...ro,
      default: 'draft',
      options: LEASE_STATUS_OPTIONS,
    }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), {
      required: true,
      ...lookup('real_estate.project'),
    }),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), {
      required: true,
      ...lookup('real_estate.unit'),
      help: t(
        'An available unit is taken off sale when the lease starts.',
        'লিজ চালু হলে খালি ইউনিট বিক্রয় থেকে সরানো হয়।',
      ),
    }),
    f('tenant_party_id', 'lookup', t('Tenant', 'ভাড়াটিয়া'), {
      required: true,
      ...lookup('core_admin.party'),
    }),
    f('start_date', 'date', t('Starts', 'শুরু'), { required: true, default: { var: 'today' } }),
    f('end_date', 'date', t('Ends', 'শেষ'), { required: true }),
    f('rent', 'money', t('Monthly rent', 'মাসিক ভাড়া'), {
      required: true,
      validation: { min: 0 },
    }),
    f('service_charge', 'money', t('Monthly service charge', 'মাসিক সার্ভিস চার্জ'), {
      default: '0',
      validation: { min: 0 },
    }),
    f('security_deposit', 'money', t('Security deposit', 'জামানত'), {
      default: '0',
      validation: { min: 0 },
      help: t('Invoiced when the lease starts.', 'লিজ চালু হলে চালান হয়।'),
    }),
    f('escalation_percent', 'decimal', t('Yearly increase %', 'বার্ষিক বৃদ্ধি %'), {
      default: '0',
      validation: { min: 0, max: 100 },
      help: t(
        'Rent goes up by this much on every full year of the lease.',
        'লিজের প্রতি পূর্ণ বছরে ভাড়া এতটা বাড়ে।',
      ),
    }),
    f('billing_day', 'int', t('Billing day', 'বিলের দিন'), {
      required: true,
      default: 1,
      validation: { min: 1, max: 28 },
      help: t(
        'Day of the month rent is billed and due (1–28).',
        'মাসের যে দিনে ভাড়ার বিল ও পরিশোধ (১–২৮)।',
      ),
    }),
    f('activated_on', 'date', t('Activated on', 'চালুর তারিখ'), ro),
    f('invoiced_through', 'text', t('Billed through', 'বিল হয়েছে পর্যন্ত'), ro),
    f('ended_on', 'date', t('Ended on', 'সমাপ্তির তারিখ'), ro),
    f('end_reason', 'text', t('Why it ended', 'সমাপ্তির কারণ'), ro),
    f('note', 'textarea', t('Note', 'নোট')),
  ],
} satisfies EntityDefinitionInput;

export const rentInvoice = {
  key: 'real_estate.rent_invoice',
  module: 'real_estate',
  table: 're_rent_invoices',
  label: t('Rent invoice', 'ভাড়ার চালান'),
  labelPlural: t('Rent invoices', 'ভাড়ার চালান'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 're.lease',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  fields: [
    f('doc_no', 'text', t('Invoice no.', 'চালান নং'), ro),
    f('lease_id', 'lookup', t('Lease', 'লিজ'), { ...ro, ...lookup('real_estate.lease') }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), { ...ro, ...lookup('real_estate.project') }),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { ...ro, ...lookup('real_estate.unit') }),
    f('tenant_party_id', 'lookup', t('Tenant', 'ভাড়াটিয়া'), {
      ...ro,
      ...lookup('core_admin.party'),
    }),
    f('kind', 'select', t('For', 'বাবদ'), {
      ...ro,
      options: opts(['rent', 'Rent', 'ভাড়া'], ['deposit', 'Security deposit', 'জামানত']),
    }),
    f('period', 'text', t('Month', 'মাস'), ro),
    f('due_date', 'date', t('Due', 'পরিশোধের তারিখ'), ro),
    f('total', 'money', t('Amount', 'পরিমাণ'), ro),
    f('paid', 'money', t('Paid', 'পরিশোধিত'), ro),
    f('status', 'select', t('Status', 'অবস্থা'), { ...ro, options: INVOICE_STATUS_OPTIONS }),
  ],
} satisfies EntityDefinitionInput;

export const rentReceipt = {
  key: 'real_estate.rent_receipt',
  module: 'real_estate',
  table: 're_rent_receipts',
  label: t('Rent receipt', 'ভাড়ার রসিদ'),
  labelPlural: t('Rent receipts', 'ভাড়ার রসিদ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no'],
  permissionsKey: 're.lease',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.afterSale],
  fields: [
    f('doc_no', 'text', t('Receipt no.', 'রসিদ নং'), ro),
    f('lease_id', 'lookup', t('Lease', 'লিজ'), { ...ro, ...lookup('real_estate.lease') }),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), { ...ro, ...lookup('real_estate.project') }),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), { ...ro, ...lookup('real_estate.unit') }),
    f('tenant_party_id', 'lookup', t('Tenant', 'ভাড়াটিয়া'), {
      ...ro,
      ...lookup('core_admin.party'),
    }),
    f('receipt_date', 'date', t('Date', 'তারিখ'), ro),
    f('mode', 'select', t('Paid by', 'পরিশোধের মাধ্যম'), { ...ro, options: RECEIPT_MODE_OPTIONS }),
    f('amount', 'money', t('Amount', 'পরিমাণ'), ro),
    f('status', 'select', t('Status', 'অবস্থা'), {
      ...ro,
      options: opts(['received', 'Received', 'গৃহীত'], ['cancelled', 'Cancelled', 'বাতিল']),
    }),
  ],
} satisfies EntityDefinitionInput;

export const rentalViews: ViewDefinitionInput[] = [
  {
    key: 'lease.list',
    entity: 'real_estate.lease',
    label: t('Leases', 'লিজ'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'project_id' },
      { field: 'unit_id' },
      { field: 'tenant_party_id' },
      { field: 'start_date' },
      { field: 'end_date' },
      { field: 'rent', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
  },
  {
    key: 'rent_invoice.list',
    entity: 'real_estate.rent_invoice',
    label: t('Rent invoices', 'ভাড়ার চালান'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'tenant_party_id' },
      { field: 'unit_id' },
      { field: 'kind' },
      { field: 'period' },
      { field: 'due_date' },
      { field: 'total', aggregate: 'sum' },
      { field: 'paid', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
  },
];
