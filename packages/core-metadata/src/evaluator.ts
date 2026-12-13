// Expression evaluator (docs/03 §4.1, P2-02): our own JSONLogic-syntax interpreter.
// - Isomorphic: the same code runs on the server (authoritative, at save) and in the browser
//   (UX only). No eval, no Function, no dynamic property access on prototypes — operators are
//   a fixed dispatch table and `var` only reads own properties.
// - Exact numbers: every arithmetic and numeric comparison runs on Decimal (decimal.js, half-up,
//   the money rule — AGENTS §3 rule 5). Money values arrive as strings ("125000.00") and
//   results come back as Decimal; `toJsonValue` turns them into strings.
// - Bounded: the expression is checked first (operators, depth ≤ 20, ≤ 2,000 nodes) and the run
//   is limited in steps and output size, so a hostile formula cannot hang a request.
// Semantics follow JSONLogic (jsonlogic.com/operations.html) where it is defined; numbers are
// exact instead of floats, and a few JS quirks are tidied (documented per operator).
import { Decimal } from '@nexus/contracts';

import { type Expr, ExprSchema } from './expr.js';

export type ExprValue =
  string | number | boolean | null | Decimal | ExprValue[] | { [key: string]: ExprValue };

export const EVAL_LIMITS = {
  /** Operator applications per evaluation (map/filter/reduce over big arrays count each item). */
  maxSteps: 100_000,
  /** Longest string or array an evaluation may build. */
  maxLength: 100_000,
} as const;

export type ExprErrorCode =
  | 'invalid_expression'
  | 'too_many_steps'
  | 'too_long'
  | 'not_a_number'
  | 'division_by_zero'
  | 'invalid_date'
  | 'lookup_unavailable';

export class ExprError extends Error {
  constructor(
    readonly code: ExprErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ExprError';
  }
}

export interface EvalOptions {
  /**
   * `lookup` operator: a field of another record — `{"lookup": [entity, id, field]}`. Resolved
   * synchronously from data the caller loaded first (server: P2-07 prefetches; browser: the
   * form's loaded lookups). Missing → ExprError `lookup_unavailable`.
   */
  lookup?: (entity: string, id: string, field: string) => ExprValue | undefined;
  /** Skip the shape check (the caller validated the expression already, e.g. cached metadata). */
  trusted?: boolean;
}

// ------------------------------------------------------------------ values

const isDecimal = (v: unknown): v is Decimal => Decimal.isDecimal(v);
const NUMERIC_STRING = /^\s*-?(\d+\.?\d*|\.\d+)\s*$/;

/** Number-like → Decimal (JSONLogic coerces with Number()); null for anything else. */
function toDecimal(v: ExprValue | undefined): Decimal | null {
  if (isDecimal(v)) return v;
  if (typeof v === 'number') return Number.isFinite(v) ? new Decimal(String(v)) : null;
  if (typeof v === 'string') {
    if (v.trim() === '') return new Decimal(0);
    return NUMERIC_STRING.test(v) ? new Decimal(v.trim()) : null;
  }
  if (typeof v === 'boolean') return new Decimal(v ? 1 : 0);
  if (v === null) return new Decimal(0);
  if (Array.isArray(v) && v.length <= 1) return v.length ? toDecimal(v[0]) : new Decimal(0);
  return null;
}

function num(v: ExprValue | undefined, op: string): Decimal {
  const d = toDecimal(v);
  if (!d) throw new ExprError('not_a_number', `"${op}" needs numbers, got ${describe(v)}`);
  return d;
}

function describe(v: unknown): string {
  if (v === undefined) return 'nothing';
  return (JSON.stringify(v) as string | undefined)?.slice(0, 40) ?? typeof v;
  return JSON.stringify(v)?.slice(0, 40) ?? String(v);
}

/** JSONLogic truthiness: false, null, 0, "" and [] are falsy; everything else truthy. */
export function truthy(v: ExprValue | undefined): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (isDecimal(v)) return !v.isZero();
  return Boolean(v);
}

