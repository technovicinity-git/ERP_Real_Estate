// Purchase arithmetic (P6-03): line amounts with discount and VAT to the paisa, document totals
// as sums of the lines' parts, the lowest landed offer (priced, unexpired, ties), a
// requisition's ordering progress and what is left to order.
import { describe, expect, it } from 'vitest';

import {
  landedRate,
  lineAmounts,
  lowestOffers,
  orderStatusOf,
  remaining,
  totals,
} from '../src/rules.js';

describe('lineAmounts', () => {
  it('qty × rate, less discount, plus VAT on the discounted value', () => {
    expect(lineAmounts({ qty: '100', rate: '520', discountPct: '2', vatPct: '7.5' })).toEqual({
      gross: '52000.00',
      discount: '1040.00',
      vat: '3822.00',
      amount: '54782.00',
    });
  });

  it('rounds each part half-up to the paisa', () => {
    // 3 × 33.3333 = 99.9999 → 100.00; 15% VAT = 15.00
    expect(lineAmounts({ qty: '3', rate: '33.3333', vatPct: '15' })).toEqual({
      gross: '100.00',
      discount: '0.00',
      vat: '15.00',
      amount: '115.00',
    });
    // 0.005 rounds up: 1 × 0.335 at 1.5% = 0.005025 → 0.01
    expect(lineAmounts({ qty: '1', rate: '0.335', vatPct: '1.5' }).vat).toBe('0.01');
  });

  it('no discount or VAT given → just qty × rate', () => {
    expect(lineAmounts({ qty: '2.5', rate: '1200.40' }).amount).toBe('3001.00');
  });
});

describe('totals', () => {
  it('are the sums of the lines’ parts (never re-rounded)', () => {
    const lines = [
      lineAmounts({ qty: '1', rate: '10.005', vatPct: '5' }),
      lineAmounts({ qty: '1', rate: '10.005', vatPct: '5' }),
      lineAmounts({ qty: '1', rate: '10.005', vatPct: '5' }),
    ];
    const t = totals(lines);
    expect(t).toEqual({
      subtotal: '30.03',
      discountTotal: '0.00',
      vatTotal: '1.50',
      total: '31.53',
    });
    expect(totals([])).toEqual({
      subtotal: '0.00',
      discountTotal: '0.00',
      vatTotal: '0.00',
      total: '0.00',
    });
  });
});

describe('lowestOffers', () => {
  const offer = (id: string, rate: string | null, vatPct = '0', expired = false) => ({
    quotationLineId: id,
    rate,
    vatPct,
    expired,
  });

  it('compares the landed price (rate with VAT)', () => {
    expect(landedRate('100', '15').toFixed(2)).toBe('115.00');
    // 100 + 15% = 115 is dearer than 112 + 0%.
    expect([...lowestOffers([offer('a', '100', '15'), offer('b', '112')])]).toEqual(['b']);
  });

  it('skips offers not quoted and quotations that expired', () => {
    expect([
      ...lowestOffers([offer('a', null), offer('b', '90', '0', true), offer('c', '95')]),
    ]).toEqual(['c']);
    expect(lowestOffers([offer('a', null)]).size).toBe(0);
  });

  it('ties are all lowest', () => {
    expect(
      [...lowestOffers([offer('a', '50'), offer('b', '50'), offer('c', '51')])].sort(),
    ).toEqual(['a', 'b']);
  });
});

describe('ordering progress', () => {
  it('none, partly and fully ordered', () => {
    expect(orderStatusOf([])).toBe('none');
    expect(orderStatusOf([{ baseQty: '100', orderedQty: '0' }])).toBe('none');
    expect(
      orderStatusOf([
        { baseQty: '100', orderedQty: '100' },
        { baseQty: '50', orderedQty: '0' },
      ]),
    ).toBe('partial');
    expect(
      orderStatusOf([
        { baseQty: '100', orderedQty: '100' },
        { baseQty: '50', orderedQty: '50' },
      ]),
    ).toBe('ordered');
  });

  it('what is left never goes below zero', () => {
    expect(remaining('100', '30.5')).toBe('69.5000');
    expect(remaining('100', '120')).toBe('0.0000');
    expect(remaining(null, '0')).toBe('0.0000');
  });
});
