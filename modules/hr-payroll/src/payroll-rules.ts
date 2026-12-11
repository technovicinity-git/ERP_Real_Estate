// Payroll rules without the database (P7-05; 08-MODULES/hr-payroll.md "Payroll",
// docs/wireframes/hr-payroll-run.md):
//   - a month's figures: the days an employee was employed (joined or left mid-month → the lines
//     that don't depend on the month's attendance are pro-rated by calendar days), absent days
//     (attendance + unpaid leave), overtime hours;
//   - the payslip: the salary structure worked out with the month's figures, one-off
//     adjustments, loan and advance installments, income tax withheld and PF (employee's
//     deduction, employer's contribution); amounts to the paisa, half up;
//   - Bangladesh income tax on salary (Income Tax Act 2023): income year July–June; the year's
//     income is projected (paid so far + this month × the months left); exempt min(⅓ of income,
//     the cap, 450,000); progressive slabs (data, per income year and category); investment
//     rebate min(3% of taxable income, 15% of eligible investment, the cap 1,000,000); minimum tax
//     when any tax is due; this month's tax = (the year's tax − tax withheld so far) ÷ months
//     left, to the taka. A bonus's tax = the year's tax with the bonus − without it;
//   - the payroll journal: Dr salaries (by cost centre; absence and other deductions reduce it),
//     Dr employer's PF, Cr salaries payable (net), Cr tax payable, Cr PF payable (both shares),
//     Cr staff advances per employee (loan and advance recovery) — balanced by construction;
//   - the bank advice: employees with a bank account grouped by bank; the rest paid in cash.
import { Decimal } from '@nexus/contracts';
import { ExprSchema, exprVars } from '@nexus/core-metadata';

import { addDays, daysBetween, type DecValue } from './rules.js';
import { computeSalary, RUN_VARS, type SalaryLineTerms } from './salary-rules.js';

export const RUN_TYPES = ['salary', 'bonus'] as const;
export type RunType = (typeof RUN_TYPES)[number];
export const RUN_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'posted',
  'paid',
  'cancelled',
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const COMPUTE_STATUSES = ['not_started', 'queued', 'running', 'done', 'failed'] as const;
export type ComputeStatus = (typeof COMPUTE_STATUSES)[number];
export const TAX_CATEGORIES = ['general', 'female_senior', 'disabled', 'freedom_fighter'] as const;
export type TaxCategory = (typeof TAX_CATEGORIES)[number];
export const LOAN_KINDS = ['loan', 'advance'] as const;
export type LoanKind = (typeof LOAN_KINDS)[number];
/** Notes on a payslip; `negative_net` blocks submitting the run. */
export const ATTENTION_CODES = ['negative_net', 'no_bank', 'prorated', 'not_eligible'] as const;
export type AttentionCode = (typeof ATTENTION_CODES)[number];
export const BLOCKING_ATTENTION: readonly AttentionCode[] = ['negative_net'];
/** Roles of deductions that are withheld for someone else (not a cost reduction). */
const WITHHELD_ROLES = ['pf', 'tax', 'loan', 'advance'];

const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const taka = (d: Decimal) => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
const pad = (n: number) => String(n).padStart(2, '0');

// ------------------------------------------------------------------ the month

export const monthStart = (period: string) => `${period}-01`;
export function monthEndOf(period: string) {
  const y = +period.slice(0, 4);
  const m = +period.slice(5, 7);
  return addDays(m === 12 ? `${y + 1}-01-01` : `${y}-${pad(m + 1)}-01`, -1);
}
export const daysInMonthOf = (period: string) => +monthEndOf(period).slice(8, 10);

/** The month before ("2026-01" → "2025-12"). */
export function previousPeriod(period: string) {
  const y = +period.slice(0, 4);
  const m = +period.slice(5, 7);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}

/** The income year (July–June) a month falls in: "2026-12" → "2026-27". */
export function incomeYearOf(period: string) {
  const y = +period.slice(0, 4);
  const start = +period.slice(5, 7) >= 7 ? y : y - 1;
  return `${start}-${pad((start + 1) % 100)}`;
}

