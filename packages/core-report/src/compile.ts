// Report compiler (docs/03 §12, P2-15): a ReportDefinition + parameter values → one
// parameterised SQL query. Safe by construction:
//   - every column/filter/group/order path is resolved through ENTITY METADATA (fields that
//     exist and are stored); unknown or computed fields are refused; identifiers are quoted;
//   - lookups are joined by their id (left by default, `inner` when declared), soft-deleted and
//     other-tenant rows never join;
//   - parameter values are checked against the parameter's field type and bound as parameters;
//   - the base rows are limited to the tenant, the caller's companies and the caller's row scope;
//   - free SQL exists only as a vendor view name (`sqlView`), validated by the schema.
import type { Filter, ScopePredicate, ScopeTerm } from '@nexus/contracts';
import {
  type EntityDefinition,
  type FieldDefinition,
  FieldProblems,
  normalizeFieldValue,
  type ReportDefinition,
} from '@nexus/core-metadata';
import {
  cfExpression,
  cfValueKind,
  columnType,
  compileFilter,
  FilterFieldError,
  type ResolvedField,
  type ScopeColumns,
  scopeToSql,
  type ValueKind,
} from '@nexus/db';
import { type SQL, sql } from 'drizzle-orm';

export class ReportError extends Error {
  constructor(readonly details: { path: string; code: string; message: string }[]) {
    super(details[0]?.message ?? 'Invalid report');
    this.name = 'ReportError';
  }
}

const SCOPE_COLUMN: Record<ScopeTerm['kind'], keyof ScopeColumns> = {
  own: 'owner',
  team: 'owner',
  branch: 'branch',
  project: 'project',
  company: 'company',
  self: 'party',
};

/** The predicate without the terms a view can't apply (fail closed: they match nothing). */
export function usableScope(scope: ScopePredicate, columns: ScopeColumns): ScopePredicate {
  if (scope.kind !== 'any') return scope;
  const terms = scope.terms.filter((term) => columns[SCOPE_COLUMN[term.kind]] !== undefined);
  return terms.length ? { kind: 'any', terms } : { kind: 'none' };
}

export interface CompileContext {
  entity: (key: string) => EntityDefinition | undefined;
  tenantId: string;
  /** Companies the rows may belong to (company-scoped entities / views). */
  companyIds: readonly string[];
  /** The caller's row scope on the base entity; undefined = system run (company scope only). */
  scope?: ScopePredicate;
  params: Record<string, unknown>;
  today: string;
  limit: number;
}

export interface ReportColumn {
  key: string;
  label: ReportDefinition['columns'][number]['label'];
  format: ReportDefinition['columns'][number]['format'] | null;
  aggregate: string | null;
  /** The base/joined entity field the column shows (for field access), null for aggregates over `*`. */
  source: {
    entity: string;
    permissionsKey: string;
    field: string;
    storage: 'column' | 'cf';
  } | null;
}

export interface CompiledReport {
  sql: SQL;
  columns: ReportColumn[];
}

const SYSTEM: Record<string, ValueKind> = {
  id: 'uuid',
  created_at: 'timestamptz',
  updated_at: 'timestamptz',
  created_by: 'uuid',
  updated_by: 'uuid',
};

const AGG = /^(sum|count|avg|min|max)\((\*|[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*){0,2})\)$/;

function kindOf(f: FieldDefinition): ValueKind {
  if (f.storage === 'cf') {
    const k = cfValueKind(f.type);
    return k === 'json' ? 'json' : k;
  }
  const t = columnType(f.type);
  if (t === 'uuid') return 'uuid';
  if (t === 'boolean') return 'boolean';
  if (t === 'date') return 'date';
  if (t?.startsWith('timestamp')) return 'timestamptz';
  if (t?.startsWith('numeric') || t === 'bigint') return 'numeric';
  if (t === 'jsonb') return 'json';
  return 'text';
}

/** Where a field's value lives in its table (mirrors the generic API). */
function stored(e: EntityDefinition, f: FieldDefinition): 'column' | 'cf' | null {
  if (f.type === 'table' || f.type === 'rollup') return null;
  if (f.storage === 'cf') return 'cf';
  if (f.type === 'formula' && e.isCustom) return null;
  return 'column';
}

