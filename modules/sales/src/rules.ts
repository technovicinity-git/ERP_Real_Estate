// Pure sales arithmetic (P7-06), all in decimal.js (AGENTS §3 rule 5):
//   - a line: qty × rate, less the discount %, plus VAT % on what is left — each part rounded to
//     the paisa, so a document's totals are the sums of its lines' parts;
//   - the journals an invoice, a credit note and a receipt post;
//   - what an invoice still owes and its payment status; spreading money over open invoices
//     oldest first;
//   - a customer statement's running balance and the aging of what is outstanding.
import { Decimal } from '@nexus/contracts';

type Num = string | number | Decimal;

const m2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pctOf = (v: Decimal, pct: Num) => m2(v.mul(pct).div(100));
const d = (v: Num | null | undefined) => new Decimal(v ?? 0);

export interface LineAmounts {
  gross: string;
  discount: string;
  taxable: string;
  vat: string;
  amount: string;
}

/** qty × rate − discount % (= the taxable value) + VAT % on it. */
export function lineAmounts(input: {
  qty: Num;
  rate: Num;
  discountPct?: Num | null;
  vatPct?: Num | null;
}): LineAmounts {
  const gross = m2(d(input.qty).mul(input.rate));
  const discount = pctOf(gross, input.discountPct ?? 0);
  const taxable = gross.sub(discount);
  const vat = pctOf(taxable, input.vatPct ?? 0);
  return {
    gross: gross.toFixed(2),
    discount: discount.toFixed(2),
    taxable: taxable.toFixed(2),
    vat: vat.toFixed(2),
    amount: taxable.add(vat).toFixed(2),
  };
}

export interface Totals {
  discountTotal: string;
  taxableTotal: string;
  vatTotal: string;
  total: string;
}

/** Sums of the lines' parts. */
export function totals(lines: readonly LineAmounts[]): Totals {
  const sum = (k: keyof LineAmounts) => lines.reduce((s, l) => s.add(l[k]), new Decimal(0));
  return {
    discountTotal: sum('discount').toFixed(2),
    taxableTotal: sum('taxable').toFixed(2),
    vatTotal: sum('vat').toFixed(2),
    total: sum('amount').toFixed(2),
  };
}

/** One unit's price after the discount, before VAT (what a credit note gives back by default). */
export function netRate(rate: Num, discountPct: Num = 0): Decimal {
  return d(rate)
    .mul(new Decimal(100).sub(discountPct))
    .div(100)
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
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
    const amount = d(side === 'debit' ? l.debit : l.credit);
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

export interface SaleAccounts {
  receivable: string;
  vatOutput: string;
  /** Cost of goods sold and inventory: needed only when stocked lines carry a cost. */
  cogs?: string;
  stock?: string;
}

export interface JournalSaleLine {
  /** The revenue account (the sales mapping). */
  revenueAccountId: string;
  /** Cost centre of the revenue (the line's, else the invoice's). */
  costCenterId: string | null;
  taxable: Num;
  vat: Num;
  /** Stock value that left (stocked lines), on the warehouse's cost centre. */
  cost?: Num | null;
  stockCostCenterId?: string | null;
}

function costLines(
  accounts: SaleAccounts,
  lines: readonly JournalSaleLine[],
  narration: string,
  reverse: boolean,
) {
  const out: JournalLine[] = [];
  for (const l of lines) {
    if (!l.cost || d(l.cost).isZero()) continue;
    if (!accounts.cogs || !accounts.stock) throw new Error('Cost of goods sold accounts missing');
    const cost = d(l.cost).toFixed(2);
    const cc = l.stockCostCenterId ?? null;
    out.push(
      {
        accountId: accounts.cogs,
        costCenterId: cc,
        [reverse ? 'credit' : 'debit']: cost,
        narration,
      },
      {
        accountId: accounts.stock,
        costCenterId: cc,
        [reverse ? 'debit' : 'credit']: cost,
        narration,
      },
    );
  }
  return out;
}

/**
 * Sales invoice: Dr customer receivable (the total, party = customer) / Cr revenue per account and
 * cost centre, Cr VAT output; stocked lines Dr cost of goods sold / Cr inventory at their cost.
 */
export function invoiceJournal(input: {
  accounts: SaleAccounts;
  customerId: string;
  narration: string;
  lines: readonly JournalSaleLine[];
}): JournalLine[] {
  const { accounts, customerId, narration, lines } = input;
  const vat = lines.reduce((s, l) => s.add(l.vat), new Decimal(0));
  const total = lines.reduce((s, l) => s.add(l.taxable).add(l.vat), new Decimal(0));
  return merged([
    { accountId: accounts.receivable, partyId: customerId, debit: total.toFixed(2), narration },
    ...lines.map((l) => ({
      accountId: l.revenueAccountId,
      costCenterId: l.costCenterId,
      credit: d(l.taxable).toFixed(2),
      narration,
    })),
    { accountId: accounts.vatOutput, credit: vat.toFixed(2), narration },
    ...costLines(accounts, lines, narration, false),
  ]);
}

/**
 * Credit note: the invoice in reverse for what is given back — Dr revenue, Dr VAT output / Cr
 * customer; goods taken back Dr inventory / Cr cost of goods sold at the cost they left at.
 */
export function creditNoteJournal(input: {
  accounts: SaleAccounts;
  customerId: string;
  narration: string;
  lines: readonly JournalSaleLine[];
}): JournalLine[] {
  const { accounts, customerId, narration, lines } = input;
  const vat = lines.reduce((s, l) => s.add(l.vat), new Decimal(0));
  const total = lines.reduce((s, l) => s.add(l.taxable).add(l.vat), new Decimal(0));
  return merged([
    ...lines.map((l) => ({
      accountId: l.revenueAccountId,
      costCenterId: l.costCenterId,
      debit: d(l.taxable).toFixed(2),
      narration,
    })),
    { accountId: accounts.vatOutput, debit: vat.toFixed(2), narration },
    { accountId: accounts.receivable, partyId: customerId, credit: total.toFixed(2), narration },
    ...costLines(accounts, lines, narration, true),
  ]);
}

/**
 * Customer receipt: Dr the cash or bank account (money received), Dr VDS and AIT receivable
 * (what the customer deducted at source) / Cr customer receivable for all three.
 */
export function receiptJournal(input: {
  accounts: { deposit: string; receivable: string; vds: string; ait: string };
  customerId: string;
  narration: string;
  amount: Num;
  vds?: Num | null;
  ait?: Num | null;
}): JournalLine[] {
  const { accounts, customerId, narration } = input;
  const settled = d(input.amount).add(d(input.vds)).add(d(input.ait));
  return merged([
    { accountId: accounts.deposit, debit: d(input.amount).toFixed(2), narration },
    { accountId: accounts.vds, partyId: customerId, debit: d(input.vds).toFixed(2), narration },
    { accountId: accounts.ait, partyId: customerId, debit: d(input.ait).toFixed(2), narration },
    {
      accountId: accounts.receivable,
      partyId: customerId,
      credit: settled.toFixed(2),
      narration,
    },
  ]);
}

export type PaymentStatus = 'unpaid' | 'partial' | 'paid';

/** What an invoice still owes, and whether it is unpaid, partly paid or settled. */
export function settlement(input: { total: Num; received: Num; credited: Num }): {
  outstanding: string;
  paymentStatus: PaymentStatus;
} {
  const total = d(input.total);
  const settled = d(input.received).add(d(input.credited));
  const outstanding = Decimal.max(total.sub(settled), 0);
  const paymentStatus: PaymentStatus = outstanding.isZero()
    ? 'paid'
    : settled.gt(0)
      ? 'partial'
      : 'unpaid';
  return { outstanding: outstanding.toFixed(2), paymentStatus };
}

export interface OpenInvoice {
  id: string;
  outstanding: Num;
  /** The due date (else the invoice date): what is due first is settled first. */
  dueDate: string;
  docNo?: string | null;
}

/** Spreads an amount over open invoices, the earliest due first (then by number). */
export function allocateOldestFirst(
  amount: Num,
  invoices: readonly OpenInvoice[],
): { invoiceId: string; amount: string }[] {
  let left = d(amount);
  const out: { invoiceId: string; amount: string }[] = [];
  const sorted = [...invoices].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || (a.docNo ?? '').localeCompare(b.docNo ?? ''),
  );
  for (const inv of sorted) {
    if (left.lte(0)) break;
    const take = Decimal.min(left, d(inv.outstanding));
    if (take.lte(0)) continue;
    out.push({ invoiceId: inv.id, amount: take.toFixed(2) });
    left = left.sub(take);
  }
  return out;
}

