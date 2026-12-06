import { describe, expect, it } from 'vitest';

import {
  cancellationAmounts,
  checkRefundPlan,
  endOfPreviousMonth,
  isExtraDue,
  lateFeeForDue,
  type LateFeePolicy,
} from '../src/rules.js';

const PERCENT: LateFeePolicy = {
  method: 'percent_per_month',
  ratePercent: '2',
  perDay: '0',
  graceDays: 7,
  capPercent: '10',
};
const due = (payments: { appliedOn: string; amount: string }[] = [], extra = {}) => ({
  amount: '150000',
  dueDate: '2026-10-01',
  lateFeeThrough: null,
  lateFeeTotal: '0',
  payments,
  ...extra,
});

describe('lateFeeForDue', () => {
  it('charges 2% a month per unpaid day after the grace period', () => {
    // Grace ends 8 Oct; 9–31 Oct = 23 days × 150,000 × 2% / 30 = 2,300.00
    expect(lateFeeForDue(due(), PERCENT, '2026-10-31')).toEqual({ fee: '2300.00', days: 23 });
  });

  it('counts payments from the day they were applied', () => {
    // 100,000 paid on 20 Oct: 9–19 Oct on 150,000 (11 days = 1,100), 20–31 Oct on 50,000
    // (12 days = 400).
    const out = lateFeeForDue(
      due([{ appliedOn: '2026-10-20', amount: '100000' }]),
      PERCENT,
      '2026-10-31',
    );
    expect(out).toEqual({ fee: '1500.00', days: 23 });
  });

  it('owes nothing when paid within the grace period, or under method none', () => {
    expect(
      lateFeeForDue(due([{ appliedOn: '2026-10-05', amount: '150000' }]), PERCENT, '2026-10-31')
        .fee,
    ).toBe('0.00');
    expect(lateFeeForDue(due(), { ...PERCENT, method: 'none' }, '2026-10-31').fee).toBe('0.00');
  });

  it('continues after the last charge and stops at the cap', () => {
    const next = lateFeeForDue(
      due([], { lateFeeThrough: '2026-10-31', lateFeeTotal: '2300' }),
      PERCENT,
      '2026-11-30',
    );
    expect(next).toEqual({ fee: '3000.00', days: 30 });
    const capped = lateFeeForDue(
      due([], { lateFeeThrough: '2026-10-31', lateFeeTotal: '14000' }),
      PERCENT,
      '2026-11-30',
    );
    expect(capped.fee).toBe('1000.00');
    const full = lateFeeForDue(
      due([], { lateFeeThrough: '2026-10-31', lateFeeTotal: '15000' }),
      PERCENT,
      '2026-11-30',
    );
    expect(full.fee).toBe('0.00');
  });

  it('charges a fixed amount per unpaid day', () => {
    const out = lateFeeForDue(
      due(),
      { ...PERCENT, method: 'fixed_per_day', perDay: '50', capPercent: '0' },
      '2026-10-31',
    );
    expect(out).toEqual({ fee: '1150.00', days: 23 });
  });

  it('knows the end of the previous month and the penalty dues', () => {
    expect(endOfPreviousMonth('2026-12-01')).toBe('2026-11-30');
    expect(endOfPreviousMonth('2026-03-15')).toBe('2026-02-28');
    expect(isExtraDue({ dueType: 'charge', chargeKey: 'transfer_fee' })).toBe(true);
  });
});

describe('cancellationAmounts', () => {
  it('forfeits a percent of what was paid, then the admin fee and other deductions', () => {
    expect(
      cancellationAmounts({
        paid: '2500000',
        basis: 'percent',
        value: '10',
        adminFee: '5000',
        other: '0',
      }),
    ).toEqual({
      paid: '2500000.00',
      forfeiture: '250000.00',
      adminFee: '5000.00',
      other: '0.00',
      refundable: '2245000.00',
    });
  });

  it('never deducts more than was paid, and the parts add up', () => {
    const out = cancellationAmounts({
      paid: '100000',
      basis: 'fixed',
      value: '80000',
      adminFee: '30000',
      other: '5000',
    });
    expect(out).toEqual({
      paid: '100000.00',
      forfeiture: '80000.00',
      adminFee: '20000.00',
      other: '0.00',
      refundable: '0.00',
    });
    expect(
      cancellationAmounts({ paid: '1000', basis: 'none', value: '50', adminFee: '0', other: '0' })
        .refundable,
    ).toBe('1000.00');
  });
});

describe('checkRefundPlan', () => {
  it('needs instalments that add up exactly and are not in the past', () => {
    expect(
      checkRefundPlan(
        [
          { dueDate: '2027-01-15', amount: '1000' },
          { dueDate: '2027-02-15', amount: '500' },
        ],
        '1500',
        '2026-12-06',
      ),
    ).toEqual([]);
    expect(
      checkRefundPlan([{ dueDate: '2026-01-01', amount: '1500' }], '1500', '2026-12-06').map(
        (i) => i.code,
      ),
    ).toEqual(['past']);
    expect(
      checkRefundPlan([{ dueDate: '2027-01-01', amount: '100' }], '1500', '2026-12-06').map(
        (i) => i.code,
      ),
    ).toEqual(['sum_mismatch']);
    expect(checkRefundPlan([], '0', '2026-12-06')).toEqual([]);
    expect(checkRefundPlan([], '10', '2026-12-06').map((i) => i.code)).toEqual(['required']);
  });
});
