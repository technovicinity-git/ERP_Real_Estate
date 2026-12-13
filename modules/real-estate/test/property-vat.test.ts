import { describe, expect, it } from 'vitest';

import { isExtraDue, isVatDue, saleSummary, vatDuePlan, type VatSyncDue } from '../src/rules.js';

const due = (
  over: Partial<VatSyncDue> & { id: string; dueType: string; amount: string },
): VatSyncDue => ({
  partNo: 1,
  partCount: 1,
  label: null,
  dueDate: '2026-12-01',
  milestoneKey: null,
  paidAmount: '0',
  waivedAmount: '0',
  status: 'open',
  vatFor: null,
  ...over,
});

describe('vatDuePlan (P8-01)', () => {
  const price = [
    due({ id: 'bm', dueType: 'booking_money', amount: '750000' }),
    due({
      id: 'i1',
      dueType: 'installment',
      amount: '333333.33',
      partNo: 1,
      partCount: 2,
      dueDate: '2027-01-01',
    }),
    due({
      id: 'ms',
      dueType: 'milestone',
      amount: '750000',
      dueDate: null,
      milestoneKey: 'handover',
    }),
    due({ id: 'ch', dueType: 'charge', amount: '50000' }),
  ];

  it('adds a VAT due per price due (not charges), to the paisa, with its date or milestone', () => {
    const plan = vatDuePlan(price, '4.5');
    expect(plan.insert).toEqual([
      {
        vatFor: 'bm',
        amount: '33750.00',
        dueDate: '2026-12-01',
        milestoneKey: null,
        partNo: 1,
        partCount: 1,
        label: null,
      },
      {
        vatFor: 'i1',
        amount: '15000.00',
        dueDate: '2027-01-01',
        milestoneKey: null,
        partNo: 1,
        partCount: 2,
        label: null,
      },
      {
        vatFor: 'ms',
        amount: '33750.00',
        dueDate: null,
        milestoneKey: 'handover',
        partNo: 1,
        partCount: 1,
        label: null,
      },
    ]);
    expect(plan.update).toEqual([]);
    expect(plan.remove).toEqual([]);
  });

  it('is idempotent: VAT dues already in step need nothing', () => {
    const vat = vatDuePlan(price, '4.5').insert.map((v, i) =>
      due({
        id: `v${i}`,
        dueType: 'vat',
        amount: v.amount,
        dueDate: v.dueDate,
        milestoneKey: v.milestoneKey,
        vatFor: v.vatFor,
      }),
    );
    expect(vatDuePlan([...price, ...vat], '4.5')).toEqual({ insert: [], update: [], remove: [] });
  });

  it('a changed price due moves its VAT; a VAT due without its price due goes unless paid', () => {
    const rows = [
      due({ id: 'bm', dueType: 'booking_money', amount: '1000000', dueDate: '2026-11-01' }),
      due({ id: 'v-bm', dueType: 'vat', amount: '33750', vatFor: 'bm' }),
      due({ id: 'v-gone', dueType: 'vat', amount: '15000', vatFor: 'old-unpaid' }),
      due({
        id: 'v-paid',
        dueType: 'vat',
        amount: '15000',
        paidAmount: '5000',
        vatFor: 'old-paid',
      }),
    ];
    const plan = vatDuePlan(rows, '4.5');
    expect(plan.update).toEqual([
      { id: 'v-bm', amount: '45000.00', dueDate: '2026-11-01', milestoneKey: null, status: 'open' },
      {
        id: 'v-paid',
        amount: '5000.00',
        dueDate: '2026-12-01',
        milestoneKey: null,
        status: 'settled',
      },
    ]);
    expect(plan.remove).toEqual(['v-gone']);
    expect(plan.insert).toEqual([]);
  });

  it('never below what was paid; no rate removes unpaid VAT dues', () => {
    const rows = [
      due({ id: 'bm', dueType: 'booking_money', amount: '100000' }),
      due({
        id: 'v-bm',
        dueType: 'vat',
        amount: '4500',
        paidAmount: '4500',
        status: 'settled',
        vatFor: 'bm',
      }),
      due({ id: 'i1', dueType: 'installment', amount: '100000' }),
      due({ id: 'v-i1', dueType: 'vat', amount: '4500', vatFor: 'i1' }),
    ];
    // Lower rate: the paid VAT due stays at what was paid (settled).
    expect(vatDuePlan(rows, '2').update).toEqual([
      { id: 'v-i1', amount: '2000.00', dueDate: '2026-12-01', milestoneKey: null, status: 'open' },
    ]);
    const none = vatDuePlan(rows, null);
    expect(none.remove).toEqual(['v-i1']);
    expect(none.update).toEqual([]);
  });
});

describe('VAT dues in the sale cards', () => {
  it('owed and overdue like the price, but not part of it', () => {
    const s = saleSummary(
      [
        {
          id: 'a',
          seq: 1,
          dueType: 'booking_money',
          chargeKey: null,
          dueDate: '2026-11-01',
          amount: '1000000',
          paidAmount: '1000000',
          waivedAmount: '0',
        },
        {
          id: 'b',
          seq: 2,
          dueType: 'vat',
          chargeKey: null,
          dueDate: '2026-11-01',
          amount: '45000',
          paidAmount: '0',
          waivedAmount: '0',
        },
      ],
      '2026-12-09',
    );
    expect(s).toMatchObject({
      total: '1000000.00',
      paidPercent: '100',
      outstanding: '45000.00',
      overdue: '45000.00',
      settled: false,
    });
    expect(isVatDue({ dueType: 'vat' })).toBe(true);
    expect(isExtraDue({ dueType: 'vat', chargeKey: null })).toBe(false);
  });
});
