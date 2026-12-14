// Sales metadata (08-MODULES/sales-general.md, P7-06): price lists, quotations (feature
// `sales.quotations`), invoices, credit notes and customer receipts with their workflows,
// settings, forms and lists. The coded cards `sal.InvoiceSettlement` (invoice),
// `sal.ReceiptAllocation` (receipt) and `sal.CreditAllocation` (credit note) carry what the
// generic form can't: what settles an invoice, allocating after posting and the journals. Studio
// may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { CUSTOMER_TYPES, DOC_TYPES, ENTITIES, SALES_SETTINGS } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';

export const t = (en: string, bn: string) => ({ en, bn });
type Text = { en: string; bn: string };
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
export const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Text,
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
export const ro = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Text,
  extra: Extra = {},
) => f(key, type, label, { readOnly: true, ...extra });
const lookup = (entity: string) => ({ lookup: { entity } });
const qty = (key: string, label: Text, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, ...extra });
const rate = (key: string, label: Text, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, validation: { min: 0 }, ...extra });
const pct = (key: string, label: Text, extra: Extra = {}) =>
  f(key, 'percent', label, { precision: 2, validation: { min: 0, max: 100 }, ...extra });

export const state = (
  key: string,
  en: string,
  bn: string,
  color: 'neutral' | 'info' | 'warning' | 'success' | 'danger',
) => ({ value: key, label: t(en, bn), color });
const DRAFT = state('draft', 'Draft', 'খসড়া', 'neutral');
const PENDING = state('pending_approval', 'Waiting for approval', 'অনুমোদনের অপেক্ষায়', 'warning');
const POSTED = state('posted', 'Posted', 'পোস্ট করা', 'success');
const CANCELLED = state('cancelled', 'Cancelled', 'বাতিল', 'danger');
const SENT = state('sent', 'Sent', 'পাঠানো', 'info');
const ACCEPTED = state('accepted', 'Accepted', 'গৃহীত', 'success');
const REJECTED = state('rejected', 'Rejected', 'প্রত্যাখ্যাত', 'danger');
const INVOICED = state('invoiced', 'Invoiced', 'চালান করা', 'neutral');
const PAYMENT = [
  state('unpaid', 'Unpaid', 'অপরিশোধিত', 'warning'),
  state('partial', 'Partly paid', 'আংশিক পরিশোধিত', 'info'),
  state('paid', 'Paid', 'পরিশোধিত', 'success'),
];

const doc = () =>
  ro('doc_no', 'text', t('Number', 'নম্বর'), {
    help: t('Given when saved.', 'সংরক্ষণের সময় দেওয়া হয়।'),
  });
const customerLookup = {
  lookup: {
    entity: 'core_admin.party',
    filter: { field: 'party_type', op: 'in' as const, value: [...CUSTOMER_TYPES] },
  },
};
const itemLookup = {
  lookup: {
    entity: 'inventory.item',
    filter: { field: 'active', op: 'eq' as const, value: true },
  },
};
const unitField = f('uom_id', 'lookup', t('Unit', 'একক'), {
  ...lookup('inventory.uom'),
  help: t('Empty = the item’s base unit.', 'খালি = পণ্যের মূল একক।'),
});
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
const postedInvoice = {
  lookup: {
    entity: ENTITIES.invoice,
    filter: { field: 'status', op: 'eq' as const, value: 'posted' },
  },
};
const NOTE = f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } });
const RATE_HELP = t(
  'Before VAT. Empty = the price list’s price.',
  'ভ্যাট ছাড়া। খালি = মূল্য তালিকার দাম।',
);
const VAT_HELP = t(
  'Empty = the price list’s VAT, else the default VAT setting.',
  'খালি = মূল্য তালিকার ভ্যাট, না থাকলে ডিফল্ট ভ্যাট সেটিং।',
);

// ------------------------------------------------------------------ price lists