function text(v: ExprValue | undefined): string {
  if (v === null || v === undefined) return '';
  if (isDecimal(v)) return v.toString();
  if (Array.isArray(v)) return v.map(text).join(',');
  if (typeof v === 'object') return '[object Object]';
  return String(v);
}

/** JS `==` for JSON values, with exact numbers. */
function looseEquals(a: ExprValue | undefined, b: ExprValue | undefined): boolean {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  if (a === null || b === null) return a === b;
  if (typeof a === 'string' && typeof b === 'string') {
    // "1250.50" == "1250.5": equal amounts written differently are equal.
    if (NUMERIC_TEXT.test(a) && NUMERIC_TEXT.test(b)) return new Decimal(a).equals(new Decimal(b));
    return a === b;
  }
  const objA = typeof a === 'object' && !isDecimal(a);
  const objB = typeof b === 'object' && !isDecimal(b);
  if (objA && objB) return a === b;
  if (objA || objB) {
    // An array compares by its string form (JS ToPrimitive).
    const [arr, other] = objA ? [a, b] : [b, a];
    return Array.isArray(arr) ? looseEquals(text(arr), other) : false;
  }
  // Number, boolean or numeric string on at least one side: compare as numbers.
  const da = toDecimal(a);
  const db = toDecimal(b);
  return da !== null && db !== null && da.equals(db);
}

function strictEquals(a: ExprValue | undefined, b: ExprValue | undefined): boolean {
  if (a === undefined) a = null;
  if (b === undefined) b = null;
  const numA = isDecimal(a) || typeof a === 'number';
  const numB = isDecimal(b) || typeof b === 'number';
  if (numA || numB) return numA && numB && toDecimal(a)!.equals(toDecimal(b)!);
  return a === b;
}

/** `<` family: numbers when both sides are numeric, otherwise string order (like JS). */
/** A plain decimal number written as text: how money and decimals travel ("125000.00"). */
const NUMERIC_TEXT = /^-?\d+(\.\d+)?$/;

