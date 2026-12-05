// Report preview on SAMPLE data (docs/04 §3.1 (10), wireframe studio-report-builder.md, P3-11).
// Studio never reads client production data: the control plane runs a report definition in
// memory over sample records (`sampleRecords` from @nexus/core-metadata) with the same
// semantics as the SQL compiler — field paths through lookups, parameter filters (an optional
// filter without a value is not applied), groupBy with aggregates, order and limit. Money and
// decimal aggregates are exact (decimal.js), never floats.
import { Decimal } from '@nexus/contracts';
import type { EntityDefinition, ReportDefinition } from '@nexus/core-metadata';

import { ReportError } from './compile.js';

export interface PreviewInput {
  entity: (key: string) => EntityDefinition | undefined;
  /** Sample rows per entity key (lookups join on `id`). */
  rows: (key: string) => readonly Record<string, unknown>[];
  params: Record<string, unknown>;
  limit: number;
}

export interface PreviewResult {
  columns: {
    key: string;
    label: ReportDefinition['columns'][number]['label'];
    format: string | null;
  }[];
  rows: Record<string, unknown>[];
  /** Totals of the numeric columns (sum of the shown values). */
  totals: Record<string, string>;
  truncated: boolean;
}

const AGG = /^(sum|count|avg|min|max)\((\*|[a-z][a-z0-9_.]*)\)$/;
const NUMERIC = new Set(['int', 'decimal', 'money', 'percent']);

