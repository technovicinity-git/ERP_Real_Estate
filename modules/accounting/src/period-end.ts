// Budgets, fixed assets and year-end close (08-MODULES/accounting.md §6–§7, P4-08).
//   - budgets: lines per account (× cost centre) with an annual amount spread over 12 months;
//     one approved budget per fiscal year drives the check (none / warn / block) and the budget
//     vs actual report;
//   - fixed assets: monthly depreciation (straight line or reducing balance, never below
//     salvage) posted as one journal per company and month — idempotent (one run per month);
//     disposal posts the gain or loss;
//   - year-end close: income and expense brought to retained earnings by a closing journal on
//     the last day (`source_entity` acc.year_end), the year closed and locked, the next one
//     opened. Reopen reverses the closing journal.
// Every write goes through AccountingService.post/reverse (ledger, numbering, audit).
import { AppError, Decimal, todayIn, toMoneyString } from '@nexus/contracts';
import { type AuditAction, newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';

import {
  addMonths,
  checkBudget,
  closingLines,
  debitNature,
  MONTH_KEYS,
  monthEnd,
  monthlyDepreciation,
  spreadBudget,
} from './report-rules.js';
import { ReportService, YEAR_END_SOURCE } from './reports.js';
import type { DraftLine } from './rules.js';
import {
  accAccounts,
  accAssets,
  accBudgetLines,
  accBudgets,
  accDepreciationLines,
  accDepreciationRuns,
  accFiscalYears,
  accLedgerEntries,
  accPeriods,
  accVoucherLines,
  accVouchers,
  coreCostCenters,
} from './schema.js';
import type { AccountingService } from './service.js';

export const DEPRECIATION_SOURCE = 'acc.depreciation';
export const DISPOSAL_SOURCE = 'acc.asset_disposal';

const D = (v: string | null | undefined) => new Decimal(v ?? 0);
const m = (v: Decimal) => toMoneyString(v);
/** A field value compared as text (numbers, decimals, dates; objects by JSON). */
const scalar = (v: unknown): string =>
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
const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const invalid = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

type Asset = typeof accAssets.$inferSelect;

export interface DisposeInput {
  date: string;
  proceeds?: string | undefined;
  proceedsAccountId?: string | null | undefined;
  partyId?: string | null | undefined;
  version: number;
  narration?: string | null | undefined;
}

export class PeriodEndService {
  readonly reports: ReportService;

  constructor(
    private readonly accounting: AccountingService,
    options: { today?: () => string } = {},
  ) {
    this.reports = new ReportService(options);
    this.today = options.today ?? (() => todayIn());
  }

  private readonly today: () => string;

  /** Audit row of a report export (who exported what). */
  auditExport(repo: RepoContext, report: string, params: Record<string, unknown>) {
    return this.audit(repo, 'export', 'acc.report', report, { report, ...params });
  }

  private audit(
    repo: RepoContext,
    action: AuditAction,
    entity: string,
    id: string,
    after: Record<string, unknown>,
  ) {
    return this.accounting.audit(repo, action, entity, id, after);
  }

  // ---------------------------------------------------------------- budgets

  /** After a budget is saved: line numbers, the 12-month spread, totals; ledger accounts only. */
  async refreshBudget(repo: RepoContext, budgetId: string) {
    const lines = await repo.tx
      .select()
      .from(accBudgetLines)
      .where(and(eq(accBudgetLines.budgetId, budgetId), isNull(accBudgetLines.deletedAt)))
      // Entry order, as the generic API lists child rows (new rows have no line number yet).
      .orderBy(asc(accBudgetLines.createdAt), asc(accBudgetLines.id));
    const accounts = lines.length
      ? new Map(
          (
            await repo.tx
              .select({ id: accAccounts.id, code: accAccounts.code, isGroup: accAccounts.isGroup })
              .from(accAccounts)
              .where(inArray(accAccounts.id, [...new Set(lines.map((l) => l.accountId))]))
          ).map((a) => [a.id, a]),
        )
      : new Map<string, { id: string; code: string; isGroup: boolean }>();
    const seen = new Set<string>();
    let total = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const a = accounts.get(l.accountId);
      if (a?.isGroup)
        throw invalid(
          `lines.${i}.account_id`,
          'group_account',
          `${a.code} is a group: budget a ledger account`,
        );
      const key = `${l.accountId}:${l.costCenterId ?? ''}`;
      if (seen.has(key))
        throw invalid(
          `lines.${i}.account_id`,
          'duplicate',
          `${a?.code ?? ''} is budgeted twice for the same cost centre`,
        );
      seen.add(key);
      const spread = spreadBudget(l.annual, Object.fromEntries(MONTH_KEYS.map((k) => [k, l[k]])));
      total = total.plus(spread.annual);
      await repo.tx
        .update(accBudgetLines)
        .set({ lineNo: i + 1, annual: spread.annual, ...spread.months })
        .where(eq(accBudgetLines.id, l.id));
    }
    await repo.tx
      .update(accBudgets)
      .set({ total: m(total) })
      .where(eq(accBudgets.id, budgetId));
  }

  /** Workflow `budget.approve`: one approved budget per fiscal year. */
  async approveBudget(repo: RepoContext, budgetId: string) {
    const [b] = await repo.tx.select().from(accBudgets).where(eq(accBudgets.id, budgetId));
    if (!b) throw new AppError('NOT_FOUND', 'Budget not found');
    // Serialises approvals of the same year (two at once can't both win).
    await repo.tx
      .select({ id: accFiscalYears.id })
      .from(accFiscalYears)
      .where(eq(accFiscalYears.id, b.fiscalYearId))
      .for('update');
    const [other] = await repo.tx
      .select({ name: accBudgets.name })
      .from(accBudgets)
      .where(
        and(
          eq(accBudgets.companyId, b.companyId),
          eq(accBudgets.fiscalYearId, b.fiscalYearId),
          eq(accBudgets.status, 'approved'),
          ne(accBudgets.id, b.id),
          isNull(accBudgets.deletedAt),
        ),
      );
    if (other)
      throw rule(
        'budget_already_approved',
        `"${other.name}" is already the approved budget of this fiscal year`,
      );
    await repo.tx
      .update(accBudgets)
      .set({ approvedAt: new Date(), approvedBy: repo.userId })
      .where(eq(accBudgets.id, budgetId));
  }

  /**
   * A voucher's lines against the approved budget of its fiscal year: every debit-natured
   * budgeted account (cost centre) whose year's actual + this voucher passes the annual budget.
   */
  async budgetCheck(
    repo: RepoContext,
    input: {
      date: string;
      lines: readonly {
        accountId: string;
        costCenterId?: string | null | undefined;
        debit?: string | null | undefined;
        credit?: string | null | undefined;
      }[];
      voucherId?: string | null | undefined;
    },
  ) {
    const found = await this.reports.budgetFor(repo, input.date, { approvedOnly: true });
    const mode = (found?.budget.checkMode ?? 'none') as 'none' | 'warn' | 'block';
    if (!found || mode === 'none') return { mode, budget: null, exceeded: [] };
    const accountIds = [...new Set(found.lines.map((l) => l.accountId))];
    const accounts = new Map(
      (
        await repo.tx
          .select({
            id: accAccounts.id,
            code: accAccounts.code,
            name: accAccounts.name,
            type: accAccounts.accountType,
          })
          .from(accAccounts)
          .where(inArray(accAccounts.id, accountIds.length ? accountIds : [newId()]))
      ).map((a) => [a.id, a]),
    );
    const budgeted = found.lines.filter((l) => {
      const a = accounts.get(l.accountId);
      return a && debitNature(a.type as 'asset' | 'expense');
    });
    const actualRows = await repo.tx
      .select({
        accountId: accLedgerEntries.accountId,
        costCenterId: accLedgerEntries.costCenterId,
        net: sql<string>`coalesce(sum(${accLedgerEntries.baseDebit} - ${accLedgerEntries.baseCredit}), 0)::text`,
      })
      .from(accLedgerEntries)
      .where(
        and(
          eq(accLedgerEntries.companyId, companyOf(repo)),
          inArray(accLedgerEntries.accountId, accountIds.length ? accountIds : [newId()]),
          gte(accLedgerEntries.postingDate, found.fiscalYear.startDate),
          lte(accLedgerEntries.postingDate, found.fiscalYear.endDate),
          sql`${accLedgerEntries.sourceEntity} is distinct from ${YEAR_END_SOURCE}`,
          ...(input.voucherId ? [ne(accLedgerEntries.voucherId, input.voucherId)] : []),
        ),
      )
      .groupBy(accLedgerEntries.accountId, accLedgerEntries.costCenterId);
    const actual = (accountId: string, costCenterId: string | null) =>
      m(
        actualRows
          .filter(
            (r) =>
              r.accountId === accountId &&
              (costCenterId === null || r.costCenterId === costCenterId),
          )
          .reduce((s, r) => s.plus(r.net), new Decimal(0)),
      );
    const exceeded = checkBudget(
      budgeted.map((l) => ({
        accountId: l.accountId,
        costCenterId: l.costCenterId,
        annual: l.annual,
      })),
      actual,
      input.lines,
    );
    const ccIds = exceeded.map((e) => e.costCenterId).filter((x): x is string => Boolean(x));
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
    return {
      mode,
      budget: { id: found.budget.id, name: found.budget.name },
      exceeded: exceeded.map((e) => ({
        ...e,
        accountCode: accounts.get(e.accountId)?.code ?? '',
        accountName: accounts.get(e.accountId)?.name ?? '',
        costCenterName: e.costCenterId ? (ccNames.get(e.costCenterId) ?? null) : null,
      })),
    };
  }

  /** Voucher submit/post: a block-mode budget refuses a voucher that would pass it (422). */
  async assertWithinBudget(repo: RepoContext, voucherId: string) {
    const [v] = await repo.tx
      .select({ id: accVouchers.id, postingDate: accVouchers.postingDate })
      .from(accVouchers)
      .where(eq(accVouchers.id, voucherId));
    if (!v) return;
    const lines = await repo.tx
      .select({
        accountId: accVoucherLines.accountId,
        costCenterId: accVoucherLines.costCenterId,
        debit: accVoucherLines.debit,
        credit: accVoucherLines.credit,
      })
      .from(accVoucherLines)
      .where(and(eq(accVoucherLines.voucherId, voucherId), isNull(accVoucherLines.deletedAt)));
    const voucher = { ...v, lines };
    const out = await this.budgetCheck(repo, {
      date: voucher.postingDate,
      lines: voucher.lines,
      voucherId: voucher.id,
    });
    if (out.mode !== 'block' || !out.exceeded.length) return;
    const first = out.exceeded[0]!;
    throw new AppError(
      'BUSINESS_RULE',
      `Over budget: ${first.accountCode} ${first.accountName}${first.costCenterName ? ` (${first.costCenterName})` : ''} would be ${first.over} over the budget of ${first.budget}`,
      {
        rule: 'budget_exceeded',
        details: out.exceeded.map((e) => ({
          path: 'lines',
          code: 'budget_exceeded',
          message: `${e.accountCode} ${e.accountName}: ${e.over} over budget`,
        })),
      },
    );
  }

  // ---------------------------------------------------------------- fixed assets

  /** After an asset is saved: amounts sane, its accounts ledger accounts, opening depreciation counted. */
  async checkAsset(
    repo: RepoContext,
    record: Record<string, unknown>,
    previous: Record<string, unknown> | null,
  ) {
    const v = (k: string) => (k in record ? record[k] : previous?.[k]);
    const cost = D(v('cost') as string);
    const salvage = D((v('salvage_value') as string | null) ?? '0');
    const opening = D((v('opening_depreciation') as string | null) ?? '0');
    if (!cost.gt(0)) throw invalid('cost', 'positive', 'Enter the cost');
    if (salvage.gte(cost))
      throw invalid('salvage_value', 'range', 'The salvage value must be below the cost');
    if (opening.gt(cost.minus(salvage)))
      throw invalid(
        'opening_depreciation',
        'range',
        'More than the depreciable amount (cost − salvage)',
      );
    const method = v('method') ?? 'straight_line';
    if (method === 'straight_line' && !(Number(v('useful_life_months')) > 0))
      throw invalid('useful_life_months', 'required', 'Give the useful life in months');
    if (method === 'reducing_balance' && !D(v('rate_percent') as string).gt(0))
      throw invalid('rate_percent', 'required', 'Give the yearly rate');
    const acquired = v('acquired_on') as string | undefined;
    if (!v('depreciate_from') && acquired) record['depreciate_from'] = `${acquired.slice(0, 7)}-01`;
    const ids = (['asset_account_id', 'accum_account_id', 'expense_account_id'] as const)
      .map((k) => [k, v(k)] as const)
      .filter((x): x is readonly [(typeof x)[0], string] => typeof x[1] === 'string');
    if (ids.length) {
      const rows = await repo.tx
        .select({
          id: accAccounts.id,
          code: accAccounts.code,
          isGroup: accAccounts.isGroup,
          type: accAccounts.accountType,
        })
        .from(accAccounts)
        .where(
          inArray(
            accAccounts.id,
            ids.map((x) => x[1]),
          ),
        );
      for (const [key, id] of ids) {
        const a = rows.find((r) => r.id === id);
        if (!a) continue;
        if (a.isGroup)
          throw invalid(key, 'group_account', `${a.code} is a group: choose a ledger account`);
        const want = key === 'expense_account_id' ? 'expense' : 'asset';
        if (a.type !== want) throw invalid(key, 'account_type', `Choose an ${want} account`);
      }
    }
    if (previous) {
      const posted = await this.depreciationPosted(repo, String(previous['id']));
      const fixed = [
        'cost',
        'salvage_value',
        'opening_depreciation',
        'asset_account_id',
        'accum_account_id',
        'method',
        'useful_life_months',
        'rate_percent',
        'depreciate_from',
      ].filter((k) => k in record && scalar(record[k]) !== scalar(previous[k]));
      if (previous['status'] === 'disposed')
        throw rule('asset_disposed', 'A disposed asset can’t be changed');
      if (!posted.isZero() && fixed.length)
        throw new AppError(
          'BUSINESS_RULE',
          'Depreciation is posted for this asset: its cost, accounts and method are fixed',
          {
            rule: 'asset_depreciated',
            details: fixed.map((path) => ({
              path,
              code: 'asset_depreciated',
              message: 'Fixed once depreciated',
            })),
          },
        );
      record['accumulated_depreciation'] = m(opening.plus(posted));
    } else {
      record['accumulated_depreciation'] = m(opening);
      record['status'] = 'active';
    }
  }

  private async depreciationPosted(repo: RepoContext, assetId: string) {
    const [row] = await repo.tx
      .select({ s: sql<string>`coalesce(sum(${accDepreciationLines.amount}), 0)::text` })
      .from(accDepreciationLines)
      .where(
        and(eq(accDepreciationLines.assetId, assetId), isNull(accDepreciationLines.deletedAt)),
      );
    return D(row?.s);
  }

  async assetInUse(repo: RepoContext, assetId: string) {
    return !(await this.depreciationPosted(repo, assetId)).isZero();
  }

  /** The asset register and the depreciation runs (Fixed assets screen). */
  async fixedAssets(repo: RepoContext) {
    const rows = await repo.tx
      .select({ a: accAssets, cc: coreCostCenters.name })
      .from(accAssets)
      .leftJoin(coreCostCenters, eq(coreCostCenters.id, accAssets.costCenterId))
      .where(and(eq(accAssets.companyId, companyOf(repo)), isNull(accAssets.deletedAt)))
      .orderBy(asc(accAssets.code));
    const runs = await repo.tx
      .select({ r: accDepreciationRuns, docNo: accVouchers.docNo })
      .from(accDepreciationRuns)
      .leftJoin(accVouchers, eq(accVouchers.id, accDepreciationRuns.voucherId))
      .where(
        and(
          eq(accDepreciationRuns.companyId, companyOf(repo)),
          isNull(accDepreciationRuns.deletedAt),
        ),
      )
      .orderBy(desc(accDepreciationRuns.periodMonth))
      .limit(24);
    const items = rows.map(({ a, cc }) => PeriodEndService.assetDto(a, cc));
    const live = items.filter((i) => i.status !== 'disposed');
    const sum = (f: (i: (typeof items)[number]) => string) =>
      m(live.reduce((s, i) => s.plus(f(i)), new Decimal(0)));
    return {
      items,
      runs: runs.map(({ r, docNo }) => PeriodEndService.runDto(r, docNo)),
      totals: {
        cost: sum((i) => i.cost),
        accumulated: sum((i) => i.accumulatedDepreciation),
        bookValue: sum((i) => i.bookValue),
      },
    };
  }

  static assetDto(a: Asset, costCenterName: string | null) {
    return {
      id: a.id,
      code: a.code,
      name: a.name,
      category: a.category,
      method: a.method as 'straight_line' | 'reducing_balance',
      acquiredOn: a.acquiredOn,
      cost: m(D(a.cost)),
      salvageValue: m(D(a.salvageValue)),
      accumulatedDepreciation: m(D(a.accumulatedDepreciation)),
      bookValue: m(D(a.cost).minus(a.accumulatedDepreciation)),
      depreciatedTo: a.depreciatedTo,
      status: a.status as 'active' | 'fully_depreciated' | 'disposed',
      disposedOn: a.disposedOn,
      costCenterName,
      version: a.version,
    };
  }

  static runDto(r: typeof accDepreciationRuns.$inferSelect, docNo: string | null) {
    return {
      id: r.id,
      periodMonth: r.periodMonth,
      voucherId: r.voucherId,
      docNo,
      assetCount: r.assetCount,
      total: m(D(r.total)),
      trigger: r.trigger as 'manual' | 'scheduled',
      createdAt: r.createdAt.toISOString(),
    };
  }

  /**
   * Depreciation of `month` (`YYYY-MM`) for every active asset: one journal on the month end
   * (Dr expense per account × cost centre, Cr accumulated depreciation per account). Once per
   * company and month; nothing due = nothing posted.
   */
  async runDepreciation(repo: RepoContext, month: string, trigger: 'manual' | 'scheduled') {
    const start = `${month}-01`;
    const end = monthEnd(start);
    const companyId = companyOf(repo);
    const [done] = await repo.tx
      .select({ r: accDepreciationRuns, docNo: accVouchers.docNo })
      .from(accDepreciationRuns)
      .leftJoin(accVouchers, eq(accVouchers.id, accDepreciationRuns.voucherId))
      .where(
        and(
          eq(accDepreciationRuns.companyId, companyId),
          eq(accDepreciationRuns.periodMonth, start),
          isNull(accDepreciationRuns.deletedAt),
        ),
      );
    if (done)
      return { run: PeriodEndService.runDto(done.r, done.docNo), skipped: 'already_run' as const };
    const assets = await repo.tx
      .select()
      .from(accAssets)
      .where(
        and(
          eq(accAssets.companyId, companyId),
          isNull(accAssets.deletedAt),
          eq(accAssets.status, 'active'),
          lte(accAssets.depreciateFrom, end),
        ),
      )
      .orderBy(asc(accAssets.code))
      .for('update');
    const due = assets
      .map((a) => ({
        asset: a,
        amount: monthlyDepreciation(
          {
            method: a.method as 'straight_line' | 'reducing_balance',
            cost: a.cost,
            salvageValue: a.salvageValue,
            usefulLifeMonths: a.usefulLifeMonths,
            ratePercent: a.ratePercent,
            accumulated: a.accumulatedDepreciation,
            depreciateFrom: a.depreciateFrom,
            depreciatedTo: a.depreciatedTo,
            status: 'active',
          },
          start,
        ),
      }))
      .filter((d) => D(d.amount).gt(0));
    if (!due.length) return { run: null, skipped: 'nothing_due' as const };
    const debit = new Map<
      string,
      { accountId: string; costCenterId: string | null; amount: Decimal }
    >();
    const credit = new Map<string, Decimal>();
    for (const d of due) {
      const k = `${d.asset.expenseAccountId}:${d.asset.costCenterId ?? ''}`;
      const cur = debit.get(k) ?? {
        accountId: d.asset.expenseAccountId,
        costCenterId: d.asset.costCenterId,
        amount: new Decimal(0),
      };
      cur.amount = cur.amount.plus(d.amount);
      debit.set(k, cur);
      credit.set(
        d.asset.accumAccountId,
        (credit.get(d.asset.accumAccountId) ?? new Decimal(0)).plus(d.amount),
      );
    }
    const total = due.reduce((s, d) => s.plus(d.amount), new Decimal(0));
    const runId = newId();
    const posted = await this.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: end,
      narration: `Depreciation for ${start.slice(0, 7)} (${due.length} asset${due.length === 1 ? '' : 's'})`,
      sourceEntity: DEPRECIATION_SOURCE,
      sourceId: runId,
      lines: [
        ...[...debit.values()].map((d) => ({
          accountId: d.accountId,
          costCenterId: d.costCenterId,
          debit: m(d.amount),
          credit: '0',
        })),
        ...[...credit.entries()].map(([accountId, amount]) => ({
          accountId,
          debit: '0',
          credit: m(amount),
        })),
      ],
    });
    const stamp = this.accounting.stamp(repo);
    const [run] = await repo.tx
      .insert(accDepreciationRuns)
      .values({
        id: runId,
        ...stamp,
        periodMonth: start,
        voucherId: posted.voucherId,
        assetCount: due.length,
        total: m(total),
        trigger,
      })
      .returning();
    await repo.tx
      .insert(accDepreciationLines)
      .values(
        due.map((d) => ({ id: newId(), ...stamp, runId, assetId: d.asset.id, amount: d.amount })),
      );
    for (const d of due) {
      const accumulated = D(d.asset.accumulatedDepreciation).plus(d.amount);
      const done = !D(d.asset.cost).minus(d.asset.salvageValue).minus(accumulated).gt(0);
      await repo.tx
        .update(accAssets)
        .set({
          accumulatedDepreciation: m(accumulated),
          depreciatedTo: end,
          status: done ? 'fully_depreciated' : 'active',
          updatedAt: stamp.updatedAt,
          updatedBy: repo.userId,
          version: sql`${accAssets.version} + 1`,
        })
        .where(eq(accAssets.id, d.asset.id));
    }
    await this.audit(
      repo,
      trigger === 'scheduled' ? 'job_run' : 'create',
      'acc.depreciation_run',
      runId,
      {
        month: start.slice(0, 7),
        assets: due.length,
        total: m(total),
        docNo: posted.docNo,
      },
    );
    return { run: PeriodEndService.runDto(run!, posted.docNo), skipped: null };
  }

  /** Scheduled job: last month's depreciation for every company with assets (Auto mode). */
  async runScheduled(repo: RepoContext) {
    return this.runDepreciation(
      repo,
      addMonths(`${this.today().slice(0, 7)}-01`, -1).slice(0, 7),
      'scheduled',
    );
  }

  /** Sells or scraps an asset: removes cost and accumulated depreciation, books the gain/loss. */
  async dispose(repo: RepoContext, assetId: string, input: DisposeInput) {
    const [asset] = await repo.tx
      .select()
      .from(accAssets)
      .where(
        and(
          eq(accAssets.id, assetId),
          eq(accAssets.companyId, companyOf(repo)),
          isNull(accAssets.deletedAt),
        ),
      )
      .for('update');
    if (!asset) throw new AppError('NOT_FOUND', 'Asset not found');
    if (asset.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone changed this asset: reload and try again');
    if (asset.status === 'disposed')
      throw rule('asset_disposed', `${asset.code} is already disposed`);
    if (input.date < asset.acquiredOn)
      throw invalid('date', 'before_acquired', 'Before the asset was acquired');
    if (asset.depreciatedTo && input.date < asset.depreciatedTo)
      throw rule(
        'depreciated_after',
        `Depreciation is posted up to ${asset.depreciatedTo}: dispose on or after it`,
        'date',
      );
    const proceeds = D(input.proceeds ?? '0');
    if (proceeds.lt(0)) throw invalid('proceeds', 'negative', 'The proceeds can’t be negative');
    if (proceeds.gt(0) && !input.proceedsAccountId)
      throw invalid('proceedsAccountId', 'required', 'Choose where the money goes');
    const accumulated = D(asset.accumulatedDepreciation);
    const book = D(asset.cost).minus(accumulated);
    const gain = proceeds.minus(book);
    const lines: DraftLine[] = [];
    if (accumulated.gt(0))
      lines.push({ accountId: asset.accumAccountId, debit: m(accumulated), credit: '0' });
    if (proceeds.gt(0))
      lines.push({
        accountId: input.proceedsAccountId!,
        partyId: input.partyId ?? null,
        debit: m(proceeds),
        credit: '0',
      });
    lines.push({
      accountId: asset.assetAccountId,
      costCenterId: asset.costCenterId,
      debit: '0',
      credit: m(D(asset.cost)),
    });
    if (!gain.isZero()) {
      const gl = await this.accounting.mapping(repo, 'acc.asset_disposal');
      lines.push(
        gain.gt(0)
          ? { accountId: gl, debit: '0', credit: m(gain) }
          : { accountId: gl, debit: m(gain.negated()), credit: '0' },
      );
    }
    const posted = await this.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: input.date,
      narration: (input.narration?.trim() || `Disposal of ${asset.code} ${asset.name}`).slice(
        0,
        2000,
      ),
      partyId: input.partyId ?? null,
      sourceEntity: DISPOSAL_SOURCE,
      sourceId: asset.id,
      lines,
    });
    const now = new Date();
    const [row] = await repo.tx
      .update(accAssets)
      .set({
        status: 'disposed',
        disposedOn: input.date,
        disposalVoucherId: posted.voucherId,
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${accAssets.version} + 1`,
      })
      .where(eq(accAssets.id, asset.id))
      .returning();
    await this.audit(repo, 'transition', 'acc.asset', asset.id, {
      action: 'dispose',
      date: input.date,
      proceeds: m(proceeds),
      gain: m(gain),
      docNo: posted.docNo,
    });
    return { asset: PeriodEndService.assetDto(row!, null), docNo: posted.docNo, gain: m(gain) };
  }

  // ---------------------------------------------------------------- year-end close

  private async fiscalYearForUpdate(repo: RepoContext, id: string) {
    const [fy] = await repo.tx
      .select()
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.id, id),
          eq(accFiscalYears.companyId, companyOf(repo)),
          isNull(accFiscalYears.deletedAt),
        ),
      )
      .for('update');
    if (!fy) throw new AppError('NOT_FOUND', 'Fiscal year not found');
    return fy;
  }

  private async lastPeriod(repo: RepoContext, fyId: string) {
    const [p] = await repo.tx
      .select()
      .from(accPeriods)
      .where(and(eq(accPeriods.fiscalYearId, fyId), isNull(accPeriods.deletedAt)))
      .orderBy(desc(accPeriods.endDate))
      .limit(1);
    return p!;
  }

  /**
   * Closes a fiscal year: refuses while vouchers of the year are unposted; posts the closing
   * journal on the last day (income/expense → retained earnings), marks the year closed with
   * every period locked, and opens the next fiscal year if there is none.
   */
  async closeYear(repo: RepoContext, fyId: string) {
    const fy = await this.fiscalYearForUpdate(repo, fyId);
    if (fy.status === 'closed') throw new AppError('INVALID_STATE', `${fy.name} is already closed`);
    const [pending] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(accVouchers)
      .where(
        and(
          eq(accVouchers.companyId, fy.companyId),
          isNull(accVouchers.deletedAt),
          inArray(accVouchers.status, ['draft', 'approved']),
          gte(accVouchers.postingDate, fy.startDate),
          lte(accVouchers.postingDate, fy.endDate),
        ),
      );
    if (pending && pending.n > 0)
      throw rule(
        'unposted_vouchers',
        `${pending.n} voucher${pending.n === 1 ? ' is' : 's are'} not posted in ${fy.name}: post or delete them first`,
      );
    const [earlier] = await repo.tx
      .select({ name: accFiscalYears.name })
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, fy.companyId),
          isNull(accFiscalYears.deletedAt),
          eq(accFiscalYears.status, 'open'),
          sql`${accFiscalYears.endDate} < ${fy.startDate}`,
        ),
      )
      .limit(1);
    if (earlier) throw rule('earlier_year_open', `Close ${earlier.name} first`);
    const balances = await repo.tx
      .select({
        accountId: accLedgerEntries.accountId,
        costCenterId: accLedgerEntries.costCenterId,
        net: sql<string>`coalesce(sum(${accLedgerEntries.baseDebit} - ${accLedgerEntries.baseCredit}), 0)::text`,
      })
      .from(accLedgerEntries)
      .innerJoin(accAccounts, eq(accAccounts.id, accLedgerEntries.accountId))
      .where(
        and(
          eq(accLedgerEntries.companyId, fy.companyId),
          lte(accLedgerEntries.postingDate, fy.endDate),
          inArray(accAccounts.accountType, ['income', 'expense']),
        ),
      )
      .groupBy(accLedgerEntries.accountId, accLedgerEntries.costCenterId);
    const accounts = await this.reports.accounts(repo);
    const retained = await this.accounting.mapping(repo, 'acc.retained_earnings');
    const closing = closingLines(accounts, balances, retained);
    let posted: { voucherId: string; docNo: string } | null = null;
    if (closing.lines.length) {
      // The last period may already be locked: the closing journal is the one entry allowed.
      const last = await this.lastPeriod(repo, fy.id);
      if (last.locked)
        await repo.tx.update(accPeriods).set({ locked: false }).where(eq(accPeriods.id, last.id));
      posted = await this.accounting.post(repo, {
        voucherType: 'journal',
        postingDate: fy.endDate,
        narration: `Year-end close of ${fy.name}`,
        sourceEntity: YEAR_END_SOURCE,
        sourceId: fy.id,
        lines: closing.lines,
      });
    }
    const now = new Date();
    await repo.tx
      .update(accPeriods)
      .set({
        locked: true,
        lockedAt: now,
        lockedBy: repo.userId,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(and(eq(accPeriods.fiscalYearId, fy.id), eq(accPeriods.locked, false)));
    await repo.tx
      .update(accFiscalYears)
      .set({
        status: 'closed',
        closingVoucherId: posted?.voucherId ?? null,
        closedAt: now,
        closedBy: repo.userId,
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${accFiscalYears.version} + 1`,
      })
      .where(eq(accFiscalYears.id, fy.id));
    const nextStart = addDay(fy.endDate);
    const [next] = await repo.tx
      .select({ id: accFiscalYears.id, name: accFiscalYears.name })
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, fy.companyId),
          isNull(accFiscalYears.deletedAt),
          eq(accFiscalYears.startDate, nextStart),
        ),
      );
    const nextFiscalYear = next ?? (await this.accounting.createFiscalYear(repo, nextStart));
    await this.audit(repo, 'transition', 'acc.fiscal_year', fy.id, {
      action: 'close',
      name: fy.name,
      netProfit: closing.netProfit,
      docNo: posted?.docNo ?? null,
    });
    return {
      fiscalYearId: fy.id,
      closingVoucherId: posted?.voucherId ?? null,
      docNo: posted?.docNo ?? null,
      netProfit: closing.netProfit,
      nextFiscalYear: { id: nextFiscalYear.id, name: nextFiscalYear.name },
    };
  }

  /** Reopens a closed year (no later year closed): reverses the closing journal, unlocks the last period. */
  async reopenYear(repo: RepoContext, fyId: string, reason: string) {
    const fy = await this.fiscalYearForUpdate(repo, fyId);
    if (fy.status !== 'closed') throw new AppError('INVALID_STATE', `${fy.name} is not closed`);
    const [later] = await repo.tx
      .select({ name: accFiscalYears.name })
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, fy.companyId),
          isNull(accFiscalYears.deletedAt),
          eq(accFiscalYears.status, 'closed'),
          sql`${accFiscalYears.startDate} > ${fy.endDate}`,
        ),
      )
      .limit(1);
    if (later) throw rule('later_year_closed', `${later.name} is closed: reopen it first`);
    const now = new Date();
    await repo.tx
      .update(accFiscalYears)
      .set({
        status: 'open',
        closingVoucherId: null,
        closedAt: null,
        closedBy: null,
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${accFiscalYears.version} + 1`,
      })
      .where(eq(accFiscalYears.id, fy.id));
    const last = await this.lastPeriod(repo, fy.id);
    await repo.tx
      .update(accPeriods)
      .set({
        locked: false,
        lockedAt: null,
        lockedBy: null,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(accPeriods.id, last.id));
    let reversal: { reversalId: string; docNo: string } | null = null;
    if (fy.closingVoucherId)
      reversal = await this.accounting.reverse(repo, fy.closingVoucherId, reason, {
        date: fy.endDate,
      });
    await this.audit(repo, 'transition', 'acc.fiscal_year', fy.id, {
      action: 'reopen',
      name: fy.name,
      reason,
      reversalDocNo: reversal?.docNo ?? null,
    });
    return { fiscalYearId: fy.id, reversalDocNo: reversal?.docNo ?? null };
  }
}

function addDay(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
