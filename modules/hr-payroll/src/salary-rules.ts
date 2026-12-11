// Salary rules without the database (P7-04; 08-MODULES/hr-payroll.md "Payroll"):
//   - a salary component is an earning or a deduction with a role payroll knows (basic, house
//     rent, PF, tax…) and a calculation: a fixed amount, % of basic, % of gross, a formula
//     (JSONLogic, exact decimals), the remainder of gross (one earning that makes the earnings add
//     up to gross) or "worked out by the payroll run" (tax, loan installments, advances);
//   - a structure lists components with their calculation; checking it: one basic, at most one
//     remainder, codes once, formulas reading only gross, basic, PF membership, the payroll run's
//     figures and components listed before them;
//   - a salary's breakdown: basic first, then the lines in order, the remainder last; amounts to
//     the paisa (half up); earnings counted in gross must add up to the gross. Formulas see the
//     run's figures (absent days, overtime hours…) as 0 outside a payroll run.
import { Decimal } from '@nexus/contracts';
import { evaluate, ExprError, ExprSchema, exprVars } from '@nexus/core-metadata';

export const SALARY_CALCS = [
  'fixed',
  'pct_basic',
  'pct_gross',
  'formula',
  'remainder',
  'payroll',
] as const;
export type SalaryCalc = (typeof SALARY_CALCS)[number];

export const SALARY_ROLES = [
  'basic',
  'house_rent',
  'medical',
  'conveyance',
  'overtime',
  'allowance',
  'pf',
  'tax',
  'loan',
  'advance',
  'absence',
  'other',
] as const;
export type SalaryRole = (typeof SALARY_ROLES)[number];

/** Figures a payroll run gives formulas (0 outside a run, `days_in_month` 30). */
export const RUN_VARS = [
  'absent_days',
  'late_absent_days',
  'payable_days',
  'ot_hours',
  'days_in_month',
] as const;
export type RunVar = (typeof RUN_VARS)[number];
export const BASE_VARS = ['gross', 'basic', 'pf_member'] as const;

export interface SalaryLineTerms {
  componentId: string;
  code: string;
  name: string;
  nameBn: string | null;
  kind: 'earning' | 'deduction';
  role: string;
  calc: SalaryCalc;
  value: string;
  formula: unknown;
  inGross: boolean;
  /** Counted in taxable income (the component's flag; earnings by default). */
  taxable?: boolean;
  sortOrder: number;
}

export interface SalaryLine extends SalaryLineTerms {
  amount: string;
}

export interface SalaryProblem {
  /** Index of the line (in the order given), or null for the structure as a whole. */
  index: number | null;
  code: string;
  message: string;
}

export class SalaryError extends Error {
  constructor(readonly problem: SalaryProblem) {
    super(problem.message);
    this.name = 'SalaryError';
  }
}

/** A component's code as a formula variable: BASIC → basic, HOUSE_RENT → house_rent. */
export const varName = (code: string) => code.toLowerCase();

const ordered = <T extends { sortOrder: number }>(lines: T[]) =>
  lines
    .map((l, index) => ({ l, index }))
    .sort((a, b) => a.l.sortOrder - b.l.sortOrder || a.index - b.index);

/** What is wrong with a structure's lines (empty when it is sound). */
export function checkStructure(lines: SalaryLineTerms[]): SalaryProblem[] {
  const problems: SalaryProblem[] = [];
  const basics = lines.map((l, i) => ({ l, i })).filter((x) => x.l.role === 'basic');
  if (basics.length !== 1)
    problems.push({
      index: basics[1]?.i ?? null,
      code: basics.length ? 'one_basic' : 'basic_missing',
      message: basics.length ? 'Only one basic component' : 'Add the basic component',
    });
  for (const { l, i } of basics) {
    if (l.kind !== 'earning' || !['fixed', 'pct_gross', 'formula'].includes(l.calc))
      problems.push({
        index: i,
        code: 'basic_calc',
        message: 'Basic is an earning: a fixed amount, % of gross or a formula',
      });
  }
  const remainders = lines.map((l, i) => ({ l, i })).filter((x) => x.l.calc === 'remainder');
  if (remainders.length > 1)
    problems.push({
      index: remainders[1]!.i,
      code: 'one_remainder',
      message: 'Only one component takes the rest of gross',
    });
  for (const { l, i } of remainders)
    if (l.kind !== 'earning' || !l.inGross)
      problems.push({
        index: i,
        code: 'remainder_kind',
        message: 'The rest of gross is an earning counted in gross',
      });

  const seen = new Set<string>();
  const known = new Set<string>([...BASE_VARS, ...RUN_VARS]);
  for (const { l, index } of ordered(lines)) {
    if (seen.has(l.code))
      problems.push({ index, code: 'duplicate_component', message: `${l.code} is listed twice` });
    seen.add(l.code);
    if ((l.calc === 'pct_basic' || l.calc === 'pct_gross') && new Decimal(l.value || 0).gt(100))
      problems.push({ index, code: 'percent_range', message: 'A percentage from 0 to 100' });
    if (l.calc === 'formula') {
      const parsed = ExprSchema.safeParse(l.formula);
      if (!parsed.success || l.formula === null || l.formula === undefined)
        problems.push({ index, code: 'invalid_formula', message: 'The formula is not valid' });
      else {
        // Basic is worked out first: its formula reads only gross, PF membership and the run.
        const unknown = exprVars(parsed.data).filter((v) =>
          l.role === 'basic'
            ? v === 'basic' || !(BASE_VARS as readonly string[]).concat(RUN_VARS).includes(v)
            : !known.has(v),
        );
        if (unknown.length)
          problems.push({
            index,
            code: 'unknown_variable',
            message: `The formula reads ${unknown.join(', ')}: use gross, basic, pf_member, the payroll figures or components listed above`,
          });
      }
    }
    known.add(varName(l.code));
  }
  return problems;
}

