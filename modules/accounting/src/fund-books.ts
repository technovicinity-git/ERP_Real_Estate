// Fund books and inter-book transfers (accounting.md §1.1, P5b-01). A book = a company row:
// `kind = 'company'` (the company's own books) or `kind = 'fund'` (money held for others — a
// group project's joint account, owned by `parent_company_id`). A voucher belongs to exactly
// one book (database guard, migration 0003); money between books moves only as an approved
// inter-book transfer = one voucher in each book:
//   paying book:    Dr counter (default acc.interbook_clearing)   Cr cash/bank
//   receiving book: Dr cash/bank (default acc.bank)               Cr counter (acc.interbook_clearing)
// Drafted in the paying book; approved by someone else (`acc.inter_book_transfer.approve`), who
// must also work in the receiving book. Modules with their own approval (group housing's overrun
// cover) call `transfer` to create and post in one step.
import { AppError, Decimal, todayIn, toMoneyString } from '@nexus/contracts';
import { companies, newId, type RepoContext, userCompanyAccess } from '@nexus/db';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';

import { accAccountMappings, accAccounts, accInterBookTransfers, accVouchers } from './schema.js';
import type { AccountingService, NumberIssuer } from './service.js';

export const INTER_BOOK_SOURCE = 'accounting.inter_book_transfer';
const DOC_TYPE = 'acc.inter_book_transfer';
const JOINT_ACCOUNT_TEMPLATE = 'project_joint_account';

export interface BookRow {
  id: string;
  code: string;
  name: string;
  kind: 'company' | 'fund';
  parentCompanyId: string | null;
  projectId: string | null;
  closedAt: string | null;
}

export interface TransferInput {
  toCompanyId: string;
  transferDate: string;
  amount: string;
  purpose: string;
  fromAccountId: string;
  fromCounterAccountId?: string | null | undefined;
  toAccountId?: string | null | undefined;
  toCounterAccountId?: string | null | undefined;
  sourceEntity?: string | null | undefined;
  sourceId?: string | null | undefined;
}

export interface OpenFundBookInput {
  /** The project the book holds money for (one fund book per project). */
  projectId: string;
  code: string;
  name: string;
  /** Today in the book (fiscal year to open); default Asia/Dhaka today. */
  today?: string;
}

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const notFound = () => new AppError('NOT_FOUND', 'Transfer not found');

type Transfer = typeof accInterBookTransfers.$inferSelect;

const bookColumns = {
  id: companies.id,
  code: companies.code,
  name: companies.name,
  kind: companies.kind,
  parentCompanyId: companies.parentCompanyId,
  projectId: companies.projectId,
  closedAt: companies.closedAt,
};
const toBook = (r: {
  id: string;
  code: string;
  name: string;
  kind: string;
  parentCompanyId: string | null;
  projectId: string | null;
  closedAt: Date | null;
}): BookRow => ({
  ...r,
  kind: r.kind === 'fund' ? 'fund' : 'company',
  closedAt: r.closedAt ? r.closedAt.toISOString() : null,
});

export class FundBookService {
  constructor(
    private readonly accounting: AccountingService,
    private readonly numbering: NumberIssuer,
  ) {}

  private companyOf(repo: RepoContext): string {
    if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
    return repo.companyId;
  }

  /** The same transaction, working in another book. */
  private inBook(repo: RepoContext, companyId: string): RepoContext {
    return { ...repo, companyId, companyIds: repo.companyIds, allCompanies: false };
  }

  /** System work (no user) may use any book; a user only the books they were granted. */
  private assertAccess(repo: RepoContext, companyId: string, path = 'toCompanyId') {
    if (repo.userId && !repo.companyIds.includes(companyId))
      throw new AppError('FORBIDDEN', 'You don’t work in that book', {
        details: [{ path, code: 'no_access', message: 'You don’t work in that book' }],
      });
  }

  async book(repo: RepoContext, id: string): Promise<BookRow> {
    const [row] = await repo.tx
      .select(bookColumns)
      .from(companies)
      .where(and(eq(companies.id, id), isNull(companies.deletedAt)));
    if (!row) throw new AppError('NOT_FOUND', 'Book not found');
    return toBook(row);
  }

  /** The books the user works in: their companies and fund books (company books first). */
  async books(repo: RepoContext): Promise<BookRow[]> {
    if (!repo.companyIds.length) return [];
    const rows = await repo.tx
      .select(bookColumns)
      .from(companies)
      .where(and(inArray(companies.id, [...repo.companyIds]), isNull(companies.deletedAt)))
      .orderBy(companies.kind, companies.code);
    return rows.map(toBook);
  }

