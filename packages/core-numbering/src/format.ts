// Number formats (docs/03 §10, P1-09) — pure, no I/O.
//
// A format is literal text plus tokens: `{PREFIX}` (document type prefix), `{CO}` company code,
// `{BR}` branch code, `{PRJ}` project code, `{FY}` fiscal year in the company's style, `{YYYY}`,
// `{YY}`, `{MM}`, and exactly one counter `{###…}` (3–12 `#`, zero-padded; a larger number grows
// past the padding, it never wraps).
//
// Rules that keep numbers unique: the reset period must be visible in the number (a monthly
// counter restarts every month, so the month must be printed or the 1st of each month repeats
// last month's numbers), and a branch-specific series must print the branch.

export const RESET_POLICIES = ['never', 'yearly', 'fiscal_yearly', 'monthly'] as const;
export type ResetPolicy = (typeof RESET_POLICIES)[number];

export const FISCAL_YEAR_LABELS = ['long', 'full', 'compact', 'fy_end', 'start'] as const;
export type FiscalYearLabel = (typeof FISCAL_YEAR_LABELS)[number];

export const FORMAT_TOKENS = ['PREFIX', 'CO', 'BR', 'PRJ', 'FY', 'YYYY', 'YY', 'MM'] as const;
export type FormatToken = (typeof FORMAT_TOKENS)[number];

export const FORMAT_MAX_LENGTH = 64;
const COUNTER_MIN = 3;
const COUNTER_MAX = 12;
const LITERAL = /^[A-Za-z0-9\-/_.]*$/;
const PIECE = /\{([^{}]*)\}/g;

export type FormatPart =
  | { kind: 'literal'; text: string }
  | { kind: 'token'; token: FormatToken }
  | { kind: 'counter'; width: number };

export type FormatErrorCode =
  | 'empty'
  | 'too_long'
  | 'invalid_character'
  | 'unknown_token'
  | 'counter_missing'
  | 'counter_repeated'
  | 'counter_width'
  | 'period_missing'
  | 'branch_missing';

export interface FormatError {
  code: FormatErrorCode;
  /** The offending token or text, when there is one. */
  value?: string;
}

/** Splits a format into parts, collecting every problem with the pieces themselves. */
export function parseFormat(format: string): { parts: FormatPart[]; errors: FormatError[] } {
  const parts: FormatPart[] = [];
  const errors: FormatError[] = [];
  const literal = (text: string) => {
    if (!text) return;
    if (!LITERAL.test(text)) errors.push({ code: 'invalid_character', value: text });
    parts.push({ kind: 'literal', text });
  };
  let last = 0;
  for (const match of format.matchAll(PIECE)) {
    literal(format.slice(last, match.index));
    last = match.index + match[0].length;
    const name = match[1]!;
    if (/^#+$/.test(name)) {
      if (name.length < COUNTER_MIN || name.length > COUNTER_MAX) {
        errors.push({ code: 'counter_width', value: match[0] });
      }
      parts.push({ kind: 'counter', width: name.length });
    } else if ((FORMAT_TOKENS as readonly string[]).includes(name)) {
      parts.push({ kind: 'token', token: name as FormatToken });
    } else {
      errors.push({ code: 'unknown_token', value: match[0] });
    }
  }
  literal(format.slice(last));
  return { parts, errors };
}

export interface FormatRules {
  resetPolicy: ResetPolicy;
  /** The series is for one branch (then `{BR}` is required). */
  branchSpecific: boolean;
}

/** Every problem with a format for a series; empty = valid. */
export function validateFormat(format: string, rules: FormatRules): FormatError[] {
  if (!format.trim()) return [{ code: 'empty' }];
  const { parts, errors } = parseFormat(format);
  if (format.length > FORMAT_MAX_LENGTH) errors.unshift({ code: 'too_long' });
  const counters = parts.filter((p) => p.kind === 'counter').length;
  if (counters === 0) errors.push({ code: 'counter_missing' });
  if (counters > 1) errors.push({ code: 'counter_repeated' });
  const has = (token: FormatToken) => parts.some((p) => p.kind === 'token' && p.token === token);
  const year = has('YYYY') || has('YY');
  const periodShown =
    rules.resetPolicy === 'never' ||
    (rules.resetPolicy === 'yearly' && year) ||
    (rules.resetPolicy === 'fiscal_yearly' && has('FY')) ||
    (rules.resetPolicy === 'monthly' && year && has('MM'));
  if (!periodShown) errors.push({ code: 'period_missing', value: rules.resetPolicy });
  if (rules.branchSpecific && !has('BR')) errors.push({ code: 'branch_missing' });
  return errors;
}

