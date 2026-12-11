// Pure posting rules of issues, transfers, adjustments and stock counts (P6-05,
// 08-MODULES/purchase-inventory.md "Inventory"). Values come from the stock ledger (weighted
// average, valuation.ts); these only turn them into differences and journal lines.
//   - Issue to a project: Dr project WIP (the project's cost centre) / Cr inventory (the
//     warehouse's cost centre).
//   - Transfer: Dr inventory (to) / Cr inventory (from) — nothing when both places are on the
//     same cost centre (the inventory account is kept per cost centre, so nothing moved in it).
//   - Adjustment and stock count: stock in and out netted against the stock adjustment account
//     on the warehouse's cost centre — a net shortage is a debit to it, a net excess a credit.
import { Decimal } from '@nexus/contracts';

type Num = string | number | Decimal;

export interface JournalLine {
  accountId: string;
  costCenterId?: string | null;
  debit?: string;
  credit?: string;
  narration?: string | null;
}

const m2 = (v: Num) => new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
const money = (v: Num) => m2(v).toFixed(2);
const q4 = (v: Num) => new Decimal(v).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);

/** Counted − what the system held (base unit, 4 dp); null while not counted. */
export function countDifference(systemQty: Num | null, countedQty: Num | null): string | null {
  if (countedQty === null || countedQty === '') return null;
  return q4(new Decimal(countedQty).sub(systemQty ?? 0));
}

/** Sums of values (2 dp). */
export function total(values: readonly Num[]): string {
  return money(values.reduce<Decimal>((s, v) => s.add(v), new Decimal(0)));
}

/** Dr project WIP on the project / Cr inventory on the warehouse's cost centre. */
export function issueJournal(input: {
  accounts: { stock: string; wip: string };
  warehouseCostCenterId: string;
  projectCostCenterId: string;
  value: Num;
  narration: string;
}): JournalLine[] {
  const v = m2(input.value);
  if (v.lte(0)) return [];
  const { accounts, narration } = input;
  return [
    {
      accountId: accounts.wip,
      costCenterId: input.projectCostCenterId,
      debit: v.toFixed(2),
      narration,
    },
    {
      accountId: accounts.stock,
      costCenterId: input.warehouseCostCenterId,
      credit: v.toFixed(2),
      narration,
    },
  ];
}

/** Dr inventory (to) / Cr inventory (from); nothing on the same cost centre. */
export function transferJournal(input: {
  stockAccount: string;
  fromCostCenterId: string;
  toCostCenterId: string;
  value: Num;
  narration: string;
}): JournalLine[] {
  const v = m2(input.value);
  if (v.lte(0) || input.fromCostCenterId === input.toCostCenterId) return [];
  return [
    {
      accountId: input.stockAccount,
      costCenterId: input.toCostCenterId,
      debit: v.toFixed(2),
      narration: input.narration,
    },
    {
      accountId: input.stockAccount,
      costCenterId: input.fromCostCenterId,
      credit: v.toFixed(2),
      narration: input.narration,
    },
  ];
}

/**
 * Stock in (`valueIn`) and out (`valueOut`) netted against the adjustment account, both on the
 * warehouse's cost centre: net out → Dr adjustment / Cr inventory; net in → the reverse.
 */
export function adjustmentJournal(input: {
  accounts: { stock: string; adjustment: string };
  costCenterId: string;
  valueIn: Num;
  valueOut: Num;
  narration: string;
}): JournalLine[] {
  const net = m2(input.valueIn).sub(m2(input.valueOut));
  if (net.isZero()) return [];
  const amount = net.abs().toFixed(2);
  const { accounts, costCenterId, narration } = input;
  const stock = { accountId: accounts.stock, costCenterId, narration };
  const adjustment = { accountId: accounts.adjustment, costCenterId, narration };
  return net.gt(0)
    ? [
        { ...stock, debit: amount },
        { ...adjustment, credit: amount },
      ]
    : [
        { ...adjustment, debit: amount },
        { ...stock, credit: amount },
      ];
}
