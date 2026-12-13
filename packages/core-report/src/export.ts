// Report exports (docs/03 §12, P2-15): CSV (UTF-8 with BOM so Excel reads Bangla), XLSX (typed
// cells: money and numbers as numbers with formats, dates as dates) and an HTML table (PDF via
// the print engine, scheduled e-mails). Values arrive as the API gives them: money as exact
// strings — XLSX numbers come from the string, never from float arithmetic.
import { type I18nText, resolveText } from '@nexus/core-metadata';
import ExcelJS from 'exceljs';

export interface ExportColumn {
  key: string;
  label: I18nText;
  format: 'text' | 'number' | 'money' | 'percent' | 'date' | 'datetime' | null;
}

const text = (v: unknown) =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

/** Spreadsheet formulas in exported text are neutralised (CSV injection). */
const safe = (s: string) => (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s);

export function toCsv(
  columns: readonly ExportColumn[],
  rows: readonly Record<string, unknown>[],
  locale: 'en' | 'bn',
): Buffer {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [
    columns.map((c) => cell(safe(resolveText(c.label, locale)))).join(','),
    ...rows.map((r) => columns.map((c) => cell(safe(text(r[c.key])))).join(',')),
  ];
  return Buffer.from(`\u{feff}${lines.join('\r\n')}\r\n`, 'utf8');
}

export async function toXlsx(
  title: string,
  columns: readonly ExportColumn[],
  rows: readonly Record<string, unknown>[],
  locale: 'en' | 'bn',
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Nexus ERP';
  const ws = wb.addWorksheet(title.slice(0, 31).replace(/[/?*[\]:]/g, ' ') || 'Report');
  ws.columns = columns.map((c) => ({
    header: resolveText(c.label, locale),
    key: c.key,
    width: Math.min(60, Math.max(12, resolveText(c.label, locale).length + 4)),
    style:
      c.format === 'money'
        ? { numFmt: '#,##0.00' }
        : c.format === 'percent'
          ? { numFmt: '0.00' }
          : c.format === 'date'
            ? { numFmt: 'dd-mmm-yyyy' }
            : {},
  }));
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    ws.addRow(
      Object.fromEntries(
        columns.map((c) => {
          const v = r[c.key];
          if (v === null || v === undefined) return [c.key, null];
          if (
            (c.format === 'money' || c.format === 'number' || c.format === 'percent') &&
            /^-?\d+(\.\d+)?$/.test(text(v))
          ) {
            return [c.key, Number(text(v))];
          }
          if (c.format === 'date' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
            return [c.key, new Date(`${v}T00:00:00Z`)];
          }
          return [c.key, safe(text(v))];
        }),
      ),
    );
  }
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A plain, printable HTML table (PDF export, e-mail body). */
export function toHtmlTable(
  title: string,
  columns: readonly ExportColumn[],
  rows: readonly Record<string, unknown>[],
  locale: 'en' | 'bn',
  format: (column: ExportColumn, value: unknown) => string = (_c, v) => text(v),
): string {
  const head = columns.map((c) => `<th>${escapeHtml(resolveText(c.label, locale))}</th>`).join('');
  const numeric = (c: ExportColumn) =>
    c.format === 'money' || c.format === 'number' || c.format === 'percent';
  const body = rows
    .map(
      (r) =>
        `<tr>${columns.map((c) => `<td${numeric(c) ? ' class="n"' : ''}>${escapeHtml(format(c, r[c.key]))}</td>`).join('')}</tr>`,
    )
    .join('');
  return `<h1>${escapeHtml(title)}</h1><table class="report"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

export const REPORT_TABLE_CSS =
  'h1{font-size:14pt;margin:0 0 8px}table.report{width:100%;border-collapse:collapse;font-size:9pt}table.report th,table.report td{border:1px solid #ccc;padding:3px 6px;text-align:left}table.report td.n{text-align:right;font-variant-numeric:tabular-nums}table.report thead{display:table-header-group}';
