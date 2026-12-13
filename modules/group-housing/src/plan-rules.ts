// Pure planning, funding and execution rules of group housing (§6–§8), Decimal only, no I/O:
// BOQ amounts, the budget by category and its reconciliation with the BOQ, the diff between
// plan versions, installment derivation (sums exactly to the funding total), oldest-first
// allocation of deposits, planned spend by month and the funding runway.
import { BOQ_CATEGORIES, type BoqCategory, Decimal } from '@nexus/contracts';

type V = string | Decimal;
const D = (v: V) => new Decimal(v);
const m2 = (v: V) => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
const sum = (vals: readonly V[]) => vals.reduce<Decimal>((a, v) => a.plus(v), D('0'));

/** quantity × rate, to the paisa (half up). */
export const boqAmount = (quantity: string, rate: string): string => m2(D(quantity).times(rate));

export interface BoqLine {
  category: BoqCategory;
  code: string;
  description: string;
  quantity: string;
  rate: string;
  amount: string;
}

export interface BudgetRow {
  category: BoqCategory;
  boqAmount: string;
  contingencyPct: string;
  contingency: string;
  total: string;
  lines: number;
}

/**
 * Budget by category: Σ BOQ of the category, contingency = BOQ × % rounded per category, total =
 * BOQ + contingency. Categories with lines or a contingency setting appear, in the fixed order.
 */
export function budgetByCategory(
  items: readonly Pick<BoqLine, 'category' | 'amount'>[],
  pcts: ReadonlyMap<BoqCategory, string>,
): BudgetRow[] {
  const rows: BudgetRow[] = [];
  for (const category of BOQ_CATEGORIES) {
    const own = items.filter((i) => i.category === category);
    if (!own.length && !pcts.has(category)) continue;
    const boq = sum(own.map((i) => i.amount));
    const pct = pcts.get(category) ?? '0';
    const contingency = D(m2(boq.times(pct).dividedBy(100)));
    rows.push({
      category,
      boqAmount: m2(boq),
      contingencyPct: D(pct).toFixed(2),
      contingency: m2(contingency),
      total: m2(boq.plus(contingency)),
      lines: own.length,
    });
  }
  return rows;
}

export interface Reconciliation {
  boqTotal: string;
  contingencyTotal: string;
  computedTotal: string;
  reconciled: boolean;
  difference: string | null;
}

/** The budget agreed reconciles when it equals Σ BOQ + Σ contingency (and there is a BOQ). */
export function reconcileBudget(budgetTotal: string | null, rows: readonly BudgetRow[]) {
  const boq = sum(rows.map((r) => r.boqAmount));
  const contingency = sum(rows.map((r) => r.contingency));
  const computed = boq.plus(contingency);
  const difference = budgetTotal === null ? null : D(budgetTotal).minus(computed);
  return {
    boqTotal: m2(boq),
    contingencyTotal: m2(contingency),
    computedTotal: m2(computed),
    reconciled: difference !== null && difference.isZero() && boq.gt(0),
    difference: difference === null ? null : m2(difference),
  } satisfies Reconciliation;
}

const lineKey = (l: Pick<BoqLine, 'category' | 'code'>) => `${l.category}\u0000${l.code}`;

