// The joint account of a group project as the planning, funding and execution services see it
// (§0, §7, §8): the project's fund book (a `companies` row of kind `fund`, opened with the
// project), the request switched to that book for postings, the user's access to it, its
// cash/bank balance from the ledger, the money committed to funded tasks and a row lock that
// serialises funding checks (two tasks can't both use the same money).
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { FundBookPort } from './project-service.js';
import type { AccountingPort } from './sale-service.js';
import { ghTasks } from './schema.js';

export interface FundBook {
  id: string;
  code: string;
  name: string;
  closedAt: string | null;
}

/** accounting's fund book service with the one-step transfer modules use (structural). */
export interface FundTransferPort extends FundBookPort {
  transfer(
    repo: RepoContext,
    input: {
      toCompanyId: string;
      transferDate: string;
      amount: string;
      purpose: string;
      fromAccountId: string;
      fromCounterAccountId?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
    },
  ): Promise<{ id: string; docNo: string }>;
}

export interface FundsDeps {
  accounting: AccountingPort;
  fundBooks: FundTransferPort;
}

export const rule = (code: string, message: string, path?: string, extra?: object) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message, ...extra }] } : {}),
  });
export const invalid = (path: string, message: string, code = 'invalid') =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
export const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
export const D = (v: string | Decimal) => new Decimal(v);

export class ProjectFunds {
  constructor(readonly deps: FundsDeps) {}

  /** The project's joint account; 422 when it was never opened. */
  async book(repo: RepoContext, projectId: string): Promise<FundBook> {
    const b = await this.deps.fundBooks.fundBookOf(repo, projectId);
    if (!b)
      throw rule('no_fund_book', 'The project has no joint account yet (open it from the project)');
    const row = b as FundBook & { closedAt?: string | null };
    return { id: b.id, code: b.code, name: b.name, closedAt: row.closedAt ?? null };
  }

  /** A user works in the fund book only when granted (system jobs may use any book). */
  assertAccess(repo: RepoContext, book: FundBook) {
    if (repo.userId && !repo.companyIds.includes(book.id))
      throw new AppError('FORBIDDEN', 'You don’t have access to this joint account', {
        details: [
          { path: 'book', code: 'no_book_access', message: 'No access to the joint account' },
        ],
      });
  }

  assertOpen(book: FundBook) {
    if (book.closedAt) throw rule('book_closed', `${book.name} is closed: no new postings`);
  }

  /** The same transaction, working in the fund book. */
  inBook(repo: RepoContext, book: FundBook): RepoContext {
    return { ...repo, companyId: book.id, allCompanies: false };
  }

  /** Serialises money decisions on one book (funding checks) until the transaction ends. */
  async lock(repo: RepoContext, book: FundBook) {
    await repo.tx.execute(sql`select id from companies where id = ${book.id} for update`);
  }

  /** Cash and bank of the book from its ledger. */
  async balance(repo: RepoContext, book: FundBook) {
    const res = await repo.tx.execute<{ kind: string; amount: string }>(sql`
      select a.cash_bank as kind, coalesce(sum(le.debit - le.credit), 0)::text as amount
      from acc_ledger_entries le join acc_accounts a on a.id = le.account_id
      where le.company_id = ${book.id} and a.cash_bank in ('cash', 'bank')
      group by a.cash_bank`);
    const of = (k: string) => D(res.rows.find((r) => r.kind === k)?.amount ?? '0');
    const cash = of('cash');
    const bank = of('bank');
    return { cash: m2(cash), bank: m2(bank), balance: m2(cash.plus(bank)) };
  }

  /** Σ remaining cost (planned + cover − spent, ≥ 0) of funded and started tasks. */
  async committed(repo: RepoContext, projectId: string) {
    const rows = await repo.tx
      .select({ planned: ghTasks.plannedCost, covered: ghTasks.covered, spent: ghTasks.spent })
      .from(ghTasks)
      .where(
        and(
          eq(ghTasks.projectId, projectId),
          inArray(ghTasks.status, ['funded', 'in_progress']),
          isNull(ghTasks.deletedAt),
        ),
      );
    const total = rows.reduce(
      (a, r) => a.plus(Decimal.max(D(r.planned).plus(r.covered).minus(r.spent), D('0'))),
      D('0'),
    );
    return { committed: m2(total), tasks: rows.length };
  }

  /** Balance, committed and available = balance − committed. */
  async position(repo: RepoContext, projectId: string, book: FundBook) {
    const bal = await this.balance(repo, book);
    const c = await this.committed(repo, projectId);
    return {
      ...bal,
      committed: c.committed,
      committedTasks: c.tasks,
      available: m2(D(bal.balance).minus(c.committed)),
    };
  }

  /** Cash/bank accounts of the book (deposits in, expenses out). */
  async accounts(repo: RepoContext, book: FundBook) {
    return this.deps.accounting.cashBankAccounts(this.inBook(repo, book));
  }

  async assertCashBank(repo: RepoContext, book: FundBook, accountId: string) {
    const accounts = await this.accounts(repo, book);
    if (!accounts.some((a) => a.id === accountId))
      throw invalid('accountId', 'Choose a cash or bank account of the joint account', 'required');
  }
}
