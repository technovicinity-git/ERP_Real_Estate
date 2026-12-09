// Sales reports (08-MODULES/sales-general.md "Reports", P7-06). Each reads a vendor view of
// migration 0000 (`rpt_sal_*`); rows are limited by the grant of the invoice (`sal.invoice.read`).
// Access to each report is `report.<key>`. The customer's ledger in the books is accounting's
// party ledger; the customer statement (Sales ▸ Customer statement) is built from sales documents.
import type { ReportDefinitionInput } from '@nexus/core-metadata';

const t = (en: string, bn: string) => ({ en, bn });
type Column = ReportDefinitionInput['columns'][number];
type Text = { en: string; bn: string };
const col = (key: string, label: Text, extra: Partial<Column> = {}) => ({
  key,
  expr: key,
  label,
  ...extra,
});
const num = (key: string, label: Text) => col(key, label, { format: 'number' as const });
const money = (key: string, label: Text) =>
  col(key, label, { format: 'money' as const, aggregate: 'sum' as const });
const date = (key: string, label: Text) => col(key, label, { format: 'date' as const });
const view = (sqlView: string) => ({ sqlView, scope: { permission: 'sal.invoice.read' } });
const dateRange = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];
const between = (field: string) => [
  { field, op: 'gte' as const, param: 'from' },
  { field, op: 'lte' as const, param: 'to' },
];
const customerParam = {
  key: 'customer',
  type: 'lookup' as const,
  label: t('Customer', 'গ্রাহক'),
  lookupEntity: 'core_admin.party',
};
const eq = (field: string, param: string) => ({ field, op: 'eq' as const, param });

const CATEGORY = 'sales';
const DOC_NO = t('Document no.', 'নথি নং');
const CUSTOMER = t('Customer', 'গ্রাহক');
const DOC_TYPE = t('Type', 'ধরন');

export const salesReports: ReportDefinitionInput[] = [
  {
    key: 'sal.register',
    label: t('Sales register', 'বিক্রয় রেজিস্টার'),
    description: t(
      'Posted sales invoices in the period, and credit notes as negative rows: value before VAT, VAT, total, what has been received and is outstanding, and the margin over the cost of goods.',
      'সময়কালের পোস্টকৃত বিক্রয় চালান এবং ঋণাত্মক সারিতে ক্রেডিট নোট: ভ্যাট ছাড়া মূল্য, ভ্যাট, মোট, প্রাপ্ত ও বকেয়া এবং পণ্যের ক্রয়মূল্যের ওপর মার্জিন।',
    ),
    category: CATEGORY,
    source: view('rpt_sal_register'),
    columns: [
      date('doc_date', t('Date', 'তারিখ')),
      col('doc_type', DOC_TYPE),
      col('doc_no', DOC_NO),
      col('customer_name', CUSTOMER),
      col('reference', t('Reference', 'রেফারেন্স')),
      money('taxable_total', t('Before VAT', 'ভ্যাটের আগে')),
      money('vat_total', t('VAT', 'ভ্যাট')),
      money('total', t('Total', 'মোট')),
      money('received', t('Received', 'প্রাপ্ত')),
      money('outstanding', t('Outstanding', 'বকেয়া')),
      money('margin', t('Margin', 'মার্জিন')),
    ],
    params: [...dateRange, customerParam],
    filters: [...between('doc_date'), eq('customer_id', 'customer')],
    orderBy: [
      { expr: 'doc_date', dir: 'asc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'sal.receivables_aging',
    label: t('Receivables aging', 'প্রাপ্য বয়সভিত্তিক বিশ্লেষণ'),
    description: t(
      'Posted invoices still owing something today, by how long they are past their due date: not yet due, 1–30, 31–60, 61–90 and over 90 days.',
      'আজ পর্যন্ত বকেয়া পোস্টকৃত চালান, শেষ তারিখ পেরোনোর সময় অনুযায়ী: মেয়াদ বাকি, ১–৩০, ৩১–৬০, ৬১–৯০ ও ৯০ দিনের বেশি।',
    ),
    category: CATEGORY,
    source: view('rpt_sal_aging'),
    columns: [
      col('customer_name', CUSTOMER),
      col('doc_no', DOC_NO),
      date('invoice_date', t('Invoice date', 'চালানের তারিখ')),
      date('due_date', t('Due date', 'শেষ তারিখ')),
      num('days_overdue', t('Days overdue', 'মেয়াদোত্তীর্ণ দিন')),
      money('total', t('Total', 'মোট')),
      money('not_due', t('Not yet due', 'মেয়াদ বাকি')),
      money('d1_30', t('1–30 days', '১–৩০ দিন')),
      money('d31_60', t('31–60 days', '৩১–৬০ দিন')),
      money('d61_90', t('61–90 days', '৬১–৯০ দিন')),
      money('over_90', t('Over 90 days', '৯০ দিনের বেশি')),
      money('outstanding', t('Outstanding', 'বকেয়া')),
    ],
    params: [customerParam],
    filters: [eq('customer_id', 'customer')],
    orderBy: [
      { expr: 'customer_name', dir: 'asc' },
      { expr: 'due_date', dir: 'asc' },
    ],
  },
  {
    key: 'sal.vat_output',
    label: t('VAT output summary', 'উৎপাদ কর (আউটপুট ভ্যাট) সারাংশ'),
    description: t(
      'VAT charged on sales in the period, line by line with the customer’s BIN, less credit notes — the basis of the sales side of the VAT return.',
      'সময়কালে বিক্রয়ে আরোপিত ভ্যাট, গ্রাহকের বিআইএনসহ লাইন অনুযায়ী, ক্রেডিট নোট বাদে — ভ্যাট রিটার্নের বিক্রয় অংশের ভিত্তি।',
    ),
    category: CATEGORY,
    source: view('rpt_sal_vat_output'),
    columns: [
      date('doc_date', t('Date', 'তারিখ')),
      col('doc_type', DOC_TYPE),
      col('doc_no', DOC_NO),
      col('customer_name', CUSTOMER),
      col('customer_bin', t('Customer BIN', 'গ্রাহকের বিআইএন')),
      col('description', t('Item / service', 'পণ্য / সেবা')),
      num('vat_pct', t('VAT %', 'ভ্যাট %')),
      money('taxable', t('Value before VAT', 'ভ্যাট ছাড়া মূল্য')),
      money('vat', t('VAT', 'ভ্যাট')),
    ],
    params: [...dateRange, customerParam],
    filters: [...between('doc_date'), eq('customer_id', 'customer')],
    orderBy: [
      { expr: 'doc_date', dir: 'asc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
];
