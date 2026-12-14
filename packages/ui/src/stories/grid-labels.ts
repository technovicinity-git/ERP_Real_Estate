// Grid texts for stories and tests (apps pass translated texts the same way).
import type { DataGridLabels } from '../metadata/DataGrid.js';

const en: DataGridLabels = {
  search: 'Search',
  columns: 'Columns',
  export: 'Export',
  exportCsv: 'CSV',
  exportXlsx: 'Excel (XLSX)',
  selectAll: 'Select all rows',
  selectRow: (title) => `Select ${title}`,
  selected: (n) => `${n} selected`,
  page: (p, n) => `Page ${p} of ${n}`,
  pageOfMany: (p, n) => `Page ${p} of ${n}+`,
  previous: 'Previous',
  next: 'Next',
  rowsPerPage: 'Rows',
  total: (n) => `${n} records`,
  totalAtLeast: (n) => `${n}+ records`,
  all: 'All',
  empty: 'No records match',
  views: 'Views',
  saveView: 'Save view',
  sum: 'Total',
  count: 'Count',
  avg: 'Average',
};

const bn: DataGridLabels = {
  search: 'খুঁজুন',
  columns: 'কলাম',
  export: 'এক্সপোর্ট',
  exportCsv: 'CSV',
  exportXlsx: 'এক্সেল (XLSX)',
  selectAll: 'সব সারি বাছাই',
  selectRow: (title) => `${title} বাছাই`,
  selected: (n) => `${n}টি বাছাই করা`,
  page: (p, n) => `পৃষ্ঠা ${p} / ${n}`,
  pageOfMany: (p, n) => `পৃষ্ঠা ${p} / ${n}+`,
  previous: 'আগের',
  next: 'পরের',
  rowsPerPage: 'সারি',
  total: (n) => `${n}টি রেকর্ড`,
  totalAtLeast: (n) => `${n}+টি রেকর্ড`,
  all: 'সব',
  empty: 'কোনো রেকর্ড মেলেনি',
  views: 'ভিউ',
  saveView: 'ভিউ সংরক্ষণ',
  sum: 'মোট',
  count: 'সংখ্যা',
  avg: 'গড়',
};

export const gridLabels = { en, bn };

/** `n` site-visit rows for stories/tests. */
export function visitRows(n: number): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `0190f0b4-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
    version: 1,
    visitor: `Visitor ${i + 1}`,
    visited_on: `2026-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 28) + 1).padStart(2, '0')}`,
    mode: i % 3 === 0 ? 'cheque' : 'cash',
    budget: `${(i % 97) * 1000}.10`,
  }));
}