  /** The fund book holding a project's money, if opened. */
  async fundBookOf(repo: RepoContext, projectId: string): Promise<BookRow | null> {
    const [row] = await repo.tx
      .select(bookColumns)
      .from(companies)
      .where(
        and(
          eq(companies.projectId, projectId),
          eq(companies.kind, 'fund'),
          isNull(companies.deletedAt),
        ),
      );
    return row ? toBook(row) : null;
  }

  /**
   * Opens the joint account of a project: a fund book owned by the request's company, with the
   * "Project Joint Account" chart, the fiscal year containing today, default mappings and
   * number series. Idempotent per project. The acting user is granted the new book (others
   * through Users & access, 09 §2.5).
   */
  async openFundBook(repo: RepoContext, input: OpenFundBookInput): Promise<BookRow> {
    const parentId = this.companyOf(repo);
    const existing = await this.fundBookOf(repo, input.projectId);
    if (existing) return existing;
    const [parent] = await repo.tx
      .select({ kind: companies.kind, fiscalYearStart: companies.fiscalYearStart })
      .from(companies)
      .where(eq(companies.id, parentId));
    if (!parent) throw new AppError('NOT_FOUND', 'Company not found');
    if (parent.kind !== 'company')
      throw rule('fund_of_fund', 'A fund book is opened from the company’s own books');
    const now = new Date();
    const id = newId();
    await repo.tx.insert(companies).values({
      id,
      tenantId: repo.tenantId,
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
      code: input.code,
      name: input.name,
      kind: 'fund',
      parentCompanyId: parentId,
      projectId: input.projectId,
      fiscalYearStart: parent.fiscalYearStart,
    });
    if (repo.userId) {
      await repo.tx.insert(userCompanyAccess).values({
        id: newId(),
        tenantId: repo.tenantId,
        createdAt: now,
        createdBy: repo.userId,
        userId: repo.userId,
        companyId: id,
      });
    }
    const fund = this.inBook({ ...repo, companyIds: [...repo.companyIds, id] }, id);
    await this.accounting.setup(fund, {
      template: JOINT_ACCOUNT_TEMPLATE,
      fiscalYearStartMonth: parent.fiscalYearStart,
      ...(input.today ? { today: input.today } : {}),
    });
    await this.accounting.audit(repo, 'create', 'accounting.fund_book', id, {
      projectId: input.projectId,
      code: input.code,
      name: input.name,
      parentCompanyId: parentId,
    });
    return this.book(repo, id);
  }

  /** Closes a fund book: no new postings (the project closure checks the balance first). */
  async closeFundBook(repo: RepoContext, companyId: string) {
    const book = await this.book(repo, companyId);
    if (book.kind !== 'fund') throw rule('not_a_fund', 'Only a fund book is closed this way');
    if (book.closedAt) return book;
    await repo.tx
      .update(companies)
      .set({ closedAt: new Date(), updatedAt: new Date(), updatedBy: repo.userId })
      .where(eq(companies.id, companyId));
    await this.accounting.audit(repo, 'update', 'accounting.fund_book', companyId, {
      closed: true,
    });
    return this.book(repo, companyId);
  }

  // ---------------------------------------------------------------- accounts of a book

  private async mappedAccount(repo: RepoContext, companyId: string, key: string) {
    const [row] = await repo.tx
      .select({ accountId: accAccountMappings.accountId })
      .from(accAccountMappings)
      .where(
        and(
          eq(accAccountMappings.companyId, companyId),
          eq(accAccountMappings.mappingKey, key),
          isNull(accAccountMappings.deletedAt),
        ),
      );
    return row?.accountId ?? null;
  }

  /** Postable accounts of a book the user works in, with the transfer defaults. */
  async bookAccounts(repo: RepoContext, companyId: string) {
    this.assertAccess(repo, companyId, 'companyId');
    const book = await this.book(repo, companyId);
    const items = await repo.tx
      .select({
        id: accAccounts.id,
        code: accAccounts.code,
        name: accAccounts.name,
        nameBn: accAccounts.nameBn,
        accountType: accAccounts.accountType,
        parentId: accAccounts.parentId,
        isGroup: accAccounts.isGroup,
        control: accAccounts.control,
        cashBank: accAccounts.cashBank,
        requiresCostCenter: accAccounts.requiresCostCenter,
        active: accAccounts.active,
      })
      .from(accAccounts)
      .where(
        and(
          eq(accAccounts.companyId, companyId),
          eq(accAccounts.isGroup, false),
          eq(accAccounts.active, true),
          isNull(accAccounts.deletedAt),
        ),
      )
      .orderBy(accAccounts.code);
    return {
      book,
      items,
      defaults: {
        accountId: await this.mappedAccount(repo, companyId, 'acc.bank'),
        counterAccountId: await this.mappedAccount(repo, companyId, 'acc.interbook_clearing'),
      },
    };
  }

