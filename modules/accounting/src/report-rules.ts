// Pure rules of the accounting reports and period-end work (P4-07, P4-08): trial balance with
// group roll-ups, profit & loss, balance sheet, indirect cash flow, FIFO aging, budget spread and
// budget check, monthly depreciation and the year-end closing lines. Exact decimals only
// (AGENTS rule 5). The service feeds them sums from the ledger; tests feed them by hand.
import { Decimal, toMoneyString } from '@nexus/contracts';

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';
export type CashFlowClass = 'operating' | 'investing' | 'financing';

export interface ReportAccount {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  accountType: AccountType;
  parentId: string | null;
  isGroup: boolean;
  cashBank: 'none' | 'cash' | 'bank';
  cashFlow: CashFlowClass;
}

/** Ledger sums of one account: net debit before the range, debits and credits inside it. */
export interface AccountSums {
  opening: string;
  debit: string;
  credit: string;
}

const D = (v: string | Decimal | null | undefined) => new Decimal(v ?? 0);
const m = (v: Decimal) => toMoneyString(v);

/** Debit-natured accounts show debit − credit; the others credit − debit. */
export const debitNature = (t: AccountType) => t === 'asset' || t === 'expense';

interface Tree {
  byId: Map<string, ReportAccount>;
  children: Map<string | null, ReportAccount[]>;
}

function tree(accounts: readonly ReportAccount[]): Tree {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const children = new Map<string | null, ReportAccount[]>();
  for (const a of [...accounts].sort((x, y) => x.code.localeCompare(y.code))) {
    const parent = a.parentId && byId.has(a.parentId) ? a.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), a]);
  }
  return { byId, children };
}

// ---------------------------------------------------------------- trial balance

export interface TrialBalanceRow {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  accountType: AccountType;
  isGroup: boolean;
  depth: number;
  openingDebit: string;
  openingCredit: string;
  debit: string;
  credit: string;
  closingDebit: string;
  closingCredit: string;
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totals: Omit<
    TrialBalanceRow,
    'id' | 'code' | 'name' | 'nameBn' | 'accountType' | 'isGroup' | 'depth'
  >;
}

const split = (net: Decimal) => ({
  dr: net.gt(0) ? net : new Decimal(0),
  cr: net.lt(0) ? net.negated() : new Decimal(0),
});

/**
 * Opening / movement / closing per account, groups summing their children. `groupsOnly` keeps
 * group rows (and top-level ledger accounts); `showZero` keeps accounts without any amount.
 * Totals add ledger accounts only, so they balance whatever is shown.
 */
