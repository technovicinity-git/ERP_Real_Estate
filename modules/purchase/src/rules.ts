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

// ------------------------------------------------------------------ receipts and bills (P6-04)

/** One unit's price on an order line net of its discount, before VAT (unrounded). */
export function netRate(rate: Num, discountPct: Num = 0): Decimal {
  return new Decimal(rate).mul(new Decimal(100).sub(discountPct)).div(100);
}

/**
 * The share of `total` that `done + take` of `qty` carries, less what `done` already carried
 * (`doneValue`): each part is the cumulative proportion rounded to the paisa, so the parts of a
 * line always add up to its total exactly (receipt values of an order line, GRN clearing
 * released by the bills of a receipt line). Never below zero.
 */
export function proportionalValue(input: {
  total: Num;
  qty: Num;
  done: Num;
  doneValue: Num;
  take: Num;
}): string {
  const qty = new Decimal(input.qty);
  if (qty.lte(0)) return '0.00';
  const cumulative = m2(
    new Decimal(input.total).mul(new Decimal(input.done).add(input.take)).div(qty),
  );
  return Decimal.max(cumulative.sub(input.doneValue), 0).toFixed(2);
}

export interface BillLineAmounts {
  taxable: string;
  vat: string;
  vds: string;
  tds: string;
  /** Taxable value with VAT — what the supplier invoiced. */
  amount: string;
}

/** A bill line: qty × rate (net, before VAT); VAT, VDS and TDS as % of that value. */
export function billLineAmounts(input: {
  qty: Num;
  rate: Num;
  vatPct?: Num | null;
  vdsPct?: Num | null;
  tdsPct?: Num | null;
}): BillLineAmounts {
  const taxable = m2(new Decimal(input.qty).mul(input.rate));
  const vat = pctOf(taxable, input.vatPct ?? 0);
  return {
    taxable: taxable.toFixed(2),
    vat: vat.toFixed(2),
    vds: pctOf(taxable, input.vdsPct ?? 0).toFixed(2),
    tds: pctOf(taxable, input.tdsPct ?? 0).toFixed(2),
    amount: taxable.add(vat).toFixed(2),
  };
}

export type MatchStatus = 'matched' | 'within_tolerance' | 'mismatch';

/**
 * The billed rate against the order's net rate: equal → matched; lower, or higher by no more
 * than `tolerancePct` → within tolerance; higher beyond it → mismatch (needs the variance
 * approval). `variancePct` is (bill − order) / order, 2 dp; null when the order rate is zero.
 */
export function priceMatch(
  rate: Num,
  poRate: Num,
  tolerancePct: Num,
): { variancePct: string | null; status: MatchStatus } {
  const r = new Decimal(rate);
  const po = new Decimal(poRate);
  if (po.isZero()) return { variancePct: null, status: r.isZero() ? 'matched' : 'mismatch' };
  const diff = r.sub(po);
  const variance = diff.div(po).mul(100);
  const variancePct = variance.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
  if (diff.abs().lt('0.00005')) return { variancePct: '0.00', status: 'matched' };
  if (diff.lt(0) || variance.lte(tolerancePct)) return { variancePct, status: 'within_tolerance' };
  return { variancePct, status: 'mismatch' };
}

/** Progress of lines toward their targets: nothing, some, or all done. */
export function progressOf<T extends string>(
  lines: readonly { target: Num | null; done: Num }[],
  [none, partial, full]: readonly [T, T, T],
): T {
  const live = lines.filter((l) => l.target !== null && new Decimal(l.target).gt(0));
  if (!live.length || live.every((l) => new Decimal(l.done).lte(0))) return none;
  return live.every((l) => new Decimal(l.done).gte(l.target!)) ? full : partial;
}

export interface JournalLine {
  accountId: string;
  costCenterId?: string | null;
  partyId?: string | null;
  debit?: string;
  credit?: string;
  narration?: string | null;
}

