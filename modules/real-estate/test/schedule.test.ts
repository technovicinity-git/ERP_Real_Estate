import { Decimal } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  addMonths,
  checkSchedule,
  discountAmount,
  dueStatus,
  generateSchedule,
  type PlanDef,
  PlanError,
  roundPlan,
} from '../src/rules.js';

const STANDARD_36: PlanDef = {
  rounding: 'nearest_100',
  remainderTo: 'last',
  items: [
    { itemType: 'booking_money', basis: 'percent', value: '10' },
    { itemType: 'down_payment', basis: 'percent', value: '20', offsetDays: 30 },
    {
      itemType: 'installment',
      basis: 'percent',
      value: '60',
      count: 36,
      frequency: 'monthly',
      offsetDays: 60,
    },
    { itemType: 'milestone', basis: 'percent', value: '10', milestoneKey: 'handover' },
  ],
};

const sum = (rows: { amount: string }[]) =>
  rows.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2);

describe('generateSchedule', () => {
  it('Standard 36M on 7,500,000 sums exactly, with milestone dues undated', () => {
    const rows = generateSchedule(STANDARD_36, { total: '7500000', bookingDate: '2026-01-31' });
    expect(rows).toHaveLength(39);
    expect(sum(rows)).toBe('7500000.00');
    expect(rows[0]).toMatchObject({
      dueType: 'booking_money',
      amount: '750000.00',
      dueDate: '2026-01-31',
    });
    expect(rows[1]).toMatchObject({
      dueType: 'down_payment',
      amount: '1500000.00',
      dueDate: '2026-03-02',
    });
    expect(rows[2]).toMatchObject({
      dueType: 'installment',
      partNo: 1,
      partCount: 36,
      amount: '125000.00',
      dueDate: '2026-04-01',
    });
    expect(rows[3]!.dueDate).toBe('2026-05-01');
    expect(rows[38]).toMatchObject({
      dueType: 'milestone',
      dueDate: null,
      milestoneKey: 'handover',
      amount: '750000.00',
    });
    expect(rows.map((r) => r.seq)).toEqual(rows.map((_, i) => i + 1));
  });

  it('puts the rounding remainder on the last (or first) percent line', () => {
    const total = '7512345.67';
    const last = generateSchedule(STANDARD_36, { total, bookingDate: '2026-01-01' });
    expect(sum(last)).toBe(total);
    expect(last.slice(0, -1).every((r) => new Decimal(r.amount).mod(100).isZero())).toBe(true);
    const first = generateSchedule(
      { ...STANDARD_36, remainderTo: 'first' },
      { total, bookingDate: '2026-01-01' },
    );
    expect(sum(first)).toBe(total);
    expect(first.slice(1).every((r) => new Decimal(r.amount).mod(100).isZero())).toBe(true);
  });

  it('sums exactly for many prices and roundings', () => {
    for (const rounding of [
      'none',
      'nearest_1',
      'nearest_10',
      'nearest_100',
      'nearest_1000',
    ] as const) {
      for (const total of ['1000000', '3333333.33', '9876543.21', '12500000.01', '4999999.99']) {
        const rows = generateSchedule(
          { ...STANDARD_36, rounding },
          { total, bookingDate: '2026-02-28' },
        );
        expect(sum(rows)).toBe(new Decimal(total).toFixed(2));
      }
    }
  });

  it('takes actual charges and fixed amounts first; percent lines share the rest', () => {
    const rows = generateSchedule(
      {
        rounding: 'nearest_100',
        remainderTo: 'last',
        items: [
          { itemType: 'booking_money', basis: 'fixed', value: '500000' },
          {
            itemType: 'installment',
            basis: 'percent',
            value: '100',
            count: 3,
            frequency: 'quarterly',
          },
          { itemType: 'charge', basis: 'actual', value: '0', chargeKey: 'utility', offsetDays: 90 },
          { itemType: 'charge', basis: 'actual', value: '0', chargeKey: 'parking' },
        ],
      },
      { total: '6000000', bookingDate: '2026-01-15', charges: { utility: '250000', parking: '0' } },
    );
    expect(rows.map((r) => r.dueType)).toEqual([
      'booking_money',
      'installment',
      'installment',
      'installment',
      'charge',
    ]);
    expect(rows[1]!.amount).toBe('1750000.00');
    expect(rows[2]!.dueDate).toBe('2026-04-15');
    expect(rows[4]).toMatchObject({
      chargeKey: 'utility',
      amount: '250000.00',
      dueDate: '2026-04-15',
    });
    expect(sum(rows)).toBe('6000000.00');
  });

  it('refuses plans whose percents are not 100%, or fixed lines above the price', () => {
    const bad = { ...STANDARD_36, items: STANDARD_36.items.slice(0, 2) };
    expect(() => generateSchedule(bad, { total: '100', bookingDate: '2026-01-01' })).toThrow(
      PlanError,
    );
    expect(() =>
      generateSchedule(
        {
          rounding: 'none',
          remainderTo: 'last',
          items: [{ itemType: 'booking_money', basis: 'fixed', value: '200' }],
        },
        { total: '100', bookingDate: '2026-01-01' },
      ),
    ).toThrow(/fixed lines/);
  });
});

describe('dates, rounding, status, checks', () => {
  it('clamps month ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-30', 3)).toBe('2027-02-28');
  });
  it('rounds half-up to the step', () => {
    expect(roundPlan(new Decimal('12350'), 'nearest_100').toFixed(2)).toBe('12400.00');
    expect(roundPlan(new Decimal('12349.99'), 'nearest_100').toFixed(2)).toBe('12300.00');
    expect(roundPlan(new Decimal('1.005'), 'none').toFixed(2)).toBe('1.01');
  });
  it('derives a due status', () => {
    const r = { amount: '100', paidAmount: '0', waivedAmount: '0' };
    expect(dueStatus({ ...r, dueDate: null }, '2026-05-01')).toBe('awaiting_milestone');
    expect(dueStatus({ ...r, dueDate: '2026-04-30' }, '2026-05-01')).toBe('overdue');
    expect(dueStatus({ ...r, dueDate: '2026-05-01' }, '2026-05-01')).toBe('due');
    expect(dueStatus({ ...r, dueDate: '2026-05-02' }, '2026-05-01')).toBe('upcoming');
    expect(dueStatus({ ...r, paidAmount: '100', dueDate: '2026-01-01' }, '2026-05-01')).toBe(
      'paid',
    );
    expect(dueStatus({ ...r, waivedAmount: '100', dueDate: '2026-01-01' }, '2026-05-01')).toBe(
      'waived',
    );
  });
  it('checks a rescheduled schedule', () => {
    expect(
      checkSchedule(
        [
          { dueType: 'installment', dueDate: '2026-01-01', amount: '60' },
          { dueType: 'milestone', dueDate: null, amount: '40' },
        ],
        '100',
      ),
    ).toEqual([]);
    const issues = checkSchedule(
      [
        { dueType: 'installment', dueDate: null, amount: '50', paidAmount: '60' },
        { dueType: 'installment', dueDate: '2026-01-01', amount: '0' },
      ],
      '100',
    );
    expect(issues.map((i) => i.code)).toEqual([
      'below_paid',
      'required',
      'too_small',
      'sum_mismatch',
    ]);
  });
  it('computes discounts exactly', () => {
    expect(discountAmount('7500000', 'percent', '2.5')).toBe('187500.00');
    expect(discountAmount('7500000', 'amount', '50000')).toBe('50000.00');
    expect(discountAmount('7500000', 'none', '10')).toBe('0.00');
  });
});