export interface StatementEntry {
  date: string;
  kind: 'invoice' | 'receipt' | 'credit_note';
  docNo: string | null;
  /** Invoices raise what the customer owes; receipts and credit notes lower it. */
  debit: Num;
  credit: Num;
}

/** Entries in date order with a running balance from the opening balance. */
export function statementRows<E extends StatementEntry>(opening: Num, entries: readonly E[]) {
  let balance = d(opening);
  const order = { invoice: 0, credit_note: 1, receipt: 2 } as const;
  return [...entries]
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        order[a.kind] - order[b.kind] ||
        (a.docNo ?? '').localeCompare(b.docNo ?? ''),
    )
    .map((e) => {
      balance = balance.add(d(e.debit)).sub(d(e.credit));
      return {
        ...e,
        debit: d(e.debit).toFixed(2),
        credit: d(e.credit).toFixed(2),
        balance: balance.toFixed(2),
      };
    });
}

export const AGING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** Days past the due date on a day (0 = not yet due). */
export function daysOverdue(dueDate: string, asOf: string): number {
  return Math.max(Math.round(dayNumber(asOf) - dayNumber(dueDate)), 0);
}

export function bucketOf(days: number): AgingBucket {
  if (days <= 0) return 'current';
  if (days <= 30) return 'd1_30';
  if (days <= 60) return 'd31_60';
  if (days <= 90) return 'd61_90';
  return 'over_90';
}

/** What is outstanding by how long past due, on a day. */
export function aging(
  asOf: string,
  invoices: readonly { dueDate: string; outstanding: Num }[],
): Record<AgingBucket | 'total', string> {
  const sums = Object.fromEntries(
    [...AGING_BUCKETS, 'total'].map((k) => [k, new Decimal(0)]),
  ) as Record<AgingBucket | 'total', Decimal>;
  for (const i of invoices) {
    const b = bucketOf(daysOverdue(i.dueDate, asOf));
    sums[b] = sums[b].add(d(i.outstanding));
    sums.total = sums.total.add(d(i.outstanding));
  }
  return Object.fromEntries(Object.entries(sums).map(([k, v]) => [k, v.toFixed(2)])) as Record<
    AgingBucket | 'total',
    string
  >;
}

/** A price list in force for a customer on a day: their own first, else the default. */
export function pickPriceList<
  L extends {
    id: string;
    partyId: string | null;
    isDefault: boolean;
    active: boolean;
    validFrom: string | null;
    validTo: string | null;
  },
>(lists: readonly L[], customerId: string, date: string): L | null {
  const live = lists.filter(
    (l) => l.active && (!l.validFrom || l.validFrom <= date) && (!l.validTo || l.validTo >= date),
  );
  return (
    live.find((l) => l.partyId === customerId) ??
    live.find((l) => l.isDefault && !l.partyId) ??
    null
  );
}