/** Text of a scalar value (objects never reach filters; they compare as JSON). */
const str = (v: unknown): string =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function previewReport(def: ReportDefinition, input: PreviewInput): PreviewResult {
  if (!('entity' in def.source)) {
    throw new ReportError([
      {
        path: 'source',
        code: 'sql_view',
        message: 'Vendor SQL view reports have no sample preview',
      },
    ]);
  }
  const base = input.entity(def.source.entity);
  if (!base)
    throw new ReportError([
      { path: 'source.entity', code: 'unknown_entity', message: 'Unknown source entity' },
    ]);
  const indexes = new Map<string, Map<string, Record<string, unknown>>>();
  const byId = (key: string) => {
    let idx = indexes.get(key);
    if (!idx) {
      idx = new Map(input.rows(key).map((r) => [String(r['id']), r]));
      indexes.set(key, idx);
    }
    return idx;
  };
  const numeric = new Set<string>();

  /** Value of a path on a base row, following lookups. */
  const read = (row: Record<string, unknown>, path: string): unknown => {
    const parts = path.split('.');
    let entity: EntityDefinition | undefined = base;
    let current: Record<string, unknown> | undefined = row;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      if (!current || !entity) return null;
      if (part === 'cf' && i === parts.length - 2) return current[parts[i + 1]!] ?? null;
      if (i === parts.length - 1) return current[part] ?? null;
      const f = entity.fields.find((x) => x.key === part);
      if (!f?.lookup) return null;
      current = byId(f.lookup.entity).get(String(current[part]));
      entity = input.entity(f.lookup.entity);
    }
    return null;
  };
  const typeOf = (path: string): string | null => {
    const parts = path.split('.').filter((p) => p !== 'cf');
    let entity: EntityDefinition | undefined = base;
    for (let i = 0; i < parts.length; i++) {
      const f: EntityDefinition['fields'][number] | undefined = entity?.fields.find(
        (x) => x.key === parts[i],
      );
      if (!f) return null;
      if (i === parts.length - 1) return f.type;
      entity = f.lookup ? input.entity(f.lookup.entity) : undefined;
    }
    return null;
  };

  // ---------------------------------------------------------------- filters
  const params = new Map(def.params.map((p) => [p.key, p]));
  const problems: ReportError['details'] = [];
  const tests: ((row: Record<string, unknown>) => boolean)[] = [];
  def.filters.forEach((flt) => {
    let value: unknown;
    if (flt.param) {
      value = input.params[flt.param] ?? params.get(flt.param)?.default;
      if (isEmpty(value)) {
        if (flt.required)
          problems.push({ path: `params.${flt.param}`, code: 'required', message: 'Required' });
        return;
      }
    } else if (flt.op !== 'is_null' && flt.op !== 'not_null') return;
    const cmp = (a: unknown, b: unknown) => {
      const t = typeOf(flt.field);
      if (t && NUMERIC.has(t)) return new Decimal(str(a) || '0').cmp(new Decimal(str(b) || '0'));
      return str(a).localeCompare(str(b));
    };
    tests.push((row) => {
      const v = read(row, flt.field);
      switch (flt.op) {
        case 'eq':
          return cmp(v, value) === 0;
        case 'ne':
          return cmp(v, value) !== 0;
        case 'gt':
          return !isEmpty(v) && cmp(v, value) > 0;
        case 'gte':
          return !isEmpty(v) && cmp(v, value) >= 0;
        case 'lt':
          return !isEmpty(v) && cmp(v, value) < 0;
        case 'lte':
          return !isEmpty(v) && cmp(v, value) <= 0;
        case 'in':
          return Array.isArray(value) && value.some((x) => cmp(v, x) === 0);
        case 'between':
          return (
            Array.isArray(value) && !isEmpty(v) && cmp(v, value[0]) >= 0 && cmp(v, value[1]) <= 0
          );
        case 'contains':
          return str(v).toLowerCase().includes(str(value).toLowerCase());
        case 'is_null':
          return isEmpty(v);
        case 'not_null':
          return !isEmpty(v);
      }
    });
  });
  if (problems.length) throw new ReportError(problems);
  // Inner joins drop base rows whose lookup is empty or points nowhere (as in SQL).
  for (const j of def.source.joins) {
    if (j.type === 'inner') tests.push((row) => !isEmpty(read(row, `${j.path}.id`)));
  }
  const rows = input.rows(base.key).filter((r) => tests.every((test) => test(r)));

  // ---------------------------------------------------------------- columns
  const cols = def.columns.map((c) => {
    const m = AGG.exec(c.expr);
    const fn = m?.[1] ?? null;
    const path = m ? m[2]! : c.expr;
    const type = path === '*' ? 'int' : typeOf(path);
    if (fn === 'count' || (type && NUMERIC.has(type))) numeric.add(c.key);
    return { def: c, fn, path };
  });
  const aggregated = cols.some((c) => c.fn);
  const aggregate = (fn: string, path: string, group: Record<string, unknown>[]): unknown => {
    if (fn === 'count')
      return path === '*' ? group.length : group.filter((r) => !isEmpty(read(r, path))).length;
    const values = group.map((r) => read(r, path)).filter((v) => !isEmpty(v));
    if (!values.length) return null;
    const type = typeOf(path);
    if (type && NUMERIC.has(type)) {
      const nums = values.map((v) => new Decimal(String(v)));
      const scale = type === 'int' ? 0 : 2;
      if (fn === 'sum') return nums.reduce((a, b) => a.plus(b), new Decimal(0)).toFixed(scale);
      if (fn === 'avg')
        return nums
          .reduce((a, b) => a.plus(b), new Decimal(0))
          .div(nums.length)
          .toFixed(2);
      if (fn === 'min') return Decimal.min(...nums).toFixed(scale);
      return Decimal.max(...nums).toFixed(scale);
    }
    const sorted = values.map(String).sort();
    return fn === 'min' ? sorted[0] : sorted[sorted.length - 1];
  };

  let out: Record<string, unknown>[];
  if (aggregated || def.groupBy.length) {
    const groups = new Map<string, Record<string, unknown>[]>();
    for (const r of rows) {
      const key = JSON.stringify(def.groupBy.map((g) => read(r, g)));
      const list = groups.get(key);
      if (list) list.push(r);
      else groups.set(key, [r]);
    }
    if (!def.groupBy.length && !groups.size) groups.set('[]', []);
    out = [...groups.values()].map((group) =>
      Object.fromEntries(
        cols.map((c) => [
          c.def.key,
          c.fn ? aggregate(c.fn, c.path, group) : group[0] ? read(group[0], c.path) : null,
        ]),
      ),
    );
  } else {
    out = rows.map((r) => Object.fromEntries(cols.map((c) => [c.def.key, read(r, c.path)])));
  }

  // ---------------------------------------------------------------- order, limit, totals
  const keyOfExpr = (expr: string) => cols.find((c) => c.def.expr === expr)?.def.key;
  for (const o of [...def.orderBy].reverse()) {
    const key = keyOfExpr(o.expr);
    if (!key) continue;
    const dir = o.dir === 'desc' ? -1 : 1;
    out.sort((a, b) => {
      const x = a[key];
      const y = b[key];
      if (isEmpty(x) && isEmpty(y)) return 0;
      if (isEmpty(x)) return 1;
      if (isEmpty(y)) return -1;
      const c = numeric.has(key)
        ? new Decimal(String(x)).cmp(new Decimal(String(y)))
        : String(x).localeCompare(String(y));
      return c * dir;
    });
  }
  const truncated = out.length > input.limit;
  out = out.slice(0, input.limit);
  const totals: Record<string, string> = {};
  for (const c of cols) {
    if (!numeric.has(c.def.key) || (!c.fn && aggregated)) continue;
    if (c.fn === 'avg' || c.fn === 'min' || c.fn === 'max') continue;
    const sum = out.reduce(
      (acc, r) => (isEmpty(r[c.def.key]) ? acc : acc.plus(String(r[c.def.key]))),
      new Decimal(0),
    );
    totals[c.def.key] =
      c.fn === 'count' || typeOf(c.path) === 'int' ? sum.toFixed(0) : sum.toFixed(2);
  }
  return {
    columns: def.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
    rows: out,
    totals,
    truncated,
  };
}
