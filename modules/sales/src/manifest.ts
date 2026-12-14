// sales manifest (08-MODULES/sales-general.md, 04 §3.3, 09 §2.1; P7-06): non-property revenue —
// price lists, sales invoices for goods and services with discount and VAT (stock items leave
// the warehouse at the average cost), credit notes against an invoice with approval, customer
// receipts with VDS / AIT deducted and allocated to invoices, the customer statement with aging,
// the invoice and money receipt prints and the sales reports (register, receivables aging, VAT
// output). Feature `sales.quotations`: quotations that become invoices.
import {
  CRUD_ACTIONS,
  defineModule,
  entityPermissions,
  menuPermissions,
} from '@nexus/core-metadata';

import { DOC_TYPES, ENTITIES, SALES_MAPPINGS } from './common.js';
import { WORKFLOW_HOOKS } from './hooks.js';
import {
  entities,
  forms,
  QUOTATION_ENTITIES,
  quotationForms,
  quotationViews,
  quotationWorkflow,
  settings,
  views,
  workflows,
} from './metadata.js';
import { invoicePrintTemplate, printTranslations, receiptPrintTemplate } from './metadata-print.js';
import { salesReports } from './metadata-reports.js';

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

const allocate = (what: { en: string; bn: string }) => ({
  action: 'allocate',
  label: t(`Allocate ${what.en} to invoices`, `${what.bn} চালানে সমন্বয়`),
  risk: 'medium' as const,
});