export function trialBalance(
  accounts: readonly ReportAccount[],
  sums: ReadonlyMap<string, AccountSums>,
  options: { showZero?: boolean; groupsOnly?: boolean } = {},
): TrialBalance {
  const t = tree(accounts);
  const rows: TrialBalanceRow[] = [];
  const totals = {
    opening: new Decimal(0),
    openingDr: new Decimal(0),
    openingCr: new Decimal(0),
    debit: new Decimal(0),
    credit: new Decimal(0),
    closingDr: new Decimal(0),
    closingCr: new Decimal(0),
  };
  const walk = (a: ReportAccount, depth: number) => {
    const start = rows.length;
    let opening = new Decimal(0);
    let debit = new Decimal(0);
    let credit = new Decimal(0);
    rows.push(null as unknown as TrialBalanceRow); // placeholder, filled below
    if (a.isGroup) {
      for (const c of t.children.get(a.id) ?? []) {
        const s = walk(c, depth + 1);
        opening = opening.plus(s.opening);
        debit = debit.plus(s.debit);
        credit = credit.plus(s.credit);
      }
    } else {
      const s = sums.get(a.id);
      opening = D(s?.opening);
      debit = D(s?.debit);
      credit = D(s?.credit);
      const o = split(opening);
      const c = split(opening.plus(debit).minus(credit));
      totals.openingDr = totals.openingDr.plus(o.dr);
      totals.openingCr = totals.openingCr.plus(o.cr);
      totals.debit = totals.debit.plus(debit);
      totals.credit = totals.credit.plus(credit);
      totals.closingDr = totals.closingDr.plus(c.dr);
      totals.closingCr = totals.closingCr.plus(c.cr);
    }
    const o = split(opening);
    const c = split(opening.plus(debit).minus(credit));
    const empty = opening.isZero() && debit.isZero() && credit.isZero();
    const hide = (!options.showZero && empty) || (options.groupsOnly && !a.isGroup && depth > 0);
    if (hide) rows.splice(start, 1);
    else
      rows[start] = {
        id: a.id,
        code: a.code,
        name: a.name,
        nameBn: a.nameBn,
        accountType: a.accountType,
        isGroup: a.isGroup,
        depth,
        openingDebit: m(o.dr),
        openingCredit: m(o.cr),
        debit: m(debit),
        credit: m(credit),
        closingDebit: m(c.dr),
        closingCredit: m(c.cr),
      };
    if (options.groupsOnly && a.isGroup && !hide) {
      // Children of a shown group stay only when they are groups themselves.
      for (let i = rows.length - 1; i > start; i--) if (!rows[i]!.isGroup) rows.splice(i, 1);
    }
    return { opening, debit, credit };
  };
  for (const a of t.children.get(null) ?? []) walk(a, 0);
  return {
    rows,
    totals: {
      openingDebit: m(totals.openingDr),
      openingCredit: m(totals.openingCr),
      debit: m(totals.debit),
      credit: m(totals.credit),
      closingDebit: m(totals.closingDr),
      closingCredit: m(totals.closingCr),
    },
  };
}

// ---------------------------------------------------------------- statements

export interface StatementRow {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  isGroup: boolean;
  depth: number;
  /** In the account's natural sign (income/liability/equity credit-positive). */
  amount: string;
}

/**
 * The tree of accounts of `types` with natural-sign amounts from `net` (debit − credit per
 * ledger account); groups sum their children; zero rows dropped unless `showZero`.
 */
export function statementSection(
  accounts: readonly ReportAccount[],
  net: ReadonlyMap<string, string>,
  types: readonly AccountType[],
  options: { showZero?: boolean } = {},
): { rows: StatementRow[]; total: string } {
  const t = tree(accounts.filter((a) => types.includes(a.accountType)));
  const rows: StatementRow[] = [];
  const walk = (a: ReportAccount, depth: number): Decimal => {
    const at = rows.length;
    rows.push(null as unknown as StatementRow);
    let amount = new Decimal(0);
    if (a.isGroup)
      for (const c of t.children.get(a.id) ?? []) amount = amount.plus(walk(c, depth + 1));
    else {
      const n = D(net.get(a.id));
      amount = debitNature(a.accountType) ? n : n.negated();
    }
    if (amount.isZero() && !options.showZero) rows.splice(at, 1);
    else
      rows[at] = {
        id: a.id,
        code: a.code,
        name: a.name,
        nameBn: a.nameBn,
        isGroup: a.isGroup,
        depth,
        amount: m(amount),
      };
    return amount;
  };
  let total = new Decimal(0);
  for (const a of t.children.get(null) ?? []) total = total.plus(walk(a, 0));
  return { rows, total: m(total) };
}

export function profitAndLoss(
  accounts: readonly ReportAccount[],
  net: ReadonlyMap<string, string>,
  options: { showZero?: boolean } = {},
) {
  const income = statementSection(accounts, net, ['income'], options);
  const expense = statementSection(accounts, net, ['expense'], options);
  return {
    income,
    expense,
    netProfit: m(D(income.total).minus(expense.total)),
  };
}

/**
 * Balance sheet as of a day: `net` = all-time net debit per account up to that day. Income and
 * expense not yet closed into retained earnings show as "profit for the period" under equity.
 */
