// Weighted-average valuation (P6-02 AC "valuation tests").
import { AppError, Decimal } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  applyIn,
  applyOut,
  applyReversal,
  averageCost,
  type Balance,
  lineValue,
  toBase,
  ZERO,
} from '../src/valuation.js';

const ruleOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof AppError ? e.rule : e;
  }
  return null;
};

describe('weighted average', () => {
  it('averages receipts and values issues at the average', () => {
    let b: Balance = ZERO;
    b = applyIn(b, 100, '1000').after; // 100 @ 10
    b = applyIn(b, 50, '650').after; // 50 @ 13 → 150 for 1650, avg 11
    expect(averageCost(b)).toBe('11.000000');
    const out = applyOut(b, 30);
    expect(out).toMatchObject({ qty: '-30.0000', value: '-330.00' });
    b = out.after;
    expect(b).toEqual({ qty: '120.0000', value: '1320.00' });
    // A receipt at a new price moves the average.
    b = applyIn(b, 80, '1200').after; // 200 for 2520 → 12.60
    expect(averageCost(b)).toBe('12.600000');
    expect(applyOut(b, 25).value).toBe('-315.00');
  });

  it('the last unit out takes what is left (no rounding drift)', () => {
    let b = applyIn(ZERO, 3, '10.00').after; // 3.333…
    const values: string[] = [];
    for (let i = 0; i < 3; i++) {
      const o = applyOut(b, 1);
      values.push(o.value);
      b = o.after;
    }
    expect(values).toEqual(['-3.33', '-3.34', '-3.33']);
    expect(b).toEqual({ qty: '0.0000', value: '0.00' });
    expect(values.reduce((s, v) => s.add(v), new Decimal(0)).toFixed(2)).toBe('-10.00');
  });

  it('fractional quantities in the base unit keep 4 decimals', () => {
    const b = applyIn(ZERO, '12.5', '1562.50').after; // 125 per unit
    const o = applyOut(b, '0.3333');
    expect(o.qty).toBe('-0.3333');
    expect(o.value).toBe('-41.66');
    expect(o.after.qty).toBe('12.1667');
  });

  it('never goes below zero', () => {
    const b = applyIn(ZERO, 10, '100').after;
    expect(ruleOf(() => applyOut(b, '10.0001'))).toBe('insufficient_stock');
    expect(ruleOf(() => applyOut(ZERO, 1))).toBe('insufficient_stock');
    expect(ruleOf(() => applyOut(b, 0))).toBe('qty_positive');
    expect(ruleOf(() => applyIn(b, -1, '1'))).toBe('qty_positive');
    expect(ruleOf(() => applyIn(b, 1, '-1'))).toBe('value_negative');
  });

  it('free receipts (zero value) lower the average', () => {
    let b = applyIn(ZERO, 10, '100').after;
    b = applyIn(b, 10, '0').after;
    expect(averageCost(b)).toBe('5.000000');
  });
});

describe('reversals', () => {
  it('an issue comes back at its own value', () => {
    let b = applyIn(ZERO, 100, '1000').after;
    const out = applyOut(b, 40);
    b = applyIn(out.after, 60, '900').after; // 120 for 1500
    const back = applyReversal(b, { qty: out.qty, value: out.value });
    expect(back).toMatchObject({ qty: '40.0000', value: '400.00' });
    expect(back.after).toEqual({ qty: '160.0000', value: '1900.00' });
  });

  it('a receipt goes out at its value; all that is left when it empties the balance', () => {
    let b = applyIn(ZERO, 10, '100').after;
    const r = applyIn(b, 10, '300'); // 20 for 400, avg 20
    b = applyOut(r.after, 10).after; // 10 left for 200
    const undo = applyReversal(b, { qty: r.qty, value: r.value });
    expect(undo.qty).toBe('-10.0000');
    expect(undo.value).toBe('-200.00'); // only 200 was left, not 300
    expect(undo.after).toEqual({ qty: '0.0000', value: '0.00' });
  });

  it('a receipt whose units are used can’t be undone', () => {
    const r = applyIn(ZERO, 10, '100');
    const b = applyOut(r.after, 4).after;
    expect(ruleOf(() => applyReversal(b, { qty: r.qty, value: r.value }))).toBe('stock_used');
  });
});

describe('units', () => {
  it('converts to the base unit and values lines to the paisa', () => {
    expect(toBase(3, 50)).toBe('150.0000'); // 3 bags of 50 kg
    expect(toBase('2.5', '0.001')).toBe('0.0025');
    expect(ruleOf(() => toBase('0.00001', 1))).toBe('qty_too_small');
    expect(lineValue('3.3333', '10.015')).toBe('33.38');
  });
});
