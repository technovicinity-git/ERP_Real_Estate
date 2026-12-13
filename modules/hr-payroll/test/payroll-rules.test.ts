// Known-value payroll cases (P7-05 AC): gross, tax, PF and net exact for the standard Bangladesh
// structure, part months, adjustments, installments, bonus tax, the journal and the bank advice.
import { Decimal } from '@nexus/contracts';
import { describe, expect, it } from 'vitest';

import {
  annualTax,
  bankAdvice,
  bdStandardSlabs,
  bonusAmount,
  bonusTax,
  computePayslip,
  employedSpan,
  incomeYearOf,
  incomeYearSpan,
  journalTotals,
  monthEndOf,
  monthlyTax,
  payrollJournal,
  type PayslipInput,
  type PayslipTerms,
  previousPeriod,
  prorates,
  serviceMonths,
  slabTax,
} from '../src/payroll-rules.js';
import { bdStandardComponents } from '../src/salary-rules.js';

const terms: PayslipTerms[] = bdStandardComponents(60).map((c, i) => ({
  ...c,
  componentId: `c${i}`,
  calc: c.calc,
  kind: c.kind,
}));
const slabs = bdStandardSlabs('general');
const fullMonth = { inMonth: 31, employed: 31, absent: '0', lateAbsent: 0, otHours: '0' };

function slip(
  gross: string,
  over: Partial<PayslipInput> = {},
  ytd = { taxable: 0, tax: 0, pf: 0 },
) {
  return computePayslip({
    runType: 'salary',
    gross,
    terms,
    pfMember: true,
    days: fullMonth,
    adjustments: [],
    installments: [],
    pfEmployerPercent: 100,
    tax: (p) =>
      monthlyTax({
        ytdTaxable: ytd.taxable,
        ytdTax: ytd.tax,
        ytdPf: ytd.pf,
        monthTaxable: p.monthTaxable,
        thisTaxable: p.thisTaxable,
        monthPf: p.monthPf,
        monthsLeft: 12,
        declaredInvestment: 0,
        pfCountsAsInvestment: true,
        slabs,
      }),
    ...over,
  });
}

describe('the month', () => {
  it('knows month ends, income years and the month before', () => {
    expect(monthEndOf('2026-02')).toBe('2026-02-28');
    expect(monthEndOf('2028-02')).toBe('2028-02-29');
    expect(monthEndOf('2026-12')).toBe('2026-12-31');
    expect(previousPeriod('2027-01')).toBe('2026-12');
    expect(incomeYearOf('2026-12')).toBe('2026-27');
    expect(incomeYearOf('2027-06')).toBe('2026-27');
    expect(incomeYearOf('2027-07')).toBe('2027-28');
    expect(incomeYearSpan('2026-07')).toMatchObject({ index: 1, monthsLeft: 12 });
    expect(incomeYearSpan('2027-06')).toMatchObject({ index: 12, monthsLeft: 1 });
    expect(incomeYearSpan('2026-12')).toMatchObject({ firstDay: '2026-07-01', monthsLeft: 7 });
  });

  it('counts the days employed in the month', () => {
    expect(employedSpan('2026-12', '2020-01-01', null)).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      days: 31,
      inMonth: 31,
    });
    expect(employedSpan('2026-12', '2026-12-16', null)?.days).toBe(16);
    expect(employedSpan('2026-12', '2020-01-01', '2026-12-10')?.days).toBe(10);
    expect(employedSpan('2026-12', '2027-01-02', null)).toBeNull();
    expect(serviceMonths('2025-12-15', '2026-12-14')).toBe(11);
    expect(serviceMonths('2025-12-15', '2026-12-15')).toBe(12);
  });

  it('pro-rates lines that do not read the month’s figures', () => {
    const byCode = new Map(terms.map((t) => [t.code, t]));
    expect(prorates(byCode.get('BASIC')!)).toBe(true);
    expect(prorates(byCode.get('PF')!)).toBe(true);
    expect(prorates(byCode.get('OVERTIME')!)).toBe(false);
    expect(prorates(byCode.get('ABSENCE')!)).toBe(false);
    expect(prorates(byCode.get('TAX')!)).toBe(false);
  });
});

