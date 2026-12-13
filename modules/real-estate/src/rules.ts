// Pure real-estate rules (08-MODULES/real-estate.md §2.4–§2.5, §3.1; P5-01, P5-03, P5-06): the
// unit status machine, the price calculator (effective-dated price list → most specific rate
// row → premiums → parking and charges), hold expiry and floor labels. No I/O: the services
// load rows and call these; unit tests cover them directly. Money is exact (decimal.js).
import { Decimal, toMoneyString, type UnitStatus } from '@nexus/contracts';

// ---------------------------------------------------------------- unit status machine

/**
 * Allowed moves. Registration and handover happen in either order after a sale (BD practice:
 * handover often comes first); a cancelled booking or sale frees the unit.
 */
export const UNIT_TRANSITIONS: Record<UnitStatus, readonly UnitStatus[]> = {
  available: ['held', 'booked', 'blocked', 'not_for_sale'],
  held: ['available', 'booked'],
  booked: ['sold', 'available'],
  sold: ['registered', 'handed_over', 'available'],
  registered: ['handed_over'],
  handed_over: ['registered'],
  blocked: ['available'],
  not_for_sale: ['available'],
};

export function canTransition(from: UnitStatus, to: UnitStatus): boolean {
  return UNIT_TRANSITIONS[from].includes(to);
}

/** Statuses a unit can be offered in (hold or book). */
export const OFFERABLE: readonly UnitStatus[] = ['available'];

// ---------------------------------------------------------------- floors

/** `B2`, `B1`, `G`, `1`, `2`, … (level 0 = ground). */
export function floorLabel(level: number): string {
  if (level < 0) return `B${-level}`;
  if (level === 0) return 'G';
  return String(level);
}

/** Levels of a building: basements below ground, then ground and the floors above. */
export function buildingLevels(floorsCount: number, basements: number): number[] {
  const out: number[] = [];
  for (let b = basements; b >= 1; b--) out.push(-b);
  for (let l = 0; l < floorsCount; l++) out.push(l);
  return out;
}

/** Unit code of a generated unit: `A-5`, `A-G`, `P-B1`. */
export function unitCode(position: string, level: number): string {
  return `${position}-${floorLabel(level)}`;
}

// ---------------------------------------------------------------- price calculator

export interface PriceUnit {
  id: string;
  buildingId: string | null;
  level: number | null;
  unitType: string;
  facing: string | null;
  viewNote: string | null;
  corner: boolean;
  sizeSft: string | null;
  sizeKatha: string | null;
  ownership: string;
  baseRatePerSft: string;
  basePrice: string;
  parkingIncluded: boolean;
  parkingPrice: string;
  utilityCharge: string;
  otherCharges: string;
}

export interface PriceRate {
  id: string;
  buildingId: string | null;
  floorFrom: number | null;
  floorTo: number | null;
  unitType: string | null;
  facing: string | null;
  ratePerSft: string;
}

export interface PriceRule {
  id: string;
  ruleType: 'floor' | 'corner' | 'facing' | 'view' | 'unit_type';
  label: string;
  floorFrom: number | null;
  floorTo: number | null;
  facing: string | null;
  unitType: string | null;
  viewNote: string | null;
  basis: 'per_sft' | 'percent' | 'fixed';
  value: string;
}

export interface PriceListRef {
  id: string;
  name: string;
  effectiveFrom: string;
  active: boolean;
}

export interface PriceResult {
  priceList: { id: string; name: string; effectiveFrom: string } | null;
  rateSource: 'price_list' | 'unit';
  ratePerSft: string;
  area: string;
  base: string;
  premiums: { ruleId: string; kind: PriceRule['ruleType']; label: string; amount: string }[];
  premiumTotal: string;
  parking: string;
  utility: string;
  other: string;
  total: string;
}

const D = (v: string | null | undefined) => new Decimal(v ?? 0);
const m = (v: Decimal) => toMoneyString(v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP));

/** The price list in force on `date`: active, effective on or before it, the latest one wins. */
export function listInForce<T extends PriceListRef>(lists: readonly T[], date: string): T | null {
  let best: T | null = null;
  for (const l of lists) {
    if (!l.active || l.effectiveFrom > date) continue;
    if (!best || l.effectiveFrom > best.effectiveFrom) best = l;
  }
  return best;
}

const inRange = (level: number | null, from: number | null, to: number | null) => {
  if (from === null && to === null) return true;
  if (level === null) return false;
  return (from === null || level >= from) && (to === null || level <= to);
};

/**
 * The most specific rate row matching the unit: every condition a row sets must match; the row
 * with the most conditions wins (building, floor range, unit type, facing); ties keep the first.
 */
export function matchRate<T extends PriceRate>(unit: PriceUnit, rates: readonly T[]): T | null {
  let best: T | null = null;
  let bestScore = -1;
  for (const r of rates) {
    if (r.buildingId && r.buildingId !== unit.buildingId) continue;
    if (!inRange(unit.level, r.floorFrom, r.floorTo)) continue;
    if (r.unitType && r.unitType !== unit.unitType) continue;
    if (r.facing && r.facing !== unit.facing) continue;
    const score =
      (r.buildingId ? 1 : 0) +
      (r.floorFrom !== null || r.floorTo !== null ? 1 : 0) +
      (r.unitType ? 1 : 0) +
      (r.facing ? 1 : 0);
    if (score > bestScore) {
      best = r;
      bestScore = score;
    }
  }
  return best;
}

/** Does a premium rule apply to the unit? Every condition it sets must match. */
export function ruleApplies(unit: PriceUnit, rule: PriceRule): boolean {
  if (rule.ruleType === 'corner' && !unit.corner) return false;
  if (rule.ruleType === 'floor' && rule.floorFrom === null && rule.floorTo === null) return false;
  if (!inRange(unit.level, rule.floorFrom, rule.floorTo)) return false;
  if (rule.facing && rule.facing !== unit.facing) return false;
  if (rule.unitType && rule.unitType !== unit.unitType) return false;
  if (rule.viewNote) {
    const view = (unit.viewNote ?? '').toLowerCase();
    if (!view.includes(rule.viewNote.toLowerCase())) return false;
  }
  return true;
}

