// Expressions (`Expr`, docs/03 §4.1, P2-01): JSONLogic syntax, checked for SHAPE here —
// operators from a closed list, bounded depth and size. Evaluating them (decimal arithmetic,
// isomorphic, no eval) is the evaluator's job (P2-02), which uses the same operator list.
//
//   { "==": [{ "var": "payment_mode" }, "cheque"] }
//   { "*": [{ "var": "area_sft" }, { "var": "rate_per_sft" }] }
import { z } from 'zod';

/** JSONLogic core operators the evaluator supports. */
export const JSONLOGIC_OPERATORS = [
  'var',
  'missing',
  'missing_some',
  'if',
  '?:',
  '==',
  '===',
  '!=',
  '!==',
  '!',
  '!!',
  'or',
  'and',
  '>',
  '>=',
  '<',
  '<=',
  'max',
  'min',
  '+',
  '-',
  '*',
  '/',
  '%',
  'map',
  'filter',
  'reduce',
  'all',
  'none',
  'some',
  'merge',
  'in',
  'cat',
  'substr',
] as const;

/** Our custom operators (03 §4.1). */
export const CUSTOM_EXPR_OPERATORS = [
  'round',
  'daysBetween',
  'addMonths',
  'lookup',
  'sum',
] as const;

export const EXPR_OPERATORS = [...JSONLOGIC_OPERATORS, ...CUSTOM_EXPR_OPERATORS] as const;
export type ExprOperator = (typeof EXPR_OPERATORS)[number];

export const EXPR_LIMITS = { maxDepth: 20, maxNodes: 2000 } as const;

export type ExprPrimitive = string | number | boolean | null;
export type Expr = ExprPrimitive | Expr[] | { [operator: string]: Expr };

const OPERATORS = new Set<string>(EXPR_OPERATORS);

/** Depth and node count of an expression (any JSON value). */
export function exprStats(expr: unknown): { depth: number; nodes: number } {
  let nodes = 0;
  const walk = (node: unknown, depth: number): number => {
    nodes += 1;
    if (Array.isArray(node)) return Math.max(depth, ...node.map((n) => walk(n, depth + 1)));
    if (node && typeof node === 'object') {
      return Math.max(depth, ...Object.values(node).map((n) => walk(n, depth + 1)));
    }
    return depth;
  };
  const depth = walk(expr, 1);
  return { depth, nodes };
}

function checkShape(node: unknown, path: (string | number)[], ctx: z.RefinementCtx): void {
  if (node === null || ['string', 'number', 'boolean'].includes(typeof node)) {
    if (typeof node === 'number' && !Number.isFinite(node)) {
      ctx.addIssue({ code: 'custom', path, message: 'Numbers must be finite' });
    }
    return;
  }
  if (Array.isArray(node)) {
    node.forEach((n, i) => checkShape(n, [...path, i], ctx));
    return;
  }
  if (typeof node === 'object') {
    const keys = Object.keys(node);
    if (keys.length !== 1) {
      ctx.addIssue({ code: 'custom', path, message: 'An operation has exactly one operator key' });
      return;
    }
    const op = keys[0]!;
    if (!OPERATORS.has(op)) {
      ctx.addIssue({ code: 'custom', path, message: `Unknown operator "${op}"` });
      return;
    }
    checkShape((node as Record<string, unknown>)[op], [...path, op], ctx);
    return;
  }
  ctx.addIssue({ code: 'custom', path, message: 'Not a JSON value' });
}

export const ExprSchema: z.ZodType<Expr> = z.unknown().superRefine((value, ctx) => {
  const { depth, nodes } = exprStats(value);
  if (depth > EXPR_LIMITS.maxDepth) {
    ctx.addIssue({
      code: 'custom',
      message: `Expression is too deep (${depth} > ${EXPR_LIMITS.maxDepth})`,
    });
    return;
  }
  if (nodes > EXPR_LIMITS.maxNodes) {
    ctx.addIssue({
      code: 'custom',
      message: `Expression is too large (${nodes} > ${EXPR_LIMITS.maxNodes} nodes)`,
    });
    return;
  }
  checkShape(value, [], ctx);
}) as unknown as z.ZodType<Expr>;

/** A flag that may be fixed or conditional (`required: true` or `required: { "==": … }`). */
export const BoolOrExprSchema = z.union([z.boolean(), ExprSchema]);

/** Every `var` path an expression reads (`payment_mode`, `parent.project_id`), first use order. */
export function exprVars(expr: Expr): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    for (const [op, arg] of Object.entries(node)) {
      if (op === 'var') {
        const name: unknown = Array.isArray(arg) ? (arg as unknown[])[0] : arg;
        if (typeof name === 'string' && name && !out.includes(name)) out.push(name);
        if (Array.isArray(arg)) (arg as unknown[]).slice(1).forEach(walk);
      } else walk(arg);
    }
  };
  walk(expr);
  return out;
}
