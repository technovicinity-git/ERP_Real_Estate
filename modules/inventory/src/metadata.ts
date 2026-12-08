// Inventory base metadata (08-MODULES/purchase-inventory.md "Inventory", P6-01, P6-02): units of
// measure, item categories and items (tenant-wide catalogue) with unit conversions, warehouses
// and project sites (per company), and opening stock with its posting workflow. The coded card
// `inv.ItemStock` on the item form shows what each warehouse holds. Studio may relabel and
// extend all of it.
import type {
  EntityDefinitionInput,
  FieldDefinitionInput,
  FormDefinitionInput,
  ViewDefinitionInput,
  WorkflowDefinitionInput,
} from '@nexus/core-metadata';

import { HOOK_KEYS, WORKFLOW_HOOKS } from './hooks.js';
import { OPENING_ENTITY } from './opening-service.js';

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
const lookup = (entity: string) => ({ lookup: { entity } });
const code = (pattern = '^[A-Za-z0-9._-]+$', maxLength = 30) =>
  f('code', 'text', t('Code', 'কোড'), {
    required: true,
    unique: true,
    validation: { maxLength, pattern },
  });
const names = [
  f('name', 'text', t('Name', 'নাম'), { required: true, validation: { maxLength: 160 } }),
  f('name_bn', 'text', t('Name (Bangla)', 'নাম (বাংলা)'), { validation: { maxLength: 160 } }),
];
const active = f('active', 'boolean', t('Active', 'সক্রিয়'), { default: true });
const qty = (key: string, label: { en: string; bn: string }, extra: Extra = {}) =>
  f(key, 'decimal', label, { precision: 4, ...extra });

export const ITEM_TYPE_OPTIONS = opts(
  ['stock', 'Stock item', 'মজুদ পণ্য'],
  ['non_stock', 'Non-stock item', 'মজুদবিহীন পণ্য'],
  ['service', 'Service', 'সেবা'],
);

export const uom = {
  key: 'inventory.uom',
  module: 'inventory',
  table: 'inv_uoms',
  label: t('Unit of measure', 'পরিমাপের একক'),
  labelPlural: t('Units of measure', 'পরিমাপের একক'),
  scope: 'tenant',
  kind: 'master',
  titleField: 'code',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'inv.uom',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.uom],
  fields: [
    code('^[A-Za-z0-9._/-]+$', 12),
    ...names,
    f('whole_only', 'boolean', t('Whole units only', 'শুধু পূর্ণ একক'), {
      default: false,
      help: t('Pieces, bags, numbers: no fractions.', 'পিস, ব্যাগ, সংখ্যা: ভগ্নাংশ নয়।'),
    }),
    active,
  ],
} satisfies EntityDefinitionInput;

export const category = {
  key: 'inventory.item_category',
  module: 'inventory',
  table: 'inv_item_categories',
  label: t('Item category', 'পণ্যের শ্রেণি'),
  labelPlural: t('Item categories', 'পণ্যের শ্রেণি'),
  scope: 'tenant',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'inv.item',
  auditLevel: 'changes',
  fields: [
    code(),
    ...names,
    f(
      'parent_id',
      'lookup',
      t('Parent category', 'ঊর্ধ্বতন শ্রেণি'),
      lookup('inventory.item_category'),
    ),
    active,
  ],
} satisfies EntityDefinitionInput;

export const itemUom = {
  key: 'inventory.item_uom',
  module: 'inventory',
  table: 'inv_item_uoms',
  label: t('Unit conversion', 'একক রূপান্তর'),
  labelPlural: t('Unit conversions', 'একক রূপান্তর'),
  scope: 'tenant',
  kind: 'child',
  titleField: 'uom_id',
  permissionsKey: 'inv.item',
  fields: [
    f('item_id', 'lookup', t('Item', 'পণ্য'), lookup('inventory.item')),
    f('uom_id', 'lookup', t('Unit', 'একক'), { required: true, ...lookup('inventory.uom') }),
    f('factor', 'decimal', t('Base units in one', 'একটিতে মূল এককের পরিমাণ'), {
      required: true,
      precision: 6,
      validation: { min: 0.000001 },
      help: t('1 bag = 50 kg → 50', '১ ব্যাগ = ৫০ কেজি → ৫০'),
    }),
  ],
} satisfies EntityDefinitionInput;