/** Saleable area the rate applies to: sft, or katha for plots without an sft size. */
export function pricedArea(unit: PriceUnit): Decimal {
  if (unit.sizeSft !== null && D(unit.sizeSft).gt(0)) return D(unit.sizeSft);
  if (unit.sizeKatha !== null && D(unit.sizeKatha).gt(0)) return D(unit.sizeKatha);
  return new Decimal(0);
}

/**
 * A unit's price on a date. With a price list in force: its most specific rate row (else the
 * unit's own base rate) × area, then its premium rules. Without one: the unit's base rate × area
 * (or its base price when no rate is set). Parking is charged unless included; utility and other
 * charges are added. Every line rounds half-up to paisa; the total is the sum of the lines.
 */
export function computePrice(
  unit: PriceUnit,
  list: PriceListRef | null,
  rates: readonly PriceRate[],
  rules: readonly PriceRule[],
): PriceResult {
  const area = pricedArea(unit);
  const rate = list ? matchRate(unit, rates) : null;
  const rateSource: PriceResult['rateSource'] = rate ? 'price_list' : 'unit';
  const ratePerSft = rate ? D(rate.ratePerSft) : D(unit.baseRatePerSft);
  const base =
    ratePerSft.gt(0) || !D(unit.basePrice).gt(0)
      ? ratePerSft.times(area).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : D(unit.basePrice);
  const premiums = (list ? rules : [])
    .filter((r) => ruleApplies(unit, r))
    .map((r) => {
      const v = D(r.value);
      const amount =
        r.basis === 'per_sft' ? v.times(area) : r.basis === 'percent' ? base.times(v).div(100) : v;
      return { ruleId: r.id, kind: r.ruleType, label: r.label, amount: m(amount) };
    });
  const premiumTotal = premiums.reduce((s, p) => s.plus(p.amount), new Decimal(0));
  const parking = unit.parkingIncluded ? new Decimal(0) : D(unit.parkingPrice);
  const utility = D(unit.utilityCharge);
  const other = D(unit.otherCharges);
  const total = base.plus(premiumTotal).plus(parking).plus(utility).plus(other);
  return {
    priceList: list ? { id: list.id, name: list.name, effectiveFrom: list.effectiveFrom } : null,
    rateSource,
    ratePerSft: m(ratePerSft),
    area: area.toFixed(4),
    base: m(base),
    premiums,
    premiumTotal: m(premiumTotal),
    parking: m(parking),
    utility: m(utility),
    other: m(other),
    total: m(total),
  };
}

// ---------------------------------------------------------------- holds

export const DEFAULT_HOLD_HOURS = 48;
export const DEFAULT_HOLD_MAX_HOURS = 168;

/** Hours a hold lasts: the asked length (else the default), never above the maximum. */
export function holdHours(asked: number | undefined, defaultHours: number, maxHours: number) {
  const max = Math.max(1, maxHours);
  const wanted = asked ?? defaultHours;
  return Math.min(Math.max(1, Math.trunc(wanted)), max);
}

export function holdExpiry(now: Date, hours: number): Date {
  return new Date(now.getTime() + hours * 3_600_000);
}

/** A positive whole number of hours from a setting value, else the fallback. */
export function settingHours(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.trunc(n) : fallback;
}

// ---------------------------------------------------------------- payment plans (P5-08)

export const PLAN_ITEM_TYPES = [
  'booking_money',
  'down_payment',
  'installment',
  'milestone',
  'charge',
] as const;
export type PlanItemType = (typeof PLAN_ITEM_TYPES)[number];
export const PLAN_FREQUENCIES = ['monthly', 'quarterly', 'half_yearly', 'yearly'] as const;
export type PlanFrequency = (typeof PLAN_FREQUENCIES)[number];
export const PLAN_ROUNDINGS = [
  'none',
  'nearest_1',
  'nearest_10',
  'nearest_100',
  'nearest_1000',
] as const;
export type PlanRounding = (typeof PLAN_ROUNDINGS)[number];

export interface PlanItem {
  itemType: PlanItemType;
  /** `percent` of the price net of fixed/actual lines, a `fixed` amount, or the `actual` charge. */
  basis: 'percent' | 'fixed' | 'actual';
  value: string;
  count?: number | null;
  frequency?: PlanFrequency | null;
  /** Days after the booking date (installments: of the first one). */
  offsetDays?: number | null;
  milestoneKey?: string | null;
  /** `parking`, `utility` or `other`: the price line an `actual` charge takes. */
  chargeKey?: string | null;
  label?: string | null;
}

export interface PlanDef {
  rounding: PlanRounding;
  remainderTo: 'first' | 'last';
  items: readonly PlanItem[];
}

export interface ScheduleLine {
  seq: number;
  dueType: PlanItemType;
  /** Installment `3` of `36` (1 of 1 for single lines). */
  partNo: number;
  partCount: number;
  label: string | null;
  /** Null for a milestone until the milestone is reached. */
  dueDate: string | null;
  milestoneKey: string | null;
  chargeKey: string | null;
  amount: string;
}

export class PlanError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const MONTHS: Record<PlanFrequency, number> = {
  monthly: 1,
  quarterly: 3,
  half_yearly: 6,
  yearly: 12,
};

/** `2026-01-31` + 1 month = `2026-02-28` (the day is clamped to the month's last day). */
export function addMonths(date: string, months: number): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  const idx = y * 12 + (mo - 1) + months;
  const ny = Math.floor(idx / 12);
  const nm = idx - ny * 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export function addDays(date: string, days: number): string {
  const [y, mo, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, mo - 1, d + days)).toISOString().slice(0, 10);
}

