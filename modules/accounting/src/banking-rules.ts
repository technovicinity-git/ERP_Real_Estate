// Pure banking rules (P4-04, P4-05): cheque leaf numbers, post-dated cheques, bank statement CSV
// parsing (any column order, dd/mm/yyyy or ISO dates, amounts with thousands separators or in
// brackets), match suggestions between book entries and statement lines, and the
// reconciliation summary. Exact decimals only (AGENTS rule 5).
import { Decimal, type ErrorDetail, toMoneyString } from '@nexus/contracts';

// ---------------------------------------------------------------- cheques

/** `source_entity` of the vouchers the cheque register posts itself (no re-registration). */
export const CHEQUE_SOURCE = 'acc.cheque';
/** `source_entity` of vouchers posted from an unmatched bank statement line. */
export const STATEMENT_LINE_SOURCE = 'acc.bank_statement_line';

export interface LeafBook {
  prefix: string | null;
  firstNo: number;
  lastNo: number;
  nextNo: number;
}

/** The printed number of leaf `no` (zero-padded to the width of the book's last number). */
export function leafNumber(book: Pick<LeafBook, 'prefix' | 'lastNo'>, no: number): string {
  return `${book.prefix ?? ''}${String(no).padStart(String(book.lastNo).length, '0')}`;
}

/** The leaf number inside `book` that `chequeNo` names, or null when it is not one of its leaves. */
export function leafOf(book: LeafBook, chequeNo: string): number | null {
  const prefix = book.prefix ?? '';
  if (!chequeNo.startsWith(prefix)) return null;
  const digits = chequeNo.slice(prefix.length);
  if (!/^\d{1,12}$/.test(digits)) return null;
  const no = Number(digits);
  return no >= book.firstNo && no <= book.lastNo ? no : null;
}

export const leavesLeft = (book: LeafBook): number => Math.max(0, book.lastNo - book.nextNo + 1);

/** A post-dated cheque: still pending and dated after `today`. */
export const isPdc = (c: { status: string; chequeDate: string }, today: string): boolean =>
  c.status === 'pending' && c.chequeDate > today;

// ---------------------------------------------------------------- CSV

const BOM = String.fromCharCode(0xfeff);

/** RFC 4180 rows: quoted fields, doubled quotes, CR/LF/CRLF line ends; delimiter detected. */
export function parseCsv(text: string, delimiter?: string): string[][] {
  const src = text.startsWith(BOM) ? text.slice(1) : text;
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep =
    delimiter ??
    ([',', ';', '\t', '|'] as const)
      .map((d) => ({ d, n: firstLine.split(d).length }))
      .sort((a, b) => b.n - a.n)[0]!.d;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field.trim() === '') {
      quoted = true;
      field = '';
    } else if (ch === sep) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type DateFormat = 'dmy' | 'mdy' | 'ymd';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

const iso = (y: number, m: number, d: number): string | null => {
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days || y < 1900 || y > 2200) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
};

/**
 * A statement date as `YYYY-MM-DD`: `2026-07-05`, `05/07/2026` (dmy), `07/05/2026` (mdy),
 * `05-Jul-2026`, `5 July 26`; a trailing time is ignored. Null when it isn't a real date.
 */
export function parseStatementDate(raw: string, format: DateFormat): string | null {
  const s = raw
    .trim()
    .split(/[ T]\d{1,2}:\d{2}/)[0]!
    .trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{2,4})$/.exec(s);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase()) + 1;
    return month ? iso(Number(m[3]), month, Number(m[1])) : null;
  }
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (m) {
    const [a, b, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (format === 'ymd') return null;
    return format === 'dmy' ? iso(y, b, a) : iso(y, a, b);
  }
  return null;
}

/**
 * A statement amount as an exact decimal: `1,25,000.50` (lakh grouping), `(500.00)` and
 * `-500` are negative, `500 Dr` negative and `500 Cr` positive, currency marks ignored.
 * Empty → zero; null when it isn't a number.
 */