function compare(a: ExprValue | undefined, b: ExprValue | undefined): number | null {
  // Two strings compare as text (dates "2026-12-04" order correctly) — except two numeric
  // strings, which compare as numbers: money is a string, and "900.00" < "500000".
  const bothStrings =
    typeof a === 'string' &&
    typeof b === 'string' &&
    !(NUMERIC_TEXT.test(a) && NUMERIC_TEXT.test(b));
  if (!bothStrings) {
    const da = toDecimal(a);
    const db = toDecimal(b);
    if (da && db) return da.comparedTo(db);
    return null; // NaN comparisons are false
  }
  const sa = a;
  const sb = b;
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

// ------------------------------------------------------------------ dates

const DATE = /^(\d{4})-(\d{2})-(\d{2})/;

function parseDate(v: ExprValue | undefined, op: string): Date {
  const m = typeof v === 'string' ? DATE.exec(v) : null;
  if (m) {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    if (d.getUTCDate() === Number(m[3])) return d;
  }
  throw new ExprError('invalid_date', `"${op}" needs a date (YYYY-MM-DD), got ${describe(v)}`);
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

// ------------------------------------------------------------------ evaluation

type Data = ExprValue | undefined;

interface Run {
  steps: number;
  options: EvalOptions;
}

function getVar(data: Data, path: string): ExprValue | undefined {
  if (path === '') return data;
  let current: Data = data;
  const parts = path.split('.');
  for (const [i, part] of parts.entries()) {
    // Dotted keys (settings are `settings["accounting.limit"]`): the rest of the path as one key.
    if (
      i > 0 &&
      i < parts.length - 1 &&
      current !== null &&
      typeof current === 'object' &&
      !Array.isArray(current) &&
      !isDecimal(current)
    ) {
      const rest = parts.slice(i).join('.');
      if (Object.prototype.hasOwnProperty.call(current, rest)) {
        return (current as Record<string, ExprValue>)[rest];
      }
    }
    if (
      current === null ||
      current === undefined ||
      typeof current !== 'object' ||
      isDecimal(current)
    ) {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(part)) return undefined;
      // nosemgrep: javascript.lang.security.audit.prototype-pollution.prototype-pollution-loop.prototype-pollution-loop -- read-only, array index checked to be digits
      current = current[Number(part)];
    } else {
      if (!Object.prototype.hasOwnProperty.call(current, part)) return undefined;
      // nosemgrep: javascript.lang.security.audit.prototype-pollution.prototype-pollution-loop.prototype-pollution-loop -- read-only, own properties only (checked above)
      current = (current as Record<string, ExprValue>)[part];
    }
  }
  return current;
}

function guardLength<T extends string | unknown[]>(value: T): T {
  if (value.length > EVAL_LIMITS.maxLength) {
    throw new ExprError('too_long', `Result longer than ${EVAL_LIMITS.maxLength}`);
  }
  return value;
}

const asArgs = (v: Expr): Expr[] => (Array.isArray(v) ? v : [v]);

function run(expr: Expr, data: Data, r: Run): ExprValue {
  if (++r.steps > EVAL_LIMITS.maxSteps) {
    throw new ExprError('too_many_steps', `More than ${EVAL_LIMITS.maxSteps} steps`);
  }
  if (Array.isArray(expr)) return expr.map((e) => run(e, data, r));
  if (expr === null || typeof expr !== 'object') return expr;
  const op = Object.keys(expr)[0]!;
  const raw = (expr as Record<string, Expr>)[op]!;
  const args = asArgs(raw);
  const val = (i: number) => (args[i] === undefined ? undefined : run(args[i], data, r));
  const all = () => args.map((a) => run(a, data, r));

  switch (op) {
    // ---------------------------------------------------------- data access
    case 'var': {
      const path = val(0);
      const fallback = args.length > 1 ? val(1) : null;
      const key = path === null || path === undefined ? '' : text(path);
      const found = getVar(data, key);
      return found === undefined ? (fallback ?? null) : found;
    }
    case 'missing': {
      const keys = args.length === 1 && Array.isArray(val(0)) ? (val(0) as ExprValue[]) : all();
      return keys.map(text).filter((k) => {
        const v = getVar(data, k);
        return v === undefined || v === null || v === '';
      });
    }
    case 'missing_some': {
      const need = num(val(0), op).toNumber();
      const keys = (val(1) as ExprValue[] | null) ?? [];
      const missing = keys.map(text).filter((k) => {
        const v = getVar(data, k);
        return v === undefined || v === null || v === '';
      });
      return keys.length - missing.length >= need ? [] : missing;
    }

    // ---------------------------------------------------------- logic
    case 'if':
    case '?:': {
      let i = 0;
      for (; i < args.length - 1; i += 2) {
        if (truthy(val(i))) return val(i + 1) ?? null;
      }
      return i === args.length - 1 ? (val(i) ?? null) : null;
    }
    case '==':
      return looseEquals(val(0), val(1));
    case '!=':
      return !looseEquals(val(0), val(1));
    case '===':
      return strictEquals(val(0), val(1));
    case '!==':
      return !strictEquals(val(0), val(1));
    case '!':
      return !truthy(val(0));
    case '!!':
      return truthy(val(0));
    case 'or': {
      let last: ExprValue = null;
      for (let i = 0; i < args.length; i++) {
        last = val(i) ?? null;
        if (truthy(last)) return last;
      }
      return last;
    }
    case 'and': {
      let last: ExprValue = null;
      for (let i = 0; i < args.length; i++) {
        last = val(i) ?? null;
        if (!truthy(last)) return last;
      }
      return last;
    }

    // ---------------------------------------------------------- comparison
    case '>':
    case '>=':
      return cmp(op, val(0), val(1));
    case '<':
    case '<=': {
      // Three arguments = between: a < b < c (exclusive) / a <= b <= c (inclusive).
      if (args.length === 3) {
        const b = val(1);
        return cmp(op, val(0), b) && cmp(op, b, val(2));
      }
      return cmp(op, val(0), val(1));
    }
    case 'max':
    case 'min': {
      const xs = all().map((v) => num(v, op));
      if (!xs.length) return null;
      return xs.reduce((a, b) =>
        op === 'max' ? (b.greaterThan(a) ? b : a) : b.lessThan(a) ? b : a,
      );
    }

    // ---------------------------------------------------------- arithmetic (exact)
    case '+':
      return all().reduce<Decimal>((sum, v) => sum.plus(num(v, op)), new Decimal(0));
    case '*': {
      const xs = all();
      if (!xs.length) return null;
      return xs.slice(1).reduce<Decimal>((p, v) => p.times(num(v, op)), num(xs[0], op));
    }
    case '-': {
      const a = num(val(0), op);
      return args.length === 1 ? a.negated() : a.minus(num(val(1), op));
    }
    case '/': {
      const b = num(val(1), op);
      if (b.isZero()) throw new ExprError('division_by_zero', 'Division by zero');
      return num(val(0), op).dividedBy(b);
    }
    case '%': {
      const b = num(val(1), op);
      if (b.isZero()) throw new ExprError('division_by_zero', 'Division by zero');
      return num(val(0), op).modulo(b);
    }

    // ---------------------------------------------------------- arrays
    case 'map':
    case 'filter':
    case 'all':
    case 'none':
    case 'some': {
      const list = val(0);
      const items = Array.isArray(list) ? list : [];
      const fn = args[1];
      if (fn === undefined)
        throw new ExprError('invalid_expression', `"${op}" needs a list and an expression`);
      const test = (item: ExprValue) => truthy(run(fn, item, r));
      switch (op) {
        case 'map':
          return guardLength(items.map((item) => run(fn, item, r)));
        case 'filter':
          return items.filter(test);
        case 'all':
          return items.length > 0 && items.every(test);
        case 'none':
          return !items.some(test);
        default:
          return items.some(test);
      }
    }
    case 'reduce': {
      const list = val(0);
      const items = Array.isArray(list) ? list : [];
      const fn = args[1];
      if (fn === undefined)
        throw new ExprError('invalid_expression', '"reduce" needs a list and an expression');
      let accumulator: ExprValue = val(2) ?? null;
      for (const current of items) accumulator = run(fn, { current, accumulator }, r);
      return accumulator;
    }
    case 'merge':
      return guardLength(all().flatMap((v) => (Array.isArray(v) ? v : [v])));
    case 'in': {
      const needle = val(0);
      const hay = val(1);
      if (Array.isArray(hay)) return hay.some((h) => strictEquals(h, needle));
      return typeof hay === 'string' ? hay.includes(text(needle)) : false;
    }

    // ---------------------------------------------------------- strings
    case 'cat':
      return guardLength(all().map(text).join(''));
    case 'substr': {
      const s = text(val(0));
      const start = num(val(1) ?? 0, op).toNumber();
      const from = start < 0 ? Math.max(0, s.length + start) : start;
      if (args.length < 3) return s.slice(from);
      const len = num(val(2), op).toNumber();
      return len < 0 ? s.slice(from, s.length + len) : s.slice(from, from + len);
    }

    // ---------------------------------------------------------- custom (03 §4.1)
    case 'round': {
      // Half-up to `places` decimals (default 0) — the commercial rule, never banker's.
      const places = args.length > 1 ? num(val(1), op).toNumber() : 0;
      if (!Number.isInteger(places) || places < 0 || places > 20) {
        throw new ExprError('invalid_expression', '"round" places must be a whole number 0–20');
      }
      return num(val(0), op).toDecimalPlaces(places, Decimal.ROUND_HALF_UP);
    }
    case 'daysBetween': {
      // Whole days from the first date to the second (negative when the second is earlier).
      const a = parseDate(val(0), op);
      const b = parseDate(val(1), op);
      return new Decimal((b.getTime() - a.getTime()) / 86_400_000);
    }
    case 'addMonths': {
      // Calendar months; the day is kept or clamped to the month's end (31 Jan + 1 → 28/29 Feb).
      const d = parseDate(val(0), op);
      const n = num(val(1), op);
      if (!n.isInteger())
        throw new ExprError('invalid_expression', '"addMonths" adds whole months');
      const months = d.getUTCMonth() + n.toNumber();
      const year = d.getUTCFullYear() + Math.floor(months / 12);
      const month = ((months % 12) + 12) % 12;
      const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      return ymd(new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), last))));
    }
    case 'lookup': {
      const [entity, id, field] = [text(val(0)), val(1), text(val(2))];
      if (id === null || id === undefined || id === '') return null;
      const resolver = r.options.lookup;
      const found = resolver?.(entity, text(id), field);
      if (found === undefined) {
        throw new ExprError('lookup_unavailable', `No value for ${entity}.${field} of ${text(id)}`);
      }
      return found;
    }
    case 'sum': {
      // Child-table total: {"sum": [{"var": "installments"}, "amount"]}, or a list of numbers.
      const list = val(0);
      const items = Array.isArray(list) ? list : [];
      const field = args.length > 1 ? text(val(1)) : null;
      return items.reduce<Decimal>(
        (total, item) => total.plus(num(field ? (getVar(item, field) ?? null) : item, op)),
        new Decimal(0),
      );
    }
    default:
      throw new ExprError('invalid_expression', `Unknown operator "${op}"`);
  }

  function cmp(name: string, a: ExprValue | undefined, b: ExprValue | undefined): boolean {
    const c = compare(a, b);
    if (c === null) return false;
    switch (name) {
      case '>':
        return c > 0;
      case '>=':
        return c >= 0;
      case '<':
        return c < 0;
      default:
        return c <= 0;
    }
  }
}

