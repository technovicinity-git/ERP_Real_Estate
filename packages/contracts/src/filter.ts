// The Filter language for list/report queries (docs/07-API-SPEC.md §3), e.g.
//   { "and": [ { "field": "status", "op": "in", "value": ["available", "held"] },
//              { "or": [ { "field": "size_sft", "op": "gte", "value": 1200 }, ... ] } ] }
// This module checks syntax and limits only. Whether a field exists and may be read is
// decided later against metadata and RBAC (P2-07).
import { z } from 'zod';

import { AppError } from './errors.js';

/** `status`, `project_id`, `cf.facing`, `customer.name` — at most one relation level. */
export const FIELD_PATH_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;
export const FieldPath = z
  .string()
  .max(81)
  .regex(FIELD_PATH_PATTERN, 'Must be a field name like "status" or "customer.name"');

export const FILTER_LIMITS = {
  /** Nesting depth of and/or groups (a single condition has depth 1). */
  maxDepth: 5,
  /** Total number of conditions in one filter. */
  maxConditions: 50,
  /** Max items in an `in`/`nin` list. */
  maxListItems: 500,
  /** Max length of the raw `?filter=` JSON. */
  maxRawLength: 10_000,
} as const;

export const DATE_RELATIVE_VALUES = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'this_quarter',
  'last_quarter',
  'this_year',
  'last_year',
  'last_7_days',
  'last_30_days',
  'last_90_days',
] as const;
export const DateRelative = z.enum(DATE_RELATIVE_VALUES);

/** Money values are passed as strings ("125000.00"), so numbers here are never money. */
const Scalar = z.union([z.string().max(1000), z.number().finite(), z.boolean()]);

const condition = <Op extends string, V extends z.ZodType>(ops: readonly [Op, ...Op[]], value: V) =>
  z.strictObject({ field: FieldPath, op: z.enum(ops), value });

const ComparisonCondition = condition(['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'contains'], Scalar);
const ListCondition = condition(
  ['in', 'nin'],
  z.array(Scalar).min(1).max(FILTER_LIMITS.maxListItems),
);
const TextCondition = condition(['like', 'ilike'], z.string().min(1).max(1000));
const BetweenCondition = condition(['between'], z.tuple([Scalar, Scalar]));
const DateRelativeCondition = condition(['date_rel'], DateRelative);
const NullCondition = z.strictObject({ field: FieldPath, op: z.enum(['is_null', 'not_null']) });

export const ConditionSchema = z.union([
  ComparisonCondition,
  ListCondition,
  TextCondition,
  BetweenCondition,
  DateRelativeCondition,
  NullCondition,
]);
export type Condition = z.infer<typeof ConditionSchema>;
export type FilterOp = Condition['op'];

export type Filter = { and: Filter[] } | { or: Filter[] } | Condition;

const FilterNode: z.ZodType<Filter> = z.lazy(() =>
  z.union([
    z.strictObject({ and: z.array(FilterNode).min(1) }),
    z.strictObject({ or: z.array(FilterNode).min(1) }),
    ConditionSchema,
  ]),
);

/** A complete filter: valid syntax plus depth/size limits. */
export const FilterSchema: z.ZodType<Filter> = FilterNode.superRefine((filter, ctx) => {
  const { depth, conditions } = measure(filter);
  if (depth > FILTER_LIMITS.maxDepth) {
    ctx.addIssue({
      code: 'custom',
      message: `Filter is nested too deeply (${depth} levels, max ${FILTER_LIMITS.maxDepth})`,
    });
  }
  if (conditions > FILTER_LIMITS.maxConditions) {
    ctx.addIssue({
      code: 'custom',
      message: `Filter has too many conditions (${conditions}, max ${FILTER_LIMITS.maxConditions})`,
    });
  }
});

/**
 * Parses the URL-decoded `?filter=` value. Throws `BAD_REQUEST` for oversize input or
 * invalid JSON, and `VALIDATION_FAILED` (with per-path details) for an invalid filter.
 */
export function parseFilterParam(raw: string): Filter {
  if (raw.length > FILTER_LIMITS.maxRawLength) {
    throw new AppError(
      'BAD_REQUEST',
      `Filter is too long (max ${FILTER_LIMITS.maxRawLength} characters)`,
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (cause) {
    throw new AppError('BAD_REQUEST', 'Filter is not valid JSON', { cause });
  }
  // Check depth on the raw value first, so a deeply nested payload can't exhaust the stack
  // inside the recursive schema.
  const depth = rawDepth(json);
  if (depth > FILTER_LIMITS.maxDepth) {
    throw new AppError(
      'VALIDATION_FAILED',
      `Filter is nested too deeply (${depth} levels, max ${FILTER_LIMITS.maxDepth})`,
    );
  }
  const result = FilterSchema.safeParse(json);
  if (!result.success) throw AppError.fromZod(result.error, 'Filter is invalid');
  return result.data;
}

/** Depth and condition count of a parsed filter. */
export function measure(filter: Filter): { depth: number; conditions: number } {
  const children = 'and' in filter ? filter.and : 'or' in filter ? filter.or : null;
  if (!children) return { depth: 1, conditions: 1 };
  let depth = 0;
  let conditions = 0;
  for (const child of children) {
    const m = measure(child);
    depth = Math.max(depth, m.depth);
    conditions += m.conditions;
  }
  return { depth: depth + 1, conditions };
}

/** Iterative depth of nested and/or groups in untrusted JSON (no recursion). */
function rawDepth(value: unknown): number {
  let max = 0;
  const stack: { node: unknown; depth: number }[] = [{ node: value, depth: 1 }];
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    max = Math.max(max, depth);
    if (depth > FILTER_LIMITS.maxDepth) return depth;
    if (typeof node !== 'object' || node === null) continue;
    for (const key of ['and', 'or'] as const) {
      const group = (node as Record<string, unknown>)[key];
      if (Array.isArray(group)) {
        for (const child of group) stack.push({ node: child, depth: depth + 1 });
      }
    }
  }
  return max;
}
