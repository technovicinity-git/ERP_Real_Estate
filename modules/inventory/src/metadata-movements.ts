// Inventory metadata of P6-05 (08-MODULES/purchase-inventory.md "Inventory"): issues to a
// project, transfers between places, adjustments and stock counts — entities, posting
// workflows (adjustments and counts approved first), forms and lists. The coded card
// `inv.CountLoad` on the count form loads what the warehouse holds. Studio may relabel and
// extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { ADJUSTMENT_REASONS, MOVEMENT_DOC_TYPES, MOVEMENT_ENTITIES } from './movement-service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Label = { en: string; bn: string };
type Extra = Partial<Omit<FieldDefinitionInput, 'key' | 'type' | 'label'>>;
const f = (
  key: string,
  type: FieldDefinitionInput['type'],
  label: Label,
  extra: Extra = {},
): FieldDefinitionInput => ({ key, type, label, storage: 'column', system: true, ...extra });
const ro = (key: string, type: FieldDefinitionInput['type'], label: Label, extra: Extra = {}) =>
  f(key, type, label, { readOnly: true, ...extra });
const lookup = (entity: string) => ({ lookup: { entity } });
const qty = (key: string, label: Label, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, ...extra });

const STATES = {
  draft: { label: t('Draft', 'খসড়া'), color: 'neutral' },
  pending_approval: { label: t('Awaiting approval', 'অনুমোদনের অপেক্ষায়'), color: 'warning' },
  posted: { label: t('Posted', 'পোস্ট হয়েছে'), color: 'success' },
  cancelled: { label: t('Cancelled', 'বাতিল'), color: 'danger' },
} as const;
type State = keyof typeof STATES;

const statusField = (states: State[]) =>
  ro('status', 'select', t('Status', 'অবস্থা'), {
    default: 'draft',
    options: states.map((s) => ({ value: s, ...STATES[s] })),
  });

