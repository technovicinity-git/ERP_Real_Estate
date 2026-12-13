// Banking (08-MODULES/accounting.md §1, P4-04, P4-05): bank accounts, cheque books, the cheque
// register and bank reconciliation. Every money movement is a voucher posted through
// `AccountingService` (the only ledger writer); cheques only point at those vouchers.
//
// Cheque lifecycle (status pending → cleared | bounced | cancelled):
//   - received, mode `in_hand` (`receive`): RV Dr cheques in hand (`acc.cheques_in_hand`) /
//     Cr the party's account. A post-dated cheque (PDC) is a pending one dated after today.
//     clear = RV Dr bank / Cr cheques in hand (not before the cheque date); bounce / cancel =
//     reversal of the receipt (+ optional bank charges: Dr bank charges / Cr bank).
//   - issued (`issue`): next leaf of a cheque book, PV Dr the party's account / Cr bank.
//     clear = no posting (the bank paid what the book already shows) and the bank entry is
//     marked reconciled; bounce / cancel = reversal of the payment.
//   - mode `direct`: a cheque number written on a bank line of any posted voucher registers the
//     cheque; it behaves like an issued cheque (clear = reconciled, bounce = voucher reversal).
//   - mode `spoiled`: a wasted leaf (cancelled, amount 0) so the book's numbers stay complete.
// Reversing a voucher through the voucher workflow keeps the register in step: its pending
// cheques become cancelled, a reversed clearing puts the cheque back to pending.
//
// Reconciliation: ledger entries stay immutable; `acc_bank_reconciliations` holds one live row
// per cleared bank entry (matched to a statement line, or cleared by hand).
import { AppError, Decimal, type ErrorDetail, todayIn, toMoneyString } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gt, ilike, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';

import {
  CHEQUE_SOURCE,
  type DateFormat,
  guessColumns,
  isPdc,
  leafNumber,
  leafOf,
  leavesLeft,
  parseStatement,
  reconciliationSummary,
  sameMoney,
  STATEMENT_LINE_SOURCE,
  type StatementColumns,
  suggestMatches,
} from './banking-rules.js';
import type { accVouchers } from './schema.js';
import {
  accAccounts,
  accBankAccounts,
  accBankReconciliations,
  accBankStatementLines,
  accBankStatements,
  accChequeBooks,
  accCheques,
  accLedgerEntries,
} from './schema.js';
import type { AccountingService } from './service.js';

type Cheque = typeof accCheques.$inferSelect;
type BankAccount = typeof accBankAccounts.$inferSelect;
type ChequeBook = typeof accChequeBooks.$inferSelect;

/** Party names come from core_admin's shared master (only the columns used here). */
const parties = { table: sql.raw('"parties"') };

const rule = (rule: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule,
    ...(path ? { details: [{ path, code: rule, message }] } : {}),
  });
const invalid = (message: string, details: ErrorDetail[]) =>
  new AppError('VALIDATION_FAILED', message, { details });

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

const positive = (amount: string, path = 'amount') => {
  const d = new Decimal(amount);
  if (!d.isFinite() || d.lte(0) || d.decimalPlaces() > 2)
    throw invalid('Enter an amount above zero', [
      { path, code: 'invalid_amount', message: 'Enter an amount above zero' },
    ]);
  return toMoneyString(d);
};

export interface ReceiveChequeInput {
  chequeNo: string;
  chequeDate: string;
  amount: string;
  /** The account credited (customer receivable, advance…); a control account needs `partyId`. */
  counterAccountId: string;
  partyId?: string | null | undefined;
  drawerBank?: string | null | undefined;
  receivedOn: string;
  /** Where it will be deposited (can be chosen when it clears). */
  bankAccountId?: string | null | undefined;
  narration?: string | null | undefined;
}

export interface IssueChequeInput {
  bankAccountId: string;
  /** Default: the first active book with leaves left. */
  chequeBookId?: string | null | undefined;
  /** Default: the book's next leaf. */
  chequeNo?: string | null | undefined;
  chequeDate: string;
  amount: string;
  /** The account debited (supplier payable, expense…); a control account needs `partyId`. */
  counterAccountId: string;
  partyId?: string | null | undefined;
  issuedOn: string;
  narration?: string | null | undefined;
}

export interface ChequeListFilter {
  direction?: 'issued' | 'received' | undefined;
  status?: 'pending' | 'cleared' | 'bounced' | 'cancelled' | undefined;
  /** Only post-dated cheques (pending, dated after today). */
  pdc?: boolean | undefined;
  /** Pending cheques dated on or before this day (due to deposit / present). */
  dueBy?: string | undefined;
  bankAccountId?: string | undefined;
  q?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  limit?: number | undefined;
}

export interface StatementImportInput {
  fileName?: string | null | undefined;
  csv: string;
  columns?: StatementColumns | undefined;
  dateFormat: DateFormat;
  /** false = preview only. */
  commit: boolean;
}

export interface ReconcileMatch {
  ledgerEntryId: string;
  statementLineId?: string | null | undefined;
  /** Without a statement line: the day the bank cleared it (default today). */
  clearedOn?: string | null | undefined;
}

// ---------------------------------------------------------------- shared with AccountingService

/**
 * After a voucher posts: cheque numbers on its bank lines join the register (mode `direct`).
 * Called by `AccountingService.writeLedger` (not for the register's own vouchers).
 */
export async function registerVoucherCheques(
  accounting: Pick<AccountingService, 'stamp'>,
  repo: RepoContext,
  v: typeof accVouchers.$inferSelect & { docNo: string },
  lines: readonly {
    accountId: string;
    partyId: string | null;
    debit: string;
    credit: string;
    narration: string | null;
    chequeNo: string | null;
    chequeDate: string | null;
    ledgerEntryId: string;
  }[],
) {
  const withCheque = lines.filter((l) => l.chequeNo?.trim());
  if (!withCheque.length) return;
  const companyId = companyOf(repo);
  const accounts = await repo.tx
    .select({ id: accAccounts.id, cashBank: accAccounts.cashBank })
    .from(accAccounts)
    .where(
      inArray(
        accAccounts.id,
        withCheque.map((l) => l.accountId),
      ),
    );
  const bankAccountIds = new Set(accounts.filter((a) => a.cashBank === 'bank').map((a) => a.id));
  const onBank = withCheque.filter((l) => bankAccountIds.has(l.accountId));
  if (!onBank.length) return;
  const banks = await repo.tx
    .select()
    .from(accBankAccounts)
    .where(
      and(
        eq(accBankAccounts.companyId, companyId),
        inArray(
          accBankAccounts.accountId,
          onBank.map((l) => l.accountId),
        ),
        isNull(accBankAccounts.deletedAt),
      ),
    );
  const party = v.partyId ?? lines.find((l) => l.partyId)?.partyId ?? null;
  for (const l of onBank) {
    const received = new Decimal(l.debit).gt(0);
    const bank = banks.find((b) => b.accountId === l.accountId) ?? null;
    const chequeNo = l.chequeNo!.trim();
    let chequeBookId: string | null = null;
    if (!received && bank) {
      await assertLeafFree(repo, bank.id, chequeNo);
      chequeBookId = await useLeafIfInBook(repo, bank.id, chequeNo);
    }
    await repo.tx.insert(accCheques).values({
      id: newId(),
      ...accounting.stamp(repo),
      direction: received ? 'received' : 'issued',
      mode: 'direct',
      status: 'pending',
      chequeNo,
      chequeDate: l.chequeDate ?? v.postingDate,
      amount: toMoneyString(received ? l.debit : l.credit),
      partyId: party,
      bankAccountId: bank?.id ?? null,
      chequeBookId,
      voucherId: v.id,
      ledgerEntryId: l.ledgerEntryId,
      receivedOn: v.postingDate,
      narration: l.narration ?? v.narration,
    });
  }
}