export function balanceSheet(
  accounts: readonly ReportAccount[],
  net: ReadonlyMap<string, string>,
  options: { showZero?: boolean } = {},
) {
  const assets = statementSection(accounts, net, ['asset'], options);
  const liabilities = statementSection(accounts, net, ['liability'], options);
  const equity = statementSection(accounts, net, ['equity'], options);
  const pl = profitAndLoss(accounts, net);
  const equityTotal = D(equity.total).plus(pl.netProfit);
  const liabilitiesAndEquity = D(liabilities.total).plus(equityTotal);
  return {
    assets,
    liabilities,
    equity,
    unclosedProfit: pl.netProfit,
    totalEquity: m(equityTotal),
    totalLiabilitiesAndEquity: m(liabilitiesAndEquity),
    /** Assets − (liabilities + equity): zero for balanced books. */
    difference: m(D(assets.total).minus(liabilitiesAndEquity)),
  };
}

export interface CashFlowItem {
  accountId: string;
  code: string;
  name: string;
  nameBn: string | null;
  amount: string;
}

/**
 * Indirect cash flow. `movement` = net debit change per account inside the range (opening
 * balances and year-end closing excluded). Operating = net profit + the change of every non-cash
 * balance-sheet account classed operating (an asset that grows uses cash, a liability that grows
 * brings it); investing and financing likewise. Net change = closing cash − opening cash by the
 * double-entry identity; `difference` shows any gap.
 */
export function cashFlow(
  accounts: readonly ReportAccount[],
  movement: ReadonlyMap<string, string>,
  cash: { opening: string; closing: string },
) {
  const pl = profitAndLoss(accounts, movement);
  const sections: Record<CashFlowClass, CashFlowItem[]> = {
    operating: [],
    investing: [],
    financing: [],
  };
  for (const a of [...accounts].sort((x, y) => x.code.localeCompare(y.code))) {
    if (a.isGroup || a.cashBank !== 'none') continue;
    if (a.accountType === 'income' || a.accountType === 'expense') continue;
    const n = D(movement.get(a.id));
    if (n.isZero()) continue;
    sections[a.cashFlow].push({
      accountId: a.id,
      code: a.code,
      name: a.name,
      nameBn: a.nameBn,
      amount: m(n.negated()),
    });
  }
  const sum = (items: CashFlowItem[]) => items.reduce((s, i) => s.plus(i.amount), new Decimal(0));
  const operating = D(pl.netProfit).plus(sum(sections.operating));
  const investing = sum(sections.investing);
  const financing = sum(sections.financing);
  const netChange = operating.plus(investing).plus(financing);
  return {
    netProfit: pl.netProfit,
    operating: { items: sections.operating, total: m(operating) },
    investing: { items: sections.investing, total: m(investing) },
    financing: { items: sections.financing, total: m(financing) },
    netChange: m(netChange),
    openingCash: m(D(cash.opening)),
    closingCash: m(D(cash.closing)),
    difference: m(D(cash.closing).minus(cash.opening).minus(netChange)),
  };
}

// ---------------------------------------------------------------- aging

export interface AgingEntry {
  date: string;
  debit: string;
  credit: string;
}

export const AGING_BUCKETS = ['0_30', '31_60', '61_90', '90_plus'] as const;

const days = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/**
 * FIFO aging of one party: for receivables debits open items and credits settle the oldest
 * first (payables the other way round). What is left is aged by its date against `asOf`; a
 * settlement larger than the open items is `unapplied` (an advance), shown negative.
 */
