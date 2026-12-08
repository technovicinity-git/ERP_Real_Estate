// inventory manifest (08-MODULES/purchase-inventory.md "Inventory", 04 §3.3, 09 §2.1). P6-01:
// units of measure, item categories, items with unit conversions, warehouses and project sites.
// P6-02: the stock ledger with weighted-average values and balances, opening stock (posting
// workflow), the stock balance and stock ledger reports and the item's stock card.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, openingWorkflow, views } from './metadata.js';
import { stockReports } from './metadata-reports.js';
import { OPENING_DOC_TYPE, OPENING_ENTITY, STOCK_MAPPINGS } from './opening-service.js';

const t = (en: string, bn: string) => ({ en, bn });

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
  ],
  accountMappings: [
    {
      key: STOCK_MAPPINGS.stock,
      label: t('Inventory (construction materials)', 'মজুদ (নির্মাণ সামগ্রী)'),
      accountType: 'asset',
    },
  ],
  components: [
    {
      key: 'inv.ItemStock',
      label: t('Stock by warehouse and recent movements', 'গুদাম অনুযায়ী মজুদ ও সাম্প্রতিক চলাচল'),
      entity: 'inventory.item',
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
  ],
  metadata: {
    entities,
    forms,
    views,
    workflows: [openingWorkflow],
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
