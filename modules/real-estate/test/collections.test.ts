import { Decimal } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  allocate,
  checkManualAllocation,
  dueStatus,
  isExtraDue,
  type OpenDue,
  PlanError,
  saleSummary,
} from '../src/rules.js';

const due = (
  id: string,
  seq: number,
  dueDate: string | null,
  amount: string,
  paidAmount = '0',
  extra: Partial<OpenDue> = {},
): OpenDue => ({
  id,
  seq,
  dueType: 'installment',
  chargeKey: null,
  dueDate,
  amount,
  paidAmount,
  waivedAmount: '0',
  ...extra,
});

// Wireframe re-receive-payment sample: inst 7 partly paid, 8 and 9 overdue, a late fee, 10 next.
const DUES = [
  due('i7', 9, '2026-09-16', '148700', '50000'),
  due('i8', 10, '2026-10-15', '148700'),
  due('i9', 11, '2026-11-15', '148700'),
  due('lf', 12, '2026-11-30', '3300', '0', { dueType: 'charge', chargeKey: 'late_fee' }),
  due('i10', 13, '2026-12-15', '148700'),
  due('h', 41, null, '892375', '0', { dueType: 'milestone' }),
];
const TODAY = '2026-12-02';

describe('allocate (oldest due first)', () => {
  it('settles the wireframe sample exactly with the late fee last', () => {
    const out = allocate(DUES, '399400', TODAY, 'last');
    expect(out.lines).toEqual([
      { scheduleId: 'i7', amount: '98700.00', full: true },
      { scheduleId: 'i8', amount: '148700.00', full: true },
      { scheduleId: 'i9', amount: '148700.00', full: true },
      { scheduleId: 'lf', amount: '3300.00', full: true },
    ]);
    expect(out).toMatchObject({ allocated: '399400.00', advance: '0.00' });
  });

  it('pays the late fee first when the setting says so; a partial payment stops mid-due', () => {
    const out = allocate(DUES, '100000', TODAY, 'first');
    expect(out.lines).toEqual([
      { scheduleId: 'lf', amount: '3300.00', full: true },
      { scheduleId: 'i7', amount: '96700.00', full: false },
    ]);
  });

  it('keeps what is not due yet as advance (future and milestone dues are not touched)', () => {
    const out = allocate(DUES, '450000', TODAY);
    expect(out.allocated).toBe('399400.00');
    expect(out.advance).toBe('50600.00');
    expect(out.lines.map((l) => l.scheduleId)).not.toContain('i10');
    const none = allocate([due('x', 1, '2027-01-01', '1000')], '500', TODAY);
    expect(none).toEqual({ lines: [], allocated: '0.00', advance: '500.00' });
  });

  it('sums exactly for awkward amounts and refuses zero', () => {
    for (const amount of ['0.01', '98700.01', '123456.78', '399399.99']) {
      const out = allocate(DUES, amount, TODAY);
      const sum = out.lines.reduce((s, l) => s.plus(l.amount), new Decimal(0));
      expect(sum.plus(out.advance).toFixed(2)).toBe(new Decimal(amount).toFixed(2));
    }
    expect(() => allocate(DUES, '0', TODAY)).toThrow(PlanError);
  });

  it('orders same-day dues by schedule order', () => {
    const out = allocate(
      [due('b', 2, '2026-01-01', '100'), due('a', 1, '2026-01-01', '100')],
      '150',
      TODAY,
    );
    expect(out.lines.map((l) => l.scheduleId)).toEqual(['a', 'b']);
  });
});

describe('checkManualAllocation', () => {
  it('accepts lines within each due and keeps the rest as advance', () => {
    const out = checkManualAllocation(DUES, '200000', [
      { scheduleId: 'i10', amount: '148700' },
      { scheduleId: 'i7', amount: '50000' },
    ]);
    expect(out).toEqual({ issues: [], allocated: '198700.00', advance: '1300.00' });
  });

  it('refuses unknown dues, duplicates, zero, more than is left and more than the amount', () => {
    const out = checkManualAllocation(DUES, '100', [
      { scheduleId: 'nope', amount: '1' },
      { scheduleId: 'i7', amount: '98701' },
      { scheduleId: 'i7', amount: '1' },
      { scheduleId: 'i8', amount: '0' },
    ]);
    expect(out.issues.map((i) => i.code)).toEqual([
      'invalid',
      'too_big',
      'invalid',
      'too_small',
      'over_amount',
    ]);
  });
});

describe('saleSummary (Sale 360° cards)', () => {
  it('counts late fees in overdue but not in total; next due is the earliest unpaid dated due', () => {
    const s = saleSummary(
      [...DUES, due('p', 1, '2026-01-15', '892375', '892375', { dueType: 'booking_money' })],
      TODAY,
      '200000',
    );
    expect(s).toMatchObject({
      total: '2379550.00',
      paid: '942375.00',
      paidPercent: '39',
      pendingClearance: '200000.00',
      outstanding: '1437175.00',
      overdue: '399400.00',
      overdueCount: 4,
      nextDue: { amount: '148700.00', date: '2026-12-15' },
      settled: false,
    });
  });

  it('is settled when nothing is left', () => {
    const s = saleSummary([due('a', 1, '2026-01-01', '100', '100')], TODAY);
    expect(s).toMatchObject({ outstanding: '0.00', overdue: '0.00', nextDue: null, settled: true });
    expect(saleSummary([], TODAY).paidPercent).toBe('0');
  });

  it('knows penalty dues', () => {
    expect(isExtraDue({ dueType: 'charge', chargeKey: 'late_fee' })).toBe(true);
    expect(isExtraDue({ dueType: 'charge', chargeKey: 'bounce' })).toBe(true);
    expect(isExtraDue({ dueType: 'charge', chargeKey: 'utility' })).toBe(false);
    expect(isExtraDue({ dueType: 'installment', chargeKey: null })).toBe(false);
  });
});

describe('dueStatus with part payments', () => {
  it('a part-paid due not yet overdue is partial; overdue wins once past', () => {
    const row = { amount: '100', paidAmount: '40', waivedAmount: '0' };
    expect(dueStatus({ ...row, dueDate: '2026-12-31' }, TODAY)).toBe('partial');
    expect(dueStatus({ ...row, dueDate: TODAY }, TODAY)).toBe('partial');
    expect(dueStatus({ ...row, dueDate: '2026-11-01' }, TODAY)).toBe('overdue');
  });
});