export function parseStatementAmount(raw: string): Decimal | null {
  let s = raw.trim();
  if (s === '' || s === '-') return new Decimal(0);
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  const suffix = /\s*(dr|cr)\.?$/i.exec(s);
  if (suffix) {
    negative = negative !== (suffix[1]!.toLowerCase() === 'dr');
    s = s.slice(0, suffix.index);
  }
  s = s.replace(/(bdt|tk\.?|৳|\$)/gi, '').replace(/[\s,]/g, '');
  if (s.startsWith('-')) {
    negative = !negative;
    s = s.slice(1);
  } else if (s.endsWith('-')) {
    negative = !negative;
    s = s.slice(0, -1);
  }
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const value = new Decimal(s);
  if (value.decimalPlaces() > 2) return null;
  return negative ? value.negated() : value;
}

/** Which column holds what (header names as in the file, matched case-insensitively). */
export interface StatementColumns {
  date: string;
  description?: string | undefined;
  reference?: string | undefined;
  /** Separate money-out / money-in columns… */
  withdrawal?: string | undefined;
  deposit?: string | undefined;
  /** …or one signed amount column (negative = money out). */
  amount?: string | undefined;
  balance?: string | undefined;
}

export interface StatementLineDraft {
  /** Row number in the file (header = 1). */
  row: number;
  txnDate: string;
  description: string | null;
  reference: string | null;
  withdrawal: string;
  deposit: string;
  balance: string | null;
}

export interface ParsedStatement {
  headers: string[];
  lines: StatementLineDraft[];
  /** Rows that couldn't be read: `path` = `rows.<n>.<column>`. */
  errors: ErrorDetail[];
  /** Rows without money (opening/closing balance rows) that were left out. */
  skipped: number;
  from: string | null;
  to: string | null;
  /** The running balance of the last line, when the file has one. */
  closingBalance: string | null;
}

const norm = (h: string) => h.trim().toLowerCase().replace(/\s+/g, ' ');

