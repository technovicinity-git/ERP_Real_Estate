// purchase manifest (08-MODULES/purchase-inventory.md "Purchase", 04 §3.3, 09 §2.1). P6-03:
// requisitions from a warehouse or project site, suppliers' quotations, comparative statements
// and purchase orders — each approved through its workflow (orders by amount, settings) — with
// the purchase order print. Receipts, supplier bills and work orders come with P6-04 … P6-06.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, settings, views, workflows } from './metadata.js';
import { orderPrintTemplate, printTranslations } from './metadata-print.js';
import { DOC_TYPES, ENTITIES } from './purchase-service.js';

const t = (en: string, bn: string) => ({ en, bn });

const docType = (key: string, label: { en: string; bn: string }, prefix: string) => ({
  key,
  label,
  prefix,
  defaultFormat: '{PREFIX}-{FY}-{#####}',
  defaultReset: 'fiscal_yearly' as const,
});

const hook = (key: string, label: { en: string; bn: string }, entity: string) => ({
  key,
  label,
  entity,
});

export const manifest = defineModule({
  key: 'purchase',
  permissionPrefix: 'pur',
  label: t('Purchase', 'ক্রয়'),
  dependsOn: ['core_admin', 'accounting', 'inventory'],
  routePrefix: '/purchase',
  permissions: [
    ...entityPermissions('pur.requisition', t('purchase requisitions', 'ক্রয় চাহিদাপত্র'), [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...entityPermissions(
      'pur.quotation',
      t('supplier quotations', 'সরবরাহকারীর দরপত্র'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions('pur.comparison', t('comparative statements', 'তুলনামূলক বিবরণী'), [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...entityPermissions('pur.order', t('purchase orders', 'ক্রয়াদেশ'), [
      ...CRUD_ACTIONS,
      'approve',
      {
        action: 'approve_high',
        label: t('Approve high-value purchase orders', 'উচ্চ মূল্যের ক্রয়াদেশ অনুমোদন'),
        risk: 'high',
      },
    ]),
    ...menuPermissions([
      { key: 'pur.requisitions', label: t('Requisitions', 'চাহিদাপত্র') },
      { key: 'pur.quotations', label: t('Quotations', 'দরপত্র') },
      { key: 'pur.comparisons', label: t('Comparative statements', 'তুলনামূলক বিবরণী') },
      { key: 'pur.orders', label: t('Purchase orders', 'ক্রয়াদেশ') },
    ]),
  ],
  documentTypes: [
    docType(DOC_TYPES.requisition, t('Purchase requisition', 'ক্রয় চাহিদাপত্র'), 'PR'),
    docType(DOC_TYPES.quotation, t('Supplier quotation', 'সরবরাহকারীর দরপত্র'), 'SQ'),
    docType(DOC_TYPES.comparison, t('Comparative statement', 'তুলনামূলক বিবরণী'), 'CS'),
    docType(DOC_TYPES.order, t('Purchase order', 'ক্রয়াদেশ'), 'PO'),
  ],
  components: [
    {
      key: 'pur.RequisitionOrdering',
      label: t(
        'Ordered so far, quotations, the statement and orders of a requisition',
        'চাহিদাপত্রের অর্ডার, দরপত্র, তুলনামূলক বিবরণী ও ক্রয়াদেশ',
      ),
      entity: ENTITIES.requisition,
    },
    {
      key: 'pur.ComparativeStatement',
      label: t(
        'Suppliers’ offers side by side, the choice per line and making the orders',
        'সরবরাহকারীদের দর পাশাপাশি, লাইনভিত্তিক বাছাই ও ক্রয়াদেশ তৈরি',
      ),
      entity: ENTITIES.comparison,
    },
  ],
  hooks: [
    hook(
      WORKFLOW_HOOKS.requisitionApprove,
      t(
        'Requisition approved: open for quotations and orders',
        'চাহিদাপত্র অনুমোদিত: দরপত্র ও অর্ডারের জন্য উন্মুক্ত',
      ),
      ENTITIES.requisition,
    ),
    hook(
      WORKFLOW_HOOKS.requisitionCancel,
      t('Cancel a requisition nothing is ordered on', 'অর্ডারবিহীন চাহিদাপত্র বাতিল'),
      ENTITIES.requisition,
    ),
    hook(
      WORKFLOW_HOOKS.comparisonApprove,
      t(
        'Comparative statement approved: orders can be made',
        'তুলনামূলক বিবরণী অনুমোদিত: ক্রয়াদেশ তৈরি করা যাবে',
      ),
      ENTITIES.comparison,
    ),
    hook(
      WORKFLOW_HOOKS.comparisonCancel,
      t('Cancel a statement no order is made from', 'ক্রয়াদেশবিহীন বিবরণী বাতিল'),
      ENTITIES.comparison,
    ),
    hook(
      WORKFLOW_HOOKS.orderApprove,
      t(
        'Purchase order approved: takes the requisition quantities',
        'ক্রয়াদেশ অনুমোদিত: চাহিদাপত্রের পরিমাণ নেয়',
      ),
      ENTITIES.order,
    ),
    hook(
      WORKFLOW_HOOKS.orderCancel,
      t('Cancel a purchase order: gives the quantities back', 'ক্রয়াদেশ বাতিল: পরিমাণ ফেরত দেয়'),
      ENTITIES.order,
    ),
    hook(
      WORKFLOW_HOOKS.orderClose,
      t(
        'Short-close a purchase order: what was not delivered goes back',
        'ক্রয়াদেশ আংশিক বন্ধ: অসরবরাহকৃত পরিমাণ ফেরত',
      ),
      ENTITIES.order,
    ),
  ],
  metadata: {
    entities,
    forms,
    views,
    workflows,
    settings,
    printTemplates: [orderPrintTemplate],
    translations: printTranslations,
    menus: [
      {
        key: 'pur',
        label: t('Purchase', 'ক্রয়'),
        items: [
          {
            key: 'pur.requisitions',
            label: t('Requisitions', 'চাহিদাপত্র'),
            icon: 'material',
            path: '/e/purchase/requisition',
          },
          {
            key: 'pur.quotations',
            label: t('Quotations', 'দরপত্র'),
            icon: 'money-receipt',
            path: '/e/purchase/quotation',
          },
          {
            key: 'pur.comparisons',
            label: t('Comparative statements', 'তুলনামূলক বিবরণী'),
            icon: 'approval',
            path: '/e/purchase/comparison',
          },
          {
            key: 'pur.orders',
            label: t('Purchase orders', 'ক্রয়াদেশ'),
            icon: 'contract',
            path: '/e/purchase/order',
          },
        ],
        order: 330,
      },
    ],
  },
});
