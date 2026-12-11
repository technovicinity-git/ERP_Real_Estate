// Stock balance and stock ledger (P6-02) — the reports that read the balances and the ledger the
// stock service keeps (views `rpt_inv_stock_balance`, `rpt_inv_stock_ledger`, migration 0000).
// Rows are limited by the user's `inv.stock.read` grant; access to each report is
// `report.<key>`. P6-07: consumption by project (posted issues, net of cancels), the reorder
// report (company-wide on hand at or below the item's reorder level) and the valuation as of a date
// (the ledger summed up to it) — views of migration 0002.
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

/** The grant whose scope limits the rows of the stock reports. */
export const STOCK_SCOPE = 'inv.stock.read';
const CATEGORY = 'inventory';
const view = (sqlView: string) => ({ sqlView, scope: { permission: STOCK_SCOPE } });

const warehouseParam = {
  key: 'warehouse',
  type: 'lookup' as const,
  label: t('Warehouse or site', 'গুদাম বা সাইট'),
  lookupEntity: 'inventory.warehouse',
};
const itemParam = {
  key: 'item',
  type: 'lookup' as const,
  label: t('Item', 'পণ্য'),
  lookupEntity: 'inventory.item',
};
const byWarehouse = { field: 'warehouse_id', op: 'eq' as const, param: 'warehouse' };
const byItem = { field: 'item_id', op: 'eq' as const, param: 'item' };
const projectParam = {
  key: 'project',
  type: 'lookup' as const,
  label: t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র'),
  lookupEntity: 'core_admin.cost_center',
};
const categoryParam = {
  key: 'category',
  type: 'lookup' as const,
  label: t('Category', 'শ্রেণি'),
  lookupEntity: 'inventory.item_category',
};
const dateRange = [
  { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
  { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
];
const sumOf = (key: string, label: Text, format: Column['format'] = 'number') =>
  col(key, label, { expr: `sum(${key})`, format });

export const stockReports: ReportDefinitionInput[] = [
  {
    key: 'inv.stock_balance',
    label: t('Stock balance', 'মজুদের পরিমাণ'),
    description: t(
      'What each warehouse and site holds now (items in stock): quantity in the base unit, weighted-average cost and value; items at or below their reorder level are marked.',
      'প্রতিটি গুদাম ও সাইটে এখন যা আছে: মূল এককে পরিমাণ, ভারিত গড় ব্যয় ও মূল্য; পুনঃঅর্ডার স্তরে বা তার নিচের পণ্য চিহ্নিত।',
    ),
    category: CATEGORY,
    source: view('rpt_inv_stock_balance'),
    columns: [
      col('warehouse_code', t('Warehouse', 'গুদাম')),
      col('item_code', t('Item code', 'পণ্যের কোড')),
      col('item_name', t('Item', 'পণ্য')),
      col('category_name', t('Category', 'শ্রেণি')),
      col('uom', t('Unit', 'একক')),
      col('qty', t('Quantity', 'পরিমাণ'), { format: 'number' }),
      col('avg_cost', t('Average cost', 'গড় ব্যয়'), { format: 'number' }),
      col('value', t('Value', 'মূল্য'), { format: 'money', aggregate: 'sum' }),
      col('reorder_level', t('Reorder level', 'পুনঃঅর্ডার স্তর'), { format: 'number' }),
      col('below_reorder', t('Reorder now', 'এখনই অর্ডার'), { format: 'number', aggregate: 'sum' }),
    ],
    params: [warehouseParam, itemParam],
    filters: [byWarehouse, byItem],
    orderBy: [
      { expr: 'warehouse_code', dir: 'asc' },
      { expr: 'item_code', dir: 'asc' },
    ],
  },
  {
    key: 'inv.stock_ledger',
    label: t('Stock ledger', 'মজুদ খতিয়ান'),
    description: t(
      'Every movement of one item, oldest first: in, out, the rate and the balance after each, per warehouse. Reversals show as their own lines.',
      'একটি পণ্যের প্রতিটি চলাচল, পুরোনোটি আগে: আগত, নির্গত, দর ও প্রতিটির পরের অবশিষ্ট, গুদাম অনুযায়ী। বাতিলকরণ আলাদা লাইনে দেখায়।',
    ),
    category: CATEGORY,
    source: view('rpt_inv_stock_ledger'),
    columns: [
      col('move_date', t('Date', 'তারিখ'), { format: 'date' }),
      col('warehouse_code', t('Warehouse', 'গুদাম')),
      col('kind', t('Movement', 'চলাচল')),
      col('source_no', t('Document', 'নথি')),
      col('qty_in', t('In', 'আগত'), { format: 'number', aggregate: 'sum' }),
      col('qty_out', t('Out', 'নির্গত'), { format: 'number', aggregate: 'sum' }),
      col('rate', t('Rate', 'দর'), { format: 'number' }),
      col('value_in', t('Value in', 'আগত মূল্য'), { format: 'money', aggregate: 'sum' }),
      col('value_out', t('Value out', 'নির্গত মূল্য'), { format: 'money', aggregate: 'sum' }),
      col('qty_after', t('Balance', 'অবশিষ্ট'), { format: 'number' }),
      col('value_after', t('Balance value', 'অবশিষ্ট মূল্য'), { format: 'money' }),
    ],
    params: [
      itemParam,
      warehouseParam,
      { key: 'from', type: 'date' as const, label: t('From', 'থেকে') },
      { key: 'to', type: 'date' as const, label: t('To', 'পর্যন্ত') },
    ],
    filters: [
      { ...byItem, required: true },
      byWarehouse,
      { field: 'move_date', op: 'gte', param: 'from' },
      { field: 'move_date', op: 'lte', param: 'to' },
    ],
    orderBy: [{ expr: 'seq', dir: 'asc' }],
  },
  {
    key: 'inv.project_consumption',
    label: t('Consumption by project', 'প্রকল্পভিত্তিক ব্যবহার'),
    description: t(
      'Materials issued from stock to each project or cost centre in the period, by item: quantity in the base unit and value at the weighted average when issued. Cancelled issues are left out. Materials a site received straight into its work (no stock kept) are in “Received straight to projects”.',
      'সময়কালে মজুদ থেকে প্রতিটি প্রকল্প বা খরচ কেন্দ্রে ইস্যুকৃত সামগ্রী, পণ্য অনুযায়ী: মূল এককে পরিমাণ ও ইস্যুর সময়ের ভারিত গড়ে মূল্য। বাতিল ইস্যু বাদ। মজুদ না রেখে সাইটে সরাসরি কাজে নেওয়া সামগ্রী “সরাসরি প্রকল্পে গৃহীত” রিপোর্টে।',
    ),
    category: CATEGORY,
    source: view('rpt_inv_project_consumption'),
    columns: [
      col('cost_center_code', t('Project code', 'প্রকল্প কোড')),
      col('cost_center_name', t('Project / cost centre', 'প্রকল্প / খরচ কেন্দ্র')),
      col('item_code', t('Item code', 'পণ্যের কোড')),
      col('item_name', t('Item', 'পণ্য')),
      col('uom', t('Unit', 'একক')),
      sumOf('qty', t('Quantity', 'পরিমাণ')),
      sumOf('value', t('Value', 'মূল্য'), 'money'),
    ],
    params: [projectParam, itemParam, warehouseParam, ...dateRange],
    filters: [
      { field: 'cost_center_id', op: 'eq', param: 'project' },
      byItem,
      byWarehouse,
      { field: 'issue_date', op: 'gte', param: 'from' },
      { field: 'issue_date', op: 'lte', param: 'to' },
    ],
    groupBy: ['cost_center_code', 'cost_center_name', 'item_code', 'item_name', 'uom'],
    orderBy: [
      { expr: 'cost_center_code', dir: 'asc' },
      { expr: 'item_code', dir: 'asc' },
    ],
  },
  {
    key: 'inv.reorder',
    label: t('Reorder report', 'পুনঃঅর্ডার রিপোর্ট'),
    description: t(
      'Stock items whose total on hand in the company (every warehouse and site) is at or below their reorder level, including items with nothing on hand; the shortfall and the usual reorder quantity. What is already on order is in Purchase ▸ Pending deliveries.',
      'যেসব মজুদ পণ্যের কোম্পানিতে মোট পরিমাণ (সব গুদাম ও সাইট) পুনঃঅর্ডার স্তরে বা তার নিচে, শূন্য মজুদসহ; ঘাটতি ও সাধারণ পুনঃঅর্ডার পরিমাণ। অর্ডার করা পরিমাণ ক্রয় ▸ বাকি সরবরাহ রিপোর্টে।',
    ),
    category: CATEGORY,
    source: view('rpt_inv_reorder'),
    columns: [
      col('item_code', t('Item code', 'পণ্যের কোড')),
      col('item_name', t('Item', 'পণ্য')),
      col('category_name', t('Category', 'শ্রেণি')),
      col('uom', t('Unit', 'একক')),
      col('on_hand', t('On hand', 'মজুদ আছে'), { format: 'number' }),
      col('reorder_level', t('Reorder level', 'পুনঃঅর্ডার স্তর'), { format: 'number' }),
      col('shortfall', t('Short by', 'ঘাটতি'), { format: 'number' }),
      col('reorder_qty', t('Reorder quantity', 'পুনঃঅর্ডার পরিমাণ'), { format: 'number' }),
      col('places_holding', t('Places holding it', 'যত স্থানে আছে'), { format: 'number' }),
    ],
    params: [itemParam],
    filters: [byItem],
    orderBy: [
      { expr: 'shortfall', dir: 'desc' },
      { expr: 'item_code', dir: 'asc' },
    ],
  },
  {
    key: 'inv.valuation',
    label: t('Stock valuation', 'মজুদ মূল্যায়ন'),
    description: t(
      'What the stock was worth on a date (today when none is given), by warehouse or site and item: the ledger’s quantities and values up to that day, at weighted-average cost. Items fully used by then show a zero line.',
      'একটি তারিখে (না দিলে আজ) মজুদের মূল্য, গুদাম বা সাইট ও পণ্য অনুযায়ী: সেদিন পর্যন্ত খতিয়ানের পরিমাণ ও মূল্য, ভারিত গড় ব্যয়ে। ততদিনে পুরো ব্যবহৃত পণ্য শূন্য লাইনে দেখায়।',
    ),
    category: CATEGORY,
    source: view('rpt_inv_valuation'),
    columns: [
      col('warehouse_code', t('Warehouse', 'গুদাম')),
      col('category_name', t('Category', 'শ্রেণি')),
      col('item_code', t('Item code', 'পণ্যের কোড')),
      col('item_name', t('Item', 'পণ্য')),
      col('uom', t('Unit', 'একক')),
      sumOf('qty', t('Quantity', 'পরিমাণ')),
      sumOf('value', t('Value', 'মূল্য'), 'money'),
    ],
    params: [
      { key: 'as_of', type: 'date' as const, label: t('As of', 'তারিখ পর্যন্ত') },
      warehouseParam,
      categoryParam,
    ],
    filters: [
      { field: 'move_date', op: 'lte', param: 'as_of' },
      byWarehouse,
      { field: 'category_id', op: 'eq', param: 'category' },
    ],
    groupBy: ['warehouse_code', 'category_name', 'item_code', 'item_name', 'uom'],
    orderBy: [
      { expr: 'warehouse_code', dir: 'asc' },
      { expr: 'item_code', dir: 'asc' },
    ],
  },
];
