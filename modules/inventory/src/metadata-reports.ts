// Stock balance and stock ledger (P6-02) — the reports that read the balances and the ledger the
// stock service keeps (views `rpt_inv_stock_balance`, `rpt_inv_stock_ledger`, migration 0000).
// Rows are limited by the user's `inv.stock.read` grant; access to each report is
// `report.<key>`. The other inventory reports (consumption by project, reorder, valuation) come
// with P6-07.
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
];
