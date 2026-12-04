/** @vitest-environment jsdom */
// P2-02 parity: the same cases give the same answers in a browser environment.
import { describe, expect, it } from 'vitest';

import { evaluate, type ExprValue, toJsonValue } from '../../src/index.js';
import { CASES } from '../fixtures/expr-cases.js';

const normalise = (v: unknown): unknown =>
  typeof v === 'number' ? String(v) : Array.isArray(v) ? v.map(normalise) : v;

describe('browser parity', () => {
  it('runs in a browser environment', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('object');
  });

  it.each(CASES)('%s', (_, expr, data, expected) => {
    expect(normalise(toJsonValue(evaluate(expr, data as ExprValue)))).toEqual(normalise(expected));
  });
});
