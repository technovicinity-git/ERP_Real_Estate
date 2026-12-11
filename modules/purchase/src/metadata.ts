// Purchase metadata (08-MODULES/purchase-inventory.md "Purchase", P6-03): requisitions from a
// warehouse or project site, suppliers' quotations, comparative statements and purchase orders,
// each with its approval workflow; settings for the order approval amounts. The coded cards
// `pur.RequisitionOrdering` (requisition) and `pur.ComparativeStatement` (statement) carry what
// the generic form can't: ordering progress, the offer matrix and making orders. Studio may
// relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  SettingDefinition,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import { DOC_TYPES, ENTITIES, SUPPLIER_TYPES } from './purchase-service.js';

export const t = (en: string, bn: string) => ({ en, bn });
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
export const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
export const ro = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: { en: string; bn: string },
  extra: Extra = {},
) => f(key, type, label, { readOnly: true, ...extra });
export const lookup = (entity: string) => ({ lookup: { entity } });
export const qty = (key: string, label: { en: string; bn: string }, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, ...extra });
export const rate = (key: string, label: { en: string; bn: string }, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, validation: { min: 0 }, ...extra });
export const pct = (key: string, label: { en: string; bn: string }) =>
  f(key, 'percent', label, { precision: 2, default: '0', validation: { min: 0, max: 100 } });

/** Settings keys (order approval amounts). */
export const SETTINGS = {
  orderAutoApprove: 'purchase.order_auto_approve_limit',
  orderHighValue: 'purchase.order_high_value_limit',
} as const;

export const supplierLookup = {
  lookup: {
    entity: 'core_admin.party',
    filter: { field: 'party_type', op: 'in' as const, value: [...SUPPLIER_TYPES] },
  },
};
const approvedRequisition = {
  lookup: {
    entity: ENTITIES.requisition,
    filter: { field: 'status', op: 'eq' as const, value: 'approved' },
  },
};
const warehouseLookup = (label: { en: string; bn: string }, help?: { en: string; bn: string }) =>
  f('warehouse_id', 'lookup', label, {
    required: true,
    ...lookup('inventory.warehouse'),
    ...(help ? { help } : {}),
  });
export const unitField = f('uom_id', 'lookup', t('Unit', 'একক'), {
  ...lookup('inventory.uom'),
  help: t('Empty = the item’s base unit.', 'খালি = পণ্যের মূল একক।'),
});

export const state = (
  key: string,
  en: string,
  bn: string,
  color: 'neutral' | 'info' | 'warning' | 'success' | 'danger',
) => ({ value: key, label: t(en, bn), color });
export const DRAFT = state('draft', 'Draft', 'খসড়া', 'neutral');
export const PENDING = state(
  'pending_approval',
  'Waiting for approval',
  'অনুমোদনের অপেক্ষায়',
  'warning',
);
const APPROVED = state('approved', 'Approved', 'অনুমোদিত', 'info');
const CLOSED = state('closed', 'Closed', 'বন্ধ', 'neutral');
export const CANCELLED = state('cancelled', 'Cancelled', 'বাতিল', 'danger');

export const doc = (help: { en: string; bn: string }) =>
  ro('doc_no', 'text', t('Number', 'নম্বর'), { help });
export const GIVEN_ON_SAVE = t('Given when saved.', 'সংরক্ষণের সময় দেওয়া হয়।');

// ------------------------------------------------------------------ requisitions

