// Purchase reports (08-MODULES/purchase-inventory.md "Purchase ▸ Reports", P6-07). Each reads a
// vendor view of migration 0003 (`rpt_pur_*`); its rows are limited by the grant of the document
// it reports on (requisitions `pur.requisition.read`, orders and bills `pur.order.read`, work orders
// `pur.work_order.read`, receipts `pur.grn.read`). Access to each report is `report.<key>`. The
// supplier ledger is accounting's party ledger (Accounting ▸ Reports), not repeated here.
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
const view = (sqlView: string, permission: string) => ({ sqlView, scope: { permission } });
const dateRange = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];
const between = (field: string) => [
  { field, op: 'gte' as const, param: 'from' },
  { field, op: 'lte' as const, param: 'to' },
];
const lookup = (key: string, label: Text, lookupEntity: string) => ({
  key,
  type: 'lookup' as const,
  label,
  lookupEntity,
});
const supplierParam = lookup('supplier', t('Supplier', 'সরবরাহকারী'), 'core_admin.party');
const itemParam = lookup('item', t('Item', 'পণ্য'), 'inventory.item');
const warehouseParam = lookup(
  'warehouse',
  t('Warehouse or site', 'গুদাম বা সাইট'),
  'inventory.warehouse',
);
const projectParam = lookup(
  'project',
  t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'),
  'core_admin.cost_center',
);
const eq = (field: string, param: string) => ({ field, op: 'eq' as const, param });

const CATEGORY = 'purchase';
const DOC_NO = t('Document no.', 'নথি নং');
const STATUS = t('Status', 'অবস্থা');
const ITEM_CODE = t('Item code', 'পণ্যের কোড');
const ITEM = t('Item', 'পণ্য');
const UNIT = t('Unit', 'একক');
const SUPPLIER = t('Supplier', 'সরবরাহকারী');

/** The reports owned by feature `purchase.work_orders`. */
export const WORK_ORDER_REPORTS = ['pur.contractor_bills'] as const;