export const item = {
  key: 'inventory.item',
  module: 'inventory',
  table: 'inv_items',
  label: t('Item', 'পণ্য'),
  labelPlural: t('Items', 'পণ্য'),
  scope: 'tenant',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn', 'specification'],
  permissionsKey: 'inv.item',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.item],
  children: [{ key: 'conversions', entity: 'inventory.item_uom', parentField: 'item_id' }],
  fields: [
    code(),
    ...names,
    f('category_id', 'lookup', t('Category', 'শ্রেণি'), lookup('inventory.item_category')),
    f('item_type', 'select', t('Type', 'ধরন'), {
      required: true,
      default: 'stock',
      options: ITEM_TYPE_OPTIONS,
      help: t(
        'Stock items are counted in warehouses; non-stock items and services are bought but not kept.',
        'মজুদ পণ্য গুদামে গণনা হয়; মজুদবিহীন পণ্য ও সেবা কেনা হয় কিন্তু রাখা হয় না।',
      ),
    }),
    f('base_uom_id', 'lookup', t('Base unit', 'মূল একক'), {
      required: true,
      ...lookup('inventory.uom'),
      help: t('Stock is kept and valued in this unit.', 'মজুদ এই এককে রাখা ও মূল্যায়ন হয়।'),
    }),
    qty('reorder_level', t('Reorder level', 'পুনঃঅর্ডার স্তর'), { validation: { min: 0 } }),
    qty('reorder_qty', t('Reorder quantity', 'পুনঃঅর্ডার পরিমাণ'), { validation: { min: 0 } }),
    f('specification', 'textarea', t('Specification', 'বিবরণ'), {
      validation: { maxLength: 1000 },
    }),
    active,
    f('conversions', 'table', t('Other units', 'অন্যান্য একক'), {
      table: { entity: 'inventory.item_uom', parentField: 'item_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const warehouse = {
  key: 'inventory.warehouse',
  module: 'inventory',
  table: 'inv_warehouses',
  label: t('Warehouse or site', 'গুদাম বা সাইট'),
  labelPlural: t('Warehouses & sites', 'গুদাম ও সাইট'),
  scope: 'company',
  kind: 'master',
  titleField: 'name',
  searchFields: ['code', 'name', 'name_bn'],
  permissionsKey: 'inv.warehouse',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.warehouse],
  fields: [
    code(),
    ...names,
    f('kind', 'select', t('Kind', 'ধরন'), {
      required: true,
      default: 'warehouse',
      options: opts(['warehouse', 'Warehouse', 'গুদাম'], ['site', 'Project site', 'প্রকল্প সাইট']),
    }),
    f('cost_center_id', 'lookup', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'), {
      ...lookup('core_admin.cost_center'),
      required: true,
      help: t(
        'A site: its project’s cost centre; a store: its own. Stock is accounted per cost centre.',
        'সাইট: তার প্রকল্পের খরচ কেন্দ্র; স্টোর: নিজস্ব। মজুদের হিসাব খরচ কেন্দ্র অনুযায়ী।',
      ),
    }),
    f('keeper_id', 'lookup', t('Store keeper', 'স্টোর কিপার'), lookup('core_admin.party')),
    f('address', 'textarea', t('Address', 'ঠিকানা'), { validation: { maxLength: 500 } }),
    active,
  ],
} satisfies EntityDefinitionInput;

export const openingLine = {
  key: 'inventory.stock_opening_line',
  module: 'inventory',
  table: 'inv_stock_opening_lines',
  label: t('Opening stock line', 'প্রারম্ভিক মজুদের লাইন'),
  labelPlural: t('Opening stock lines', 'প্রারম্ভিক মজুদের লাইন'),
  scope: 'company',
  kind: 'child',
  titleField: 'item_id',
  permissionsKey: 'inv.opening',
  fields: [
    f('opening_id', 'lookup', t('Opening stock', 'প্রারম্ভিক মজুদ'), lookup(OPENING_ENTITY)),
    f('item_id', 'lookup', t('Item', 'পণ্য'), { required: true, ...lookup('inventory.item') }),
    f('uom_id', 'lookup', t('Unit', 'একক'), {
      ...lookup('inventory.uom'),
      help: t('Empty = the item’s base unit.', 'খালি = পণ্যের মূল একক।'),
    }),
    qty('qty', t('Quantity', 'পরিমাণ'), { required: true, validation: { min: 0.0001 } }),
    f('rate', 'decimal', t('Rate', 'দর'), { required: true, precision: 4, validation: { min: 0 } }),
    ro('amount', 'money', t('Value', 'মূল্য')),
  ],
} satisfies EntityDefinitionInput;

export const opening = {
  key: OPENING_ENTITY,
  module: 'inventory',
  table: 'inv_stock_openings',
  label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
  labelPlural: t('Opening stock', 'প্রারম্ভিক মজুদ'),
  scope: 'company',
  kind: 'transaction',
  titleField: 'doc_no',
  searchFields: ['doc_no', 'note'],
  permissionsKey: 'inv.opening',
  auditLevel: 'changes',
  hooks: [HOOK_KEYS.opening],
  workflow: 'stock_opening',
  children: [{ key: 'lines', entity: 'inventory.stock_opening_line', parentField: 'opening_id' }],
  fields: [
    ro('doc_no', 'text', t('Number', 'নম্বর'), {
      help: t('Given when posted.', 'পোস্ট করলে দেওয়া হয়।'),
    }),
    f('opening_date', 'date', t('Stock as on', 'যে তারিখের মজুদ'), { required: true }),
    f('warehouse_id', 'lookup', t('Warehouse or site', 'গুদাম বা সাইট'), {
      required: true,
      ...lookup('inventory.warehouse'),
    }),
    f('note', 'text', t('Note', 'নোট'), { validation: { maxLength: 500 } }),
    ro('status', 'select', t('Status', 'অবস্থা'), {
      default: 'draft',
      options: [
        { value: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral' },
        { value: 'posted', label: t('Posted', 'পোস্ট হয়েছে'), color: 'success' },
        { value: 'cancelled', label: t('Cancelled', 'বাতিল'), color: 'danger' },
      ],
    }),
    ro('total_value', 'money', t('Total value', 'মোট মূল্য')),
    ro('voucher_id', 'lookup', t('Voucher', 'ভাউচার'), lookup('accounting.voucher')),
    ro('posted_on', 'date', t('Posted on', 'পোস্টের তারিখ')),
    ro('cancelled_on', 'date', t('Cancelled on', 'বাতিলের তারিখ')),
    ro('cancel_reason', 'text', t('Why cancelled', 'বাতিলের কারণ')),
    f('lines', 'table', t('Items', 'পণ্য'), {
      table: { entity: 'inventory.stock_opening_line', parentField: 'opening_id' },
    }),
  ],
} satisfies EntityDefinitionInput;

export const entities = [uom, category, item, itemUom, warehouse, opening, openingLine];

export const openingWorkflow: WorkflowDefinitionInput = {
  key: 'stock_opening',
  entity: OPENING_ENTITY,
  stateField: 'status',
  initial: 'draft',
  states: [
    { key: 'draft', label: t('Draft', 'খসড়া'), color: 'neutral', editable: true },
    { key: 'posted', label: t('Posted', 'পোস্ট হয়েছে'), color: 'success', editable: false },
    {
      key: 'cancelled',
      label: t('Cancelled', 'বাতিল'),
      color: 'danger',
      editable: false,
      final: true,
    },
  ],
  transitions: [
    {
      key: 'post',
      from: ['draft'],
      to: 'posted',
      label: t('Post', 'পোস্ট করুন'),
      serviceHook: WORKFLOW_HOOKS.openingPost,
    },
    {
      key: 'cancel',
      from: ['posted'],
      to: 'cancelled',
      label: t('Cancel', 'বাতিল করুন'),
      requireComment: true,
      serviceHook: WORKFLOW_HOOKS.openingCancel,
    },
  ],
};

const section = (
  key: string,
  items: (string | { component: string; colSpan: 1 })[],
  columns: 1 | 2 = 2,
) => ({
  key,
  columns,
  items: items.map((i) => (typeof i === 'string' ? { field: i } : i)),
});
const single = (
  key: string,
  entity: string,
  label: { en: string; bn: string },
  fields: string[],
) => ({
  key,
  entity,
  label,
  mode: ['create', 'edit', 'view'] as ('create' | 'edit' | 'view')[],
  layout: { tabs: [{ key: 'main', label, sections: [section('main', fields)] }] },
});

export const forms: FormDefinitionInput[] = [
  single('inv_uom.default', 'inventory.uom', t('Unit of measure', 'পরিমাপের একক'), [
    'code',
    'name',
    'name_bn',
    'whole_only',
    'active',
  ]),
  single(
    'inv_item_category.default',
    'inventory.item_category',
    t('Item category', 'পণ্যের শ্রেণি'),
    ['code', 'name', 'name_bn', 'parent_id', 'active'],
  ),
  {
    key: 'inv_item.default',
    entity: 'inventory.item',
    label: t('Item', 'পণ্য'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Item', 'পণ্য'),
          sections: [
            section('main', ['code', 'name', 'name_bn', 'category_id', 'item_type', 'active']),
            section('units', ['base_uom_id', 'reorder_level', 'reorder_qty']),
            section('conversions', ['conversions'], 1),
            section('spec', ['specification'], 1),
          ],
        },
        {
          key: 'stock',
          label: t('Stock', 'মজুদ'),
          sections: [section('stock', [{ component: 'inv.ItemStock', colSpan: 1 }], 1)],
        },
      ],
    },
  },
  single('inv_warehouse.default', 'inventory.warehouse', t('Warehouse or site', 'গুদাম বা সাইট'), [
    'code',
    'name',
    'name_bn',
    'kind',
    'cost_center_id',
    'keeper_id',
    'address',
    'active',
  ]),
  {
    key: 'inv_stock_opening.default',
    entity: OPENING_ENTITY,
    label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
    mode: ['create', 'edit', 'view'],
    layout: {
      tabs: [
        {
          key: 'main',
          label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
          sections: [
            section('main', ['doc_no', 'opening_date', 'warehouse_id', 'status', 'note']),
            section('lines', ['lines'], 1),
            section('posting', [
              'total_value',
              'voucher_id',
              'posted_on',
              'cancelled_on',
              'cancel_reason',
            ]),
          ],
        },
      ],
    },
  },
];

