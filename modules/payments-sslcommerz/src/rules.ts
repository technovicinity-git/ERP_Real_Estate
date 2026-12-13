// Payments rules (P8-04, P8-05), pure so they are unit-tested on their own: transaction ids and
// link tokens, what amount a link asks for, whether the gateway's validation answer can be
// trusted for a transaction, and matching a settlement report to valid transactions with the
// settlement's journal.
import { createHash, randomBytes } from 'node:crypto';

import { Decimal } from '@nexus/contracts';

type Num = string | number | Decimal;
const D = (v: Num | null | undefined) => new Decimal(v ?? 0);
const m2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

/** SSLCommerz takes 10.00 to 500,000.00 BDT per transaction. */
export const GATEWAY_LIMITS = { min: '10.00', max: '500000.00' } as const;

/** A transaction id for the gateway: `NX` + time + random, upper case, 24 characters (≤ 30). */
export function newTranId(now = Date.now(), random = randomBytes(8)): string {
  const time = now.toString(36).toUpperCase().padStart(9, '0');
  const rand = BigInt(`0x${random.toString('hex')}`)
    .toString(36)
    .toUpperCase()
    .padStart(13, '0');
  return `NX${time}${rand}`.slice(0, 24);
}

/** A link token (32 random bytes, URL safe) and the hash kept in the database. */
export function newLinkToken(random = randomBytes(32)) {
  const token = random.toString('base64url');
  return { token, hash: hashToken(token) };
}
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
/** Only well-formed tokens are looked up (43 URL-safe characters). */
export const isTokenShape = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);

export type LinkState = 'active' | 'paid' | 'cancelled' | 'expired';

/** What a link is now: paid once a payment went through; expired once its time has passed. */
export function linkState(
  link: { status: string; expiresAt: Date; paidAt: Date | null },
  now: Date,
): LinkState {
  if (link.status === 'cancelled') return 'cancelled';
  if (link.paidAt) return 'paid';
  return link.expiresAt.getTime() <= now.getTime() ? 'expired' : 'active';
}

/**
 * What a link asks the customer to pay now: its fixed amount, or what is due now — capped at the
 * gateway's limit per payment (`capped`: the rest is paid in another payment). `null` with a
 * reason when nothing can be paid.
 */
export function amountToPay(
  link: { amountKind: string; amount: Num | null },
  dueNow: Num,
):
  | { amount: string; capped: boolean; reason: null }
  | { amount: null; capped: false; reason: 'nothing_due' | 'below_min' | 'above_max' } {
  const want = link.amountKind === 'fixed' ? D(link.amount) : D(dueNow);
  if (want.lte(0)) return { amount: null, capped: false, reason: 'nothing_due' };
  if (want.lt(GATEWAY_LIMITS.min)) return { amount: null, capped: false, reason: 'below_min' };
  if (want.gt(GATEWAY_LIMITS.max)) {
    if (link.amountKind === 'fixed') return { amount: null, capped: false, reason: 'above_max' };
    return { amount: m2(D(GATEWAY_LIMITS.max)), capped: true, reason: null };
  }
  return { amount: m2(want), capped: false, reason: null };
}

/** The gateway's validation answer (Order Validation API), as far as the checks need it. */
export interface GatewayValidation {
  status: string;
  tranId: string | null;
  amount: string | null;
  currency: string | null;
  riskLevel: number | null;
}

export type ValidationVerdict =
  { ok: true } | { ok: false; status: 'failed' | 'review'; reason: string };

/**
 * Whether money was received for this transaction: the gateway says VALID (or VALIDATED — asked
 * before), for this tran_id, in BDT, for exactly the amount asked. A mismatch or a high-risk
 * payment goes to review (money may have been taken: a person decides); anything else failed.
 */
export function checkValidation(
  tx: { tranId: string; amount: Num; currency: string },
  v: GatewayValidation,
): ValidationVerdict {
  if (v.status !== 'VALID' && v.status !== 'VALIDATED')
    return { ok: false, status: 'failed', reason: `The gateway says ${v.status || 'nothing'}` };
  if (v.tranId !== tx.tranId)
    return { ok: false, status: 'review', reason: 'The gateway validated another transaction' };
  if ((v.currency ?? '').toUpperCase() !== tx.currency)
    return {
      ok: false,
      status: 'review',
      reason: `Paid in ${v.currency ?? '?'}, not ${tx.currency}`,
    };
  if (v.amount === null || !D(v.amount).eq(D(tx.amount)))
    return {
      ok: false,
      status: 'review',
      reason: `Paid ${v.amount ?? '?'}, ${m2(D(tx.amount))} was asked`,
    };
  if (v.riskLevel === 1)
    return { ok: false, status: 'review', reason: 'The gateway marks the payment high risk' };
  return { ok: true };
}

/** The gateway's status of a failed or abandoned attempt, as ours. */
export function failedStatus(gatewayStatus: string): 'failed' | 'cancelled' | 'expired' {
  const s = gatewayStatus.toUpperCase();
  if (s.startsWith('CANCEL')) return 'cancelled';
  if (s === 'EXPIRED' || s === 'UNATTEMPTED') return 'expired';
  return 'failed';
}

