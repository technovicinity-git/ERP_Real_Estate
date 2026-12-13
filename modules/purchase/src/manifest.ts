// purchase manifest (08-MODULES/purchase-inventory.md "Purchase", 04 §3.3, 09 §2.1). P6-03:
// requisitions from a warehouse or project site, suppliers' quotations, comparative statements
// and purchase orders — each approved through its workflow (orders by amount, settings) — with
// the purchase order print. P6-04: goods receipts into stock (Dr inventory, Cr GRN clearing) and
// supplier bills matched 2- or 3-way, approved (and for prices above the order, approved again),
// posting VAT input, VDS / TDS withheld and the supplier's payable. P6-06 (feature
// `purchase.work_orders`): contractors' work orders with a BOQ, advances to contractors and
// running bills with retention, security money and advance recovery, and releasing what is held.
// P6-07: reports — requisition status, order register, pending deliveries, price history and
// summary, contractor bill summary (feature `purchase.work_orders`) and materials received straight
// to projects — with the Purchase ▸ Reports index.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { WORKFLOW_HOOKS } from './hooks.js';
import { entities, forms, settings, views, workflows } from './metadata.js';
import { orderPrintTemplate, printTranslations } from './metadata-print.js';
import {
  receivingEntities,
  receivingForms,
  receivingSettings,
  receivingViews,
  receivingWorkflows,
} from './metadata-receiving.js';
import { purchaseReports, WORK_ORDER_REPORTS } from './metadata-reports.js';
import {
  RUNNING_BILL_PRINT,
  runningBillPrintTemplate,
  runningBillPrintTranslations,
  workOrderEntities,
  workOrderForms,
  workOrderSettings,
  workOrderViews,
  workOrderWorkflows,
} from './metadata-work-orders.js';
import { DOC_TYPES, ENTITIES } from './purchase-service.js';
import { PURCHASE_MAPPINGS } from './receipt-service.js';
import {
  WORK_DOC_TYPES,
  WORK_ENTITIES,
  WORK_MAPPINGS,
  WORK_SETTINGS,
} from './work-order-service.js';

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
  features: [
    {
      key: 'purchase.work_orders',
      label: t('Work orders and running bills', 'কার্যাদেশ ও চলতি বিল'),
      description: t(
        'Contractors’ work orders with a BOQ, advances, running bills with retention, security money and advance recovery, and releasing what is held.',
        'বিওকিউসহ ঠিকাদারের কার্যাদেশ, অগ্রিম, রিটেনশন, জামানত ও অগ্রিম সমন্বয়সহ চলতি বিল এবং জমা অর্থ ছাড়।',
      ),
      owns: {
        permissions: [
          'pur.work_order.*',
          'pur.contractor_advance.*',
          'pur.running_bill.*',
          'menu.pur.work_orders',
          'menu.pur.contractor_advances',
          'menu.pur.running_bills',
        ],
        documentTypes: [
          WORK_DOC_TYPES.workOrder,
          WORK_DOC_TYPES.advance,
          WORK_DOC_TYPES.runningBill,
        ],
        entities: Object.values(WORK_ENTITIES),
        forms: workOrderForms.map((f) => f.key),
        views: workOrderViews.map((v) => v.key),
        workflows: workOrderWorkflows.map((w) => w.key),
        menus: ['pur.work_orders', 'pur.contractor_advances', 'pur.running_bills'],
        printTemplates: [RUNNING_BILL_PRINT],
        reports: [...WORK_ORDER_REPORTS],
        routes: ['/purchase/work-orders*', '/purchase/running-bills*'],
        settings: [WORK_SETTINGS.overrun],
      },
    },
  ],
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
    ...entityPermissions('pur.grn', t('goods receipts', 'পণ্য গ্রহণ'), CRUD_ACTIONS),
    ...entityPermissions('pur.bill', t('supplier bills', 'সরবরাহকারীর বিল'), [
      ...CRUD_ACTIONS,
      'approve',
      {
        action: 'approve_variance',
        label: t(
          'Approve bills priced above the purchase order',
          'ক্রয়াদেশের চেয়ে বেশি দরের বিল অনুমোদন',
        ),
        risk: 'high',
      },
    ]),
    ...entityPermissions('pur.work_order', t('work orders', 'কার্যাদেশ'), [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...entityPermissions(
      'pur.contractor_advance',
      t('advances to contractors', 'ঠিকাদারকে অগ্রিম'),
      CRUD_ACTIONS,
    ),
    ...entityPermissions('pur.running_bill', t('running bills', 'চলতি বিল'), [
      ...CRUD_ACTIONS,
      'approve',
    ]),
    ...menuPermissions([
      { key: 'pur.requisitions', label: t('Requisitions', 'চাহিদাপত্র') },
      { key: 'pur.quotations', label: t('Quotations', 'দরপত্র') },
      { key: 'pur.comparisons', label: t('Comparative statements', 'তুলনামূলক বিবরণী') },
      { key: 'pur.orders', label: t('Purchase orders', 'ক্রয়াদেশ') },
      { key: 'pur.receipts', label: t('Goods receipts', 'পণ্য গ্রহণ') },
      { key: 'pur.bills', label: t('Supplier bills', 'সরবরাহকারীর বিল') },
      { key: 'pur.work_orders', label: t('Work orders', 'কার্যাদেশ') },
      { key: 'pur.contractor_advances', label: t('Contractor advances', 'ঠিকাদারকে অগ্রিম') },
      { key: 'pur.running_bills', label: t('Running bills', 'চলতি বিল') },
      { key: 'pur.reports', label: t('Purchase reports', 'ক্রয়ের রিপোর্ট') },
    ]),
  ],
  documentTypes: [
    docType(DOC_TYPES.requisition, t('Purchase requisition', 'ক্রয় চাহিদাপত্র'), 'PR'),
    docType(DOC_TYPES.quotation, t('Supplier quotation', 'সরবরাহকারীর দরপত্র'), 'SQ'),
    docType(DOC_TYPES.comparison, t('Comparative statement', 'তুলনামূলক বিবরণী'), 'CS'),
    docType(DOC_TYPES.order, t('Purchase order', 'ক্রয়াদেশ'), 'PO'),
    docType(DOC_TYPES.receipt, t('Goods receipt', 'পণ্য গ্রহণ'), 'GRN'),
    docType(DOC_TYPES.bill, t('Supplier bill', 'সরবরাহকারীর বিল'), 'PB'),
    docType(WORK_DOC_TYPES.workOrder, t('Work order', 'কার্যাদেশ'), 'WO'),
    docType(WORK_DOC_TYPES.advance, t('Contractor advance', 'ঠিকাদারকে অগ্রিম'), 'CA'),
    docType(WORK_DOC_TYPES.runningBill, t('Running bill', 'চলতি বিল'), 'RB'),
  ],
  accountMappings: [
    {
      key: PURCHASE_MAPPINGS.clearing,
      label: t(
        'Goods received, not yet billed (GRN clearing)',
        'গৃহীত পণ্য, বিল হয়নি (জিআরএন ক্লিয়ারিং)',
      ),
      accountType: 'liability',
    },
    {
      key: PURCHASE_MAPPINGS.expense,
      label: t(
        'Purchases charged to expense (non-stock items, services)',
        'খরচে লেখা ক্রয় (মজুদবিহীন পণ্য, সেবা)',
      ),
      accountType: 'expense',
    },
    {
      key: PURCHASE_MAPPINGS.variance,
      label: t('Purchase price difference', 'ক্রয়মূল্যের পার্থক্য'),
      accountType: 'expense',
    },
    {
      key: PURCHASE_MAPPINGS.vatInput,
      label: t('VAT paid on purchases (input VAT)', 'ক্রয়ে প্রদত্ত ভ্যাট (উপকরণ ভ্যাট)'),
      accountType: 'asset',
    },
    {
      key: PURCHASE_MAPPINGS.vds,
      label: t('VAT deducted at source (VDS) payable', 'উৎসে কর্তিত ভ্যাট (ভিডিএস) প্রদেয়'),
      accountType: 'liability',
    },
    {
      key: PURCHASE_MAPPINGS.tds,
      label: t('Tax deducted at source (TDS) payable', 'উৎসে কর্তিত কর (টিডিএস) প্রদেয়'),
      accountType: 'liability',
    },
    {
      key: PURCHASE_MAPPINGS.supplierPayable,
      label: t('Supplier payables', 'সরবরাহকারীর পাওনা'),
      accountType: 'liability',
    },
    {
      key: PURCHASE_MAPPINGS.contractorPayable,
      label: t('Contractor payables', 'ঠিকাদারের পাওনা'),
      accountType: 'liability',
    },
    {
      key: WORK_MAPPINGS.retention,
      label: t('Retention money payable', 'রিটেনশন অর্থ প্রদেয়'),
      accountType: 'liability',
    },
    {
      key: WORK_MAPPINGS.security,
      label: t('Contractor security money held', 'ঠিকাদারের জামানত'),
      accountType: 'liability',
    },
    {
      key: WORK_MAPPINGS.advance,
      label: t('Advance to contractors', 'ঠিকাদারকে অগ্রিম'),
      accountType: 'asset',
    },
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
    {
      key: 'pur.OrderReceiving',
      label: t(
        'Received and billed per line, the order’s receipts and bills, receiving and billing',
        'লাইনভিত্তিক গৃহীত ও বিলকৃত, ক্রয়াদেশের গ্রহণ ও বিল',
      ),
      entity: ENTITIES.order,
    },
    {
      key: 'pur.BillMatch',
      label: t(
        'The bill matched to the order and receipts, and the journal it posts',
        'ক্রয়াদেশ ও গ্রহণের সাথে বিলের মিল এবং এর হিসাব-এন্ট্রি',
      ),
      entity: ENTITIES.bill,
    },
    {
      key: 'pur.WorkOrderProgress',
      label: t(
        'BOQ billed to date, advances, retention and security held, bills and advances',
        'এ পর্যন্ত বিলকৃত বিওকিউ, অগ্রিম, জমা রিটেনশন ও জামানত, বিল ও অগ্রিম',
      ),
      entity: WORK_ENTITIES.workOrder,
    },
    {
      key: 'pur.RunningBillMeasure',
      label: t(
        'The work measured, deductions and the journal a running bill posts',
        'পরিমাপকৃত কাজ, কর্তন এবং চলতি বিলের হিসাব-এন্ট্রি',
      ),
      entity: WORK_ENTITIES.runningBill,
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
    hook(
      WORKFLOW_HOOKS.receiptPost,
      t(
        'Goods receipt posted: stock in, Dr inventory / Cr GRN clearing',
        'পণ্য গ্রহণ পোস্ট: মজুদে যোগ, ডেবিট মজুদ / ক্রেডিট জিআরএন ক্লিয়ারিং',
      ),
      ENTITIES.receipt,
    ),
    hook(
      WORKFLOW_HOOKS.receiptCancel,
      t('Cancel a goods receipt: reverses stock and voucher', 'পণ্য গ্রহণ বাতিল: মজুদ ও ভাউচার উল্টায়'),
      ENTITIES.receipt,
    ),
    hook(
      WORKFLOW_HOOKS.billPost,
      t(
        'Supplier bill approved: posts VAT, VDS, TDS and the payable',
        'সরবরাহকারীর বিল অনুমোদিত: ভ্যাট, ভিডিএস, টিডিএস ও প্রদেয় পোস্ট',
      ),
      ENTITIES.bill,
    ),
    hook(
      WORKFLOW_HOOKS.billCancel,
      t('Cancel a supplier bill: reverses its voucher', 'সরবরাহকারীর বিল বাতিল: ভাউচার উল্টায়'),
      ENTITIES.bill,
    ),
    hook(
      WORKFLOW_HOOKS.workOrderApprove,
      t(
        'Work order approved: open for bills and advances',
        'কার্যাদেশ অনুমোদিত: বিল ও অগ্রিমের জন্য উন্মুক্ত',
      ),
      WORK_ENTITIES.workOrder,
    ),
    hook(
      WORKFLOW_HOOKS.workOrderComplete,
      t('Work completed: no running bill open', 'কাজ সম্পন্ন: কোনো চলতি বিল খোলা নেই'),
      WORK_ENTITIES.workOrder,
    ),
    hook(
      WORKFLOW_HOOKS.workOrderRelease,
      t(
        'Release retention and security money to the contractor’s payable',
        'রিটেনশন ও জামানত ঠিকাদারের প্রাপ্যে ছাড়',
      ),
      WORK_ENTITIES.workOrder,
    ),
    hook(
      WORKFLOW_HOOKS.workOrderCancel,
      t('Cancel a work order with nothing billed or advanced', 'বিল বা অগ্রিমবিহীন কার্যাদেশ বাতিল'),
      WORK_ENTITIES.workOrder,
    ),
    hook(
      WORKFLOW_HOOKS.advancePost,
      t(
        'Advance paid: Dr advance to contractors / Cr cash or bank',
        'অগ্রিম প্রদান: ডেবিট ঠিকাদারকে অগ্রিম / ক্রেডিট নগদ বা ব্যাংক',
      ),
      WORK_ENTITIES.advance,
    ),
    hook(
      WORKFLOW_HOOKS.advanceCancel,
      t('Cancel an advance not yet recovered: reverses it', 'অসমন্বিত অগ্রিম বাতিল: উল্টায়'),
      WORK_ENTITIES.advance,
    ),
    hook(
      WORKFLOW_HOOKS.runningBillPost,
      t(
        'Running bill approved: Dr project WIP, Cr retention, security, advance, VDS, TDS and the payable',
        'চলতি বিল অনুমোদিত: ডেবিট চলমান কাজ, ক্রেডিট রিটেনশন, জামানত, অগ্রিম, ভিডিএস, টিডিএস ও প্রদেয়',
      ),
      WORK_ENTITIES.runningBill,
    ),
    hook(
      WORKFLOW_HOOKS.runningBillCancel,
      t('Cancel the latest running bill: reverses it', 'সর্বশেষ চলতি বিল বাতিল: উল্টায়'),
      WORK_ENTITIES.runningBill,
    ),
  ],
  metadata: {
    entities: [...entities, ...receivingEntities, ...workOrderEntities],
    forms: [...forms, ...receivingForms, ...workOrderForms],
    views: [...views, ...receivingViews, ...workOrderViews],
    workflows: [...workflows, ...receivingWorkflows, ...workOrderWorkflows],
    settings: [...settings, ...receivingSettings, ...workOrderSettings],
    printTemplates: [orderPrintTemplate, runningBillPrintTemplate],
    translations: [...printTranslations, ...runningBillPrintTranslations],
    reports: purchaseReports,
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
          {
            key: 'pur.receipts',
            label: t('Goods receipts', 'পণ্য গ্রহণ'),
            icon: 'warehouse',
            path: '/e/purchase/grn',
          },
          {
            key: 'pur.bills',
            label: t('Supplier bills', 'সরবরাহকারীর বিল'),
            icon: 'cash',
            path: '/e/purchase/bill',
          },
          {
            key: 'pur.work_orders',
            label: t('Work orders', 'কার্যাদেশ'),
            icon: 'construction',
            path: '/e/purchase/work_order',
          },
          {
            key: 'pur.contractor_advances',
            label: t('Contractor advances', 'ঠিকাদারকে অগ্রিম'),
            icon: 'cheque',
            path: '/e/purchase/contractor_advance',
          },
          {
            key: 'pur.running_bills',
            label: t('Running bills', 'চলতি বিল'),
            icon: 'installment',
            path: '/e/purchase/running_bill',
          },
          {
            key: 'pur.reports',
            label: t('Purchase reports', 'ক্রয়ের রিপোর্ট'),
            icon: 'report',
            path: '/purchase/reports',
          },
        ],
        order: 330,
      },
    ],
  },
});