export const views: ViewDefinitionInput[] = [
  {
    key: 'inv_item.list',
    entity: 'inventory.item',
    label: t('Items', 'পণ্য'),
    type: 'table',
    columns: [
      { field: 'code' },
      { field: 'name' },
      { field: 'category_id' },
      { field: 'item_type' },
      { field: 'base_uom_id' },
      { field: 'reorder_level' },
      { field: 'active' },
    ],
    quickFilters: ['category_id', 'item_type', 'active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'inv_item_category.list',
    entity: 'inventory.item_category',
    label: t('Item categories', 'পণ্যের শ্রেণি'),
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'parent_id' }, { field: 'active' }],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'inv_uom.list',
    entity: 'inventory.uom',
    label: t('Units of measure', 'পরিমাপের একক'),
    type: 'table',
    columns: [{ field: 'code' }, { field: 'name' }, { field: 'whole_only' }, { field: 'active' }],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'inv_warehouse.list',
    entity: 'inventory.warehouse',
    label: t('Warehouses & sites', 'গুদাম ও সাইট'),
    type: 'table',
    columns: [
      { field: 'code' },
      { field: 'name' },
      { field: 'kind' },
      { field: 'cost_center_id' },
      { field: 'keeper_id' },
      { field: 'active' },
    ],
    quickFilters: ['kind', 'active'],
    sort: [{ field: 'code', dir: 'asc' }],
  },
  {
    key: 'inv_stock_opening.list',
    entity: OPENING_ENTITY,
    label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
    type: 'table',
    columns: [
      { field: 'doc_no' },
      { field: 'opening_date' },
      { field: 'warehouse_id' },
      { field: 'total_value' },
      { field: 'status' },
    ],
    quickFilters: ['status', 'warehouse_id'],
    sort: [{ field: 'created_at', dir: 'desc' }],
  },
];
