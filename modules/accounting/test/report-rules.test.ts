import { describe, expect, it } from 'vitest';

import {
  addMonths,
  balanceSheet,
  cashFlow,
  checkBudget,
  closingLines,
  fifoAging,
  monthEnd,
  monthlyDepreciation,
  profitAndLoss,
  type ReportAccount,
  spreadBudget,
  trialBalance,
} from '../src/report-rules.js';
import { monthsBetween, reportCsv } from '../src/reports.js';

const acc = (
  id: string,
  code: string,
  accountType: ReportAccount['accountType'],
  parentId: string | null = null,
  extra: Partial<ReportAccount> = {},
): ReportAccount => ({
  id,
  code,
  name: `Account ${code}`,
  nameBn: null,
  accountType,
  parentId,
  isGroup: false,
  cashBank: 'none',
  cashFlow: 'operating',
  ...extra,
});

// A tiny chart: assets group with cash, bank, receivable, equipment; a loan; capital; sales;
// salaries.
const ACCOUNTS: ReportAccount[] = [
  acc('A', '1000', 'asset', null, { isGroup: true }),
  acc('cash', '1101', 'asset', 'A', { cashBank: 'cash' }),
  acc('bank', '1111', 'asset', 'A', { cashBank: 'bank' }),
  acc('ar', '1121', 'asset', 'A'),
  acc('eq', '1211', 'asset', 'A', { cashFlow: 'investing' }),
  acc('loan', '2201', 'liability', null, { cashFlow: 'financing' }),
  acc('cap', '3101', 'equity', null, { cashFlow: 'financing' }),
  acc('re', '3102', 'equity', null, { cashFlow: 'financing' }),
  acc('sales', '4101', 'income'),
  acc('sal', '5201', 'expense'),
];

describe('trial balance', () => {
  const sums = new Map([
    ['cash', { opening: '1000.00', debit: '0.00', credit: '300.00' }],
    ['bank', { opening: '0.00', debit: '500.00', credit: '0.00' }],
    ['cap', { opening: '-1000.00', debit: '0.00', credit: '0.00' }],
    ['sales', { opening: '0.00', debit: '0.00', credit: '500.00' }],
    ['sal', { opening: '0.00', debit: '300.00', credit: '0.00' }],
  ]);
  it('rolls groups up, hides zero rows and balances', () => {
    const tb = trialBalance(ACCOUNTS, sums);
    expect(tb.rows.map((r) => r.code)).toEqual(['1000', '1101', '1111', '3101', '4101', '5201']);
    expect(tb.rows[0]).toMatchObject({ isGroup: true, closingDebit: '1200.00', depth: 0 });
    expect(tb.rows[1]).toMatchObject({
      depth: 1,
      openingDebit: '1000.00',
      credit: '300.00',
      closingDebit: '700.00',
    });
    expect(tb.totals).toEqual({
      openingDebit: '1000.00',
      openingCredit: '1000.00',
      debit: '800.00',
      credit: '800.00',
      closingDebit: '1500.00',
      closingCredit: '1500.00',
    });
  });
  it('groups only keeps the group rows, zero rows on request', () => {
    expect(trialBalance(ACCOUNTS, sums, { groupsOnly: true }).rows.map((r) => r.code)).toEqual([
      '1000',
      '3101',
      '4101',
      '5201',
    ]);
    expect(trialBalance(ACCOUNTS, sums, { showZero: true }).rows).toHaveLength(ACCOUNTS.length);
  });
});