describe('income tax', () => {
  it('works through the slabs', () => {
    expect(slabTax(375_000, slabs).toFixed(2)).toBe('0.00');
    expect(slabTax(400_000, slabs).toFixed(2)).toBe('2500.00');
    // 300k × 10% + 400k × 15% + 275k × 20%
    expect(slabTax(1_350_000, slabs).toFixed(2)).toBe('145000.00');
    expect(slabTax(5_000_000, slabs).toFixed(2)).toBe(
      new Decimal(30_000 + 60_000 + 100_000 + 500_000 + 1_425_000 * 0.3).toFixed(2),
    );
  });

  it('exempts a third (capped), gives the investment rebate and the minimum tax', () => {
    const a = annualTax(600_000, slabs, 36_000);
    expect(a).toMatchObject({
      exempt: '200000.00',
      taxable: '400000.00',
      grossTax: '2500.00',
      rebate: '5400.00',
      minimumApplied: true,
      tax: '5000.00',
    });
    const b = annualTax(1_800_000, slabs, 108_000);
    expect(b).toMatchObject({
      exempt: '450000.00',
      taxable: '1350000.00',
      grossTax: '145000.00',
      rebate: '16200.00',
      tax: '128800.00',
    });
    expect(annualTax(500_000, slabs, 0).tax).toBe('0.00'); // under the free band after exemption
  });

  it('spreads the year’s tax over the months left, net of tax withheld', () => {
    const t = monthlyTax({
      ytdTaxable: 250_000,
      ytdTax: 50_000,
      ytdPf: 45_000,
      monthTaxable: 150_000,
      thisTaxable: 150_000,
      monthPf: 9_000,
      monthsLeft: 10,
      declaredInvestment: 0,
      pfCountsAsInvestment: true,
      slabs,
    });
    // income 250k + 150k × 10 = 1,750,000; exempt 450k; taxable 1.3M → 135,000;
    // rebate min(39,000, (45k + 90k) × 15% = 20,250) → 114,750; (114,750 − 50,000) ÷ 10
    expect(t.projectedIncome).toBe('1750000.00');
    expect(t.annual.tax).toBe('114750.00');
    expect(t.tax).toBe('6475.00');
  });

  it('taxes a bonus as the difference it makes to the year', () => {
    const t = bonusTax({
      ytdTaxable: 0,
      ytdTax: 0,
      ytdPf: 0,
      monthTaxable: 150_000,
      monthPf: 9_000,
      monthsLeft: 12,
      declaredInvestment: 0,
      pfCountsAsInvestment: true,
      slabs,
      bonus: 90_000,
    });
    // without: 1.8M → 128,800; with: 1.89M, taxable 1.44M → 163,000 − rebate 16,200 = 146,800
    expect(t.annual.tax).toBe('146800.00');
    expect(t.tax).toBe('18000.00');
  });
});

describe('the payslip (standard structure, 60% basic)', () => {
  it('gross 50,000, PF member, minimum tax', () => {
    const s = slip('50000');
    const amounts = Object.fromEntries(s.lines.map((l) => [l.code, l.amount]));
    expect(amounts).toEqual({
      BASIC: '30000.00',
      HOUSE_RENT: '15000.00',
      MEDICAL: '3000.00',
      CONVEYANCE: '2000.00',
      PF: '3000.00',
      TAX: '417.00',
    });
    expect(s).toMatchObject({
      earnings: '50000.00',
      deductions: '3417.00',
      net: '46583.00',
      taxable: '50000.00',
      tax: '417.00',
      pfEmployee: '3000.00',
      pfEmployer: '3000.00',
      costDeductions: '0.00',
      payableDays: '31.0',
      attention: [],
    });
  });

  it('gross 150,000 with overtime and an absence', () => {
    const s = slip('150000', {
      days: { inMonth: 31, employed: 31, absent: '2.0', lateAbsent: 0, otHours: '10' },
    });
    const amounts = Object.fromEntries(s.lines.map((l) => [l.code, l.amount]));
    // basic 90,000; OT 90,000 ÷ 208 × 2 × 10 = 8,653.85; absence 90,000 ÷ 30 × 2 = 6,000
    expect(amounts['OVERTIME']).toBe('8653.85');
    expect(amounts['ABSENCE']).toBe('6000.00');
    // projection: the recurring 150,000 × 11 + this month 158,653.85 − 6,000 = 1,802,653.85
    // exempt 450k → taxable 1,352,653.85 → 145,000 + 2,653.85 × 20% = 145,530.77 → 145,531
    // rebate min(40,579.62, 108,000 × 15% = 16,200) → 129,331; ÷ 12 = 10,777.58 → 10,778
    expect(s.taxable).toBe('152653.85');
    expect(s.tax).toBe('10778.00');
    expect(s.earnings).toBe('158653.85');
    expect(s.deductions).toBe(new Decimal(9000).plus(6000).plus(10778).toFixed(2));
    expect(s.net).toBe('132875.85');
    expect(s.costDeductions).toBe('6000.00');
  });

  it('pro-rates a joiner, adds adjustments and installments', () => {
    const s = slip('31000', {
      pfMember: false,
      days: { inMonth: 31, employed: 16, absent: '0', lateAbsent: 0, otHours: '0' },
      adjustments: [
        { id: 'a1', kind: 'earning', name: 'Arrear', amount: '1000', taxable: true },
        { id: 'a2', kind: 'deduction', name: 'Mobile bill', amount: '250', taxable: false },
      ],
      installments: [{ loanId: 'l1', kind: 'advance', docNo: 'LN-1', amount: '2000' }],
    });
    const amounts = Object.fromEntries(s.lines.map((l) => [l.code, l.amount]));
    // basic 18,600 × 16 ÷ 31 = 9,600; house 9,300 → 4,800; medical 1,860 → 960; conv 1,240 → 640
    expect(amounts).toMatchObject({
      BASIC: '9600.00',
      HOUSE_RENT: '4800.00',
      MEDICAL: '960.00',
      CONVEYANCE: '640.00',
      ADJ_EARN: '1000.00',
      ADJ_DED: '250.00',
      ADVANCE: '2000.00',
    });
    expect(s.lines.find((l) => l.code === 'ADVANCE')?.name).toBe('Advance recovery LN-1');
    expect(s.tax).toBe('0.00'); // 31,000 a month is under the free band
    expect(s.net).toBe('14750.00');
    expect(s.loanRecovery).toBe('2000.00');
    expect(s.attention).toEqual(['prorated']);
  });

  it('flags a negative net', () => {
    const s = slip('20000', {
      pfMember: false,
      installments: [{ loanId: 'l1', kind: 'loan', docNo: null, amount: '25000' }],
    });
    expect(s.net).toBe('-5000.00');
    expect(s.attention).toContain('negative_net');
  });

  it('a bonus run pays the bonus and its tax only', () => {
    expect(bonusAmount('90000', 12, { percent: 100, minServiceMonths: 12 })).toBe('90000.00');
    expect(bonusAmount('90000', 11, { percent: 100, minServiceMonths: 12 })).toBe('0.00');
    const s = computePayslip({
      runType: 'bonus',
      gross: '150000',
      terms,
      pfMember: true,
      days: fullMonth,
      adjustments: [],
      installments: [{ loanId: 'l1', kind: 'loan', docNo: null, amount: '100' }],
      pfEmployerPercent: 100,
      bonus: '90000.00',
      tax: (p) =>
        bonusTax({
          ytdTaxable: 0,
          ytdTax: 0,
          ytdPf: 0,
          monthTaxable: p.monthTaxable,
          monthPf: p.monthPf,
          monthsLeft: 12,
          declaredInvestment: 0,
          pfCountsAsInvestment: true,
          slabs,
          bonus: p.bonus,
        }),
    });
    expect(s.lines.map((l) => [l.code, l.amount])).toEqual([
      ['BONUS', '90000.00'],
      ['TAX', '18000.00'],
    ]);
    expect(s.net).toBe('72000.00');
    expect(s.pfEmployee).toBe('0.00');
  });
});