/**
 * Evaluates an expression against data (record fields, `parent`, `user`, `company`, `today`,
 * `settings` — see `exprContext`). Throws `ExprError` for invalid expressions, non-numbers in
 * arithmetic, division by zero, bad dates, missing lookups and exceeded limits.
 */
export function evaluate(
  expr: unknown,
  data: ExprValue = {},
  options: EvalOptions = {},
): ExprValue {
  if (!options.trusted) {
    const checked = ExprSchema.safeParse(expr);
    if (!checked.success) {
      throw new ExprError(
        'invalid_expression',
        checked.error.issues[0]?.message ?? 'Invalid expression',
      );
    }
  }
  return run(expr as Expr, data, { steps: 0, options });
}

/** Evaluates a condition (`required`, `visibleIf`, workflow conditions) to a boolean. */
export function evaluateCondition(
  expr: unknown,
  data: ExprValue = {},
  options: EvalOptions = {},
): boolean {
  return truthy(evaluate(expr, data, options));
}

/** Decimals → plain strings ("1250000.5"), recursively — for JSON responses and storage. */
export function toJsonValue(
  value: ExprValue,
): string | number | boolean | null | unknown[] | Record<string, unknown> {
  if (isDecimal(value)) return value.toString();
  if (Array.isArray(value)) return value.map(toJsonValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toJsonValue(v)]));
  }
  return value;
}

export interface ExprContextInput {
  record: Record<string, ExprValue>;
  parent?: Record<string, ExprValue> | null;
  user?: Record<string, ExprValue> | null;
  company?: Record<string, ExprValue> | null;
  settings?: Record<string, ExprValue> | null;
  /** Business date YYYY-MM-DD (the caller's "today" in Asia/Dhaka). */
  today: string;
}

/**
 * The data an expression sees (03 §4.1): the record's own fields at the top, plus `parent.*`,
 * `user.*`, `company.*`, `settings.*` and `today`. Those names win over record fields.
 */
export function exprContext(input: ExprContextInput): Record<string, ExprValue> {
  return {
    ...input.record,
    parent: input.parent ?? null,
    user: input.user ?? null,
    company: input.company ?? null,
    settings: input.settings ?? null,
    today: input.today,
  };
}