describe('statements', () => {
  // Net debit per account up to a day: capital 1000 in, loan 400, sales 500, salaries 300.
  const net = new Map([
    ['cash', '700.00'],
    ['bank', '900.00'],
    ['ar', '0.00'],
    ['eq', '200.00'],
    ['loan', '-400.00'],
    ['cap', '-1000.00'],
    ['sales', '-700.00'],
    ['sal', '300.00'],
  ]);
  it('profit & loss: income minus expense in natural signs', () => {
    const pl = profitAndLoss(ACCOUNTS, net);
    expect(pl).toMatchObject({ netProfit: '400.00' });
    expect(pl.income.total).toBe('700.00');
    expect(pl.expense.rows[0]).toMatchObject({ code: '5201', amount: '300.00' });
  });
  it('balance sheet balances with the unclosed profit in equity', () => {
    const bs = balanceSheet(ACCOUNTS, net);
    expect(bs.assets.total).toBe('1800.00');
    expect(bs.liabilities.total).toBe('400.00');
    expect(bs.equity.total).toBe('1000.00');
    expect(bs.unclosedProfit).toBe('400.00');
    expect(bs.totalLiabilitiesAndEquity).toBe('1800.00');
    expect(bs.difference).toBe('0.00');
  });
  it('cash flow: indirect method agrees with the change in cash', () => {
    // Movement in the period: sales 700 (500 cash, 200 receivable), salaries 300 by cash,
    // equipment 200 by bank, loan 400 in, receivable collected 200 into the bank.
    const movement = new Map([
      ['cash', '200.00'],
      ['bank', '400.00'],
      ['ar', '0.00'],
      ['eq', '200.00'],
      ['loan', '-400.00'],
      ['sales', '-700.00'],
      ['sal', '300.00'],
    ]);
    const cf = cashFlow(ACCOUNTS, movement, { opening: '1000.00', closing: '1600.00' });
    expect(cf.netProfit).toBe('400.00');
    expect(cf.operating.total).toBe('400.00');
    expect(cf.investing).toMatchObject({
      total: '-200.00',
      items: [expect.objectContaining({ code: '1211', amount: '-200.00' })],
    });
    expect(cf.financing.total).toBe('400.00');
    expect(cf.netChange).toBe('600.00');
    expect(cf.difference).toBe('0.00');
  });
});

describe('aging', () => {
  it('FIFO: payments settle the oldest invoices, the rest is aged', () => {
    const out = fifoAging(
      [
        { date: '2026-08-01', debit: '1000.00', credit: '0' },
        { date: '2026-10-15', debit: '500.00', credit: '0' },
        { date: '2026-11-20', debit: '300.00', credit: '0' },
        { date: '2026-11-25', debit: '0', credit: '1200.00' },
      ],
      '2026-12-06',
      'receivable',
    );
    // 1000 (Aug) and 200 of 500 (Oct 15) settled: 300 of Oct 15 is 52 days old, Nov 20 is 16.
    expect(out).toEqual({
      total: '600.00',
      buckets: { '0_30': '300.00', '31_60': '300.00', '61_90': '0.00', '90_plus': '0.00' },
      unapplied: '0.00',
      oldest: '2026-10-15',
    });
  });
  it('an overpayment is an advance; payables run the other way', () => {
    expect(
      fifoAging(
        [
          { date: '2026-01-01', debit: '100.00', credit: '0' },
          { date: '2026-01-05', debit: '0', credit: '150.00' },
        ],
        '2026-12-06',
        'receivable',
      ),
    ).toMatchObject({ total: '-50.00', unapplied: '-50.00', oldest: null });
    expect(
      fifoAging([{ date: '2026-07-01', debit: '0', credit: '900.00' }], '2026-12-06', 'payable'),
    ).toMatchObject({ total: '900.00', buckets: { '90_plus': '900.00' } });
  });
});

describe('budgets', () => {
  it('spreads the annual amount evenly, the remainder in the last month', () => {
    const out = spreadBudget('100000.00', {});
    expect(out.months.m01).toBe('8333.33');
    expect(out.months.m12).toBe('8333.37');
    expect(out.annual).toBe('100000.00');
  });
  it('given months make the annual total', () => {
    expect(spreadBudget('5', { m01: '100.10', m06: '0.20' })).toMatchObject({
      annual: '100.30',
      months: { m01: '100.10', m02: '0.00', m06: '0.20' },
    });
  });
  it('the check: actual + voucher over the annual budget; a line without cost centre covers all', () => {
    const lines = [
      { accountId: 'sal', costCenterId: null, annual: '1000.00' },
      { accountId: 'rent', costCenterId: 'p1', annual: '500.00' },
    ];
    const actual = (a: string) => (a === 'sal' ? '900.00' : '0.00');
    expect(
      checkBudget(lines, actual, [{ accountId: 'sal', costCenterId: 'p9', debit: '50.00' }]),
    ).toEqual([]);
    expect(checkBudget(lines, actual, [{ accountId: 'sal', debit: '150.00' }])).toEqual([
      {
        accountId: 'sal',
        costCenterId: null,
        budget: '1000.00',
        actual: '900.00',
        voucher: '150.00',
        over: '50.00',
      },
    ]);
    // Another cost centre isn't budgeted on the rent line; a credit never exceeds.
    expect(
      checkBudget(lines, actual, [{ accountId: 'rent', costCenterId: 'p2', debit: '900.00' }]),
    ).toEqual([]);
    expect(checkBudget(lines, actual, [{ accountId: 'sal', credit: '5000.00' }])).toEqual([]);
  });
});