/** First and last month of an income year, and where a month sits in it (July = 1). */
export function incomeYearSpan(period: string) {
  const year = incomeYearOf(period);
  const start = +year.slice(0, 4);
  const m = +period.slice(5, 7);
  const index = m >= 7 ? m - 6 : m + 6;
  return {
    year,
    firstPeriod: `${start}-07`,
    lastPeriod: `${start + 1}-06`,
    firstDay: `${start}-07-01`,
    index,
    /** This month and the ones after it in the year. */
    monthsLeft: 13 - index,
  };
}

/** Days of the month the employee was on the payroll (null: not employed that month). */
export function employedSpan(period: string, joiningDate: string, lastWorkingDay: string | null) {
  const first = monthStart(period);
  const last = monthEndOf(period);
  const from = joiningDate > first ? joiningDate : first;
  const to = lastWorkingDay && lastWorkingDay < last ? lastWorkingDay : last;
  if (to < from) return null;
  return { from, to, days: daysBetween(from, to) + 1, inMonth: daysBetween(first, last) + 1 };
}

/** Whole months of service from joining to a date. */
export function serviceMonths(joiningDate: string, asOf: string) {
  if (asOf < joiningDate) return 0;
  const [y1, m1, d1] = joiningDate.split('-').map(Number) as [number, number, number];
  const [y2, m2, d2] = asOf.split('-').map(Number) as [number, number, number];
  return (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
}

/**
 * Whether a structure line is pro-rated for a part month: every line whose amount doesn't read
 * the month's figures (overtime and absence already count actual hours and days).
 */
export function prorates(term: Pick<SalaryLineTerms, 'calc' | 'formula'>) {
  if (term.calc === 'payroll') return false;
  if (term.calc !== 'formula') return true;
  const parsed = ExprSchema.safeParse(term.formula);
  if (!parsed.success) return true;
  return !exprVars(parsed.data).some((v) => (RUN_VARS as readonly string[]).includes(v));
}

// ------------------------------------------------------------------ income tax

export interface TaxSlab {
  /** Width of the band; null = the rest of the income. */
  limit: string | null;
  /** Percent. */
  rate: string;
}

/** Tax on a taxable income through progressive slabs (in order). */
export function slabTax(taxable: DecValue, slabs: readonly TaxSlab[]): Decimal {
  let rest = Decimal.max(0, new Decimal(taxable));
  let tax = new Decimal(0);
  for (const s of slabs) {
    if (rest.lte(0)) break;
    const band = s.limit === null ? rest : Decimal.min(rest, s.limit);
    tax = tax.plus(band.times(s.rate).dividedBy(100));
    rest = rest.minus(band);
  }
  return tax;
}

/** Bands of income year 2025-26 onwards (Finance Act 2025) by category: the first band is free. */
export function bdStandardSlabs(category: TaxCategory): TaxSlab[] {
  const free = {
    general: 375_000,
    female_senior: 425_000,
    disabled: 500_000,
    freedom_fighter: 525_000,
  };
  return [
    { limit: String(free[category]), rate: '0' },
    { limit: '300000', rate: '10' },
    { limit: '400000', rate: '15' },
    { limit: '500000', rate: '20' },
    { limit: '2000000', rate: '25' },
    { limit: null, rate: '30' },
  ];
}

export interface TaxRules {
  /** Exempt part of salary: min(income ÷ 3, this cap). */
  exemptCap: DecValue;
  /** Investment rebate cap. */
  rebateCap: DecValue;
  /** Minimum tax once any tax is due (0 = none). */
  minimumTax: DecValue;
}
export const BD_TAX_RULES: TaxRules = {
  exemptCap: 450_000,
  rebateCap: 1_000_000,
  minimumTax: 5000,
};

export interface AnnualTax {
  income: string;
  exempt: string;
  taxable: string;
  grossTax: string;
  investment: string;
  rebate: string;
  minimumApplied: boolean;
  tax: string;
}

/** The year's tax on a salary income (all to the taka). */
export function annualTax(
  income: DecValue,
  slabs: readonly TaxSlab[],
  investment: DecValue,
  rules: TaxRules = BD_TAX_RULES,
): AnnualTax {
  const inc = Decimal.max(0, new Decimal(income));
  const exempt = taka(Decimal.min(inc.dividedBy(3), rules.exemptCap));
  const taxable = inc.minus(exempt);
  const gross = taka(slabTax(taxable, slabs));
  const inv = Decimal.max(0, new Decimal(investment));
  const rebate = gross.isZero()
    ? new Decimal(0)
    : taka(
        Decimal.min(taxable.times(3).dividedBy(100), inv.times(15).dividedBy(100), rules.rebateCap),
      );
  let tax = Decimal.max(0, gross.minus(rebate));
  let minimumApplied = false;
  if (gross.gt(0) && tax.lt(rules.minimumTax)) {
    tax = new Decimal(rules.minimumTax);
    minimumApplied = true;
  }
  return {
    income: inc.toFixed(2),
    exempt: exempt.toFixed(2),
    taxable: taxable.toFixed(2),
    grossTax: gross.toFixed(2),
    investment: inv.toFixed(2),
    rebate: rebate.toFixed(2),
    minimumApplied,
    tax: tax.toFixed(2),
  };
}

export interface TaxProjectionInput {
  /** Taxable pay already posted this income year (other runs). */
  ytdTaxable: DecValue;
  /** Tax already withheld this income year. */
  ytdTax: DecValue;
  /** PF already contributed by the employee this income year (counts as investment). */
  ytdPf: DecValue;
  /** This month's taxable pay, as a month to project (full month's salary). */
  monthTaxable: DecValue;
  /** This month's taxable pay actually paid (part month, one-off adjustments). */
  thisTaxable: DecValue;
  monthPf: DecValue;
  /** This month and the months after it in the income year. */
  monthsLeft: number;
  /** Investment the employee declared for the year. */
  declaredInvestment: DecValue;
  pfCountsAsInvestment: boolean;
  slabs: readonly TaxSlab[];
  rules?: TaxRules;
}

export interface TaxProjection {
  incomeYear?: string;
  ytdTaxable: string;
  ytdTax: string;
  monthsLeft: number;
  projectedIncome: string;
  annual: AnnualTax;
  /** Tax withheld this month. */
  tax: string;
}

/** This month's tax from the year's projection. */
export function monthlyTax(i: TaxProjectionInput): TaxProjection {
  const left = Math.max(1, i.monthsLeft);
  const projected = new Decimal(i.ytdTaxable)
    .plus(i.thisTaxable)
    .plus(new Decimal(i.monthTaxable).times(left - 1));
  const pf = i.pfCountsAsInvestment
    ? new Decimal(i.ytdPf).plus(new Decimal(i.monthPf).times(left))
    : new Decimal(0);
  const annual = annualTax(projected, i.slabs, new Decimal(i.declaredInvestment).plus(pf), i.rules);
  const due = new Decimal(annual.tax).minus(i.ytdTax);
  const tax = Decimal.max(0, taka(due.dividedBy(left)));
  return {
    ytdTaxable: new Decimal(i.ytdTaxable).toFixed(2),
    ytdTax: new Decimal(i.ytdTax).toFixed(2),
    monthsLeft: left,
    projectedIncome: projected.toFixed(2),
    annual,
    tax: tax.toFixed(2),
  };
}

/** A bonus's tax: the year's tax with the bonus less the year's tax without it (to the taka). */
export function bonusTax(
  i: Omit<TaxProjectionInput, 'thisTaxable'> & { bonus: DecValue },
): TaxProjection {
  const left = Math.max(0, i.monthsLeft);
  const without = new Decimal(i.ytdTaxable).plus(new Decimal(i.monthTaxable).times(left));
  const pf = i.pfCountsAsInvestment
    ? new Decimal(i.ytdPf).plus(new Decimal(i.monthPf).times(left))
    : new Decimal(0);
  const inv = new Decimal(i.declaredInvestment).plus(pf);
  const base = annualTax(without, i.slabs, inv, i.rules);
  const withBonus = annualTax(without.plus(i.bonus), i.slabs, inv, i.rules);
  const tax = Decimal.max(0, new Decimal(withBonus.tax).minus(base.tax));
  return {
    ytdTaxable: new Decimal(i.ytdTaxable).toFixed(2),
    ytdTax: new Decimal(i.ytdTax).toFixed(2),
    monthsLeft: left,
    projectedIncome: without.plus(i.bonus).toFixed(2),
    annual: withBonus,
    tax: taka(tax).toFixed(2),
  };
}

// ------------------------------------------------------------------ the payslip

export type PayslipTerms = SalaryLineTerms & { taxable: boolean };

export interface PayslipLine {
  componentId: string | null;
  code: string;
  name: string;
  nameBn: string | null;
  kind: 'earning' | 'deduction';
  role: string;
  calc: string;
  value: string | null;
  source: 'structure' | 'adjustment' | 'loan' | 'tax' | 'bonus';
  amount: string;
  taxable: boolean;
  prorated: boolean;
  sortOrder: number;
  loanId: string | null;
  adjustmentId: string | null;
}

export interface Adjustment {
  id: string;
  kind: 'earning' | 'deduction';
  name: string;
  amount: string;
  taxable: boolean;
}

export interface Installment {
  loanId: string;
  kind: LoanKind;
  docNo: string | null;
  amount: string;
}

export interface MonthFigures {
  inMonth: number;
  employed: number;
  /** Absent days (attendance, half days, lates, unpaid leave). */
  absent: string;
  lateAbsent: number;
  otHours: string;
}

export interface PayslipInput {
  runType: RunType;
  /** The monthly gross of the employee's salary. */
  gross: string;
  terms: PayslipTerms[];
  pfMember: boolean;
  days: MonthFigures;
  adjustments: Adjustment[];
  installments: Installment[];
  /** Employer's PF as % of the employee's. */
  pfEmployerPercent: DecValue;
  /** Bonus run: the bonus (worked out by the caller from basic and service). */
  bonus?: string;
  /**
   * This month's income tax given the month's taxable pay (as paid, and as a full month) and the
   * employee's PF; null = no tax component in the structure.
   */
  tax: (pay: {
    thisTaxable: Decimal;
    monthTaxable: Decimal;
    monthPf: Decimal;
    bonus: Decimal;
  }) => TaxProjection | null;
}

export interface PayslipResult {
  lines: PayslipLine[];
  earnings: string;
  deductions: string;
  net: string;
  taxable: string;
  tax: string;
  pfEmployee: string;
  pfEmployer: string;
  loanRecovery: string;
  /** Deductions that reduce the cost (absence, other) — the rest are withheld for others. */
  costDeductions: string;
  basic: string;
  payableDays: string;
  projection: TaxProjection | null;
  attention: AttentionCode[];
}

const DEFAULT_CODES: Record<
  LoanKind,
  { code: string; name: string; nameBn: string; sort: number }
> = {
  loan: { code: 'LOAN', name: 'Loan installment', nameBn: 'ঋণের কিস্তি', sort: 140 },
  advance: { code: 'ADVANCE', name: 'Advance recovery', nameBn: 'অগ্রিম সমন্বয়', sort: 145 },
};

/** One employee's payslip for the month (see the file comment). Throws SalaryError. */
export function computePayslip(input: PayslipInput): PayslipResult {
  const d = input.days;
  const payable = Decimal.max(0, new Decimal(d.employed).minus(d.absent));
  const isBonus = input.runType === 'bonus';
  const salary = computeSalary(input.gross, input.terms, {
    pfMember: input.pfMember,
    run: {
      absent_days: d.absent,
      late_absent_days: d.lateAbsent,
      payable_days: payable.toFixed(1),
      ot_hours: d.otHours,
      days_in_month: d.inMonth,
    },
  });
  // Taxable pay: taxable earnings less absence.
  const taxableOf = (lines: { kind: string; amount: string; taxable: boolean }[]) =>
    lines
      .filter((l) => l.kind === 'earning' && l.taxable)
      .reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const byCode = new Map(input.terms.map((t) => [t.code, t]));
  const part = d.employed < d.inMonth;
  const lines: PayslipLine[] = [];
  const basicLine = salary.lines.find((l) => l.role === 'basic');
  const basic = new Decimal(basicLine?.amount ?? 0);
  const fullStructure = salary.lines.map((l) => ({
    ...l,
    taxable: byCode.get(l.code)?.taxable ?? l.kind === 'earning',
  }));
  // The recurring month (for the projection): lines that don't depend on the month's figures.
  const monthTaxable = taxableOf(fullStructure.filter((l) => l.calc !== 'payroll' && prorates(l)));
  const pfLine = salary.lines.find((l) => l.role === 'pf');
  // The employee's regular PF a month (the projection's investment, bonus runs too).
  const monthPf = new Decimal(pfLine?.amount ?? 0);

  if (!isBonus) {
    for (const l of fullStructure) {
      if (l.calc === 'payroll') continue; // tax and installments below
      const pro = part && prorates(l);
      const amount = pro
        ? money(new Decimal(l.amount).times(d.employed).dividedBy(d.inMonth))
        : new Decimal(l.amount);
      if (amount.isZero() && l.role !== 'basic') continue;
      lines.push({
        componentId: l.componentId,
        code: l.code,
        name: l.name,
        nameBn: l.nameBn,
        kind: l.kind,
        role: l.role,
        calc: l.calc,
        value:
          l.calc === 'pct_basic' || l.calc === 'pct_gross' || l.calc === 'fixed' ? l.value : null,
        source: 'structure',
        amount: amount.toFixed(2),
        taxable: l.taxable,
        prorated: pro,
        sortOrder: l.sortOrder,
        loanId: null,
        adjustmentId: null,
      });
    }
  } else {
    lines.push({
      componentId: null,
      code: 'BONUS',
      name: 'Festival bonus',
      nameBn: 'উৎসব ভাতা',
      kind: 'earning',
      role: 'bonus',
      calc: 'bonus',
      value: null,
      source: 'bonus',
      amount: money(new Decimal(input.bonus ?? 0)).toFixed(2),
      taxable: true,
      prorated: false,
      sortOrder: 10,
      loanId: null,
      adjustmentId: null,
    });
  }
  for (const a of input.adjustments)
    lines.push({
      componentId: null,
      code: a.kind === 'earning' ? 'ADJ_EARN' : 'ADJ_DED',
      name: a.name,
      nameBn: null,
      kind: a.kind,
      role: a.kind === 'earning' ? 'allowance' : 'other',
      calc: 'adjustment',
      value: null,
      source: 'adjustment',
      amount: money(new Decimal(a.amount)).toFixed(2),
      taxable: a.kind === 'earning' && a.taxable,
      prorated: false,
      sortOrder: a.kind === 'earning' ? 90 : 190,
      loanId: null,
      adjustmentId: a.id,
    });
  if (!isBonus)
    for (const i of input.installments) {
      const term = input.terms.find((t) => t.role === i.kind && t.calc === 'payroll');
      const def = DEFAULT_CODES[i.kind];
      lines.push({
        componentId: term?.componentId ?? null,
        code: term?.code ?? def.code,
        name: `${term?.name ?? def.name}${i.docNo ? ` ${i.docNo}` : ''}`,
        nameBn: `${term?.nameBn ?? def.nameBn}${i.docNo ? ` ${i.docNo}` : ''}`,
        kind: 'deduction',
        role: i.kind,
        calc: 'payroll',
        value: null,
        source: 'loan',
        amount: money(new Decimal(i.amount)).toFixed(2),
        taxable: false,
        prorated: false,
        sortOrder: term?.sortOrder ?? def.sort,
        loanId: i.loanId,
        adjustmentId: null,
      });
    }

  const thisTaxable = Decimal.max(
    0,
    taxableOf(lines).minus(
      lines
        .filter((l) => l.kind === 'deduction' && l.role === 'absence')
        .reduce((t, l) => t.plus(l.amount), new Decimal(0)),
    ),
  );
  const pfEmployee = lines
    .filter((l) => l.role === 'pf' && l.kind === 'deduction')
    .reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const taxTerm = input.terms.find((t) => t.role === 'tax' && t.calc === 'payroll');
  const bonus = isBonus ? new Decimal(input.bonus ?? 0) : new Decimal(0);
  const projection = taxTerm ? input.tax({ thisTaxable, monthTaxable, monthPf, bonus }) : null;
  const tax = new Decimal(projection?.tax ?? 0);
  if (taxTerm && tax.gt(0))
    lines.push({
      componentId: taxTerm.componentId,
      code: taxTerm.code,
      name: taxTerm.name,
      nameBn: taxTerm.nameBn,
      kind: 'deduction',
      role: 'tax',
      calc: 'payroll',
      value: null,
      source: 'tax',
      amount: tax.toFixed(2),
      taxable: false,
      prorated: false,
      sortOrder: taxTerm.sortOrder,
      loanId: null,
      adjustmentId: null,
    });
  lines.sort((a, b) =>
    a.kind === b.kind ? a.sortOrder - b.sortOrder : a.kind === 'earning' ? -1 : 1,
  );
  const sum = (pred: (l: PayslipLine) => boolean) =>
    lines.filter(pred).reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const earnings = sum((l) => l.kind === 'earning');
  const deductions = sum((l) => l.kind === 'deduction');
  const loanRecovery = sum((l) => l.source === 'loan');
  const costDeductions = sum((l) => l.kind === 'deduction' && !WITHHELD_ROLES.includes(l.role));
  const net = earnings.minus(deductions);
  const pfEmployer = money(pfEmployee.times(input.pfEmployerPercent).dividedBy(100));
  const attention: AttentionCode[] = [];
  if (net.lt(0)) attention.push('negative_net');
  if (part && !isBonus) attention.push('prorated');
  if (isBonus && bonus.isZero()) attention.push('not_eligible');
  return {
    lines,
    earnings: earnings.toFixed(2),
    deductions: deductions.toFixed(2),
    net: net.toFixed(2),
    taxable: thisTaxable.toFixed(2),
    tax: tax.toFixed(2),
    pfEmployee: pfEmployee.toFixed(2),
    pfEmployer: pfEmployer.toFixed(2),
    loanRecovery: loanRecovery.toFixed(2),
    costDeductions: costDeductions.toFixed(2),
    basic: basic.toFixed(2),
    payableDays: (isBonus ? new Decimal(0) : payable).toFixed(1),
    projection,
    attention,
  };
}

/** Festival bonus: % of basic once the employee has served the minimum months. */
export function bonusAmount(
  basic: DecValue,
  months: number,
  rules: { percent: DecValue; minServiceMonths: number },
) {
  if (months < rules.minServiceMonths) return '0.00';
  return money(new Decimal(basic).times(rules.percent).dividedBy(100)).toFixed(2);
}

// ------------------------------------------------------------------ posting

export interface SlipForPosting {
  employeeId: string;
  partyId: string | null;
  costCenterId: string | null;
  earnings: string;
  costDeductions: string;
  net: string;
  tax: string;
  pfEmployee: string;
  pfEmployer: string;
  /** Installments by kind (staff advances, per employee). */
  loanRecovery: string;
}

export interface PayrollAccounts {
  salaryExpense: string;
  salaryPayable: string;
  taxPayable: string;
  pfExpense: string;
  pfPayable: string;
  staffAdvances: string;
}

export interface JournalLine {
  accountId: string;
  partyId?: string | null;
  costCenterId?: string | null;
  debit?: string;
  credit?: string;
  narration?: string | null;
}

/** The run's payroll journal (balanced; lines with no amount are left out). */
export function payrollJournal(
  slips: readonly SlipForPosting[],
  a: PayrollAccounts,
): JournalLine[] {
  const byCc = new Map<string, { cost: Decimal; pf: Decimal }>();
  let net = new Decimal(0);
  let tax = new Decimal(0);
  let pf = new Decimal(0);
  const loans = new Map<string, Decimal>();
  for (const s of slips) {
    const key = s.costCenterId ?? '';
    const cc = byCc.get(key) ?? { cost: new Decimal(0), pf: new Decimal(0) };
    cc.cost = cc.cost.plus(s.earnings).minus(s.costDeductions);
    cc.pf = cc.pf.plus(s.pfEmployer);
    byCc.set(key, cc);
    net = net.plus(s.net);
    tax = tax.plus(s.tax);
    pf = pf.plus(s.pfEmployee).plus(s.pfEmployer);
    if (new Decimal(s.loanRecovery).gt(0)) {
      if (!s.partyId) throw new Error(`Employee ${s.employeeId} has no party for the advance`);
      loans.set(s.partyId, (loans.get(s.partyId) ?? new Decimal(0)).plus(s.loanRecovery));
    }
  }
  const lines: JournalLine[] = [];
  const keys = [...byCc.keys()].sort();
  for (const k of keys) {
    const cc = byCc.get(k)!;
    if (!cc.cost.isZero())
      lines.push({
        accountId: a.salaryExpense,
        costCenterId: k || null,
        ...(cc.cost.gt(0) ? { debit: cc.cost.toFixed(2) } : { credit: cc.cost.neg().toFixed(2) }),
      });
  }
  for (const k of keys) {
    const cc = byCc.get(k)!;
    if (cc.pf.gt(0))
      lines.push({ accountId: a.pfExpense, costCenterId: k || null, debit: cc.pf.toFixed(2) });
  }
  if (net.gt(0)) lines.push({ accountId: a.salaryPayable, credit: net.toFixed(2) });
  if (tax.gt(0)) lines.push({ accountId: a.taxPayable, credit: tax.toFixed(2) });
  if (pf.gt(0)) lines.push({ accountId: a.pfPayable, credit: pf.toFixed(2) });
  for (const [partyId, amount] of [...loans.entries()].sort(([x], [y]) => x.localeCompare(y)))
    lines.push({ accountId: a.staffAdvances, partyId, credit: amount.toFixed(2) });
  return lines;
}

/** Totals of a journal's sides (to check it balances). */
export function journalTotals(lines: readonly JournalLine[]) {
  const sum = (k: 'debit' | 'credit') =>
    lines.reduce((s, l) => s.plus(l[k] ?? 0), new Decimal(0)).toFixed(2);
  return { debit: sum('debit'), credit: sum('credit') };
}

// ------------------------------------------------------------------ paying

export interface SlipForPayment {
  employeeCode: string;
  employeeName: string;
  bankName: string | null;
  bankBranch: string | null;
  bankAccountName: string | null;
  bankAccountNo: string | null;
  bankRoutingNo: string | null;
  net: string;
}

export const hasBank = (s: Pick<SlipForPayment, 'bankName' | 'bankAccountNo'>) =>
  Boolean(s.bankName?.trim() && s.bankAccountNo?.trim());

/** The bank advice (one per bank) and the cash sheet; employees with nothing to pay are left out. */
export function bankAdvice(slips: readonly SlipForPayment[]) {
  const banks = new Map<string, SlipForPayment[]>();
  const cash: SlipForPayment[] = [];
  for (const s of slips) {
    if (!new Decimal(s.net).gt(0)) continue;
    if (hasBank(s)) {
      const k = s.bankName!.trim();
      banks.set(k, [...(banks.get(k) ?? []), s]);
    } else cash.push(s);
  }
  const total = (rows: SlipForPayment[]) =>
    rows.reduce((t, r) => t.plus(r.net), new Decimal(0)).toFixed(2);
  const byCode = (a: SlipForPayment, b: SlipForPayment) =>
    a.employeeCode.localeCompare(b.employeeCode);
  return {
    banks: [...banks.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bank, rows]) => ({
        bank,
        count: rows.length,
        total: total(rows),
        rows: rows.sort(byCode),
      })),
    cash: { count: cash.length, total: total(cash), rows: cash.sort(byCode) },
  };
}