  private async assertAccount(
    repo: RepoContext,
    companyId: string,
    id: string,
    path: string,
    cashBank: boolean,
  ) {
    const [a] = await repo.tx
      .select({
        companyId: accAccounts.companyId,
        isGroup: accAccounts.isGroup,
        active: accAccounts.active,
        cashBank: accAccounts.cashBank,
        requiresCostCenter: accAccounts.requiresCostCenter,
        control: accAccounts.control,
      })
      .from(accAccounts)
      .where(and(eq(accAccounts.id, id), isNull(accAccounts.deletedAt)));
    const fail = (code: string, message: string) =>
      new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
    if (!a || a.companyId !== companyId) throw fail('other_book', 'Choose an account of this book');
    if (a.isGroup || !a.active) throw fail('not_postable', 'Choose an active ledger account');
    if (cashBank && a.cashBank === 'none')
      throw fail('not_cash_bank', 'Choose a cash or bank account');
    if (!cashBank && a.cashBank !== 'none')
      throw fail('cash_bank', 'The other side can’t be a cash or bank account');
    if (a.requiresCostCenter)
      throw fail('cost_center', 'Choose an account that doesn’t need a cost centre');
    if (a.control !== 'none')
      throw fail('control_account', 'Choose an account that isn’t a party control account');
  }

  // ---------------------------------------------------------------- transfers

