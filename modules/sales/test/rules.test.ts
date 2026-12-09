import { describe, expect, it } from 'vitest';

import {
  aging,
  allocateOldestFirst,
  bucketOf,
  creditNoteJournal,
  daysOverdue,
  invoiceJournal,
  lineAmounts,
  netRate,
  pickPriceList,
  receiptJournal,
  settlement,
  statementRows,
  totals,
} from '../src/rules.js';

const C = 'customer-1';
const A = {
  receivable: '1121',
  vatOutput: '2121',
  revenue: '4106',
  cogs: '5109',
  stock: '1141',
};

describe('lineAmounts', () => {
  it('takes the discount off, then VAT on what is left, each to the paisa', () => {
    expect(lineAmounts({ qty: '3', rate: '1250', discountPct: '10', vatPct: '15' })).toEqual({
      gross: '3750.00',
      discount: '375.00',
      taxable: '3375.00',
      vat: '506.25',
      amount: '3881.25',
    });
  });

  it('rounds half up and works with no discount or VAT', () => {
    expect(lineAmounts({ qty: '0.3333', rate: '10.005' })).toMatchObject({
      gross: '3.33',
      taxable: '3.33',
      vat: '0.00',
      amount: '3.33',
    });
    expect(lineAmounts({ qty: '1', rate: '99.99', vatPct: '7.5' }).vat).toBe('7.50');
  });

  it('totals are the sums of the lines’ parts', () => {
    const t = totals([
      lineAmounts({ qty: 1, rate: 1000, discountPct: 5, vatPct: 15 }),
      lineAmounts({ qty: 2, rate: '333.33', vatPct: 5 }),
    ]);
    expect(t).toEqual({
      discountTotal: '50.00',
      taxableTotal: '1616.66',
      vatTotal: '175.83',
      total: '1792.49',
    });
  });

  it('the net rate is the rate less the discount, to 4 places', () => {
    expect(netRate('1250', '10').toFixed(4)).toBe('1125.0000');
    expect(netRate('99.99', '33.33').toFixed(4)).toBe('66.6633');
  });
});

describe('journals', () => {
  it('an invoice debits the customer and credits sales per cost centre and VAT', () => {
    const lines = invoiceJournal({
      accounts: A,
      customerId: C,
      narration: 'INV-1',
      lines: [
        { revenueAccountId: A.revenue, costCenterId: 'cc1', taxable: '1000.00', vat: '150.00' },
        { revenueAccountId: A.revenue, costCenterId: 'cc1', taxable: '500.00', vat: '0.00' },
        { revenueAccountId: A.revenue, costCenterId: null, taxable: '200.00', vat: '30.00' },
      ],
    });
    expect(lines).toEqual([
      { accountId: '1121', partyId: C, debit: '1880.00', narration: 'INV-1' },
      { accountId: '4106', costCenterId: 'cc1', credit: '1500.00', narration: 'INV-1' },
      { accountId: '4106', costCenterId: null, credit: '200.00', narration: 'INV-1' },
      { accountId: '2121', credit: '180.00', narration: 'INV-1' },
    ]);
  });

  it('stocked lines add cost of goods sold against inventory on the warehouse’s centre', () => {
    const lines = invoiceJournal({
      accounts: A,
      customerId: C,
      narration: '',
      lines: [
        {
          revenueAccountId: A.revenue,
          costCenterId: null,
          taxable: '1000',
          vat: '150',
          cost: '640.50',
          stockCostCenterId: 'wh',
        },
      ],
    });
    const debit = lines.reduce((s, l) => s + Number(l.debit ?? 0), 0);
    const credit = lines.reduce((s, l) => s + Number(l.credit ?? 0), 0);
    expect(debit).toBe(credit);
    expect(lines).toContainEqual({
      accountId: '5109',
      costCenterId: 'wh',
      debit: '640.50',
      narration: '',
    });
    expect(lines).toContainEqual({
      accountId: '1141',
      costCenterId: 'wh',
      credit: '640.50',
      narration: '',
    });
  });

  it('a credit note reverses sales and VAT, and takes goods back at cost', () => {
    const lines = creditNoteJournal({
      accounts: A,
      customerId: C,
      narration: 'SCN-1',
      lines: [
        {
          revenueAccountId: A.revenue,
          costCenterId: null,
          taxable: '100',
          vat: '15',
          cost: '60',
          stockCostCenterId: 'wh',
        },
      ],
    });
    expect(lines).toEqual([
      { accountId: '4106', costCenterId: null, debit: '100.00', narration: 'SCN-1' },
      { accountId: '2121', debit: '15.00', narration: 'SCN-1' },
      { accountId: '1121', partyId: C, credit: '115.00', narration: 'SCN-1' },
      { accountId: '5109', costCenterId: 'wh', credit: '60.00', narration: 'SCN-1' },
      { accountId: '1141', costCenterId: 'wh', debit: '60.00', narration: 'SCN-1' },
    ]);
  });

  it('a receipt debits the bank and what the customer withheld, crediting all of it', () => {
    expect(
      receiptJournal({
        accounts: { deposit: '1103', receivable: '1121', vds: '1137', ait: '1136' },
        customerId: C,
        narration: 'SR-1',
        amount: '9500',
        vds: '450',
        ait: '50',
      }),
    ).toEqual([
      { accountId: '1103', debit: '9500.00', narration: 'SR-1' },
      { accountId: '1137', partyId: C, debit: '450.00', narration: 'SR-1' },
      { accountId: '1136', partyId: C, debit: '50.00', narration: 'SR-1' },
      { accountId: '1121', partyId: C, credit: '10000.00', narration: 'SR-1' },
    ]);
  });

  it('a receipt with nothing withheld has two lines', () => {
    expect(
      receiptJournal({
        accounts: { deposit: 'b', receivable: 'r', vds: 'v', ait: 'a' },
        customerId: C,
        narration: '',
        amount: '10',
      }),
    ).toHaveLength(2);
  });
});