/** Guesses the column mapping from common bank header names (the user can change it). */
export function guessColumns(headers: readonly string[]): Partial<StatementColumns> {
  const find = (...names: RegExp[]) =>
    headers.find((h) => names.some((n) => n.test(norm(h)))) ?? undefined;
  const out: Record<string, string | undefined> = {
    date: find(/^(txn |transaction |value |posting )?date$/, /date/),
    description: find(/description|particular|narration|details|remarks/),
    reference: find(/cheque|chq|ref/, /instrument/),
    withdrawal: find(/withdraw|debit|^dr$|paid out|money out/),
    deposit: find(/deposit|credit|^cr$|paid in|money in/),
    balance: find(/balance/),
  };
  if (!out.withdrawal && !out.deposit) out.amount = find(/amount/);
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

/** Reads a bank statement CSV with the given column mapping. Never throws on bad rows. */
export function parseStatement(
  text: string,
  columns: StatementColumns,
  dateFormat: DateFormat,
): ParsedStatement {
  const rows = parseCsv(text);
  const headers = (rows[0] ?? []).map((h) => h.trim());
  const errors: ErrorDetail[] = [];
  const index = (name: string | undefined, key: string): number | null => {
    if (!name) return null;
    const i = headers.findIndex((h) => norm(h) === norm(name));
    if (i < 0) {
      errors.push({
        path: `columns.${key}`,
        code: 'unknown_column',
        message: `No column "${name}" in the file`,
      });
    }
    return i < 0 ? null : i;
  };
  const col = {
    date: index(columns.date, 'date'),
    description: index(columns.description, 'description'),
    reference: index(columns.reference, 'reference'),
    withdrawal: index(columns.withdrawal, 'withdrawal'),
    deposit: index(columns.deposit, 'deposit'),
    amount: index(columns.amount, 'amount'),
    balance: index(columns.balance, 'balance'),
  };
  if (col.amount === null && col.withdrawal === null && col.deposit === null && !errors.length) {
    errors.push({
      path: 'columns.amount',
      code: 'required',
      message: 'Choose the amount column, or the withdrawal and deposit columns',
    });
  }
  const empty: ParsedStatement = {
    headers,
    lines: [],
    errors,
    skipped: 0,
    from: null,
    to: null,
    closingBalance: null,
  };
  if (errors.length || col.date === null) return empty;

  const lines: StatementLineDraft[] = [];
  let skipped = 0;
  for (const [i, cells] of rows.slice(1).entries()) {
    const rowNo = i + 2;
    const cell = (c: number | null) => (c === null ? '' : (cells[c] ?? '').trim());
    const bad = (key: string, message: string) =>
      errors.push({ path: `rows.${rowNo}.${key}`, code: 'invalid', message });
    const date = parseStatementDate(cell(col.date), dateFormat);
    let withdrawal = new Decimal(0);
    let deposit = new Decimal(0);
    let ok = true;
    if (col.amount !== null) {
      const a = parseStatementAmount(cell(col.amount));
      if (!a) ok = !bad('amount', `Row ${rowNo}: "${cell(col.amount)}" is not an amount`);
      else if (a.isNegative()) withdrawal = a.negated();
      else deposit = a;
    } else {
      const w = parseStatementAmount(cell(col.withdrawal));
      const d = parseStatementAmount(cell(col.deposit));
      if (!w) ok = !bad('withdrawal', `Row ${rowNo}: "${cell(col.withdrawal)}" is not an amount`);
      if (!d) ok = !bad('deposit', `Row ${rowNo}: "${cell(col.deposit)}" is not an amount`);
      if (w && d) {
        // A negative in one column is money the other way.
        const net = d.minus(w);
        if (net.isNegative()) withdrawal = net.negated();
        else deposit = net;
      }
    }
    const balanceRaw = cell(col.balance);
    const balance = balanceRaw === '' ? null : parseStatementAmount(balanceRaw);
    if (balanceRaw !== '' && !balance)
      ok = !bad('balance', `Row ${rowNo}: "${balanceRaw}" is not an amount`);
    if (ok && withdrawal.isZero() && deposit.isZero()) {
      skipped++;
      continue;
    }
    if (!date) {
      bad('date', `Row ${rowNo}: "${cell(col.date)}" is not a date (${dateFormat})`);
      continue;
    }
    if (!ok) continue;
    lines.push({
      row: rowNo,
      txnDate: date,
      description: cell(col.description) || null,
      reference: cell(col.reference) || null,
      withdrawal: toMoneyString(withdrawal),
      deposit: toMoneyString(deposit),
      balance: balance ? toMoneyString(balance) : null,
    });
  }
  const dates = lines.map((l) => l.txnDate).sort();
  return {
    headers,
    lines,
    errors,
    skipped,
    from: dates[0] ?? null,
    to: dates.at(-1) ?? null,
    closingBalance: lines.at(-1)?.balance ?? null,
  };
}

// ---------------------------------------------------------------- matching

export interface BookEntry {
  id: string;
  postingDate: string;
  /** Money into the bank (ledger debit on the bank account). */
  debit: string;
  /** Money out of the bank (ledger credit). */
  credit: string;
  chequeNo?: string | null | undefined;
  docNo?: string | null | undefined;
}

export interface StatementEntry {
  id: string;
  txnDate: string;
  withdrawal: string;
  deposit: string;
  reference?: string | null | undefined;
  description?: string | null | undefined;
}

export interface MatchSuggestion {
  ledgerEntryId: string;
  statementLineId: string;
  /** Why: same cheque number, or same amount within `days` days. */
  reason: 'cheque_no' | 'amount_date';
  days: number;
}

const dayDiff = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * One-to-one suggestions: same direction and exact amount; the cheque number in the
 * statement's reference/description wins, then the closest date within `windowDays` (a bank
 * line usually comes on or after the book date).
 */
