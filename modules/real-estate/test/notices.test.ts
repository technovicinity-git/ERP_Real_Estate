// P5-17: the customer statement ledger (exact running balance) and which reminder fits.
import { describe, expect, it } from 'vitest';

import { daysUntil, pickReminder, type StatementDue, statementLines } from '../src/rules.js';

const due = (over: Partial<StatementDue>): StatementDue => ({
  dueType: 'installment',
  partNo: 1,
  partCount: 1,
  label: null,
  dueDate: '2026-01-10',
  amount: '100000.00',
  waivedAmount: '0.00',
  status: 'due',
  ...over,
});

describe('statementLines', () => {
  it('orders dues and receipts by date with a running balance, dues first on the same day', () => {
    const s = statementLines(
      [
        due({ dueType: 'booking_money', dueDate: '2026-01-01', amount: '200000.00' }),
        due({ dueDate: '2026-02-01', amount: '100000.33' }),
        due({ dueDate: '2026-12-01', amount: '100000.00' }), // after asOf → upcoming
        due({ dueType: 'milestone', dueDate: null, label: 'Roof', amount: '500000.00' }),
      ],
      [
        {
          docNo: 'MR-1',
          receiptDate: '2026-01-01',
          mode: 'cash',
          amount: '150000.00',
          status: 'cleared',
          chequeNo: null,
        },
        {
          docNo: 'MR-2',
          receiptDate: '2026-01-20',
          mode: 'cheque',
          amount: '0.33',
          status: 'received',
          chequeNo: '7',
        },
        {
          docNo: 'MR-3',
          receiptDate: '2026-01-21',
          mode: 'cash',
          amount: '9.00',
          status: 'cancelled',
          chequeNo: null,
        },
      ],
      '2026-06-30',
    );
    expect(s.lines.map((l) => [l.date, l.kind, l.balance])).toEqual([
      ['2026-01-01', 'due', '200000.00'],
      ['2026-01-01', 'receipt', '50000.00'],
      ['2026-01-20', 'receipt', '49999.67'],
      ['2026-02-01', 'due', '150000.00'],
    ]);
    expect(s.lines[2]).toMatchObject({ ref: 'MR-2', pending: true });
    expect(s).toMatchObject({
      totalDebit: '300000.33',
      totalCredit: '150000.33',
      balance: '150000.00',
      advance: false,
    });
    // Dated after asOf first, then milestone dues without a date.
    expect(s.upcoming.map((d) => d.dueDate)).toEqual(['2026-12-01', null]);
  });

  it('nets waivers, drops waived dues, and shows money held in advance as a negative balance', () => {
    const s = statementLines(
      [
        due({ amount: '1000.00', waivedAmount: '200.00' }),
        due({ dueDate: '2026-01-11', amount: '50.00', waivedAmount: '50.00', status: 'waived' }),
      ],
      [
        {
          docNo: 'MR-9',
          receiptDate: '2026-01-12',
          mode: 'cash',
          amount: '1000.00',
          status: 'cleared',
          chequeNo: null,
        },
      ],
      '2026-01-31',
    );
    expect(s.lines.map((l) => [l.debit, l.credit, l.balance])).toEqual([
      ['800.00', '0.00', '800.00'],
      ['0.00', '1000.00', '-200.00'],
    ]);
    expect(s.advance).toBe(true);
  });
});

describe('reminders', () => {
  it('days until a date, across months and in the past', () => {
    expect(daysUntil('2026-01-30', '2026-02-02')).toBe(3);
    expect(daysUntil('2026-03-01', '2026-03-01')).toBe(0);
    expect(daysUntil('2026-03-01', '2026-02-27')).toBe(-2);
  });

  it('overdue first, else the next due; nothing without a phone or anything due', () => {
    expect(
      pickReminder({ customerPhone: '017', overdueCount: 2, nextDueDate: '2026-01-01' }),
    ).toEqual({ kind: 'overdue' });
    expect(
      pickReminder({ customerPhone: '017', overdueCount: 0, nextDueDate: '2026-01-01' }),
    ).toEqual({ kind: 'due' });
    expect(pickReminder({ customerPhone: ' ', overdueCount: 1, nextDueDate: null })).toEqual({
      problem: 'no_phone',
    });
    expect(pickReminder({ customerPhone: '017', overdueCount: 0, nextDueDate: null })).toEqual({
      problem: 'nothing_due',
    });
  });
});
