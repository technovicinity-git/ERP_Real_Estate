// P2-02 AC: parity (JSONLogic behaviour; the same answers in the browser — evaluator.browser
// test), exact money (no floats), no eval, depth/size/step limits.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  EVAL_LIMITS,
  evaluate,
  evaluateCondition,
  exprContext,
  ExprError,
  type ExprValue,
  toJsonValue,
} from '../../src/index.js';
import { CASES } from '../fixtures/expr-cases.js';
import * as samples from '../fixtures/samples.js';

/** Expected values compare numbers as strings (Decimals). */
const normalise = (v: unknown): unknown =>
  typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(normalise) : v;

describe('AC: parity with JSONLogic, exact numbers', () => {
  it.each(CASES)('%s', (_, expr, data, expected) => {
    expect(normalise(toJsonValue(evaluate(expr, data as ExprValue)))).toEqual(normalise(expected));
  });
});

describe('errors and limits', () => {
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof ExprError ? e.code : `not ExprError: ${String(e)}`;
    }
    return 'no error';
  };

  it('refuses invalid expressions before running them', () => {
    expect(code(() => evaluate({ eval: ['process.exit()'] }))).toBe('invalid_expression');
    expect(code(() => evaluate({ '+': [1], '-': [2] }))).toBe('invalid_expression');
    let deep: unknown = 1;
    for (let i = 0; i < 25; i++) deep = { '!': [deep] };
    expect(code(() => evaluate(deep))).toBe('invalid_expression');
  });

  it('arithmetic on non-numbers, division by zero, bad dates', () => {
    expect(code(() => evaluate({ '*': ['abc', 2] }))).toBe('not_a_number');
    expect(code(() => evaluate({ '/': [1, 0] }))).toBe('division_by_zero');
    expect(code(() => evaluate({ '%': [1, '0.00'] }))).toBe('division_by_zero');
    expect(code(() => evaluate({ daysBetween: ['2026-02-30', '2026-03-01'] }))).toBe(
      'invalid_date',
    );
    expect(code(() => evaluate({ addMonths: ['2026-01-01', 1.5] }))).toBe('invalid_expression');
    expect(code(() => evaluate({ round: [1, -1] }))).toBe('invalid_expression');
  });

  it('stops runaway evaluations (steps) and huge results (length)', () => {
    const big = Array.from({ length: 1000 }, (_, i) => i);
    // A nested map over 1000 × 1000 items exceeds the step budget.
    const nested = { map: [{ var: 'xs' }, { map: [{ var: '' }, { '+': [{ var: '' }, 1] }] }] };
    const data = { xs: big.map(() => big) };
    expect(code(() => evaluate(nested, data))).toBe('too_many_steps');
    const long = 'x'.repeat(EVAL_LIMITS.maxLength);
    expect(code(() => evaluate({ cat: [{ var: 's' }, 'y'] }, { s: long }))).toBe('too_long');
  });

  it('lookup reads prefetched data, and says when it is not there', () => {
    const lookup = (entity: string, id: string, field: string) =>
      entity === 'real_estate.project' && id === 'p1' && field === 'rate' ? '9000.00' : undefined;
    expect(
      toJsonValue(
        evaluate(
          { '*': [{ lookup: ['real_estate.project', { var: 'project_id' }, 'rate'] }, 2] },
          { project_id: 'p1' },
          { lookup },
        ),
      ),
    ).toBe('18000');
    expect(
      evaluate({ lookup: ['real_estate.project', { var: 'project_id' }, 'rate'] }, {}, { lookup }),
    ).toBeNull();
    expect(
      code(() => evaluate({ lookup: ['real_estate.project', 'p2', 'rate'] }, {}, { lookup })),
    ).toBe('lookup_unavailable');
    expect(code(() => evaluate({ lookup: ['real_estate.project', 'p1', 'rate'] }))).toBe(
      'lookup_unavailable',
    );
  });
});

describe('context and the sample metadata', () => {
  it('builds the documented variables', () => {
    const data = exprContext({
      record: { amount: '600000.00', status: 'pending' },
      parent: { project_id: 'p1' },
      user: { id: 'u1' },
      company: { code: 'NX' },
      settings: { approval_limit: '500000.00', 'accounting.limit': '100.00' },
      today: '2026-12-04',
    });
    expect(
      evaluateCondition(
        {
          and: [
            { '>': [{ var: 'amount' }, { var: 'settings.approval_limit' }] },
            { '==': [{ var: 'company.code' }, 'NX'] },
          ],
        },
        data,
      ),
    ).toBe(true);
    // Settings keys are dotted (`accounting.limit`): the rest of the path is one key.
    expect(evaluate({ var: 'settings.accounting.limit' }, data)).toBe('100.00');
    expect(
      evaluateCondition({ '>': [{ var: 'amount' }, { var: 'settings.accounting.limit' }] }, data),
    ).toBe(true);
    expect(evaluate({ addMonths: [{ var: 'today' }, 1] }, data)).toBe('2027-01-04');
    expect(evaluate({ var: 'parent.project_id' }, data)).toBe('p1');
  });

  it('runs the sample formulas and conditions (03 §4.1)', () => {
    const price = samples.unitEntity.fields.find((f) => f.key === 'price')!;
    expect(
      toJsonValue(evaluate(price.formula, { area_sft: '1250.50', rate_per_sft: '8500.00' })),
    ).toBe('10629250');
    const cheque = samples.bookingEntity.fields.find((f) => f.key === 'cheque_no')!;
    expect(evaluateCondition(cheque.required, { payment_mode: 'cheque' })).toBe(true);
    expect(evaluateCondition(cheque.required, { payment_mode: 'cash' })).toBe(false);
    const director = samples.bookingWorkflow.transitions[1]!.approval!.steps[1]!;
    expect(evaluateCondition(director.condition, { amount: '500000.01' })).toBe(true);
    expect(evaluateCondition(director.condition, { amount: '500000.00' })).toBe(false);
  });
});

describe('no eval', () => {
  it('the evaluator source never uses eval or the Function constructor', () => {
    const source = readFileSync(
      fileURLToPath(new URL('../../src/evaluator.ts', import.meta.url)),
      'utf8',
    );
    expect(source).not.toMatch(/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(/);
  });
});
