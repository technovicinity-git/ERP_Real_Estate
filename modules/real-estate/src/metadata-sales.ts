// Real-estate metadata for sales and money receipts (08-MODULES/real-estate.md §3.3, §3.5;
// P5-09, P5-10): the sale and collection entities (written only by their services; read through
// the generic API), the receipt's allocations as a child table, list views, the collection
// settings and the money receipt print template (EN/BN, office + customer copy on one A4).
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  PrintTemplateInput,
  SettingDefinition,
  Translation,
  ViewDefinitionInput,
} from '@nexus/core-metadata';

import {
  BACKDATE_SETTING,
  COLLECTION_ENTITY,
  LATE_FEE_ORDER_SETTING,
} from './collection-service.js';
import { HOOK_KEYS } from './hooks.js';
import { SALE_ENTITY } from './sale-service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({
  key,
  type,
  label,
  storage: 'column',
  system: true,
  readOnly: true,
  ...extra,
});
const opts = (...pairs: [string, string, string][]) =>
  pairs.map(([value, en, bn]) => ({ value, label: t(en, bn) }));
const lookup = (entity: string) => ({ lookup: { entity } });

export const SALE_STATUS_OPTIONS = [
  { value: 'active', label: t('Active', 'চলমান'), color: 'success' },
  { value: 'completed', label: t('Completed', 'সম্পন্ন'), color: 'info' },
  { value: 'cancelled', label: t('Cancelled', 'বাতিল'), color: 'danger' },
  { value: 'transferred', label: t('Transferred', 'হস্তান্তরিত'), color: 'neutral' },
];
const PROGRESS = opts(
  ['not_started', 'Not started', 'শুরু হয়নি'],
  ['in_progress', 'In progress', 'চলছে'],
  ['done', 'Done', 'সম্পন্ন'],
);
export const COLLECTION_MODE_OPTIONS = opts(
  ['cash', 'Cash', 'নগদ'],
  ['cheque', 'Cheque', 'চেক'],
  ['pay_order', 'Pay order', 'পে-অর্ডার'],
  ['bank_transfer', 'Bank transfer', 'ব্যাংক ট্রান্সফার'],
  ['mobile_banking', 'Mobile banking', 'মোবাইল ব্যাংকিং'],
  ['online', 'Online', 'অনলাইন'],
);
export const COLLECTION_STATUS_OPTIONS = [
  { value: 'received', label: t('Received', 'গৃহীত'), color: 'info' },
  { value: 'cleared', label: t('Cleared', 'ক্লিয়ার'), color: 'success' },
  { value: 'bounced', label: t('Bounced', 'বাউন্স'), color: 'danger' },
  { value: 'cancelled', label: t('Cancelled', 'বাতিল'), color: 'neutral' },
];
const DUE_TYPE_OPTIONS = opts(
  ['booking_money', 'Booking money', 'বুকিং মানি'],
  ['down_payment', 'Down payment', 'ডাউন পেমেন্ট'],
  ['installment', 'Installment', 'কিস্তি'],
  ['milestone', 'Milestone due', 'মাইলফলক কিস্তি'],
  ['charge', 'Charge', 'চার্জ'],
  ['vat', 'VAT', 'ভ্যাট'],
);

export const sale = {
  key: SALE_ENTITY,
  module: 'real_estate',
  table: 're_sales',
  label: t('Sale', 'বিক্রয়'),
  labelPlural: t('Sales', 'বিক্রয়'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'agreement_no'],
  permissionsKey: 're.sale',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.sale],
  fields: [
    f('doc_no', 'text', t('Sale no.', 'বিক্রয় নং')),
    f('sale_date', 'date', t('Date', 'তারিখ')),
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), lookup('real_estate.unit')),
    f('party_id', 'lookup', t('Customer', 'গ্রাহক'), lookup('core_admin.party')),
    f('agreement_no', 'text', t('Agreement no.', 'চুক্তি নং')),
    f('agreement_date', 'date', t('Agreement date', 'চুক্তির তারিখ')),
    f('total_price', 'money', t('Total price', 'মোট মূল্য')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'active',
      options: SALE_STATUS_OPTIONS,
    }),
    f('registration_status', 'select', t('Registration', 'রেজিস্ট্রেশন'), {
      default: 'not_started',
      options: PROGRESS,
    }),
    f('handover_status', 'select', t('Handover', 'হস্তান্তর'), {
      default: 'not_started',
      options: PROGRESS,
    }),
    f('note', 'textarea', t('Note', 'নোট')),
  ],
} satisfies EntityDefinitionInput;

