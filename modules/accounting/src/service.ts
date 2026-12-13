// Accounting service (08-MODULES/accounting.md §3, docs/06 §4; P4-01, P4-02, P4-06). The ONLY
// writer of the ledger: other modules call `AccountingPublic` (`post`, `reverse`, `mapping`,
// `partyBalance`); the voucher workflow calls `postExisting` / `reverse` through its hooks.
// Every call runs inside the caller's transaction (`RepoContext`, tenant set) and writes an
// audit row. The database re-checks balance, period lock and immutability (migration triggers).
import { AppError, Decimal, type ErrorDetail, todayIn, toMoneyString } from '@nexus/contracts';
import type { AccountMappingDeclaration, DocumentType } from '@nexus/core-metadata';
import {
  type AuditAction,
  auditLog,
  newId,
  numberSeries,
  type RepoContext,
  type Transaction,
} from '@nexus/db';
import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';

import { registerVoucherCheques, syncChequesOnReverse } from './banking.js';
import { CHEQUE_SOURCE } from './banking-rules.js';
import { COA_TEMPLATES, type CoaTemplate } from './coa-template.js';
import {
  baseAmounts,
  checkVoucher,
  DOC_TYPE_OF,
  type DraftLine,
  fiscalYearStartFor,
  planFiscalYear,
  type RuleAccount,
  type VoucherType,
} from './rules.js';
import {
  accAccountMappings,
  accAccounts,
  accFiscalYears,
  accLedgerEntries,
  accPeriods,
  accVoucherLines,
  accVouchers,
} from './schema.js';

export interface VoucherDraft {
  voucherType: VoucherType;
  /** Business date `YYYY-MM-DD`. */
  postingDate: string;
  narration?: string | null;
  partyId?: string | null;
  currency?: string;
  /** Base-currency units per 1 unit of `currency` (decimal string). */
  exchangeRate?: string;
  /** What the posting is for (drill-down from the GL): `real_estate.collection` + id. */
  sourceEntity?: string | null;
  sourceId?: string | null;
  lines: DraftLine[];
}

/** A cheque of the register changed status (P5-10): told inside the same transaction. */
export interface ChequeChange {
  chequeId: string;
  /** `pending` = its clearing was reversed. */
  status: 'cleared' | 'bounced' | 'cancelled' | 'pending';
  date: string;
  reason: string | null;
  /** Bank charges recorded with a bounce. */
  charges: string | null;
}
export type ChequeListener = (repo: RepoContext, change: ChequeChange) => Promise<void>;

/** A cash or bank account money can be received into (`acc_accounts.cash_bank`). */
export interface CashBankAccount {
  id: string;
  code: string;
  name: string;
  nameBn: string | null;
  kind: 'cash' | 'bank';
}

/** What other modules may call (08-MODULES/accounting.md §3). */
export interface AccountingPublic {
  post(repo: RepoContext, draft: VoucherDraft): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
  partyBalance(repo: RepoContext, partyId: string, asOf?: string): Promise<string>;
  /** Active postable cash and bank accounts of the company (P5-10). */
  cashBankAccounts(repo: RepoContext): Promise<CashBankAccount[]>;
  /** Listens to cheque register changes (clear, bounce, cancel) of cheques a module recorded. */
  onChequeChange(listener: ChequeListener): () => void;
  /**
   * Debit − credit posted on these accounts with this cost centre, up to `to` (all time when
   * omitted): a project's actual cost per account (P5-14).
   */
  costCenterActuals(
    repo: RepoContext,
    input: { costCenterId: string; accountIds: readonly string[]; to?: string },
  ): Promise<Map<string, string>>;
  /** Code and name of accounts (budget lines show them). */
  accountNames(
    repo: RepoContext,
    ids: readonly string[],
  ): Promise<Map<string, { code: string; name: string; nameBn: string | null }>>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface AccountingDeps {
  numbering: NumberIssuer;
  /** Posting accounts declared by the active modules (manifest `accountMappings`). */
  mappingKeys: () => readonly (AccountMappingDeclaration & { module: string })[];
  /** Document types of the accounting module (number series defaults). */
  documentTypes: () => readonly DocumentType[];
  now?: () => Date;
}

type Voucher = typeof accVouchers.$inferSelect;
type Line = typeof accVoucherLines.$inferSelect;

const invalid = (message: string, details: ErrorDetail[]) =>
  new AppError('VALIDATION_FAILED', message, { details });
const rule = (rule: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule,
    ...(path ? { details: [{ path, code: rule, message }] } : {}),
  });

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