/** Rounds half-up to the plan's step (`nearest_100`: 12,345.50 → 12,300). */
export function roundPlan(v: Decimal, rounding: PlanRounding): Decimal {
  if (rounding === 'none') return v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const step = new Decimal(rounding.slice('nearest_'.length));
  return v.div(step).toDecimalPlaces(0, Decimal.ROUND_HALF_UP).times(step);
}

/**
 * The schedule of a booking from its plan (real-estate §2.6). Fixed and actual lines take their
 * amounts; percent lines share the rest (`total` − those lines), which must total 100%; each
 * percent amount is rounded per the plan and the rounding remainder goes to the first or last
 * percent line, so the lines sum to `total` exactly. Installments split their share over
 * `count` dues `frequency` apart; milestone lines have no due date until the milestone is
 * reached.
 */
export function generateSchedule(
  plan: PlanDef,
  input: { total: string; bookingDate: string; charges?: Partial<Record<string, string>> },
): ScheduleLine[] {
  const total = D(input.total);
  if (total.lte(0)) throw new PlanError('total_positive', 'The price must be more than zero');
  if (!plan.items.length) throw new PlanError('plan_empty', 'The plan has no lines');
  const lines: (ScheduleLine & { percent: boolean })[] = [];
  let seq = 0;
  const push = (
    item: PlanItem,
    amount: Decimal,
    dueDate: string | null,
    partNo = 1,
    partCount = 1,
    percent = false,
  ) =>
    lines.push({
      seq: ++seq,
      dueType: item.itemType,
      partNo,
      partCount,
      label: item.label ?? null,
      dueDate,
      milestoneKey: item.itemType === 'milestone' ? (item.milestoneKey ?? null) : null,
      chargeKey: item.itemType === 'charge' ? (item.chargeKey ?? null) : null,
      amount: m(amount),
      percent,
    });

  let fixed = new Decimal(0);
  let percentSum = new Decimal(0);
  for (const it of plan.items) {
    if (it.basis === 'percent') percentSum = percentSum.plus(D(it.value));
    else if (it.basis === 'fixed') fixed = fixed.plus(D(it.value));
    else fixed = fixed.plus(D(input.charges?.[it.chargeKey ?? ''] ?? '0'));
  }
  const hasPercent = plan.items.some((i) => i.basis === 'percent');
  if (hasPercent && !percentSum.eq(100))
    throw new PlanError(
      'percent_total',
      `The percent lines add up to ${percentSum.toString()}%, not 100%`,
    );
  const base = total.minus(fixed);
  if (base.lt(0) || (!hasPercent && !base.eq(0)))
    throw new PlanError('fixed_total', 'The fixed lines don’t match the price');

  for (const it of plan.items) {
    const due = (offset: number) => addDays(input.bookingDate, offset);
    const offset = it.offsetDays ?? 0;
    const amountOf = (v: Decimal) =>
      it.basis === 'percent'
        ? roundPlan(base.times(v).div(100), plan.rounding)
        : it.basis === 'fixed'
          ? v
          : D(input.charges?.[it.chargeKey ?? ''] ?? '0');
    if (it.itemType === 'installment') {
      const count = Math.max(1, it.count ?? 1);
      const start = due(offset);
      const step = MONTHS[it.frequency ?? 'monthly'];
      const each = D(it.value).div(count);
      for (let i = 0; i < count; i++) {
        const amount =
          it.basis === 'percent'
            ? roundPlan(base.times(each).div(100), plan.rounding)
            : roundPlan(each, plan.rounding);
        push(it, amount, addMonths(start, i * step), i + 1, count, it.basis === 'percent');
      }
      if (it.basis !== 'percent') {
        // Fixed installments: the split's own remainder stays on its last due.
        const got = lines.slice(-count).reduce((s, l) => s.plus(l.amount), new Decimal(0));
        const last = lines[lines.length - 1]!;
        last.amount = m(D(last.amount).plus(D(it.value).minus(got)));
      }
      continue;
    }
    const amount = amountOf(D(it.value));
    if (amount.isZero() && it.basis === 'actual') continue; // no such charge on this unit
    push(
      it,
      amount,
      it.itemType === 'milestone' ? null : due(offset),
      1,
      1,
      it.basis === 'percent',
    );
  }

  const sum = lines.reduce((s, l) => s.plus(l.amount), new Decimal(0));
  const remainder = total.minus(sum);
  if (!remainder.isZero()) {
    const pool = lines.filter((l) => l.percent);
    const target = plan.remainderTo === 'first' ? pool[0] : pool[pool.length - 1];
    if (!target) throw new PlanError('fixed_total', 'The fixed lines don’t match the price');
    target.amount = m(D(target.amount).plus(remainder));
    if (D(target.amount).lt(0))
      throw new PlanError('rounding', 'The rounding is too coarse for this price');
  }
  return lines.map((l): ScheduleLine => ({
    seq: l.seq,
    dueType: l.dueType,
    partNo: l.partNo,
    partCount: l.partCount,
    label: l.label,
    dueDate: l.dueDate,
    milestoneKey: l.milestoneKey,
    chargeKey: l.chargeKey,
    amount: l.amount,
  }));
}

/** Display status of a due (derived on read; never stored stale). */
export type DueStatus =
  'paid' | 'waived' | 'awaiting_milestone' | 'overdue' | 'partial' | 'due' | 'upcoming';

export function dueStatus(
  row: { amount: string; paidAmount: string; waivedAmount: string; dueDate: string | null },
  today: string,
): DueStatus {
  const settled = D(row.paidAmount).plus(row.waivedAmount);
  if (settled.gte(row.amount))
    return D(row.waivedAmount).gt(0) && D(row.paidAmount).isZero() ? 'waived' : 'paid';
  if (row.dueDate === null) return 'awaiting_milestone';
  if (row.dueDate < today) return 'overdue';
  if (D(row.paidAmount).gt(0)) return 'partial';
  if (row.dueDate === today) return 'due';
  return 'upcoming';
}