export function suggestMatches(
  book: readonly BookEntry[],
  statement: readonly StatementEntry[],
  windowDays = 10,
): MatchSuggestion[] {
  const candidates: (MatchSuggestion & { score: number })[] = [];
  for (const b of book) {
    const into = new Decimal(b.debit);
    const out = new Decimal(b.credit);
    for (const s of statement) {
      const same = into.isZero()
        ? out.equals(s.withdrawal) && new Decimal(s.deposit).isZero()
        : into.equals(s.deposit) && new Decimal(s.withdrawal).isZero();
      if (!same) continue;
      const days = dayDiff(b.postingDate, s.txnDate);
      const chequeNo = b.chequeNo?.trim();
      const text = `${s.reference ?? ''} ${s.description ?? ''}`;
      // The cheque number is data: only its digits go into the pattern (P9-08).
      const chequeDigits = chequeNo?.replace(/\D/g, '').replace(/^0+/, '') ?? '';
      const byCheque =
        // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- cheque number reduced to digits only above
        chequeDigits !== '' && new RegExp(`(^|\\D)0*${chequeDigits}(\\D|$)`).test(text);
      if (!byCheque && (days < -3 || days > windowDays)) continue;
      candidates.push({
        ledgerEntryId: b.id,
        statementLineId: s.id,
        reason: byCheque ? 'cheque_no' : 'amount_date',
        days,
        score: (byCheque ? 1000 : 0) - Math.abs(days) - (days < 0 ? 5 : 0),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  const usedBook = new Set<string>();
  const usedLine = new Set<string>();
  const out: MatchSuggestion[] = [];
  for (const c of candidates) {
    if (usedBook.has(c.ledgerEntryId) || usedLine.has(c.statementLineId)) continue;
    usedBook.add(c.ledgerEntryId);
    usedLine.add(c.statementLineId);
    out.push({
      ledgerEntryId: c.ledgerEntryId,
      statementLineId: c.statementLineId,
      reason: c.reason,
      days: c.days,
    });
  }
  return out;
}

/** A book entry and a statement line can be matched only with the same direction and amount. */
export function sameMoney(b: BookEntry, s: StatementEntry): boolean {
  return new Decimal(b.debit).isZero()
    ? new Decimal(b.credit).equals(s.withdrawal) && new Decimal(s.deposit).isZero()
    : new Decimal(b.debit).equals(s.deposit) && new Decimal(s.withdrawal).isZero();
}

export interface ReconciliationSummary {
  bookBalance: string;
  /** Book receipts the bank hasn't shown yet (deducted). */
  unclearedDeposits: string;
  /** Book payments the bank hasn't paid yet (added back). */
  unpresentedPayments: string;
  /** What the bank should show: book − uncleared deposits + unpresented payments. */
  expectedBankBalance: string;
  statementBalance: string | null;
  /** Statement − expected; zero when reconciled. */
  difference: string | null;
}

export function reconciliationSummary(input: {
  bookBalance: string;
  uncleared: readonly Pick<BookEntry, 'debit' | 'credit'>[];
  statementBalance: string | null;
}): ReconciliationSummary {
  let deposits = new Decimal(0);
  let payments = new Decimal(0);
  for (const e of input.uncleared) {
    deposits = deposits.plus(e.debit);
    payments = payments.plus(e.credit);
  }
  const expected = new Decimal(input.bookBalance).minus(deposits).plus(payments);
  return {
    bookBalance: toMoneyString(new Decimal(input.bookBalance)),
    unclearedDeposits: toMoneyString(deposits),
    unpresentedPayments: toMoneyString(payments),
    expectedBankBalance: toMoneyString(expected),
    statementBalance:
      input.statementBalance === null ? null : toMoneyString(new Decimal(input.statementBalance)),
    difference:
      input.statementBalance === null
        ? null
        : toMoneyString(new Decimal(input.statementBalance).minus(expected)),
  };
}