export function fifoAging(
  entries: readonly AgingEntry[],
  asOf: string,
  nature: 'receivable' | 'payable',
) {
  const open: { date: string; amount: Decimal }[] = [];
  let unapplied = new Decimal(0);
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  for (const e of sorted) {
    const raise = nature === 'receivable' ? D(e.debit).minus(e.credit) : D(e.credit).minus(e.debit);
    if (raise.gt(0)) {
      let left = raise;
      if (unapplied.gt(0)) {
        const take = Decimal.min(unapplied, left);
        unapplied = unapplied.minus(take);
        left = left.minus(take);
      }
      if (left.gt(0)) open.push({ date: e.date, amount: left });
    } else if (raise.lt(0)) {
      let settle = raise.negated();
      while (settle.gt(0) && open.length) {
        const item = open[0]!;
        const take = Decimal.min(item.amount, settle);
        item.amount = item.amount.minus(take);
        settle = settle.minus(take);
        if (item.amount.isZero()) open.shift();
      }
      unapplied = unapplied.plus(settle);
    }
  }
  const buckets = {
    '0_30': new Decimal(0),
    '31_60': new Decimal(0),
    '61_90': new Decimal(0),
    '90_plus': new Decimal(0),
  };
  for (const item of open) {
    const age = days(item.date, asOf);
    const key = age <= 30 ? '0_30' : age <= 60 ? '31_60' : age <= 90 ? '61_90' : '90_plus';
    buckets[key] = buckets[key].plus(item.amount);
  }
  const total = open.reduce((s, i) => s.plus(i.amount), new Decimal(0)).minus(unapplied);
  return {
    total: m(total),
    buckets: Object.fromEntries(AGING_BUCKETS.map((k) => [k, m(buckets[k])])) as Record<
      (typeof AGING_BUCKETS)[number],
      string
    >,
    unapplied: m(unapplied.negated()),
    oldest: open[0]?.date ?? null,
  };
}

// ---------------------------------------------------------------- budgets

export const MONTH_KEYS = [
  'm01',
  'm02',
  'm03',
  'm04',
  'm05',
  'm06',
  'm07',
  'm08',
  'm09',
  'm10',
  'm11',
  'm12',
] as const;
export type MonthKey = (typeof MONTH_KEYS)[number];

/**
 * A budget line's months: given months (empty = 0) make the annual total; with no month given
 * the annual amount is spread evenly, the rounding remainder in the last month.
 */
export function spreadBudget(
  annual: string | null | undefined,
  months: Partial<Record<MonthKey, string | null | undefined>>,
): { annual: string; months: Record<MonthKey, string> } {
  const given = MONTH_KEYS.some(
    (k) => months[k] !== null && months[k] !== undefined && months[k] !== '',
  );
  if (given) {
    const out = Object.fromEntries(MONTH_KEYS.map((k) => [k, m(D(months[k] || '0'))])) as Record<
      MonthKey,
      string
    >;
    return { annual: m(MONTH_KEYS.reduce((s, k) => s.plus(out[k]), new Decimal(0))), months: out };
  }
  const total = D(annual || '0');
  const each = total.dividedBy(12).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  const out = Object.fromEntries(MONTH_KEYS.map((k) => [k, m(each)])) as Record<MonthKey, string>;
  out.m12 = m(total.minus(each.times(11)));
  return { annual: m(total), months: out };
}

export interface BudgetExceeded {
  accountId: string;
  costCenterId: string | null;
  budget: string;
  actual: string;
  /** This voucher's amount on the budgeted account (cost centre). */
  voucher: string;
  over: string;
}

/**
 * Lines of a voucher against the approved annual budget: for each budgeted account (and cost
 * centre when the budget line has one; a line without cost centre covers the whole account),
 * actual + this voucher may not exceed the budget.
 */