export interface RescheduleRow {
  dueType: PlanItemType;
  label?: string | null;
  dueDate: string | null;
  milestoneKey?: string | null;
  amount: string;
  paidAmount?: string;
  waivedAmount?: string;
}

/**
 * A rescheduled (or hand-edited) schedule: every due is more than zero and not less than what was
 * paid on it, only milestone dues may lack a date, and the dues add up to `total` exactly.
 * Returns problems as `{ path, code, message }`.
 */
export function checkSchedule(rows: readonly RescheduleRow[], total: string) {
  const issues: { path: string; code: string; message: string }[] = [];
  if (!rows.length)
    issues.push({ path: 'rows', code: 'required', message: 'Add at least one due' });
  let sum = new Decimal(0);
  rows.forEach((r, i) => {
    const a = D(r.amount);
    sum = sum.plus(a);
    if (a.lte(0))
      issues.push({ path: `rows.${i}.amount`, code: 'too_small', message: 'More than zero' });
    else if (a.lt(D(r.paidAmount).plus(D(r.waivedAmount))))
      issues.push({
        path: `rows.${i}.amount`,
        code: 'below_paid',
        message: 'Less than what was paid on it',
      });
    if (r.dueDate === null && r.dueType !== 'milestone')
      issues.push({ path: `rows.${i}.dueDate`, code: 'required', message: 'Required' });
  });
  if (rows.length && !sum.eq(D(total)))
    issues.push({
      path: 'rows',
      code: 'sum_mismatch',
      message: `The dues add up to ${m(sum)}, not ${m(D(total))}`,
    });
  return issues;
}

/** Discount amount of a booking: none, a fixed amount, or a percent of the price. */
export function discountAmount(
  price: string,
  kind: 'none' | 'amount' | 'percent',
  value: string | null,
): string {
  if (kind === 'none' || !value) return '0.00';
  const v = D(value);
  return m(kind === 'percent' ? D(price).times(v).div(100) : v);
}

// ---------------------------------------------------------------- collections (P5-10)

/** An open due as allocation sees it. */
export interface OpenDue {
  id: string;
  seq: number;
  dueType: string;
  chargeKey: string | null;
  dueDate: string | null;
  amount: string;
  paidAmount: string;
  waivedAmount: string;
}

export interface AllocationLine {
  scheduleId: string;
  amount: string;
  /** The due is settled by this line. */
  full: boolean;
}

/** Penalty-like dues (late fee, cheque bounce charge): Overdue counts them, Total doesn't. */
export const PENALTY_CHARGE_KEYS = ['late_fee', 'bounce', 'transfer_fee'] as const;
export const isExtraDue = (d: { dueType: string; chargeKey: string | null }) =>
  d.dueType === 'late_fee' ||
  (d.dueType === 'charge' &&
    (PENALTY_CHARGE_KEYS as readonly (string | null)[]).includes(d.chargeKey));

// ---------------------------------------------------------------- property VAT (P8-01)

/** The dues that carry property VAT (the price): booking money, down payment, installments, milestones. */
export const VAT_BASE_TYPES = [
  'booking_money',
  'down_payment',
  'installment',
  'milestone',
] as const;
export const isVatDue = (d: { dueType: string }) => d.dueType === 'vat';
const isVatBase = (d: { dueType: string }) =>
  (VAT_BASE_TYPES as readonly string[]).includes(d.dueType);

export interface VatSyncDue {
  id: string;
  dueType: string;
  partNo: number | null;
  partCount: number | null;
  label: string | null;
  dueDate: string | null;
  milestoneKey: string | null;
  amount: string;
  paidAmount: string;
  waivedAmount: string;
  status: string;
  vatFor: string | null;
}

/**
 * What keeps a booking's VAT dues in step with its price dues at `pct` (null = no VAT): a VAT due
 * per live price due (its VAT to the paisa, same date or milestone); one whose price due changed
 * takes the new amount, never below what was already paid or waived on it; one no longer needed
 * is removed when nothing was paid, else kept at what was paid (settled).
 */
export function vatDuePlan(dues: readonly VatSyncDue[], pct: string | null) {
  const price = dues.filter((d) => isVatBase(d) && d.status !== 'cancelled');
  const vat = dues.filter((d) => isVatDue(d) && d.status !== 'cancelled');
  const byBase = new Map(vat.map((v) => [v.vatFor, v]));
  const insert: {
    vatFor: string;
    amount: string;
    dueDate: string | null;
    milestoneKey: string | null;
    partNo: number | null;
    partCount: number | null;
    label: string | null;
  }[] = [];
  const update: {
    id: string;
    amount: string;
    dueDate: string | null;
    milestoneKey: string | null;
    status: 'open' | 'settled';
  }[] = [];
  const remove: string[] = [];
  const keep = (v: VatSyncDue, amount: Decimal, base: VatSyncDue | null) => {
    const done = D(v.paidAmount).plus(v.waivedAmount);
    const a = Decimal.max(amount, done);
    const next = {
      id: v.id,
      amount: m(a),
      dueDate: base ? base.dueDate : v.dueDate,
      milestoneKey: base ? base.milestoneKey : v.milestoneKey,
      status: done.gte(a) ? ('settled' as const) : ('open' as const),
    };
    if (
      next.amount !== m(D(v.amount)) ||
      next.dueDate !== v.dueDate ||
      next.milestoneKey !== v.milestoneKey ||
      next.status !== v.status
    )
      update.push(next);
  };
  const seen = new Set<string>();
  for (const p of price) {
    const want = pct
      ? D(p.amount).times(pct).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
      : new Decimal(0);
    const v = byBase.get(p.id);
    if (v) {
      seen.add(v.id);
      if (want.gt(0) || D(v.paidAmount).plus(v.waivedAmount).gt(0)) keep(v, want, p);
      else remove.push(v.id);
    } else if (want.gt(0)) {
      insert.push({
        vatFor: p.id,
        amount: m(want),
        dueDate: p.dueDate,
        milestoneKey: p.milestoneKey,
        partNo: p.partNo,
        partCount: p.partCount,
        label: p.label,
      });
    }
  }
  for (const v of vat) {
    if (seen.has(v.id)) continue;
    if (D(v.paidAmount).plus(v.waivedAmount).gt(0)) keep(v, new Decimal(0), null);
    else remove.push(v.id);
  }
  return { insert, update, remove };
}

