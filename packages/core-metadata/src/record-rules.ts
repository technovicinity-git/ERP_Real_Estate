// Record rules shared by the form renderer and the API (03 §4.1, P2-09): which fields are
// hidden / required / read-only for a record right now, formula values, and the validation of a
// whole record (types, conditional required, custom rules, child rows). The browser runs it for
// immediate feedback; the server runs its own pass with the same functions and decides.
import type { EntityDefinition, FieldDefinition } from './entity.js';
import {
  evaluate,
  evaluateCondition,
  exprContext,
  type ExprValue,
  toJsonValue,
} from './evaluator.js';
import {
  FieldProblems,
  isEmptyValue,
  normalizeFieldValue,
  outputFieldValue,
} from './field-values.js';

export interface RuleContext {
  parent?: Record<string, unknown> | null;
  user?: Record<string, unknown> | null;
  company?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
  /** Business date `YYYY-MM-DD`. */
  today: string;
}

export interface FieldFlags {
  hidden: boolean;
  required: boolean;
  readOnly: boolean;
}

/** Per-placement overrides a form item may carry (03 §6). */
export type FieldOverrides = {
  [K in 'required' | 'readOnly' | 'hidden' | 'label' | 'help']?: FieldDefinition[K] | undefined;
};

const isExpr = (v: unknown) => typeof v === 'object' && v !== null;

function vars(record: Record<string, unknown>, ctx: RuleContext) {
  return exprContext({
    record,
    parent: ctx.parent ?? null,
    user: ctx.user ?? null,
    company: ctx.company ?? null,
    settings: ctx.settings ?? null,
    today: ctx.today,
  } as unknown as Parameters<typeof exprContext>[0]);
}

/** A condition, false when it can't be evaluated (missing lookup data…). */
export function condition(
  expr: unknown,
  record: Record<string, unknown>,
  ctx: RuleContext,
): boolean {
  if (expr === true || expr === false) return expr;
  if (!isExpr(expr)) return false;
  try {
    return evaluateCondition(expr, vars(record, ctx), { trusted: true });
  } catch {
    return false;
  }
}

export function fieldFlags(
  field: FieldDefinition,
  record: Record<string, unknown>,
  ctx: RuleContext,
  overrides: FieldOverrides = {},
): FieldFlags {
  const pick = <K extends 'hidden' | 'required' | 'readOnly'>(k: K) => overrides[k] ?? field[k];
  const computed = field.type === 'formula' || field.type === 'rollup';
  return {
    hidden: condition(pick('hidden') ?? false, record, ctx),
    required: !computed && condition(pick('required') ?? false, record, ctx),
    readOnly: computed || condition(pick('readOnly') ?? false, record, ctx),
  };
}

/** A formula's value, money-like numbers at the field's precision (default 2). */
export function formulaValue(
  field: FieldDefinition,
  record: Record<string, unknown>,
  ctx: RuleContext,
): unknown {
  if (!field.formula) return null;
  let value: unknown;
  try {
    value = evaluate(field.formula, vars(record, ctx), { trusted: true });
  } catch {
    return null;
  }
  const json = toJsonValue(value as ExprValue);
  if (json === null || json === undefined) return null;
  if (typeof json === 'string' && /^-?\d+(\.\d+)?$/.test(json)) {
    return outputFieldValue({ ...field, type: 'decimal', precision: field.precision ?? 2 }, json);
  }
  return json;
}

/**
 * Default values of a new record, as the API applies them (fixed values and expressions such
 * as `{ "var": "today" }`); child tables and fields whose default can't be evaluated are left out.
 */
export function recordDefaults(
  entity: EntityDefinition,
  ctx: RuleContext,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of entity.fields) {
    if (f.default === undefined || f.type === 'table') continue;
    if (!isExpr(f.default)) {
      out[f.key] = f.default;
      continue;
    }
    try {
      const value = toJsonValue(evaluate(f.default, vars(out, ctx), { trusted: true }));
      if (value !== null && value !== undefined) out[f.key] = value;
    } catch {
      // A default that needs data the browser doesn't have: the server fills it.
    }
  }
  return out;
}

/** The record with every formula (re)computed, in field order. */
export function withFormulas(
  entity: EntityDefinition,
  record: Record<string, unknown>,
  ctx: RuleContext,
) {
  const out = { ...record };
  for (const f of entity.fields) if (f.type === 'formula') out[f.key] = formulaValue(f, out, ctx);
  return out;
}

export interface ValidationOptions {
  /** Child entity definitions by table-field key. */
  children?: Record<string, EntityDefinition>;
  /** Form overrides by field key. */
  overrides?: Record<string, FieldOverrides>;
}

/**
 * Problems of a whole record as the API would report them (`path` = field key,
 * `lines[2].amount` for child rows). Lookup existence is the server's job.
 */
export function validateRecord(
  entity: EntityDefinition,
  record: Record<string, unknown>,
  ctx: RuleContext,
  options: ValidationOptions = {},
): FieldProblems {
  const problems = new FieldProblems();
  const values = withFormulas(entity, record, ctx);
  for (const f of entity.fields) {
    if (f.type === 'formula' || f.type === 'rollup') continue;
    const flags = fieldFlags(f, values, ctx, options.overrides?.[f.key]);
    if (f.type === 'table') {
      const child = options.children?.[f.key];
      const rows = Array.isArray(values[f.key]) ? (values[f.key] as Record<string, unknown>[]) : [];
      if (flags.required && !flags.hidden && rows.length === 0)
        problems.add(f.key, 'required', 'Add at least one row');
      if (!child) continue;
      rows.forEach((row, i) => {
        for (const cf of child.fields) {
          if (cf.type === 'table' || cf.type === 'formula' || cf.type === 'rollup') continue;
          if (cf.key === f.table?.parentField) continue;
          const path = `${f.key}[${i}].${cf.key}`;
          const raw = row[cf.key];
          if (!isEmptyValue(raw)) normalizeFieldValue(cf, raw, path, problems);
          if (cf.required === true && isEmptyValue(raw) && !problems.has(path))
            problems.add(path, 'required', 'Required');
        }
      });
      continue;
    }
    const raw = values[f.key];
    if (!isEmptyValue(raw)) normalizeFieldValue(f, raw, f.key, problems);
    if (flags.required && !flags.hidden && isEmptyValue(raw) && !problems.has(f.key)) {
      problems.add(f.key, 'required', 'Required');
    }
    if (
      f.validation?.custom &&
      !isEmptyValue(raw) &&
      !problems.has(f.key) &&
      !condition(f.validation.custom, values, ctx)
    ) {
      problems.add(f.key, 'custom', f.validation.message?.en ?? 'Invalid value');
    }
  }
  return problems;
}