describe('posting and paying', () => {
  it('makes a balanced journal by cost centre', () => {
    const a = slip('50000');
    const b = slip('150000', {
      days: { inMonth: 31, employed: 31, absent: '2.0', lateAbsent: 0, otHours: '10' },
    });
    const c = slip('31000', {
      pfMember: false,
      installments: [{ loanId: 'l1', kind: 'advance', docNo: null, amount: '2000' }],
    });
    const lines = payrollJournal(
      [
        {
          employeeId: 'e1',
          partyId: 'p1',
          costCenterId: 'cc1',
          ...a,
          loanRecovery: a.loanRecovery,
        },
        { employeeId: 'e2', partyId: 'p2', costCenterId: 'cc2', ...b },
        { employeeId: 'e3', partyId: 'p3', costCenterId: 'cc1', ...c },
      ],
      {
        salaryExpense: 'EXP',
        salaryPayable: 'PAY',
        taxPayable: 'TAX',
        pfExpense: 'PFX',
        pfPayable: 'PFP',
        staffAdvances: 'ADV',
      },
    );
    const totals = journalTotals(lines);
    expect(totals.debit).toBe(totals.credit);
    expect(lines).toEqual([
      { accountId: 'EXP', costCenterId: 'cc1', debit: '81000.00' },
      { accountId: 'EXP', costCenterId: 'cc2', debit: '152653.85' },
      { accountId: 'PFX', costCenterId: 'cc1', debit: '3000.00' },
      { accountId: 'PFX', costCenterId: 'cc2', debit: '9000.00' },
      { accountId: 'PAY', credit: new Decimal(a.net).plus(b.net).plus(c.net).toFixed(2) },
      { accountId: 'TAX', credit: new Decimal(a.tax).plus(b.tax).plus(c.tax).toFixed(2) },
      { accountId: 'PFP', credit: '24000.00' },
      { accountId: 'ADV', partyId: 'p3', credit: '2000.00' },
    ]);
  });

  it('groups the bank advice by bank and pays the rest in cash', () => {
    const row = (code: string, net: string, bank: string | null) => ({
      employeeCode: code,
      employeeName: code,
      bankName: bank,
      bankBranch: null,
      bankAccountName: null,
      bankAccountNo: bank ? '123' : null,
      bankRoutingNo: null,
      net,
    });
    const advice = bankAdvice([
      row('E3', '100.50', 'DBBL'),
      row('E1', '200.00', 'BRAC'),
      row('E2', '300.00', 'DBBL'),
      row('E4', '50.00', null),
      row('E5', '0.00', null),
    ]);
    expect(advice.banks.map((b) => [b.bank, b.count, b.total])).toEqual([
      ['BRAC', 1, '200.00'],
      ['DBBL', 2, '400.50'],
    ]);
    expect(advice.banks[1]!.rows.map((r) => r.employeeCode)).toEqual(['E2', 'E3']);
    expect(advice.cash).toMatchObject({ count: 1, total: '50.00' });
  });
});