const left = (d: OpenDue) => D(d.amount).minus(d.paidAmount).minus(d.waivedAmount);

/**
 * Automatic allocation (real-estate §3.5, wireframe re-receive-payment §5): dues already due
 * (dated on or before `date`), oldest first (due date, then schedule order); late fees and
 * other penalty dues first or last of all per the setting. What is left is advance, applied to
 * later dues as they fall due.
 */
export function allocate(
  dues: readonly OpenDue[],
  amount: string,
  date: string,
  lateFees: 'first' | 'last' = 'last',
): { lines: AllocationLine[]; allocated: string; advance: string } {
  const total = D(amount);
  if (total.lte(0)) throw new PlanError('amount_positive', 'The amount must be more than zero');
  const due = dues
    .filter((d) => d.dueDate !== null && d.dueDate <= date && left(d).gt(0))
    .sort((a, b) => {
      const ea = isExtraDue(a) ? 1 : 0;
      const eb = isExtraDue(b) ? 1 : 0;
      if (ea !== eb) return lateFees === 'first' ? eb - ea : ea - eb;
      return a.dueDate! < b.dueDate! ? -1 : a.dueDate! > b.dueDate! ? 1 : a.seq - b.seq;
    });
  let rest = total;
  const lines: AllocationLine[] = [];
  for (const d of due) {
    if (rest.lte(0)) break;
    const open = left(d);
    const take = Decimal.min(open, rest);
    lines.push({ scheduleId: d.id, amount: m(take), full: take.eq(open) });
    rest = rest.minus(take);
  }
  return { lines, allocated: m(total.minus(rest)), advance: m(rest) };
}

/**
 * A hand allocation (`re.collection.allocate`): each line on an open due of this sale, more than
 * zero and not above what is left on it; together not above the amount (the rest is advance).
 */
export function checkManualAllocation(
  dues: readonly OpenDue[],
  amount: string,
  lines: readonly { scheduleId: string; amount: string }[],
) {
  const issues: { path: string; code: string; message: string }[] = [];
  let sum = new Decimal(0);
  const seen = new Set<string>();
  lines.forEach((l, i) => {
    const d = dues.find((x) => x.id === l.scheduleId);
    const a = D(l.amount);
    sum = sum.plus(a);
    if (!d || seen.has(l.scheduleId)) {
      issues.push({
        path: `allocations.${i}.scheduleId`,
        code: 'invalid',
        message: 'Not an open due of this sale',
      });
      return;
    }
    seen.add(l.scheduleId);
    if (a.lte(0))
      issues.push({
        path: `allocations.${i}.amount`,
        code: 'too_small',
        message: 'More than zero',
      });
    else if (a.gt(left(d)))
      issues.push({
        path: `allocations.${i}.amount`,
        code: 'too_big',
        message: `Only ${m(left(d))} is left on this due`,
      });
  });
  if (sum.gt(D(amount)))
    issues.push({
      path: 'allocations',
      code: 'over_amount',
      message: `The allocations add up to ${m(sum)}, more than the amount ${m(D(amount))}`,
    });
  return { issues, allocated: m(sum), advance: m(Decimal.max(D(amount).minus(sum), 0)) };
}

/** Sale 360° cards (wireframe re-sale-360 §5), computed on the server from the schedule. */
export function saleSummary(rows: readonly OpenDue[], today: string, pendingClearance = '0') {
  let total = new Decimal(0);
  let paid = new Decimal(0);
  let paidMain = new Decimal(0);
  let waived = new Decimal(0);
  let outstanding = new Decimal(0);
  let overdue = new Decimal(0);
  let overdueCount = 0;
  let next: OpenDue | null = null;
  for (const r of rows) {
    const open = left(r);
    paid = paid.plus(r.paidAmount);
    if (!isExtraDue(r)) {
      // VAT dues (P8-01) are owed like the price but are not part of it.
      if (!isVatDue(r)) {
        total = total.plus(r.amount);
        paidMain = paidMain.plus(r.paidAmount);
        waived = waived.plus(r.waivedAmount);
      }
      outstanding = outstanding.plus(open);
    }
    if (open.lte(0) || r.dueDate === null) continue;
    if (r.dueDate < today) {
      overdue = overdue.plus(open);
      overdueCount += 1;
    } else if (
      !next ||
      r.dueDate < next.dueDate! ||
      (r.dueDate === next.dueDate && r.seq < next.seq)
    ) {
      next = r;
    }
  }
  return {
    total: m(total),
    paid: m(paid),
    paidPercent: total.gt(0) ? paidMain.div(total).times(100).toFixed(0, Decimal.ROUND_DOWN) : '0',
    pendingClearance: m(D(pendingClearance)),
    waived: m(waived),
    outstanding: m(outstanding),
    overdue: m(overdue),
    overdueCount,
    nextDue: next ? { amount: m(left(next)), date: next.dueDate! } : null,
    settled: outstanding.lte(0),
  };
}

// ---------------------------------------------------------------- late fees (P5-11)

export type LateFeeMethod = 'none' | 'percent_per_month' | 'fixed_per_day';

export interface LateFeePolicy {
  method: LateFeeMethod;
  /** Percent of the overdue amount per month (30 days), e.g. "2". */
  ratePercent: string;
  /** Taka per day while overdue (fixed_per_day). */
  perDay: string;
  graceDays: number;
  /** Most a due can be charged in all, as % of the due ("0" = no cap). */
  capPercent: string;
}

