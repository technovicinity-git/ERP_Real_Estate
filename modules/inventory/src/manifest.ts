// inventory manifest (08-MODULES/purchase-inventory.md "Inventory", 04 §3.3, 09 §2.1). P6-01:
// units of measure, item categories, items with unit conversions, warehouses and project sites.
// P6-02: the stock ledger with weighted-average values and balances, opening stock (posting
// workflow), the stock balance and stock ledger reports and the item's stock card. P6-05: issues
// to projects, transfers, adjustments and stock counts (both approved), the count's load card.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, openingWorkflow, views } from './metadata.js';
import {
  movementEntities,
  movementForms,
  movementViews,
  movementWorkflows,
} from './metadata-movements.js';
import { stockReports } from './metadata-reports.js';
import { MOVEMENT_DOC_TYPES, MOVEMENT_ENTITIES, MOVEMENT_MAPPINGS } from './movement-service.js';
import { OPENING_DOC_TYPE, OPENING_ENTITY, STOCK_MAPPINGS } from './opening-service.js';

const t = (en: string, bn: string) => ({ en, bn });
type Label = { en: string; bn: string };

const docType = (key: string, label: Label, prefix: string) => ({
  key,
  label,
  prefix,
  defaultFormat: '{PREFIX}-{FY}-{#####}',
  defaultReset: 'fiscal_yearly' as const,
});
const hook = (key: string, label: Label, entity: string) => ({ key, label, entity });

