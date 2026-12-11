// Receiving and billing arithmetic (P6-04): order net rate, receipt values and GRN clearing as
// cumulative shares that add up exactly, bill line amounts with VAT / VDS / TDS, the price match
// against the order, progress statuses, and the receipt and bill journals (balanced, merged).
import { Decimal } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  billJournal,
  billLineAmounts,
  type JournalLine,
  netRate,
  priceMatch,
  progressOf,
  proportionalValue,
  receiptJournal,
} from '../src/rules.js';

const balance = (lines: readonly JournalLine[]) =>
  lines.reduce((s, l) => s.add(l.debit ?? 0).sub(l.credit ?? 0), new Decimal(0)).toFixed(2);

describe('netRate', () => {
  it('takes the discount off, before VAT', () => {
    expect(netRate('480', '5').toFixed(4)).toBe('456.0000');
    expect(netRate('100').toFixed(4)).toBe('100.0000');
  });
});

describe('proportionalValue', () => {
  it('splits a total so the parts add up exactly', () => {
    // 1,000.00 over 3 units received one at a time.
    const first = proportionalValue({ total: '1000', qty: 3, done: 0, doneValue: 0, take: 1 });
    const second = proportionalValue({ total: '1000', qty: 3, done: 1, doneValue: first, take: 1 });
    const third = proportionalValue({
      total: '1000',
      qty: 3,
      done: 2,
      doneValue: new Decimal(first).add(second).toFixed(2),
      take: 1,
    });
    expect([first, second, third]).toEqual(['333.33', '333.34', '333.33']);
    expect(new Decimal(first).add(second).add(third).toFixed(2)).toBe('1000.00');
  });

  it('values over-receipts at the same rate and never goes below zero', () => {
    expect(proportionalValue({ total: '100', qty: 10, done: 10, doneValue: '100', take: 1 })).toBe(
      '10.00',
    );
    expect(proportionalValue({ total: '100', qty: 0, done: 0, doneValue: 0, take: 1 })).toBe(
      '0.00',
    );
    expect(proportionalValue({ total: '100', qty: 10, done: 0, doneValue: '50', take: 1 })).toBe(
      '0.00',
    );
  });
});

describe('billLineAmounts', () => {
  it('VAT, VDS and TDS on the value before VAT, to the paisa', () => {
    expect(
      billLineAmounts({ qty: '100', rate: '456', vatPct: '7.5', vdsPct: '7.5', tdsPct: '5' }),
    ).toEqual({
      taxable: '45600.00',
      vat: '3420.00',
      vds: '3420.00',
      tds: '2280.00',
      amount: '49020.00',
    });
    expect(billLineAmounts({ qty: '3', rate: '33.333' })).toEqual({
      taxable: '100.00',
      vat: '0.00',
      vds: '0.00',
      tds: '0.00',
      amount: '100.00',
    });
  });
});

describe('priceMatch', () => {
  it('equal is matched; lower or within tolerance passes; higher beyond is a mismatch', () => {
    expect(priceMatch('456', '456.0000', '2')).toEqual({ variancePct: '0.00', status: 'matched' });
    expect(priceMatch('440', '456', '0')).toEqual({
      variancePct: '-3.51',
      status: 'within_tolerance',
    });
    expect(priceMatch('465', '456', '2')).toEqual({
      variancePct: '1.97',
      status: 'within_tolerance',
    });
    expect(priceMatch('470', '456', '2')).toEqual({ variancePct: '3.07', status: 'mismatch' });
    expect(priceMatch('1', '0', '5')).toEqual({ variancePct: null, status: 'mismatch' });
    expect(priceMatch('0', '0', '5')).toEqual({ variancePct: null, status: 'matched' });
  });
});

describe('progressOf', () => {
  const S = ['none', 'partial', 'received'] as const;
  it('none, partial or all done', () => {
    expect(progressOf([], S)).toBe('none');
    expect(progressOf([{ target: '10', done: '0' }], S)).toBe('none');
    expect(
      progressOf(
        [
          { target: '10', done: '4' },
          { target: '5', done: '0' },
        ],
        S,
      ),
    ).toBe('partial');
    expect(
      progressOf(
        [
          { target: '10', done: '10' },
          { target: '5', done: '6' },
        ],
        S,
      ),
    ).toBe('received');
    expect(progressOf([{ target: null, done: '0' }], S)).toBe('none');
  });
});

