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
