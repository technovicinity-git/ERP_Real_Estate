// Filter compiler (docs/07 §3, P2-07): the 07 Filter language → a parameterized SQL predicate.
// The caller resolves every field path to a safe SQL expression (a quoted column, a cf
// expression — the same one the cf index uses, a joined lookup column) and its value kind;
// values only ever travel as bind parameters, cast to the field's type.
import { addDays, type DATE_RELATIVE_VALUES, type Filter } from '@nexus/contracts';
import { type SQL, sql } from 'drizzle-orm';

export type ValueKind = 'text' | 'numeric' | 'date' | 'timestamptz' | 'boolean' | 'uuid' | 'json';

export interface ResolvedField {
  expr: SQL;
  kind: ValueKind;
  /** multiselect / multilookup: a JSON array (`contains` tests membership). */
  array?: boolean;
}

export class FilterFieldError extends Error {
  constructor(
    readonly path: string,
    message: string,
  ) {
    super(message);
    this.name = 'FilterFieldError';
  }
}

const CAST: Record<ValueKind, string> = {
  text: 'text',
  numeric: 'numeric',
  date: 'date',
  timestamptz: 'timestamptz',
  boolean: 'boolean',
  uuid: 'uuid',
  json: 'jsonb',
};

const param = (value: unknown, kind: ValueKind): SQL =>
  kind === 'json'
    ? sql`${JSON.stringify(value)}::jsonb`
    : sql`${typeof value === 'number' || typeof value === 'boolean' ? String(value) : value}::${sql.raw(CAST[kind])}`;

const listParam = (values: unknown[], kind: ValueKind): SQL =>
  sql`${sql.param(values.map((v) => (typeof v === 'number' || typeof v === 'boolean' ? String(v) : v)))}::${sql.raw(CAST[kind])}[]`;

/** First day of the week: Saturday (Bangladesh office week). */
const WEEK_START = 6;

/** [from, to) business dates of a relative range, from `today` (YYYY-MM-DD). */
export function dateRange(
  rel: (typeof DATE_RELATIVE_VALUES)[number],
  today: string,
): [string, string] {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const iso = (yy: number, mm: number, dd: number) =>
    new Date(Date.UTC(yy, mm - 1, dd)).toISOString().slice(0, 10);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const weekStart = addDays(today, -((dow - WEEK_START + 7) % 7));
  const q = Math.floor((m - 1) / 3);
  switch (rel) {
    case 'today':
      return [today, addDays(today, 1)];
    case 'yesterday':
      return [addDays(today, -1), today];
    case 'this_week':
      return [weekStart, addDays(weekStart, 7)];
    case 'last_week':
      return [addDays(weekStart, -7), weekStart];
    case 'this_month':
      return [iso(y, m, 1), iso(y, m + 1, 1)];
    case 'last_month':
      return [iso(y, m - 1, 1), iso(y, m, 1)];
    case 'this_quarter':
      return [iso(y, q * 3 + 1, 1), iso(y, q * 3 + 4, 1)];
    case 'last_quarter':
      return [iso(y, q * 3 - 2, 1), iso(y, q * 3 + 1, 1)];
    case 'this_year':
      return [iso(y, 1, 1), iso(y + 1, 1, 1)];
    case 'last_year':
      return [iso(y - 1, 1, 1), iso(y, 1, 1)];
    case 'last_7_days':
      return [addDays(today, -6), addDays(today, 1)];
    case 'last_30_days':
      return [addDays(today, -29), addDays(today, 1)];
    case 'last_90_days':
      return [addDays(today, -89), addDays(today, 1)];
  }
}

export function compileFilter(
  filter: Filter,
  resolve: (path: string) => ResolvedField,
  options: { today: string },
): SQL {
  if ('and' in filter) {
    return sql`(${sql.join(
      filter.and.map((f) => compileFilter(f, resolve, options)),
      sql` and `,
    )})`;
  }
  if ('or' in filter) {
    return sql`(${sql.join(
      filter.or.map((f) => compileFilter(f, resolve, options)),
      sql` or `,
    )})`;
  }
  const field = resolve(filter.field);
  const { expr, kind } = field;
  const value = 'value' in filter ? filter.value : undefined;
  switch (filter.op) {
    case 'eq':
      return sql`${expr} = ${param(value, kind)}`;
    case 'ne':
      return sql`${expr} is distinct from ${param(value, kind)}`;
    case 'gt':
      return sql`${expr} > ${param(value, kind)}`;
    case 'gte':
      return sql`${expr} >= ${param(value, kind)}`;
    case 'lt':
      return sql`${expr} < ${param(value, kind)}`;
    case 'lte':
      return sql`${expr} <= ${param(value, kind)}`;
    case 'in':
      return sql`${expr} = any(${listParam(value as unknown[], kind)})`;
    case 'nin':
      return sql`not (${expr} = any(${listParam(value as unknown[], kind)}))`;
    case 'like':
      return sql`${expr}::text like ${String(value)}`;
    case 'ilike':
      return sql`${expr}::text ilike ${String(value)}`;
    case 'contains':
      if (!field.array)
        throw new FilterFieldError(filter.field, '"contains" needs a multi-value field');
      return sql`${expr} @> ${JSON.stringify([value])}::jsonb`;
    case 'between': {
      const [from, to] = value as [unknown, unknown];
      return sql`${expr} between ${param(from, kind)} and ${param(to, kind)}`;
    }
    case 'is_null':
      return sql`${expr} is null`;
    case 'not_null':
      return sql`${expr} is not null`;
    case 'date_rel': {
      if (kind !== 'date' && kind !== 'timestamptz') {
        throw new FilterFieldError(filter.field, '"date_rel" needs a date field');
      }
      const [from, to] = dateRange(value as (typeof DATE_RELATIVE_VALUES)[number], options.today);
      return sql`${expr} >= ${param(from, kind)} and ${expr} < ${param(to, kind)}`;
    }
  }
}