/** Adds up lines on the same account, cost centre, party and side; drops zero lines. */
export function merged(lines: readonly JournalLine[]): JournalLine[] {
  const out = new Map<string, { line: JournalLine; amount: Decimal; side: 'debit' | 'credit' }>();
  for (const l of lines) {
    const side = l.debit !== undefined ? 'debit' : 'credit';
    const amount = new Decimal((side === 'debit' ? l.debit : l.credit) ?? 0);
    if (amount.isZero()) continue;
    const key = [l.accountId, l.costCenterId ?? '', l.partyId ?? '', side].join('|');
    const seen = out.get(key);
    if (seen) seen.amount = seen.amount.add(amount);
    else out.set(key, { line: l, amount, side });
  }
  return [...out.values()].map(({ line, amount, side }) => {
    const rest: JournalLine = { ...line };
    delete rest.debit;
    delete rest.credit;
    return amount.lt(0)
      ? { ...rest, [side === 'debit' ? 'credit' : 'debit']: amount.neg().toFixed(2) }
      : { ...rest, [side]: amount.toFixed(2) };
  });
}

/**
 * Goods receipt: Dr inventory (stock items) or the purchase expense (non-stock items and
 * services), each on the receiving place's cost centre; Cr GRN clearing for the whole value.
 */
export function receiptJournal(input: {
  /** `wip`: project work in progress, for stock items received straight into a site's work. */
  accounts: { stock: string; expense: string; clearing: string; wip?: string };
  costCenterId: string | null;
  supplierId: string;
  narration: string;
  lines: readonly { stocked: boolean; value: Num; toWip?: boolean }[];
}): JournalLine[] {
  const { accounts, costCenterId, narration } = input;
  const total = input.lines.reduce((s, l) => s.add(l.value), new Decimal(0));
  const debitOf = (l: { stocked: boolean; toWip?: boolean }) => {
    if (l.toWip) {
      if (!accounts.wip) throw new Error('receiptJournal: a WIP line needs accounts.wip');
      return accounts.wip;
    }
    return l.stocked ? accounts.stock : accounts.expense;
  };
  return merged([
    ...input.lines.map((l) => ({
      accountId: debitOf(l),
      costCenterId,
      debit: new Decimal(l.value).toFixed(2),
      narration,
    })),
    {
      accountId: accounts.clearing,
      partyId: input.supplierId,
      credit: total.toFixed(2),
      narration,
    },
  ]);
}

/**
 * Supplier bill:
 *   Dr GRN clearing (what the receipts carried) and the price variance (billed − cleared, a
 *      credit when billed lower) — receipt-matched lines;
 *   Dr purchase expense — lines billed without a receipt (non-stock items, services);
 *   Dr VAT input; Cr VDS payable; Cr TDS payable; Cr the supplier's payable (the rest).
 */
export function billJournal(input: {
  accounts: {
    clearing: string;
    variance: string;
    expense: string;
    vatInput: string;
    vds: string;
    tds: string;
    payable: string;
  };
  supplierId: string;
  narration: string;
  lines: readonly {
    taxable: Num;
    vat: Num;
    vds: Num;
    tds: Num;
    /** GRN clearing released (receipt-matched lines); null = billed without a receipt. */
    cleared: Num | null;
    costCenterId: string | null;
  }[];
}): JournalLine[] {
  const { accounts, supplierId, narration } = input;
  const sum = (k: 'vat' | 'vds' | 'tds' | 'taxable') =>
    input.lines.reduce((s, l) => s.add(l[k]), new Decimal(0));
  const out: JournalLine[] = [];
  for (const l of input.lines) {
    if (l.cleared === null) {
      out.push({
        accountId: accounts.expense,
        costCenterId: l.costCenterId,
        debit: new Decimal(l.taxable).toFixed(2),
        narration,
      });
      continue;
    }
    out.push({
      accountId: accounts.clearing,
      partyId: supplierId,
      debit: new Decimal(l.cleared).toFixed(2),
      narration,
    });
    out.push({
      accountId: accounts.variance,
      costCenterId: l.costCenterId,
      debit: new Decimal(l.taxable).sub(l.cleared).toFixed(2),
      narration,
    });
  }
  const vat = sum('vat');
  const vds = sum('vds');
  const tds = sum('tds');
  const payable = sum('taxable').add(vat).sub(vds).sub(tds);
  out.push({ accountId: accounts.vatInput, debit: vat.toFixed(2), narration });
  out.push({ accountId: accounts.vds, partyId: supplierId, credit: vds.toFixed(2), narration });
  out.push({ accountId: accounts.tds, partyId: supplierId, credit: tds.toFixed(2), narration });
  out.push({
    accountId: accounts.payable,
    partyId: supplierId,
    credit: payable.toFixed(2),
    narration,
  });
  return merged(out);
}
