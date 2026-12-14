// Accounting reports (08-MODULES/accounting.md §5, P4-07): ledgers (general, party, cash and
// bank books), day book, trial balance, profit & loss, balance sheet, cash flow, aging, cost
// centre P&L and budget vs actual. Everything is read from the immutable ledger in base currency
// (`base_debit`/`base_credit`) inside the caller's transaction (tenant + company set); the
// statement maths is the pure `report-rules.ts`. CSV export flattens any report (`reportCsv`).
import {
  type AccountingReport,
  type AccountingReportKey,
  AppError,
  Decimal,
  todayIn,
  toMoneyString,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';

import {
  type AccountSums,
  balanceSheet,
  cashFlow,
  debitNature,
  fifoAging,
  MONTH_KEYS,
  profitAndLoss,
  type ReportAccount,
  trialBalance,
} from './report-rules.js';
import {
  accAccounts,
  accBudgetLines,
  accBudgets,
  accFiscalYears,
  accLedgerDaily as ld,
  accLedgerEntries as le,
  coreCostCenters,
  coreParties,
} from './schema.js';

/** Source of the year-end closing voucher (excluded from P&L, cash flow and budgets). */
export const YEAR_END_SOURCE = 'acc.year_end';
/** Rows a ledger or day book returns at most (the UI asks to narrow the dates beyond). */
export const REPORT_ROW_LIMIT = 5000;

export interface ReportParams {
  from?: string | undefined;
  to?: string | undefined;
  asOf?: string | undefined;
  accountId?: string | undefined;
  partyId?: string | undefined;
  costCenterId?: string | undefined;
  nature?: 'receivable' | 'payable' | undefined;
  fiscalYearId?: string | undefined;
  showZero?: boolean | undefined;
  groupsOnly?: boolean | undefined;
}

type Account = ReportAccount & { control: string };

const D = (v: string | null | undefined) => new Decimal(v ?? 0);
const m = (v: Decimal) => toMoneyString(v);
const invalid = (path: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code: 'invalid', message }] });

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

const notClosing = or(isNull(le.sourceEntity), ne(le.sourceEntity, YEAR_END_SOURCE))!;

export class ReportService {
  constructor(private readonly deps: { today?: () => string } = {}) {}

  private today() {
    return this.deps.today?.() ?? todayIn();
  }

  // ---------------------------------------------------------------- shared reads

  async accounts(repo: RepoContext): Promise<Account[]> {
    const rows = await repo.tx
      .select()
      .from(accAccounts)
      .where(and(eq(accAccounts.companyId, companyOf(repo)), isNull(accAccounts.deletedAt)))
      .orderBy(asc(accAccounts.code));
    return rows.map((a) => ({
      id: a.id,
      code: a.code,
      name: a.name,
      nameBn: a.nameBn,
      accountType: a.accountType as Account['accountType'],
      parentId: a.parentId,
      isGroup: a.isGroup,
      cashBank: a.cashBank as Account['cashBank'],
      cashFlow: a.cashFlow as Account['cashFlow'],
      control: a.control,
    }));
  }