export const collectionAllocation = {
  key: 'real_estate.collection_allocation',
  module: 'real_estate',
  table: 're_collection_allocations',
  label: t('Allocation', 'বণ্টন'),
  labelPlural: t('Allocations', 'বণ্টন'),
  scope: 'company',
  kind: 'child',
  titleField: 'due_type',
  permissionsKey: 're.collection',
  fields: [
    f('collection_id', 'lookup', t('Receipt', 'রসিদ'), lookup(COLLECTION_ENTITY)),
    f('due_type', 'select', t('Due', 'কিস্তি'), { options: DUE_TYPE_OPTIONS }),
    f('part_no', 'int', t('No.', 'নং')),
    f('part_count', 'int', t('Of', 'মোট')),
    f('due_date', 'date', t('Due date', 'নির্ধারিত তারিখ')),
    f('amount', 'money', t('Amount', 'পরিমাণ')),
    f('source', 'select', t('From', 'উৎস'), {
      options: opts(['receipt', 'This receipt', 'এই রসিদ'], ['advance', 'Advance', 'অগ্রিম']),
    }),
    f('applied_on', 'date', t('Applied on', 'প্রয়োগের তারিখ')),
    f('reversed_at', 'datetime', t('Reversed', 'বাতিলকৃত')),
  ],
} satisfies EntityDefinitionInput;

