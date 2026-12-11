// Authorization shapes shared by the evaluator (@nexus/core-auth), the repository / SQL layer
// (@nexus/db) and later the admin API (docs/09 §2).
import { z } from 'zod';

/** Row-level data scope of a grant (09 §2.3). `self` = the signed-in member's own records. */
export const DATA_SCOPES = ['self', 'own', 'team', 'branch', 'project', 'company', 'all'] as const;
export const DataScopeSchema = z.enum(DATA_SCOPES);
export type DataScope = z.infer<typeof DataScopeSchema>;

/** Field access (09 §2.4), from least to most permissive. */
export const FIELD_ACCESS_LEVELS = ['hidden', 'mask', 'read', 'edit'] as const;
export const FieldAccessLevelSchema = z.enum(FIELD_ACCESS_LEVELS);
export type FieldAccessLevel = z.infer<typeof FieldAccessLevelSchema>;

/** One way a row can be in scope; several terms combine with OR. */
export type ScopeTerm =
  | { kind: 'own'; userId: string }
  | { kind: 'team'; userIds: string[] }
  | { kind: 'branch'; branchIds: string[] }
  | { kind: 'project'; projectIds: string[] }
  | { kind: 'company'; companyId: string }
  | { kind: 'self'; partyId: string };

/** Which rows a permission reaches: all, none, or any of the terms. */
export type ScopePredicate =
  { kind: 'all' } | { kind: 'none' } | { kind: 'any'; terms: ScopeTerm[] };

// ------------------------------------------------------ grant restrictions

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Optional time window of a grant (09 §2.3), in the user's time zone. `from > to` wraps
 * midnight (22:00–06:00). Weekdays: 0 = Sunday … 6 = Saturday.
 */
export const TimeWindowSchema = z
  .object({
    hours: z
      .object({
        from: z.string().regex(HHMM, 'Use HH:MM (24 h)'),
        to: z.string().regex(HHMM, 'Use HH:MM (24 h)'),
      })
      .refine((h) => h.from !== h.to, { path: ['to'], message: 'Choose two different times' })
      .optional(),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1, 'Choose at least one day')
      .max(7)
      .refine((d) => new Set(d).size === d.length, 'A day is listed twice')
      .optional(),
    maxBackdateDays: z.number().int().min(0).max(3650).optional(),
  })
  .strict()
  .refine(
    (w) => w.hours !== undefined || w.weekdays !== undefined || w.maxBackdateDays !== undefined,
    'Set hours, days or a back-date limit',
  );
export type TimeWindowInput = z.infer<typeof TimeWindowSchema>;

/** Operators a grant condition may use (a JSONLogic subset, 03 §4.1). */
export const CONDITION_LOGICAL_OPS = ['and', 'or', '!'] as const;
export const CONDITION_COMPARE_OPS = ['==', '!=', '<', '<=', '>', '>=', 'in'] as const;
export type ConditionCompareOp = (typeof CONDITION_COMPARE_OPS)[number];
export const CONDITION_MAX_DEPTH = 6;
export const CONDITION_MAX_NODES = 50;
/** `record.status`, `record.cf.zone` — conditions only read the record being acted on. */
export const CONDITION_VAR = /^record\.[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/;

type Literal = string | boolean | null;
const isLiteral = (v: unknown): v is Literal =>
  v === null || typeof v === 'string' || typeof v === 'boolean';
const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Checks a grant condition: `{and|or: [cond…]}`, `{"!": cond}`, or a comparison
 * `{op: [operand, operand]}` where an operand is `{var: "record.<field>"}` or a literal
 * (string, boolean, null — numbers are written as decimal strings, AGENTS rule 5). `in` takes
 * an operand and an array of literals. Returns the first problem, or null.
 */
export function conditionProblem(value: unknown): string | null {
  let nodes = 0;
  const operand = (v: unknown): string | null => {
    nodes += 1;
    if (isLiteral(v)) return null;
    if (isPlainObject(v) && Object.keys(v).length === 1 && 'var' in v) {
      return typeof v.var === 'string' && CONDITION_VAR.test(v.var)
        ? null
        : 'A field must be written as record.<field>';
    }
    if (typeof v === 'number') return 'Write numbers as text ("200000.00")';
    return 'A value must be a field, text, true/false or null';
  };
  const visit = (node: unknown, depth: number): string | null => {
    nodes += 1;
    if (depth > CONDITION_MAX_DEPTH)
      return `Conditions can be nested at most ${CONDITION_MAX_DEPTH} deep`;
    if (nodes > CONDITION_MAX_NODES)
      return `A condition can have at most ${CONDITION_MAX_NODES} parts`;
    if (!isPlainObject(node) || Object.keys(node).length !== 1) {
      return 'Each part must be an object with one operator';
    }
    const [op, args] = Object.entries(node)[0]!;
    if (op === 'and' || op === 'or') {
      if (!Array.isArray(args) || args.length === 0) return `"${op}" needs a list of conditions`;
      for (const a of args) {
        const p = visit(a, depth + 1);
        if (p) return p;
      }
      return null;
    }
    if (op === '!') {
      const inner: unknown = Array.isArray(args) && args.length === 1 ? args[0] : args;
      return visit(inner, depth + 1);
    }
    if ((CONDITION_COMPARE_OPS as readonly string[]).includes(op)) {
      if (!Array.isArray(args) || args.length !== 2) return `"${op}" needs two values`;
      const first = operand(args[0]);
      if (first) return first;
      if (op === 'in') {
        if (!Array.isArray(args[1]) || args[1].length === 0 || !args[1].every(isLiteral)) {
          return '"in" needs a list of values';
        }
        nodes += args[1].length;
        return nodes > CONDITION_MAX_NODES
          ? `A condition can have at most ${CONDITION_MAX_NODES} parts`
          : null;
      }
      return operand(args[1]);
    }
    return `Unknown operator "${op}"`;
  };
  return visit(value, 1);
}

/** A grant condition (JSONLogic subset); see `conditionProblem`. */
export const GrantConditionSchema = z.unknown().superRefine((value, ctx) => {
  const problem = conditionProblem(value);
  if (problem) ctx.addIssue({ code: 'custom', message: problem });
});