  /** The fiscal year containing `date` (or by id). */
  async fiscalYear(repo: RepoContext, by: { date?: string; id?: string }) {
    const [fy] = await repo.tx
      .select()
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, companyOf(repo)),
          isNull(accFiscalYears.deletedAt),
          ...(by.id
            ? [eq(accFiscalYears.id, by.id)]
            : [lte(accFiscalYears.startDate, by.date!), gte(accFiscalYears.endDate, by.date!)]),
        ),
      )
      .limit(1);
    if (by.id && !fy) throw new AppError('NOT_FOUND', 'Fiscal year not found');
    return fy ?? null;
  }

  /** From/to of a period report: a fiscal year, or from the start of the year containing `to`. */
  async range(repo: RepoContext, p: ReportParams) {
    if (p.fiscalYearId) {
      const fy = (await this.fiscalYear(repo, { id: p.fiscalYearId }))!;
      return { from: p.from ?? fy.startDate, to: p.to ?? fy.endDate };
    }
    const to = p.to ?? p.asOf ?? this.today();
    const from =
      p.from ?? (await this.fiscalYear(repo, { date: to }))?.startDate ?? `${to.slice(0, 4)}-01-01`;
    if (from > to) throw invalid('from', 'The start date is after the end date');
    return { from, to };
  }

  /**
   * Ledger sums per account: net before `from` (`opening`), debits and credits from `from` to
   * `to`. Without `from` everything up to `to` is movement. Read from the daily totals
   * (`acc_ledger_daily`, P9-09), which hold exactly the ledger's sums per day.
   */
  async sums(
    repo: RepoContext,
    range: { from?: string | null; to: string },
    options: { excludeClosing?: boolean; costCenterId?: string | undefined } = {},
  ): Promise<Map<string, AccountSums>> {
    const from = range.from ?? null;
    const rows = await repo.tx
      .select({
        accountId: ld.accountId,
        opening: from
          ? sql<string>`coalesce(sum(case when ${ld.postingDate} < ${from} then ${ld.baseDebit} - ${ld.baseCredit} else 0 end), 0)::text`
          : sql<string>`'0'`,
        debit: from
          ? sql<string>`coalesce(sum(case when ${ld.postingDate} >= ${from} then ${ld.baseDebit} else 0 end), 0)::text`
          : sql<string>`coalesce(sum(${ld.baseDebit}), 0)::text`,
        credit: from
          ? sql<string>`coalesce(sum(case when ${ld.postingDate} >= ${from} then ${ld.baseCredit} else 0 end), 0)::text`
          : sql<string>`coalesce(sum(${ld.baseCredit}), 0)::text`,
      })
      .from(ld)
      .where(
        and(
          eq(ld.companyId, companyOf(repo)),
          lte(ld.postingDate, range.to),
          ...(options.excludeClosing ? [eq(ld.yearEnd, false)] : []),
          ...(options.costCenterId ? [eq(ld.costCenterId, options.costCenterId)] : []),
        ),
      )
      .groupBy(ld.accountId);
    return new Map(rows.map((r) => [r.accountId, r]));
  }

  private static net(sums: ReadonlyMap<string, AccountSums>, withOpening: boolean) {
    const out = new Map<string, string>();
    for (const [id, s] of sums) {
      const n = (withOpening ? D(s.opening) : new Decimal(0)).plus(s.debit).minus(s.credit);
      out.set(id, m(n));
    }
    return out;
  }

  // ---------------------------------------------------------------- entry point

  async run(
    repo: RepoContext,
    key: AccountingReportKey,
    p: ReportParams,
  ): Promise<AccountingReport> {
    switch (key) {
      case 'general_ledger':
      case 'party_ledger':
      case 'cash_book':
      case 'bank_book':
        return this.ledger(repo, key, p);
      case 'day_book':
        return this.dayBook(repo, p);
      case 'trial_balance': {
        const { from, to } = await this.range(repo, p);
        const tb = trialBalance(await this.accounts(repo), await this.sums(repo, { from, to }), {
          showZero: p.showZero ?? false,
          groupsOnly: p.groupsOnly ?? false,
        });
        return { report: 'trial_balance', from, to, ...tb };
      }
      case 'profit_loss': {
        const { from, to } = await this.range(repo, p);
        const sums = await this.sums(
          repo,
          { from, to },
          { excludeClosing: true, costCenterId: p.costCenterId },
        );
        const pl = profitAndLoss(await this.accounts(repo), ReportService.net(sums, false), {
          showZero: p.showZero ?? false,
        });
        return { report: 'profit_loss', from, to, ...pl };
      }
      case 'balance_sheet': {
        const asOf = p.asOf ?? p.to ?? this.today();
        const sums = await this.sums(repo, { to: asOf });
        const bs = balanceSheet(await this.accounts(repo), ReportService.net(sums, true), {
          showZero: p.showZero ?? false,
        });
        return { report: 'balance_sheet', asOf, ...bs };
      }
      case 'cash_flow':
        return this.cashFlow(repo, p);
      case 'aging':
        return this.aging(repo, p);
      case 'cost_center':
        return this.costCenter(repo, p);
      case 'budget_vs_actual':
        return this.budgetVsActual(repo, p);
    }
  }

  // ---------------------------------------------------------------- ledgers

  private async ledger(
    repo: RepoContext,
    key: 'general_ledger' | 'party_ledger' | 'cash_book' | 'bank_book',
    p: ReportParams,
  ): Promise<AccountingReport> {
    const { from, to } = await this.range(repo, p);
    const all = await this.accounts(repo);
    let accounts: Account[];
    let party: { id: string; name: string } | null = null;
    if (key === 'general_ledger') {
      if (!p.accountId) throw invalid('accountId', 'Choose an account');
      const root = all.find((a) => a.id === p.accountId);
      if (!root) throw new AppError('NOT_FOUND', 'Account not found');
      accounts = descendants(all, root);
    } else if (key === 'party_ledger') {
      if (!p.partyId) throw invalid('partyId', 'Choose a party');
      const [row] = await repo.tx
        .select({ id: coreParties.id, name: coreParties.name })
        .from(coreParties)
        .where(eq(coreParties.id, p.partyId));
      if (!row) throw new AppError('NOT_FOUND', 'Party not found');
      party = row;
      const root = p.accountId ? all.find((a) => a.id === p.accountId) : undefined;
      accounts = root ? descendants(all, root) : all.filter((a) => !a.isGroup);
    } else {
      const kind = key === 'cash_book' ? 'cash' : 'bank';
      accounts = all.filter(
        (a) => !a.isGroup && a.cashBank === kind && (!p.accountId || a.id === p.accountId),
      );
    }
    const ids = accounts.filter((a) => !a.isGroup).map((a) => a.id);
    const base = {
      report: key,
      from,
      to,
      accounts: accounts
        .filter((a) => !a.isGroup)
        .map((a) => ({ id: a.id, code: a.code, name: a.name, nameBn: a.nameBn })),
      party,
    };
    if (!ids.length) {
      return {
        ...base,
        opening: '0.00',
        rows: [],
        totals: { debit: '0.00', credit: '0.00' },
        closing: '0.00',
        truncated: false,
      };
    }
    const scope = and(
      eq(le.companyId, companyOf(repo)),
      inArray(le.accountId, ids),
      ...(party ? [eq(le.partyId, party.id)] : []),
      ...(p.costCenterId ? [eq(le.costCenterId, p.costCenterId)] : []),
    );
    // Opening balance: from the daily totals unless a party narrows it (P9-09) — an account's
    // whole history before `from` is otherwise every entry it ever had.
    const [open] = party
      ? await repo.tx
          .select({
            bal: sql<string>`coalesce(sum(${le.baseDebit} - ${le.baseCredit}), 0)::text`,
          })
          .from(le)
          .where(and(scope, lt(le.postingDate, from)))
      : await repo.tx
          .select({
            bal: sql<string>`coalesce(sum(${ld.baseDebit} - ${ld.baseCredit}), 0)::text`,
          })
          .from(ld)
          .where(
            and(
              eq(ld.companyId, companyOf(repo)),
              inArray(ld.accountId, ids),
              ...(p.costCenterId ? [eq(ld.costCenterId, p.costCenterId)] : []),
              lt(ld.postingDate, from),
            ),
          );
    const rows = await repo.tx
      .select({
        id: le.id,
        date: le.postingDate,
        docNo: le.docNo,
        voucherId: le.voucherId,
        voucherType: le.voucherType,
        partyId: le.partyId,
        narration: le.narration,
        debit: le.baseDebit,
        credit: le.baseCredit,
        accountCode: accAccounts.code,
        accountName: accAccounts.name,
        partyName: coreParties.name,
        costCenterName: coreCostCenters.name,
      })
      .from(le)
      .innerJoin(accAccounts, eq(accAccounts.id, le.accountId))
      .leftJoin(coreParties, eq(coreParties.id, le.partyId))
      .leftJoin(coreCostCenters, eq(coreCostCenters.id, le.costCenterId))
      .where(and(scope, gte(le.postingDate, from), lte(le.postingDate, to)))
      .orderBy(asc(le.postingDate), asc(le.docNo), asc(le.lineNo))
      .limit(REPORT_ROW_LIMIT + 1);
    const truncated = rows.length > REPORT_ROW_LIMIT;
    const shown = rows.slice(0, REPORT_ROW_LIMIT);
    // The other side of each voucher ("particulars").
    const voucherIds = [...new Set(shown.map((r) => r.voucherId))];
    const others = new Map<
      string,
      { id: string; accountId: string; partyId: string | null; name: string }[]
    >();
    for (let i = 0; i < voucherIds.length; i += 1000) {
      const chunk = voucherIds.slice(i, i + 1000);
      const lines = await repo.tx
        .select({
          id: le.id,
          voucherId: le.voucherId,
          accountId: le.accountId,
          partyId: le.partyId,
          name: accAccounts.name,
        })
        .from(le)
        .innerJoin(accAccounts, eq(accAccounts.id, le.accountId))
        .where(inArray(le.voucherId, chunk))
        .orderBy(asc(le.lineNo));
      for (const l of lines) others.set(l.voucherId, [...(others.get(l.voucherId) ?? []), l]);
    }
    const idSet = new Set(ids);
    let balance = D(open?.bal);
    let debit = new Decimal(0);
    let credit = new Decimal(0);
    const out = shown.map((r) => {
      balance = balance.plus(r.debit).minus(r.credit);
      debit = debit.plus(r.debit);
      credit = credit.plus(r.credit);
      const names = [
        ...new Set(
          (others.get(r.voucherId) ?? [])
            .filter((o) =>
              party
                ? o.id !== r.id && o.partyId !== party.id
                : o.id !== r.id && !idSet.has(o.accountId),
            )
            .map((o) => o.name),
        ),
      ];
      return {
        ledgerEntryId: r.id,
        date: r.date,
        docNo: r.docNo,
        voucherId: r.voucherId,
        voucherType: r.voucherType,
        accountCode: r.accountCode,
        accountName: r.accountName,
        particulars: names.length > 3 ? `${names.slice(0, 3).join(', ')} …` : names.join(', '),
        partyName: r.partyName,
        costCenterName: r.costCenterName,
        narration: r.narration,
        debit: m(D(r.debit)),
        credit: m(D(r.credit)),
        balance: m(balance),
      };
    });
    return {
      ...base,
      opening: m(D(open?.bal)),
      rows: out,
      totals: { debit: m(debit), credit: m(credit) },
      closing: m(D(open?.bal).plus(debit).minus(credit)),
      truncated,
    };
  }

  private async dayBook(repo: RepoContext, p: ReportParams): Promise<AccountingReport> {
    const to = p.to ?? this.today();
    const from = p.from ?? to;
    if (from > to) throw invalid('from', 'The start date is after the end date');
    const rows = await repo.tx
      .select({
        voucherId: le.voucherId,
        date: le.postingDate,
        docNo: le.docNo,
        voucherType: le.voucherType,
        narration: le.narration,
        accountCode: accAccounts.code,
        accountName: accAccounts.name,
        partyName: coreParties.name,
        debit: le.baseDebit,
        credit: le.baseCredit,
      })
      .from(le)
      .innerJoin(accAccounts, eq(accAccounts.id, le.accountId))
      .leftJoin(coreParties, eq(coreParties.id, le.partyId))
      .where(
        and(eq(le.companyId, companyOf(repo)), gte(le.postingDate, from), lte(le.postingDate, to)),
      )
      .orderBy(asc(le.postingDate), asc(le.docNo), asc(le.lineNo))
      .limit(REPORT_ROW_LIMIT * 4 + 1);
    const truncated = rows.length > REPORT_ROW_LIMIT * 4;
    const vouchers = new Map<
      string,
      {
        voucherId: string;
        date: string;
        docNo: string;
        voucherType: string;
        narration: string | null;
        lines: {
          accountCode: string;
          accountName: string;
          partyName: string | null;
          debit: string;
          credit: string;
        }[];
        total: Decimal;
      }
    >();
    let debit = new Decimal(0);
    let credit = new Decimal(0);
    for (const r of rows.slice(0, REPORT_ROW_LIMIT * 4)) {
      let v = vouchers.get(r.voucherId);
      if (!v) {
        v = {
          voucherId: r.voucherId,
          date: r.date,
          docNo: r.docNo,
          voucherType: r.voucherType,
          narration: r.narration,
          lines: [],
          total: new Decimal(0),
        };
        vouchers.set(r.voucherId, v);
      }
      v.lines.push({
        accountCode: r.accountCode,
        accountName: r.accountName,
        partyName: r.partyName,
        debit: m(D(r.debit)),
        credit: m(D(r.credit)),
      });
      v.total = v.total.plus(r.debit);
      debit = debit.plus(r.debit);
      credit = credit.plus(r.credit);
    }
    return {
      report: 'day_book',
      from,
      to,
      vouchers: [...vouchers.values()].map((v) => ({ ...v, total: m(v.total) })),
      totals: { debit: m(debit), credit: m(credit) },
      truncated,
    };
  }

  // ---------------------------------------------------------------- statements

  private async cashFlow(repo: RepoContext, p: ReportParams): Promise<AccountingReport> {
    const { from, to } = await this.range(repo, p);
    const accounts = await this.accounts(repo);
    const sums = await this.sums(repo, { from, to }, { excludeClosing: true });
    let opening = new Decimal(0);
    let closing = new Decimal(0);
    for (const a of accounts) {
      if (a.isGroup || a.cashBank === 'none') continue;
      const s = sums.get(a.id);
      if (!s) continue;
      opening = opening.plus(s.opening);
      closing = closing.plus(D(s.opening).plus(s.debit).minus(s.credit));
    }
    const cf = cashFlow(accounts, ReportService.net(sums, false), {
      opening: m(opening),
      closing: m(closing),
    });
    return { report: 'cash_flow', from, to, ...cf };
  }

  private async aging(repo: RepoContext, p: ReportParams): Promise<AccountingReport> {
    const asOf = p.asOf ?? p.to ?? this.today();
    const nature = p.nature ?? 'receivable';
    const control = (await this.accounts(repo)).filter(
      (a) => !a.isGroup && a.control === nature && (!p.accountId || a.id === p.accountId),
    );
    const empty = { '0_30': '0.00', '31_60': '0.00', '61_90': '0.00', '90_plus': '0.00' };
    if (!control.length)
      return {
        report: 'aging',
        asOf,
        nature,
        rows: [],
        totals: { total: '0.00', buckets: empty, unapplied: '0.00' },
      };
    const entries = await repo.tx
      .select({
        partyId: le.partyId,
        date: le.postingDate,
        debit: le.baseDebit,
        credit: le.baseCredit,
      })
      .from(le)
      .where(
        and(
          eq(le.companyId, companyOf(repo)),
          inArray(
            le.accountId,
            control.map((a) => a.id),
          ),
          lte(le.postingDate, asOf),
          sql`${le.partyId} is not null`,
          ...(p.partyId ? [eq(le.partyId, p.partyId)] : []),
        ),
      )
      .orderBy(asc(le.postingDate), asc(le.createdAt));
    const byParty = new Map<string, { date: string; debit: string; credit: string }[]>();
    for (const e of entries) byParty.set(e.partyId!, [...(byParty.get(e.partyId!) ?? []), e]);
    const names = byParty.size
      ? new Map(
          (
            await repo.tx
              .select({ id: coreParties.id, name: coreParties.name })
              .from(coreParties)
              .where(inArray(coreParties.id, [...byParty.keys()]))
          ).map((r) => [r.id, r.name]),
        )
      : new Map<string, string>();
    const rows = [...byParty.entries()]
      .map(([partyId, list]) => ({
        partyId,
        partyName: names.get(partyId) ?? '—',
        ...fifoAging(list, asOf, nature),
      }))
      .filter((r) => !D(r.total).isZero() || !D(r.unapplied).isZero())
      .sort((a, b) => D(b.total).comparedTo(a.total) || a.partyName.localeCompare(b.partyName));
    const sum = (f: (r: (typeof rows)[number]) => string) =>
      m(rows.reduce((s, r) => s.plus(f(r)), new Decimal(0)));
    return {
      report: 'aging',
      asOf,
      nature,
      rows,
      totals: {
        total: sum((r) => r.total),
        buckets: {
          '0_30': sum((r) => r.buckets['0_30']),
          '31_60': sum((r) => r.buckets['31_60']),
          '61_90': sum((r) => r.buckets['61_90']),
          '90_plus': sum((r) => r.buckets['90_plus']),
        },
        unapplied: sum((r) => r.unapplied),
      },
    };
  }

  private async costCenter(repo: RepoContext, p: ReportParams): Promise<AccountingReport> {
    const { from, to } = await this.range(repo, p);
    const rows = await repo.tx
      .select({
        costCenterId: le.costCenterId,
        code: coreCostCenters.code,
        name: coreCostCenters.name,
        income: sql<string>`coalesce(sum(case when ${accAccounts.accountType} = 'income' then ${le.baseCredit} - ${le.baseDebit} else 0 end), 0)::text`,
        expense: sql<string>`coalesce(sum(case when ${accAccounts.accountType} = 'expense' then ${le.baseDebit} - ${le.baseCredit} else 0 end), 0)::text`,
      })
      .from(le)
      .innerJoin(accAccounts, eq(accAccounts.id, le.accountId))
      .leftJoin(coreCostCenters, eq(coreCostCenters.id, le.costCenterId))
      .where(
        and(
          eq(le.companyId, companyOf(repo)),
          gte(le.postingDate, from),
          lte(le.postingDate, to),
          inArray(accAccounts.accountType, ['income', 'expense']),
          notClosing,
          ...(p.costCenterId ? [eq(le.costCenterId, p.costCenterId)] : []),
        ),
      )
      .groupBy(le.costCenterId, coreCostCenters.code, coreCostCenters.name)
      .orderBy(sql`${coreCostCenters.code} asc nulls last`);
    let income = new Decimal(0);
    let expense = new Decimal(0);
    const out = rows.map((r) => {
      income = income.plus(r.income);
      expense = expense.plus(r.expense);
      return {
        costCenterId: r.costCenterId,
        code: r.code,
        name: r.name,
        income: m(D(r.income)),
        expense: m(D(r.expense)),
        net: m(D(r.income).minus(r.expense)),
      };
    });
    return {
      report: 'cost_center',
      from,
      to,
      rows: out,
      totals: { income: m(income), expense: m(expense), net: m(income.minus(expense)) },
    };
  }

  // ---------------------------------------------------------------- budgets

  /** The approved budget of the fiscal year containing `date` (else the newest draft). */
  async budgetFor(repo: RepoContext, date: string, options: { approvedOnly?: boolean } = {}) {
    const fy = await this.fiscalYear(repo, { date });
    if (!fy) return null;
    const [budget] = await repo.tx
      .select()
      .from(accBudgets)
      .where(
        and(
          eq(accBudgets.companyId, companyOf(repo)),
          eq(accBudgets.fiscalYearId, fy.id),
          isNull(accBudgets.deletedAt),
          ...(options.approvedOnly ? [eq(accBudgets.status, 'approved')] : []),
        ),
      )
      .orderBy(sql`(${accBudgets.status} = 'approved') desc`, desc(accBudgets.updatedAt))
      .limit(1);
    if (!budget) return null;
    const lines = await repo.tx
      .select()
      .from(accBudgetLines)
      .where(and(eq(accBudgetLines.budgetId, budget.id), isNull(accBudgetLines.deletedAt)))
      .orderBy(asc(accBudgetLines.lineNo));
    return { budget, fiscalYear: fy, lines };
  }

  /** Natural-sign actual per account (× cost centre) from `from` to `to` (closing excluded). */
  async actuals(repo: RepoContext, from: string, to: string, accountIds: readonly string[]) {
    if (!accountIds.length) return [];
    return repo.tx
      .select({
        accountId: le.accountId,
        costCenterId: le.costCenterId,
        net: sql<string>`coalesce(sum(${le.baseDebit} - ${le.baseCredit}), 0)::text`,
      })
      .from(le)
      .where(
        and(
          eq(le.companyId, companyOf(repo)),
          inArray(le.accountId, [...new Set(accountIds)]),
          gte(le.postingDate, from),
          lte(le.postingDate, to),
          notClosing,
        ),
      )
      .groupBy(le.accountId, le.costCenterId);
  }

  private async budgetVsActual(repo: RepoContext, p: ReportParams): Promise<AccountingReport> {
    const fy = p.fiscalYearId
      ? await this.fiscalYear(repo, { id: p.fiscalYearId })
      : await this.fiscalYear(repo, { date: p.to ?? this.today() });
    const to =
      p.to ?? (fy ? (this.today() < fy.endDate ? this.today() : fy.endDate) : this.today());
    const found = fy ? await this.budgetFor(repo, fy.startDate) : null;
    const from = fy?.startDate ?? to;
    const zero = { annual: '0.00', budget: '0.00', actual: '0.00', variance: '0.00' };
    if (!found)
      return { report: 'budget_vs_actual', from, to, budget: null, rows: [], totals: zero };
    const accounts = new Map((await this.accounts(repo)).map((a) => [a.id, a]));
    const months = Math.min(12, Math.max(0, monthsBetween(from, to)));
    const actual = await this.actuals(
      repo,
      from,
      to,
      found.lines.map((l) => l.accountId),
    );
    const ccIds = found.lines.map((l) => l.costCenterId).filter((x): x is string => Boolean(x));
    const ccNames = ccIds.length
      ? new Map(
          (
            await repo.tx
              .select({ id: coreCostCenters.id, name: coreCostCenters.name })
              .from(coreCostCenters)
              .where(inArray(coreCostCenters.id, ccIds))
          ).map((r) => [r.id, r.name]),
        )
      : new Map<string, string>();
    const totals = { annual: new Decimal(0), budget: new Decimal(0), actual: new Decimal(0) };
    const rows = found.lines.flatMap((l) => {
      const a = accounts.get(l.accountId);
      if (!a) return [];
      const net = actual
        .filter(
          (x) =>
            x.accountId === l.accountId && (!l.costCenterId || x.costCenterId === l.costCenterId),
        )
        .reduce((s, x) => s.plus(x.net), new Decimal(0));
      const natural = debitNature(a.accountType) ? net : net.negated();
      const ytd = MONTH_KEYS.slice(0, months).reduce((s, k) => s.plus(D(l[k])), new Decimal(0));
      totals.annual = totals.annual.plus(l.annual);
      totals.budget = totals.budget.plus(ytd);
      totals.actual = totals.actual.plus(natural);
      return [
        {
          accountId: a.id,
          code: a.code,
          name: a.name,
          nameBn: a.nameBn,
          costCenterName: l.costCenterId ? (ccNames.get(l.costCenterId) ?? null) : null,
          annual: m(D(l.annual)),
          budget: m(ytd),
          actual: m(natural),
          variance: m(ytd.minus(natural)),
          usedPercent: ytd.isZero() ? null : natural.dividedBy(ytd).times(100).toFixed(1),
        },
      ];
    });
    return {
      report: 'budget_vs_actual',
      from,
      to,
      budget: {
        id: found.budget.id,
        name: found.budget.name,
        fiscalYear: found.fiscalYear.name,
        checkMode: found.budget.checkMode as 'none' | 'warn' | 'block',
      },
      rows,
      totals: {
        annual: m(totals.annual),
        budget: m(totals.budget),
        actual: m(totals.actual),
        variance: m(totals.budget.minus(totals.actual)),
      },
    };
  }
}