const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

function evalFormula(l: SalaryLineTerms, data: Record<string, unknown>, index: number): Decimal {
  try {
    const v = evaluate(l.formula, data as never);
    const d = Decimal.isDecimal(v)
      ? v
      : new Decimal(typeof v === 'number' || typeof v === 'string' ? v : NaN);
    if (!d.isFinite()) throw new ExprError('not_a_number', 'not a number');
    return d;
  } catch (e) {
    throw new SalaryError({
      index,
      code: 'formula_failed',
      message: `${l.code}: ${e instanceof Error ? e.message : 'the formula can’t be worked out'}`,
    });
  }
}

export interface SalaryResult {
  lines: SalaryLine[];
  earnings: string;
  deductions: string;
  net: string;
  /** Earnings counted in gross (equals the gross when the structure balances). */
  grossEarnings: string;
}

/**
 * A salary's breakdown for a gross (see the file comment). Throws SalaryError for a structure
 * problem, a negative amount or earnings that don't add up to the gross.
 */
export function computeSalary(
  gross: string,
  lines: SalaryLineTerms[],
  ctx: { pfMember: boolean; run?: Partial<Record<RunVar, string | number>> } = { pfMember: false },
): SalaryResult {
  const problem = checkStructure(lines)[0];
  if (problem) throw new SalaryError(problem);
  const g = new Decimal(gross);
  if (!g.gt(0))
    throw new SalaryError({ index: null, code: 'gross_required', message: 'Gross more than zero' });
  const data: Record<string, unknown> = {
    gross: g,
    pf_member: ctx.pfMember,
    days_in_month: 30,
    ...Object.fromEntries(RUN_VARS.filter((v) => v !== 'days_in_month').map((v) => [v, 0])),
    ...Object.fromEntries(Object.entries(ctx.run ?? {}).map(([k, v]) => [k, new Decimal(v ?? 0)])),
  };
  const amounts = new Map<number, Decimal>();
  const calc = (l: SalaryLineTerms, index: number, basic: Decimal | null): Decimal => {
    switch (l.calc) {
      case 'fixed':
        return new Decimal(l.value || 0);
      case 'pct_gross':
        return g.times(l.value || 0).dividedBy(100);
      case 'pct_basic':
        return (basic ?? new Decimal(0)).times(l.value || 0).dividedBy(100);
      case 'formula':
        return evalFormula(l, data, index);
      default:
        return new Decimal(0); // remainder later; payroll by the run
    }
  };
  const basicIndex = lines.findIndex((l) => l.role === 'basic');
  const basic = money(calc(lines[basicIndex]!, basicIndex, null));
  amounts.set(basicIndex, basic);
  data['basic'] = basic;
  data[varName(lines[basicIndex]!.code)] = basic;

  let remainderIndex: number | null = null;
  for (const { l, index } of ordered(lines)) {
    if (index === basicIndex) continue;
    if (l.calc === 'remainder') {
      remainderIndex = index;
      data[varName(l.code)] = new Decimal(0);
      continue;
    }
    const a = money(calc(l, index, basic));
    if (a.lt(0))
      throw new SalaryError({
        index,
        code: 'negative_amount',
        message: `${l.code} comes to less than zero`,
      });
    amounts.set(index, a);
    data[varName(l.code)] = a;
  }
  const inGross = () =>
    lines.reduce(
      (s, l, i) =>
        l.kind === 'earning' && l.inGross && i !== remainderIndex ? s.plus(amounts.get(i) ?? 0) : s,
      new Decimal(0),
    );
  if (remainderIndex !== null) {
    const rest = g.minus(inGross());
    if (rest.lt(0))
      throw new SalaryError({
        index: remainderIndex,
        code: 'earnings_exceed_gross',
        message: `The other earnings come to ${inGross().toFixed(2)}, more than the gross ${g.toFixed(2)}`,
      });
    amounts.set(remainderIndex, rest);
  }
  const grossEarnings = lines.reduce(
    (s, l, i) => (l.kind === 'earning' && l.inGross ? s.plus(amounts.get(i) ?? 0) : s),
    new Decimal(0),
  );
  if (!grossEarnings.eq(g))
    throw new SalaryError({
      index: null,
      code: 'earnings_not_gross',
      message: `The earnings come to ${grossEarnings.toFixed(2)}, not the gross ${g.toFixed(2)}: add a component that takes the rest`,
    });
  const out: SalaryLine[] = ordered(lines).map(({ l, index }) => ({
    ...l,
    amount: (amounts.get(index) ?? new Decimal(0)).toFixed(2),
  }));
  const sum = (kind: 'earning' | 'deduction') =>
    out.filter((l) => l.kind === kind).reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const earnings = sum('earning');
  const deductions = sum('deduction');
  return {
    lines: out,
    earnings: earnings.toFixed(2),
    deductions: deductions.toFixed(2),
    net: earnings.minus(deductions).toFixed(2),
    grossEarnings: grossEarnings.toFixed(2),
  };
}