export const manifest = defineModule({
  key: 'inventory',
  permissionPrefix: 'inv',
  label: t('Inventory', 'মজুদ'),
  dependsOn: ['core_admin', 'accounting'],
  routePrefix: '/inventory',
  permissions: [
    ...entityPermissions('inv.item', t('items and categories', 'পণ্য ও শ্রেণি'), CRUD_ACTIONS),
    ...entityPermissions('inv.uom', t('units of measure', 'পরিমাপের একক'), CRUD_ACTIONS),
    ...entityPermissions('inv.warehouse', t('warehouses and sites', 'গুদাম ও সাইট'), CRUD_ACTIONS),
    ...entityPermissions('inv.opening', t('opening stock', 'প্রারম্ভিক মজুদ'), CRUD_ACTIONS),
    ...entityPermissions('inv.issue', t('issues to projects', 'প্রকল্পে ইস্যু'), CRUD_ACTIONS),
    ...entityPermissions('inv.transfer', t('stock transfers', 'মজুদ স্থানান্তর'), CRUD_ACTIONS),
    ...entityPermissions('inv.adjustment', t('stock adjustments', 'মজুদ সমন্বয়'), [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: t('Approve stock adjustments', 'মজুদ সমন্বয় অনুমোদন'),
        risk: 'high',
      },
    ]),
    ...entityPermissions('inv.count', t('stock counts', 'মজুদ গণনা'), [
      ...CRUD_ACTIONS,
      {
        action: 'approve',
        label: t('Approve stock counts', 'মজুদ গণনা অনুমোদন'),
        risk: 'high',
      },
    ]),
    ...entityPermissions('inv.stock', t('stock balances and ledger', 'মজুদ ও মজুদ খতিয়ান'), [
      'read',
      'export',
      'print',
    ]),
    ...menuPermissions([
      { key: 'inv.items', label: t('Items', 'পণ্য') },
      { key: 'inv.categories', label: t('Item categories', 'পণ্যের শ্রেণি') },
      { key: 'inv.uoms', label: t('Units of measure', 'পরিমাপের একক') },
      { key: 'inv.warehouses', label: t('Warehouses & sites', 'গুদাম ও সাইট') },
      { key: 'inv.openings', label: t('Opening stock', 'প্রারম্ভিক মজুদ') },
      { key: 'inv.issues', label: t('Issues to projects', 'প্রকল্পে ইস্যু') },
      { key: 'inv.transfers', label: t('Stock transfers', 'মজুদ স্থানান্তর') },
      { key: 'inv.adjustments', label: t('Stock adjustments', 'মজুদ সমন্বয়') },
      { key: 'inv.counts', label: t('Stock counts', 'মজুদ গণনা') },
      { key: 'inv.reports', label: t('Stock reports', 'মজুদের রিপোর্ট') },
    ]),
  ],
  documentTypes: [
    {
      key: OPENING_DOC_TYPE,
      label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
      prefix: 'OS',
      defaultFormat: '{PREFIX}-{#####}',
      defaultReset: 'never',
    },
    docType(MOVEMENT_DOC_TYPES.issue, t('Stock issue', 'মজুদ ইস্যু'), 'SI'),
    docType(MOVEMENT_DOC_TYPES.transfer, t('Stock transfer', 'মজুদ স্থানান্তর'), 'ST'),
    docType(MOVEMENT_DOC_TYPES.adjustment, t('Stock adjustment', 'মজুদ সমন্বয়'), 'ADJ'),
    docType(MOVEMENT_DOC_TYPES.count, t('Stock count', 'মজুদ গণনা'), 'SC'),
  ],
  accountMappings: [
    {
      key: STOCK_MAPPINGS.stock,
      label: t('Inventory (construction materials)', 'মজুদ (নির্মাণ সামগ্রী)'),
      accountType: 'asset',
    },
    {
      key: MOVEMENT_MAPPINGS.wip,
      label: t('Project work in progress (materials issued)', 'প্রকল্পের চলমান কাজ (ইস্যুকৃত সামগ্রী)'),
      accountType: 'asset',
    },
    {
      key: MOVEMENT_MAPPINGS.adjustment,
      label: t(
        'Stock shortage and excess (adjustments, counts)',
        'মজুদের ঘাটতি ও বাড়তি (সমন্বয়, গণনা)',
      ),
      accountType: 'expense',
    },
  ],
  components: [
    {
      key: 'inv.ItemStock',
      label: t('Stock by warehouse and recent movements', 'গুদাম অনুযায়ী মজুদ ও সাম্প্রতিক চলাচল'),
      entity: 'inventory.item',
    },
    {
      key: 'inv.CountLoad',
      label: t('Load what the warehouse holds into the count', 'গুদামের মজুদ গণনায় লোড'),
      entity: MOVEMENT_ENTITIES.count,
    },
  ],
  hooks: [
    {
      key: WORKFLOW_HOOKS.openingPost,
      label: t(
        'Post opening stock: moves into the warehouse and the inventory voucher',
        'প্রারম্ভিক মজুদ পোস্ট: গুদামে মজুদ ও মজুদের ভাউচার',
      ),
      entity: OPENING_ENTITY,
    },
    {
      key: WORKFLOW_HOOKS.openingCancel,
      label: t(
        'Cancel opening stock: reversing moves and voucher',
        'প্রারম্ভিক মজুদ বাতিল: বিপরীত চলাচল ও ভাউচার',
      ),
      entity: OPENING_ENTITY,
    },
    hook(
      WORKFLOW_HOOKS.issuePost,
      t(
        'Post an issue: stock out at average cost, Dr project WIP',
        'ইস্যু পোস্ট: গড় মূল্যে মজুদ বাদ, প্রকল্পের চলমান কাজ ডেবিট',
      ),
      MOVEMENT_ENTITIES.issue,
    ),
    hook(
      WORKFLOW_HOOKS.issueCancel,
      t('Cancel an issue: stock back, voucher reversed', 'ইস্যু বাতিল: মজুদ ফেরত, ভাউচার বিপরীত'),
      MOVEMENT_ENTITIES.issue,
    ),
    hook(
      WORKFLOW_HOOKS.transferPost,
      t(
        'Post a transfer: out of one place, in at the same value',
        'স্থানান্তর পোস্ট: এক জায়গা থেকে বাদ, একই মূল্যে অন্য জায়গায় যোগ',
      ),
      MOVEMENT_ENTITIES.transfer,
    ),
    hook(
      WORKFLOW_HOOKS.transferCancel,
      t('Cancel a transfer: moves and voucher reversed', 'স্থানান্তর বাতিল: চলাচল ও ভাউচার বিপরীত'),
      MOVEMENT_ENTITIES.transfer,
    ),
    hook(
      WORKFLOW_HOOKS.adjustmentPost,
      t(
        'Post an approved adjustment: stock in or out, the adjustment voucher',
        'অনুমোদিত সমন্বয় পোস্ট: মজুদ যোগ বা বাদ, সমন্বয়ের ভাউচার',
      ),
      MOVEMENT_ENTITIES.adjustment,
    ),
    hook(
      WORKFLOW_HOOKS.adjustmentCancel,
      t('Cancel an adjustment: moves and voucher reversed', 'সমন্বয় বাতিল: চলাচল ও ভাউচার বিপরীত'),
      MOVEMENT_ENTITIES.adjustment,
    ),
    hook(
      WORKFLOW_HOOKS.countPost,
      t(
        'Post an approved count: the differences in and out',
        'অনুমোদিত গণনা পোস্ট: পার্থক্য যোগ ও বাদ',
      ),
      MOVEMENT_ENTITIES.count,
    ),
    hook(
      WORKFLOW_HOOKS.countCancel,
      t('Cancel a count: moves and voucher reversed', 'গণনা বাতিল: চলাচল ও ভাউচার বিপরীত'),
      MOVEMENT_ENTITIES.count,
    ),
  ],
  metadata: {
    entities: [...entities, ...movementEntities],
    forms: [...forms, ...movementForms],
    views: [...views, ...movementViews],
    workflows: [openingWorkflow, ...movementWorkflows],
    reports: stockReports,
    menus: [
      {
        key: 'inv',
        label: t('Inventory', 'মজুদ'),
        items: [
          {
            key: 'inv.items',
            label: t('Items', 'পণ্য'),
            icon: 'material',
            path: '/e/inventory/item',
          },
          {
            key: 'inv.warehouses',
            label: t('Warehouses & sites', 'গুদাম ও সাইট'),
            icon: 'warehouse',
            path: '/e/inventory/warehouse',
          },
          {
            key: 'inv.openings',
            label: t('Opening stock', 'প্রারম্ভিক মজুদ'),
            icon: 'history',
            path: '/e/inventory/stock_opening',
          },
          {
            key: 'inv.issues',
            label: t('Issues to projects', 'প্রকল্পে ইস্যু'),
            icon: 'construction',
            path: '/e/inventory/stock_issue',
          },
          {
            key: 'inv.transfers',
            label: t('Stock transfers', 'মজুদ স্থানান্তর'),
            icon: 'warehouse',
            path: '/e/inventory/stock_transfer',
          },
          {
            key: 'inv.adjustments',
            label: t('Stock adjustments', 'মজুদ সমন্বয়'),
            icon: 'edit',
            path: '/e/inventory/stock_adjustment',
          },
          {
            key: 'inv.counts',
            label: t('Stock counts', 'মজুদ গণনা'),
            icon: 'check',
            path: '/e/inventory/stock_count',
          },
          {
            key: 'inv.reports',
            label: t('Stock reports', 'মজুদের রিপোর্ট'),
            icon: 'report',
            path: '/inventory/reports',
          },
          {
            key: 'inv.categories',
            label: t('Item categories', 'পণ্যের শ্রেণি'),
            icon: 'filter',
            path: '/e/inventory/item_category',
          },
          {
            key: 'inv.uoms',
            label: t('Units of measure', 'পরিমাপের একক'),
            icon: 'settings',
            path: '/e/inventory/uom',
          },
        ],
        order: 340,
      },
    ],
  },
});