  private async row(repo: RepoContext, id: string, lock = false): Promise<Transfer> {
    const q = repo.tx
      .select()
      .from(accInterBookTransfers)
      .where(
        and(
          eq(accInterBookTransfers.id, id),
          isNull(accInterBookTransfers.deletedAt),
          // Visible from either book.
          or(
            eq(accInterBookTransfers.companyId, this.companyOf(repo)),
            eq(accInterBookTransfers.toCompanyId, this.companyOf(repo)),
          ),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw notFound();
    return row;
  }

  private async views(repo: RepoContext, rows: readonly Transfer[]) {
    if (!rows.length) return [];
    const bookIds = [...new Set(rows.flatMap((r) => [r.companyId, r.toCompanyId]))];
    const books = new Map(
      (await repo.tx.select(bookColumns).from(companies).where(inArray(companies.id, bookIds))).map(
        (b) => [b.id, toBook(b)],
      ),
    );
    const accountIds = [
      ...new Set(
        rows.flatMap((r) => [
          r.fromAccountId,
          r.fromCounterAccountId,
          r.toAccountId,
          r.toCounterAccountId,
        ]),
      ),
    ];
    const accounts = new Map(
      (
        await repo.tx
          .select({ id: accAccounts.id, code: accAccounts.code, name: accAccounts.name })
          .from(accAccounts)
          .where(inArray(accAccounts.id, accountIds))
      ).map((a) => [a.id, a]),
    );
    const voucherIds = rows.flatMap((r) =>
      [r.fromVoucherId, r.toVoucherId].filter((v): v is string => Boolean(v)),
    );
    const vouchers = new Map(
      voucherIds.length
        ? (
            await repo.tx
              .select({ id: accVouchers.id, docNo: accVouchers.docNo })
              .from(accVouchers)
              .where(inArray(accVouchers.id, voucherIds))
          ).map((v) => [v.id, { id: v.id, docNo: v.docNo ?? '' }])
        : [],
    );
    const account = (id: string) => accounts.get(id) ?? { id, code: '', name: '' };
    return rows.map((r) => ({
      id: r.id,
      docNo: r.docNo,
      version: r.version,
      fromBook: books.get(r.companyId)!,
      toBook: books.get(r.toCompanyId)!,
      transferDate: r.transferDate,
      amount: toMoneyString(new Decimal(r.amount)),
      purpose: r.purpose,
      fromAccount: account(r.fromAccountId),
      fromCounterAccount: account(r.fromCounterAccountId),
      toAccount: account(r.toAccountId),
      toCounterAccount: account(r.toCounterAccountId),
      status: r.status as 'draft' | 'posted' | 'cancelled',
      createdBy: r.createdBy,
      createdAt: r.createdAt.toISOString(),
      approvedBy: r.approvedBy,
      approvedAt: r.approvedAt ? r.approvedAt.toISOString() : null,
      fromVoucher: r.fromVoucherId ? (vouchers.get(r.fromVoucherId) ?? null) : null,
      toVoucher: r.toVoucherId ? (vouchers.get(r.toVoucherId) ?? null) : null,
      sourceEntity: r.sourceEntity,
      sourceId: r.sourceId,
      cancelReason: r.cancelReason,
    }));
  }

  /** Transfers paid from or received into the request's book, newest first. */
  async list(repo: RepoContext, query: { status?: string | undefined } = {}) {
    const book = this.companyOf(repo);
    const rows = await repo.tx
      .select()
      .from(accInterBookTransfers)
      .where(
        and(
          isNull(accInterBookTransfers.deletedAt),
          or(
            eq(accInterBookTransfers.companyId, book),
            eq(accInterBookTransfers.toCompanyId, book),
          ),
          ...(query.status ? [eq(accInterBookTransfers.status, query.status)] : []),
        ),
      )
      .orderBy(desc(accInterBookTransfers.transferDate), desc(accInterBookTransfers.createdAt))
      .limit(500);
    return this.views(repo, rows);
  }

  async get(repo: RepoContext, id: string) {
    const [view] = await this.views(repo, [await this.row(repo, id)]);
    return view!;
  }

  /** Drafts a transfer paid from the request's book. */
  async create(repo: RepoContext, input: TransferInput) {
    const from = this.companyOf(repo);
    this.assertAccess(repo, input.toCompanyId);
    if (input.toCompanyId === from)
      throw rule('same_book', 'Choose another book to transfer to', 'toCompanyId');
    const [fromBook, toBook] = [
      await this.book(repo, from),
      await this.book(repo, input.toCompanyId),
    ];
    // Fund books exist only inside one company group: company ↔ its fund book, or two fund
    // books of the same company. Company ↔ company is inter-company (later).
    const related =
      (fromBook.kind === 'fund' || toBook.kind === 'fund') &&
      (fromBook.parentCompanyId === toBook.id ||
        toBook.parentCompanyId === fromBook.id ||
        (fromBook.parentCompanyId !== null && fromBook.parentCompanyId === toBook.parentCompanyId));
    if (!related)
      throw rule(
        'unrelated_books',
        'Transfers move money between a company and its fund books only',
        'toCompanyId',
      );
    for (const b of [fromBook, toBook])
      if (b.closedAt) throw rule('book_closed', `${b.name} is closed: no new postings`);
    const amount = new Decimal(input.amount);
    if (!amount.isFinite() || amount.lte(0))
      throw new AppError('VALIDATION_FAILED', 'Enter an amount above zero', {
        details: [{ path: 'amount', code: 'positive', message: 'Enter an amount above zero' }],
      });
    const fromCounter =
      input.fromCounterAccountId ??
      (await this.mappedAccount(repo, from, 'acc.interbook_clearing'));
    const toAccount = input.toAccountId ?? (await this.mappedAccount(repo, toBook.id, 'acc.bank'));
    const toCounter =
      input.toCounterAccountId ??
      (await this.mappedAccount(repo, toBook.id, 'acc.interbook_clearing'));
    const missing = (path: string, book: string) =>
      new AppError('VALIDATION_FAILED', `Choose the account in ${book}`, {
        details: [
          {
            path,
            code: 'required',
            message: `Map acc.interbook_clearing / acc.bank in ${book} or choose one`,
          },
        ],
      });
    if (!fromCounter) throw missing('fromCounterAccountId', fromBook.name);
    if (!toAccount) throw missing('toAccountId', toBook.name);
    if (!toCounter) throw missing('toCounterAccountId', toBook.name);
    await this.assertAccount(repo, from, input.fromAccountId, 'fromAccountId', true);
    await this.assertAccount(repo, from, fromCounter, 'fromCounterAccountId', false);
    await this.assertAccount(repo, toBook.id, toAccount, 'toAccountId', true);
    await this.assertAccount(repo, toBook.id, toCounter, 'toCounterAccountId', false);
    const { number } = await this.numbering.next(repo.tx, {
      companyId: from,
      docType: DOC_TYPE,
      date: input.transferDate,
    });
    const id = newId();
    await repo.tx.insert(accInterBookTransfers).values({
      id,
      ...this.accounting.stamp(repo),
      docNo: number,
      toCompanyId: toBook.id,
      transferDate: input.transferDate,
      amount: toMoneyString(amount),
      purpose: input.purpose.trim(),
      fromAccountId: input.fromAccountId,
      fromCounterAccountId: fromCounter,
      toAccountId: toAccount,
      toCounterAccountId: toCounter,
      sourceEntity: input.sourceEntity ?? null,
      sourceId: input.sourceId ?? null,
    });
    await this.accounting.audit(repo, 'create', INTER_BOOK_SOURCE, id, {
      docNo: number,
      toCompanyId: toBook.id,
      amount: toMoneyString(amount),
    });
    return this.get(repo, id);
  }

  /**
   * Approves a draft: posts the paying book's voucher (payment) and the receiving book's
   * voucher (receipt) in this transaction. `selfApproval` only for module-approved transfers.
   */
  async approve(
    repo: RepoContext,
    id: string,
    input: { version?: number; selfApproval?: boolean } = {},
  ) {
    const t = await this.row(repo, id, true);
    if (t.companyId !== this.companyOf(repo))
      throw rule('approve_in_paying_book', 'Approve the transfer in the paying book');
    if (input.version !== undefined && input.version !== t.version)
      throw new AppError('VERSION_CONFLICT', 'Someone changed this transfer: reload and try again');
    if (t.status !== 'draft') throw rule('not_draft', `Transfer ${t.docNo} is ${t.status}`);
    if (!input.selfApproval && repo.userId && t.createdBy === repo.userId)
      throw rule('self_approval', 'Someone other than the person who drafted it must approve it');
    this.assertAccess(repo, t.toCompanyId);
    const narration = `${t.docNo}: ${t.purpose}`;
    const source = { sourceEntity: INTER_BOOK_SOURCE, sourceId: t.id };
    const paid = await this.accounting.post(repo, {
      voucherType: 'payment',
      postingDate: t.transferDate,
      narration,
      ...source,
      lines: [
        { accountId: t.fromCounterAccountId, debit: t.amount, credit: '0', narration },
        { accountId: t.fromAccountId, debit: '0', credit: t.amount, narration },
      ],
    });
    const received = await this.accounting.post(this.inBook(repo, t.toCompanyId), {
      voucherType: 'receipt',
      postingDate: t.transferDate,
      narration,
      ...source,
      lines: [
        { accountId: t.toAccountId, debit: t.amount, credit: '0', narration },
        { accountId: t.toCounterAccountId, debit: '0', credit: t.amount, narration },
      ],
    });
    const now = new Date();
    await repo.tx
      .update(accInterBookTransfers)
      .set({
        status: 'posted',
        approvedBy: repo.userId,
        approvedAt: now,
        fromVoucherId: paid.voucherId,
        toVoucherId: received.voucherId,
        version: t.version + 1,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(accInterBookTransfers.id, t.id));
    await this.accounting.audit(repo, 'approve', INTER_BOOK_SOURCE, t.id, {
      fromVoucher: paid.docNo,
      toVoucher: received.docNo,
    });
    return this.get(repo, t.id);
  }

  async cancel(repo: RepoContext, id: string, input: { version: number; reason: string }) {
    const t = await this.row(repo, id, true);
    if (t.companyId !== this.companyOf(repo))
      throw rule('cancel_in_paying_book', 'Cancel the transfer in the paying book');
    if (input.version !== t.version)
      throw new AppError('VERSION_CONFLICT', 'Someone changed this transfer: reload and try again');
    if (t.status !== 'draft')
      throw rule('not_draft', `Transfer ${t.docNo} is ${t.status}: reverse its vouchers instead`);
    await repo.tx
      .update(accInterBookTransfers)
      .set({
        status: 'cancelled',
        cancelReason: input.reason.trim(),
        version: t.version + 1,
        updatedAt: new Date(),
        updatedBy: repo.userId,
      })
      .where(eq(accInterBookTransfers.id, t.id));
    await this.accounting.audit(repo, 'transition', INTER_BOOK_SOURCE, t.id, {
      status: 'cancelled',
      reason: input.reason,
    });
    return this.get(repo, t.id);
  }

  /** Module-approved transfer (e.g. overrun cover): drafted and posted in one step. */
  async transfer(repo: RepoContext, input: TransferInput) {
    const draft = await this.create(repo, {
      ...input,
      transferDate: input.transferDate || todayIn(),
    });
    return this.approve(repo, draft.id, { selfApproval: true });
  }
}
