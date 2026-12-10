// Payments metadata (reports-bd-payments.md C, P8-04, P8-05): payment links (made and sent from
// their screen; cancelled through their workflow), gateway transactions (read-only; the coded card
// `pay.TransactionCheck` asks the gateway about one) and settlements imported from the gateway's
// report (cancelled through their workflow). Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { DOC_TYPES, ENTITIES, MODULE } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';

const t = (en: string, bn: string) => ({ en, bn });
type Text = { en: string; bn: string };
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const ro = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Text,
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
const lookup = (entity: string) => ({ lookup: { entity } });
const state = (
  key: string,
  en: string,
  bn: string,
  color: 'neutral' | 'info' | 'warning' | 'success' | 'danger',
) => ({ value: key, label: t(en, bn), color });

const ACTIVE = state('active', 'Active', 'সক্রিয়', 'info');
const CANCELLED = state('cancelled', 'Cancelled', 'বাতিল', 'danger');
const POSTED = state('posted', 'Posted', 'পোস্ট করা', 'success');
const TX_STATUS = [
  state('initiated', 'Started, not finished', 'শুরু হয়েছে, শেষ হয়নি', 'neutral'),
  state('valid', 'Received', 'গৃহীত', 'success'),
  state('failed', 'Failed', 'ব্যর্থ', 'danger'),
  state('cancelled', 'Cancelled by the customer', 'গ্রাহক বাতিল করেছেন', 'neutral'),
  state('expired', 'Not completed', 'সম্পন্ন হয়নি', 'neutral'),
  state('review', 'Needs review', 'পর্যালোচনা প্রয়োজন', 'warning'),
];
const NOTE = {
  key: 'note',
  type: 'text',
  label: t('Note', 'নোট'),
  storage: 'column',
  system: true,
  validation: { maxLength: 300 },
} satisfies FieldDefinitionInput;

// ------------------------------------------------------------------ payment links