export const purchaseReports: ReportDefinitionInput[] = [
  {
    key: 'pur.requisition_status',
    label: t('Requisition status', 'চাহিদাপত্রের অবস্থা'),
    description: t(
      'Each line of the submitted requisitions: what was asked for, ordered on approved purchase orders, still to order and received so far — in the item’s base unit.',
      'জমাকৃত চাহিদাপত্রের প্রতিটি লাইন: যা চাওয়া হয়েছে, অনুমোদিত ক্রয়াদেশে অর্ডারকৃত, অর্ডার বাকি ও এ পর্যন্ত গৃহীত — পণ্যের মূল এককে।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_requisition_status', 'pur.requisition.read'),
    columns: [
      date('requisition_date', t('Date', 'তারিখ')),
      col('doc_no', DOC_NO),
      col('warehouse_code', t('For', 'যার জন্য')),
      date('required_by', t('Required by', 'প্রয়োজনের তারিখ')),
      col('status', STATUS),
      col('item_code', ITEM_CODE),
      col('item_name', ITEM),
      col('uom', UNIT),
      num('requested_qty', t('Requested', 'চাওয়া')),
      num('ordered_qty', t('Ordered', 'অর্ডারকৃত')),
      num('to_order_qty', t('To order', 'অর্ডার বাকি')),
      num('received_qty', t('Received', 'গৃহীত')),
    ],
    params: [...dateRange, warehouseParam, itemParam],
    filters: [
      ...between('requisition_date'),
      eq('warehouse_id', 'warehouse'),
      eq('item_id', 'item'),
    ],
    orderBy: [
      { expr: 'requisition_date', dir: 'desc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'pur.order_register',
    label: t('Purchase order register', 'ক্রয়াদেশ রেজিস্টার'),
    description: t(
      'Purchase orders in the period (drafts left out) with their amounts, what has been received and billed, and the receiving and billing progress.',
      'সময়কালের ক্রয়াদেশ (খসড়া বাদে): অঙ্ক, যা গৃহীত ও বিলকৃত হয়েছে এবং গ্রহণ ও বিলের অগ্রগতি।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_order_register', 'pur.order.read'),
    columns: [
      date('order_date', t('Date', 'তারিখ')),
      col('doc_no', DOC_NO),
      col('supplier_name', SUPPLIER),
      col('warehouse_code', t('Deliver to', 'সরবরাহের স্থান')),
      col('status', STATUS),
      col('receipt_status', t('Receiving', 'গ্রহণ')),
      col('bill_status', t('Billing', 'বিল')),
      money('subtotal', t('Before VAT', 'ভ্যাটের আগে')),
      money('vat_total', t('VAT', 'ভ্যাট')),
      money('total', t('Total', 'মোট')),
      money('received_value', t('Received value', 'গৃহীত মূল্য')),
      money('billed_total', t('Billed', 'বিলকৃত')),
    ],
    params: [...dateRange, supplierParam, warehouseParam],
    filters: [
      ...between('order_date'),
      eq('supplier_id', 'supplier'),
      eq('warehouse_id', 'warehouse'),
    ],
    orderBy: [
      { expr: 'order_date', dir: 'desc' },
      { expr: 'doc_no', dir: 'desc' },
    ],
  },
  {
    key: 'pur.pending_deliveries',
    label: t('Pending deliveries', 'বাকি সরবরাহ'),
    description: t(
      'Lines of approved purchase orders not yet fully received (services left out): ordered, received and still to come in the base unit, with the due date — the line’s delivery date, else the order’s expected date — and the days overdue.',
      'অনুমোদিত ক্রয়াদেশের যেসব লাইন পুরো গৃহীত হয়নি (সেবা বাদে): মূল এককে অর্ডারকৃত, গৃহীত ও বাকি, নির্ধারিত তারিখ — লাইনের সরবরাহ তারিখ, না থাকলে ক্রয়াদেশের প্রত্যাশিত তারিখ — ও বিলম্বের দিন।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_pending_deliveries', 'pur.order.read'),
    columns: [
      date('due_date', t('Due', 'নির্ধারিত তারিখ')),
      col('doc_no', DOC_NO),
      col('supplier_name', SUPPLIER),
      col('warehouse_code', t('Deliver to', 'সরবরাহের স্থান')),
      col('item_code', ITEM_CODE),
      col('item_name', ITEM),
      col('uom', UNIT),
      num('ordered_qty', t('Ordered', 'অর্ডারকৃত')),
      num('received_qty', t('Received', 'গৃহীত')),
      num('pending_qty', t('Still to come', 'বাকি')),
      col('days_overdue', t('Days overdue', 'বিলম্ব (দিন)'), { format: 'number' }),
      col('overdue', t('Overdue lines', 'বিলম্বিত লাইন'), { format: 'number', aggregate: 'sum' }),
    ],
    params: [supplierParam, warehouseParam, itemParam],
    filters: [
      eq('supplier_id', 'supplier'),
      eq('warehouse_id', 'warehouse'),
      eq('item_id', 'item'),
    ],
    orderBy: [
      { expr: 'due_date', dir: 'asc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'pur.price_history',
    label: t('Price history by item', 'পণ্যভিত্তিক দরের ইতিহাস'),
    description: t(
      'The prices an item was ordered (approved orders) and billed (posted bills) at, newest first, per base unit, net of discount and before VAT; the footer gives the simple average.',
      'একটি পণ্য যে দরে অর্ডার (অনুমোদিত ক্রয়াদেশ) ও বিল (পোস্টকৃত বিল) হয়েছে, নতুনটি আগে, মূল এককপ্রতি, ছাড় বাদে ও ভ্যাটের আগে; নিচে সাধারণ গড়।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_price_history', 'pur.order.read'),
    columns: [
      date('price_date', t('Date', 'তারিখ')),
      col('source', t('From', 'উৎস')),
      col('doc_no', DOC_NO),
      col('supplier_name', SUPPLIER),
      col('item_code', ITEM_CODE),
      col('item_name', ITEM),
      col('uom', UNIT),
      num('qty', t('Quantity', 'পরিমাণ')),
      col('rate', t('Rate', 'দর'), { format: 'number', aggregate: 'avg' }),
    ],
    params: [itemParam, supplierParam, ...dateRange],
    filters: [eq('item_id', 'item'), eq('supplier_id', 'supplier'), ...between('price_date')],
    orderBy: [
      { expr: 'price_date', dir: 'desc' },
      { expr: 'doc_no', dir: 'desc' },
    ],
  },
  {
    key: 'pur.price_summary',
    label: t('Price summary by item', 'পণ্যভিত্তিক দরের সারসংক্ষেপ'),
    description: t(
      'Per item and supplier in the period: the lowest, average and highest price ordered or billed (per base unit, net of discount, before VAT), how many times, and the last date.',
      'সময়কালে পণ্য ও সরবরাহকারী অনুযায়ী: অর্ডার বা বিলের সর্বনিম্ন, গড় ও সর্বোচ্চ দর (মূল এককপ্রতি, ছাড় বাদে, ভ্যাটের আগে), কতবার এবং সর্বশেষ তারিখ।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_price_history', 'pur.order.read'),
    columns: [
      col('item_code', ITEM_CODE),
      col('item_name', ITEM),
      col('uom', UNIT),
      col('supplier_name', SUPPLIER),
      col('lowest', t('Lowest', 'সর্বনিম্ন'), { expr: 'min(rate)', format: 'number' }),
      col('average', t('Average', 'গড়'), { expr: 'avg(rate)', format: 'number' }),
      col('highest', t('Highest', 'সর্বোচ্চ'), { expr: 'max(rate)', format: 'number' }),
      col('times', t('Times', 'বার'), { expr: 'count(*)', format: 'number' }),
      col('last_date', t('Last', 'সর্বশেষ'), { expr: 'max(price_date)', format: 'date' }),
    ],
    params: [itemParam, supplierParam, ...dateRange],
    filters: [eq('item_id', 'item'), eq('supplier_id', 'supplier'), ...between('price_date')],
    groupBy: ['item_code', 'item_name', 'uom', 'supplier_name'],
    orderBy: [
      { expr: 'item_code', dir: 'asc' },
      { expr: 'supplier_name', dir: 'asc' },
    ],
  },
  {
    key: 'pur.contractor_bills',
    label: t('Contractor bill summary', 'ঠিকাদারের বিলের সারসংক্ষেপ'),
    description: t(
      'Each approved work order: contract value, billed to date on posted running bills, retention and security money deducted and still held, the advance paid, recovered and outstanding, tax withheld and the net payable billed. Payments are in the contractor’s party ledger (Accounting ▸ Reports).',
      'প্রতিটি অনুমোদিত কার্যাদেশ: চুক্তিমূল্য, পোস্টকৃত চলতি বিলে এ পর্যন্ত বিলকৃত, কর্তিত ও এখনো জমা রিটেনশন ও জামানত, প্রদত্ত, সমন্বিত ও বাকি অগ্রিম, কর্তিত কর ও বিলকৃত নিট প্রদেয়। পরিশোধ ঠিকাদারের পার্টি খতিয়ানে (হিসাব ▸ রিপোর্ট)।',
    ),
    category: CATEGORY,
    source: view('rpt_pur_contractor_bills', 'pur.work_order.read'),
    columns: [
      col('doc_no', DOC_NO),
      col('contractor_name', t('Contractor', 'ঠিকাদার')),
      col('cost_center_name', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র')),
      col('title', t('Work', 'কাজ')),
      col('status', STATUS),
      money('contract_value', t('Contract value', 'চুক্তিমূল্য')),
      money('billed_total', t('Billed to date', 'এ পর্যন্ত বিলকৃত')),
      col('billed_pct', t('Billed %', 'বিলকৃত %'), { format: 'percent' }),
      num('bill_count', t('Bills', 'বিল')),
      money('retention_deducted', t('Retention deducted', 'কর্তিত রিটেনশন')),
      money('retention_held', t('Retention held', 'জমা রিটেনশন')),
      money('security_deducted', t('Security deducted', 'কর্তিত জামানত')),
      money('security_held', t('Security held', 'জমা জামানত')),
      money('advance_paid', t('Advance paid', 'প্রদত্ত অগ্রিম')),
      money('advance_recovered', t('Advance recovered', 'সমন্বিত অগ্রিম')),
      money('advance_outstanding', t('Advance outstanding', 'বাকি অগ্রিম')),
      money('tax_withheld', t('VDS + TDS', 'ভিডিএস + টিডিএস')),
      money('net_payable', t('Net payable billed', 'বিলকৃত নিট প্রদেয়')),
    ],
    params: [
      lookup('contractor', t('Contractor', 'ঠিকাদার'), 'core_admin.party'),
      projectParam,
      ...dateRange,
    ],
    filters: [
      eq('contractor_id', 'contractor'),
      eq('cost_center_id', 'project'),
      ...between('wo_date'),
    ],
    orderBy: [
      { expr: 'contractor_name', dir: 'asc' },
      { expr: 'doc_no', dir: 'asc' },
    ],
  },
  {
    key: 'pur.site_receipts',
    label: t('Received straight to projects', 'সরাসরি প্রকল্পে গৃহীত'),
    description: t(
      'Materials received at project sites and charged straight to the project’s work in progress (setting “site receipts to WIP”, no stock kept), by project and item; with “Consumption by project” this is all material charged to a project.',
      'প্রকল্প সাইটে গৃহীত ও সরাসরি প্রকল্পের চলমান কাজে লেখা সামগ্রী (সেটিং “সাইটের গ্রহণ সরাসরি চলমান কাজে”, মজুদ রাখা হয় না), প্রকল্প ও পণ্য অনুযায়ী; “প্রকল্পভিত্তিক ব্যবহার”-এর সাথে মিলে প্রকল্পে লেখা সব সামগ্রী।',
    ),
    category: 'inventory',
    source: view('rpt_pur_site_receipts', 'pur.grn.read'),
    columns: [
      col('cost_center_code', t('Project code', 'প্রকল্প কোড')),
      col('cost_center_name', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র')),
      col('item_code', ITEM_CODE),
      col('item_name', ITEM),
      col('uom', UNIT),
      col('qty', t('Quantity', 'পরিমাণ'), { expr: 'sum(qty)', format: 'number' }),
      col('value', t('Value', 'মূল্য'), { expr: 'sum(value)', format: 'money' }),
    ],
    params: [projectParam, itemParam, ...dateRange],
    filters: [eq('cost_center_id', 'project'), eq('item_id', 'item'), ...between('grn_date')],
    groupBy: ['cost_center_code', 'cost_center_name', 'item_code', 'item_name', 'uom'],
    orderBy: [
      { expr: 'cost_center_code', dir: 'asc' },
      { expr: 'item_code', dir: 'asc' },
    ],
  },
];