/**
 * Before a voucher is reversed: refuses when it would orphan a cleared in-hand cheque, and
 * returns what to do afterwards (pending cheques of the voucher → cancelled; a reversed
 * clearing → the cheque is pending again).
 */
export async function syncChequesOnReverse(
  accounting: AccountingService,
  repo: RepoContext,
  voucherId: string,
) {
  const linked = await repo.tx
    .select()
    .from(accCheques)
    .where(
      and(
        or(eq(accCheques.voucherId, voucherId), eq(accCheques.clearVoucherId, voucherId)),
        isNull(accCheques.deletedAt),
      ),
    )
    .for('update');
  for (const c of linked) {
    if (c.voucherId === voucherId && c.mode === 'in_hand' && c.status === 'cleared') {
      throw rule(
        'cheque_cleared',
        `Cheque ${c.chequeNo} has cleared: reverse its clearing voucher first`,
      );
    }
  }
  return async (done: { reversalId: string; date: string; reason: string }) => {
    for (const c of linked) {
      if (c.voucherId === voucherId && c.status === 'pending') {
        await repo.tx
          .update(accCheques)
          .set({
            status: 'cancelled',
            undoVoucherId: done.reversalId,
            cancelledOn: done.date,
            reason: done.reason.slice(0, 500),
            updatedAt: new Date(),
            updatedBy: repo.userId,
            version: sql`${accCheques.version} + 1`,
          })
          .where(eq(accCheques.id, c.id));
        await accounting.notifyCheque(repo, {
          chequeId: c.id,
          status: 'cancelled',
          date: done.date,
          reason: done.reason,
          charges: null,
        });
      } else if (c.clearVoucherId === voucherId && c.status === 'cleared') {
        await repo.tx
          .update(accCheques)
          .set({
            status: 'pending',
            clearVoucherId: null,
            clearedOn: null,
            ledgerEntryId: null,
            updatedAt: new Date(),
            updatedBy: repo.userId,
            version: sql`${accCheques.version} + 1`,
          })
          .where(eq(accCheques.id, c.id));
        await accounting.notifyCheque(repo, {
          chequeId: c.id,
          status: 'pending',
          date: done.date,
          reason: done.reason,
          charges: null,
        });
      }
    }
  };
}

async function assertLeafFree(repo: RepoContext, bankAccountId: string, chequeNo: string) {
  const [used] = await repo.tx
    .select({ status: accCheques.status, mode: accCheques.mode })
    .from(accCheques)
    .where(
      and(
        eq(accCheques.bankAccountId, bankAccountId),
        eq(accCheques.direction, 'issued'),
        eq(accCheques.chequeNo, chequeNo),
        isNull(accCheques.deletedAt),
      ),
    )
    .limit(1);
  if (used) {
    throw rule(
      'cheque_no_used',
      `Cheque ${chequeNo} of this bank account is already used${used.mode === 'spoiled' ? ' (spoiled)' : ''}`,
      'chequeNo',
    );
  }
}

/** Marks `chequeNo` used in the book that contains it (moves `next_no` past used leaves). */
async function useLeafIfInBook(
  repo: RepoContext,
  bankAccountId: string,
  chequeNo: string,
  preferBookId?: string | null,
): Promise<string | null> {
  const books = await repo.tx
    .select()
    .from(accChequeBooks)
    .where(and(eq(accChequeBooks.bankAccountId, bankAccountId), isNull(accChequeBooks.deletedAt)))
    .orderBy(asc(accChequeBooks.createdAt))
    .for('update');
  const book =
    books.find((b) => b.id === preferBookId && leafOf(b, chequeNo) !== null) ??
    books.find((b) => leafOf(b, chequeNo) !== null);
  if (!book) return null;
  await advanceBook(repo, book, leafOf(book, chequeNo)!);
  return book.id;
}

async function advanceBook(repo: RepoContext, book: ChequeBook, usedNo: number) {
  if (usedNo !== book.nextNo) return;
  const used = new Set(
    (
      await repo.tx
        .select({ no: accCheques.chequeNo })
        .from(accCheques)
        .where(and(eq(accCheques.chequeBookId, book.id), isNull(accCheques.deletedAt)))
    )
      .map((r) => leafOf(book, r.no))
      .filter((n): n is number => n !== null),
  );
  let next = usedNo + 1;
  while (next <= book.lastNo && used.has(next)) next++;
  await repo.tx
    .update(accChequeBooks)
    .set({ nextNo: next, updatedAt: new Date(), version: sql`${accChequeBooks.version} + 1` })
    .where(eq(accChequeBooks.id, book.id));
}

// ---------------------------------------------------------------- service

export class BankingService {
  constructor(private readonly accounting: AccountingService) {}

  private today() {
    return todayIn();
  }

  // ------------------------------------------------------------ reads

  private async bank(repo: RepoContext, id: string): Promise<BankAccount> {
    const [b] = await repo.tx
      .select()
      .from(accBankAccounts)
      .where(
        and(
          eq(accBankAccounts.id, id),
          eq(accBankAccounts.companyId, companyOf(repo)),
          isNull(accBankAccounts.deletedAt),
        ),
      );
    if (!b) throw new AppError('NOT_FOUND', 'Bank account not found');
    return b;
  }

  /** Bank accounts with their ledger account, book balance and cheque books (pickers, screens). */
  async banks(repo: RepoContext) {
    const companyId = companyOf(repo);
    const rows = await repo.tx
      .select({
        b: accBankAccounts,
        code: accAccounts.code,
        name: accAccounts.name,
        nameBn: accAccounts.nameBn,
      })
      .from(accBankAccounts)
      .innerJoin(accAccounts, eq(accAccounts.id, accBankAccounts.accountId))
      .where(and(eq(accBankAccounts.companyId, companyId), isNull(accBankAccounts.deletedAt)))
      .orderBy(asc(accBankAccounts.bankName), asc(accAccounts.code));
    const ids = rows.map((r) => r.b.id);
    const books = ids.length
      ? await repo.tx
          .select()
          .from(accChequeBooks)
          .where(and(inArray(accChequeBooks.bankAccountId, ids), isNull(accChequeBooks.deletedAt)))
          .orderBy(asc(accChequeBooks.createdAt))
      : [];
    const balances = rows.length
      ? await repo.tx
          .select({
            accountId: accLedgerEntries.accountId,
            bal: sql<string>`coalesce(sum(${accLedgerEntries.debit} - ${accLedgerEntries.credit}), 0)::text`,
          })
          .from(accLedgerEntries)
          .where(
            and(
              eq(accLedgerEntries.companyId, companyId),
              inArray(
                accLedgerEntries.accountId,
                rows.map((r) => r.b.accountId),
              ),
            ),
          )
          .groupBy(accLedgerEntries.accountId)
      : [];
    return rows.map(({ b, code, name, nameBn }) => ({
      id: b.id,
      bankName: b.bankName,
      branchName: b.branchName,
      accountNo: b.accountNo,
      currency: b.currency,
      active: b.active,
      accountId: b.accountId,
      accountCode: code,
      accountName: name,
      accountNameBn: nameBn,
      bookBalance: toMoneyString(balances.find((x) => x.accountId === b.accountId)?.bal ?? '0'),
      chequeBooks: books
        .filter((k) => k.bankAccountId === b.id)
        .map((k) => ({
          id: k.id,
          prefix: k.prefix,
          firstNo: k.firstNo,
          lastNo: k.lastNo,
          nextNo: k.nextNo,
          active: k.active,
          leavesLeft: leavesLeft(k),
          nextLeaf: leavesLeft(k) > 0 ? leafNumber(k, k.nextNo) : null,
        })),
    }));
  }