export const manifest = defineModule({
  key: 'sales',
  permissionPrefix: 'sal',
  label: t('Sales', 'বিক্রয়'),
  dependsOn: ['core_admin', 'accounting', 'inventory'],
  routePrefix: '/sales',
  features: [
    {
      key: 'sales.quotations',
      label: t('Sales quotations', 'বিক্রয় কোটেশন'),
      description: t(
        'Quotations to customers, sent, accepted or rejected; an accepted quotation becomes an invoice.',
        'গ্রাহকদের কোটেশন — পাঠানো, গৃহীত বা প্রত্যাখ্যাত; গৃহীত কোটেশন চালানে পরিণত হয়।',
      ),
      owns: {
        permissions: ['sal.quotation.*', 'menu.sal.quotations'],
        documentTypes: [DOC_TYPES.quotation],
        entities: QUOTATION_ENTITIES,
        forms: quotationForms.map((f) => f.key),
        views: quotationViews.map((v) => v.key),
        workflows: [quotationWorkflow.key],
        fieldGroups: { [ENTITIES.invoice]: ['quotations'] },
        menus: ['sal.quotations'],
      },
    },
  ],
  permissions: [
    ...entityPermissions('sal.price_list', t('price lists', 'মূল্য তালিকা'), CRUD_ACTIONS),
    ...entityPermissions('sal.quotation', t('sales quotations', 'বিক্রয় কোটেশন'), CRUD_ACTIONS),
    ...entityPermissions('sal.invoice', t('sales invoices', 'বিক্রয় চালান'), CRUD_ACTIONS),
    ...entityPermissions('sal.credit_note', t('credit notes', 'ক্রেডিট নোট'), [
      ...CRUD_ACTIONS,
      'approve',
      allocate(t('credit notes', 'ক্রেডিট নোট')),
    ]),
    ...entityPermissions('sal.receipt', t('customer receipts', 'গ্রাহকের প্রাপ্তি'), [
      ...CRUD_ACTIONS,
      allocate(t('receipts', 'প্রাপ্তি')),
    ]),
    ...entityPermissions('sal.statement', t('customer statements', 'গ্রাহকের বিবরণী'), [
      'read',
      'print',
    ]),
    ...menuPermissions([
      { key: 'sal.invoices', label: t('Sales invoices', 'বিক্রয় চালান') },
      { key: 'sal.receipts', label: t('Customer receipts', 'গ্রাহকের প্রাপ্তি') },
      { key: 'sal.credit_notes', label: t('Credit notes', 'ক্রেডিট নোট') },
      { key: 'sal.quotations', label: t('Quotations', 'কোটেশন') },
      { key: 'sal.price_lists', label: t('Price lists', 'মূল্য তালিকা') },
      { key: 'sal.statement', label: t('Customer statement', 'গ্রাহকের বিবরণী') },
      { key: 'sal.reports', label: t('Sales reports', 'বিক্রয়ের রিপোর্ট') },
    ]),
  ],
  documentTypes: [
    docType(DOC_TYPES.quotation, t('Sales quotation', 'বিক্রয় কোটেশন'), 'QT'),
    docType(DOC_TYPES.invoice, t('Sales invoice', 'বিক্রয় চালান'), 'INV'),
    docType(DOC_TYPES.creditNote, t('Sales credit note', 'বিক্রয় ক্রেডিট নোট'), 'SCN'),
    docType(DOC_TYPES.receipt, t('Customer receipt', 'গ্রাহকের প্রাপ্তি'), 'SR'),
  ],
  accountMappings: [
    {
      key: SALES_MAPPINGS.receivable,
      label: t('Customer receivables (sales)', 'গ্রাহকের কাছে প্রাপ্য (বিক্রয়)'),
      accountType: 'asset',
    },
    {
      key: SALES_MAPPINGS.revenue,
      label: t('Sales of goods and services', 'পণ্য ও সেবা বিক্রয়'),
      accountType: 'income',
    },
    {
      key: SALES_MAPPINGS.vatOutput,
      label: t('VAT charged on sales (output VAT)', 'বিক্রয়ে আরোপিত ভ্যাট (উৎপাদ কর)'),
      accountType: 'liability',
    },
    {
      key: SALES_MAPPINGS.cogs,
      label: t('Cost of goods sold', 'বিক্রীত পণ্যের ক্রয়মূল্য'),
      accountType: 'expense',
    },
    {
      key: SALES_MAPPINGS.vdsReceivable,
      label: t('VAT deducted at source by customers (VDS)', 'গ্রাহক কর্তৃক উৎসে কর্তিত ভ্যাট (ভিডিএস)'),
      accountType: 'asset',
    },
    {
      key: SALES_MAPPINGS.aitReceivable,
      label: t('Income tax deducted by customers (AIT)', 'গ্রাহক কর্তৃক কর্তিত আয়কর (এআইটি)'),
      accountType: 'asset',
    },
  ],
  components: [
    {
      key: 'sal.InvoiceSettlement',
      label: t(
        'Receipts and credit notes applied, what is outstanding and the journal',
        'সমন্বিত প্রাপ্তি ও ক্রেডিট নোট, বকেয়া এবং হিসাব-এন্ট্রি',
      ),
      entity: ENTITIES.invoice,
    },
    {
      key: 'sal.ReceiptAllocation',
      label: t(
        'Invoices the receipt settles, allocating what is left and the journal',
        'প্রাপ্তি যে চালান নিষ্পত্তি করে, অবশিষ্ট সমন্বয় ও হিসাব-এন্ট্রি',
      ),
      entity: ENTITIES.receipt,
    },
    {
      key: 'sal.CreditAllocation',
      label: t(
        'Invoices the credit note is applied to, applying the rest and the journal',
        'ক্রেডিট নোট যে চালানে সমন্বিত, অবশিষ্ট সমন্বয় ও হিসাব-এন্ট্রি',
      ),
      entity: ENTITIES.creditNote,
    },
  ],
  hooks: [
    hook(
      WORKFLOW_HOOKS.quotationInvoice,
      t('Accepted quotation: makes a draft invoice', 'গৃহীত কোটেশন: খসড়া চালান তৈরি'),
      ENTITIES.quotation,
    ),
    hook(
      WORKFLOW_HOOKS.invoicePost,
      t(
        'Invoice posted: stock out at average cost, Dr customer / Cr sales and VAT output',
        'চালান পোস্ট: গড় মূল্যে মজুদ বের, ডেবিট গ্রাহক / ক্রেডিট বিক্রয় ও উৎপাদ কর',
      ),
      ENTITIES.invoice,
    ),
    hook(
      WORKFLOW_HOOKS.invoiceCancel,
      t(
        'Cancel an invoice nothing is applied to: reverses voucher and stock',
        'সমন্বয়বিহীন চালান বাতিল: ভাউচার ও মজুদ উল্টায়',
      ),
      ENTITIES.invoice,
    ),
    hook(
      WORKFLOW_HOOKS.creditNotePost,
      t(
        'Credit note approved: Dr sales and VAT / Cr customer, goods back to stock',
        'ক্রেডিট নোট অনুমোদিত: ডেবিট বিক্রয় ও ভ্যাট / ক্রেডিট গ্রাহক, পণ্য মজুদে ফেরত',
      ),
      ENTITIES.creditNote,
    ),
    hook(
      WORKFLOW_HOOKS.creditNoteCancel,
      t('Cancel a credit note: reverses it', 'ক্রেডিট নোট বাতিল: উল্টায়'),
      ENTITIES.creditNote,
    ),
    hook(
      WORKFLOW_HOOKS.receiptPost,
      t(
        'Receipt posted: Dr cash / bank, VDS and AIT / Cr customer; allocated to invoices',
        'প্রাপ্তি পোস্ট: ডেবিট নগদ / ব্যাংক, ভিডিএস ও এআইটি / ক্রেডিট গ্রাহক; চালানে সমন্বয়',
      ),
      ENTITIES.receipt,
    ),
    hook(
      WORKFLOW_HOOKS.receiptCancel,
      t('Cancel a receipt: reverses it, invoices reopen', 'প্রাপ্তি বাতিল: উল্টায়, চালান আবার খোলে'),
      ENTITIES.receipt,
    ),
  ],
  metadata: {
    entities,
    forms: [...forms, ...quotationForms],
    views: [...views, ...quotationViews],
    workflows,
    settings,
    printTemplates: [invoicePrintTemplate, receiptPrintTemplate],
    translations: printTranslations,
    reports: salesReports,
    menus: [
      {
        key: 'sal',
        label: t('Sales', 'বিক্রয়'),
        items: [
          {
            key: 'sal.invoices',
            label: t('Sales invoices', 'বিক্রয় চালান'),
            icon: 'money-receipt',
            path: '/e/sales/invoice',
          },
          {
            key: 'sal.receipts',
            label: t('Customer receipts', 'গ্রাহকের প্রাপ্তি'),
            icon: 'cash',
            path: '/e/sales/receipt',
          },
          {
            key: 'sal.credit_notes',
            label: t('Credit notes', 'ক্রেডিট নোট'),
            icon: 'history',
            path: '/e/sales/credit_note',
          },
          {
            key: 'sal.quotations',
            label: t('Quotations', 'কোটেশন'),
            icon: 'contract',
            path: '/e/sales/quotation',
          },
          {
            key: 'sal.price_lists',
            label: t('Price lists', 'মূল্য তালিকা'),
            icon: 'filter',
            path: '/e/sales/price_list',
          },
          {
            key: 'sal.statement',
            label: t('Customer statement', 'গ্রাহকের বিবরণী'),
            icon: 'report',
            path: '/sales/statement',
          },
          {
            key: 'sal.reports',
            label: t('Sales reports', 'বিক্রয়ের রিপোর্ট'),
            icon: 'report',
            path: '/sales/reports',
          },
        ],
        order: 310,
      },
    ],
  },
});
