// BD compliance rules (P8-01, P8-03), pure so they are unit-tested on their own: which property
// VAT rate a unit sale carries (kind, size, district, date), which VDS / TDS rate a supplier's bill
// line uses (profile, default, amount slabs, no TIN), the challan's journal and the period checks.
import { Decimal } from '@nexus/contracts';

type Num = string | number | Decimal;
const D = (v: Num | null | undefined) => new Decimal(v ?? 0);
const m2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export const PROPERTY_KINDS = ['apartment', 'plot', 'commercial', 'parking'] as const;
export type PropertyKind = (typeof PROPERTY_KINDS)[number];

/** The property VAT kind of a real-estate unit type. */
export function propertyKindOf(unitType: string): PropertyKind | null {
  switch (unitType) {
    case 'flat':
    case 'duplex':
    case 'penthouse':
      return 'apartment';
    case 'plot':
      return 'plot';
    case 'shop':
    case 'office':
      return 'commercial';
    case 'parking':
    case 'storage':
      return 'parking';
    default:
      return null;
  }
}

/** In force on `date` (bounds inclusive, empty = open). */
export const inForce = (
  r: { validFrom: string | null; validTo: string | null; active: boolean },
  date: string,
) => r.active && (!r.validFrom || r.validFrom <= date) && (!r.validTo || r.validTo >= date);

/** The districts a rate is limited to (comma separated, compared case-insensitively). */
export const districtsOf = (text: string | null | undefined) =>
  (text ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);

export interface VatRateRow {
  id: string;
  code: string;
  kind: string;
  rate: string;
  propertyKind: string | null;
  areaFrom: string | null;
  areaTo: string | null;
  districts: string | null;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}

/**
 * The property VAT rate of a unit sale: rates of its kind in force on the date whose size range
 * holds the unit's size (a unit without a size only matches rates without bounds); a rate for the
 * project's district beats one for anywhere; then the narrower size range, then the latest start.
 */
export function pickPropertyVat(
  rates: readonly VatRateRow[],
  input: { kind: PropertyKind; areaSft: Num | null; district: string | null; date: string },
): { id: string; code: string; rate: string } | null {
  const district = input.district?.trim().toLowerCase() ?? '';
  const size = input.areaSft === null || input.areaSft === '' ? null : D(input.areaSft);
  const scored = rates
    .filter((r) => r.kind === 'property' && r.propertyKind === input.kind && inForce(r, input.date))
    .filter((r) => {
      if (size === null) return r.areaFrom === null && r.areaTo === null;
      return (
        (r.areaFrom === null || size.gte(r.areaFrom)) && (r.areaTo === null || size.lte(r.areaTo))
      );
    })
    .map((r) => {
      const list = districtsOf(r.districts);
      const score = list.length === 0 ? 1 : district && list.includes(district) ? 2 : 0;
      const width =
        r.areaFrom === null || r.areaTo === null
          ? Number.POSITIVE_INFINITY
          : D(r.areaTo).minus(r.areaFrom).toNumber();
      return { r, score, width };
    })
    .filter((x) => x.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        a.width - b.width ||
        (b.r.validFrom ?? '').localeCompare(a.r.validFrom ?? ''),
    );
  const best = scored[0]?.r;
  return best ? { id: best.id, code: best.code, rate: D(best.rate).toFixed(2) } : null;
}

/** VAT of an amount at a rate (%), to the paisa. */
export const vatOn = (amount: Num, ratePct: Num) => m2(D(amount).times(ratePct).div(100));

export interface WithholdingRateRow {
  id: string;
  kind: string;
  code: string;
  appliesTo: string;
  isDefault: boolean;
  rate: string;
  rateNoTin: string | null;
  minAmount: string;
  validFrom: string | null;
  validTo: string | null;
  active: boolean;
}
export interface SlabRow {
  rateId: string;
  amountFrom: string;
  amountTo: string | null;
  rate: string;
}

/**
 * The VDS or TDS % for a bill line. The supplier's profile wins (exempt = 0); else the default rate
 * of the kind for goods or services. `null` = no rate here (the caller keeps its own default).
 * TDS steps by the bill's amount when the rate has slabs; a payee without a TIN pays the no-TIN
 * rate when there is one; below the minimum nothing is withheld.
 */