export class AccountingService implements AccountingPublic {
  private readonly now: () => Date;

  private readonly chequeListeners = new Set<ChequeListener>();

  constructor(private readonly deps: AccountingDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  onChequeChange(listener: ChequeListener) {
    this.chequeListeners.add(listener);
    return () => void this.chequeListeners.delete(listener);
  }

  /** @internal The banking service tells listeners after a cheque changed (same transaction). */
  async notifyCheque(repo: RepoContext, change: ChequeChange) {
    for (const l of this.chequeListeners) await l(repo, change);
  }

  async costCenterActuals(
    repo: RepoContext,
    input: { costCenterId: string; accountIds: readonly string[]; to?: string },
  ) {
    if (!input.accountIds.length) return new Map<string, string>();
    const rows = await repo.tx
      .select({
        accountId: accLedgerEntries.accountId,
        v: sql<string>`coalesce(sum(${accLedgerEntries.baseDebit} - ${accLedgerEntries.baseCredit}), 0)::text`,
      })
      .from(accLedgerEntries)
      .where(
        and(
          eq(accLedgerEntries.companyId, companyOf(repo)),
          eq(accLedgerEntries.costCenterId, input.costCenterId),
          inArray(accLedgerEntries.accountId, [...input.accountIds]),
          ...(input.to ? [lte(accLedgerEntries.postingDate, input.to)] : []),
        ),
      )
      .groupBy(accLedgerEntries.accountId);
    return new Map(rows.map((r) => [r.accountId, toMoneyString(new Decimal(r.v))]));
  }

  async accountNames(repo: RepoContext, ids: readonly string[]) {
    if (!ids.length)
      return new Map<string, { code: string; name: string; nameBn: string | null }>();
    const rows = await repo.tx
      .select({
        id: accAccounts.id,
        code: accAccounts.code,
        name: accAccounts.name,
        nameBn: accAccounts.nameBn,
      })
      .from(accAccounts)
      .where(and(eq(accAccounts.companyId, companyOf(repo)), inArray(accAccounts.id, [...ids])));
    return new Map(rows.map((r) => [r.id, { code: r.code, name: r.name, nameBn: r.nameBn }]));
  }

  async cashBankAccounts(repo: RepoContext): Promise<CashBankAccount[]> {
    const rows = await repo.tx
      .select({
        id: accAccounts.id,
        code: accAccounts.code,
        name: accAccounts.name,
        nameBn: accAccounts.nameBn,
        kind: accAccounts.cashBank,
      })
      .from(accAccounts)
      .where(
        and(
          eq(accAccounts.companyId, companyOf(repo)),
          inArray(accAccounts.cashBank, ['cash', 'bank']),
          eq(accAccounts.isGroup, false),
          eq(accAccounts.active, true),
          isNull(accAccounts.deletedAt),
        ),
      )
      .orderBy(asc(accAccounts.code));
    return rows.map((r) => ({ ...r, kind: r.kind as 'cash' | 'bank' }));
  }

  /**
   * The voucher workflow's "reverse" works on accounting's own vouchers; a voucher another
   * module posted (a money receipt…) is reversed from that document, which keeps it in step.
   */
  async assertReversibleHere(repo: RepoContext, voucherId: string) {
    const v = await this.voucher(repo, voucherId);
    if (v.sourceEntity && !v.sourceEntity.startsWith('acc.'))
      throw rule(
        'reverse_at_source',
        `This voucher was posted by ${v.sourceEntity}: cancel that document instead`,
      );
  }

  // ---------------------------------------------------------------- audit

  /** @internal Shared with the banking service. */
  async audit(
    repo: RepoContext,
    action: AuditAction,
    entity: string,
    recordId: string,
    after: Record<string, unknown>,
  ) {
    await repo.tx.insert(auditLog).values({
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      userId: repo.userId,
      action,
      entity,
      recordId,
      before: null,
      after,
      diff: null,
      ip: repo.meta?.ip ?? null,
      userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
      requestId: repo.meta?.requestId ?? null,
    });
  }

  /** @internal */
  stamp(repo: RepoContext) {
    const now = this.now();
    return {
      tenantId: repo.tenantId,
      companyId: companyOf(repo),
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
    };
  }

  // ---------------------------------------------------------------- reads

  private async accountsById(repo: RepoContext, ids: readonly string[]) {
    const rows = ids.length
      ? await repo.tx
          .select()
          .from(accAccounts)
          .where(
            and(
              eq(accAccounts.companyId, companyOf(repo)),
              inArray(accAccounts.id, [...new Set(ids)]),
              isNull(accAccounts.deletedAt),
            ),
          )
      : [];
    return new Map<string, RuleAccount & { accountType: string }>(
      rows.map((a) => [
        a.id,
        {
          id: a.id,
          code: a.code,
          name: a.name,
          isGroup: a.isGroup,
          active: a.active,
          control: a.control as RuleAccount['control'],
          requiresCostCenter: a.requiresCostCenter,
          cashBank: a.cashBank as RuleAccount['cashBank'],
          accountType: a.accountType,
        },
      ]),
    );
  }

  /** Accounts for the voucher line picker: every account, groups flagged (not pickable). */
  async accounts(repo: RepoContext) {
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
      accountType: a.accountType,
      parentId: a.parentId,
      isGroup: a.isGroup,
      control: a.control,
      cashBank: a.cashBank,
      requiresCostCenter: a.requiresCostCenter,
      active: a.active,
    }));
  }

  /** The open, unlocked period containing `date`, or a 422 that says what is wrong. */
  private async assertPeriodOpen(repo: RepoContext, date: string) {
    const [p] = await repo.tx
      .select({ locked: accPeriods.locked, name: accPeriods.name, status: accFiscalYears.status })
      .from(accPeriods)
      .innerJoin(accFiscalYears, eq(accFiscalYears.id, accPeriods.fiscalYearId))
      .where(
        and(
          eq(accPeriods.companyId, companyOf(repo)),
          isNull(accPeriods.deletedAt),
          isNull(accFiscalYears.deletedAt),
          lte(accPeriods.startDate, date),
          gte(accPeriods.endDate, date),
        ),
      )
      .limit(1);
    if (!p)
      throw rule(
        'no_period',
        `No accounting period covers ${date}: open the fiscal year first`,
        'posting_date',
      );
    if (p.locked || p.status !== 'open')
      throw rule('period_locked', `The period ${p.name} is locked`, 'posting_date');
  }

  private async lines(repo: RepoContext, voucherId: string): Promise<Line[]> {
    return repo.tx
      .select()
      .from(accVoucherLines)
      .where(and(eq(accVoucherLines.voucherId, voucherId), isNull(accVoucherLines.deletedAt)))
      .orderBy(asc(accVoucherLines.lineNo), asc(accVoucherLines.createdAt));
  }

  private async voucher(repo: RepoContext, id: string, lock = false): Promise<Voucher> {
    const q = repo.tx
      .select()
      .from(accVouchers)
      .where(
        and(
          eq(accVouchers.id, id),
          eq(accVouchers.companyId, companyOf(repo)),
          isNull(accVouchers.deletedAt),
        ),
      );
    const [v] = lock ? await q.for('update') : await q;
    if (!v) throw new AppError('NOT_FOUND', 'Voucher not found');
    return v;
  }

  private static draftLines(lines: readonly Line[]): DraftLine[] {
    return lines.map((l) => ({
      accountId: l.accountId,
      partyId: l.partyId,
      costCenterId: l.costCenterId,
      debit: l.debit,
      credit: l.credit,
      narration: l.narration,
      chequeNo: l.chequeNo,
      chequeDate: l.chequeDate,
    }));
  }

  /** Validates lines for posting (or, `balanced: false`, for a draft) and returns the totals. */
  async check(repo: RepoContext, type: VoucherType, lines: readonly DraftLine[], balanced = true) {
    const accounts = await this.accountsById(
      repo,
      lines.map((l) => l.accountId),
    );
    const result = checkVoucher(type, lines, accounts, { balanced });
    if (result.problems.length) {
      const first = result.problems[0]!;
      throw invalid(first.message, result.problems);
    }
    return result;
  }

  // ---------------------------------------------------------------- drafts (voucher entity hooks)

  /** After a draft is saved: number the lines, check them (not the balance), store the totals. */
  async refreshDraft(repo: RepoContext, voucherId: string) {
    const v = await this.voucher(repo, voucherId);
    const lines = await this.lines(repo, voucherId);
    const checked = await this.check(
      repo,
      v.voucherType as VoucherType,
      VoucherLinesOf(lines),
      false,
    );
    for (const [i, l] of lines.entries()) {
      if (l.lineNo !== i + 1)
        await repo.tx
          .update(accVoucherLines)
          .set({ lineNo: i + 1 })
          .where(eq(accVoucherLines.id, l.id));
    }
    await repo.tx
      .update(accVouchers)
      .set({
        totalDebit: checked.totalDebit,
        totalCredit: checked.totalCredit,
        amount: checked.totalDebit,
      })
      .where(eq(accVouchers.id, voucherId));
    return checked;
  }

  /** Submit: the voucher must be postable as it stands (period open, balanced, sane lines). */
  async assertPostable(repo: RepoContext, voucherId: string) {
    const v = await this.voucher(repo, voucherId);
    await this.assertPeriodOpen(repo, v.postingDate);
    return this.check(
      repo,
      v.voucherType as VoucherType,
      VoucherLinesOf(await this.lines(repo, voucherId)),
    );
  }

  // ---------------------------------------------------------------- posting

  /** Writes the ledger of a voucher whose lines exist, numbers it and marks it posted. */
  private async writeLedger(repo: RepoContext, v: Voucher, lines: readonly Line[]) {
    await this.assertPeriodOpen(repo, v.postingDate);
    const checked = await this.check(repo, v.voucherType as VoucherType, VoucherLinesOf(lines));
    const docNo =
      v.docNo ??
      (
        await this.deps.numbering.next(repo.tx, {
          companyId: companyOf(repo),
          docType: DOC_TYPE_OF[v.voucherType as VoucherType],
          date: v.postingDate,
        })
      ).number;
    const base = baseAmounts(
      lines.map((l) => ({ debit: l.debit, credit: l.credit })),
      v.exchangeRate,
    );
    const now = this.now();
    const entryIds = lines.map(() => newId());
    await repo.tx.insert(accLedgerEntries).values(
      lines.map((l, i) => ({
        id: entryIds[i]!,
        tenantId: repo.tenantId,
        companyId: v.companyId,
        createdAt: now,
        createdBy: repo.userId,
        voucherId: v.id,
        lineNo: i + 1,
        docNo,
        voucherType: v.voucherType,
        postingDate: v.postingDate,
        accountId: l.accountId,
        partyId: l.partyId,
        costCenterId: l.costCenterId,
        currency: v.currency,
        debit: toMoneyString(l.debit),
        credit: toMoneyString(l.credit),
        baseDebit: base[i]!.debit,
        baseCredit: base[i]!.credit,
        narration: l.narration ?? v.narration,
        sourceEntity: v.sourceEntity,
        sourceId: v.sourceId,
      })),
    );
    await repo.tx
      .update(accVouchers)
      .set({
        docNo,
        status: v.status === 'reversed' ? 'reversed' : 'posted',
        amount: checked.totalDebit,
        totalDebit: checked.totalDebit,
        totalCredit: checked.totalCredit,
        postedAt: now,
        postedBy: repo.userId,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(accVouchers.id, v.id));
    await this.audit(repo, 'post', 'acc.voucher', v.id, {
      docNo,
      postingDate: v.postingDate,
      amount: checked.totalDebit,
      lines: lines.length,
    });
    // Cheques written on bank lines join the cheque register (not for the register's own
    // vouchers, which link their cheque themselves, nor for reversals).
    if (v.sourceEntity !== CHEQUE_SOURCE && !v.reversalOf) {
      await registerVoucherCheques(
        this,
        repo,
        { ...v, docNo },
        lines.map((l, i) => ({ ...l, ledgerEntryId: entryIds[i]! })),
      );
    }
    return { voucherId: v.id, docNo };
  }

  /** The voucher workflow's "post" (draft lines already saved). */
  async postExisting(repo: RepoContext, voucherId: string) {
    const v = await this.voucher(repo, voucherId, true);
    if (v.postedAt) throw rule('already_posted', `Voucher ${v.docNo} is already posted`);
    return this.writeLedger(repo, v, await this.lines(repo, voucherId));
  }

  /** Posts a voucher in one call (other modules' postings, opening balances). */
  async post(repo: RepoContext, draft: VoucherDraft) {
    const companyId = companyOf(repo);
    const id = newId();
    await repo.tx.insert(accVouchers).values({
      id,
      ...this.stamp(repo),
      voucherType: draft.voucherType,
      postingDate: draft.postingDate,
      narration: draft.narration ?? null,
      partyId: draft.partyId ?? null,
      currency: draft.currency ?? 'BDT',
      exchangeRate: draft.exchangeRate ?? '1',
      status: 'approved',
      sourceEntity: draft.sourceEntity ?? null,
      sourceId: draft.sourceId ?? null,
    });
    await this.insertLines(repo, id, companyId, draft.lines);
    const v = await this.voucher(repo, id);
    return this.writeLedger(repo, v, await this.lines(repo, id));
  }

  private async insertLines(
    repo: RepoContext,
    voucherId: string,
    companyId: string,
    lines: readonly DraftLine[],
  ) {
    if (!lines.length) return;
    const stamp = this.stamp(repo);
    await repo.tx.insert(accVoucherLines).values(
      lines.map((l, i) => ({
        id: newId(),
        ...stamp,
        companyId,
        voucherId,
        lineNo: i + 1,
        accountId: l.accountId,
        partyId: l.partyId ?? null,
        costCenterId: l.costCenterId ?? null,
        debit: l.debit || '0',
        credit: l.credit || '0',
        narration: l.narration ?? null,
        chequeNo: l.chequeNo?.trim() || null,
        chequeDate: l.chequeDate || null,
      })),
    );
  }

  /**
   * Reverses a posted voucher with a new posted voucher of swapped lines, dated `date` (default
   * the original posting date when its period is open, else today), linked both ways. The
   * original becomes `reversed` (its ledger stays: corrections are new entries, rule 11).
   */
  async reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
    options: { date?: string } = {},
  ) {
    const original = await this.voucher(repo, voucherId, true);
    if (!original.postedAt) throw rule('not_posted', 'Only a posted voucher can be reversed');
    if (original.reversedBy)
      throw rule('already_reversed', `Voucher ${original.docNo} is already reversed`);
    if (original.reversalOf)
      throw rule('reversal_of_reversal', 'A reversal cannot be reversed: post a new voucher');
    if (!reason.trim())
      throw invalid('Give a reason', [{ path: 'reason', code: 'required', message: 'Required' }]);
    const lines = await this.lines(repo, voucherId);
    const date = options.date ?? todayIn();
    const id = newId();
    const syncCheques = await syncChequesOnReverse(this, repo, original.id);
    await repo.tx.insert(accVouchers).values({
      id,
      ...this.stamp(repo),
      voucherType: original.voucherType,
      postingDate: date,
      narration: `Reversal of ${original.docNo}: ${reason.trim()}`.slice(0, 2000),
      partyId: original.partyId,
      currency: original.currency,
      exchangeRate: original.exchangeRate,
      status: 'approved',
      sourceEntity: original.sourceEntity,
      sourceId: original.sourceId,
      reversalOf: original.id,
    });
    await this.insertLines(
      repo,
      id,
      original.companyId,
      lines.map((l) => ({
        accountId: l.accountId,
        partyId: l.partyId,
        costCenterId: l.costCenterId,
        debit: l.credit,
        credit: l.debit,
        narration: l.narration,
      })),
    );
    const reversal = await this.writeLedger(
      repo,
      await this.voucher(repo, id),
      await this.lines(repo, id),
    );
    const now = this.now();
    await repo.tx
      .update(accVouchers)
      .set({
        status: 'reversed',
        reversedBy: id,
        reversedAt: now,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(accVouchers.id, original.id));
    await this.audit(repo, 'reverse', 'acc.voucher', original.id, {
      reversalId: id,
      reversalDocNo: reversal.docNo,
      reason: reason.trim(),
    });
    await syncCheques({ reversalId: id, date, reason: reason.trim() });
    return { reversalId: id, docNo: reversal.docNo };
  }

  // ---------------------------------------------------------------- mappings (P4-06)

  async mapping(repo: RepoContext, key: string): Promise<string> {
    const [row] = await repo.tx
      .select({
        accountId: accAccountMappings.accountId,
        isGroup: accAccounts.isGroup,
        code: accAccounts.code,
      })
      .from(accAccountMappings)
      .innerJoin(accAccounts, eq(accAccounts.id, accAccountMappings.accountId))
      .where(
        and(
          eq(accAccountMappings.companyId, companyOf(repo)),
          eq(accAccountMappings.mappingKey, key),
          isNull(accAccountMappings.deletedAt),
        ),
      );
    const declared = this.deps.mappingKeys().find((m) => m.key === key);
    const label = declared ? `${declared.label.en} (${key})` : key;
    if (!row) {
      throw rule(
        'account_mapping_missing',
        `No account is mapped for "${label}": set it in Accounting ▸ Account mappings`,
        key,
      );
    }
    if (row.isGroup) {
      throw rule(
        'account_mapping_group',
        `"${label}" is mapped to group account ${row.code}: map a ledger account`,
        key,
      );
    }
    return row.accountId;
  }

  /** Every declared mapping key with its account in this company (settings screen). */
  async mappingStatus(repo: RepoContext) {
    const rows = await repo.tx
      .select({
        key: accAccountMappings.mappingKey,
        accountId: accAccountMappings.accountId,
        id: accAccountMappings.id,
        version: accAccountMappings.version,
      })
      .from(accAccountMappings)
      .where(
        and(
          eq(accAccountMappings.companyId, companyOf(repo)),
          isNull(accAccountMappings.deletedAt),
        ),
      );
    const byKey = new Map(rows.map((r) => [r.key, r]));
    return this.deps.mappingKeys().map((d) => ({
      key: d.key,
      module: d.module,
      label: d.label,
      accountType: d.accountType ?? null,
      mappingId: byKey.get(d.key)?.id ?? null,
      accountId: byKey.get(d.key)?.accountId ?? null,
      version: byKey.get(d.key)?.version ?? null,
    }));
  }

  // ---------------------------------------------------------------- balances

  async partyBalance(repo: RepoContext, partyId: string, asOf?: string): Promise<string> {
    const [row] = await repo.tx
      .select({
        bal: sql<string>`coalesce(sum(${accLedgerEntries.baseDebit} - ${accLedgerEntries.baseCredit}), 0)::text`,
      })
      .from(accLedgerEntries)
      .where(
        and(
          eq(accLedgerEntries.companyId, companyOf(repo)),
          eq(accLedgerEntries.partyId, partyId),
          ...(asOf ? [lte(accLedgerEntries.postingDate, asOf)] : []),
        ),
      );
    return toMoneyString(new Decimal(row?.bal ?? '0'));
  }

  // ---------------------------------------------------------------- setup (P4-01)

  /** Creates a fiscal year starting `start` (`YYYY-MM-01`) with 12 open monthly periods. */
  async createFiscalYear(repo: RepoContext, start: string) {
    const plan = planFiscalYear(start);
    const [overlap] = await repo.tx
      .select({ id: accFiscalYears.id })
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, companyOf(repo)),
          isNull(accFiscalYears.deletedAt),
          lte(accFiscalYears.startDate, plan.endDate),
          gte(accFiscalYears.endDate, plan.startDate),
        ),
      );
    if (overlap)
      throw rule(
        'fiscal_year_overlap',
        `A fiscal year already covers part of ${plan.name}`,
        'startDate',
      );
    const fyId = newId();
    await repo.tx.insert(accFiscalYears).values({
      id: fyId,
      ...this.stamp(repo),
      name: plan.name,
      startDate: plan.startDate,
      endDate: plan.endDate,
    });
    const stamp = this.stamp(repo);
    await repo.tx
      .insert(accPeriods)
      .values(plan.periods.map((p) => ({ id: newId(), ...stamp, fiscalYearId: fyId, ...p })));
    await this.audit(repo, 'create', 'acc.fiscal_year', fyId, {
      name: plan.name,
      start: plan.startDate,
    });
    return { id: fyId, name: plan.name, startDate: plan.startDate, endDate: plan.endDate };
  }

  async setPeriodLock(repo: RepoContext, periodId: string, locked: boolean) {
    const now = this.now();
    const [row] = await repo.tx
      .update(accPeriods)
      .set({
        locked,
        lockedAt: locked ? now : null,
        lockedBy: locked ? repo.userId : null,
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${accPeriods.version} + 1`,
      })
      .where(
        and(
          eq(accPeriods.id, periodId),
          eq(accPeriods.companyId, companyOf(repo)),
          isNull(accPeriods.deletedAt),
        ),
      )
      .returning();
    if (!row) throw new AppError('NOT_FOUND', 'Period not found');
    await this.audit(repo, 'update', 'acc.period', periodId, { locked, name: row.name });
    return { id: row.id, name: row.name, locked: row.locked, version: row.version };
  }

  async fiscalYears(repo: RepoContext) {
    const years = await repo.tx
      .select()
      .from(accFiscalYears)
      .where(and(eq(accFiscalYears.companyId, companyOf(repo)), isNull(accFiscalYears.deletedAt)))
      .orderBy(asc(accFiscalYears.startDate));
    const periods = years.length
      ? await repo.tx
          .select()
          .from(accPeriods)
          .where(
            and(
              inArray(
                accPeriods.fiscalYearId,
                years.map((y) => y.id),
              ),
              isNull(accPeriods.deletedAt),
            ),
          )
          .orderBy(asc(accPeriods.startDate))
      : [];
    return years.map((y) => ({
      id: y.id,
      name: y.name,
      startDate: y.startDate,
      endDate: y.endDate,
      status: y.status as 'open' | 'closed',
      closingVoucherId: y.closingVoucherId,
      closedAt: y.closedAt?.toISOString() ?? null,
      periods: periods
        .filter((p) => p.fiscalYearId === y.id)
        .map((p) => ({
          id: p.id,
          periodNo: p.periodNo,
          name: p.name,
          startDate: p.startDate,
          endDate: p.endDate,
          locked: p.locked,
        })),
    }));
  }

  /**
   * Seeds a company's books from a template (idempotent: an existing chart is left alone):
   * accounts, the fiscal year containing `today` (company fiscal year start month), default
   * account mappings for the keys the active modules declare, and number series for the
   * voucher types.
   */
  async setup(
    repo: RepoContext,
    input: { template: string; fiscalYearStartMonth: number; today?: string },
  ) {
    const template: CoaTemplate | undefined = COA_TEMPLATES.find((t) => t.key === input.template);
    if (!template)
      throw invalid('Unknown template', [
        { path: 'template', code: 'unknown', message: 'Unknown template' },
      ]);
    const companyId = companyOf(repo);
    const [existing] = await repo.tx
      .select({ id: accAccounts.id })
      .from(accAccounts)
      .where(and(eq(accAccounts.companyId, companyId), isNull(accAccounts.deletedAt)))
      .limit(1);
    let accounts = 0;
    const idByCode = new Map<string, string>();
    if (!existing) {
      const stamp = this.stamp(repo);
      for (const a of template.accounts) idByCode.set(a.code, newId());
      await repo.tx.insert(accAccounts).values(
        template.accounts.map((a) => ({
          id: idByCode.get(a.code)!,
          ...stamp,
          code: a.code,
          name: a.name,
          nameBn: a.nameBn,
          accountType: a.type,
          parentId: a.parent ? idByCode.get(a.parent)! : null,
          isGroup: a.group === true,
          control: a.control ?? 'none',
          cashBank: a.cashBank ?? 'none',
          requiresCostCenter: a.costCenter === true,
          cashFlow: a.cashFlow ?? (a.type === 'equity' ? 'financing' : 'operating'),
        })),
      );
      accounts = template.accounts.length;
    } else {
      const rows = await repo.tx
        .select({ id: accAccounts.id, code: accAccounts.code })
        .from(accAccounts)
        .where(and(eq(accAccounts.companyId, companyId), isNull(accAccounts.deletedAt)));
      for (const r of rows) idByCode.set(r.code, r.id);
      // Accounts the template gained since (e.g. 1125/4105 for group housing): added under
      // their group when the company still has that group; a code in use is never touched.
      const stamp = this.stamp(repo);
      for (const a of template.accounts) {
        if (idByCode.has(a.code) || (a.parent && !idByCode.has(a.parent))) continue;
        const id = newId();
        await repo.tx.insert(accAccounts).values({
          id,
          ...stamp,
          code: a.code,
          name: a.name,
          nameBn: a.nameBn,
          accountType: a.type,
          parentId: a.parent ? idByCode.get(a.parent)! : null,
          isGroup: a.group === true,
          control: a.control ?? 'none',
          cashBank: a.cashBank ?? 'none',
          requiresCostCenter: a.costCenter === true,
          cashFlow: a.cashFlow ?? (a.type === 'equity' ? 'financing' : 'operating'),
        });
        idByCode.set(a.code, id);
        accounts += 1;
      }
    }
    // Fiscal year containing today.
    const today = input.today ?? todayIn();
    const start = fiscalYearStartFor(today, input.fiscalYearStartMonth);
    const [fy] = await repo.tx
      .select({ id: accFiscalYears.id })
      .from(accFiscalYears)
      .where(
        and(
          eq(accFiscalYears.companyId, companyId),
          isNull(accFiscalYears.deletedAt),
          lte(accFiscalYears.startDate, today),
          gte(accFiscalYears.endDate, today),
        ),
      );
    const fiscalYear = fy ? null : await this.createFiscalYear(repo, start);
    // Mappings for declared keys the template knows and that aren't mapped yet.
    const mapped = new Set(
      (
        await repo.tx
          .select({ key: accAccountMappings.mappingKey })
          .from(accAccountMappings)
          .where(
            and(eq(accAccountMappings.companyId, companyId), isNull(accAccountMappings.deletedAt)),
          )
      ).map((r) => r.key),
    );
    const declared = new Set(this.deps.mappingKeys().map((m) => m.key));
    const newMappings = Object.entries(template.mappings).filter(
      ([key, code]) => declared.has(key) && !mapped.has(key) && idByCode.has(code),
    );
    if (newMappings.length) {
      const stamp = this.stamp(repo);
      await repo.tx.insert(accAccountMappings).values(
        newMappings.map(([key, code]) => ({
          id: newId(),
          ...stamp,
          mappingKey: key,
          accountId: idByCode.get(code)!,
        })),
      );
    }
    // Number series for the voucher types (one active series per type).
    const series = await repo.tx
      .select({ docType: numberSeries.docType })
      .from(numberSeries)
      .where(and(eq(numberSeries.companyId, companyId), isNull(numberSeries.deletedAt)));
    const haveSeries = new Set(series.map((s) => s.docType));
    const newSeries = this.deps.documentTypes().filter((d) => !haveSeries.has(d.key));
    if (newSeries.length) {
      const stamp = this.stamp(repo);
      await repo.tx.insert(numberSeries).values(
        newSeries.map((d) => ({
          id: newId(),
          ...stamp,
          key: d.key,
          name: d.label.en,
          docType: d.key,
          format: d.defaultFormat,
          resetPolicy: d.defaultReset,
        })),
      );
    }
    await this.audit(repo, 'create', 'acc.setup', companyId, {
      template: template.key,
      accounts,
      fiscalYear: fiscalYear?.name ?? null,
      mappings: newMappings.length,
      numberSeries: newSeries.length,
    });
    return {
      template: template.key,
      accountsCreated: accounts,
      fiscalYear,
      mappingsCreated: newMappings.length,
      numberSeriesCreated: newSeries.length,
    };
  }
}

function VoucherLinesOf(lines: readonly Line[]): DraftLine[] {
  return lines.map((l) => ({
    accountId: l.accountId,
    partyId: l.partyId,
    costCenterId: l.costCenterId,
    debit: l.debit,
    credit: l.credit,
    narration: l.narration,
    chequeNo: l.chequeNo,
    chequeDate: l.chequeDate,
  }));
}