const priceListItem = {
  key: ENTITIES.priceListItem,
  module: 'sales',
  table: 'sal_price_list_items',
  label: t('Price', 'দাম'),
  labelPlural: t('Prices', 'দাম'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'sal.price_list',
  fields: [
    f('price_list_id', 'lookup', t('Price list', 'মূল্য তালিকা'), lookup(ENTITIES.priceList)),
    f('item_id', 'lookup', t('Item or service', 'পণ্য বা সেবা'), { required: true, ...itemLookup }),
    unitField,
    rate('rate', t('Price (before VAT)', 'দাম (ভ্যাট ছাড়া)'), { required: true }),
    pct('vat_pct', t('VAT %', 'ভ্যাট %'), {
      help: t('Empty = the default VAT setting.', 'খালি = ডিফল্ট ভ্যাট সেটিং।'),
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 200 } }),
  ],
} satisfies EntityDefinitionInput;

const priceList = {
  key: ENTITIES.priceList,
  module: 'sales',
  table: 'sal_price_lists',
  label: t('Price list', 'মূল্য তালিকা'),
  labelPlural: t('Price lists', 'মূল্য তালিকা'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name'],
  permissionsKey: 'sal.price_list',
  auditLevel: 'changes',
  hooks: [ENTITIES.priceList],
  children: [{ key: 'items', entity: ENTITIES.priceListItem, parentField: 'price_list_id' }],
  fields: [
    f('code', 'text', t('Code', 'কোড'), { required: true, validation: { maxLength: 30 } }),
    f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 120 } }),
    f('party_id', 'lookup', t('For customer', 'যে গ্রাহকের জন্য'), {
      ...customerLookup,
      help: t(
        'Empty = for every customer (make it the default).',
        'খালি = সব গ্রাহকের জন্য (ডিফল্ট করুন)।',
      ),
    }),
    f('is_default', 'boolean', t('Default list', 'ডিফল্ট তালিকা'), {
      default: false,
      help: t('Used for customers without their own list.', 'নিজস্ব তালিকা নেই এমন গ্রাহকদের জন্য।'),
    }),
    f('valid_from', 'date', t('Valid from', 'কার্যকর শুরু')),
    f('valid_to', 'date', t('Valid to', 'কার্যকর শেষ')),
    f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true }),
    ro('item_count', 'int', t('Items', 'পণ্য')),
    NOTE,
    f('items', 'table', t('Prices', 'দাম'), {
      table: { entity: ENTITIES.priceListItem, parentField: 'price_list_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ document lines

const saleLineFields = (parentKey: string, parentEntity: string, parentLabel: Text) => [
  f(parentKey, 'lookup', parentLabel, lookup(parentEntity)),
  f('item_id', 'lookup', t('Item or service', 'পণ্য বা সেবা'), {
    ...itemLookup,
    help: t('Or describe the charge.', 'অথবা চার্জের বিবরণ দিন।'),
  }),
  f('description', 'text', t('Description', 'বিবরণ'), { validation: { maxLength: 300 } }),
  unitField,
  qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
  rate('rate', t('Rate', 'দর'), { help: RATE_HELP }),
  pct('discount_pct', t('Discount %', 'ছাড় %'), { default: '0' }),
  pct('vat_pct', t('VAT %', 'ভ্যাট %'), { help: VAT_HELP }),
  ro('discount', 'money', t('Discount', 'ছাড়')),
  ro('taxable', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
  ro('vat', 'money', t('VAT', 'ভ্যাট')),
  ro('amount', 'money', t('Amount', 'মূল্য')),
  qty('base_qty', t('In base unit', 'মূল এককে'), { readOnly: true }),
];

// ------------------------------------------------------------------ quotations

const quotationLine = {
  key: ENTITIES.quotationLine,
  module: 'sales',
  table: 'sal_quotation_lines',
  label: t('Quotation line', 'কোটেশনের লাইন'),
  labelPlural: t('Quotation lines', 'কোটেশনের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'description',
  permissionsKey: 'sal.quotation',
  fields: [
    ...saleLineFields('quotation_id', ENTITIES.quotation, t('Quotation', 'কোটেশন')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

const quotation = {
  key: ENTITIES.quotation,
  module: 'sales',
  table: 'sal_quotations',
  label: t('Sales quotation', 'বিক্রয় কোটেশন'),
  labelPlural: t('Sales quotations', 'বিক্রয় কোটেশন'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reference'],
  permissionsKey: 'sal.quotation',
  numberSeries: DOC_TYPES.quotation,
  auditLevel: 'changes',
  hooks: [ENTITIES.quotation],
  workflow: 'sal_quotation',
  children: [{ key: 'lines', entity: ENTITIES.quotationLine, parentField: 'quotation_id' }],
  fields: [
    doc(),
    f('quotation_date', 'date', t('Date', 'তারিখ'), { required: true }),
    f('valid_until', 'date', t('Valid until', 'মেয়াদ')),
    f('customer_id', 'lookup', t('Customer', 'গ্রাহক'), { required: true, ...customerLookup }),
    f('price_list_id', 'lookup', t('Price list', 'মূল্য তালিকা'), {
      ...lookup(ENTITIES.priceList),
      help: t(
        'Empty = the customer’s list, else the default.',
        'খালি = গ্রাহকের তালিকা, না থাকলে ডিফল্ট।',
      ),
    }),
    f('reference', 'text', t('Customer reference', 'গ্রাহকের রেফারেন্স'), {
      validation: { maxLength: 80 },
    }),
    NOTE,
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, SENT, ACCEPTED, REJECTED, INVOICED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('discount_total', 'money', t('Discount', 'ছাড়')),
    ro('taxable_total', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat_total', 'money', t('VAT', 'ভ্যাট')),
    ro('total', 'money', t('Total', 'মোট')),
    ro('invoice_id', 'lookup', t('Invoice', 'চালান'), lookup(ENTITIES.invoice)),
    f('lines', 'table', t('Items and services', 'পণ্য ও সেবা'), {
      table: { entity: ENTITIES.quotationLine, parentField: 'quotation_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ invoices

const invoiceLine = {
  key: ENTITIES.invoiceLine,
  module: 'sales',
  table: 'sal_invoice_lines',
  label: t('Invoice line', 'চালানের লাইন'),
  labelPlural: t('Invoice lines', 'চালানের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'description',
  permissionsKey: 'sal.invoice',
  fields: [
    ...saleLineFields('invoice_id', ENTITIES.invoice, t('Invoice', 'চালান')),
    f('cost_center_id', 'lookup', t('Cost centre', 'খরচ কেন্দ্র'), {
      ...lookup('core_admin.cost_center'),
      help: t('Empty = the invoice’s.', 'খালি = চালানের।'),
    }),
    rate('unit_cost', t('Unit cost', 'একক ক্রয়মূল্য'), { readOnly: true }),
    ro('cost', 'money', t('Cost of goods', 'পণ্যের ক্রয়মূল্য')),
    qty('credited_qty', t('Credited', 'ক্রেডিট হয়েছে'), { readOnly: true }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

const invoice = {
  key: ENTITIES.invoice,
  module: 'sales',
  table: 'sal_invoices',
  label: t('Sales invoice', 'বিক্রয় চালান'),
  labelPlural: t('Sales invoices', 'বিক্রয় চালান'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reference', 'note'],
  permissionsKey: 'sal.invoice',
  numberSeries: DOC_TYPES.invoice,
  auditLevel: 'changes',
  hooks: [ENTITIES.invoice],
  workflow: 'sal_invoice',
  children: [{ key: 'lines', entity: ENTITIES.invoiceLine, parentField: 'invoice_id' }],
  fields: [
    doc(),
    f('invoice_date', 'date', t('Invoice date (posting)', 'চালানের তারিখ (পোস্টিং)'), {
      required: true,
    }),
    f('due_date', 'date', t('Due date', 'পরিশোধের শেষ তারিখ'), {
      help: t(
        'Empty = the invoice date plus the payment terms setting.',
        'খালি = চালানের তারিখ + পরিশোধের মেয়াদ সেটিং।',
      ),
    }),
    f('customer_id', 'lookup', t('Customer', 'গ্রাহক'), { required: true, ...customerLookup }),
    f('price_list_id', 'lookup', t('Price list', 'মূল্য তালিকা'), {
      ...lookup(ENTITIES.priceList),
      help: t(
        'Empty = the customer’s list, else the default.',
        'খালি = গ্রাহকের তালিকা, না থাকলে ডিফল্ট।',
      ),
    }),
    f('warehouse_id', 'lookup', t('Goods leave from', 'পণ্য যেখান থেকে যাবে'), {
      ...lookup('inventory.warehouse'),
      help: t(
        'Needed when stock items are sold: they leave at the average cost.',
        'মজুদ পণ্য বিক্রি হলে প্রয়োজন: গড় মূল্যে বের হয়।',
      ),
    }),
    f('cost_center_id', 'lookup', t('Cost centre', 'খরচ কেন্দ্র'), lookup('core_admin.cost_center')),
    f('reference', 'text', t('Customer PO / reference', 'গ্রাহকের ক্রয়াদেশ / রেফারেন্স'), {
      validation: { maxLength: 80 },
    }),
    NOTE,
    // Off with the quotations feature (P9-10): its lookup target goes with it.
    ro('quotation_id', 'lookup', t('From quotation', 'কোটেশন থেকে'), {
      ...lookup(ENTITIES.quotation),
      fieldGroup: 'quotations',
    }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, POSTED, CANCELLED],
    }),
    ro('payment_status', 'select', t('Payment', 'পরিশোধ'), { default: 'unpaid', options: PAYMENT }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('discount_total', 'money', t('Discount', 'ছাড়')),
    ro('taxable_total', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat_total', 'money', t('VAT', 'ভ্যাট')),
    ro('total', 'money', t('Invoice total', 'চালানের মোট')),
    ro('received', 'money', t('Received', 'প্রাপ্ত')),
    ro('credited', 'money', t('Credited', 'ক্রেডিট')),
    ro('outstanding', 'money', t('Outstanding', 'বকেয়া')),
    ro('cost_total', 'money', t('Cost of goods', 'পণ্যের ক্রয়মূল্য')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Items and services', 'পণ্য ও সেবা'), {
      table: { entity: ENTITIES.invoiceLine, parentField: 'invoice_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ credit notes

const creditNoteLine = {
  key: ENTITIES.creditNoteLine,
  module: 'sales',
  table: 'sal_credit_note_lines',
  label: t('Credit note line', 'ক্রেডিট নোটের লাইন'),
  labelPlural: t('Credit note lines', 'ক্রেডিট নোটের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'description',
  permissionsKey: 'sal.credit_note',
  fields: [
    f('credit_note_id', 'lookup', t('Credit note', 'ক্রেডিট নোট'), lookup(ENTITIES.creditNote)),
    f('invoice_line_id', 'lookup', t('Invoice line', 'চালানের লাইন'), {
      required: true,
      ...lookup(ENTITIES.invoiceLine),
    }),
    ro('item_id', 'lookup', t('Item or service', 'পণ্য বা সেবা'), lookup('inventory.item')),
    ro('description', 'text', t('Description', 'বিবরণ')),
    ro('uom_id', 'lookup', t('Unit', 'একক'), lookup('inventory.uom')),
    qty('qty', t('Quantity credited', 'ক্রেডিট পরিমাণ'), {
      required: true,
      validation: { min: 0.0001 },
    }),
    rate('rate', t('Rate', 'দর'), {
      help: t('Empty = the invoice’s rate after discount.', 'খালি = ছাড়ের পরে চালানের দর।'),
    }),
    pct('vat_pct', t('VAT %', 'ভ্যাট %'), {
      help: t('Empty = the invoice line’s.', 'খালি = চালানের লাইনের।'),
    }),
    ro('taxable', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat', 'money', t('VAT', 'ভ্যাট')),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    qty('base_qty', t('In base unit', 'মূল এককে'), { readOnly: true }),
    ro('cost', 'money', t('Back to stock at', 'মজুদে ফেরত মূল্য')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

const creditNote = {
  key: ENTITIES.creditNote,
  module: 'sales',
  table: 'sal_credit_notes',
  label: t('Credit note', 'ক্রেডিট নোট'),
  labelPlural: t('Credit notes', 'ক্রেডিট নোট'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reason'],
  permissionsKey: 'sal.credit_note',
  numberSeries: DOC_TYPES.creditNote,
  auditLevel: 'changes',
  hooks: [ENTITIES.creditNote],
  workflow: 'sal_credit_note',
  children: [{ key: 'lines', entity: ENTITIES.creditNoteLine, parentField: 'credit_note_id' }],
  fields: [
    doc(),
    f('credit_date', 'date', t('Date (posting)', 'তারিখ (পোস্টিং)'), { required: true }),
    f('invoice_id', 'lookup', t('Against invoice', 'যে চালানের বিপরীতে'), {
      required: true,
      ...postedInvoice,
    }),
    ro('customer_id', 'lookup', t('Customer', 'গ্রাহক'), {
      ...customerLookup,
      help: t('Taken from the invoice.', 'চালান থেকে নেওয়া।'),
    }),
    f('reason', 'text', t('Reason', 'কারণ'), {
      required: true,
      validation: { maxLength: 300 },
    }),
    f('return_to_stock', 'boolean', t('Goods come back to stock', 'পণ্য মজুদে ফেরত আসে'), {
      default: false,
      help: t(
        'On: stock items credited go back to the invoice’s warehouse at the cost they left at.',
        'চালু: ক্রেডিটকৃত মজুদ পণ্য যে মূল্যে বের হয়েছিল সে মূল্যে চালানের গুদামে ফেরত যায়।',
      ),
    }),
    ro('warehouse_id', 'lookup', t('Back to', 'যেখানে ফেরত'), lookup('inventory.warehouse')),
    NOTE,
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, POSTED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('taxable_total', 'money', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
    ro('vat_total', 'money', t('VAT', 'ভ্যাট')),
    ro('total', 'money', t('Total credited', 'মোট ক্রেডিট')),
    ro('cost_total', 'money', t('Cost back to stock', 'মজুদে ফেরত ক্রয়মূল্য')),
    ro('applied', 'money', t('Applied to invoices', 'চালানে সমন্বিত')),
    ro('unapplied', 'money', t('Left on account', 'হিসাবে অবশিষ্ট')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Lines credited', 'ক্রেডিটকৃত লাইন'), {
      table: { entity: ENTITIES.creditNoteLine, parentField: 'credit_note_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ receipts

const METHODS = [
  state('cash', 'Cash', 'নগদ', 'neutral'),
  state('bank_transfer', 'Bank transfer', 'ব্যাংক ট্রান্সফার', 'neutral'),
  state('cheque', 'Cheque', 'চেক', 'neutral'),
  state('mobile', 'Mobile banking', 'মোবাইল ব্যাংকিং', 'neutral'),
];

const receiptAllocation = {
  key: ENTITIES.receiptAllocation,
  module: 'sales',
  table: 'sal_receipt_allocations',
  label: t('Allocation', 'সমন্বয়'),
  labelPlural: t('Allocations', 'সমন্বয়'),
  scope: 'company',
  kind: 'child',
  titleField: 'invoice_id',
  permissionsKey: 'sal.receipt',
  fields: [
    f('receipt_id', 'lookup', t('Receipt', 'প্রাপ্তি'), lookup(ENTITIES.receipt)),
    f('invoice_id', 'lookup', t('Invoice', 'চালান'), { required: true, ...postedInvoice }),
    f('amount', 'money', t('Amount', 'পরিমাণ'), { required: true, validation: { min: 0.01 } }),
    ro('allocated_on', 'date', t('Allocated on', 'সমন্বয়ের তারিখ')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 200 } }),
  ],
} satisfies EntityDefinitionInput;

const receipt = {
  key: ENTITIES.receipt,
  module: 'sales',
  table: 'sal_receipts',
  label: t('Customer receipt', 'গ্রাহকের প্রাপ্তি'),
  labelPlural: t('Customer receipts', 'গ্রাহকের প্রাপ্তি'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reference_no', 'note'],
  permissionsKey: 'sal.receipt',
  numberSeries: DOC_TYPES.receipt,
  auditLevel: 'changes',
  hooks: [ENTITIES.receipt],
  workflow: 'sal_receipt',
  children: [{ key: 'allocations', entity: ENTITIES.receiptAllocation, parentField: 'receipt_id' }],
  fields: [
    doc(),
    f('receipt_date', 'date', t('Received on (posting)', 'প্রাপ্তির তারিখ (পোস্টিং)'), {
      required: true,
    }),
    f('customer_id', 'lookup', t('Customer', 'গ্রাহক'), { required: true, ...customerLookup }),
    f('method', 'select', t('Method', 'মাধ্যম'), {
      required: true,
      default: 'cash',
      options: METHODS,
    }),
    f('deposit_account_id', 'lookup', t('Received into', 'যে হিসাবে জমা'), {
      required: true,
      ...cashBankLookup,
    }),
    f('reference_no', 'text', t('Cheque / transaction no.', 'চেক / লেনদেন নম্বর'), {
      validation: { maxLength: 80 },
    }),
    f('amount', 'money', t('Amount received', 'প্রাপ্ত অর্থ'), {
      required: true,
      validation: { min: 0.01 },
    }),
    f('vds_amount', 'money', t('VAT deducted by customer (VDS)', 'গ্রাহক কর্তিত ভ্যাট (ভিডিএস)'), {
      default: '0',
      validation: { min: 0 },
    }),
    f('ait_amount', 'money', t('Tax deducted by customer (AIT)', 'গ্রাহক কর্তিত কর (এআইটি)'), {
      default: '0',
      validation: { min: 0 },
    }),
    NOTE,
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, POSTED, CANCELLED],
    }),
    ro('settled', 'money', t('Settles', 'নিষ্পত্তি')),
    ro('allocated', 'money', t('Allocated', 'সমন্বিত')),
    ro('unallocated', 'money', t('Left on account', 'হিসাবে অবশিষ্ট')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('allocations', 'table', t('Invoices settled', 'নিষ্পত্তিকৃত চালান'), {
      table: { entity: ENTITIES.receiptAllocation, parentField: 'receipt_id' },
      help: t(
        'Empty = the oldest invoices first when posted.',
        'খালি = পোস্টের সময় পুরনো চালান আগে।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

export const QUOTATION_ENTITIES = [ENTITIES.quotation, ENTITIES.quotationLine];
export const entities = [
  priceList,
  priceListItem,
  quotation,
  quotationLine,
  invoice,
  invoiceLine,
  creditNote,
  creditNoteLine,
  receipt,
  receiptAllocation,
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

export const quotationWorkflow: WorkflowDefinitionInput = {
  key: 'sal_quotation',
  entity: ENTITIES.quotation,
  stateField: 'status',
  initial: 'draft',
  states: [
    wfState(DRAFT, { editable: true }),
    wfState(SENT),
    wfState(ACCEPTED),
    wfState(REJECTED, { final: true }),
    wfState(INVOICED, { final: true }),
    wfState(CANCELLED, { final: true }),
  ],
  transitions: [
    {
      key: 'send',
      from: ['draft'],
      to: 'sent',
      label: t('Mark as sent', 'পাঠানো হিসেবে চিহ্নিত করুন'),
      condition: hasLines,
    },
    { key: 'accept', from: ['sent'], to: 'accepted', label: t('Accepted', 'গৃহীত') },
    {
      key: 'reject',
      from: ['sent'],
      to: 'rejected',
      label: t('Rejected', 'প্রত্যাখ্যাত'),
      requireComment: true,
    },
    {
      key: 'invoice',
      from: ['accepted'],
      to: 'invoiced',
      label: t('Make the invoice', 'চালান তৈরি করুন'),
      serviceHook: WORKFLOW_HOOKS.quotationInvoice,
    },
    {
      key: 'cancel',
      from: ['draft', 'sent', 'accepted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
    },
  ],
};

export const invoiceWorkflow: WorkflowDefinitionInput = {
  key: 'sal_invoice',
  entity: ENTITIES.invoice,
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
      label: t('Post the invoice', 'চালান পোস্ট করুন'),
      condition: hasLines,
      serviceHook: WORKFLOW_HOOKS.invoicePost,
    },
    {
      key: 'cancel',
      from: ['draft', 'posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.invoiceCancel,
    },
  ],
};

export const creditNoteWorkflow: WorkflowDefinitionInput = {
  key: 'sal_credit_note',
  entity: ENTITIES.creditNote,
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
      condition: hasLines,
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.creditNotePost,
      approval: {
        steps: [
          {
            name: t('Credit note approval', 'ক্রেডিট নোট অনুমোদন'),
            approvers: [{ type: 'permission', value: 'sal.credit_note.approve' }],
            rule: 'any',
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
      serviceHook: WORKFLOW_HOOKS.creditNoteCancel,
    },
  ],
};

export const receiptWorkflow: WorkflowDefinitionInput = {
  key: 'sal_receipt',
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
      label: t('Post the receipt', 'প্রাপ্তি পোস্ট করুন'),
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

export const workflows = [quotationWorkflow, invoiceWorkflow, creditNoteWorkflow, receiptWorkflow];

// ------------------------------------------------------------------ settings

export const settings: SettingDefinition[] = [
  {
    key: SALES_SETTINGS.defaultVat,
    type: 'decimal',
    label: t('Default VAT on sales (%)', 'বিক্রয়ে ডিফল্ট ভ্যাট (%)'),
    help: t(
      'Used on lines with no VAT % of their own or on the price list. 15 = the standard rate.',
      'নিজস্ব বা মূল্য তালিকার ভ্যাট % নেই এমন লাইনে ব্যবহৃত। ১৫ = সাধারণ হার।',
    ),
    default: '15',
    min: 0,
    max: 100,
    vendorLocked: false,
    group: 'sales',
  },
  {
    key: SALES_SETTINGS.paymentTerms,
    type: 'int',
    label: t('Invoices fall due after (days)', 'চালান পরিশোধের মেয়াদ (দিন)'),
    help: t('When an invoice has no due date of its own.', 'চালানে নিজস্ব শেষ তারিখ না থাকলে।'),
    default: 30,
    min: 0,
    max: 365,
    vendorLocked: false,
    group: 'sales',
  },
];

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
  tabs: { key: string; label: Text; sections: ReturnType<typeof section>[] }[],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'],
  layout: { tabs },
});

export const quotationForms = [
  form('sal_quotation.default', ENTITIES.quotation, t('Sales quotation', 'বিক্রয় কোটেশন'), [
    {
      key: 'main',
      label: t('Quotation', 'কোটেশন'),
      sections: [
        section('main', [
          'doc_no',
          'quotation_date',
          'valid_until',
          'customer_id',
          'price_list_id',
          'reference',
          'status',
          'invoice_id',
        ]),
        section('lines', ['lines'], 1),
        section('totals', ['discount_total', 'taxable_total', 'vat_total', 'total']),
        section('note', ['note'], 1),
      ],
    },
  ]),
];

export const forms: FormDefinitionInput[] = [
  form('sal_price_list.default', ENTITIES.priceList, t('Price list', 'মূল্য তালিকা'), [
    {
      key: 'main',
      label: t('Price list', 'মূল্য তালিকা'),
      sections: [
        section('main', [
          'code',
          'name',
          'party_id',
          'is_default',
          'valid_from',
          'valid_to',
          'active',
          'item_count',
        ]),
        section('items', ['items'], 1),
        section('note', ['note'], 1),
      ],
    },
  ]),
  form('sal_invoice.default', ENTITIES.invoice, t('Sales invoice', 'বিক্রয় চালান'), [
    {
      key: 'main',
      label: t('Invoice', 'চালান'),
      sections: [
        section('main', [
          'doc_no',
          'invoice_date',
          'customer_id',
          'due_date',
          'price_list_id',
          'warehouse_id',
          'cost_center_id',
          'reference',
          'status',
          'payment_status',
        ]),
        section('lines', ['lines'], 1),
        section('totals', [
          'discount_total',
          'taxable_total',
          'vat_total',
          'total',
          'received',
          'credited',
          'outstanding',
        ]),
        section('note', ['note', 'quotation_id', 'posted_on', 'cancel_reason']),
      ],
    },
    {
      key: 'settlement',
      label: t('Payments and posting', 'পরিশোধ ও পোস্টিং'),
      sections: [section('settlement', [{ component: 'sal.InvoiceSettlement', colSpan: 1 }], 1)],
    },
  ]),
  form('sal_credit_note.default', ENTITIES.creditNote, t('Credit note', 'ক্রেডিট নোট'), [
    {
      key: 'main',
      label: t('Credit note', 'ক্রেডিট নোট'),
      sections: [
        section('main', [
          'doc_no',
          'credit_date',
          'invoice_id',
          'customer_id',
          'reason',
          'return_to_stock',
          'warehouse_id',
          'status',
        ]),
        section('lines', ['lines'], 1),
        section('totals', ['taxable_total', 'vat_total', 'total', 'applied', 'unapplied']),
        section('note', ['note', 'posted_on', 'cancel_reason']),
      ],
    },
    {
      key: 'allocation',
      label: t('Applied and posting', 'সমন্বয় ও পোস্টিং'),
      sections: [section('allocation', [{ component: 'sal.CreditAllocation', colSpan: 1 }], 1)],
    },
  ]),
  form('sal_receipt.default', ENTITIES.receipt, t('Customer receipt', 'গ্রাহকের প্রাপ্তি'), [
    {
      key: 'main',
      label: t('Receipt', 'প্রাপ্তি'),
      sections: [
        section('main', [
          'doc_no',
          'receipt_date',
          'customer_id',
          'method',
          'deposit_account_id',
          'reference_no',
          'amount',
          'vds_amount',
          'ait_amount',
          'status',
        ]),
        section('allocations', ['allocations'], 1),
        section('totals', ['settled', 'allocated', 'unallocated']),
        section('note', ['note', 'posted_on', 'cancel_reason']),
      ],
    },
    {
      key: 'allocation',
      label: t('Allocation and posting', 'সমন্বয় ও পোস্টিং'),
      sections: [section('allocation', [{ component: 'sal.ReceiptAllocation', colSpan: 1 }], 1)],
    },
  ]),
];

export const quotationViews: ViewDefinitionInput[] = [
  {
    key: 'sal_quotation.list',
    entity: ENTITIES.quotation,
    label: t('Sales quotations', 'বিক্রয় কোটেশন'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'quotation_date' },
      { field: 'customer_id' },
      { field: 'valid_until' },
      { field: 'total' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'customer_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'sal_price_list.list',
    entity: ENTITIES.priceList,
    label: t('Price lists', 'মূল্য তালিকা'),
    type: 'table',
    columns: [
      { field: 'code', width: 110 },
      { field: 'name' },
      { field: 'party_id' },
      { field: 'is_default' },
      { field: 'valid_from' },
      { field: 'valid_to' },
      { field: 'item_count' },
      { field: 'active' },
    ],
    quickFilters: ['active', 'party_id'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'sal_invoice.list',
    entity: ENTITIES.invoice,
    label: t('Sales invoices', 'বিক্রয় চালান'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'invoice_date' },
      { field: 'customer_id' },
      { field: 'due_date' },
      { field: 'total' },
      { field: 'outstanding' },
      { field: 'payment_status' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'payment_status', 'customer_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'sal_credit_note.list',
    entity: ENTITIES.creditNote,
    label: t('Credit notes', 'ক্রেডিট নোট'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'credit_date' },
      { field: 'customer_id' },
      { field: 'invoice_id' },
      { field: 'reason' },
      { field: 'total' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'customer_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'sal_receipt.list',
    entity: ENTITIES.receipt,
    label: t('Customer receipts', 'গ্রাহকের প্রাপ্তি'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'receipt_date' },
      { field: 'customer_id' },
      { field: 'method' },
      { field: 'amount' },
      { field: 'unallocated' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'method', 'customer_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