  private async cheque(repo: RepoContext, id: string, version?: number): Promise<Cheque> {
    const [c] = await repo.tx
      .select()
      .from(accCheques)
      .where(
        and(
          eq(accCheques.id, id),
          eq(accCheques.companyId, companyOf(repo)),
          isNull(accCheques.deletedAt),
        ),
      )
      .for('update');
    if (!c) throw new AppError('NOT_FOUND', 'Cheque not found');
    if (version !== undefined && c.version !== version) {
      throw new AppError(
        'VERSION_CONFLICT',
        'Someone else changed this cheque: reload and try again',
      );
    }
    return c;
  }

  async list(repo: RepoContext, f: ChequeListFilter = {}) {
    const today = this.today();
    const conds = [eq(accCheques.companyId, companyOf(repo)), isNull(accCheques.deletedAt)];
    if (f.direction) conds.push(eq(accCheques.direction, f.direction));
    if (f.status) conds.push(eq(accCheques.status, f.status));
    if (f.pdc) conds.push(eq(accCheques.status, 'pending'), gt(accCheques.chequeDate, today));
    if (f.dueBy) conds.push(eq(accCheques.status, 'pending'), lte(accCheques.chequeDate, f.dueBy));
    if (f.bankAccountId) conds.push(eq(accCheques.bankAccountId, f.bankAccountId));
    if (f.from) conds.push(sql`${accCheques.chequeDate} >= ${f.from}`);
    if (f.to) conds.push(lte(accCheques.chequeDate, f.to));
    if (f.q?.trim()) {
      const like = `%${f.q.trim().replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
      conds.push(
        or(
          ilike(accCheques.chequeNo, like),
          ilike(accCheques.drawerBank, like),
          sql`exists (select 1 from ${parties.table} p where p.id = ${accCheques.partyId} and p.name ilike ${like})`,
        )!,
      );
    }
    const rows = await repo.tx
      .select({
        c: accCheques,
        partyName: sql<
          string | null
        >`(select p.name from ${parties.table} p where p.id = ${accCheques.partyId})`,
        bankName: accBankAccounts.bankName,
        bankAccountNo: accBankAccounts.accountNo,
        voucherDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.voucherId})`,
        clearDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.clearVoucherId})`,
        undoDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.undoVoucherId})`,
      })
      .from(accCheques)
      .leftJoin(accBankAccounts, eq(accBankAccounts.id, accCheques.bankAccountId))
      .where(and(...conds))
      .orderBy(asc(accCheques.chequeDate), asc(accCheques.chequeNo))
      .limit(Math.min(f.limit ?? 500, 1000));
    return rows.map((r) => this.toItem(r.c, today, r));
  }

  private toItem(
    c: Cheque,
    today: string,
    extra: {
      partyName?: string | null;
      bankName?: string | null;
      bankAccountNo?: string | null;
      voucherDocNo?: string | null;
      clearDocNo?: string | null;
      undoDocNo?: string | null;
    } = {},
  ) {
    return {
      id: c.id,
      direction: c.direction as 'issued' | 'received',
      mode: c.mode as 'in_hand' | 'direct' | 'spoiled',
      status: c.status as 'pending' | 'cleared' | 'bounced' | 'cancelled',
      pdc: isPdc(c, today),
      chequeNo: c.chequeNo,
      chequeDate: c.chequeDate,
      amount: toMoneyString(c.amount),
      partyId: c.partyId,
      partyName: extra.partyName ?? null,
      drawerBank: c.drawerBank,
      bankAccountId: c.bankAccountId,
      bankName: extra.bankName ?? null,
      bankAccountNo: extra.bankAccountNo ?? null,
      chequeBookId: c.chequeBookId,
      counterAccountId: c.counterAccountId,
      voucherId: c.voucherId,
      voucherDocNo: extra.voucherDocNo ?? null,
      clearVoucherId: c.clearVoucherId,
      clearDocNo: extra.clearDocNo ?? null,
      undoVoucherId: c.undoVoucherId,
      undoDocNo: extra.undoDocNo ?? null,
      chargesVoucherId: c.chargesVoucherId,
      receivedOn: c.receivedOn,
      clearedOn: c.clearedOn,
      bouncedOn: c.bouncedOn,
      cancelledOn: c.cancelledOn,
      reason: c.reason,
      narration: c.narration,
      version: c.version,
    };
  }

  async one(repo: RepoContext, id: string) {
    const [row] = await repo.tx
      .select({
        c: accCheques,
        partyName: sql<
          string | null
        >`(select p.name from ${parties.table} p where p.id = ${accCheques.partyId})`,
        bankName: accBankAccounts.bankName,
        bankAccountNo: accBankAccounts.accountNo,
        voucherDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.voucherId})`,
        clearDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.clearVoucherId})`,
        undoDocNo: sql<
          string | null
        >`(select v.doc_no from acc_vouchers v where v.id = ${accCheques.undoVoucherId})`,
      })
      .from(accCheques)
      .leftJoin(accBankAccounts, eq(accBankAccounts.id, accCheques.bankAccountId))
      .where(eq(accCheques.id, id));
    if (!row) throw new AppError('NOT_FOUND', 'Cheque not found');
    return this.toItem(row.c, this.today(), row);
  }

  /** The ledger entry of `voucherId` on `accountId` (the bank side of a cheque voucher). */
  private async entryOf(repo: RepoContext, voucherId: string, accountId: string) {
    const [e] = await repo.tx
      .select({ id: accLedgerEntries.id })
      .from(accLedgerEntries)
      .where(
        and(eq(accLedgerEntries.voucherId, voucherId), eq(accLedgerEntries.accountId, accountId)),
      )
      .orderBy(asc(accLedgerEntries.lineNo))
      .limit(1);
    return e?.id ?? null;
  }

  private async update(repo: RepoContext, c: Cheque, set: Partial<Cheque>) {
    await repo.tx
      .update(accCheques)
      .set({
        ...set,
        updatedAt: new Date(),
        updatedBy: repo.userId,
        version: sql`${accCheques.version} + 1`,
      })
      .where(eq(accCheques.id, c.id));
  }

  // ------------------------------------------------------------ cheque lifecycle (P4-04)

  async receive(repo: RepoContext, input: ReceiveChequeInput) {
    const amount = positive(input.amount);
    const chequeNo = input.chequeNo.trim();
    if (input.bankAccountId) await this.bank(repo, input.bankAccountId);
    const inHand = await this.accounting.mapping(repo, 'acc.cheques_in_hand');
    const id = newId();
    const narration =
      input.narration?.trim() ||
      `Cheque ${chequeNo}${input.drawerBank ? ` (${input.drawerBank})` : ''} received`;
    const posted = await this.accounting.post(repo, {
      voucherType: 'receipt',
      postingDate: input.receivedOn,
      narration,
      partyId: input.partyId ?? null,
      sourceEntity: CHEQUE_SOURCE,
      sourceId: id,
      lines: [
        {
          accountId: inHand,
          debit: amount,
          chequeNo,
          chequeDate: input.chequeDate,
          narration,
        },
        { accountId: input.counterAccountId, partyId: input.partyId ?? null, credit: amount },
      ],
    });
    await repo.tx.insert(accCheques).values({
      id,
      ...this.accounting.stamp(repo),
      direction: 'received',
      mode: 'in_hand',
      status: 'pending',
      chequeNo,
      chequeDate: input.chequeDate,
      amount,
      partyId: input.partyId ?? null,
      drawerBank: input.drawerBank?.trim() || null,
      bankAccountId: input.bankAccountId ?? null,
      counterAccountId: input.counterAccountId,
      voucherId: posted.voucherId,
      receivedOn: input.receivedOn,
      narration,
    });
    await this.accounting.audit(repo, 'create', 'acc.cheque', id, {
      direction: 'received',
      chequeNo,
      chequeDate: input.chequeDate,
      amount,
      voucher: posted.docNo,
    });
    return this.one(repo, id);
  }

  /** Takes a leaf: `chequeNo` when given (must be free), else the book's next one. */
  private async takeLeaf(
    repo: RepoContext,
    bank: BankAccount,
    bookId: string | null | undefined,
    chequeNo: string | null | undefined,
  ): Promise<{ chequeNo: string; chequeBookId: string | null }> {
    const books = await repo.tx
      .select()
      .from(accChequeBooks)
      .where(and(eq(accChequeBooks.bankAccountId, bank.id), isNull(accChequeBooks.deletedAt)))
      .orderBy(asc(accChequeBooks.createdAt))
      .for('update');
    if (bookId && !books.some((b) => b.id === bookId))
      throw invalid('That cheque book is not for this bank account', [
        { path: 'chequeBookId', code: 'unknown', message: 'Choose a cheque book of this account' },
      ]);
    const wanted = chequeNo?.trim();
    if (wanted) {
      await assertLeafFree(repo, bank.id, wanted);
      const book =
        books.find((b) => b.id === bookId && leafOf(b, wanted) !== null) ??
        (bookId ? undefined : books.find((b) => leafOf(b, wanted) !== null));
      if (!book && (bookId || books.length)) {
        throw rule(
          'leaf_not_in_book',
          `Cheque ${wanted} is not a leaf of ${bookId ? 'that cheque book' : 'any cheque book of this account'}`,
          'chequeNo',
        );
      }
      if (book) await advanceBook(repo, book, leafOf(book, wanted)!);
      return { chequeNo: wanted, chequeBookId: book?.id ?? null };
    }
    const book = bookId
      ? books.find((b) => b.id === bookId)
      : books.find((b) => b.active && leavesLeft(b) > 0);
    if (!book || leavesLeft(book) === 0 || !book.active) {
      throw rule(
        'no_cheque_leaves',
        'No cheque leaves left for this bank account: add a cheque book',
        bookId ? 'chequeBookId' : 'bankAccountId',
      );
    }
    const no = leafNumber(book, book.nextNo);
    await assertLeafFree(repo, bank.id, no);
    await advanceBook(repo, book, book.nextNo);
    return { chequeNo: no, chequeBookId: book.id };
  }

  async issue(repo: RepoContext, input: IssueChequeInput) {
    const amount = positive(input.amount);
    const bank = await this.bank(repo, input.bankAccountId);
    if (!bank.active) throw rule('bank_inactive', `${bank.bankName} is inactive`, 'bankAccountId');
    const leaf = await this.takeLeaf(repo, bank, input.chequeBookId, input.chequeNo);
    const id = newId();
    const narration = input.narration?.trim() || `Cheque ${leaf.chequeNo} issued`;
    const posted = await this.accounting.post(repo, {
      voucherType: 'payment',
      postingDate: input.issuedOn,
      narration,
      partyId: input.partyId ?? null,
      sourceEntity: CHEQUE_SOURCE,
      sourceId: id,
      lines: [
        { accountId: input.counterAccountId, partyId: input.partyId ?? null, debit: amount },
        {
          accountId: bank.accountId,
          credit: amount,
          chequeNo: leaf.chequeNo,
          chequeDate: input.chequeDate,
          narration,
        },
      ],
    });
    await repo.tx.insert(accCheques).values({
      id,
      ...this.accounting.stamp(repo),
      direction: 'issued',
      mode: 'direct',
      status: 'pending',
      chequeNo: leaf.chequeNo,
      chequeDate: input.chequeDate,
      amount,
      partyId: input.partyId ?? null,
      bankAccountId: bank.id,
      chequeBookId: leaf.chequeBookId,
      counterAccountId: input.counterAccountId,
      voucherId: posted.voucherId,
      ledgerEntryId: await this.entryOf(repo, posted.voucherId, bank.accountId),
      receivedOn: input.issuedOn,
      narration,
    });
    await this.accounting.audit(repo, 'create', 'acc.cheque', id, {
      direction: 'issued',
      chequeNo: leaf.chequeNo,
      chequeDate: input.chequeDate,
      amount,
      voucher: posted.docNo,
    });
    return this.one(repo, id);
  }

  /** A wasted leaf: recorded as cancelled with no amount so the book stays complete. */
  async spoil(
    repo: RepoContext,
    input: {
      bankAccountId: string;
      chequeBookId?: string | null | undefined;
      chequeNo?: string | null | undefined;
      reason: string;
    },
  ) {
    const bank = await this.bank(repo, input.bankAccountId);
    const leaf = await this.takeLeaf(repo, bank, input.chequeBookId, input.chequeNo);
    const today = this.today();
    const id = newId();
    await repo.tx.insert(accCheques).values({
      id,
      ...this.accounting.stamp(repo),
      direction: 'issued',
      mode: 'spoiled',
      status: 'cancelled',
      chequeNo: leaf.chequeNo,
      chequeDate: today,
      amount: '0.00',
      bankAccountId: bank.id,
      chequeBookId: leaf.chequeBookId,
      receivedOn: today,
      cancelledOn: today,
      reason: input.reason.trim().slice(0, 500),
    });
    await this.accounting.audit(repo, 'create', 'acc.cheque', id, {
      spoiled: leaf.chequeNo,
      reason: input.reason.trim(),
    });
    return this.one(repo, id);
  }

  private static assertPending(c: Cheque) {
    if (c.status !== 'pending') {
      throw new AppError('INVALID_STATE', `Cheque ${c.chequeNo} is ${c.status}`, {
        rule: 'cheque_not_pending',
      });
    }
  }

  async clear(
    repo: RepoContext,
    id: string,
    input: { date: string; bankAccountId?: string | null | undefined; version: number },
  ) {
    const c = await this.cheque(repo, id, input.version);
    BankingService.assertPending(c);
    if (input.date < c.chequeDate) {
      throw rule(
        'pdc_not_due',
        `Cheque ${c.chequeNo} is dated ${c.chequeDate}: it can't clear before then`,
        'date',
      );
    }
    if (input.date < c.receivedOn)
      throw rule('clear_before_receipt', `The cheque was recorded on ${c.receivedOn}`, 'date');
    if (c.mode === 'in_hand') {
      const bankId = input.bankAccountId ?? c.bankAccountId;
      if (!bankId) {
        throw invalid('Choose the bank account it was deposited to', [
          { path: 'bankAccountId', code: 'required', message: 'Required' },
        ]);
      }
      const bank = await this.bank(repo, bankId);
      const inHand = await this.accounting.mapping(repo, 'acc.cheques_in_hand');
      const narration = `Cheque ${c.chequeNo} cleared`;
      const posted = await this.accounting.post(repo, {
        voucherType: 'receipt',
        postingDate: input.date,
        narration,
        partyId: c.partyId,
        sourceEntity: CHEQUE_SOURCE,
        sourceId: c.id,
        lines: [
          {
            accountId: bank.accountId,
            debit: c.amount,
            chequeNo: c.chequeNo,
            chequeDate: c.chequeDate,
            narration,
          },
          { accountId: inHand, credit: c.amount },
        ],
      });
      await this.update(repo, c, {
        status: 'cleared',
        clearedOn: input.date,
        bankAccountId: bank.id,
        clearVoucherId: posted.voucherId,
        ledgerEntryId: await this.entryOf(repo, posted.voucherId, bank.accountId),
      });
    } else {
      // The book already shows the bank movement: clearing = the bank entry is reconciled.
      if (c.ledgerEntryId && c.bankAccountId) {
        const [done] = await repo.tx
          .select({ id: accBankReconciliations.id })
          .from(accBankReconciliations)
          .where(
            and(
              eq(accBankReconciliations.ledgerEntryId, c.ledgerEntryId),
              isNull(accBankReconciliations.deletedAt),
            ),
          );
        if (!done) {
          await repo.tx.insert(accBankReconciliations).values({
            id: newId(),
            ...this.accounting.stamp(repo),
            bankAccountId: c.bankAccountId,
            ledgerEntryId: c.ledgerEntryId,
            clearedOn: input.date,
          });
        }
      }
      await this.update(repo, c, { status: 'cleared', clearedOn: input.date });
    }
    await this.accounting.audit(repo, 'transition', 'acc.cheque', c.id, {
      status: 'cleared',
      chequeNo: c.chequeNo,
      date: input.date,
    });
    await this.accounting.notifyCheque(repo, {
      chequeId: c.id,
      status: 'cleared',
      date: input.date,
      reason: null,
      charges: null,
    });
    return this.one(repo, c.id);
  }

  /** Reverses the voucher of a pending cheque (refused when it carries other live cheques). */
  private async undo(repo: RepoContext, c: Cheque, date: string, reason: string) {
    if (!c.voucherId) return null;
    if (c.mode === 'direct') {
      const [other] = await repo.tx
        .select({ no: accCheques.chequeNo })
        .from(accCheques)
        .where(
          and(
            eq(accCheques.voucherId, c.voucherId),
            ne(accCheques.id, c.id),
            ne(accCheques.status, 'cancelled'),
            ne(accCheques.status, 'bounced'),
            isNull(accCheques.deletedAt),
          ),
        )
        .limit(1);
      if (other) {
        throw rule(
          'cheque_voucher_shared',
          `The voucher of cheque ${c.chequeNo} also pays cheque ${other.no}: reverse the voucher and post the others again`,
        );
      }
    }
    const out = await this.accounting.reverse(repo, c.voucherId, reason, { date });
    return out.reversalId;
  }

  async bounce(
    repo: RepoContext,
    id: string,
    input: {
      date: string;
      reason: string;
      version: number;
      charges?: string | null | undefined;
      bankAccountId?: string | null | undefined;
    },
  ) {
    const c = await this.cheque(repo, id, input.version);
    BankingService.assertPending(c);
    if (c.mode === 'spoiled') throw rule('cheque_spoiled', 'A spoiled leaf cannot bounce');
    const reason = input.reason.trim();
    if (!reason)
      throw invalid('Give a reason', [{ path: 'reason', code: 'required', message: 'Required' }]);
    const undoId = await this.undo(repo, c, input.date, `Cheque ${c.chequeNo} bounced: ${reason}`);
    let chargesVoucherId: string | null = null;
    if (input.charges && !new Decimal(input.charges).isZero()) {
      const charges = positive(input.charges, 'charges');
      const bankId = input.bankAccountId ?? c.bankAccountId;
      if (!bankId) {
        throw invalid('Choose the bank account that charged the fee', [
          { path: 'bankAccountId', code: 'required', message: 'Required' },
        ]);
      }
      const bank = await this.bank(repo, bankId);
      const posted = await this.accounting.post(repo, {
        voucherType: 'payment',
        postingDate: input.date,
        narration: `Bank charges for bounced cheque ${c.chequeNo}`,
        sourceEntity: CHEQUE_SOURCE,
        sourceId: c.id,
        lines: [
          { accountId: await this.accounting.mapping(repo, 'acc.bank_charges'), debit: charges },
          { accountId: bank.accountId, credit: charges },
        ],
      });
      chargesVoucherId = posted.voucherId;
    }
    await this.update(repo, c, {
      status: 'bounced',
      bouncedOn: input.date,
      cancelledOn: null,
      reason: reason.slice(0, 500),
      undoVoucherId: undoId,
      chargesVoucherId,
    });
    await this.accounting.audit(repo, 'transition', 'acc.cheque', c.id, {
      status: 'bounced',
      chequeNo: c.chequeNo,
      reason,
      charges: input.charges ?? null,
    });
    await this.accounting.notifyCheque(repo, {
      chequeId: c.id,
      status: 'bounced',
      date: input.date,
      reason,
      charges: input.charges ?? null,
    });
    return this.one(repo, c.id);
  }

  async cancel(
    repo: RepoContext,
    id: string,
    input: { date?: string | null | undefined; reason: string; version: number },
  ) {
    const c = await this.cheque(repo, id, input.version);
    BankingService.assertPending(c);
    const reason = input.reason.trim();
    if (!reason)
      throw invalid('Give a reason', [{ path: 'reason', code: 'required', message: 'Required' }]);
    const date = input.date ?? this.today();
    const undoId = await this.undo(repo, c, date, `Cheque ${c.chequeNo} cancelled: ${reason}`);
    await this.update(repo, c, {
      status: 'cancelled',
      cancelledOn: date,
      reason: reason.slice(0, 500),
      undoVoucherId: undoId,
    });
    await this.accounting.audit(repo, 'transition', 'acc.cheque', c.id, {
      status: 'cancelled',
      chequeNo: c.chequeNo,
      reason,
    });
    await this.accounting.notifyCheque(repo, {
      chequeId: c.id,
      status: 'cancelled',
      date,
      reason,
      charges: null,
    });
    return this.one(repo, c.id);
  }

  // ------------------------------------------------------------ statements (P4-05)

  async importStatement(repo: RepoContext, bankId: string, input: StatementImportInput) {
    const bank = await this.bank(repo, bankId);
    const headersOnly = parseStatement(input.csv, { date: '' }, input.dateFormat).headers;
    const columns = input.columns ?? (guessColumns(headersOnly) as StatementColumns);
    const parsed = columns.date
      ? parseStatement(input.csv, columns, input.dateFormat)
      : {
          ...parseStatement(input.csv, { date: '' }, input.dateFormat),
          errors: [{ path: 'columns.date', code: 'required', message: 'Choose the date column' }],
        };
    // Lines already imported (same day, money and reference) are duplicates.
    const existing = parsed.lines.length
      ? await repo.tx
          .select({
            txnDate: accBankStatementLines.txnDate,
            withdrawal: accBankStatementLines.withdrawal,
            deposit: accBankStatementLines.deposit,
            reference: accBankStatementLines.reference,
            description: accBankStatementLines.description,
          })
          .from(accBankStatementLines)
          .where(
            and(
              eq(accBankStatementLines.bankAccountId, bank.id),
              isNull(accBankStatementLines.deletedAt),
              sql`${accBankStatementLines.txnDate} between ${parsed.from} and ${parsed.to}`,
            ),
          )
      : [];
    const key = (l: {
      txnDate: string;
      withdrawal: string;
      deposit: string;
      reference: string | null;
      description: string | null;
    }) =>
      [
        l.txnDate,
        toMoneyString(l.withdrawal),
        toMoneyString(l.deposit),
        l.reference ?? '',
        l.description ?? '',
      ].join('|');
    const seen = new Map<string, number>();
    for (const e of existing) seen.set(key(e), (seen.get(key(e)) ?? 0) + 1);
    const lines = parsed.lines.map((l) => {
      const k = key(l);
      const n = seen.get(k) ?? 0;
      if (n > 0) seen.set(k, n - 1);
      return { ...l, duplicate: n > 0 };
    });
    const fresh = lines.filter((l) => !l.duplicate);
    const preview = {
      headers: parsed.headers,
      columns,
      lines,
      errors: parsed.errors,
      skipped: parsed.skipped,
      duplicates: lines.length - fresh.length,
      from: parsed.from,
      to: parsed.to,
      closingBalance: parsed.closingBalance,
      statementId: null as string | null,
    };
    if (!input.commit) return preview;
    if (parsed.errors.length) throw invalid(parsed.errors[0]!.message, parsed.errors);
    if (!fresh.length)
      throw rule('statement_empty', 'Nothing new to import: every line is already there');
    const statementId = newId();
    const stamp = this.accounting.stamp(repo);
    const dates = fresh.map((l) => l.txnDate).sort();
    await repo.tx.insert(accBankStatements).values({
      id: statementId,
      ...stamp,
      bankAccountId: bank.id,
      fileName: input.fileName?.slice(0, 255) ?? null,
      statementFrom: dates[0]!,
      statementTo: dates.at(-1)!,
      closingBalance: parsed.closingBalance,
      lineCount: fresh.length,
    });
    await repo.tx.insert(accBankStatementLines).values(
      fresh.map((l, i) => ({
        id: newId(),
        ...stamp,
        statementId,
        bankAccountId: bank.id,
        lineNo: i + 1,
        txnDate: l.txnDate,
        description: l.description?.slice(0, 1000) ?? null,
        reference: l.reference?.slice(0, 255) ?? null,
        withdrawal: l.withdrawal,
        deposit: l.deposit,
        balance: l.balance,
      })),
    );
    await this.accounting.audit(repo, 'import', 'acc.bank_statement', statementId, {
      bankAccountId: bank.id,
      fileName: input.fileName ?? null,
      lines: fresh.length,
      duplicates: preview.duplicates,
    });
    return { ...preview, statementId };
  }

  async deleteStatement(repo: RepoContext, bankId: string, statementId: string) {
    const bank = await this.bank(repo, bankId);
    const [st] = await repo.tx
      .select()
      .from(accBankStatements)
      .where(
        and(
          eq(accBankStatements.id, statementId),
          eq(accBankStatements.bankAccountId, bank.id),
          isNull(accBankStatements.deletedAt),
        ),
      );
    if (!st) throw new AppError('NOT_FOUND', 'Statement not found');
    const [matched] = await repo.tx
      .select({ id: accBankReconciliations.id })
      .from(accBankReconciliations)
      .innerJoin(
        accBankStatementLines,
        eq(accBankStatementLines.id, accBankReconciliations.statementLineId),
      )
      .where(
        and(eq(accBankStatementLines.statementId, st.id), isNull(accBankReconciliations.deletedAt)),
      )
      .limit(1);
    if (matched)
      throw rule(
        'statement_matched',
        'Some lines of this statement are matched: unmatch them first',
      );
    const now = new Date();
    await repo.tx
      .update(accBankStatementLines)
      .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
      .where(eq(accBankStatementLines.statementId, st.id));
    await repo.tx
      .update(accBankStatements)
      .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
      .where(eq(accBankStatements.id, st.id));
    await this.accounting.audit(repo, 'delete', 'acc.bank_statement', st.id, {
      fileName: st.fileName,
      lines: st.lineCount,
    });
  }

  // ------------------------------------------------------------ reconciliation (P4-05)

  /** Bank entries of the book not reconciled yet (dated on or before `asOf`). */
  private async openEntries(repo: RepoContext, bank: BankAccount, asOf: string) {
    const rows = await repo.tx
      .select({
        id: accLedgerEntries.id,
        postingDate: accLedgerEntries.postingDate,
        docNo: accLedgerEntries.docNo,
        voucherId: accLedgerEntries.voucherId,
        narration: accLedgerEntries.narration,
        debit: accLedgerEntries.debit,
        credit: accLedgerEntries.credit,
        chequeNo: sql<
          string | null
        >`(select c.cheque_no from acc_cheques c where c.ledger_entry_id = ${accLedgerEntries.id} and c.deleted_at is null limit 1)`,
      })
      .from(accLedgerEntries)
      .leftJoin(
        accBankReconciliations,
        and(
          eq(accBankReconciliations.ledgerEntryId, accLedgerEntries.id),
          isNull(accBankReconciliations.deletedAt),
        ),
      )
      .where(
        and(
          eq(accLedgerEntries.companyId, bank.companyId),
          eq(accLedgerEntries.accountId, bank.accountId),
          lte(accLedgerEntries.postingDate, asOf),
          isNull(accBankReconciliations.id),
        ),
      )
      .orderBy(asc(accLedgerEntries.postingDate), asc(accLedgerEntries.docNo));
    return rows.map((r) => ({
      ...r,
      debit: toMoneyString(r.debit),
      credit: toMoneyString(r.credit),
    }));
  }

  private async openLines(repo: RepoContext, bank: BankAccount, asOf: string) {
    const rows = await repo.tx
      .select({
        id: accBankStatementLines.id,
        statementId: accBankStatementLines.statementId,
        txnDate: accBankStatementLines.txnDate,
        description: accBankStatementLines.description,
        reference: accBankStatementLines.reference,
        withdrawal: accBankStatementLines.withdrawal,
        deposit: accBankStatementLines.deposit,
        balance: accBankStatementLines.balance,
      })
      .from(accBankStatementLines)
      .leftJoin(
        accBankReconciliations,
        and(
          eq(accBankReconciliations.statementLineId, accBankStatementLines.id),
          isNull(accBankReconciliations.deletedAt),
        ),
      )
      .where(
        and(
          eq(accBankStatementLines.bankAccountId, bank.id),
          isNull(accBankStatementLines.deletedAt),
          lte(accBankStatementLines.txnDate, asOf),
          isNull(accBankReconciliations.id),
        ),
      )
      .orderBy(asc(accBankStatementLines.txnDate), asc(accBankStatementLines.lineNo));
    return rows.map((r) => ({
      ...r,
      withdrawal: toMoneyString(r.withdrawal),
      deposit: toMoneyString(r.deposit),
      balance: r.balance === null ? null : toMoneyString(r.balance),
    }));
  }

  async reconciliation(repo: RepoContext, bankId: string, asOf?: string) {
    const bank = await this.bank(repo, bankId);
    const day = asOf ?? this.today();
    const [book, lines] = await Promise.all([
      this.openEntries(repo, bank, day),
      this.openLines(repo, bank, day),
    ]);
    const [bal] = await repo.tx
      .select({
        bal: sql<string>`coalesce(sum(${accLedgerEntries.debit} - ${accLedgerEntries.credit}), 0)::text`,
      })
      .from(accLedgerEntries)
      .where(
        and(
          eq(accLedgerEntries.companyId, bank.companyId),
          eq(accLedgerEntries.accountId, bank.accountId),
          lte(accLedgerEntries.postingDate, day),
        ),
      );
    // Entries cleared after `asOf` were still outstanding on that day.
    const clearedLater = await repo.tx
      .select({ debit: accLedgerEntries.debit, credit: accLedgerEntries.credit })
      .from(accBankReconciliations)
      .innerJoin(accLedgerEntries, eq(accLedgerEntries.id, accBankReconciliations.ledgerEntryId))
      .where(
        and(
          eq(accBankReconciliations.bankAccountId, bank.id),
          isNull(accBankReconciliations.deletedAt),
          gt(accBankReconciliations.clearedOn, day),
          lte(accLedgerEntries.postingDate, day),
        ),
      );
    const [last] = await repo.tx
      .select({ balance: accBankStatementLines.balance })
      .from(accBankStatementLines)
      .innerJoin(accBankStatements, eq(accBankStatements.id, accBankStatementLines.statementId))
      .where(
        and(
          eq(accBankStatementLines.bankAccountId, bank.id),
          isNull(accBankStatementLines.deletedAt),
          lte(accBankStatementLines.txnDate, day),
          sql`${accBankStatementLines.balance} is not null`,
        ),
      )
      .orderBy(
        desc(accBankStatementLines.txnDate),
        desc(accBankStatements.createdAt),
        desc(accBankStatementLines.lineNo),
      )
      .limit(1);
    const statements = await repo.tx
      .select({
        id: accBankStatements.id,
        fileName: accBankStatements.fileName,
        from: accBankStatements.statementFrom,
        to: accBankStatements.statementTo,
        lineCount: accBankStatements.lineCount,
        closingBalance: accBankStatements.closingBalance,
        createdAt: accBankStatements.createdAt,
        matched: sql<number>`(select count(*)::int from acc_bank_statement_lines l join acc_bank_reconciliations r on r.statement_line_id = l.id and r.deleted_at is null where l.statement_id = "acc_bank_statements"."id" and l.deleted_at is null)`,
      })
      .from(accBankStatements)
      .where(and(eq(accBankStatements.bankAccountId, bank.id), isNull(accBankStatements.deletedAt)))
      .orderBy(desc(accBankStatements.statementTo), desc(accBankStatements.createdAt))
      .limit(12);
    // Recently cleared entries (to unmatch a mistake).
    const matched = await repo.tx
      .select({
        ledgerEntryId: accLedgerEntries.id,
        postingDate: accLedgerEntries.postingDate,
        docNo: accLedgerEntries.docNo,
        narration: accLedgerEntries.narration,
        debit: accLedgerEntries.debit,
        credit: accLedgerEntries.credit,
        clearedOn: accBankReconciliations.clearedOn,
        statementLineId: accBankReconciliations.statementLineId,
        statementText: accBankStatementLines.description,
      })
      .from(accBankReconciliations)
      .innerJoin(accLedgerEntries, eq(accLedgerEntries.id, accBankReconciliations.ledgerEntryId))
      .leftJoin(
        accBankStatementLines,
        eq(accBankStatementLines.id, accBankReconciliations.statementLineId),
      )
      .where(
        and(
          eq(accBankReconciliations.bankAccountId, bank.id),
          isNull(accBankReconciliations.deletedAt),
          lte(accBankReconciliations.clearedOn, day),
        ),
      )
      .orderBy(desc(accBankReconciliations.clearedOn), desc(accBankReconciliations.createdAt))
      .limit(50);
    return {
      bankAccountId: bank.id,
      asOf: day,
      book,
      matched: matched.map((m) => ({
        ...m,
        debit: toMoneyString(m.debit),
        credit: toMoneyString(m.credit),
      })),
      statement: lines,
      suggestions: suggestMatches(book, lines),
      summary: reconciliationSummary({
        bookBalance: bal?.bal ?? '0',
        uncleared: [...book, ...clearedLater],
        statementBalance: last?.balance ?? null,
      }),
      statements: statements.map((s) => ({
        ...s,
        closingBalance: s.closingBalance === null ? null : toMoneyString(s.closingBalance),
        createdAt: s.createdAt.toISOString(),
      })),
    };
  }

  async reconcile(repo: RepoContext, bankId: string, matches: readonly ReconcileMatch[]) {
    const bank = await this.bank(repo, bankId);
    const entryIds = [...new Set(matches.map((m) => m.ledgerEntryId))];
    if (entryIds.length !== matches.length)
      throw invalid('A book entry appears twice', [
        { path: 'matches', code: 'duplicate', message: 'A book entry appears twice' },
      ]);
    const lineIds = matches.map((m) => m.statementLineId).filter((x): x is string => Boolean(x));
    if (new Set(lineIds).size !== lineIds.length)
      throw invalid('A statement line appears twice', [
        { path: 'matches', code: 'duplicate', message: 'A statement line appears twice' },
      ]);
    const entries = await repo.tx
      .select()
      .from(accLedgerEntries)
      .where(
        and(
          inArray(accLedgerEntries.id, entryIds),
          eq(accLedgerEntries.companyId, bank.companyId),
          eq(accLedgerEntries.accountId, bank.accountId),
        ),
      );
    const lines = lineIds.length
      ? await repo.tx
          .select()
          .from(accBankStatementLines)
          .where(
            and(
              inArray(accBankStatementLines.id, lineIds),
              eq(accBankStatementLines.bankAccountId, bank.id),
              isNull(accBankStatementLines.deletedAt),
            ),
          )
      : [];
    const taken = await repo.tx
      .select({
        entry: accBankReconciliations.ledgerEntryId,
        line: accBankReconciliations.statementLineId,
      })
      .from(accBankReconciliations)
      .where(
        and(
          isNull(accBankReconciliations.deletedAt),
          or(
            inArray(accBankReconciliations.ledgerEntryId, entryIds),
            ...(lineIds.length ? [inArray(accBankReconciliations.statementLineId, lineIds)] : []),
          ),
        ),
      );
    const today = this.today();
    const rows: (typeof accBankReconciliations.$inferInsert)[] = [];
    for (const [i, m] of matches.entries()) {
      const e = entries.find((x) => x.id === m.ledgerEntryId);
      if (!e) {
        throw invalid('That book entry is not on this bank account', [
          { path: `matches.${i}.ledgerEntryId`, code: 'unknown', message: 'Not on this account' },
        ]);
      }
      if (taken.some((t) => t.entry === e.id))
        throw rule('already_reconciled', `${e.docNo} is already reconciled`);
      let clearedOn = m.clearedOn ?? today;
      if (m.statementLineId) {
        const l = lines.find((x) => x.id === m.statementLineId);
        if (!l) {
          throw invalid('That statement line is not on this bank account', [
            { path: `matches.${i}.statementLineId`, code: 'unknown', message: 'Not found' },
          ]);
        }
        if (taken.some((t) => t.line === l.id))
          throw rule('line_matched', 'That statement line is already matched');
        if (!sameMoney(e, l)) {
          throw rule(
            'amount_mismatch',
            `${e.docNo} and the statement line differ in amount or direction`,
            `matches.${i}`,
          );
        }
        clearedOn = l.txnDate;
      }
      if (clearedOn < e.postingDate) clearedOn = e.postingDate;
      rows.push({
        id: newId(),
        ...this.accounting.stamp(repo),
        bankAccountId: bank.id,
        ledgerEntryId: e.id,
        statementLineId: m.statementLineId ?? null,
        clearedOn,
      });
    }
    if (rows.length) await repo.tx.insert(accBankReconciliations).values(rows);
    // Cheques whose bank entry the bank has now shown are cleared.
    for (const r of rows) {
      await repo.tx
        .update(accCheques)
        .set({
          status: 'cleared',
          clearedOn: r.clearedOn,
          updatedAt: new Date(),
          updatedBy: repo.userId,
          version: sql`${accCheques.version} + 1`,
        })
        .where(
          and(
            eq(accCheques.ledgerEntryId, r.ledgerEntryId),
            eq(accCheques.status, 'pending'),
            ne(accCheques.mode, 'in_hand'),
            isNull(accCheques.deletedAt),
          ),
        );
    }
    await this.accounting.audit(repo, 'update', 'acc.bank_reconciliation', bank.id, {
      reconciled: rows.length,
      matched: lineIds.length,
    });
    return { reconciled: rows.length };
  }

  async unreconcile(repo: RepoContext, bankId: string, ledgerEntryIds: readonly string[]) {
    const bank = await this.bank(repo, bankId);
    if (!ledgerEntryIds.length) return { unreconciled: 0 };
    const now = new Date();
    const gone = await repo.tx
      .update(accBankReconciliations)
      .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
      .where(
        and(
          eq(accBankReconciliations.bankAccountId, bank.id),
          inArray(accBankReconciliations.ledgerEntryId, [...ledgerEntryIds]),
          isNull(accBankReconciliations.deletedAt),
        ),
      )
      .returning({ entry: accBankReconciliations.ledgerEntryId });
    if (gone.length) {
      await repo.tx
        .update(accCheques)
        .set({
          status: 'pending',
          clearedOn: null,
          updatedAt: now,
          updatedBy: repo.userId,
          version: sql`${accCheques.version} + 1`,
        })
        .where(
          and(
            inArray(
              accCheques.ledgerEntryId,
              gone.map((g) => g.entry),
            ),
            eq(accCheques.status, 'cleared'),
            ne(accCheques.mode, 'in_hand'),
            isNull(accCheques.deletedAt),
          ),
        );
    }
    await this.accounting.audit(repo, 'update', 'acc.bank_reconciliation', bank.id, {
      unreconciled: gone.length,
    });
    return { unreconciled: gone.length };
  }

  /**
   * A bank line the book doesn't have yet (charges, interest, a direct credit): posts a payment
   * (money out) or receipt (money in) against `accountId` and reconciles it with the line.
   */
  async postStatementLine(
    repo: RepoContext,
    bankId: string,
    lineId: string,
    input: {
      accountId: string;
      partyId?: string | null | undefined;
      costCenterId?: string | null | undefined;
      narration?: string | null | undefined;
    },
  ) {
    const bank = await this.bank(repo, bankId);
    const [line] = await repo.tx
      .select()
      .from(accBankStatementLines)
      .where(
        and(
          eq(accBankStatementLines.id, lineId),
          eq(accBankStatementLines.bankAccountId, bank.id),
          isNull(accBankStatementLines.deletedAt),
        ),
      );
    if (!line) throw new AppError('NOT_FOUND', 'Statement line not found');
    const [matched] = await repo.tx
      .select({ id: accBankReconciliations.id })
      .from(accBankReconciliations)
      .where(
        and(
          eq(accBankReconciliations.statementLineId, line.id),
          isNull(accBankReconciliations.deletedAt),
        ),
      );
    if (matched) throw rule('line_matched', 'That statement line is already matched');
    const out = new Decimal(line.withdrawal).gt(0);
    const amount = toMoneyString(out ? line.withdrawal : line.deposit);
    const narration =
      input.narration?.trim() ||
      [line.description, line.reference].filter(Boolean).join(' — ') ||
      'Bank statement entry';
    const counter = {
      accountId: input.accountId,
      partyId: input.partyId ?? null,
      costCenterId: input.costCenterId ?? null,
    };
    const posted = await this.accounting.post(repo, {
      voucherType: out ? 'payment' : 'receipt',
      postingDate: line.txnDate,
      narration: narration.slice(0, 2000),
      partyId: input.partyId ?? null,
      sourceEntity: STATEMENT_LINE_SOURCE,
      sourceId: line.id,
      lines: out
        ? [
            { ...counter, debit: amount },
            { accountId: bank.accountId, credit: amount },
          ]
        : [
            { accountId: bank.accountId, debit: amount },
            { ...counter, credit: amount },
          ],
    });
    const entry = await this.entryOf(repo, posted.voucherId, bank.accountId);
    await this.reconcile(repo, bank.id, [{ ledgerEntryId: entry!, statementLineId: line.id }]);
    return posted;
  }
}