describe('settlement and allocation', () => {
  it('outstanding and payment status', () => {
    expect(settlement({ total: '1000', received: 0, credited: 0 })).toEqual({
      outstanding: '1000.00',
      paymentStatus: 'unpaid',
    });
    expect(settlement({ total: '1000', received: '400', credited: '100' })).toEqual({
      outstanding: '500.00',
      paymentStatus: 'partial',
    });
    expect(settlement({ total: '1000', received: '900', credited: '100' })).toEqual({
      outstanding: '0.00',
      paymentStatus: 'paid',
    });
  });

  it('spreads money over invoices earliest due first, then by number', () => {
    expect(
      allocateOldestFirst('1500', [
        { id: 'c', outstanding: '800', dueDate: '2026-03-01', docNo: 'INV-3' },
        { id: 'a', outstanding: '1000', dueDate: '2026-01-15', docNo: 'INV-1' },
        { id: 'b', outstanding: '300', dueDate: '2026-01-15', docNo: 'INV-2' },
      ]),
    ).toEqual([
      { invoiceId: 'a', amount: '1000.00' },
      { invoiceId: 'b', amount: '300.00' },
      { invoiceId: 'c', amount: '200.00' },
    ]);
  });

  it('leaves the rest unallocated when invoices owe less', () => {
    expect(
      allocateOldestFirst('50', [{ id: 'a', outstanding: '20', dueDate: '2026-01-01' }]),
    ).toEqual([{ invoiceId: 'a', amount: '20.00' }]);
    expect(allocateOldestFirst('50', [])).toEqual([]);
  });
});

describe('statement and aging', () => {
  it('runs the balance from the opening in date order, invoices before receipts on a day', () => {
    const rows = statementRows('500', [
      { date: '2026-02-10', kind: 'receipt' as const, docNo: 'SR-1', debit: 0, credit: '700' },
      { date: '2026-02-10', kind: 'invoice' as const, docNo: 'INV-2', debit: '1150', credit: 0 },
      { date: '2026-02-12', kind: 'credit_note' as const, docNo: 'SCN-1', debit: 0, credit: '115' },
    ]);
    expect(rows.map((r) => [r.docNo, r.balance])).toEqual([
      ['INV-2', '1650.00'],
      ['SR-1', '950.00'],
      ['SCN-1', '835.00'],
    ]);
  });

  it('days overdue and buckets', () => {
    expect(daysOverdue('2026-03-31', '2026-03-31')).toBe(0);
    expect(daysOverdue('2026-03-31', '2026-03-01')).toBe(0);
    expect(daysOverdue('2026-01-31', '2026-03-01')).toBe(29);
    expect([0, 1, 30, 31, 60, 61, 90, 91].map(bucketOf)).toEqual([
      'current',
      'd1_30',
      'd1_30',
      'd31_60',
      'd31_60',
      'd61_90',
      'd61_90',
      'over_90',
    ]);
  });

  it('adds up what is outstanding by bucket', () => {
    expect(
      aging('2026-06-30', [
        { dueDate: '2026-07-15', outstanding: '100' },
        { dueDate: '2026-06-10', outstanding: '200' },
        { dueDate: '2026-04-15', outstanding: '300' },
        { dueDate: '2026-01-01', outstanding: '400.50' },
      ]),
    ).toEqual({
      current: '100.00',
      d1_30: '200.00',
      d31_60: '0.00',
      d61_90: '300.00',
      over_90: '400.50',
      total: '1000.50',
    });
  });
});

describe('pickPriceList', () => {
  const list = (id: string, extra: Partial<Parameters<typeof pickPriceList>[0][number]>) => ({
    id,
    partyId: null,
    isDefault: false,
    active: true,
    validFrom: null,
    validTo: null,
    ...extra,
  });

  it('the customer’s own list in force first, else the default in force', () => {
    const lists = [
      list('default-2025', { isDefault: true, validTo: '2025-12-31' }),
      list('default-2026', { isDefault: true, validFrom: '2026-01-01' }),
      list('own', { partyId: C, validFrom: '2026-03-01' }),
      list('other', { partyId: 'someone-else' }),
    ];
    expect(pickPriceList(lists, C, '2026-02-01')?.id).toBe('default-2026');
    expect(pickPriceList(lists, C, '2026-03-01')?.id).toBe('own');
    expect(pickPriceList(lists, C, '2025-06-01')?.id).toBe('default-2025');
    expect(pickPriceList([list('x', { isDefault: true, active: false })], C, '2026-01-01')).toBe(
      null,
    );
  });
});
