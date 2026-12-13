// Pure work order arithmetic (P6-06, 08-MODULES/purchase-inventory.md "Work orders"), all in
// decimal.js (AGENTS §3 rule 5):
//   - a BOQ line's amount: qty × rate, rounded to the paisa;
//   - a running bill line: the contractor's measured quantity to date (cumulative) against what
//     earlier bills took (previous); this bill's amount is the cumulative value less the previous
//     value, each rounded to the paisa — so a line's bills add up to cumulative × rate exactly;
//     no more than the BOQ quantity plus the overrun allowance; never below what was billed;
//   - deductions of a running bill: retention %, security money % and VDS / TDS % of the gross,
//     then the advance recovery % — no more than the advance still outstanding and never more
//     than what is left, so the net payable is never negative;
//   - the vouchers of a contractor advance, a running bill and releasing what a work order held.
import { Decimal } from '@nexus/contracts';

import { type JournalLine, merged } from './rules.js';

type Num = string | number | Decimal;

const m2 = (v: Decimal) => v.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const pctOf = (v: Decimal, pct: Num) => m2(v.mul(pct).div(100));

/** qty × rate of a BOQ line. */
export function boqAmount(qty: Num, rate: Num): string {
  return m2(new Decimal(qty).mul(rate)).toFixed(2);
}

export interface MeasuredLine {
  /** cumulative − previous. */
  thisQty: string;
  /** Value of the cumulative quantity less the value of the previous one. */
  amount: string;
  /** The most that may be measured: BOQ quantity plus the overrun allowance. */
  limit: string;
  /** Measured beyond the limit. */
  over: boolean;
  /** Measured below what earlier bills took. */
  below: boolean;
}

/** A running bill line from the quantity measured to date. */
export function measuredLine(input: {
  boqQty: Num;
  rate: Num;
  previousQty: Num;
  cumulativeQty: Num;
  overrunPct?: Num;
}): MeasuredLine {
  const cumulative = new Decimal(input.cumulativeQty);
  const previous = new Decimal(input.previousQty);
  const limit = new Decimal(input.boqQty)
    .mul(new Decimal(100).add(input.overrunPct ?? 0))
    .div(100)
    .toDecimalPlaces(4, Decimal.ROUND_DOWN);
  const value = (q: Decimal) => m2(q.mul(input.rate));
  return {
    thisQty: cumulative.sub(previous).toFixed(4),
    amount: value(cumulative).sub(value(previous)).toFixed(2),
    limit: limit.toFixed(4),
    over: cumulative.gt(limit),
    below: cumulative.lt(previous),
  };
}

export interface Deductions {
  retention: string;
  security: string;
  advanceRecovery: string;
  vds: string;
  tds: string;
  /** gross − every deduction. */
  net: string;
  /** Retention, security, VDS and TDS alone exceed the gross. */
  overGross: boolean;
}

/**
 * Deductions of a running bill. The advance recovery is the smallest of its % of the gross, the
 * advance still outstanding on the work order, and what is left after the other deductions.
 */
export function runningBillDeductions(input: {
  gross: Num;
  retentionPct: Num;
  securityPct: Num;
  advanceRecoveryPct: Num;
  advanceOutstanding: Num;
  vdsPct: Num;
  tdsPct: Num;
}): Deductions {
  const gross = new Decimal(input.gross);
  const retention = pctOf(gross, input.retentionPct);
  const security = pctOf(gross, input.securityPct);
  const vds = pctOf(gross, input.vdsPct);
  const tds = pctOf(gross, input.tdsPct);
  const left = gross.sub(retention).sub(security).sub(vds).sub(tds);
  const recovery = Decimal.max(
    Decimal.min(
      pctOf(gross, input.advanceRecoveryPct),
      Decimal.max(new Decimal(input.advanceOutstanding), 0),
      left,
    ),
    0,
  );
  return {
    retention: retention.toFixed(2),
    security: security.toFixed(2),
    advanceRecovery: recovery.toFixed(2),
    vds: vds.toFixed(2),
    tds: tds.toFixed(2),
    net: left.sub(recovery).toFixed(2),
    overGross: left.lt(0),
  };
}

export interface ContractorAccounts {
  /** Project work in progress (the work order's cost centre). */
  wip: string;
  retention: string;
  security: string;
  advance: string;
  vds: string;
  tds: string;
  payable: string;
}

/**
 * Running bill: Dr work in progress (cost centre) for the gross; Cr retention, security money,
 * the advance recovered, VDS and TDS payable and the contractor's payable for the net — every
 * credit on the contractor's ledger.
 */
export function runningBillJournal(input: {
  accounts: ContractorAccounts;
  contractorId: string;
  costCenterId: string;
  narration: string;
  gross: Num;
  deductions: Pick<
    Deductions,
    'retention' | 'security' | 'advanceRecovery' | 'vds' | 'tds' | 'net'
  >;
}): JournalLine[] {
  const { accounts: a, contractorId: partyId, narration, deductions: d } = input;
  const credit = (accountId: string, amount: string): JournalLine => ({
    accountId,
    partyId,
    credit: amount,
    narration,
  });
  return merged([
    {
      accountId: a.wip,
      costCenterId: input.costCenterId,
      debit: new Decimal(input.gross).toFixed(2),
      narration,
    },
    credit(a.retention, d.retention),
    credit(a.security, d.security),
    credit(a.advance, d.advanceRecovery),
    credit(a.vds, d.vds),
    credit(a.tds, d.tds),
    credit(a.payable, d.net),
  ]);
}

/** Advance paid to a contractor: Dr advance to contractors (contractor) / Cr cash or bank. */
export function advanceJournal(input: {
  advanceAccountId: string;
  payFromAccountId: string;
  contractorId: string;
  amount: Num;
  narration: string;
}): JournalLine[] {
  const amount = new Decimal(input.amount).toFixed(2);
  return [
    {
      accountId: input.advanceAccountId,
      partyId: input.contractorId,
      debit: amount,
      narration: input.narration,
    },
    { accountId: input.payFromAccountId, credit: amount, narration: input.narration },
  ];
}

/**
 * Releasing what a work order held: Dr retention and security money; Cr the advance still
 * outstanding first (no more than is released), the rest to the contractor's payable.
 */
export function releaseJournal(input: {
  accounts: Pick<ContractorAccounts, 'retention' | 'security' | 'advance' | 'payable'>;
  contractorId: string;
  retention: Num;
  security: Num;
  advanceOutstanding: Num;
  narration: string;
}): { lines: JournalLine[]; recovered: string; payable: string } {
  const { accounts: a, contractorId: partyId, narration } = input;
  const released = new Decimal(input.retention).add(input.security);
  const recovered = Decimal.max(Decimal.min(new Decimal(input.advanceOutstanding), released), 0);
  const payable = released.sub(recovered);
  const lines = merged([
    { accountId: a.retention, partyId, debit: new Decimal(input.retention).toFixed(2), narration },
    { accountId: a.security, partyId, debit: new Decimal(input.security).toFixed(2), narration },
    { accountId: a.advance, partyId, credit: recovered.toFixed(2), narration },
    { accountId: a.payable, partyId, credit: payable.toFixed(2), narration },
  ]);
  return { lines, recovered: recovered.toFixed(2), payable: payable.toFixed(2) };
}
