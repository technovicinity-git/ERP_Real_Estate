// Visual rules ⇄ JSONLogic (docs/wireframes/studio-form-designer.md §5, P3-09). Studio's rule
// builder edits "All / Any of: <field> <operator> <value>" with one level of nested groups; it
// stores plain JSONLogic (`Expr`) that the runtime evaluator runs. Expressions the builder can't
// show (formulas, other operators) come back as null: the designer then offers the JSON view
// (admins only) instead of silently rewriting them.

export const RULE_OPERATORS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'empty',
  'not_empty',
] as const;
export type RuleOperator = (typeof RULE_OPERATORS)[number];

export interface RuleCondition {
  kind: 'condition';
  field: string;
  op: RuleOperator;
  /** A literal: string / number / boolean, or a list for `in`. Money stays a string. */
  value?: string | number | boolean | (string | number)[];
}

export interface RuleGroup {
  kind: 'group';
  match: 'all' | 'any';
  /** Conditions, and groups one level deep. */
  items: (RuleCondition | RuleGroup)[];
}

const BINARY: Record<string, RuleOperator> = {
  '==': 'eq',
  '!=': 'ne',
  '>': 'gt',
  '>=': 'gte',
  '<': 'lt',
  '<=': 'lte',
};
const TO_JSON: Record<string, string> = Object.fromEntries(
  Object.entries(BINARY).map(([k, v]) => [v, k]),
);

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const varName = (v: unknown): string | null =>
  isObj(v) && Object.keys(v).length === 1 && typeof v['var'] === 'string' ? v['var'] : null;
const literal = (v: unknown): v is string | number | boolean =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

function conditionFrom(expr: Record<string, unknown>): RuleCondition | null {
  const [op] = Object.keys(expr);
  if (!op || Object.keys(expr).length !== 1) return null;
  const arg = expr[op];
  if (op === '!' || op === '!!') {
    const field = varName(Array.isArray(arg) ? arg[0] : arg);
    return field ? { kind: 'condition', field, op: op === '!' ? 'empty' : 'not_empty' } : null;
  }
  if (!Array.isArray(arg) || arg.length !== 2) return null;
  if (op === 'in') {
    const field = varName(arg[0]);
    const list: unknown = arg[1];
    if (
      !field ||
      !Array.isArray(list) ||
      !list.every((x) => typeof x === 'string' || typeof x === 'number')
    )
      return null;
    return { kind: 'condition', field, op: 'in', value: list };
  }
  const mapped = BINARY[op];
  const field = varName(arg[0]);
  if (!mapped || !field || !literal(arg[1])) return null;
  return { kind: 'condition', field, op: mapped, value: arg[1] };
}

function groupFrom(expr: unknown, depth: number): RuleGroup | null {
  if (!isObj(expr)) return null;
  const keys = Object.keys(expr);
  if (keys.length !== 1) return null;
  const op = keys[0]!;
  if ((op === 'and' || op === 'or') && Array.isArray(expr[op])) {
    const items: RuleGroup['items'] = [];
    for (const item of expr[op] as unknown[]) {
      if (!isObj(item)) return null;
      const k = Object.keys(item)[0];
      if (k === 'and' || k === 'or') {
        if (depth >= 1) return null;
        const g = groupFrom(item, depth + 1);
        if (!g) return null;
        items.push(g);
      } else {
        const c = conditionFrom(item);
        if (!c) return null;
        items.push(c);
      }
    }
    return { kind: 'group', match: op === 'and' ? 'all' : 'any', items };
  }
  const c = conditionFrom(expr);
  return c && depth === 0 ? { kind: 'group', match: 'all', items: [c] } : null;
}

/** The visual form of an expression, or null when the builder can't show it. */
export function ruleFromExpr(expr: unknown): RuleGroup | null {
  return groupFrom(expr, 0);
}

function conditionToExpr(c: RuleCondition): Record<string, unknown> {
  const v = { var: c.field };
  switch (c.op) {
    case 'empty':
      return { '!': v };
    case 'not_empty':
      return { '!!': v };
    case 'in':
      return { in: [v, Array.isArray(c.value) ? c.value : c.value === undefined ? [] : [c.value]] };
    default:
      return {
        [TO_JSON[c.op]!]: [v, Array.isArray(c.value) ? (c.value[0] ?? '') : (c.value ?? '')],
      };
  }
}

/** JSONLogic for a visual rule; a single condition stays unwrapped; an empty group is null. */
export function exprFromRule(group: RuleGroup): Record<string, unknown> | null {
  const items = group.items
    .map((i) => (i.kind === 'group' ? exprFromRule(i) : conditionToExpr(i)))
    .filter((x): x is Record<string, unknown> => x !== null);
  if (!items.length) return null;
  if (items.length === 1) return items[0]!;
  return { [group.match === 'all' ? 'and' : 'or']: items };
}

/** A one-line description for lists ("status = draft and amount > 100000"). */
export function describeRule(group: RuleGroup): string {
  const sym: Record<RuleOperator, string> = {
    eq: '=',
    ne: '≠',
    gt: '>',
    gte: '≥',
    lt: '<',
    lte: '≤',
    in: 'in',
    empty: 'is empty',
    not_empty: 'is not empty',
  };
  return group.items
    .map((i) => {
      if (i.kind === 'group') return `(${describeRule(i)})`;
      const value = Array.isArray(i.value) ? i.value.join(', ') : (i.value ?? '');
      return i.op === 'empty' || i.op === 'not_empty'
        ? `${i.field} ${sym[i.op]}`
        : `${i.field} ${sym[i.op]} ${String(value)}`;
    })
    .join(group.match === 'all' ? ' and ' : ' or ');
}
