// Pure planning / funding / execution rules (group-housing §6–§8): Decimal, exact sums.
import { describe, expect, it } from 'vitest';

import {
  allocateOldestFirst,
  boqAmount,
  budgetByCategory,
  deriveInstallments,
  fundingCheck,
  monthsFrom,
  planDiff,
  plannedSpendByMonth,
  reconcileBudget,
  runway,
} from '../src/plan-rules.js';

const sum = (xs: string[]) => xs.reduce((a, x) => a + Math.round(Number(x) * 100), 0) / 100;

describe('BOQ and budget', () => {
  it('amount = qty × rate to the paisa', () => {
    expect(boqAmount('412.5', '9800')).toBe('4042500.00');
    expect(boqAmount('0.3333', '10.01')).toBe('3.34');
  });

  it('budget by category reconciles only when the agreed budget equals BOQ + contingency', () => {
    const rows = budgetByCategory(
      [
        { category: 'piling', amount: '6200000.00' },
        { category: 'structure', amount: '21000000.00' },
      ],
      new Map([
        ['piling', '5'],
        ['structure', '8'],
      ]),
    );
    expect(rows.map((r) => [r.category, r.contingency, r.total])).toEqual([
      ['piling', '310000.00', '6510000.00'],
      ['structure', '1680000.00', '22680000.00'],
    ]);
    expect(reconcileBudget('29190000', rows)).toMatchObject({
      reconciled: true,
      difference: '0.00',
    });
    expect(reconcileBudget('29390000', rows)).toMatchObject({
      reconciled: false,
      difference: '200000.00',
    });
    expect(reconcileBudget(null, rows).reconciled).toBe(false);
    expect(reconcileBudget('0', []).reconciled).toBe(false);
  });

  it('diff lists added, removed and changed lines per category', () => {
    const l = (category: 'lift' | 'finishing', code: string, rate: string) => ({
      category,
      code,
      description: code,
      quantity: '2',
      rate,
      amount: boqAmount('2', rate),
    });
    const d = planDiff(
      [l('lift', 'LF-01', '1400000'), l('finishing', 'FN-09', '10')],
      [l('lift', 'LF-01', '2100000'), l('finishing', 'FN-01', '100')],
      { before: '2800020.00', after: '4200200.00' },
    );
    expect(d.lines.map((x) => `${x.code}:${x.kind}`)).toEqual([
      'FN-01:added',
      'FN-09:removed',
      'LF-01:changed',
    ]);
    expect(d.categories.find((c) => c.category === 'lift')).toMatchObject({
      delta: '1400000.00',
      changed: 1,
    });
    expect(d.deltaPct).toBe('50.0');
  });
});

describe('installment derivation', () => {
  it('5,00,00,000 over 36 months by units sums exactly with nearest-100 rounding', () => {
    const d = deriveInstallments({
      total: '50000000',
      members: [
        { id: 'a', weight: '2' },
        { id: 'b', weight: '1' },
        { id: 'c', weight: '1' },
      ],
      months: 36,
      rounding: 'nearest_100',
    });
    const all = [...d.amounts.values()].flat();
    expect(all).toHaveLength(108);
    expect(sum(all)).toBe(50000000);
    expect(d.amounts.get('a')!.slice(0, 2)).toEqual(['694400.00', '694400.00']);
    expect(d.amounts.get('a')!.at(-1)).toBe('696000.00');
    for (const list of d.amounts.values())
      for (const a of list.slice(0, -1)) expect(Number(a) % 100).toBe(0);
  });

  it('an awkward total over awkward weights still sums to the paisa; no negative last month', () => {
    const d = deriveInstallments({
      total: '1000000.07',
      members: [
        { id: 'a', weight: '3' },
        { id: 'b', weight: '7' },
        { id: 'c', weight: '0' },
        { id: 'd', weight: '1.5' },
      ],
      months: 7,
      rounding: 'nearest_100',
    });
    expect(d.amounts.has('c')).toBe(false);
    expect(sum([...d.amounts.values()].flat())).toBe(1000000.07);
    for (const list of d.amounts.values()) expect(Number(list.at(-1))).toBeGreaterThanOrEqual(0);
    const tiny = deriveInstallments({
      total: '150',
      members: [{ id: 'a', weight: '1' }],
      months: 3,
      rounding: 'nearest_100',
    });
    expect(sum(tiny.amounts.get('a')!)).toBe(150);
    expect(tiny.amounts.get('a')!.every((x) => Number(x) >= 0)).toBe(true);
  });

  it('months run across years', () => {
    expect(monthsFrom('2026-11', 4)).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
  });
});

describe('funding', () => {
  it('pays the oldest open months first, the rest stays as an advance', () => {
    const out = allocateOldestFirst(
      [
        { id: '2', month: '2027-02-01', open: '500.00' },
        { id: '1', month: '2027-01-01', open: '300.00' },
      ],
      '1000',
    );
    expect(out.allocations).toEqual([
      { id: '1', month: '2027-01-01', amount: '300.00' },
      { id: '2', month: '2027-02-01', amount: '500.00' },
    ]);
    expect(out.unallocated).toBe('200.00');
  });

  it('runway: available over the average planned monthly spend, capped at 24', () => {
    expect(runway('8820000', '3400000')).toEqual({ months: '2.5', capped: false });
    expect(runway('100', '0')).toEqual({ months: null, capped: false });
    expect(runway('1000000', '1')).toEqual({ months: '24.0', capped: true });
    const spend = plannedSpendByMonth(
      [{ plannedStart: '2027-01-10', plannedEnd: '2027-03-05', remaining: '300000' }],
      ['2027-01', '2027-02', '2027-04'],
    );
    expect([...spend.values()]).toEqual(['100000.00', '100000.00', '0.00']);
  });

  it('the funding check stores what is short', () => {
    expect(fundingCheck('8820000.00', '3400000.00')).toEqual({
      ok: true,
      after: '5420000.00',
      short: null,
    });
    expect(fundingCheck('3000000.00', '3400000.00')).toMatchObject({
      ok: false,
      short: '400000.00',
    });
  });
});