/**
 * The late fee a due earns from the day after the last charge (or after its grace period)
 * through `until`, day by day on what was still unpaid that day: payments count from the day
 * they were applied. Percent: unpaid × rate / 100 / 30 per day; fixed: `perDay` per unpaid day.
 * Rounded half-up to paisa; never more than the cap left. A due paid within its grace period
 * owes nothing.
 */
export function lateFeeForDue(
  due: {
    amount: string;
    dueDate: string;
    lateFeeThrough: string | null;
    lateFeeTotal: string;
    payments: readonly { appliedOn: string; amount: string }[];
    waived?: string;
  },
  policy: LateFeePolicy,
  until: string,
): { fee: string; days: number } {
  if (policy.method === 'none') return { fee: '0.00', days: 0 };
  const graceEnd = addDays(due.dueDate, policy.graceDays);
  const from =
    due.lateFeeThrough && due.lateFeeThrough >= graceEnd
      ? addDays(due.lateFeeThrough, 1)
      : addDays(graceEnd, 1);
  if (from > until) return { fee: '0.00', days: 0 };
  const pays = [...due.payments].sort((a, b) => (a.appliedOn < b.appliedOn ? -1 : 1));
  let fee = new Decimal(0);
  let days = 0;
  for (let d = from; d <= until; d = addDays(d, 1)) {
    const paid = pays
      .filter((p) => p.appliedOn <= d)
      .reduce((s, p) => s.plus(p.amount), new Decimal(0));
    const unpaid = D(due.amount)
      .minus(paid)
      .minus(D(due.waived ?? '0'));
    if (unpaid.lte(0)) continue;
    days += 1;
    fee = fee.plus(
      policy.method === 'percent_per_month'
        ? unpaid.times(D(policy.ratePercent)).div(100).div(30)
        : D(policy.perDay),
    );
  }
  let out = fee.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  if (D(policy.capPercent).gt(0)) {
    const cap = D(due.amount)
      .times(D(policy.capPercent))
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    out = Decimal.max(Decimal.min(out, cap.minus(due.lateFeeTotal)), 0);
  }
  return { fee: m(out), days };
}

/** The last day of the month before `date` (late fees are charged per whole month). */
export function endOfPreviousMonth(date: string): string {
  const [y, mo] = date.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, mo - 1, 0)).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- cancellation (P5-12)

/**
 * Refund of a cancelled booking/sale (real-estate §3.7): what was paid less the forfeiture (a
 * percent of what was paid, or a fixed amount), the admin fee and other deductions. Deductions
 * never exceed what was paid (taken in that order); the parts always add up to `paid`.
 */
export function cancellationAmounts(input: {
  paid: string;
  basis: 'percent' | 'fixed' | 'none';
  value: string;
  adminFee: string;
  other: string;
}) {
  const paid = D(input.paid);
  let left = paid;
  const take = (v: Decimal) => {
    const t = Decimal.max(Decimal.min(v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP), left), 0);
    left = left.minus(t);
    return m(t);
  };
  const forfeiture = take(
    input.basis === 'percent'
      ? paid.times(D(input.value)).div(100)
      : input.basis === 'fixed'
        ? D(input.value)
        : new Decimal(0),
  );
  const adminFee = take(D(input.adminFee));
  const other = take(D(input.other));
  return { paid: m(paid), forfeiture, adminFee, other, refundable: m(left) };
}

/** A refund plan: every instalment more than zero, not in the past, adding up exactly. */
export function checkRefundPlan(
  rows: readonly { dueDate: string; amount: string }[],
  refundable: string,
  today: string,
) {
  const issues: { path: string; code: string; message: string }[] = [];
  if (D(refundable).isZero()) {
    if (rows.length)
      issues.push({ path: 'refunds', code: 'nothing_to_refund', message: 'Nothing is refundable' });
    return issues;
  }
  if (!rows.length)
    issues.push({ path: 'refunds', code: 'required', message: 'Plan at least one refund' });
  let sum = new Decimal(0);
  rows.forEach((r, i) => {
    sum = sum.plus(D(r.amount));
    if (D(r.amount).lte(0))
      issues.push({ path: `refunds.${i}.amount`, code: 'too_small', message: 'More than zero' });
    if (r.dueDate < today)
      issues.push({ path: `refunds.${i}.dueDate`, code: 'past', message: 'Not in the past' });
  });
  if (rows.length && !sum.eq(D(refundable)))
    issues.push({
      path: 'refunds',
      code: 'sum_mismatch',
      message: `The refunds add up to ${m(sum)}, not ${m(D(refundable))}`,
    });
  return issues;
}

// ---------------------------------------------------------------- commissions (P5-13)

export type CommissionBasis = 'percent' | 'per_sft' | 'fixed';
export type CommissionTrigger = 'booking_confirmed' | 'sale_made' | 'collection_percent';
export interface CommissionStage {
  trigger: CommissionTrigger;
  thresholdPercent: string | null;
  sharePercent: string;
}

/** Commission of a sale: % of the net price, taka per sft, or a fixed amount (to paisa). */
export function commissionTotal(
  basis: CommissionBasis,
  value: string,
  netPrice: string,
  sizeSft: string | null,
): string {
  const v = D(value);
  const out =
    basis === 'percent'
      ? D(netPrice).times(v).div(100)
      : basis === 'per_sft'
        ? D(sizeSft).times(v)
        : v;
  return m(out);
}

/** The stages' shares of `total`: rounded to paisa, the remainder on the last stage. */
export function splitCommission(total: string, stages: readonly CommissionStage[]): string[] {
  if (!stages.length) return [];
  const t = D(total);
  const parts = stages.map((s) =>
    t.times(D(s.sharePercent)).div(100).toDecimalPlaces(2, Decimal.ROUND_DOWN),
  );
  const rest = t.minus(parts.reduce((a, b) => a.plus(b), new Decimal(0)));
  parts[parts.length - 1] = parts[parts.length - 1]!.plus(rest);
  return parts.map((p) => m(p));
}