/** Number, status and the posting fields every document has. */
const docFields = (states: State[]) => ({
  head: [
    ro('doc_no', 'text', t('Number', 'নম্বর')),
    statusField(states),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
  ],
  posting: [
    ro('line_count', 'int', t('Lines', 'লাইন')),
    ro('voucher_id', 'lookup', t('Voucher', 'ভাউচার'), lookup('accounting.voucher')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
  ],
});
const SIMPLE: State[] = ['draft', 'posted', 'cancelled'];
const APPROVED: State[] = ['draft', 'pending_approval', 'posted', 'cancelled'];

const place = (key: string, label: Label) =>
  f(key, 'lookup', label, { required: true, ...lookup('inventory.warehouse') });

/** Item, unit (empty = base) and quantity of a line, with what posting sets. */
const qtyLine = (parent: string, parentEntity: string, extra: FieldDefinitionInput[] = []) => [
  f(parent, 'lookup', t('Document', 'দলিল'), lookup(parentEntity)),
  f('item_id', 'lookup', t('Item', 'পণ্য'), { required: true, ...lookup('inventory.item') }),
  f('uom_id', 'lookup', t('Unit', 'একক'), {
    ...lookup('inventory.uom'),
    help: t('Empty = the item’s base unit.', 'খালি = পণ্যের মূল একক।'),
  }),
  ...extra,
  qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
  ro('base_qty', 'decimal', t('In base unit', 'মূল এককে'), { precision: 4 }),
  ro('value', 'money', t('Value', 'মূল্য'), {
    help: t('At the average cost: an estimate until posted.', 'গড় মূল্যে: পোস্টের আগে আনুমানিক।'),
  }),
  f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
];

// ------------------------------------------------------------------ issue to a project

const issueDoc = docFields(SIMPLE);

export const issueLine = {
  key: 'inventory.stock_issue_line',
  module: 'inventory',
  table: 'inv_stock_issue_lines',
  label: t('Issue line', 'ইস্যুর লাইন'),
  labelPlural: t('Issue lines', 'ইস্যুর লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'inv.issue',
  fields: qtyLine('issue_id', MOVEMENT_ENTITIES.issue),
} satisfies EntityDefinitionInput;

export const issue = {
  key: MOVEMENT_ENTITIES.issue,
  module: 'inventory',
  table: 'inv_stock_issues',
  label: t('Stock issue', 'মজুদ ইস্যু'),
  labelPlural: t('Issues to projects', 'প্রকল্পে ইস্যু'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'issued_to', 'purpose', 'note'],
  permissionsKey: 'inv.issue',
  auditLevel: 'changes',
  numberSeries: MOVEMENT_DOC_TYPES.issue,
  hooks: [HOOK_KEYS.issue],
  workflow: 'stock_issue',
  children: [{ key: 'lines', entity: 'inventory.stock_issue_line', parentField: 'issue_id' }],
  fields: [
    ...issueDoc.head,
    f('issue_date', 'date', t('Issue date', 'ইস্যুর তারিখ'), { required: true }),
    place('warehouse_id', t('From warehouse or site', 'যে গুদাম বা সাইট থেকে')),
    f('cost_center_id', 'lookup', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'), {
      ...lookup('core_admin.cost_center'),
      help: t(
        'Charged to its work in progress. Empty = the site’s own project.',
        'এর চলমান কাজে খরচ হবে। খালি = সাইটের নিজস্ব প্রকল্প।',
      ),
    }),
    f('issued_to', 'text', t('Issued to', 'যাকে দেওয়া হলো'), {
      validation: { maxLength: 160 },
      help: t('Site engineer, foreman or contractor.', 'সাইট প্রকৌশলী, ফোরম্যান বা ঠিকাদার।'),
    }),
    f('purpose', 'text', t('Work / purpose', 'কাজ / উদ্দেশ্য'), {
      validation: { maxLength: 300 },
    }),
    ro('total_value', 'money', t('Total value', 'মোট মূল্য')),
    ...issueDoc.posting,
    f('lines', 'table', t('Items', 'পণ্য'), {
      table: { entity: 'inventory.stock_issue_line', parentField: 'issue_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ transfer

const transferDoc = docFields(SIMPLE);

export const transferLine = {
  key: 'inventory.stock_transfer_line',
  module: 'inventory',
  table: 'inv_stock_transfer_lines',
  label: t('Transfer line', 'স্থানান্তরের লাইন'),
  labelPlural: t('Transfer lines', 'স্থানান্তরের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'inv.transfer',
  fields: qtyLine('transfer_id', MOVEMENT_ENTITIES.transfer),
} satisfies EntityDefinitionInput;

export const transfer = {
  key: MOVEMENT_ENTITIES.transfer,
  module: 'inventory',
  table: 'inv_stock_transfers',
  label: t('Stock transfer', 'মজুদ স্থানান্তর'),
  labelPlural: t('Stock transfers', 'মজুদ স্থানান্তর'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'inv.transfer',
  auditLevel: 'changes',
  numberSeries: MOVEMENT_DOC_TYPES.transfer,
  hooks: [HOOK_KEYS.transfer],
  workflow: 'stock_transfer',
  children: [{ key: 'lines', entity: 'inventory.stock_transfer_line', parentField: 'transfer_id' }],
  fields: [
    ...transferDoc.head,
    f('transfer_date', 'date', t('Transfer date', 'স্থানান্তরের তারিখ'), { required: true }),
    place('from_warehouse_id', t('From', 'যেখান থেকে')),
    place('to_warehouse_id', t('To', 'যেখানে')),
    ro('total_value', 'money', t('Total value', 'মোট মূল্য')),
    ...transferDoc.posting,
    f('lines', 'table', t('Items', 'পণ্য'), {
      table: { entity: 'inventory.stock_transfer_line', parentField: 'transfer_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ adjustment

const adjustmentDoc = docFields(APPROVED);

const REASON_LABELS: Record<(typeof ADJUSTMENT_REASONS)[number], Label> = {
  damage: t('Damaged', 'ক্ষতিগ্রস্ত'),
  loss: t('Lost or stolen', 'হারানো বা চুরি'),
  expiry: t('Expired or spoiled', 'মেয়াদোত্তীর্ণ বা নষ্ট'),
  found: t('Found', 'পাওয়া গেছে'),
  correction: t('Correction', 'সংশোধন'),
  other: t('Other', 'অন্যান্য'),
};
/** The reasons the table allows, labelled. */
export const ADJUSTMENT_REASON_OPTIONS = ADJUSTMENT_REASONS.map((value) => ({
  value,
  label: REASON_LABELS[value],
}));

export const adjustmentLine = {
  key: 'inventory.stock_adjustment_line',
  module: 'inventory',
  table: 'inv_stock_adjustment_lines',
  label: t('Adjustment line', 'সমন্বয়ের লাইন'),
  labelPlural: t('Adjustment lines', 'সমন্বয়ের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'inv.adjustment',
  fields: qtyLine('adjustment_id', MOVEMENT_ENTITIES.adjustment, [
    f('direction', 'select', t('In or out', 'আসা বা যাওয়া'), {
      required: true,
      default: 'out',
      options: [
        { value: 'out', label: t('Out (short)', 'বাদ (ঘাটতি)'), color: 'danger' },
        { value: 'in', label: t('In (found)', 'যোগ (পাওয়া)'), color: 'success' },
      ],
    }),
  ]).flatMap((field) =>
    field.key === 'qty'
      ? [
          field,
          f('rate', 'decimal', t('Rate (stock in)', 'দর (যোগ হলে)'), {
            precision: 4,
            validation: { min: 0 },
            help: t(
              'Per unit entered. Empty = the average cost here. Stock out is always at the average.',
              'প্রতি এককে। খালি = এখানকার গড় মূল্য। বাদ সবসময় গড় মূল্যে।',
            ),
          }),
        ]
      : [field],
  ),
} satisfies EntityDefinitionInput;

export const adjustment = {
  key: MOVEMENT_ENTITIES.adjustment,
  module: 'inventory',
  table: 'inv_stock_adjustments',
  label: t('Stock adjustment', 'মজুদ সমন্বয়'),
  labelPlural: t('Stock adjustments', 'মজুদ সমন্বয়'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'inv.adjustment',
  auditLevel: 'changes',
  numberSeries: MOVEMENT_DOC_TYPES.adjustment,
  hooks: [HOOK_KEYS.adjustment],
  workflow: 'stock_adjustment',
  children: [
    { key: 'lines', entity: 'inventory.stock_adjustment_line', parentField: 'adjustment_id' },
  ],
  fields: [
    ...adjustmentDoc.head,
    f('adjustment_date', 'date', t('Date it happened', 'ঘটনার তারিখ'), {
      required: true,
      help: t(
        'Stock and the books move on the day it is approved.',
        'অনুমোদনের দিনে মজুদ ও হিসাব হালনাগাদ হয়।',
      ),
    }),
    place('warehouse_id', t('Warehouse or site', 'গুদাম বা সাইট')),
    f('reason', 'select', t('Reason', 'কারণ'), {
      required: true,
      default: 'damage',
      options: ADJUSTMENT_REASON_OPTIONS,
    }),
    ro('value_in', 'money', t('Value in', 'যোগের মূল্য')),
    ro('value_out', 'money', t('Value out', 'বাদের মূল্য')),
    ...adjustmentDoc.posting,
    f('lines', 'table', t('Items', 'পণ্য'), {
      table: { entity: 'inventory.stock_adjustment_line', parentField: 'adjustment_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

// ------------------------------------------------------------------ stock count

const countDoc = docFields(APPROVED);

export const countLine = {
  key: 'inventory.stock_count_line',
  module: 'inventory',
  table: 'inv_stock_count_lines',
  label: t('Count line', 'গণনার লাইন'),
  labelPlural: t('Count lines', 'গণনার লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'inv.count',
  fields: [
    f('count_id', 'lookup', t('Stock count', 'মজুদ গণনা'), lookup(MOVEMENT_ENTITIES.count)),
    f('item_id', 'lookup', t('Item', 'পণ্য'), { required: true, ...lookup('inventory.item') }),
    ro('system_qty', 'decimal', t('System holds (base unit)', 'সিস্টেমে আছে (মূল একক)'), {
      precision: 4,
    }),
    qty('counted_qty', t('Counted (base unit)', 'গণনা (মূল একক)'), { validation: { min: 0 } }),
    ro('difference_qty', 'decimal', t('Difference', 'পার্থক্য'), { precision: 4 }),
    f('rate', 'decimal', t('Rate (excess)', 'দর (বাড়তি হলে)'), {
      precision: 4,
      validation: { min: 0 },
      help: t(
        'Per base unit, for more than the system holds. Empty = the average cost here.',
        'মূল এককে, সিস্টেমের চেয়ে বেশি হলে। খালি = এখানকার গড় মূল্য।',
      ),
    }),
    ro('value', 'money', t('Value of the difference', 'পার্থক্যের মূল্য')),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 300 } }),
  ],
} satisfies EntityDefinitionInput;

export const count = {
  key: MOVEMENT_ENTITIES.count,
  module: 'inventory',
  table: 'inv_stock_counts',
  label: t('Stock count', 'মজুদ গণনা'),
  labelPlural: t('Stock counts', 'মজুদ গণনা'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'inv.count',
  auditLevel: 'changes',
  numberSeries: MOVEMENT_DOC_TYPES.count,
  hooks: [HOOK_KEYS.count],
  workflow: 'stock_count',
  children: [{ key: 'lines', entity: 'inventory.stock_count_line', parentField: 'count_id' }],
  fields: [
    ...countDoc.head,
    f('count_date', 'date', t('Counted on', 'গণনার তারিখ'), {
      required: true,
      help: t(
        'Differences move stock and the books on the day the count is approved.',
        'গণনা অনুমোদনের দিনে পার্থক্য মজুদ ও হিসাবে যায়।',
      ),
    }),
    place('warehouse_id', t('Warehouse or site', 'গুদাম বা সাইট')),
    f('category_id', 'lookup', t('Only this category', 'শুধু এই শ্রেণি'), {
      ...lookup('inventory.item_category'),
      help: t('Empty = every item held here.', 'খালি = এখানে থাকা সব পণ্য।'),
    }),
    ro('loaded_at', 'datetime', t('Loaded at', 'লোড করা হয়েছে')),
    ro('uncounted_count', 'int', t('Not counted yet', 'এখনো গণনা হয়নি')),
    ro('difference_count', 'int', t('Lines with a difference', 'পার্থক্যসহ লাইন')),
    ro('shortage_value', 'money', t('Shortage value', 'ঘাটতির মূল্য')),
    ro('excess_value', 'money', t('Excess value', 'বাড়তির মূল্য')),
    ...countDoc.posting,
    f('lines', 'table', t('Items counted', 'গণনা করা পণ্য'), {
      table: { entity: 'inventory.stock_count_line', parentField: 'count_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const movementEntities = [
  issue,
  issueLine,
  transfer,
  transferLine,
  adjustment,
  adjustmentLine,
  count,
  countLine,
];

// ------------------------------------------------------------------ workflows

const wfStates = (states: State[]) =>
  states.map((s) => ({
    key: s,
    label: STATES[s].label,
    color: STATES[s].color,
    editable: s === 'draft',
    ...(s === 'cancelled' ? { final: true } : {}),
  }));

const simpleWorkflow = (
  key: string,
  entity: string,
  hooks: { post: string; cancel: string },
): WorkflowDefinitionInput => ({
  key,
  entity,
  stateField: 'status',
  initial: 'draft',
  states: wfStates(SIMPLE),
  transitions: [
    {
      key: 'post',
      from: ['draft'],
      to: 'posted',
      label: t('Post', 'পোস্ট করুন'),
      condition: { '>': [{ var: 'line_count' }, 0] },
      serviceHook: hooks.post,
    },
    {
      key: 'cancel',
      from: ['draft', 'posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: hooks.cancel,
    },
  ],
});

const approvedWorkflow = (
  key: string,
  entity: string,
  hooks: { post: string; cancel: string },
  approval: { permission: string; name: Label },
  condition: Record<string, unknown>,
): WorkflowDefinitionInput => ({
  key,
  entity,
  stateField: 'status',
  initial: 'draft',
  states: wfStates(APPROVED),
  transitions: [
    {
      key: 'submit',
      from: ['draft'],
      to: 'posted',
      label: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      condition,
      pendingState: 'pending_approval',
      serviceHook: hooks.post,
      approval: {
        steps: [
          {
            name: approval.name,
            approvers: [{ type: 'permission', value: approval.permission }],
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
      serviceHook: hooks.cancel,
    },
  ],
});

export const movementWorkflows: WorkflowDefinitionInput[] = [
  simpleWorkflow('stock_issue', MOVEMENT_ENTITIES.issue, {
    post: WORKFLOW_HOOKS.issuePost,
    cancel: WORKFLOW_HOOKS.issueCancel,
  }),
  simpleWorkflow('stock_transfer', MOVEMENT_ENTITIES.transfer, {
    post: WORKFLOW_HOOKS.transferPost,
    cancel: WORKFLOW_HOOKS.transferCancel,
  }),
  approvedWorkflow(
    'stock_adjustment',
    MOVEMENT_ENTITIES.adjustment,
    { post: WORKFLOW_HOOKS.adjustmentPost, cancel: WORKFLOW_HOOKS.adjustmentCancel },
    {
      permission: 'inv.adjustment.approve',
      name: t('Adjustment approval', 'সমন্বয় অনুমোদন'),
    },
    { '>': [{ var: 'line_count' }, 0] },
  ),
  approvedWorkflow(
    'stock_count',
    MOVEMENT_ENTITIES.count,
    { post: WORKFLOW_HOOKS.countPost, cancel: WORKFLOW_HOOKS.countCancel },
    { permission: 'inv.count.approve', name: t('Stock count approval', 'মজুদ গণনা অনুমোদন') },
    {
      and: [{ '>': [{ var: 'line_count' }, 0] }, { '==': [{ var: 'uncounted_count' }, 0] }],
    },
  ),
];

// ------------------------------------------------------------------ forms

const section = (
  key: string,
  items: (string | { component: string; colSpan: 1 })[],
  columns: 1 | 2 = 2,
) => ({
  key,
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});
const docForm = (
  key: string,
  entity: string,
  label: Label,
  sections: ReturnType<typeof section>[],
): FormDefinitionInput => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'],
  layout: { tabs: [{ key: 'main', label, sections }] },
});
const postingSection = (extra: string[] = []) =>
  section('posting', [...extra, 'voucher_id', 'posted_on', 'cancelled_on', 'cancel_reason']);

export const movementForms: FormDefinitionInput[] = [
  docForm('inv_stock_issue.default', MOVEMENT_ENTITIES.issue, t('Stock issue', 'মজুদ ইস্যু'), [
    section('main', [
      'doc_no',
      'issue_date',
      'warehouse_id',
      'cost_center_id',
      'issued_to',
      'purpose',
      'status',
      'note',
    ]),
    section('lines', ['lines'], 1),
    postingSection(['total_value']),
  ]),
  docForm(
    'inv_stock_transfer.default',
    MOVEMENT_ENTITIES.transfer,
    t('Stock transfer', 'মজুদ স্থানান্তর'),
    [
      section('main', [
        'doc_no',
        'transfer_date',
        'from_warehouse_id',
        'to_warehouse_id',
        'status',
        'note',
      ]),
      section('lines', ['lines'], 1),
      postingSection(['total_value']),
    ],
  ),
  docForm(
    'inv_stock_adjustment.default',
    MOVEMENT_ENTITIES.adjustment,
    t('Stock adjustment', 'মজুদ সমন্বয়'),
    [
      section('main', ['doc_no', 'adjustment_date', 'warehouse_id', 'reason', 'status', 'note']),
      section('lines', ['lines'], 1),
      postingSection(['value_in', 'value_out']),
    ],
  ),
  docForm('inv_stock_count.default', MOVEMENT_ENTITIES.count, t('Stock count', 'মজুদ গণনা'), [
    section('main', ['doc_no', 'count_date', 'warehouse_id', 'category_id', 'status', 'note']),
    section('load', [{ component: 'inv.CountLoad', colSpan: 1 }], 1),
    section('lines', ['lines'], 1),
    section('summary', ['uncounted_count', 'difference_count', 'shortage_value', 'excess_value']),
    postingSection(),
  ]),
];

// ------------------------------------------------------------------ lists

export const movementViews: ViewDefinitionInput[] = [
  {
    key: 'inv_stock_issue.list',
    entity: MOVEMENT_ENTITIES.issue,
    label: t('Issues to projects', 'প্রকল্পে ইস্যু'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'issue_date' },
      { field: 'warehouse_id' },
      { field: 'cost_center_id' },
      { field: 'issued_to' },
      { field: 'total_value' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'warehouse_id', 'cost_center_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'inv_stock_transfer.list',
    entity: MOVEMENT_ENTITIES.transfer,
    label: t('Stock transfers', 'মজুদ স্থানান্তর'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'transfer_date' },
      { field: 'from_warehouse_id' },
      { field: 'to_warehouse_id' },
      { field: 'total_value' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'from_warehouse_id', 'to_warehouse_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'inv_stock_adjustment.list',
    entity: MOVEMENT_ENTITIES.adjustment,
    label: t('Stock adjustments', 'মজুদ সমন্বয়'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'adjustment_date' },
      { field: 'warehouse_id' },
      { field: 'reason' },
      { field: 'value_in' },
      { field: 'value_out' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'warehouse_id', 'reason'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
  {
    key: 'inv_stock_count.list',
    entity: MOVEMENT_ENTITIES.count,
    label: t('Stock counts', 'মজুদ গণনা'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'count_date' },
      { field: 'warehouse_id' },
      { field: 'difference_count' },
      { field: 'shortage_value' },
      { field: 'excess_value' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'warehouse_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