// ---------------------------------------------------------------- settlements (P8-05)

export interface SettlementMapping {
  tranId: number;
  /** Gross paid by the customer (optional: the transaction's own amount). */
  gross?: number | null | undefined;
  /** The gateway's charge, or what it paid out (one of the two). */
  fee?: number | null | undefined;
  net?: number | null | undefined;
}

export interface SettlementRowResult {
  row: number;
  tranId: string;
  transactionId: string | null;
  gross: string | null;
  fee: string | null;
  net: string | null;
  problem: string | null;
}

/** A number as written in a report: thousands separators and currency words dropped. */
export function readAmount(cell: string | undefined): Decimal | null {
  const t = (cell ?? '').replace(/[,\s]|BDT|Tk\.?|৳/gi, '');
  if (!t) return null;
  try {
    const d = new Decimal(t);
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

/**
 * Matches a settlement report's rows to transactions: each row's tran_id must be a valid
 * transaction with its money received and not settled yet; the gross (if given) must be its
 * amount; the charge comes from the fee or the net column (fee + net = gross). A tran_id twice
 * in the file is a problem on the second row.
 */
export function matchSettlement(
  rows: readonly string[][],
  mapping: SettlementMapping,
  transactions: ReadonlyMap<
    string,
    {
      id: string;
      amount: string;
      status: string;
      collectionId: string | null;
      settlementId: string | null;
    }
  >,
): SettlementRowResult[] {
  const seen = new Set<string>();
  return rows.map((cells, i) => {
    const tranId = (cells[mapping.tranId] ?? '').trim();
    const out: SettlementRowResult = {
      row: i + 1,
      tranId,
      transactionId: null,
      gross: null,
      fee: null,
      net: null,
      problem: null,
    };
    const fail = (problem: string) => ({ ...out, problem });
    if (!tranId) return fail('No transaction id');
    if (seen.has(tranId)) return fail('This transaction is on the file twice');
    seen.add(tranId);
    const tx = transactions.get(tranId);
    if (!tx) return fail('No such transaction');
    if (tx.status !== 'valid' || !tx.collectionId) return fail('The payment was not received');
    if (tx.settlementId) return fail('Already settled');
    const gross = mapping.gross != null ? readAmount(cells[mapping.gross]) : D(tx.amount);
    if (!gross) return fail('No amount');
    if (!gross.eq(D(tx.amount)))
      return fail(`The report says ${m2(gross)}, the payment was ${m2(D(tx.amount))}`);
    const fee = mapping.fee != null ? readAmount(cells[mapping.fee]) : null;
    const net = mapping.net != null ? readAmount(cells[mapping.net]) : null;
    let f: Decimal;
    if (fee) f = fee;
    else if (net) f = gross.minus(net);
    else return fail('No charge or net amount');
    if (f.lt(0) || f.gt(gross)) return fail('The charge is not within the amount');
    return {
      ...out,
      transactionId: tx.id,
      gross: m2(gross),
      fee: m2(f),
      net: m2(gross.minus(f)),
    };
  });
}

export interface JournalLine {
  accountId: string;
  debit?: string;
  credit?: string;
  narration?: string | null;
}

/** A settlement's journal: Dr bank (net), Dr gateway charges (fee) / Cr gateway clearing (gross). */
export function settlementJournal(input: {
  bankAccountId: string;
  chargesAccountId: string;
  clearingAccountId: string;
  lines: readonly { gross: Num; fee: Num; net: Num }[];
  narration: string;
}): JournalLine[] {
  const sum = (k: 'gross' | 'fee' | 'net') =>
    input.lines.reduce((s, l) => s.plus(l[k]), new Decimal(0));
  const gross = sum('gross');
  const fee = sum('fee');
  const net = sum('net');
  const out: JournalLine[] = [];
  if (net.gt(0))
    out.push({ accountId: input.bankAccountId, debit: m2(net), narration: input.narration });
  if (fee.gt(0))
    out.push({ accountId: input.chargesAccountId, debit: m2(fee), narration: input.narration });
  if (gross.gt(0))
    out.push({ accountId: input.clearingAccountId, credit: m2(gross), narration: input.narration });
  return out;
}

/** Guesses the report's columns from its headers (SSLCommerz merchant panel exports). */
export function suggestSettlementMapping(headers: readonly string[]): Partial<SettlementMapping> {
  const find = (...names: RegExp[]) => {
    const i = headers.findIndex((h) => names.some((n) => n.test(h.trim())));
    return i >= 0 ? i : null;
  };
  const tranId = find(/^tran(saction)?[ _]?id$/i, /^tran[ _]?id/i, /merchant.*tran/i);
  const gross = find(/^(total[ _]?)?amount$/i, /^gross/i, /^bill[ _]?amount/i);
  const fee = find(/fee/i, /charge/i, /commission/i);
  const net = find(/^store[ _]?amount/i, /^net/i, /settle.*amount/i, /payable/i);
  return {
    ...(tranId !== null ? { tranId } : {}),
    ...(gross !== null ? { gross } : {}),
    ...(fee !== null ? { fee } : {}),
    ...(net !== null ? { net } : {}),
  };
}