/** A group account and every account under it (a ledger account alone). */
function descendants<T extends { id: string; parentId: string | null }>(
  all: readonly T[],
  root: T,
): T[] {
  const out = [root];
  for (let i = 0; i < out.length; i++)
    for (const a of all) if (a.parentId === out[i]!.id) out.push(a);
  return out;
}

/** Months from `from`'s month to `to`'s month, both counted (Jul → Sep = 3). */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  return (ty - fy) * 12 + (tm - fm) + 1;
}

// ---------------------------------------------------------------- CSV

const text = (v: unknown): string =>
  v === null || v === undefined
    ? ''
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint'
        ? v.toString()
        : Decimal.isDecimal(v)
          ? v.toString()
          : v instanceof Date
            ? v.toISOString()
            : JSON.stringify(v);
const cell = (v: unknown) => {
  const s = text(v);
  // Spreadsheet formula injection: a leading = + - @ is made text.
  const safe = /^[=+@]/.test(s) || (/^-/.test(s) && !/^-\d/.test(s)) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const line = (values: unknown[]) => values.map(cell).join(',');

/** Any report as CSV (English headers, amounts as plain decimals). */
export function reportCsv(r: AccountingReport): string {
  const out: string[] = [];
  switch (r.report) {
    case 'general_ledger':
    case 'party_ledger':
    case 'cash_book':
    case 'bank_book':
      out.push(
        line([
          'Date',
          'Voucher',
          'Type',
          'Account',
          'Particulars',
          'Party',
          'Narration',
          'Debit',
          'Credit',
          'Balance',
        ]),
      );
      out.push(line([r.from, '', '', '', 'Opening balance', '', '', '', '', r.opening]));
      for (const x of r.rows)
        out.push(
          line([
            x.date,
            x.docNo,
            x.voucherType,
            `${x.accountCode} ${x.accountName}`,
            x.particulars,
            x.partyName,
            x.narration,
            x.debit,
            x.credit,
            x.balance,
          ]),
        );
      out.push(
        line([
          r.to,
          '',
          '',
          '',
          'Closing balance',
          '',
          '',
          r.totals.debit,
          r.totals.credit,
          r.closing,
        ]),
      );
      break;
    case 'day_book':
      out.push(
        line(['Date', 'Voucher', 'Type', 'Account', 'Party', 'Debit', 'Credit', 'Narration']),
      );
      for (const v of r.vouchers)
        for (const l of v.lines)
          out.push(
            line([
              v.date,
              v.docNo,
              v.voucherType,
              `${l.accountCode} ${l.accountName}`,
              l.partyName,
              l.debit,
              l.credit,
              v.narration,
            ]),
          );
      out.push(line(['', '', '', 'Total', '', r.totals.debit, r.totals.credit, '']));
      break;
    case 'trial_balance':
      out.push(
        line([
          'Code',
          'Account',
          'Group',
          'Opening Dr',
          'Opening Cr',
          'Debit',
          'Credit',
          'Closing Dr',
          'Closing Cr',
        ]),
      );
      for (const x of r.rows)
        out.push(
          line([
            x.code,
            `${'  '.repeat(x.depth)}${x.name}`,
            x.isGroup ? 'yes' : '',
            x.openingDebit,
            x.openingCredit,
            x.debit,
            x.credit,
            x.closingDebit,
            x.closingCredit,
          ]),
        );
      out.push(
        line([
          '',
          'Total',
          '',
          r.totals.openingDebit,
          r.totals.openingCredit,
          r.totals.debit,
          r.totals.credit,
          r.totals.closingDebit,
          r.totals.closingCredit,
        ]),
      );
      break;
    case 'profit_loss':
      out.push(line(['Section', 'Code', 'Account', 'Amount']));
      for (const x of r.income.rows)
        out.push(line(['Income', x.code, `${'  '.repeat(x.depth)}${x.name}`, x.amount]));
      out.push(line(['Income', '', 'Total income', r.income.total]));
      for (const x of r.expense.rows)
        out.push(line(['Expense', x.code, `${'  '.repeat(x.depth)}${x.name}`, x.amount]));
      out.push(line(['Expense', '', 'Total expense', r.expense.total]));
      out.push(line(['', '', 'Net profit', r.netProfit]));
      break;
    case 'balance_sheet':
      out.push(line(['Section', 'Code', 'Account', 'Amount']));
      for (const [label, s] of [
        ['Assets', r.assets],
        ['Liabilities', r.liabilities],
        ['Equity', r.equity],
      ] as const) {
        for (const x of s.rows)
          out.push(line([label, x.code, `${'  '.repeat(x.depth)}${x.name}`, x.amount]));
        out.push(line([label, '', `Total ${label.toLowerCase()}`, s.total]));
      }
      out.push(line(['Equity', '', 'Profit not yet closed', r.unclosedProfit]));
      out.push(line(['', '', 'Liabilities and equity', r.totalLiabilitiesAndEquity]));
      break;
    case 'cash_flow':
      out.push(line(['Section', 'Code', 'Item', 'Amount']));
      out.push(line(['Operating', '', 'Net profit', r.netProfit]));
      for (const [label, s] of [
        ['Operating', r.operating],
        ['Investing', r.investing],
        ['Financing', r.financing],
      ] as const) {
        for (const x of s.items) out.push(line([label, x.code, x.name, x.amount]));
        out.push(line([label, '', `Net cash from ${label.toLowerCase()} activities`, s.total]));
      }
      out.push(line(['', '', 'Net change in cash', r.netChange]));
      out.push(line(['', '', 'Opening cash', r.openingCash]));
      out.push(line(['', '', 'Closing cash', r.closingCash]));
      break;
    case 'aging':
      out.push(line(['Party', '0-30', '31-60', '61-90', '90+', 'Advance', 'Total', 'Oldest']));
      for (const x of r.rows)
        out.push(
          line([
            x.partyName,
            x.buckets['0_30'],
            x.buckets['31_60'],
            x.buckets['61_90'],
            x.buckets['90_plus'],
            x.unapplied,
            x.total,
            x.oldest,
          ]),
        );
      out.push(
        line([
          'Total',
          r.totals.buckets['0_30'],
          r.totals.buckets['31_60'],
          r.totals.buckets['61_90'],
          r.totals.buckets['90_plus'],
          r.totals.unapplied,
          r.totals.total,
          '',
        ]),
      );
      break;
    case 'cost_center':
      out.push(line(['Code', 'Cost centre', 'Income', 'Expense', 'Net']));
      for (const x of r.rows)
        out.push(line([x.code, x.name ?? 'Not allocated', x.income, x.expense, x.net]));
      out.push(line(['', 'Total', r.totals.income, r.totals.expense, r.totals.net]));
      break;
    case 'budget_vs_actual':
      out.push(
        line([
          'Code',
          'Account',
          'Cost centre',
          'Annual budget',
          'Budget to date',
          'Actual',
          'Variance',
          'Used %',
        ]),
      );
      for (const x of r.rows)
        out.push(
          line([
            x.code,
            x.name,
            x.costCenterName,
            x.annual,
            x.budget,
            x.actual,
            x.variance,
            x.usedPercent,
          ]),
        );
      out.push(
        line([
          '',
          'Total',
          '',
          r.totals.annual,
          r.totals.budget,
          r.totals.actual,
          r.totals.variance,
          '',
        ]),
      );
      break;
  }
  return `${out.join('\r\n')}\r\n`;
}