describe('receiptJournal', () => {
  it('a site receiving into its work debits project WIP instead of inventory', () => {
    expect(
      receiptJournal({
        accounts: { stock: 'INV', expense: 'EXP', clearing: 'GRNC', wip: 'WIP' },
        costCenterId: 'gul',
        supplierId: 'sup',
        narration: 'GRN-9',
        lines: [
          { stocked: true, value: '5000.00', toWip: true },
          { stocked: false, value: '1000.00' },
        ],
      }).map((l) => [l.accountId, l.debit ?? null, l.credit ?? null]),
    ).toEqual([
      ['WIP', '5000.00', null],
      ['EXP', '1000.00', null],
      ['GRNC', null, '6000.00'],
    ]);
  });

  it('Dr inventory / expense on the cost centre, Cr GRN clearing with the supplier', () => {
    const lines = receiptJournal({
      accounts: { stock: 'A-1141', expense: 'A-5103', clearing: 'A-2108' },
      costCenterId: 'CC',
      supplierId: 'S',
      narration: 'GRN',
      lines: [
        { stocked: true, value: '45600.00' },
        { stocked: true, value: '400.00' },
        { stocked: false, value: '1000.00' },
      ],
    });
    expect(lines).toEqual([
      { accountId: 'A-1141', costCenterId: 'CC', debit: '46000.00', narration: 'GRN' },
      { accountId: 'A-5103', costCenterId: 'CC', debit: '1000.00', narration: 'GRN' },
      { accountId: 'A-2108', partyId: 'S', credit: '47000.00', narration: 'GRN' },
    ]);
    expect(balance(lines)).toBe('0.00');
  });
});

describe('billJournal', () => {
  const accounts = {
    clearing: 'CLR',
    variance: 'VAR',
    expense: 'EXP',
    vatInput: 'VAT',
    vds: 'VDS',
    tds: 'TDS',
    payable: 'PAY',
  };

  it('clears receipts, books the price difference, VAT input, withholding and the payable', () => {
    const lines = billJournal({
      accounts,
      supplierId: 'S',
      narration: 'Bill',
      lines: [
        // Billed 1% above the receipt value.
        {
          taxable: '46056.00',
          vat: '3454.20',
          vds: '0',
          tds: '2302.80',
          cleared: '45600.00',
          costCenterId: 'CC',
        },
        // A service billed without a receipt (2-way).
        {
          taxable: '1000.00',
          vat: '150.00',
          vds: '150.00',
          tds: '100.00',
          cleared: null,
          costCenterId: 'CC',
        },
      ],
    });
    expect(lines).toEqual([
      { accountId: 'CLR', partyId: 'S', debit: '45600.00', narration: 'Bill' },
      { accountId: 'VAR', costCenterId: 'CC', debit: '456.00', narration: 'Bill' },
      { accountId: 'EXP', costCenterId: 'CC', debit: '1000.00', narration: 'Bill' },
      { accountId: 'VAT', debit: '3604.20', narration: 'Bill' },
      { accountId: 'VDS', partyId: 'S', credit: '150.00', narration: 'Bill' },
      { accountId: 'TDS', partyId: 'S', credit: '2402.80', narration: 'Bill' },
      { accountId: 'PAY', partyId: 'S', credit: '48107.40', narration: 'Bill' },
    ]);
    expect(balance(lines)).toBe('0.00');
  });

  it('a lower bill credits the price difference; zero lines are left out', () => {
    const lines = billJournal({
      accounts,
      supplierId: 'S',
      narration: 'Bill',
      lines: [
        { taxable: '900.00', vat: '0', vds: '0', tds: '0', cleared: '1000.00', costCenterId: 'CC' },
      ],
    });
    expect(lines).toEqual([
      { accountId: 'CLR', partyId: 'S', debit: '1000.00', narration: 'Bill' },
      { accountId: 'VAR', costCenterId: 'CC', credit: '100.00', narration: 'Bill' },
      { accountId: 'PAY', partyId: 'S', credit: '900.00', narration: 'Bill' },
    ]);
    expect(balance(lines)).toBe('0.00');
  });
});