/** Per category and per line (added / removed / qty or rate changed) between two versions. */
export function planDiff(
  before: readonly BoqLine[],
  after: readonly BoqLine[],
  totals: { before: string; after: string },
) {
  const old = new Map(before.map((l) => [lineKey(l), l]));
  const now = new Map(after.map((l) => [lineKey(l), l]));
  type Line = {
    category: BoqCategory;
    code: string;
    description: string;
    kind: 'added' | 'removed' | 'changed';
    quantityBefore: string | null;
    quantityAfter: string | null;
    rateBefore: string | null;
    rateAfter: string | null;
    amountBefore: string | null;
    amountAfter: string | null;
  };
  const lines: Line[] = [];
  for (const [k, a] of now) {
    const b = old.get(k);
    if (!b)
      lines.push({
        category: a.category,
        code: a.code,
        description: a.description,
        kind: 'added',
        quantityBefore: null,
        quantityAfter: a.quantity,
        rateBefore: null,
        rateAfter: a.rate,
        amountBefore: null,
        amountAfter: a.amount,
      });
    else if (!D(a.quantity).eq(b.quantity) || !D(a.rate).eq(b.rate))
      lines.push({
        category: a.category,
        code: a.code,
        description: a.description,
        kind: 'changed',
        quantityBefore: b.quantity,
        quantityAfter: a.quantity,
        rateBefore: b.rate,
        rateAfter: a.rate,
        amountBefore: b.amount,
        amountAfter: a.amount,
      });
  }
  for (const [k, b] of old)
    if (!now.has(k))
      lines.push({
        category: b.category,
        code: b.code,
        description: b.description,
        kind: 'removed',
        quantityBefore: b.quantity,
        quantityAfter: null,
        rateBefore: b.rate,
        rateAfter: null,
        amountBefore: b.amount,
        amountAfter: null,
      });
  const order = (c: BoqCategory) => BOQ_CATEGORIES.indexOf(c);
  lines.sort((x, y) => order(x.category) - order(y.category) || x.code.localeCompare(y.code));
  const categories = BOQ_CATEGORIES.flatMap((category) => {
    const b = sum(before.filter((l) => l.category === category).map((l) => l.amount));
    const a = sum(after.filter((l) => l.category === category).map((l) => l.amount));
    const own = lines.filter((l) => l.category === category);
    if (b.isZero() && a.isZero() && !own.length) return [];
    return [
      {
        category,
        before: m2(b),
        after: m2(a),
        delta: m2(a.minus(b)),
        added: own.filter((l) => l.kind === 'added').length,
        removed: own.filter((l) => l.kind === 'removed').length,
        changed: own.filter((l) => l.kind === 'changed').length,
      },
    ];
  });
  const delta = D(totals.after).minus(totals.before);
  return {
    categories,
    lines,
    totalBefore: m2(totals.before),
    totalAfter: m2(totals.after),
    delta: m2(delta),
    deltaPct: D(totals.before).isZero()
      ? null
      : delta.times(100).dividedBy(totals.before).toDecimalPlaces(1).toFixed(1),
  };
}

/** `YYYY-MM` → the next `n` months, starting with it. */
export function monthsFrom(start: string, n: number): string[] {
  const [y, m] = start.split('-').map(Number) as [number, number];
  return Array.from({ length: n }, (_, i) => {
    const k = y * 12 + (m - 1) + i;
    return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
  });
}

/** `YYYY-MM` of a business date. */
export const monthOf = (date: string) => date.slice(0, 7);
/** First day of a `YYYY-MM` month. */
export const firstDay = (month: string) => `${month}-01`;

export interface Derivation {
  shares: Map<string, string>;
  /** Per member: the amounts of every month, in order. */
  amounts: Map<string, string[]>;
}

/**
 * Splits `total` over the members by weight (share rounded to the paisa, the last member takes
 * what is left) and each share over `months` months: equal months rounded to the nearest 100
 * (or to the paisa), the last month takes the remainder — so every share and the whole plan sum
 * exactly to `total`.
 */
