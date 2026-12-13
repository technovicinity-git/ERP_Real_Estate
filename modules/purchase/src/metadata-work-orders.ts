// Work order metadata (08-MODULES/purchase-inventory.md "Work orders", P6-06; feature
// `purchase.work_orders`): contractors' work orders with their BOQ, contractor advances and
// running (RA) bills with retention, security money, advance recovery and VDS / TDS; their
// workflows, the overrun setting, forms, lists and the running bill print. The coded cards
// `pur.WorkOrderProgress` (work order) and `pur.RunningBillMeasure` (running bill) carry the
// progress, the measurement and the journal. Studio may relabel and extend all of it.
import type {
  EntityDefinitionInput,
  FormDefinitionInput,
  PrintTemplateInput,
  SettingDefinition,
  Translation,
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
  t,
} from './metadata.js';
import { WORK_DOC_TYPES, WORK_ENTITIES, WORK_SETTINGS } from './work-order-service.js';

const APPROVED = state('approved', 'Approved', 'অনুমোদিত', 'info');
const COMPLETED = state('completed', 'Work completed', 'কাজ সম্পন্ন', 'success');
const CLOSED = state('closed', 'Closed (released)', 'বন্ধ (ছাড় দেওয়া হয়েছে)', 'neutral');
const POSTED = state('posted', 'Posted', 'পোস্ট করা', 'success');

const contractorLookup = {
  lookup: {
    entity: 'core_admin.party',
    filter: { field: 'party_type', op: 'eq' as const, value: 'contractor' },
  },
};
const approvedWorkOrder = {
  lookup: {
    entity: WORK_ENTITIES.workOrder,
    filter: { field: 'status', op: 'eq' as const, value: 'approved' },
  },
};
const fromWorkOrder = t('Taken from the work order.', 'কার্যাদেশ থেকে নেওয়া।');

// ------------------------------------------------------------------ work orders

export const workOrderLine = {
  key: WORK_ENTITIES.workOrderLine,
  module: 'purchase',
  table: 'pur_work_order_lines',
  label: t('BOQ item', 'বিওকিউ আইটেম'),
  labelPlural: t('BOQ items', 'বিওকিউ আইটেম'),
  scope: 'company',
  kind: 'child',
  titleField: 'description',
  permissionsKey: 'pur.work_order',
  fields: [
    f('work_order_id', 'lookup', t('Work order', 'কার্যাদেশ'), lookup(WORK_ENTITIES.workOrder)),
    f('boq_code', 'text', t('BOQ ref.', 'বিওকিউ নং'), { validation: { maxLength: 40 } }),
    f('description', 'text', t('Item of work', 'কাজের বিবরণ'), {
      required: true,
      validation: { maxLength: 300 },
    }),
    f('uom_id', 'lookup', t('Unit', 'একক'), { required: true, ...lookup('inventory.uom') }),
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    rate('rate', t('Rate', 'দর'), { required: true }),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    qty('billed_qty', t('Billed to date', 'এ পর্যন্ত বিলকৃত'), { readOnly: true }),
    ro('billed_value', 'money', t('Billed value', 'বিলকৃত মূল্য')),
    f('note', 'text', t('Specification / note', 'বিবরণ / নোট'), {
      validation: { maxLength: 500 },
    }),
  ],
} satisfies EntityDefinitionInput;