/** Tokens a format uses (for "this format needs a branch / project"). */
export function formatTokens(format: string): Set<FormatToken> {
  return new Set(parseFormat(format).parts.flatMap((p) => (p.kind === 'token' ? [p.token] : [])));
}

// ------------------------------------------------------------------ dates and periods

export interface BusinessDate {
  year: number;
  month: number;
  day: number;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `YYYY-MM-DD` → parts; throws on anything else (including 2026-02-30). */
export function parseBusinessDate(value: string): BusinessDate {
  const m = DATE.exec(value);
  if (m) {
    const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() === month - 1 && check.getUTCDate() === day) {
      return { year, month, day };
    }
  }
  throw new RangeError(`Not a date (YYYY-MM-DD): ${value}`);
}

export const DEFAULT_TIME_ZONE = 'Asia/Dhaka';

/** Today's business date in a time zone (default Asia/Dhaka, AGENTS.md rule 6). */
export function businessToday(now: Date = new Date(), timeZone = DEFAULT_TIME_ZONE): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The year the fiscal year containing `date` starts in (FY 2026-27 → 2026). */
export function fiscalYearStartYear(date: BusinessDate, fiscalYearStart: number): number {
  return date.month >= fiscalYearStart ? date.year : date.year - 1;
}

const yy = (year: number) => String(year % 100).padStart(2, '0');

/** `{FY}` in the company's style. A January start means the fiscal year is the calendar year. */
export function fiscalYearLabel(
  date: BusinessDate,
  fiscalYearStart: number,
  style: FiscalYearLabel,
): string {
  const start = fiscalYearStartYear(date, fiscalYearStart);
  const calendar = fiscalYearStart === 1;
  const end = calendar ? start : start + 1;
  switch (style) {
    case 'long':
      return calendar ? String(start) : `${start}-${yy(end)}`;
    case 'full':
      return calendar ? String(start) : `${start}-${end}`;
    case 'compact':
      return calendar ? yy(start) : `${yy(start)}${yy(end)}`;
    case 'fy_end':
      return `FY${yy(end)}`;
    case 'start':
      return String(start);
  }
}

/**
 * The counter's period: `all`, `2026`, `FY2026` (start year) or `2026-12`. Independent of the
 * display style, so changing `{FY}`'s style never restarts a counter.
 */
export function periodKey(
  policy: ResetPolicy,
  date: BusinessDate,
  fiscalYearStart: number,
): string {
  switch (policy) {
    case 'never':
      return 'all';
    case 'yearly':
      return String(date.year);
    case 'fiscal_yearly':
      return `FY${fiscalYearStartYear(date, fiscalYearStart)}`;
    case 'monthly':
      return `${date.year}-${String(date.month).padStart(2, '0')}`;
  }
}

// ------------------------------------------------------------------------ rendering

export interface RenderContext {
  prefix: string;
  companyCode: string;
  branchCode?: string | null;
  projectCode?: string | null;
  fiscalYearStart: number;
  fiscalYearLabel: FiscalYearLabel;
  date: BusinessDate;
  value: number;
}

/** A token the format needs but the context lacks (`{BR}` without a branch …). */
export class MissingTokenValueError extends Error {
  constructor(readonly token: 'BR' | 'PRJ') {
    super(`The number format needs {${token}}, but none was given`);
    this.name = 'MissingTokenValueError';
  }
}

/** Renders a (valid) format. Throws `MissingTokenValueError` when `{BR}`/`{PRJ}` has no value. */
export function renderNumber(format: string, ctx: RenderContext): string {
  const { parts } = parseFormat(format);
  return parts
    .map((part) => {
      if (part.kind === 'literal') return part.text;
      if (part.kind === 'counter') return String(ctx.value).padStart(part.width, '0');
      switch (part.token) {
        case 'PREFIX':
          return ctx.prefix;
        case 'CO':
          return ctx.companyCode;
        case 'BR':
          if (!ctx.branchCode) throw new MissingTokenValueError('BR');
          return ctx.branchCode;
        case 'PRJ':
          if (!ctx.projectCode) throw new MissingTokenValueError('PRJ');
          return ctx.projectCode;
        case 'FY':
          return fiscalYearLabel(ctx.date, ctx.fiscalYearStart, ctx.fiscalYearLabel);
        case 'YYYY':
          return String(ctx.date.year);
        case 'YY':
          return yy(ctx.date.year);
        case 'MM':
          return String(ctx.date.month).padStart(2, '0');
      }
    })
    .join('');
}

/** Temporary number for a draft (03 §10): `DRAFT-000123`. */
export function draftLabel(value: number): string {
  return `DRAFT-${String(value).padStart(6, '0')}`;
}