/** Stages of a rule: at least one, shares add up to 100, a threshold only for collection. */
export function checkCommissionStages(stages: readonly CommissionStage[]) {
  const issues: { path: string; code: string; message: string }[] = [];
  if (!stages.length)
    issues.push({ path: 'stages', code: 'required', message: 'Add at least one payout stage' });
  let sum = new Decimal(0);
  stages.forEach((s, i) => {
    sum = sum.plus(D(s.sharePercent));
    const t = s.thresholdPercent === null ? null : D(s.thresholdPercent);
    if (s.trigger === 'collection_percent' && (!t || t.lte(0) || t.gt(100)))
      issues.push({
        path: `stages.${i}.threshold_percent`,
        code: 'required',
        message: 'Collected % from 1 to 100',
      });
  });
  if (stages.length && !sum.eq(100))
    issues.push({
      path: 'stages',
      code: 'sum_mismatch',
      message: `The stages add up to ${sum.toString()}%, not 100%`,
    });
  return issues;
}

/** The rule for an agent's sale: agent + project, then agent, then project, then any. */
export function pickCommissionRule<
  R extends { projectId: string | null; agentId: string | null; active: boolean },
>(rules: readonly R[], projectId: string, agentId: string): R | null {
  const ok = rules.filter(
    (r) =>
      r.active &&
      (r.projectId === null || r.projectId === projectId) &&
      (r.agentId === null || r.agentId === agentId),
  );
  const score = (r: R) => (r.agentId ? 2 : 0) + (r.projectId ? 1 : 0);
  return ok.sort((a, b) => score(b) - score(a))[0] ?? null;
}

// ---------------------------------------------------------------- construction (P5-14)

export const WORK_PACKAGES = [
  'piling',
  'foundation',
  'structure',
  'roof_casting',
  'brickwork',
  'plaster',
  'electrical',
  'plumbing',
  'lift',
  'finishing',
  'external',
] as const;
export type WorkPackage = (typeof WORK_PACKAGES)[number];

export interface ProgressEntry {
  buildingId: string | null;
  workPackage: string;
  percent: string;
  progressDate: string;
  /** Tie-break for entries of the same date (later wins). */
  order: number;
}

/**
 * Where each building stands on a work package: its latest entry, where a project-wide entry
 * (no building) counts for every building.
 */
export function latestProgress(
  entries: readonly ProgressEntry[],
  workPackage: string,
  buildingIds: readonly string[],
): Map<string, string> {
  const out = new Map<string, string>();
  const mine = entries
    .filter((e) => e.workPackage === workPackage)
    .sort((a, b) =>
      a.progressDate < b.progressDate
        ? -1
        : a.progressDate > b.progressDate
          ? 1
          : a.order - b.order,
    );
  for (const b of buildingIds) {
    const last = [...mine].reverse().find((e) => e.buildingId === b || e.buildingId === null);
    out.set(b, last ? m(D(last.percent)) : '0.00');
  }
  return out;
}

/**
 * A milestone with a trigger is reached when its work package stands at the trigger percent or
 * more — in its building, or in every building of the project.
 */
export function milestoneReached(
  milestone: {
    workPackage: string | null;
    triggerPercent: string | null;
    buildingId: string | null;
  },
  entries: readonly ProgressEntry[],
  buildingIds: readonly string[],
): boolean {
  if (!milestone.workPackage || milestone.triggerPercent === null) return false;
  const scope = milestone.buildingId ? [milestone.buildingId] : buildingIds;
  if (!scope.length) return false;
  const latest = latestProgress(entries, milestone.workPackage, scope);
  return scope.every((b) => D(latest.get(b)).gte(D(milestone.triggerPercent)));
}

// ---------------------------------------------------------------- rental (P5-15)

/** A month `YYYY-MM` and its billing date (the billing day, never before the lease start). */
export interface RentPeriodDue {
  period: string;
  invoiceDate: string;
}

const periodOf = (date: string) => date.slice(0, 7);
const dayIn = (period: string, day: number) => `${period}-${String(day).padStart(2, '0')}`;

/**
 * The billing months of a lease, monthly in advance: the month of the start date first (billed on
 * the start date when the billing day has passed), then every month until the one holding the
 * last day (`endDate`, or the day the lease ended early). Rent is for whole months (V1: no
 * proration).
 */
export function leasePeriods(
  startDate: string,
  lastDate: string,
  billingDay: number,
): RentPeriodDue[] {
  const out: RentPeriodDue[] = [];
  if (lastDate < startDate) return out;
  for (let i = 0; i < 1200; i++) {
    const period = periodOf(addMonths(`${periodOf(startDate)}-01`, i));
    if (`${period}-01` > lastDate) break;
    const billing = dayIn(period, billingDay);
    out.push({ period, invoiceDate: billing < startDate ? startDate : billing });
  }
  return out;
}

/** Months to invoice now: after the last one invoiced, billing date reached (≤ today). */
export function duePeriods(
  lease: { startDate: string; lastDate: string; billingDay: number },
  invoicedThrough: string | null,
  today: string,
): RentPeriodDue[] {
  return leasePeriods(lease.startDate, lease.lastDate, lease.billingDay).filter(
    (p) => (!invoicedThrough || p.period > invoicedThrough) && p.invoiceDate <= today,
  );
}

/**
 * Monthly rent on a date: the starting rent raised by the escalation percent on every full year
 * of the lease (compounded, each step rounded to the paisa).
 */
