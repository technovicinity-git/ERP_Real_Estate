// Reading import files (P2-17): CSV (RFC 4180, UTF-8, BOM stripped) and XLSX (first sheet) →
// header row + rows of text cells. Dates in XLSX come back as YYYY-MM-DD (with " HH:MM" when the
// cell has a time; a time-only cell as HH:MM), numbers as their written value; everything is checked per field type afterwards.
import ExcelJS from 'exceljs';

export interface ParsedSheet {
  headers: string[];
  rows: string[][];
}

export const MAX_IMPORT_ROWS = 50_000;

export function parseCsv(text: string): ParsedSheet {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((x) => x !== '')) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x !== '')) out.push(row);
  const [headers = [], ...rows] = out;
  return { headers: headers.map((h) => h.trim()), rows };
}

const pad = (n: number) => String(n).padStart(2, '0');

export async function parseXlsx(bytes: Buffer): Promise<ParsedSheet> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws) return { headers: [], rows: [] };
  const text = (v: ExcelJS.CellValue): string => {
    if (v === null || v === undefined) return '';
    if (v instanceof Date) {
      const date = `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
      const secs = v.getUTCHours() * 3600 + v.getUTCMinutes() * 60 + v.getUTCSeconds();
      if (!secs) return date;
      const time = `${pad(v.getUTCHours())}:${pad(v.getUTCMinutes())}`;
      // A time-only cell is a time on Excel's day zero (1899-12-30).
      return date === '1899-12-30' ? time : `${date} ${time}`;
    }
    if (typeof v === 'object') {
      if ('result' in v) return text(v.result);
      if ('text' in v) return String(v.text);
      if ('richText' in v) return v.richText.map((r) => r.text).join('');
      return '';
    }
    return String(v);
  };
  const all: string[][] = [];
  ws.eachRow({ includeEmpty: false }, (r) => {
    const values = r.values as ExcelJS.CellValue[];
    all.push(values.slice(1).map(text));
  });
  const [headers = [], ...rows] = all;
  return { headers: headers.map((h) => h.trim()), rows };
}

export async function parseImportFile(
  bytes: Buffer,
  mime: string,
  name: string,
): Promise<ParsedSheet> {
  const xlsx = mime.includes('spreadsheetml') || name.toLowerCase().endsWith('.xlsx');
  return xlsx ? parseXlsx(bytes) : parseCsv(bytes.toString('utf8'));
}
