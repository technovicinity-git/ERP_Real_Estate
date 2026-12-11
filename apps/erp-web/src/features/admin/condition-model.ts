// The condition builder's model (09 §2.3, P1-04c): a grant condition (JSONLogic subset, see
// `conditionProblem` in @nexus/contracts) as rows of "field · operator · value", all or any
// of which must hold. Anything the rows can't express is kept as-is and shown as JSON.
import { type ConditionCompareOp, conditionProblem } from '@nexus/contracts';

export type Match = 'all' | 'any';

export interface ConditionRule {
  /** Without `record.`, e.g. `status` or `cf.zone`. */
  field: string;
  op: ConditionCompareOp;
  /** Text; for `in`, a comma-separated list. */
  value: string;
}

export interface ConditionRows {
  match: Match;
  rules: ConditionRule[];
}

const COMPARE = new Set<string>(['==', '!=', '<', '<=', '>', '>=', 'in']);

function comparison(rule: ConditionRule): Record<string, unknown> {
  const field = { var: `record.${rule.field.trim()}` };
  const value =
    rule.op === 'in'
      ? rule.value
          .split(',')
          .map((v) => v.trim())
          .filter(Boolean)
      : rule.value.trim();
  return { [rule.op]: [field, value] };
}

/** Rows → condition; no rows → null (no condition). */
export function rowsToCondition(rows: ConditionRows): unknown {
  const parts = rows.rules.map(comparison);
  if (!parts.length) return null;
  if (parts.length === 1) return parts[0];
  return { [rows.match === 'all' ? 'and' : 'or']: parts };
}

function ruleOf(node: unknown): ConditionRule | null {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
  const entries = Object.entries(node);
  if (entries.length !== 1) return null;
  const [op, args] = entries[0] as [string, unknown];
  if (!COMPARE.has(op) || !Array.isArray(args) || args.length !== 2) return null;
  const [left, right] = args as [unknown, unknown];
  if (!left || typeof left !== 'object' || !('var' in left)) return null;
  const name = left.var;
  if (typeof name !== 'string' || !name.startsWith('record.')) return null;
  const field = name.slice('record.'.length);
  if (op === 'in') {
    if (!Array.isArray(right) || !right.every((v) => typeof v === 'string')) return null;
    return { field, op: 'in', value: right.join(', ') };
  }
  if (typeof right !== 'string') return null;
  return { field, op: op as ConditionCompareOp, value: right };
}

/** Condition → rows, or null when the builder can't show it (edit as JSON then). */
export function conditionToRows(condition: unknown): ConditionRows | null {
  if (condition == null) return { match: 'all', rules: [] };
  const single = ruleOf(condition);
  if (single) return { match: 'all', rules: [single] };
  if (typeof condition !== 'object' || Array.isArray(condition)) return null;
  const entries = Object.entries(condition as Record<string, unknown>);
  if (entries.length !== 1) return null;
  const [op, args] = entries[0] as [string, unknown];
  if ((op !== 'and' && op !== 'or') || !Array.isArray(args)) return null;
  const rules = args.map(ruleOf);
  if (rules.some((r) => r === null)) return null;
  return { match: op === 'and' ? 'all' : 'any', rules: rules as ConditionRule[] };
}

/** The first problem of the built condition (same rules as the server), or null. */
export function rowsProblem(rows: ConditionRows): string | null {
  const condition = rowsToCondition(rows);
  return condition === null ? null : conditionProblem(condition);
}