export function checkBudget(
  budgetLines: readonly { accountId: string; costCenterId: string | null; annual: string }[],
  actual: (accountId: string, costCenterId: string | null) => string,
  voucher: readonly {
    accountId: string;
    costCenterId?: string | null | undefined;
    debit?: string | null | undefined;
    credit?: string | null | undefined;
  }[],
): BudgetExceeded[] {
  const out: BudgetExceeded[] = [];
  for (const b of budgetLines) {
    const mine = voucher
      .filter(
        (l) =>
          l.accountId === b.accountId &&
          (b.costCenterId === null || l.costCenterId === b.costCenterId),
      )
      .reduce((s, l) => s.plus(D(l.debit || '0')).minus(D(l.credit || '0')), new Decimal(0));
    if (!mine.gt(0)) continue;
    const used = D(actual(b.accountId, b.costCenterId)).plus(mine);
    if (used.gt(b.annual)) {
      out.push({
        accountId: b.accountId,
        costCenterId: b.costCenterId,
        budget: m(D(b.annual)),
        actual: m(D(actual(b.accountId, b.costCenterId))),
        voucher: m(mine),
        over: m(used.minus(b.annual)),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- depreciation

export interface DepreciableAsset {
  method: 'straight_line' | 'reducing_balance';
  cost: string;
  salvageValue: string;
  usefulLifeMonths: number | null;
  ratePercent: string | null;
  /** Opening + posted depreciation so far. */
  accumulated: string;
  depreciateFrom: string;
  /** Last month end already depreciated. */
  depreciatedTo: string | null;
  status: 'active' | 'fully_depreciated' | 'disposed';
}

export const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
export function monthEnd(month: string): string {
  const [y, mo] = month.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return `${month.slice(0, 7)}-${String(last).padStart(2, '0')}`;
}
export function addMonths(month: string, n: number): string {
  const [y, mo] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, mo - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/**
 * One month's depreciation (`month` = `YYYY-MM-01`): straight line = (cost − salvage) / life;
 * reducing balance = (cost − accumulated) × rate / 12. Never below salvage; zero before the
 * start month, for a month already done, and for assets no longer active.
 */
export function monthlyDepreciation(a: DepreciableAsset, month: string): string {
  if (a.status !== 'active') return '0.00';
  if (month < monthStart(a.depreciateFrom)) return '0.00';
  if (a.depreciatedTo && month <= a.depreciatedTo) return '0.00';
  const remaining = D(a.cost).minus(a.salvageValue).minus(a.accumulated);
  if (!remaining.gt(0)) return '0.00';
  let amount: Decimal;
  if (a.method === 'straight_line') {
    if (!a.usefulLifeMonths || a.usefulLifeMonths <= 0) return '0.00';
    amount = D(a.cost).minus(a.salvageValue).dividedBy(a.usefulLifeMonths);
  } else {
    if (!a.ratePercent) return '0.00';
    amount = D(a.cost).minus(a.accumulated).times(a.ratePercent).dividedBy(1200);
  }
  amount = amount.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  // The last month takes what is left (no cent lost to rounding).
  if (amount.gt(remaining) || remaining.minus(amount).lt(0.01)) amount = remaining;
  return m(amount);
}

// ---------------------------------------------------------------- year-end close

/**
 * The closing voucher's lines: every income and expense balance (per account and cost centre,
 * so accounts that need a cost centre close with theirs) brought to zero, and the net profit to
 * retained earnings (a loss debits it). `balances` = net debit up to the year end.
 */
export function closingLines(
  accounts: readonly ReportAccount[],
  balances: readonly { accountId: string; costCenterId: string | null; net: string }[],
  retainedEarningsId: string,
) {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const code = (id: string) => byId.get(id)?.code ?? '';
  const lines: { accountId: string; costCenterId: string | null; debit: string; credit: string }[] =
    [];
  let profit = new Decimal(0);
  const sorted = [...balances].sort(
    (x, y) =>
      code(x.accountId).localeCompare(code(y.accountId)) ||
      (x.costCenterId ?? '').localeCompare(y.costCenterId ?? ''),
  );
  for (const b of sorted) {
    const a = byId.get(b.accountId);
    if (!a || a.isGroup || (a.accountType !== 'income' && a.accountType !== 'expense')) continue;
    const n = D(b.net);
    if (n.isZero()) continue;
    profit = profit.minus(n);
    lines.push(
      n.gt(0)
        ? { accountId: a.id, costCenterId: b.costCenterId, debit: '0.00', credit: m(n) }
        : { accountId: a.id, costCenterId: b.costCenterId, debit: m(n.negated()), credit: '0.00' },
    );
  }
  if (!profit.isZero())
    lines.push(
      profit.gt(0)
        ? { accountId: retainedEarningsId, costCenterId: null, debit: '0.00', credit: m(profit) }
        : {
            accountId: retainedEarningsId,
            costCenterId: null,
            debit: m(profit.negated()),
            credit: '0.00',
          },
    );
  return { lines, netProfit: m(profit) };
}