export const requisitionLine = {
  key: 'purchase.requisition_line',
  module: 'purchase',
  table: 'pur_requisition_lines',
  label: t('Requisition line', 'চাহিদাপত্রের লাইন'),
  labelPlural: t('Requisition lines', 'চাহিদাপত্রের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'pur.requisition',
  fields: [
    f('requisition_id', 'lookup', t('Requisition', 'চাহিদাপত্র'), lookup(ENTITIES.requisition)),
    f('item_id', 'lookup', t('Item', 'পণ্য'), { required: true, ...lookup('inventory.item') }),
    unitField,
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    rate('est_rate', t('Estimated rate', 'আনুমানিক দর')),
    ro('est_amount', 'money', t('Estimate', 'আনুমানিক মূল্য')),
    qty('base_qty', t('In base unit', 'মূল এককে'), { readOnly: true }),
    qty('ordered_qty', t('Ordered (base unit)', 'অর্ডার হয়েছে (মূল একক)'), { readOnly: true }),
    f('note', 'text', t('Specification / note', 'বিবরণ / নোট'), {
      validation: { maxLength: 500 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const requisition = {
  key: ENTITIES.requisition,
  module: 'purchase',
  table: 'pur_requisitions',
  label: t('Purchase requisition', 'ক্রয় চাহিদাপত্র'),
  labelPlural: t('Purchase requisitions', 'ক্রয় চাহিদাপত্র'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'purpose'],
  permissionsKey: 'pur.requisition',
  numberSeries: DOC_TYPES.requisition,
  auditLevel: 'changes',
  hooks: [ENTITIES.requisition],
  workflow: 'pur_requisition',
  children: [{ key: 'lines', entity: 'purchase.requisition_line', parentField: 'requisition_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('requisition_date', 'date', t('Date', 'তারিখ'), { required: true }),
    warehouseLookup(
      t('For warehouse or site', 'যে গুদাম বা সাইটের জন্য'),
      t('Where the goods are needed.', 'যেখানে মালামাল প্রয়োজন।'),
    ),
    f('required_by', 'date', t('Needed by', 'প্রয়োজনের তারিখ')),
    f('priority', 'select', t('Priority', 'অগ্রাধিকার'), {
      required: true,
      default: 'normal',
      options: [
        state('normal', 'Normal', 'সাধারণ', 'neutral'),
        state('urgent', 'Urgent', 'জরুরি', 'danger'),
      ],
    }),
    f('purpose', 'textarea', t('Purpose', 'উদ্দেশ্য'), {
      required: true,
      validation: { maxLength: 1000 },
    }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, APPROVED, CLOSED, CANCELLED],
    }),
    ro('order_status', 'select', t('Ordered', 'অর্ডার'), {
      default: 'none',
      options: [
        state('none', 'Not ordered', 'অর্ডার হয়নি', 'neutral'),
        state('partial', 'Partly ordered', 'আংশিক অর্ডার', 'warning'),
        state('ordered', 'Fully ordered', 'সম্পূর্ণ অর্ডার', 'success'),
      ],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('estimated_total', 'money', t('Estimated total', 'আনুমানিক মোট')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    f('lines', 'table', t('Items needed', 'প্রয়োজনীয় পণ্য'), {
      table: { entity: 'purchase.requisition_line', parentField: 'requisition_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ quotations

export const quotationLine = {
  key: 'purchase.quotation_line',
  module: 'purchase',
  table: 'pur_quotation_lines',
  label: t('Quotation line', 'দরপত্রের লাইন'),
  labelPlural: t('Quotation lines', 'দরপত্রের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'pur.quotation',
  fields: [
    f('quotation_id', 'lookup', t('Quotation', 'দরপত্র'), lookup(ENTITIES.quotation)),
    f('requisition_line_id', 'lookup', t('Requisition line', 'চাহিদাপত্রের লাইন'), {
      required: true,
      ...lookup('purchase.requisition_line'),
    }),
    ro('item_id', 'lookup', t('Item', 'পণ্য'), lookup('inventory.item')),
    ro('uom_id', 'lookup', t('Unit', 'একক'), lookup('inventory.uom')),
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    rate('rate', t('Rate', 'দর'), {
      help: t('Empty = not quoted.', 'খালি = দর দেয়নি।'),
    }),
    pct('vat_pct', t('VAT %', 'ভ্যাট %')),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    f('brand', 'text', t('Brand / make', 'ব্র্যান্ড'), { validation: { maxLength: 160 } }),
  ],
} satisfies EntityDefinitionInput;

export const quotation = {
  key: ENTITIES.quotation,
  module: 'purchase',
  table: 'pur_quotations',
  label: t('Supplier quotation', 'সরবরাহকারীর দরপত্র'),
  labelPlural: t('Supplier quotations', 'সরবরাহকারীর দরপত্র'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'supplier_ref'],
  permissionsKey: 'pur.quotation',
  numberSeries: DOC_TYPES.quotation,
  auditLevel: 'changes',
  hooks: [ENTITIES.quotation],
  children: [{ key: 'lines', entity: 'purchase.quotation_line', parentField: 'quotation_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('requisition_id', 'lookup', t('Requisition', 'চাহিদাপত্র'), {
      required: true,
      ...approvedRequisition,
      help: t('An approved requisition.', 'অনুমোদিত চাহিদাপত্র।'),
    }),
    f('supplier_id', 'lookup', t('Supplier', 'সরবরাহকারী'), {
      required: true,
      ...supplierLookup,
    }),
    f('quotation_date', 'date', t('Quotation date', 'দরপত্রের তারিখ'), { required: true }),
    f('valid_until', 'date', t('Valid until', 'মেয়াদ')),
    f('supplier_ref', 'text', t('Supplier’s reference', 'সরবরাহকারীর রেফারেন্স'), {
      validation: { maxLength: 80 },
    }),
    f('delivery_days', 'int', t('Delivery in (days)', 'সরবরাহের সময় (দিন)'), {
      validation: { min: 0, max: 365 },
    }),
    f('payment_terms', 'text', t('Payment terms', 'পরিশোধের শর্ত'), {
      validation: { maxLength: 300 },
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('total', 'money', t('Total', 'মোট')),
    f('lines', 'table', t('Rates', 'দর'), {
      table: { entity: 'purchase.quotation_line', parentField: 'quotation_id' },
      help: t(
        'Filled from the requisition when the quotation is saved: enter the rates.',
        'সংরক্ষণের পর চাহিদাপত্র থেকে লাইন আসে: দর লিখুন।',
      ),
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ comparative statements

export const comparison = {
  key: ENTITIES.comparison,
  module: 'purchase',
  table: 'pur_comparisons',
  label: t('Comparative statement', 'তুলনামূলক বিবরণী'),
  labelPlural: t('Comparative statements', 'তুলনামূলক বিবরণী'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'pur.comparison',
  numberSeries: DOC_TYPES.comparison,
  auditLevel: 'changes',
  hooks: [ENTITIES.comparison],
  workflow: 'pur_comparison',
  fields: [
    doc(GIVEN_ON_SAVE),
    f('requisition_id', 'lookup', t('Requisition', 'চাহিদাপত্র'), {
      required: true,
      ...approvedRequisition,
    }),
    f('cs_date', 'date', t('Date', 'তারিখ'), {
      required: true,
      help: t(
        'Quotations whose validity ended before this date can’t be chosen.',
        'এই তারিখের আগে মেয়াদ শেষ হওয়া দরপত্র বাছাই করা যায় না।',
      ),
    }),
    f('note', 'textarea', t('Remarks', 'মন্তব্য'), { validation: { maxLength: 1000 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, APPROVED, CANCELLED],
    }),
    ro('selected_total', 'money', t('Chosen total', 'বাছাইকৃত মোট')),
    ro('line_count', 'int', t('Lines chosen', 'বাছাইকৃত লাইন')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ purchase orders

export const orderLine = {
  key: 'purchase.order_line',
  module: 'purchase',
  table: 'pur_order_lines',
  label: t('Purchase order line', 'ক্রয়াদেশের লাইন'),
  labelPlural: t('Purchase order lines', 'ক্রয়াদেশের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'pur.order',
  fields: [
    f('order_id', 'lookup', t('Purchase order', 'ক্রয়াদেশ'), lookup(ENTITIES.order)),
    f('item_id', 'lookup', t('Item', 'পণ্য'), { required: true, ...lookup('inventory.item') }),
    unitField,
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    rate('rate', t('Rate', 'দর'), { required: true }),
    pct('discount_pct', t('Discount %', 'ছাড় %')),
    pct('vat_pct', t('VAT %', 'ভ্যাট %')),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    f('delivery_date', 'date', t('Deliver by', 'সরবরাহের তারিখ')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
    ro('requisition_line_id', 'lookup', t('Requisition line', 'চাহিদাপত্রের লাইন'), {
      ...lookup('purchase.requisition_line'),
    }),
    qty('base_qty', t('In base unit', 'মূল এককে'), { readOnly: true }),
    qty('received_qty', t('Received (base unit)', 'গৃহীত (মূল একক)'), { readOnly: true }),
    ro('received_value', 'money', t('Received value', 'গৃহীত মূল্য')),
    qty('billed_qty', t('Billed (base unit)', 'বিল হয়েছে (মূল একক)'), { readOnly: true }),
  ],
} satisfies EntityDefinitionInput;

export const order = {
  key: ENTITIES.order,
  module: 'purchase',
  table: 'pur_orders',
  label: t('Purchase order', 'ক্রয়াদেশ'),
  labelPlural: t('Purchase orders', 'ক্রয়াদেশ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'supplier_ref', 'note'],
  permissionsKey: 'pur.order',
  numberSeries: DOC_TYPES.order,
  auditLevel: 'changes',
  hooks: [ENTITIES.order],
  workflow: 'pur_order',
  children: [{ key: 'lines', entity: 'purchase.order_line', parentField: 'order_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('order_date', 'date', t('Order date', 'অর্ডারের তারিখ'), { required: true }),
    f('supplier_id', 'lookup', t('Supplier', 'সরবরাহকারী'), {
      required: true,
      ...supplierLookup,
    }),
    warehouseLookup(t('Deliver to', 'সরবরাহের স্থান')),
    f('expected_date', 'date', t('Expected delivery', 'প্রত্যাশিত সরবরাহ')),
    f('supplier_ref', 'text', t('Supplier’s reference', 'সরবরাহকারীর রেফারেন্স'), {
      validation: { maxLength: 80 },
    }),
    f('payment_terms', 'text', t('Payment terms', 'পরিশোধের শর্ত'), {
      validation: { maxLength: 300 },
    }),
    f('terms', 'textarea', t('Terms and conditions', 'শর্তাবলি'), {
      validation: { maxLength: 4000 },
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('comparison_id', 'lookup', t('Comparative statement', 'তুলনামূলক বিবরণী'), {
      ...lookup(ENTITIES.comparison),
    }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, APPROVED, CLOSED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('subtotal', 'money', t('Subtotal', 'উপমোট')),
    ro('discount_total', 'money', t('Discount', 'ছাড়')),
    ro('vat_total', 'money', t('VAT', 'ভ্যাট')),
    ro('total', 'money', t('Total', 'মোট')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('receipt_status', 'select', t('Receiving', 'গ্রহণ'), {
      default: 'none',
      options: [
        state('none', 'Nothing received', 'কিছু আসেনি', 'neutral'),
        state('partial', 'Partly received', 'আংশিক গৃহীত', 'warning'),
        state('received', 'All received', 'সব গৃহীত', 'success'),
      ],
    }),
    ro('bill_status', 'select', t('Billing', 'বিল'), {
      default: 'none',
      options: [
        state('none', 'Not billed', 'বিল হয়নি', 'neutral'),
        state('partial', 'Partly billed', 'আংশিক বিল', 'warning'),
        state('billed', 'Fully billed', 'সম্পূর্ণ বিল', 'success'),
      ],
    }),
    f('lines', 'table', t('Items', 'পণ্য'), {
      table: { entity: 'purchase.order_line', parentField: 'order_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [
  requisition,
  requisitionLine,
  quotation,
  quotationLine,
  comparison,
  order,
  orderLine,
];

// ------------------------------------------------------------------ workflows

const cancel = (from: string[], hook?: string) => ({
  key: 'cancel',
  from,
  to: 'cancelled',
  label: t('Cancel', 'বাতিল করুন'),
  requireComment: true,
  ...(hook ? { serviceHook: hook } : {}),
});
const states = (keys: string[]) =>
  [DRAFT, PENDING, APPROVED, CLOSED, CANCELLED]
    .filter((s) => keys.includes(s.value))
    .map((s) => ({
      key: s.value,
      label: s.label,
      color: s.color,
      editable: s.value === 'draft',
      ...(s.value === 'closed' || s.value === 'cancelled' ? { final: true } : {}),
    }));

export const requisitionWorkflow: WorkflowDefinitionInput = {
  key: 'pur_requisition',
  entity: ENTITIES.requisition,
  stateField: 'status',
  initial: 'draft',
  states: states(['draft', 'pending_approval', 'approved', 'closed', 'cancelled']),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition: { '>': [{ var: 'line_count' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.requisitionApprove,
      approval: {
        steps: [
          {
            name: t('Requisition approval', 'চাহিদাপত্র অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.requisition.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    {
      key: 'close',
      from: ['approved'],
      to: 'closed',
      label: t('Close (no more orders)', 'বন্ধ করুন (আর অর্ডার নয়)'),
      requireComment: true,
    },
    cancel(['draft', 'approved'], WORKFLOW_HOOKS.requisitionCancel),
  ],
};

export const comparisonWorkflow: WorkflowDefinitionInput = {
  key: 'pur_comparison',
  entity: ENTITIES.comparison,
  stateField: 'status',
  initial: 'draft',
  states: states(['draft', 'pending_approval', 'approved', 'cancelled']),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition: { '>': [{ var: 'line_count' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.comparisonApprove,
      approval: {
        steps: [
          {
            name: t('Comparative statement approval', 'তুলনামূলক বিবরণী অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.comparison.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    cancel(['draft', 'approved'], WORKFLOW_HOOKS.comparisonCancel),
  ],
};

export const orderWorkflow: WorkflowDefinitionInput = {
  key: 'pur_order',
  entity: ENTITIES.order,
  stateField: 'status',
  initial: 'draft',
  states: states(['draft', 'pending_approval', 'approved', 'closed', 'cancelled']),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition: { '>': [{ var: 'total' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.orderApprove,
      approval: {
        steps: [
          {
            name: t('Purchase approval', 'ক্রয় অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.order.approve' }],
            rule: 'any',
            condition: {
              '>': [{ var: 'total' }, { var: `settings.${SETTINGS.orderAutoApprove}` }],
            },
            slaHours: 48,
          },
          {
            name: t('Management approval (high value)', 'ব্যবস্থাপনার অনুমোদন (উচ্চ মূল্য)'),
            approvers: [{ type: 'permission', value: 'pur.order.approve_high' }],
            rule: 'any',
            condition: { '>': [{ var: 'total' }, { var: `settings.${SETTINGS.orderHighValue}` }] },
            slaHours: 72,
          },
        ],
      },
    },
    {
      key: 'close',
      from: ['approved'],
      to: 'closed',
      label: t('Short-close', 'আংশিক বন্ধ করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.orderClose,
    },
    cancel(['draft', 'approved'], WORKFLOW_HOOKS.orderCancel),
  ],
};

export const workflows = [requisitionWorkflow, comparisonWorkflow, orderWorkflow];

// ------------------------------------------------------------------ settings

export const settings: SettingDefinition[] = [
  {
    key: SETTINGS.orderAutoApprove,
    type: 'money',
    label: t(
      'Approve purchase orders up to this amount without asking',
      'এই পরিমাণ পর্যন্ত ক্রয়াদেশ স্বয়ংক্রিয় অনুমোদন',
    ),
    help: t(
      '0 = every order needs an approver with pur.order.approve.',
      '০ = প্রতিটি ক্রয়াদেশে pur.order.approve-ধারী অনুমোদনকারী লাগবে।',
    ),
    default: '0.00',
    vendorLocked: false,
    group: 'purchase',
  },
  {
    key: SETTINGS.orderHighValue,
    type: 'money',
    label: t(
      'Orders above this amount also need management approval',
      'এর বেশি মূল্যের ক্রয়াদেশে ব্যবস্থাপনার অনুমোদনও লাগবে',
    ),
    help: t(
      'An approver with pur.order.approve_high signs after the purchase approval.',
      'ক্রয় অনুমোদনের পর pur.order.approve_high-ধারী অনুমোদন করবেন।',
    ),
    default: '1000000.00',
    vendorLocked: false,
    group: 'purchase',
  },
];

// ------------------------------------------------------------------ forms and views

export const section = (
  key: string,
  items: (string | { component: string; colSpan: 1 })[],
  columns: 1 | 2 = 2,
  label?: { en: string; bn: string },
) => ({
  key,
  columns,
  ...(label ? { label } : {}),
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});
export const form = (
  key: string,
  entity: string,
  label: { en: string; bn: string },
  tabs: {
    key: string;
    label: { en: string; bn: string };
    sections: ReturnType<typeof section>[];
  }[],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'],
  layout: { tabs },
});

export const forms: FormDefinitionInput[] = [
  form(
    'pur_requisition.default',
    ENTITIES.requisition,
    t('Purchase requisition', 'ক্রয় চাহিদাপত্র'),
    [
      {
        key: 'main',
        label: t('Requisition', 'চাহিদাপত্র'),
        sections: [
          section('main', [
            'doc_no',
            'requisition_date',
            'warehouse_id',
            'required_by',
            'priority',
            'status',
          ]),
          section('purpose', ['purpose'], 1),
          section('lines', ['lines'], 1),
          section('totals', ['estimated_total', 'order_status', 'approved_on']),
        ],
      },
      {
        key: 'ordering',
        label: t('Quotations and orders', 'দরপত্র ও অর্ডার'),
        sections: [section('ordering', [{ component: 'pur.RequisitionOrdering', colSpan: 1 }], 1)],
      },
    ],
  ),
  form('pur_quotation.default', ENTITIES.quotation, t('Supplier quotation', 'সরবরাহকারীর দরপত্র'), [
    {
      key: 'main',
      label: t('Quotation', 'দরপত্র'),
      sections: [
        section('main', [
          'doc_no',
          'requisition_id',
          'supplier_id',
          'quotation_date',
          'valid_until',
          'supplier_ref',
          'delivery_days',
          'payment_terms',
        ]),
        section('lines', ['lines'], 1),
        section('totals', ['total', 'note']),
      ],
    },
  ]),
  form(
    'pur_comparison.default',
    ENTITIES.comparison,
    t('Comparative statement', 'তুলনামূলক বিবরণী'),
    [
      {
        key: 'main',
        label: t('Comparative statement', 'তুলনামূলক বিবরণী'),
        sections: [
          section('main', ['doc_no', 'requisition_id', 'cs_date', 'status']),
          section('matrix', [{ component: 'pur.ComparativeStatement', colSpan: 1 }], 1),
          section('summary', ['selected_total', 'line_count', 'approved_on']),
          section('note', ['note'], 1),
        ],
      },
    ],
  ),
  form('pur_order.default', ENTITIES.order, t('Purchase order', 'ক্রয়াদেশ'), [
    {
      key: 'main',
      label: t('Purchase order', 'ক্রয়াদেশ'),
      sections: [
        section('main', [
          'doc_no',
          'order_date',
          'supplier_id',
          'warehouse_id',
          'expected_date',
          'status',
          'supplier_ref',
          'comparison_id',
        ]),
        section('lines', ['lines'], 1),
        section('totals', ['subtotal', 'discount_total', 'vat_total', 'total']),
        section('progress', ['receipt_status', 'bill_status']),
      ],
    },
    {
      key: 'receiving',
      label: t('Receipts and bills', 'গ্রহণ ও বিল'),
      sections: [section('receiving', [{ component: 'pur.OrderReceiving', colSpan: 1 }], 1)],
    },
    {
      key: 'terms',
      label: t('Terms', 'শর্তাবলি'),
      sections: [section('terms', ['payment_terms', 'terms', 'note', 'approved_on'], 1)],
    },
  ]),
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'pur_requisition.list',
    entity: ENTITIES.requisition,
    label: t('Purchase requisitions', 'ক্রয় চাহিদাপত্র'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'requisition_date' },
      { field: 'warehouse_id' },
      { field: 'required_by' },
      { field: 'priority' },
      { field: 'estimated_total' },
      { field: 'status' },
      { field: 'order_status' },
    ],
    quickFilters: ['status', 'order_status', 'warehouse_id', 'priority'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_quotation.list',
    entity: ENTITIES.quotation,
    label: t('Supplier quotations', 'সরবরাহকারীর দরপত্র'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'quotation_date' },
      { field: 'requisition_id' },
      { field: 'supplier_id' },
      { field: 'valid_until' },
      { field: 'total' },
    ],
    quickFilters: ['requisition_id', 'supplier_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_comparison.list',
    entity: ENTITIES.comparison,
    label: t('Comparative statements', 'তুলনামূলক বিবরণী'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'cs_date' },
      { field: 'requisition_id' },
      { field: 'selected_total' },
      { field: 'status' },
    ],
    quickFilters: ['status'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_order.list',
    entity: ENTITIES.order,
    label: t('Purchase orders', 'ক্রয়াদেশ'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'order_date' },
      { field: 'supplier_id' },
      { field: 'warehouse_id' },
      { field: 'expected_date' },
      { field: 'total' },
      { field: 'status' },
      { field: 'receipt_status' },
      { field: 'bill_status' },
    ],
    quickFilters: ['status', 'receipt_status', 'bill_status', 'supplier_id', 'warehouse_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