export const collection = {
  key: COLLECTION_ENTITY,
  module: 'real_estate',
  table: 're_collections',
  label: t('Money receipt', 'মানি রিসিট'),
  labelPlural: t('Collections', 'আদায়'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'cheque_no', 'reference_no'],
  permissionsKey: 're.collection',
  scopeFields: { project: 'project_id' },
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.collection],
  children: [
    {
      key: 'allocations',
      entity: 'real_estate.collection_allocation',
      parentField: 'collection_id',
    },
  ],
  fields: [
    f('doc_no', 'text', t('Receipt no.', 'রসিদ নং')),
    f('receipt_date', 'date', t('Date', 'তারিখ')),
    f('sale_id', 'lookup', t('Sale', 'বিক্রয়'), lookup(SALE_ENTITY)),
    f('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    f('project_id', 'lookup', t('Project', 'প্রকল্প'), lookup('real_estate.project')),
    f('unit_id', 'lookup', t('Unit', 'ইউনিট'), lookup('real_estate.unit')),
    f('payer_party_id', 'lookup', t('Received from', 'প্রদানকারী'), lookup('core_admin.party')),
    f('amount', 'money', t('Amount', 'পরিমাণ')),
    f('allocated_amount', 'money', t('Allocated', 'বণ্টিত')),
    f('advance_amount', 'money', t('Advance left', 'অবশিষ্ট অগ্রিম')),
    f('mode', 'select', t('Mode', 'মাধ্যম'), { options: COLLECTION_MODE_OPTIONS }),
    f(
      'deposit_account_id',
      'lookup',
      t('Deposited to', 'জমার হিসাব'),
      lookup('accounting.account'),
    ),
    f('bank_name', 'text', t('Bank', 'ব্যাংক')),
    f('branch', 'text', t('Branch', 'শাখা')),
    f('cheque_no', 'text', t('Cheque no.', 'চেক নং')),
    f('cheque_date', 'date', t('Cheque date', 'চেকের তারিখ')),
    f('reference_no', 'text', t('Reference / transaction ID', 'রেফারেন্স / লেনদেন আইডি')),
    f('provider', 'text', t('Provider', 'প্রদানকারী প্রতিষ্ঠান')),
    f('sender_no', 'text', t('Sender no.', 'প্রেরকের নম্বর')),
    f('status', 'select', t('Status', 'অবস্থা'), {
      default: 'received',
      options: COLLECTION_STATUS_OPTIONS,
    }),
    f('remarks', 'text', t('Remarks', 'মন্তব্য')),
    f('cancel_reason', 'text', t('Cancel reason', 'বাতিলের কারণ')),
    f('locale', 'select', t('Receipt language', 'রসিদের ভাষা'), {
      options: opts(['en', 'English', 'ইংরেজি'], ['bn', 'Bangla', 'বাংলা']),
    }),
    f('allocations', 'table', t('Paid against', 'যে কিস্তিতে'), {
      table: { entity: 'real_estate.collection_allocation', parentField: 'collection_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const saleViews: ViewDefinitionInput[] = [
  {
    key: 'sale.list',
    entity: SALE_ENTITY,
    label: t('Sales', 'বিক্রয়'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'sale_date' },
      { field: 'project_id' },
      { field: 'unit_id' },
      { field: 'party_id' },
      { field: 'total_price', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'status'],
    sort: [{ field: 'sale_date', dir: 'desc' }],
  },
  {
    key: 'collection.list',
    entity: COLLECTION_ENTITY,
    label: t('Money receipts', 'মানি রিসিট'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'receipt_date' },
      { field: 'project_id' },
      { field: 'unit_id' },
      { field: 'payer_party_id' },
      { field: 'mode' },
      { field: 'amount', aggregate: 'sum' },
      { field: 'status' },
    ],
    quickFilters: ['project_id', 'mode', 'status'],
    sort: [{ field: 'receipt_date', dir: 'desc' }],
  },
  {
    key: 'collection.cheques',
    entity: COLLECTION_ENTITY,
    label: t('Cheques not cleared', 'ক্লিয়ার না হওয়া চেক'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'receipt_date' },
      { field: 'unit_id' },
      { field: 'payer_party_id' },
      { field: 'cheque_no' },
      { field: 'cheque_date' },
      { field: 'bank_name' },
      { field: 'amount', aggregate: 'sum' },
    ],
    filters: {
      and: [
        { field: 'mode', op: 'in', value: ['cheque', 'pay_order'] },
        { field: 'status', op: 'eq', value: 'received' },
      ],
    },
    sort: [{ field: 'cheque_date', dir: 'asc' }],
  },
];

export const collectionSettings: SettingDefinition[] = [
  {
    key: LATE_FEE_ORDER_SETTING,
    type: 'select',
    label: t('Late fees are paid', 'বিলম্ব ফি পরিশোধ হয়'),
    help: t(
      'When a payment is allocated to dues: late fees and charges before or after the installments.',
      'কিস্তিতে টাকা বণ্টনের সময়: বিলম্ব ফি ও চার্জ কিস্তির আগে না পরে।',
    ),
    options: opts(['last', 'Last', 'শেষে'], ['first', 'First', 'প্রথমে']),
    default: 'last',
    vendorLocked: false,
    group: 'collections',
  },
  {
    key: BACKDATE_SETTING,
    type: 'boolean',
    label: t('Allow back-dated receipts', 'পূর্বের তারিখে রসিদ দেওয়া যাবে'),
    help: t('Only within an open accounting period.', 'শুধু খোলা হিসাবকালের মধ্যে।'),
    default: false,
    vendorLocked: false,
    group: 'collections',
  },
];

// ---------------------------------------------------------------- money receipt (print)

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
    <tr><th>{{t "no"}}</th><td>{{record.doc_no}}</td><th>{{t "date"}}</th><td>{{date record.receipt_date}}</td></tr>
    <tr><th>{{t "from"}}</th><td colspan="3">{{title "payer_party_id" record.payer_party_id}}</td></tr>
    <tr><th>{{t "unit"}}</th><td>{{title "unit_id" record.unit_id}} · {{title "project_id" record.project_id}}</td><th>{{t "sale"}}</th><td>{{title "sale_id" record.sale_id}}</td></tr>
    <tr><th>{{t "amount"}}</th><td colspan="3"><strong>{{money record.amount}}</strong></td></tr>
    <tr><th>{{t "words"}}</th><td colspan="3">{{amountInWords record.amount}}</td></tr>
    <tr><th>{{t "mode"}}</th><td colspan="3">{{#ifEq record.mode "cash"}}{{t "cash"}}{{/ifEq}}{{#ifEq record.mode "cheque"}}{{t "cheque"}}{{/ifEq}}{{#ifEq record.mode "pay_order"}}{{t "pay_order"}}{{/ifEq}}{{#ifEq record.mode "bank_transfer"}}{{t "bank_transfer"}}{{/ifEq}}{{#ifEq record.mode "mobile_banking"}}{{t "mobile_banking"}}{{/ifEq}}{{#ifEq record.mode "online"}}{{t "online"}}{{/ifEq}}{{#if record.cheque_no}} · {{t "cheque_no"}} {{record.cheque_no}} ({{date record.cheque_date}}){{#if record.bank_name}}, {{record.bank_name}}{{/if}}{{/if}}{{#if record.reference_no}} · {{t "reference"}} {{record.reference_no}}{{/if}}</td></tr>
  </table>
  <table class="lines">
    <thead><tr><th>{{t "against"}}</th><th>{{t "due_date"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
    <tbody>
      {{#each allocations}}{{#unless reversed_at}}<tr><td>{{#ifEq due_type "booking_money"}}{{t "booking_money"}}{{/ifEq}}{{#ifEq due_type "down_payment"}}{{t "down_payment"}}{{/ifEq}}{{#ifEq due_type "installment"}}{{t "installment"}} {{number part_no}}/{{number part_count}}{{/ifEq}}{{#ifEq due_type "milestone"}}{{t "milestone"}}{{/ifEq}}{{#ifEq due_type "charge"}}{{t "charge"}}{{/ifEq}}{{#ifEq due_type "vat"}}{{t "vat"}}{{/ifEq}}</td><td>{{date due_date}}</td><td class="num">{{money amount}}</td></tr>{{/unless}}{{/each}}
      {{#ifEq record.advance_amount "0.00"}}{{else}}<tr><td colspan="2">{{t "advance"}}</td><td class="num">{{money record.advance_amount}}</td></tr>{{/ifEq}}
    </tbody>
  </table>
  {{#if record.cheque_no}}<p class="muted">{{t "cheque_note"}}</p>{{/if}}
  <footer><span>{{t "received_by"}}: {{user.username}}</span><span>{{t "signature"}}</span></footer>
</section>`;

export const moneyReceiptTemplate: PrintTemplateInput = {
  key: 'money_receipt',
  entity: COLLECTION_ENTITY,
  label: t('Money receipt', 'মানি রিসিট'),
  paper: 'A4',
  orientation: 'portrait',
  marginsMm: { top: 10, right: 12, bottom: 10, left: 12 },
  pageNumbers: false,
  locale: 'user',
  html: `${half('office_copy')}<div class="cut"></div>${half('customer_copy')}`,
  css: `
.copy { height: 132mm; display: flex; flex-direction: column; gap: 3mm; font-size: 10pt; }
header { display: flex; justify-content: space-between; border-bottom: 1px solid #333; padding-bottom: 2mm; }
.company { font-size: 13pt; font-weight: 700; }
.title { font-size: 13pt; font-weight: 700; text-align: right; }
.right { text-align: right; }
.muted { color: #555; font-size: 8.5pt; }
table { width: 100%; border-collapse: collapse; }
.facts th { text-align: left; font-weight: 600; width: 22%; padding: 1mm 0; vertical-align: top; }
.facts td { padding: 1mm 0; }
.lines th, .lines td { border-bottom: 1px solid #ddd; padding: 1mm; text-align: left; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; }
footer { margin-top: auto; display: flex; justify-content: space-between; padding-top: 8mm; }
footer span:last-child { border-top: 1px solid #333; min-width: 45mm; text-align: center; }
.cut { border-top: 1px dashed #999; margin: 4mm 0; }
`,
};

const RECEIPT_TEXT: Record<string, [string, string]> = {
  title: ['Money receipt', 'মানি রিসিট'],
  office_copy: ['Office copy', 'অফিস কপি'],
  customer_copy: ['Customer copy', 'গ্রাহক কপি'],
  no: ['Receipt no.', 'রসিদ নং'],
  date: ['Date', 'তারিখ'],
  from: ['Received from', 'গ্রহণ করা হলো'],
  unit: ['Unit', 'ইউনিট'],
  sale: ['Sale no.', 'বিক্রয় নং'],
  amount: ['Amount', 'পরিমাণ'],
  words: ['In words', 'কথায়'],
  mode: ['Paid by', 'পরিশোধের মাধ্যম'],
  cash: ['Cash', 'নগদ'],
  cheque: ['Cheque', 'চেক'],
  pay_order: ['Pay order', 'পে-অর্ডার'],
  bank_transfer: ['Bank transfer', 'ব্যাংক ট্রান্সফার'],
  mobile_banking: ['Mobile banking', 'মোবাইল ব্যাংকিং'],
  online: ['Online', 'অনলাইন'],
  cheque_no: ['Cheque no.', 'চেক নং'],
  reference: ['Ref.', 'রেফ.'],
  against: ['Paid against', 'যে কিস্তিতে'],
  due_date: ['Due date', 'নির্ধারিত তারিখ'],
  booking_money: ['Booking money', 'বুকিং মানি'],
  down_payment: ['Down payment', 'ডাউন পেমেন্ট'],
  installment: ['Installment', 'কিস্তি'],
  milestone: ['Milestone due', 'মাইলফলক কিস্তি'],
  charge: ['Charge', 'চার্জ'],
  vat: ['VAT', 'ভ্যাট'],
  advance: ['Held as advance', 'অগ্রিম হিসেবে জমা'],
  cheque_note: ['Subject to the cheque being cleared.', 'চেক নগদায়নের সাপেক্ষে।'],
  received_by: ['Received by', 'গ্রহণকারী'],
  signature: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const saleTranslations: Translation[] = Object.entries(RECEIPT_TEXT).flatMap(
  ([key, [en, bn]]) => [
    { locale: 'en' as const, key: `money_receipt.${key}`, text: en },
    { locale: 'bn' as const, key: `money_receipt.${key}`, text: bn },
  ],
);
