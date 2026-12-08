// Pure purchase arithmetic (P6-03), all in decimal.js (AGENTS §3 rule 5):
//   - a line's amount: qty × rate, less the discount %, plus VAT % on what is left — each part
//     rounded to the paisa, so the document's totals are the sums of its lines' parts;
//   - comparing offers: per requisition line, the lowest landed unit price (rate with VAT)
//     among quotations that are priced and still valid; ties are all lowest;
//   - how much of a requisition is ordered.
import { Decimal } from '@nexus/contracts';

type Num = string | number | Decimal;

const m2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pctOf = (v: Decimal, pct: Num) => m2(v.mul(pct).div(100));

export interface LineAmounts {
  gross: string;
  discount: string;
  vat: string;
  amount: string;
}

/** qty × rate − discount % + VAT % (on the discounted value). */
export function lineAmounts(input: {
  qty: Num;
  rate: Num;
  discountPct?: Num | null;
  vatPct?: Num | null;
}): LineAmounts {
  const gross = m2(new Decimal(input.qty).mul(input.rate));
  const discount = pctOf(gross, input.discountPct ?? 0);
  const net = gross.sub(discount);
  const vat = pctOf(net, input.vatPct ?? 0);
  return {
    gross: gross.toFixed(2),
    discount: discount.toFixed(2),
    vat: vat.toFixed(2),
    amount: net.add(vat).toFixed(2),
  };
}

export interface Totals {
  subtotal: string;
  discountTotal: string;
  vatTotal: string;
  total: string;
}

/** Sums of the lines' parts. */
export function totals(lines: readonly LineAmounts[]): Totals {
  const sum = (k: keyof LineAmounts) =>
    lines.reduce((s, l) => s.add(l[k]), new Decimal(0)).toFixed(2);
  return {
    subtotal: sum('gross'),
    discountTotal: sum('discount'),
    vatTotal: sum('vat'),
    total: sum('amount'),
  };
}

/** One unit's price with VAT — what offers are compared on. */
export function landedRate(rate: Num, vatPct: Num = 0): Decimal {
  return new Decimal(rate).mul(new Decimal(100).add(vatPct)).div(100);
}

export interface Offer {
  quotationLineId: string;
  rate: string | null;
  vatPct: string;
  /** The quotation's validity has passed on the statement's date. */
  expired: boolean;
}

/** Quotation line ids holding the lowest landed price (priced, unexpired offers only). */
export function lowestOffers(offers: readonly Offer[]): Set<string> {
  let best: Decimal | null = null;
  let ids = new Set<string>();
  for (const o of offers) {
    if (o.rate === null || o.expired) continue;
    const landed = landedRate(o.rate, o.vatPct);
    if (best === null || landed.lt(best)) {
      best = landed;
      ids = new Set([o.quotationLineId]);
    } else if (landed.eq(best)) ids.add(o.quotationLineId);
  }
  return ids;
}

export type OrderStatus = 'none' | 'partial' | 'ordered';

/** A requisition's ordering progress from its lines (base units). */
export function orderStatusOf(
  lines: readonly { baseQty: Num | null; orderedQty: Num }[],
): OrderStatus {
  const live = lines.filter((l) => l.baseQty !== null);
  if (!live.length || live.every((l) => new Decimal(l.orderedQty).lte(0))) return 'none';
  return live.every((l) => new Decimal(l.orderedQty).gte(l.baseQty!)) ? 'ordered' : 'partial';
}

/** What is still to be ordered on a requisition line (base units, never below zero). */
export function remaining(baseQty: Num | null, orderedQty: Num): string {
  if (baseQty === null) return '0.0000';
  return Decimal.max(new Decimal(baseQty).sub(orderedQty), 0).toFixed(4);
}