/**
 * The standard Bangladesh structure "Add standard salary structure" creates: basic (the
 * `hr_payroll.payroll.basic_percent` setting, 60% by default), house rent 50% of basic, medical
 * 10% of basic, conveyance the rest of gross; overtime at twice the basic hourly rate (basic ÷
 * 208 hours, Labour Act § 108) for the run's overtime hours; PF 10% of basic for members; absence
 * basic ÷ 30 a day; income tax and loan installments worked out by the payroll run.
 */
export function bdStandardComponents(basicPercent: number) {
  const c = (
    code: string,
    name: string,
    nameBn: string,
    kind: 'earning' | 'deduction',
    role: SalaryRole,
    calc: SalaryCalc,
    sortOrder: number,
    extra: { value?: string; formula?: unknown; inGross?: boolean; taxable?: boolean } = {},
  ) => ({
    code,
    name,
    nameBn,
    kind,
    role,
    calc,
    sortOrder,
    value: extra.value ?? '0',
    formula: extra.formula ?? null,
    inGross: extra.inGross ?? kind === 'earning',
    taxable: extra.taxable ?? kind === 'earning',
  });
  return [
    c('BASIC', 'Basic salary', 'মূল বেতন', 'earning', 'basic', 'pct_gross', 10, {
      value: String(basicPercent),
    }),
    c('HOUSE_RENT', 'House rent', 'বাড়িভাড়া', 'earning', 'house_rent', 'pct_basic', 20, {
      value: '50',
    }),
    c('MEDICAL', 'Medical allowance', 'চিকিৎসা ভাতা', 'earning', 'medical', 'pct_basic', 30, {
      value: '10',
    }),
    c('CONVEYANCE', 'Conveyance', 'যাতায়াত ভাতা', 'earning', 'conveyance', 'remainder', 40),
    c('OVERTIME', 'Overtime', 'অতিরিক্ত কাজের ভাতা', 'earning', 'overtime', 'formula', 50, {
      formula: { '*': [{ '/': [{ var: 'basic' }, 208] }, 2, { var: 'ot_hours' }] },
      inGross: false,
    }),
    c('PF', 'Provident fund (employee)', 'ভবিষ্য তহবিল (কর্মী)', 'deduction', 'pf', 'formula', 110, {
      formula: { if: [{ var: 'pf_member' }, { '*': [{ var: 'basic' }, 0.1] }, 0] },
    }),
    c('ABSENCE', 'Absence', 'অনুপস্থিতি', 'deduction', 'absence', 'formula', 120, {
      formula: { '*': [{ '/': [{ var: 'basic' }, 30] }, { var: 'absent_days' }] },
    }),
    c('TAX', 'Income tax', 'আয়কর', 'deduction', 'tax', 'payroll', 130),
    c('LOAN', 'Loan installment', 'ঋণের কিস্তি', 'deduction', 'loan', 'payroll', 140),
  ];
}