const link = {
  key: ENTITIES.link,
  module: MODULE,
  table: 'pay_links',
  label: t('Payment link', 'পেমেন্ট লিংক'),
  labelPlural: t('Payment links', 'পেমেন্ট লিংক'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'unit_code', 'sent_to'],
  permissionsKey: 'pay.link',
  auditLevel: 'changes',
  hooks: [ENTITIES.link],
  workflow: 'pay_link',
  fields: [
    ro('doc_no', 'text', t('Sale or booking', 'বিক্রয় বা বুকিং')),
    ro('unit_code', 'text', t('Unit', 'ইউনিট')),
    ro('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    ro('party_id', 'lookup', t('Customer', 'গ্রাহক'), lookup('core_admin.party')),
    ro('amount_kind', 'select', t('Asks for', 'যা চাওয়া হয়'), {
      options: [
        { value: 'due_now', label: t('What is due when paid', 'পরিশোধের সময় যা বকেয়া') },
        { value: 'fixed', label: t('A fixed amount', 'নির্দিষ্ট অঙ্ক') },
      ],
    }),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
    ro('expires_at', 'datetime', t('Valid until', 'মেয়াদ')),
    ro('status', 'select', t('Status', 'অবস্থা'), { options: [ACTIVE, CANCELLED] }),
    ro('sent_to', 'text', t('Sent to', 'যাকে পাঠানো')),
    ro('sent_at', 'datetime', t('Sent at', 'পাঠানোর সময়')),
    ro('paid_amount', 'money', t('Paid', 'পরিশোধিত')),
    ro('paid_at', 'datetime', t('Paid at', 'পরিশোধের সময়')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    NOTE,
  ],
} satisfies EntityDefinitionInput;

const transaction = {
  key: ENTITIES.transaction,
  module: MODULE,
  table: 'pay_transactions',
  label: t('Online payment', 'অনলাইন পেমেন্ট'),
  labelPlural: t('Online payments', 'অনলাইন পেমেন্ট'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'tran_id',
  searchFields: ['tran_id', 'bank_tran_id', 'collection_no'],
  permissionsKey: 'pay.transaction',
  hooks: [ENTITIES.transaction],
  fields: [
    ro('tran_id', 'text', t('Transaction id', 'লেনদেন আইডি')),
    ro('link_id', 'lookup', t('Payment link', 'পেমেন্ট লিংক'), lookup(ENTITIES.link)),
    ro('booking_id', 'lookup', t('Booking', 'বুকিং'), lookup('real_estate.booking')),
    ro('party_id', 'lookup', t('Customer', 'গ্রাহক'), lookup('core_admin.party')),
    ro('mode', 'select', t('Store', 'স্টোর'), {
      options: [
        { value: 'sandbox', label: t('Sandbox (test)', 'স্যান্ডবক্স (পরীক্ষা)') },
        { value: 'live', label: t('Live', 'লাইভ') },
      ],
    }),
    ro('amount', 'money', t('Amount', 'অঙ্ক')),
    ro('status', 'select', t('Status', 'অবস্থা'), { options: TX_STATUS }),
    ro('error', 'text', t('Why', 'কারণ')),
    ro('collection_no', 'text', t('Money receipt', 'মানি রিসিপ্ট')),
    ro('bank_tran_id', 'text', t('Bank transaction id', 'ব্যাংক লেনদেন আইডি')),
    ro('card_type', 'text', t('Paid by', 'পরিশোধের মাধ্যম')),
    ro('store_amount', 'money', t('Store gets (after charges)', 'স্টোর পাবে (চার্জ বাদে)')),
    ro('risk_title', 'text', t('Gateway risk', 'গেটওয়ে ঝুঁকি')),
    ro('validated_at', 'datetime', t('Confirmed at', 'নিশ্চিতের সময়')),
    ro('ipn_count', 'int', t('Gateway notices', 'গেটওয়ে নোটিশ')),
    ro('settlement_id', 'lookup', t('Settlement', 'নিষ্পত্তি'), lookup(ENTITIES.settlement)),
    ro('fee', 'money', t('Gateway charge', 'গেটওয়ে চার্জ')),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ settlements

const settlementLine = {
  key: ENTITIES.settlementLine,
  module: MODULE,
  table: 'pay_settlement_lines',
  label: t('Settled payment', 'নিষ্পত্তিকৃত পেমেন্ট'),
  labelPlural: t('Settled payments', 'নিষ্পত্তিকৃত পেমেন্ট'),
  scope: 'company',
  kind: 'child',
  titleField: 'tran_id',
  permissionsKey: 'pay.settlement',
  fields: [
    ro('settlement_id', 'lookup', t('Settlement', 'নিষ্পত্তি'), lookup(ENTITIES.settlement)),
    ro('transaction_id', 'lookup', t('Payment', 'পেমেন্ট'), lookup(ENTITIES.transaction)),
    ro('tran_id', 'text', t('Transaction id', 'লেনদেন আইডি')),
    ro('gross', 'money', t('Paid by customer', 'গ্রাহক পরিশোধ করেছেন')),
    ro('fee', 'money', t('Gateway charge', 'গেটওয়ে চার্জ')),
    ro('net', 'money', t('Paid to bank', 'ব্যাংকে জমা')),
  ],
} satisfies EntityDefinitionInput;

const settlement = {
  key: ENTITIES.settlement,
  module: MODULE,
  table: 'pay_settlements',
  label: t('Gateway settlement', 'গেটওয়ে নিষ্পত্তি'),
  labelPlural: t('Gateway settlements', 'গেটওয়ে নিষ্পত্তি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reference', 'file_name'],
  permissionsKey: 'pay.settlement',
  numberSeries: DOC_TYPES.settlement,
  auditLevel: 'changes',
  hooks: [ENTITIES.settlement],
  workflow: 'pay_settlement',
  children: [{ key: 'lines', entity: ENTITIES.settlementLine, parentField: 'settlement_id' }],
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    ro('settlement_date', 'date', t('Paid into the bank on', 'ব্যাংকে জমার তারিখ')),
    ro('bank_account_id', 'lookup', t('Bank account', 'ব্যাংক হিসাব'), {
      lookup: { entity: 'accounting.account', displayField: 'name' },
    }),
    ro('reference', 'text', t('Reference', 'রেফারেন্স')),
    ro('file_name', 'text', t('Report file', 'রিপোর্ট ফাইল')),
    ro('gross', 'money', t('Paid by customers', 'গ্রাহকরা পরিশোধ করেছেন')),
    ro('fee', 'money', t('Gateway charges', 'গেটওয়ে চার্জ')),
    ro('net', 'money', t('Paid to bank', 'ব্যাংকে জমা')),
    ro('line_count', 'int', t('Payments', 'পেমেন্ট')),
    ro('status', 'select', t('Status', 'অবস্থা'), { options: [POSTED, CANCELLED] }),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    NOTE,
    ro('lines', 'table', t('Payments settled', 'নিষ্পত্তিকৃত পেমেন্ট'), {
      table: { entity: ENTITIES.settlementLine, parentField: 'settlement_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [link, transaction, settlement, settlementLine];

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

export const linkWorkflow: WorkflowDefinitionInput = {
  key: 'pay_link',
  entity: ENTITIES.link,
  stateField: 'status',
  initial: 'active',
  states: [wfState(ACTIVE, { editable: true }), wfState(CANCELLED, { final: true })],
  transitions: [
    {
      key: 'cancel',
      from: ['active'],
      to: 'cancelled',
      label: t('Cancel the link', 'লিংক বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.linkCancel,
    },
  ],
};

export const settlementWorkflow: WorkflowDefinitionInput = {
  key: 'pay_settlement',
  entity: ENTITIES.settlement,
  stateField: 'status',
  initial: 'posted',
  states: [wfState(POSTED), wfState(CANCELLED, { final: true })],
  transitions: [
    {
      key: 'cancel',
      from: ['posted'],
      to: 'cancelled',
      label: t('Cancel the settlement', 'নিষ্পত্তি বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.settlementCancel,
    },
  ],
};

export const workflows = [linkWorkflow, settlementWorkflow];

// ------------------------------------------------------------------ forms and views

const section = (
  key: string,
  items: (string | { component: string; colSpan: 1 })[],
  columns: 1 | 2 = 2,
) => ({ key, columns, items: items.map((i) => (typeof i === 'string' ? { field: i } : i)) });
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
  form('pay_link.default', ENTITIES.link, t('Payment link', 'পেমেন্ট লিংক'), [
    section('main', [
      'doc_no',
      'unit_code',
      'party_id',
      'booking_id',
      'amount_kind',
      'amount',
      'status',
      'expires_at',
    ]),
    section('sent', ['sent_to', 'sent_at', 'paid_amount', 'paid_at', 'cancel_reason']),
    section('note', ['note'], 1),
  ]),
  form('pay_transaction.default', ENTITIES.transaction, t('Online payment', 'অনলাইন পেমেন্ট'), [
    section('check', [{ component: 'pay.TransactionCheck', colSpan: 1 }], 1),
    section('main', [
      'tran_id',
      'status',
      'error',
      'amount',
      'mode',
      'link_id',
      'booking_id',
      'party_id',
    ]),
    section('gateway', [
      'collection_no',
      'bank_tran_id',
      'card_type',
      'store_amount',
      'risk_title',
      'validated_at',
      'ipn_count',
    ]),
    section('settled', ['settlement_id', 'fee']),
  ]),
  form('pay_settlement.default', ENTITIES.settlement, t('Gateway settlement', 'গেটওয়ে নিষ্পত্তি'), [
    section('main', [
      'doc_no',
      'settlement_date',
      'bank_account_id',
      'reference',
      'file_name',
      'status',
    ]),
    section('totals', ['gross', 'fee', 'net', 'line_count', 'cancel_reason']),
    section('lines', ['lines'], 1),
    section('note', ['note'], 1),
  ]),
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'pay_link.list',
    entity: ENTITIES.link,
    label: t('Payment links', 'পেমেন্ট লিংক'),
    type: 'table',
    columns: [
      { field: 'created_at' },
      { field: 'doc_no', width: 140 },
      { field: 'unit_code' },
      { field: 'party_id' },
      { field: 'amount_kind' },
      { field: 'amount' },
      { field: 'expires_at' },
      { field: 'status' },
      { field: 'paid_at' },
      { field: 'paid_amount' },
    ],
    quickFilters: ['status'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pay_transaction.list',
    entity: ENTITIES.transaction,
    label: t('Online payments', 'অনলাইন পেমেন্ট'),
    type: 'table',
    columns: [
      { field: 'created_at' },
      { field: 'tran_id', width: 200 },
      { field: 'party_id' },
      { field: 'amount' },
      { field: 'status' },
      { field: 'collection_no' },
      { field: 'card_type' },
      { field: 'settlement_id' },
    ],
    quickFilters: ['status', 'mode'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pay_settlement.list',
    entity: ENTITIES.settlement,
    label: t('Gateway settlements', 'গেটওয়ে নিষ্পত্তি'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'settlement_date' },
      { field: 'bank_account_id' },
      { field: 'gross' },
      { field: 'fee' },
      { field: 'net' },
      { field: 'line_count' },
      { field: 'status' },
    ],
    quickFilters: ['status'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