describe('depreciation', () => {
  const base = {
    method: 'straight_line' as const,
    cost: '120000.00',
    salvageValue: '0.00',
    usefulLifeMonths: 36,
    ratePercent: null,
    accumulated: '0.00',
    depreciateFrom: '2026-07-15',
    depreciatedTo: null,
    status: 'active' as const,
  };
  it('straight line per month; nothing before the start month or twice for a month', () => {
    expect(monthlyDepreciation(base, '2026-06-01')).toBe('0.00');
    expect(monthlyDepreciation(base, '2026-07-01')).toBe('3333.33');
    expect(monthlyDepreciation({ ...base, depreciatedTo: '2026-07-31' }, '2026-07-01')).toBe(
      '0.00',
    );
    expect(monthlyDepreciation({ ...base, status: 'disposed' }, '2026-08-01')).toBe('0.00');
  });
  it('never below salvage: the last month takes what is left', () => {
    expect(
      monthlyDepreciation(
        { ...base, salvageValue: '20000.00', accumulated: '98000.00' },
        '2029-06-01',
      ),
    ).toBe('2000.00');
    expect(monthlyDepreciation({ ...base, accumulated: '120000.00' }, '2029-07-01')).toBe('0.00');
  });
  it('reducing balance: book value × rate / 12', () => {
    expect(
      monthlyDepreciation(
        {
          ...base,
          method: 'reducing_balance',
          usefulLifeMonths: null,
          ratePercent: '20',
          accumulated: '20000.00',
        },
        '2027-07-01',
      ),
    ).toBe('1666.67');
  });
  it('month helpers', () => {
    expect(monthEnd('2028-02-01')).toBe('2028-02-29');
    expect(addMonths('2026-12-01', 1)).toBe('2027-01-01');
    expect(addMonths('2026-01-01', -1)).toBe('2025-12-01');
    expect(monthsBetween('2026-07-01', '2026-09-15')).toBe(3);
  });
});

describe('year-end close', () => {
  it('zeroes income and expense per cost centre; profit to retained earnings', () => {
    const out = closingLines(
      ACCOUNTS,
      [
        { accountId: 'sales', costCenterId: 'p1', net: '-700.00' },
        { accountId: 'sal', costCenterId: null, net: '300.00' },
        { accountId: 'cash', costCenterId: null, net: '999.00' },
      ],
      're',
    );
    expect(out.netProfit).toBe('400.00');
    expect(out.lines).toEqual([
      { accountId: 'sales', costCenterId: 'p1', debit: '700.00', credit: '0.00' },
      { accountId: 'sal', costCenterId: null, debit: '0.00', credit: '300.00' },
      { accountId: 're', costCenterId: null, debit: '0.00', credit: '400.00' },
    ]);
  });
  it('a loss debits retained earnings', () => {
    const out = closingLines(
      ACCOUNTS,
      [{ accountId: 'sal', costCenterId: null, net: '50.00' }],
      're',
    );
    expect(out.lines.at(-1)).toEqual({
      accountId: 're',
      costCenterId: null,
      debit: '50.00',
      credit: '0.00',
    });
  });
});

describe('CSV', () => {
  it('quotes, guards formulas and totals a trial balance', () => {
    const csv = reportCsv({
      report: 'trial_balance',
      from: '2026-07-01',
      to: '2026-12-06',
      rows: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          code: '1101',
          name: '=HYPERLINK("x")',
          nameBn: null,
          accountType: 'asset',
          isGroup: false,
          depth: 0,
          openingDebit: '0.00',
          openingCredit: '0.00',
          debit: '10.00',
          credit: '0.00',
          closingDebit: '10.00',
          closingCredit: '0.00',
        },
      ],
      totals: {
        openingDebit: '0.00',
        openingCredit: '0.00',
        debit: '10.00',
        credit: '0.00',
        closingDebit: '10.00',
        closingCredit: '0.00',
      },
    });
    const lines = csv.trim().split('\r\n');
    expect(lines[1]).toBe(`1101,"'=HYPERLINK(""x"")",,0.00,0.00,10.00,0.00,10.00,0.00`);
    expect(lines[2]).toBe(',Total,,0.00,0.00,10.00,0.00,10.00,0.00');
  });
});