export function compileReport(def: ReportDefinition, ctx: CompileContext): CompiledReport {
  const problems: ReportError['details'] = [];
  const fail = (path: string, code: string, message: string) => {
    problems.push({ path, code, message });
    return sql`null`;
  };

  // ---------------------------------------------------------------- source
  const isView = 'sqlView' in def.source;
  const base = isView ? undefined : ctx.entity((def.source as { entity: string }).entity);
  if (!isView && !base)
    throw new ReportError([
      { path: 'source.entity', code: 'unknown_entity', message: 'Unknown source entity' },
    ]);
  const declaredJoins = new Map(
    isView
      ? []
      : (def.source as { joins: { path: string; type: 'inner' | 'left' }[] }).joins.map((j) => [
          j.path,
          j.type,
        ]),
  );
  const joins: { alias: string; sql: SQL }[] = [];
  const aliasOf = new Map<string, { alias: string; entity: EntityDefinition }>();
  let aliasSeq = 0;

  /** A field path → SQL expression (joining lookups on the way). */
  const resolve = (
    path: string,
    at: string,
  ): ResolvedField & { column: ReportColumn['source'] } => {
    if (isView) {
      if (path.includes('.')) {
        fail(at, 'invalid_path', `"${path}": views have plain columns`);
        return { expr: sql`null`, kind: 'text', column: null };
      }
      return {
        expr: sql`${sql.identifier('v')}.${sql.identifier(path)}`,
        kind: 'text',
        column: null,
      };
    }
    const segments = path.split('.');
    let entity = base!;
    let alias = 't';
    let prefix = '';
    for (let i = 0; i < segments.length - 1; i++) {
      const seg = segments[i]!;
      const f = entity.fields.find((x) => x.key === seg);
      if (!f || f.type !== 'lookup' || !f.lookup || stored(entity, f) !== 'column') {
        fail(
          at,
          'invalid_path',
          `"${segments.slice(0, i + 1).join('.')}" is not a lookup of ${entity.key}`,
        );
        return { expr: sql`null`, kind: 'text', column: null };
      }
      prefix = prefix ? `${prefix}.${seg}` : seg;
      let joined = aliasOf.get(prefix);
      if (!joined) {
        const target = ctx.entity(f.lookup.entity);
        if (!target) {
          fail(at, 'unknown_entity', `No entity ${f.lookup.entity}`);
          return { expr: sql`null`, kind: 'text', column: null };
        }
        const name = `j${++aliasSeq}`;
        const type =
          declaredJoins.get(prefix) === 'inner' ? sql.raw('inner join') : sql.raw('left join');
        const j = sql.identifier(name);
        joins.push({
          alias: name,
          sql: sql`${type} ${sql.identifier(target.table)} ${j} on ${j}."id" = ${sql.identifier(alias)}.${sql.identifier(seg)} and ${j}."deleted_at" is null and ${j}."tenant_id" = ${ctx.tenantId}::uuid`,
        });
        joined = { alias: name, entity: target };
        aliasOf.set(prefix, joined);
      }
      entity = joined.entity;
      alias = joined.alias;
    }
    const last = segments[segments.length - 1]!;
    const a = sql.identifier(alias);
    if (SYSTEM[last])
      return { expr: sql`${a}.${sql.identifier(last)}`, kind: SYSTEM[last], column: null };
    const f = entity.fields.find((x) => x.key === last);
    const where = f ? stored(entity, f) : null;
    if (!f || !where) {
      fail(at, 'unknown_field', `${entity.key} has no reportable field "${last}"`);
      return { expr: sql`null`, kind: 'text', column: null };
    }
    const expr =
      where === 'cf'
        ? cfExpression(f.key, f.type, `"${alias}"`)
        : sql`${a}.${sql.identifier(f.key)}`;
    return {
      expr,
      kind: kindOf(f),
      ...(f.type === 'multiselect' || f.type === 'multilookup' ? { array: true } : {}),
      column: {
        entity: entity.key,
        permissionsKey: entity.permissionsKey,
        field: f.key,
        storage: where,
      },
    };
  };

  /** A column/order expression: a path or an aggregate of one. */
  const expression = (text: string, at: string) => {
    const m = AGG.exec(text);
    if (!m) return { ...resolve(text, at), aggregate: null as string | null };
    const [, fn, arg] = m;
    if (arg === '*') {
      if (fn !== 'count') fail(at, 'invalid_aggregate', `${fn}(*) is not allowed`);
      return {
        expr: sql`count(*)`,
        kind: 'numeric' as ValueKind,
        column: null,
        aggregate: 'count',
      };
    }
    const r = resolve(arg!, at);
    return {
      ...r,
      expr: sql`${sql.raw(fn!)}(${r.expr})`,
      kind: fn === 'count' ? ('numeric' as ValueKind) : r.kind,
      aggregate: fn!,
    };
  };

  // ---------------------------------------------------------------- columns, grouping, order
  const columns: ReportColumn[] = [];
  const selects: SQL[] = [];
  const resolvedColumns = def.columns.map((c, i) => {
    const r = expression(c.expr, `columns.${i}`);
    columns.push({
      key: c.key,
      label: c.label,
      format: c.format ?? null,
      aggregate: r.aggregate ?? c.aggregate ?? null,
      source: r.column,
    });
    selects.push(sql`${r.expr} as ${sql.identifier(c.key)}`);
    return { def: c, ...r };
  });
  const aggregated = resolvedColumns.some((c) => c.aggregate);
  const groupBy = def.groupBy.map((g, i) => resolve(g, `groupBy.${i}`).expr);
  if (aggregated) {
    resolvedColumns.forEach((c, i) => {
      if (!c.aggregate && !def.groupBy.includes(c.def.expr)) {
        fail(`columns.${i}`, 'not_grouped', `"${c.def.expr}" must be in groupBy or aggregated`);
      }
    });
  }
  const orderBy = def.orderBy.map(
    (o, i) =>
      sql`${expression(o.expr, `orderBy.${i}`).expr} ${sql.raw(o.dir === 'desc' ? 'desc nulls last' : 'asc nulls last')}`,
  );

  // ---------------------------------------------------------------- filters from parameters
  const where: SQL[] = [];
  const paramDefs = new Map(def.params.map((p) => [p.key, p]));
  const values = new FieldProblems();
  def.filters.forEach((flt, i) => {
    const at = `filters.${i}`;
    let value: unknown;
    if (flt.param) {
      const p = paramDefs.get(flt.param)!;
      const raw = ctx.params[flt.param] ?? p.default;
      if (raw === undefined || raw === null || raw === '' || (Array.isArray(raw) && !raw.length)) {
        if (flt.required)
          problems.push({ path: `params.${flt.param}`, code: 'required', message: 'Required' });
        return; // an optional filter without a value is not applied
      }
      const field = {
        key: p.key,
        type: p.type,
        label: p.label,
        storage: 'column',
      } as unknown as FieldDefinition;
      const one = (v: unknown) => normalizeFieldValue(field, v, `params.${p.key}`, values);
      value = Array.isArray(raw) ? raw.map(one) : one(raw);
      if ((flt.op === 'in' || flt.op === 'between') && !Array.isArray(value)) {
        values.add(`params.${p.key}`, 'invalid_type', 'Must be a list');
      }
      if (flt.op === 'between' && Array.isArray(value) && value.length !== 2) {
        values.add(`params.${p.key}`, 'invalid_type', 'Give a from and a to value');
      }
    } else if (flt.op !== 'is_null' && flt.op !== 'not_null') {
      return; // a fixed filter needs a value: only null checks are fixed
    }
    const condition = {
      field: flt.field,
      op: flt.op,
      ...(value === undefined ? {} : { value }),
    } as Filter;
    // View columns carry no metadata: a parameter's type tells how to compare (a date
    // parameter against a date column, not text).
    const paramType = flt.param ? paramDefs.get(flt.param)?.type : undefined;
    const typed = (p: string) => {
      const r = resolve(p, at);
      return isView && paramType
        ? { ...r, kind: kindOf({ type: paramType, storage: 'column' } as FieldDefinition) }
        : r;
    };
    try {
      where.push(compileFilter(condition, typed, { today: ctx.today }));
    } catch (error) {
      if (error instanceof FilterFieldError) fail(at, 'invalid_filter', error.message);
      else throw error;
    }
  });
  problems.push(...values.details);
  if (problems.length) throw new ReportError(problems);

  // ---------------------------------------------------------------- scope
  const t = sql.identifier(isView ? 'v' : 't');
  const scoping: SQL[] = [sql`${t}."tenant_id" = ${ctx.tenantId}::uuid`];
  if (isView || base!.scope === 'company') {
    scoping.push(
      ctx.companyIds.length
        ? sql`${t}."company_id" = any(${sql.param([...ctx.companyIds])}::uuid[])`
        : sql`false`,
    );
  }
  if (!isView) scoping.push(sql`${t}."deleted_at" is null`);
  if (!isView && ctx.scope) {
    const fields = base!.scopeFields;
    scoping.push(
      scopeToSql(ctx.scope, {
        owner: sql`${t}."created_by"`,
        ...(base!.scope === 'company' ? { company: sql`${t}."company_id"` } : {}),
        ...(fields?.project ? { project: sql`${t}.${sql.identifier(fields.project)}` } : {}),
        ...(fields?.branch ? { branch: sql`${t}.${sql.identifier(fields.branch)}` } : {}),
      }),
    );
  }
  if (isView && ctx.scope) {
    // The view's declared scope columns (P5-16); kinds it has no column for match nothing.
    const declared = (def.source as { scope?: { project?: string; owner?: string } }).scope ?? {};
    const columns: ScopeColumns = {
      company: sql`${t}."company_id"`,
      ...(declared.project ? { project: sql`${t}.${sql.identifier(declared.project)}` } : {}),
      ...(declared.owner ? { owner: sql`${t}.${sql.identifier(declared.owner)}` } : {}),
    };
    scoping.push(scopeToSql(usableScope(ctx.scope, columns), columns));
  }

  const from = isView
    ? sql`${sql.identifier((def.source as { sqlView: string }).sqlView)} ${t}`
    : sql`${sql.identifier(base!.table)} ${t}`;
  const query = sql`select ${sql.join(selects, sql`, `)} from ${from}${
    joins.length
      ? sql` ${sql.join(
          joins.map((j) => j.sql),
          sql` `,
        )}`
      : sql``
  } where ${sql.join([...scoping, ...where], sql` and `)}${
    groupBy.length ? sql` group by ${sql.join(groupBy, sql`, `)}` : sql``
  }${orderBy.length ? sql` order by ${sql.join(orderBy, sql`, `)}` : sql``} limit ${Math.max(1, Math.min(ctx.limit, 100_000))}`;
  return { sql: query, columns };
}