export const workOrder = {
  key: WORK_ENTITIES.workOrder,
  module: 'purchase',
  table: 'pur_work_orders',
  label: t('Work order', 'কার্যাদেশ'),
  labelPlural: t('Work orders', 'কার্যাদেশ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'title'],
  permissionsKey: 'pur.work_order',
  numberSeries: WORK_DOC_TYPES.workOrder,
  auditLevel: 'changes',
  hooks: [WORK_ENTITIES.workOrder],
  workflow: 'pur_work_order',
  children: [{ key: 'lines', entity: WORK_ENTITIES.workOrderLine, parentField: 'work_order_id' }],
  fields: [
    doc(GIVEN_ON_SAVE),
    f('wo_date', 'date', t('Date', 'তারিখ'), { required: true }),
    f('contractor_id', 'lookup', t('Contractor', 'ঠিকাদার'), {
      required: true,
      ...contractorLookup,
    }),
    f('cost_center_id', 'lookup', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'), {
      required: true,
      ...lookup('core_admin.cost_center'),
      help: t(
        'The work is charged to its work in progress.',
        'কাজটি এর চলমান কাজে খরচ হিসেবে লেখা হয়।',
      ),
    }),
    f('title', 'text', t('Work', 'কাজ'), {
      required: true,
      validation: { maxLength: 200 },
      help: t('E.g. RCC work, level 3 to 6.', 'যেমন: আরসিসি কাজ, ৩য় থেকে ৬ষ্ঠ তলা।'),
    }),
    f('scope', 'textarea', t('Scope of work', 'কাজের পরিধি'), {
      validation: { maxLength: 2000 },
    }),
    f('start_date', 'date', t('Start', 'শুরু')),
    f('end_date', 'date', t('Finish by', 'শেষের তারিখ')),
    pct('retention_pct', t('Retention %', 'রিটেনশন %')),
    pct('security_pct', t('Security money %', 'জামানত %')),
    pct('advance_recovery_pct', t('Advance recovery % per bill', 'প্রতি বিলে অগ্রিম সমন্বয় %')),
    f('advance_agreed', 'money', t('Advance agreed', 'চুক্তিকৃত অগ্রিম'), {
      default: '0',
      validation: { min: 0 },
      help: t(
        'Mobilisation advance the contractor may be paid; running bills recover it.',
        'ঠিকাদারকে দেওয়া যাবে এমন অগ্রিম; চলতি বিল থেকে সমন্বয় হয়।',
      ),
    }),
    f('terms', 'textarea', t('Terms and conditions', 'শর্তাবলি'), {
      validation: { maxLength: 4000 },
    }),
    f('note', 'textarea', t('Remarks', 'মন্তব্য'), { validation: { maxLength: 1000 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, APPROVED, COMPLETED, CLOSED, CANCELLED],
    }),
    ro('line_count', 'int', t('BOQ items', 'বিওকিউ আইটেম')),
    ro('total', 'money', t('Contract value', 'চুক্তিমূল্য')),
    ro('billed_total', 'money', t('Billed to date', 'এ পর্যন্ত বিলকৃত')),
    ro('bill_count', 'int', t('Running bills posted', 'পোস্টকৃত চলতি বিল')),
    ro('advance_paid', 'money', t('Advance paid', 'প্রদত্ত অগ্রিম')),
    ro('advance_recovered', 'money', t('Advance recovered', 'সমন্বিত অগ্রিম')),
    ro('retention_held', 'money', t('Retention held', 'রিটেনশন জমা')),
    ro('security_held', 'money', t('Security money held', 'জামানত জমা')),
    ro('approved_on', 'date', t('Approved on', 'অনুমোদনের তারিখ')),
    ro('completed_on', 'date', t('Completed on', 'সম্পন্নের তারিখ')),
    ro('closed_on', 'date', t('Released on', 'ছাড়ের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Bill of quantities (BOQ)', 'পরিমাণের তালিকা (বিওকিউ)'), {
      table: { entity: WORK_ENTITIES.workOrderLine, parentField: 'work_order_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ contractor advances

export const contractorAdvance = {
  key: WORK_ENTITIES.advance,
  module: 'purchase',
  table: 'pur_contractor_advances',
  label: t('Contractor advance', 'ঠিকাদারকে অগ্রিম'),
  labelPlural: t('Contractor advances', 'ঠিকাদারকে অগ্রিম'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'reference_no'],
  permissionsKey: 'pur.contractor_advance',
  numberSeries: WORK_DOC_TYPES.advance,
  auditLevel: 'changes',
  hooks: [WORK_ENTITIES.advance],
  workflow: 'pur_contractor_advance',
  fields: [
    doc(GIVEN_ON_SAVE),
    f('advance_date', 'date', t('Paid on', 'প্রদানের তারিখ'), { required: true }),
    f('work_order_id', 'lookup', t('Work order', 'কার্যাদেশ'), {
      required: true,
      ...approvedWorkOrder,
    }),
    ro('contractor_id', 'lookup', t('Contractor', 'ঠিকাদার'), {
      ...contractorLookup,
      help: fromWorkOrder,
    }),
    ro('cost_center_id', 'lookup', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'), {
      ...lookup('core_admin.cost_center'),
      help: fromWorkOrder,
    }),
    f('amount', 'money', t('Amount', 'পরিমাণ'), { required: true, validation: { min: 0.01 } }),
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
    f('reference_no', 'text', t('Cheque / transaction no.', 'চেক / লেনদেন নম্বর'), {
      validation: { maxLength: 80 },
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, POSTED, CANCELLED],
    }),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ running bills

export const runningBillLine = {
  key: WORK_ENTITIES.runningBillLine,
  module: 'purchase',
  table: 'pur_running_bill_lines',
  label: t('Running bill line', 'চলতি বিলের লাইন'),
  labelPlural: t('Running bill lines', 'চলতি বিলের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'description',
  permissionsKey: 'pur.running_bill',
  fields: [
    f('running_bill_id', 'lookup', t('Running bill', 'চলতি বিল'), {
      ...lookup(WORK_ENTITIES.runningBill),
    }),
    ro('work_order_line_id', 'lookup', t('BOQ item', 'বিওকিউ আইটেম'), {
      ...lookup(WORK_ENTITIES.workOrderLine),
    }),
    ro('description', 'text', t('Item of work', 'কাজের বিবরণ')),
    ro('uom_id', 'lookup', t('Unit', 'একক'), lookup('inventory.uom')),
    qty('boq_qty', t('BOQ quantity', 'বিওকিউ পরিমাণ'), { readOnly: true }),
    rate('rate', t('Rate', 'দর'), { readOnly: true }),
    qty('previous_qty', t('Previous bills', 'আগের বিলে'), { readOnly: true }),
    qty('cumulative_qty', t('Measured to date', 'এ পর্যন্ত পরিমাপ'), {
      required: true,
      validation: { min: 0 },
      help: t(
        'The whole quantity done so far; this bill takes what is more than the previous bills.',
        'এ পর্যন্ত মোট সম্পন্ন পরিমাণ; আগের বিলের চেয়ে যা বেশি তা এই বিলে যায়।',
      ),
    }),
    qty('this_qty', t('This bill', 'এই বিলে'), { readOnly: true }),
    ro('amount', 'money', t('Amount', 'মূল্য')),
    f('note', 'text', t('Measurement note', 'পরিমাপের নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const runningBill = {
  key: WORK_ENTITIES.runningBill,
  module: 'purchase',
  table: 'pur_running_bills',
  label: t('Running bill', 'চলতি বিল'),
  labelPlural: t('Running bills', 'চলতি বিল'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'contractor_ref'],
  permissionsKey: 'pur.running_bill',
  numberSeries: WORK_DOC_TYPES.runningBill,
  auditLevel: 'changes',
  hooks: [WORK_ENTITIES.runningBill],
  workflow: 'pur_running_bill',
  children: [
    { key: 'lines', entity: WORK_ENTITIES.runningBillLine, parentField: 'running_bill_id' },
  ],
  fields: [
    doc(GIVEN_ON_SAVE),
    ro('bill_no', 'int', t('RA bill no.', 'আরএ বিল নং'), {
      help: t('The work order’s bills in order: 1, 2, 3…', 'কার্যাদেশের বিলের ক্রম: ১, ২, ৩…'),
    }),
    f('bill_date', 'date', t('Measured up to', 'যে তারিখ পর্যন্ত পরিমাপ'), { required: true }),
    f('period_from', 'date', t('Work from', 'কাজ শুরুর তারিখ')),
    f('work_order_id', 'lookup', t('Work order', 'কার্যাদেশ'), {
      required: true,
      ...approvedWorkOrder,
    }),
    ro('contractor_id', 'lookup', t('Contractor', 'ঠিকাদার'), {
      ...contractorLookup,
      help: fromWorkOrder,
    }),
    ro('cost_center_id', 'lookup', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'), {
      ...lookup('core_admin.cost_center'),
      help: fromWorkOrder,
    }),
    f('contractor_ref', 'text', t('Contractor’s bill no.', 'ঠিকাদারের বিল নম্বর'), {
      validation: { maxLength: 80 },
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [DRAFT, PENDING, POSTED, CANCELLED],
    }),
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('previous_gross', 'money', t('Billed before', 'আগে বিলকৃত')),
    ro('gross', 'money', t('Work done this bill', 'এই বিলের কাজ')),
    ro('retention_pct', 'percent', t('Retention %', 'রিটেনশন %'), { precision: 2 }),
    ro('retention', 'money', t('Retention', 'রিটেনশন')),
    ro('security_pct', 'percent', t('Security money %', 'জামানত %'), { precision: 2 }),
    ro('security', 'money', t('Security money', 'জামানত')),
    ro('advance_recovery_pct', 'percent', t('Advance recovery %', 'অগ্রিম সমন্বয় %'), {
      precision: 2,
    }),
    ro('advance_recovery', 'money', t('Advance recovered', 'সমন্বিত অগ্রিম')),
    ro('vds_pct', 'percent', t('VDS %', 'ভিডিএস %'), { precision: 2 }),
    ro('vds', 'money', t('VDS', 'ভিডিএস')),
    ro('tds_pct', 'percent', t('TDS %', 'টিডিএস %'), { precision: 2 }),
    ro('tds', 'money', t('TDS', 'টিডিএস')),
    ro('net_payable', 'money', t('Payable to contractor', 'ঠিকাদারের প্রাপ্য')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Measurement', 'পরিমাপ'), {
      table: { entity: WORK_ENTITIES.runningBillLine, parentField: 'running_bill_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const workOrderEntities = [
  workOrder,
  workOrderLine,
  contractorAdvance,
  runningBill,
  runningBillLine,
];

// ------------------------------------------------------------------ workflows

const wfState = (
  s: ReturnType<typeof state>,
  extra: { editable?: boolean; final?: boolean } = {},
) => ({ key: s.value, label: s.label, color: s.color, editable: false, ...extra });
const cancel = (from: string[], hook: string) => ({
  key: 'cancel',
  from,
  to: 'cancelled',
  label: t('Cancel', 'বাতিল করুন'),
  requireComment: true,
  serviceHook: hook,
});

export const workOrderWorkflow: WorkflowDefinitionInput = {
  key: 'pur_work_order',
  entity: WORK_ENTITIES.workOrder,
  stateField: 'status',
  initial: 'draft',
  states: [
    wfState(DRAFT, { editable: true }),
    wfState(PENDING),
    wfState(APPROVED),
    wfState(COMPLETED),
    wfState(CLOSED, { final: true }),
    wfState(CANCELLED, { final: true }),
  ],
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'approved',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition: { '>': [{ var: 'total' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.workOrderApprove,
      approval: {
        steps: [
          {
            name: t('Work order approval', 'কার্যাদেশ অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.work_order.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    {
      key: 'complete',
      from: ['approved'],
      to: 'completed',
      label: t('Work completed', 'কাজ সম্পন্ন'),
      condition: { '>': [{ var: 'bill_count' }, 0] },
      serviceHook: WORKFLOW_HOOKS.workOrderComplete,
    },
    {
      key: 'release',
      from: ['completed'],
      to: 'closed',
      label: t('Release retention and security', 'রিটেনশন ও জামানত ছাড় দিন'),
      serviceHook: WORKFLOW_HOOKS.workOrderRelease,
    },
    cancel(['draft', 'approved'], WORKFLOW_HOOKS.workOrderCancel),
  ],
};

export const advanceWorkflow: WorkflowDefinitionInput = {
  key: 'pur_contractor_advance',
  entity: WORK_ENTITIES.advance,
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
      label: t('Pay and post', 'প্রদান ও পোস্ট করুন'),
      condition: { '>': [{ var: 'amount' }, 0] },
      serviceHook: WORKFLOW_HOOKS.advancePost,
    },
    cancel(['draft', 'posted'], WORKFLOW_HOOKS.advanceCancel),
  ],
};

export const runningBillWorkflow: WorkflowDefinitionInput = {
  key: 'pur_running_bill',
  entity: WORK_ENTITIES.runningBill,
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
      condition: { '>': [{ var: 'gross' }, 0] },
      pendingState: 'pending_approval',
      serviceHook: WORKFLOW_HOOKS.runningBillPost,
      approval: {
        steps: [
          {
            name: t('Running bill approval', 'চলতি বিল অনুমোদন'),
            approvers: [{ type: 'permission', value: 'pur.running_bill.approve' }],
            rule: 'any',
            slaHours: 48,
          },
        ],
      },
    },
    cancel(['draft', 'posted'], WORKFLOW_HOOKS.runningBillCancel),
  ],
};

export const workOrderWorkflows = [workOrderWorkflow, advanceWorkflow, runningBillWorkflow];

// ------------------------------------------------------------------ settings

export const workOrderSettings: SettingDefinition[] = [
  {
    key: WORK_SETTINGS.overrun,
    type: 'decimal',
    label: t(
      'Measure work beyond the BOQ quantity by up to (%)',
      'বিওকিউ পরিমাণের বেশি কাজ পরিমাপ (% পর্যন্ত)',
    ),
    help: t(
      '0 = never bill more than the work order’s quantity of an item.',
      '০ = কোনো আইটেমে কার্যাদেশের পরিমাণের বেশি কখনো বিল নয়।',
    ),
    default: '0',
    min: 0,
    max: 100,
    vendorLocked: false,
    group: 'purchase',
  },
];

// ------------------------------------------------------------------ forms and views

export const workOrderForms: FormDefinitionInput[] = [
  form('pur_work_order.default', WORK_ENTITIES.workOrder, t('Work order', 'কার্যাদেশ'), [
    {
      key: 'main',
      label: t('Work order', 'কার্যাদেশ'),
      sections: [
        section('main', [
          'doc_no',
          'wo_date',
          'contractor_id',
          'cost_center_id',
          'title',
          'status',
          'start_date',
          'end_date',
        ]),
        section('scope', ['scope'], 1),
        section('lines', ['lines'], 1),
        section(
          'deductions',
          ['retention_pct', 'security_pct', 'advance_agreed', 'advance_recovery_pct'],
          2,
          t('Deductions and advance', 'কর্তন ও অগ্রিম'),
        ),
        section('terms', ['terms', 'note'], 1),
        section('totals', ['total', 'line_count', 'approved_on', 'cancel_reason']),
      ],
    },
    {
      key: 'progress',
      label: t('Bills and advances', 'বিল ও অগ্রিম'),
      sections: [section('progress', [{ component: 'pur.WorkOrderProgress', colSpan: 1 }], 1)],
    },
  ]),
  form(
    'pur_contractor_advance.default',
    WORK_ENTITIES.advance,
    t('Contractor advance', 'ঠিকাদারকে অগ্রিম'),
    [
      {
        key: 'main',
        label: t('Contractor advance', 'ঠিকাদারকে অগ্রিম'),
        sections: [
          section('main', [
            'doc_no',
            'advance_date',
            'work_order_id',
            'contractor_id',
            'cost_center_id',
            'status',
            'amount',
            'pay_from_account_id',
            'reference_no',
            'note',
          ]),
          section('posting', ['posted_on', 'cancel_reason']),
        ],
      },
    ],
  ),
  form('pur_running_bill.default', WORK_ENTITIES.runningBill, t('Running bill', 'চলতি বিল'), [
    {
      key: 'main',
      label: t('Running bill', 'চলতি বিল'),
      sections: [
        section('main', [
          'doc_no',
          'bill_no',
          'work_order_id',
          'contractor_id',
          'cost_center_id',
          'status',
          'period_from',
          'bill_date',
          'contractor_ref',
          'note',
        ]),
        section('lines', ['lines'], 1),
        section('totals', [
          'previous_gross',
          'gross',
          'retention',
          'security',
          'advance_recovery',
          'vds',
          'tds',
          'net_payable',
        ]),
        section('posting', ['posted_on', 'cancel_reason']),
      ],
    },
    {
      key: 'measure',
      label: t('Measurement and posting', 'পরিমাপ ও পোস্টিং'),
      sections: [section('measure', [{ component: 'pur.RunningBillMeasure', colSpan: 1 }], 1)],
    },
  ]),
];

export const workOrderViews: ViewDefinitionInput[] = [
  {
    key: 'pur_work_order.list',
    entity: WORK_ENTITIES.workOrder,
    label: t('Work orders', 'কার্যাদেশ'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'wo_date' },
      { field: 'contractor_id' },
      { field: 'cost_center_id' },
      { field: 'title' },
      { field: 'total' },
      { field: 'billed_total' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'contractor_id', 'cost_center_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_contractor_advance.list',
    entity: WORK_ENTITIES.advance,
    label: t('Contractor advances', 'ঠিকাদারকে অগ্রিম'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'advance_date' },
      { field: 'contractor_id' },
      { field: 'work_order_id' },
      { field: 'amount' },
      { field: 'pay_from_account_id' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'contractor_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'pur_running_bill.list',
    entity: WORK_ENTITIES.runningBill,
    label: t('Running bills', 'চলতি বিল'),
    type: 'table',
    columns: [
      { field: 'doc_no', width: 130 },
      { field: 'bill_no', width: 80 },
      { field: 'bill_date' },
      { field: 'contractor_id' },
      { field: 'work_order_id' },
      { field: 'gross' },
      { field: 'net_payable' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'contractor_id', 'work_order_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];

// ------------------------------------------------------------------ the running bill print

export const RUNNING_BILL_PRINT = 'pur_running_bill';

export const runningBillPrintTemplate: PrintTemplateInput = {
  key: RUNNING_BILL_PRINT,
  entity: WORK_ENTITIES.runningBill,
  label: t('Running bill', 'চলতি বিল'),
  paper: 'A4',
  orientation: 'landscape',
  marginsMm: { top: 10, right: 10, bottom: 10, left: 10 },
  pageNumbers: true,
  locale: 'user',
  html: `
<header class="doc">
  <div>
    <div class="company">{{company.name}}</div>
    <div class="muted">{{company.address}}</div>
  </div>
  <div class="right">
    <h1>{{t "title"}}{{#if raNo}} — RA-{{number raNo}}{{/if}}</h1>
    <div><strong>{{record.doc_no}}</strong></div>
    <div class="muted">{{t "measured_to"}}: {{date record.bill_date}}</div>
  </div>
</header>
{{#ifEq record.status "draft"}}<p class="warn">{{t "draft"}}</p>{{/ifEq}}
{{#ifEq record.status "pending_approval"}}<p class="warn">{{t "pending"}}</p>{{/ifEq}}
{{#ifEq record.status "cancelled"}}<p class="warn">{{t "cancelled"}}</p>{{/ifEq}}
<div class="cards">
  <div>
    <span class="muted">{{t "contractor"}}</span>
    {{#if contractor}}<b>{{contractor.name}}</b>
    {{#if contractor.address}}<div>{{contractor.address}}</div>{{/if}}
    {{#if contractor.tin}}<div>{{t "tin"}}: {{contractor.tin}}</div>{{/if}}{{/if}}
    {{#if record.contractor_ref}}<div>{{t "their_ref"}}: {{record.contractor_ref}}</div>{{/if}}
  </div>
  <div>
    <span class="muted">{{t "work_order"}}</span>
    <b>{{workOrder.docNo}} — {{workOrder.title}}</b>
    {{#if project}}<div>{{t "project"}}: {{project.code}} {{project.name}}</div>{{/if}}
    <div>{{t "contract_value"}}: {{money workOrder.total}}</div>
  </div>
</div>
<table class="lines">
  <thead><tr><th>#</th><th>{{t "item"}}</th><th>{{t "unit"}}</th><th class="num">{{t "boq_qty"}}</th><th class="num">{{t "rate"}}</th><th class="num">{{t "previous"}}</th><th class="num">{{t "this_bill"}}</th><th class="num">{{t "to_date"}}</th><th class="num">{{t "amount_to_date"}}</th><th class="num">{{t "amount"}}</th></tr></thead>
  <tbody>
    {{#each lines}}<tr><td>{{number no}}</td><td>{{description}}</td><td>{{uom}}</td><td class="num">{{number boqQty}}</td><td class="num">{{number rate}}</td><td class="num">{{number previousQty}}</td><td class="num">{{number thisQty}}</td><td class="num">{{number cumulativeQty}}</td><td class="num">{{money cumulativeAmount}}</td><td class="num">{{money amount}}</td></tr>{{/each}}
  </tbody>
</table>
<table class="sum">
  <tr><td>{{t "to_date_total"}}</td><td class="num">{{money cumulativeGross}}</td></tr>
  <tr><td>{{t "less_previous"}}</td><td class="num">{{money record.previous_gross}}</td></tr>
  <tr class="strong"><td>{{t "gross"}}</td><td class="num">{{money record.gross}}</td></tr>
  <tr><td>{{t "retention"}} ({{number record.retention_pct}}%)</td><td class="num">{{money record.retention}}</td></tr>
  <tr><td>{{t "security"}} ({{number record.security_pct}}%)</td><td class="num">{{money record.security}}</td></tr>
  <tr><td>{{t "advance"}}</td><td class="num">{{money record.advance_recovery}}</td></tr>
  <tr><td>{{t "vds"}} ({{number record.vds_pct}}%)</td><td class="num">{{money record.vds}}</td></tr>
  <tr><td>{{t "tds"}} ({{number record.tds_pct}}%)</td><td class="num">{{money record.tds}}</td></tr>
  <tr><td>{{t "deductions"}}</td><td class="num">{{money deductionsTotal}}</td></tr>
  <tr class="strong"><td>{{t "net"}}</td><td class="num">{{money record.net_payable}}</td></tr>
</table>
<p><strong>{{t "in_words"}}:</strong> {{amountInWords record.net_payable}}</p>
<div class="signs"><div>{{t "measured_by"}}</div><div>{{t "engineer"}}</div><div>{{t "accounts"}}</div><div>{{t "authorised"}}</div></div>`,
  css: `
body { font-size: 9.5pt; }
header.doc { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #222; padding-bottom: 3mm; margin-bottom: 4mm; }
.company { font-size: 14pt; font-weight: 700; }
.muted { color: #555; font-size: 8.5pt; }
.right { text-align: right; }
h1 { font-size: 15pt; margin: 0 0 1mm; }
table { width: 100%; border-collapse: collapse; }
.lines th { background: #f2f2f2; font-weight: 600; }
.lines th, .lines td { border: 1px solid #ccc; padding: 1.2mm 1.5mm; text-align: left; vertical-align: top; }
.sum { width: 45%; margin: 3mm 0 3mm auto; }
.sum td { border-bottom: 1px solid #ddd; padding: 1mm 1.5mm; }
.sum .strong td { font-weight: 700; }
.num { text-align: right !important; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cards { display: flex; gap: 3mm; margin: 0 0 3mm; }
.cards div { flex: 1; border: 1px solid #ccc; padding: 2mm; }
.cards b { display: block; font-size: 11pt; }
.warn { border: 1px solid #b45309; color: #b45309; padding: 2mm; font-weight: 600; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 18mm; }
.signs div { flex: 1; border-top: 1px solid #333; padding-top: 1mm; text-align: center; font-size: 9pt; }
p { margin: 0 0 2mm; }
`,
};

const TEXT: Record<string, [string, string]> = {
  title: ['Running bill', 'চলতি বিল'],
  measured_to: ['Work measured up to', 'যে তারিখ পর্যন্ত কাজ পরিমাপ'],
  draft: ['DRAFT — not yet approved', 'খসড়া — এখনো অনুমোদিত নয়'],
  pending: ['Waiting for approval', 'অনুমোদনের অপেক্ষায়'],
  cancelled: ['CANCELLED', 'বাতিল'],
  contractor: ['Contractor', 'ঠিকাদার'],
  tin: ['TIN', 'টিআইএন'],
  their_ref: ['Contractor’s bill no.', 'ঠিকাদারের বিল নম্বর'],
  work_order: ['Work order', 'কার্যাদেশ'],
  project: ['Project', 'প্রকল্প'],
  contract_value: ['Contract value', 'চুক্তিমূল্য'],
  item: ['Item of work', 'কাজের বিবরণ'],
  unit: ['Unit', 'একক'],
  boq_qty: ['BOQ qty', 'বিওকিউ পরিমাণ'],
  rate: ['Rate', 'দর'],
  previous: ['Previous', 'আগের'],
  this_bill: ['This bill', 'এই বিলে'],
  to_date: ['To date', 'এ পর্যন্ত'],
  amount_to_date: ['Value to date', 'এ পর্যন্ত মূল্য'],
  amount: ['This bill (Tk)', 'এই বিল (টাকা)'],
  to_date_total: ['Work done to date', 'এ পর্যন্ত সম্পন্ন কাজ'],
  less_previous: ['Less: billed before', 'বাদ: আগে বিলকৃত'],
  gross: ['Work done this bill', 'এই বিলের কাজ'],
  retention: ['Less: retention', 'বাদ: রিটেনশন'],
  security: ['Less: security money', 'বাদ: জামানত'],
  advance: ['Less: advance recovered', 'বাদ: অগ্রিম সমন্বয়'],
  vds: ['Less: VAT deducted at source', 'বাদ: উৎসে কর্তিত ভ্যাট'],
  tds: ['Less: tax deducted at source', 'বাদ: উৎসে কর্তিত কর'],
  deductions: ['Total deductions', 'মোট কর্তন'],
  net: ['Payable to the contractor', 'ঠিকাদারের প্রাপ্য'],
  in_words: ['In words', 'কথায়'],
  measured_by: ['Measured by', 'পরিমাপকারী'],
  engineer: ['Site engineer', 'সাইট প্রকৌশলী'],
  accounts: ['Accounts', 'হিসাব বিভাগ'],
  authorised: ['Authorised signature', 'অনুমোদিত স্বাক্ষর'],
};

export const runningBillPrintTranslations: Translation[] = Object.entries(TEXT).flatMap(
  ([key, [en, bn]]) => [
    { locale: 'en' as const, key: `${RUNNING_BILL_PRINT}.${key}`, text: en },
    { locale: 'bn' as const, key: `${RUNNING_BILL_PRINT}.${key}`, text: bn },
  ],
);