export function pickWithholding(
  rates: readonly WithholdingRateRow[],
  slabs: readonly SlabRow[],
  input: {
    kind: 'vds' | 'tds';
    profileRateId: string | null;
    exempt: boolean;
    supplies: 'goods' | 'services';
    amount: Num | null;
    hasTin: boolean;
    date: string;
  },
): { rateId: string | null; code: string | null; pct: string } | null {
  if (input.exempt) return { rateId: null, code: null, pct: '0.00' };
  const usable = rates.filter((r) => r.kind === input.kind && inForce(r, input.date));
  const own = input.profileRateId ? usable.find((r) => r.id === input.profileRateId) : undefined;
  const rate =
    own ??
    usable
      .filter((r) => r.isDefault && (r.appliesTo === 'both' || r.appliesTo === input.supplies))
      .sort((a, b) => (a.appliesTo === 'both' ? 1 : 0) - (b.appliesTo === 'both' ? 1 : 0))[0];
  if (!rate) return null;
  const amount = input.amount === null || input.amount === '' ? null : D(input.amount);
  if (amount !== null && amount.lt(rate.minAmount))
    return { rateId: rate.id, code: rate.code, pct: '0.00' };
  let pct = D(rate.rate);
  const steps = slabs.filter((s) => s.rateId === rate.id);
  if (steps.length && amount !== null) {
    const step = steps.find(
      (s) => amount.gte(s.amountFrom) && (s.amountTo === null || amount.lte(s.amountTo)),
    );
    if (step) pct = D(step.rate);
  }
  if (!input.hasTin && rate.rateNoTin !== null) pct = Decimal.max(pct, rate.rateNoTin);
  return { rateId: rate.id, code: rate.code, pct: pct.toFixed(2) };
}

/** A withheld amount at a rate (% of the base), to the paisa. */
export const withheld = (base: Num, pct: Num) => m2(D(base).times(pct).div(100));

/** Slabs of one rate: from ≥ 0, each above the last, no overlap (sorted by start). */
export function checkSlabs(
  slabs: readonly { amountFrom: Num; amountTo: Num | null; rate: Num }[],
): { index: number; code: string; message: string }[] {
  const issues: { index: number; code: string; message: string }[] = [];
  const sorted = slabs
    .map((s, index) => ({ ...s, index }))
    .sort((a, b) => D(a.amountFrom).cmp(D(b.amountFrom)));
  let lastTo: Decimal | null = null;
  let open = false;
  for (const s of sorted) {
    if (s.amountTo !== null && D(s.amountTo).lte(s.amountFrom))
      issues.push({
        index: s.index,
        code: 'slab_range',
        message: 'The upper amount must be above the lower one',
      });
    if (open || (lastTo !== null && D(s.amountFrom).lte(lastTo)))
      issues.push({ index: s.index, code: 'slab_overlap', message: 'Steps overlap' });
    if (s.amountTo === null) open = true;
    else lastTo = D(s.amountTo);
  }
  return issues;
}

export interface JournalLine {
  accountId: string;
  partyId?: string | null;
  debit?: string;
  credit?: string;
  narration?: string | null;
}

/**
 * A challan's journal: Dr the VDS / TDS payable per supplier (so each supplier's payable clears),
 * Cr the cash or bank account with the total.
 */
export function depositJournal(input: {
  payableAccountId: string;
  cashAccountId: string;
  lines: readonly { partyId: string; amount: Num }[];
  narration: string;
}): JournalLine[] {
  const byParty = new Map<string, Decimal>();
  for (const l of input.lines)
    byParty.set(l.partyId, (byParty.get(l.partyId) ?? new Decimal(0)).plus(l.amount));
  const out: JournalLine[] = [];
  let total = new Decimal(0);
  for (const [partyId, amount] of [...byParty].sort(([a], [b]) => a.localeCompare(b))) {
    if (amount.lte(0)) continue;
    out.push({
      accountId: input.payableAccountId,
      partyId,
      debit: m2(amount),
      narration: input.narration,
    });
    total = total.plus(amount);
  }
  if (total.gt(0))
    out.push({ accountId: input.cashAccountId, credit: m2(total), narration: input.narration });
  return out;
}

/** In a period (bounds inclusive, empty = open). */
export const inPeriod = (date: string, from: string | null, to: string | null) =>
  (!from || date >= from) && (!to || date <= to);
