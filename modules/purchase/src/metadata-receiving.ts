// Receiving and billing metadata (08-MODULES/purchase-inventory.md "Purchase", P6-04): goods
// receipts (GRN) against approved purchase orders and supplier bills matched to the order and
// its receipts, with their workflows, settings, forms and lists. The coded cards
// `pur.OrderReceiving` (order) and `pur.BillMatch` (bill) carry the progress, the match and the
// journal a bill posts. Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import {
  CANCELLED,
  doc,
  DRAFT,
  f,
  form,
  GIVEN_ON_SAVE,
  lookup,
  pct,
  PENDING,
  qty,
  rate,
  ro,
  section,
  state,
  supplierLookup,
  t,
} from './metadata.js';
import { DOC_TYPES, ENTITIES } from './purchase-service.js';
import { RECEIVING_SETTINGS } from './receipt-service.js';

const POSTED = state('posted', 'Posted', 'পোস্ট করা', 'success');

const approvedOrder = {
  lookup: {
    entity: ENTITIES.order,
    filter: { field: 'status', op: 'eq' as const, value: 'approved' },
  },
};

const fromOrder = t('Taken from the purchase order.', 'ক্রয়াদেশ থেকে নেওয়া।');

// ------------------------------------------------------------------ goods receipts

export const receiptLine = {
  key: 'purchase.grn_line',
  module: 'purchase',
  table: 'pur_grn_lines',
  label: t('Goods receipt line', 'পণ্য গ্রহণের লাইন'),
  labelPlural: t('Goods receipt lines', 'পণ্য গ্রহণের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'pur.grn',
  fields: [
    f('grn_id', 'lookup', t('Goods receipt', 'পণ্য গ্রহণ'), lookup(ENTITIES.receipt)),
    ro('order_line_id', 'lookup', t('Order line', 'ক্রয়াদেশের লাইন'), {
      ...lookup('purchase.order_line'),
    }),
    ro('item_id', 'lookup', t('Item', 'পণ্য'), lookup('inventory.item')),
    ro('uom_id', 'lookup', t('Unit', 'একক'), lookup('inventory.uom')),
    qty('received_qty', t('Received', 'গৃহীত'), { required: true, validation: { min: 0.0001 } }),
    qty('accepted_qty', t('Accepted', 'গ্রহণযোগ্য'), {
      required: true,
      validation: { min: 0 },
      help: t('Goes into stock. The rest is rejected.', 'মজুদে যায়। বাকিটা বাতিল।'),
    }),
    qty('rejected_qty', t('Rejected', 'বাতিল'), { readOnly: true }),
    f('rejection_reason', 'text', t('Why rejected', 'বাতিলের কারণ'), {
      validation: { maxLength: 300 },
    }),
    qty('base_qty', t('Accepted (base unit)', 'গ্রহণযোগ্য (মূল একক)'), { readOnly: true }),
    rate('unit_cost', t('Unit cost', 'একক মূল্য'), { readOnly: true }),
    ro('value', 'money', t('Value', 'মূল্য')),
    qty('billed_qty', t('Billed (base unit)', 'বিল হয়েছে (মূল একক)'), { readOnly: true }),
    ro('billed_value', 'money', t('Billed value', 'বিলকৃত মূল্য')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const receipt = {
  key: ENTITIES.receipt,
  module: 'purchase',
  table: 'pur_grns',
  label: t('Goods receipt', 'পণ্য গ্রহণ'),
  labelPlural: t('Goods receipts', 'পণ্য গ্রহণ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'challan_no', 'vehicle_no'],
  permissionsKey: 'pur.grn',
  numberSeries: DOC_TYPES.receipt,
  auditLevel: 'changes',
  hooks: [ENTITIES.receipt],
  workflow: 'pur_grn',
  children: [{ key: 'lines', entity: 'purchase.grn_line', parentField: 'grn_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('grn_date', 'date', t('Received on', 'গ্রহণের তারিখ'), { required: true }),
    f('order_id', 'lookup', t('Purchase order', 'ক্রয়াদেশ'), {
      required: true,
      ...approvedOrder,
    }),
    ro('supplier_id', 'lookup', t('Supplier', 'সরবরাহকারী'), {
      ...supplierLookup,
      help: fromOrder,
    }),
    ro('warehouse_id', 'lookup', t('Received at', 'গ্রহণের স্থান'), {
      ...lookup('inventory.warehouse'),
      help: fromOrder,
    }),
    f('challan_no', 'text', t('Delivery challan no.', 'চালান নম্বর'), {
      validation: { maxLength: 80 },
    }),
    f('challan_date', 'date', t('Challan date', 'চালানের তারিখ')),
    f('vehicle_no', 'text', t('Vehicle no.', 'গাড়ির নম্বর'), { validation: { maxLength: 40 } }),
    f('note', 'text', t('Quality / note', 'মান / নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, POSTED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('total_value', 'money', t('Value', 'মূল্য')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Items received', 'গৃহীত পণ্য'), {
      table: { entity: 'purchase.grn_line', parentField: 'grn_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ supplier bills

const MATCH = [
  state('matched', 'Matched', 'মিলেছে', 'success'),
  state('within_tolerance', 'Within tolerance', 'সহনসীমার মধ্যে', 'info'),
  state('mismatch', 'Price above the order', 'অর্ডারের চেয়ে বেশি দর', 'danger'),
];

export const billLine = {
  key: 'purchase.bill_line',
  module: 'purchase',
  table: 'pur_bill_lines',
  label: t('Supplier bill line', 'সরবরাহকারীর বিলের লাইন'),
  labelPlural: t('Supplier bill lines', 'সরবরাহকারীর বিলের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'pur.bill',
  fields: [
    f('bill_id', 'lookup', t('Supplier bill', 'সরবরাহকারীর বিল'), lookup(ENTITIES.bill)),
    ro('order_line_id', 'lookup', t('Order line', 'ক্রয়াদেশের লাইন'), {
      ...lookup('purchase.order_line'),
    }),
    ro('grn_line_id', 'lookup', t('Receipt line', 'গ্রহণের লাইন'), lookup('purchase.grn_line')),
    ro('item_id', 'lookup', t('Item', 'পণ্য'), lookup('inventory.item')),
    ro('uom_id', 'lookup', t('Unit', 'একক'), lookup('inventory.uom')),
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    rate('rate', t('Rate (before VAT)', 'দর (ভ্যাট ছাড়া)'), {
      required: true,
      help: t('Net of any discount, as invoiced.', 'ছাড় বাদে, চালান অনুযায়ী।'),
    }),
    rate('po_rate', t('Order rate', 'অর্ডারের দর'), { readOnly: true }),
    pct('vat_pct', t('VAT %', 'ভ্যাট %')),
    pct('vds_pct', t('VDS %', 'ভিডিএস %')),
    pct('tds_pct', t('TDS %', 'টিডিএস %')),
    ro('taxable', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat', 'money', t('VAT', 'ভ্যাট')),
    ro('vds', 'money', t('VDS', 'ভিডিএস')),
    ro('tds', 'money', t('TDS', 'টিডিএস')),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    ro('variance_pct', 'percent', t('Price difference %', 'দরের পার্থক্য %'), { precision: 2 }),
    ro('match_status', 'select', t('Match', 'মিল'), { options: MATCH }),
    qty('base_qty', t('In base unit', 'মূল এককে'), { readOnly: true }),
    ro('cleared_value', 'money', t('Receipt value cleared', 'গ্রহণ-মূল্য সমন্বিত')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const bill = {
  key: ENTITIES.bill,
  module: 'purchase',
  table: 'pur_bills',
  label: t('Supplier bill', 'সরবরাহকারীর বিল'),
  labelPlural: t('Supplier bills', 'সরবরাহকারীর বিল'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'supplier_invoice_no', 'note'],
  permissionsKey: 'pur.bill',
  numberSeries: DOC_TYPES.bill,
  auditLevel: 'changes',
  hooks: [ENTITIES.bill],
  workflow: 'pur_bill',
  children: [{ key: 'lines', entity: 'purchase.bill_line', parentField: 'bill_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('bill_date', 'date', t('Bill date (posting)', 'বিলের তারিখ (পোস্টিং)'), { required: true }),
    f('order_id', 'lookup', t('Purchase order', 'ক্রয়াদেশ'), {
      required: true,
      ...lookup(ENTITIES.order),
    }),
    ro('supplier_id', 'lookup', t('Supplier', 'সরবরাহকারী'), {
      ...supplierLookup,
      help: fromOrder,
    }),
    f('supplier_invoice_no', 'text', t('Supplier’s invoice no.', 'সরবরাহকারীর চালান নম্বর'), {
      required: true,
      validation: { maxLength: 80 },
    }),
    f('supplier_invoice_date', 'date', t('Invoice date', 'চালানের তারিখ')),
    f('due_date', 'date', t('Due date', 'পরিশোধের শেষ তারিখ')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, POSTED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('mismatch_count', 'int', t('Lines priced above the order', 'অর্ডারের চেয়ে বেশি দরের লাইন')),
    ro('taxable_total', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat_total', 'money', t('VAT', 'ভ্যাট')),
    ro('total', 'money', t('Invoice total', 'চালানের মোট')),
    ro('vds_total', 'money', t('VDS withheld', 'কর্তিত ভিডিএস')),
    ro('tds_total', 'money', t('TDS withheld', 'কর্তিত টিডিএস')),
    ro('payable', 'money', t('Payable to supplier', 'সরবরাহকারীর প্রাপ্য')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Lines billed', 'বিলকৃত লাইন'), {
      table: { entity: 'purchase.bill_line', parentField: 'bill_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const receivingEntities = [receipt, receiptLine, bill, billLine];

// ------------------------------------------------------------------ workflows

const wfState = (
  s: ReturnType<typeof state>,
  extra: { editable?: boolean; final?: boolean } = {},
) => ({ key: s.value, label: s.label, color: s.color, editable: false, ...extra });

export const receiptWorkflow: WorkflowDefinitionInput = {
  key: 'pur_grn',
  entity: ENTITIES.receipt,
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
      label: t('Post to stock', 'মজুদে পোস্ট করুন'),
      condition: { '>': [{ var: 'line_count' }, 0] },
      serviceHook: WORKFLOW_HOOKS.receiptPost,
    },
    {
      key: 'cancel',
      from: ['draft', 'posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.receiptCancel,
    },
  ],
};

export const billWorkflow: WorkflowDefinitionInput = {
  key: 'pur_bill',
  entity: ENTITIES.bill,
  stateField: 'status',
  initial: 'draft',
  states: [
    wfState(DRAFT, { editable: true }),
    wfState(PENDING),
    wfState(POSTED),
    wfState(CANCELLED, { final: true }),
  ],
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'posted',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition: { '>': [{ var: 'line_count' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.billPost,
      approval: {
        steps: [
          {
            name: t('Bill approval', 'বিল অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.bill.approve' }],
            rule: 'any',
            slaHours: 48,
          },
          {
            name: t('Price difference approval', 'দরের পার্থক্য অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.bill.approve_variance' }],
            rule: 'any',
            condition: { '>': [{ var: 'mismatch_count' }, 0] },
            slaHours: 48,
          },
        ],
      },
    },
    {
      key: 'cancel',
      from: ['draft', 'posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.billCancel,
    },
  ],
};

export const receivingWorkflows = [receiptWorkflow, billWorkflow];

// ------------------------------------------------------------------ settings

const pctSetting = (
  key: string,
  label: { en: string; bn: string },
  help: { en: string; bn: string },
): SettingDefinition => ({
  key,
  type: 'decimal',
  label,
  help,
  default: '0',
  min: 0,
  max: 100,
  vendorLocked: false,
  group: 'purchase',
});

export const receivingSettings: SettingDefinition[] = [
  {
    key: RECEIVING_SETTINGS.siteToWip,
    type: 'boolean',
    label: t(
      'Goods received at project sites go straight into the work',
      'প্রকল্প সাইটে গৃহীত পণ্য সরাসরি কাজে যায়',
    ),
    help: t(
      'On: stock items received at a site are charged to the project’s work in progress, not kept in stock. Off: they are kept in the site’s stock and issued to the work.',
      'চালু: সাইটে গৃহীত মজুদ পণ্য প্রকল্পের চলমান কাজে খরচ হয়, মজুদে থাকে না। বন্ধ: সাইটের মজুদে থাকে ও কাজে ইস্যু হয়।',
    ),
    default: false,
    vendorLocked: false,
    group: 'purchase',
  },
  pctSetting(
    RECEIVING_SETTINGS.receiptTolerance,
    t('Accept deliveries over the order by up to (%)', 'অর্ডারের চেয়ে বেশি সরবরাহ গ্রহণ (% পর্যন্ত)'),
    t('0 = never receive more than was ordered.', '০ = অর্ডারের চেয়ে বেশি কখনো নয়।'),
  ),
  pctSetting(
    RECEIVING_SETTINGS.priceTolerance,
    t('Bill price above the order allowed by up to (%)', 'অর্ডারের চেয়ে বেশি বিলের দর (% পর্যন্ত)'),
    t(
      'Beyond it the bill also needs an approver with pur.bill.approve_variance.',
      'এর বেশি হলে pur.bill.approve_variance-ধারী অনুমোদনও লাগবে।',
    ),
  ),
  pctSetting(
    RECEIVING_SETTINGS.vdsGoods,
    t('VDS on goods (% of value)', 'পণ্যে ভিডিএস (মূল্যের %)'),
    t(
      'Suggested on new bill lines; never above the VAT.',
      'নতুন বিল লাইনে প্রস্তাবিত; ভ্যাটের বেশি নয়।',
    ),
  ),
  pctSetting(
    RECEIVING_SETTINGS.vdsServices,
    t('VDS on services (% of value)', 'সেবায় ভিডিএস (মূল্যের %)'),
    t(
      'Suggested on new bill lines; never above the VAT.',
      'নতুন বিল লাইনে প্রস্তাবিত; ভ্যাটের বেশি নয়।',
    ),
  ),
  pctSetting(
    RECEIVING_SETTINGS.tdsGoods,
    t('TDS on goods (% of value)', 'পণ্যে টিডিএস (মূল্যের %)'),
    t('Suggested on new bill lines.', 'নতুন বিল লাইনে প্রস্তাবিত।'),
  ),
  pctSetting(
    RECEIVING_SETTINGS.tdsServices,
    t('TDS on services (% of value)', 'সেবায় টিডিএস (মূল্যের %)'),
    t('Suggested on new bill lines.', 'নতুন বিল লাইনে প্রস্তাবিত।'),
  ),
];

// ------------------------------------------------------------------ forms and views

export const receivingForms: FormDefinitionInput[] = [
  form('pur_grn.default', ENTITIES.receipt, t('Goods receipt', 'পণ্য গ্রহণ'), [
    {
      key: 'main',
      label: t('Goods receipt', 'পণ্য গ্রহণ'),
      sections: [
        section('main', [
          'doc_no',
          'grn_date',
          'order_id',
          'supplier_id',
          'warehouse_id',
          'status',
          'challan_no',
          'challan_date',
          'vehicle_no',
          'note',
        ]),
        section('lines', ['lines'], 1),
        section('totals', ['total_value', 'line_count', 'posted_on', 'cancel_reason']),
      ],
    },
  ]),
  form('pur_bill.default', ENTITIES.bill, t('Supplier bill', 'সরবরাহকারীর বিল'), [
    {
      key: 'main',
      label: t('Supplier bill', 'সরবরাহকারীর বিল'),
      sections: [
        section('main', [
          'doc_no',
          'bill_date',
          'order_id',
          'supplier_id',
          'supplier_invoice_no',
          'supplier_invoice_date',
          'due_date',
          'status',
        ]),
        section('lines', ['lines'], 1),
        section('totals', [
          'taxable_total',
          'vat_total',
          'total',
          'vds_total',
          'tds_total',
          'payable',
        ]),
        section('note', ['note', 'mismatch_count', 'posted_on', 'cancel_reason']),
      ],
    },
    {
      key: 'match',
      label: t('Match and posting', 'মিলানো ও পোস্টিং'),
      sections: [section('match', [{ component: 'pur.BillMatch', colSpan: 1 }], 1)],
    },
  ]),
];

export const receivingViews: ViewDefinitionInput[] = [
  {
    key: 'pur_grn.list',
    entity: ENTITIES.receipt,
    label: t('Goods receipts', 'পণ্য গ্রহণ'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'grn_date' },
      { field: 'order_id' },
      { field: 'supplier_id' },
      { field: 'warehouse_id' },
      { field: 'challan_no' },
      { field: 'total_value' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'supplier_id', 'warehouse_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_bill.list',
    entity: ENTITIES.bill,
    label: t('Supplier bills', 'সরবরাহকারীর বিল'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'bill_date' },
      { field: 'supplier_id' },
      { field: 'supplier_invoice_no' },
      { field: 'order_id' },
      { field: 'total' },
      { field: 'payable' },
      { field: 'mismatch_count' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'supplier_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