export function deriveInstallments(input: {
  total: string;
  members: readonly { id: string; weight: string }[];
  months: number;
  rounding: 'nearest_100' | 'none';
}): Derivation {
  const total = D(input.total);
  if (total.isNegative()) throw new RangeError('total must not be negative');
  if (!Number.isInteger(input.months) || input.months < 1) throw new RangeError('months ≥ 1');
  const members = input.members.filter((m) => D(m.weight).gt(0));
  const weights = sum(members.map((m) => m.weight));
  if (!members.length || weights.isZero()) throw new RangeError('no member has a weight');
  const shares = new Map<string, string>();
  const amounts = new Map<string, string[]>();
  let given = D('0');
  members.forEach((m, i) => {
    const share =
      i === members.length - 1
        ? total.minus(given)
        : total.times(m.weight).dividedBy(weights).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    given = given.plus(share);
    shares.set(m.id, m2(share));
    const n = input.months;
    let each =
      input.rounding === 'nearest_100'
        ? share.dividedBy(n).dividedBy(100).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(100)
        : share.dividedBy(n).toDecimalPlaces(2, Decimal.ROUND_DOWN);
    // The last month never goes negative: round the others down until it fits.
    while (each.gt(0) && each.times(n - 1).gt(share))
      each = input.rounding === 'nearest_100' ? each.minus(100) : each.minus('0.01');
    if (each.isNegative()) each = D('0');
    const last = share.minus(each.times(n - 1));
    amounts.set(m.id, [...Array.from({ length: n - 1 }, () => m2(each)), m2(last)]);
  });
  return { shares, amounts };
}

export interface OpenInstallment {
  id: string;
  month: string;
  open: string;
}

/** Pays the oldest open installments first; what is left stays as an advance. */
export function allocateOldestFirst(open: readonly OpenInstallment[], amount: string) {
  let left = D(amount);
  const allocations: { id: string; month: string; amount: string }[] = [];
  for (const o of [...open].sort((a, b) => a.month.localeCompare(b.month))) {
    if (left.lte(0)) break;
    const take = Decimal.min(left, o.open);
    if (take.lte(0)) continue;
    allocations.push({ id: o.id, month: o.month, amount: m2(take) });
    left = left.minus(take);
  }
  return { allocations, unallocated: m2(left) };
}

export interface PlannedTask {
  plannedStart: string;
  plannedEnd: string;
  /** Still to spend (planned + covered − spent). */
  remaining: string;
}

/** A task's remaining cost spread evenly over the months of its planned dates. */
export function plannedSpendByMonth(tasks: readonly PlannedTask[], months: readonly string[]) {
  const out = new Map(months.map((m) => [m, D('0')]));
  for (const t of tasks) {
    const from = monthOf(t.plannedStart);
    const to = monthOf(t.plannedEnd);
    const span = monthsBetween(from, to) + 1;
    const each = D(t.remaining).dividedBy(span);
    for (const m of months) if (m >= from && m <= to) out.set(m, out.get(m)!.plus(each));
  }
  return new Map([...out].map(([k, v]) => [k, m2(v)]));
}

/** Whole months from `a` to `b` (`YYYY-MM`). */
export function monthsBetween(a: string, b: string): number {
  const [ya, ma] = a.split('-').map(Number) as [number, number];
  const [yb, mb] = b.split('-').map(Number) as [number, number];
  return yb * 12 + mb - (ya * 12 + ma);
}

/** Months the available money covers the average planned monthly spend (1 decimal, ≤ 24). */
export function runway(available: string, monthlySpend: string) {
  const spend = D(monthlySpend);
  if (spend.lte(0)) return { months: null, capped: false };
  const avail = Decimal.max(D(available), D('0'));
  const months = avail.dividedBy(spend);
  if (months.gt(24)) return { months: '24.0', capped: true };
  return { months: months.toDecimalPlaces(1, Decimal.ROUND_DOWN).toFixed(1), capped: false };
}

/** Funding check: the available balance covers the task's remaining planned cost. */
export function fundingCheck(available: string, remaining: string) {
  const after = D(available).minus(remaining);
  return {
    ok: !after.isNegative(),
    after: m2(after),
    short: after.isNegative() ? m2(after.neg()) : null,
  };
}

/** planned + covered − spent, never below zero. */
export const remainingOf = (planned: string, covered: string, spent: string) =>
  m2(Decimal.max(D(planned).plus(covered).minus(spent), D('0')));