export function rentOn(
  rent: string,
  escalationPercent: string,
  startDate: string,
  date: string,
): string {
  let value = new Decimal(rent);
  const rate = new Decimal(escalationPercent || '0').div(100);
  if (rate.gt(0)) {
    for (let year = 1; year < 100 && addMonths(startDate, 12 * year) <= date; year++) {
      value = value.times(rate.plus(1)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    }
  }
  return toMoneyString(value);
}

export interface OpenRentInvoice {
  id: string;
  dueDate: string;
  docNo: string;
  total: string;
  paid: string;
}

/**
 * A rent receipt pays the open invoices oldest due first (deposit and rent alike). Paying more
 * than the tenant owes is refused (`over` > 0): rent advances are not kept in V1.
 */
export function allocateRent(
  amount: string,
  invoices: readonly OpenRentInvoice[],
): { lines: { invoiceId: string; amount: string; full: boolean }[]; over: string } {
  let left = new Decimal(amount);
  const lines: { invoiceId: string; amount: string; full: boolean }[] = [];
  const ordered = [...invoices].sort((a, b) =>
    a.dueDate === b.dueDate ? a.docNo.localeCompare(b.docNo) : a.dueDate < b.dueDate ? -1 : 1,
  );
  for (const inv of ordered) {
    if (left.lte(0)) break;
    const open = new Decimal(inv.total).minus(inv.paid);
    if (open.lte(0)) continue;
    const take = Decimal.min(open, left);
    lines.push({ invoiceId: inv.id, amount: toMoneyString(take), full: take.eq(open) });
    left = left.minus(take);
  }
  return { lines, over: toMoneyString(Decimal.max(left, 0)) };
}

// ---------------------------------------------------------------- statements & reminders (P5-17)

export interface StatementDue {
  dueType: string;
  partNo: number;
  partCount: number;
  label: string | null;
  dueDate: string | null;
  amount: string;
  waivedAmount: string;
  status: string;
}

export interface StatementReceipt {
  docNo: string;
  receiptDate: string;
  mode: string;
  amount: string;
  status: string;
  chequeNo: string | null;
}

export interface StatementLine {
  date: string;
  kind: 'due' | 'receipt';
  /** Due type (`installment`…) or receipt mode (`cheque`…), for the template's own words. */
  type: string;
  partNo: number;
  partCount: number;
  label: string | null;
  ref: string | null;
  /** A cheque not cleared yet ("subject to clearance"). */
  pending: boolean;
  debit: string;
  credit: string;
  /** What the customer owes after this line; negative = money held in advance. */
  balance: string;
}

/**
 * A customer statement as a ledger (P5-17): dues fallen due by `asOf` (less what was waived) and
 * receipts (cancelled and bounced ones left out), by date — dues before receipts on the same day —
 * with a running balance, exact to the paisa. Dues after `asOf` and milestone dues without a date
 * are listed apart as `upcoming`.
 */
export function statementLines(
  dues: readonly StatementDue[],
  receipts: readonly StatementReceipt[],
  asOf: string,
) {
  type Entry = Omit<StatementLine, 'balance'> & { order: number };
  const entries: Entry[] = [];
  const upcoming: StatementDue[] = [];
  for (const d of dues) {
    const net = new Decimal(d.amount).minus(d.waivedAmount);
    if (d.status === 'waived' || net.lte(0)) continue;
    if (!d.dueDate || d.dueDate > asOf) {
      upcoming.push(d);
      continue;
    }
    entries.push({
      date: d.dueDate,
      kind: 'due',
      type: d.dueType,
      partNo: d.partNo,
      partCount: d.partCount,
      label: d.label,
      ref: null,
      pending: false,
      debit: toMoneyString(net),
      credit: '0.00',
      order: 0,
    });
  }
  for (const r of receipts) {
    if (r.status === 'cancelled' || r.status === 'bounced' || r.receiptDate > asOf) continue;
    entries.push({
      date: r.receiptDate,
      kind: 'receipt',
      type: r.mode,
      partNo: 1,
      partCount: 1,
      label: null,
      ref: r.docNo,
      pending: r.mode === 'cheque' && r.status === 'received',
      debit: '0.00',
      credit: toMoneyString(new Decimal(r.amount)),
      order: 1,
    });
  }
  entries.sort((a, b) => (a.date === b.date ? a.order - b.order : a.date < b.date ? -1 : 1));
  let balance = new Decimal(0);
  let debit = new Decimal(0);
  let credit = new Decimal(0);
  const lines: StatementLine[] = entries.map((e) => {
    debit = debit.plus(e.debit);
    credit = credit.plus(e.credit);
    balance = balance.plus(e.debit).minus(e.credit);
    return {
      date: e.date,
      kind: e.kind,
      type: e.type,
      partNo: e.partNo,
      partCount: e.partCount,
      label: e.label,
      ref: e.ref,
      pending: e.pending,
      debit: e.debit,
      credit: e.credit,
      balance: toMoneyString(balance),
    };
  });
  upcoming.sort((a, b) =>
    a.dueDate === b.dueDate ? 0 : !a.dueDate ? 1 : !b.dueDate ? -1 : a.dueDate < b.dueDate ? -1 : 1,
  );
  return {
    lines,
    upcoming: upcoming.map((d) => ({
      ...d,
      net: toMoneyString(new Decimal(d.amount).minus(d.waivedAmount)),
    })),
    totalDebit: toMoneyString(debit),
    totalCredit: toMoneyString(credit),
    /** Owed now (positive) or held in advance (negative). */
    balance: toMoneyString(balance),
    advance: balance.isNegative(),
    asOf,
  };
}

/** Days from `today` to `date` (both `YYYY-MM-DD`); negative when `date` is past. */
export function daysUntil(today: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  );
}

export type ReminderKind = 'overdue' | 'due';

/**
 * The reminder a customer should get now (P5-17, "Send reminder" on Sale 360): what is overdue
 * first, else the next due; nothing when nothing is owed or there is no phone to send it to.
 */
export function pickReminder(facts: {
  customerPhone: string | null;
  overdueCount: number;
  nextDueDate: string | null;
}): { kind: ReminderKind } | { problem: 'no_phone' | 'nothing_due' } {
  if (facts.overdueCount <= 0 && !facts.nextDueDate) return { problem: 'nothing_due' };
  if (!facts.customerPhone?.trim()) return { problem: 'no_phone' };
  return { kind: facts.overdueCount > 0 ? 'overdue' : 'due' };
}
