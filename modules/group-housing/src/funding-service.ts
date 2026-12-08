// Funding of a group project through its joint account (08-MODULES/group-housing.md §7, §14;
// P5b-08; wireframe gh-joint-account-dashboard). Deposits are numbered in the developer company
// (series `gh.deposit`, `DP-…`) and posted in the project's fund book: Dr cash/bank / Cr member
// deposits (the member's party sub-ledger = the member ledger); they pay the oldest open
// installments first, the rest stays as an advance. Cancelling reverses the voucher and the
// allocations. Reconciliation (daily job `gh.reconcile_funding` and on demand) checks
//   (a) the book's cash/bank = Σ deposits − Σ task expenses ± inter-book transfers,
//   (b) the member deposits liability = Σ deposits, every entry on a member,
//   (c) every deposit has its posted voucher and every deposit voucher has its deposit,
// and stores each run; a difference is a needs-attention item.
import { AppError, toBusinessDate } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';

import { EVENT_AGGREGATE, reconciliationDifference } from './events.js';
import { D, type FundBook, invalid, m2, type ProjectFunds, rule } from './funds.js';
import { companyOf, holders, NoticeService } from './notice-service.js';
import {
  allocateOldestFirst,
  firstDay,
  monthOf,
  monthsFrom,
  plannedSpendByMonth,
  remainingOf,
  runway,
} from './plan-rules.js';
import type { PlanningService } from './planning-service.js';
import {
  ghDepositAllocations,
  ghMemberDeposits,
  ghMemberInstallments,
  ghMembers,
  ghProjectRequirements,
  ghReconciliationRuns,
  ghRoster,
  ghTasks,
  parties,
} from './schema.js';
import type { NumberIssuer } from './service.js';
import type { GroupHousingService } from './service.js';

export const DEPOSIT_ENTITY = 'group_housing.member_deposit';
export const DEPOSIT_DOC_TYPE = 'gh.deposit';
export const EXPENSE_ENTITY = 'group_housing.task_expense';
export const RECONCILE_JOB = 'gh.reconcile_funding';

/** Joint-account posting accounts (manifest `accountMappings`, joint account template). */
export const FUND_MAPPINGS = { deposits: 'gh.member_deposits' } as const;

type Deposit = typeof ghMemberDeposits.$inferSelect;
type CheckItem = {
  kind:
    | 'deposit_without_voucher'
    | 'voucher_without_deposit'
    | 'amount_mismatch'
    | 'other_movement'
    | 'no_member';
  ref: string;
  amount: string;
  date: string | null;
};

export class FundingService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly funds: ProjectFunds,
    private readonly planning: PlanningService,
    private readonly numbering: NumberIssuer,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  /** Project, its fund book and the user's access to it. */
  async context(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const book = await this.funds.book(repo, projectId);
    this.funds.assertAccess(repo, book);
    return { project: { id: project.id, code: project.code, name: project.name }, book };
  }

  private async settings(repo: RepoContext, projectId: string) {
    const [r] = await repo.tx
      .select({
        policy: ghProjectRequirements.overrunPolicy,
        show: ghProjectRequirements.showMemberAmounts,
      })
      .from(ghProjectRequirements)
      .where(
        and(
          eq(ghProjectRequirements.projectId, projectId),
          isNull(ghProjectRequirements.deletedAt),
        ),
      );
    return { policy: r?.policy ?? 'contingency_first', showMemberAmounts: r?.show ?? false };
  }

  /** Planned spend per month for the next 3 months (runway basis). */
  private async monthlySpend(repo: RepoContext, projectId: string) {
    const tasks = await repo.tx
      .select()
      .from(ghTasks)
      .where(
        and(
          eq(ghTasks.projectId, projectId),
          inArray(ghTasks.status, ['planned', 'funded', 'in_progress']),
          isNull(ghTasks.deletedAt),
        ),
      );
    const months = monthsFrom(monthOf(this.today()), 3);
    const byMonth = plannedSpendByMonth(
      tasks.map((t) => ({
        plannedStart: t.plannedStart,
        plannedEnd: t.plannedEnd,
        remaining: remainingOf(t.plannedCost, t.covered, t.spent),
      })),
      months,
    );
    return m2([...byMonth.values()].reduce((a, v) => a.plus(v), D('0')).dividedBy(3));
  }

  async dashboard(repo: RepoContext, projectId: string) {
    const { project, book } = await this.context(repo, projectId);
    const pos = await this.funds.position(repo, projectId, book);
    const monthlySpend = await this.monthlySpend(repo, projectId);
    const thisMonth = monthOf(this.today());
    const chartMonths = monthsBack(thisMonth, 12);
    const inst = await this.planning.installments(repo, projectId);
    const byMonth = new Map<
      string,
      { expected: ReturnType<typeof D>; paid: ReturnType<typeof D> }
    >();
    for (const i of inst) {
      const m = monthOf(i.month);
      const cur = byMonth.get(m) ?? { expected: D('0'), paid: D('0') };
      byMonth.set(m, { expected: cur.expected.plus(i.amount), paid: cur.paid.plus(i.paid) });
    }
    const monthRows = inst.filter((i) => monthOf(i.month) === thisMonth);
    const perMember = new Map<
      string,
      { amount: ReturnType<typeof D>; paid: ReturnType<typeof D> }
    >();
    for (const i of monthRows) {
      const cur = perMember.get(i.rosterId) ?? { amount: D('0'), paid: D('0') };
      perMember.set(i.rosterId, { amount: cur.amount.plus(i.amount), paid: cur.paid.plus(i.paid) });
    }
    const overdue = new Set(
      inst
        .filter((i) => monthOf(i.month) < thisMonth && D(i.paid).lt(i.amount))
        .map((i) => i.rosterId),
    );
    const last6 = monthsBack(thisMonth, 6);
    const paid6 = last6.reduce((a, m) => a.plus(byMonth.get(m)?.paid ?? D('0')), D('0'));
    const [run] = await repo.tx
      .select()
      .from(ghReconciliationRuns)
      .where(
        and(eq(ghReconciliationRuns.projectId, projectId), isNull(ghReconciliationRuns.deletedAt)),
      )
      .orderBy(desc(ghReconciliationRuns.runAt))
      .limit(1);
    const settings = await this.settings(repo, projectId);
    const r = runway(pos.available, monthlySpend);
    return {
      project,
      book,
      asOf: this.now().toISOString(),
      balance: pos.balance,
      bank: pos.bank,
      cash: pos.cash,
      committed: pos.committed,
      committedTasks: pos.committedTasks,
      available: pos.available,
      runway: {
        months: D(pos.available).lte(0) ? '0.0' : r.months,
        capped: r.capped,
        monthlySpend,
      },
      month: {
        month: thisMonth,
        expected: m2(byMonth.get(thisMonth)?.expected ?? D('0')),
        paid: m2(byMonth.get(thisMonth)?.paid ?? D('0')),
        membersPaid: [...perMember.values()].filter((v) => v.paid.gte(v.amount)).length,
        membersDue: perMember.size,
        overdueMembers: overdue.size,
      },
      avgMonthlyCollection: m2(paid6.dividedBy(6)),
      hasPlan: inst.length > 0,
      chart: chartMonths.map((m) => ({
        month: m,
        expected: m2(byMonth.get(m)?.expected ?? D('0')),
        paid: m2(byMonth.get(m)?.paid ?? D('0')),
      })),
      reconciliation: run ? runView(run) : null,
      movements: await this.movements(repo, book),
      showMemberAmounts: settings.showMemberAmounts,
    };
  }

  /** The book's latest cash/bank movements (vouchers), newest first. */
  private async movements(repo: RepoContext, book: FundBook) {
    const res = await repo.tx.execute<{
      date: string;
      doc_no: string;
      narration: string | null;
      source: string | null;
      amount: string;
    }>(sql`
      select le.posting_date::text as date, le.doc_no, max(v.narration) as narration,
        max(le.source_entity) as source, sum(le.debit - le.credit)::text as amount
      from acc_ledger_entries le
      join acc_accounts a on a.id = le.account_id
      join acc_vouchers v on v.id = le.voucher_id
      where le.company_id = ${book.id} and a.cash_bank in ('cash', 'bank')
      group by le.voucher_id, le.posting_date, le.doc_no
      order by le.posting_date desc, le.doc_no desc
      limit 15`);
    return res.rows.map((r) => ({
      date: r.date,
      kind:
        r.source === DEPOSIT_ENTITY
          ? ('deposit' as const)
          : r.source === EXPENSE_ENTITY
            ? ('expense' as const)
            : r.source === 'accounting.inter_book_transfer'
              ? ('transfer' as const)
              : ('other' as const),
      text: r.narration ?? '',
      amount: m2(r.amount),
      voucherNo: r.doc_no,
    }));
  }

  /** Open installments due up to `month` of each roster member. */
  private async dues(repo: RepoContext, projectId: string, month: string) {
    const rows = await repo.tx
      .select({
        rosterId: ghMemberInstallments.rosterId,
        amount: ghMemberInstallments.amount,
        paid: ghMemberInstallments.paid,
      })
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          lte(ghMemberInstallments.month, firstDay(month)),
          isNull(ghMemberInstallments.deletedAt),
        ),
      );
    const out = new Map<string, ReturnType<typeof D>>();
    for (const r of rows)
      out.set(r.rosterId, (out.get(r.rosterId) ?? D('0')).plus(D(r.amount).minus(r.paid)));
    return out;
  }

  private async roster(repo: RepoContext, projectId: string, rosterId?: string) {
    return repo.tx
      .select({
        rosterId: ghRoster.id,
        memberId: ghMembers.id,
        partyId: ghMembers.partyId,
        memberNo: ghMembers.memberNo,
        name: parties.name,
        phone: parties.phone,
        units: ghRoster.unitsCount,
        status: ghRoster.status,
      })
      .from(ghRoster)
      .innerJoin(ghMembers, eq(ghMembers.id, ghRoster.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(
        and(
          eq(ghRoster.projectId, projectId),
          rosterId ? eq(ghRoster.id, rosterId) : undefined,
          isNull(ghRoster.deletedAt),
        ),
      )
      .orderBy(asc(ghMembers.memberNo));
  }

  async depositOptions(repo: RepoContext, projectId: string) {
    const { book } = await this.context(repo, projectId);
    const dues = await this.dues(repo, projectId, monthOf(this.today()));
    const roster = (await this.roster(repo, projectId)).filter((r) => r.status === 'active');
    const accounts = await this.funds.accounts(repo, book);
    return {
      book,
      accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: a.name })),
      members: roster.map((r) => ({
        rosterId: r.rosterId,
        memberNo: r.memberNo,
        name: r.name,
        phone: r.phone,
        units: r.units,
        due: m2(dues.get(r.rosterId) ?? D('0')),
      })),
    };
  }

  private async deposit(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghMemberDeposits)
      .where(
        and(
          eq(ghMemberDeposits.id, id),
          eq(ghMemberDeposits.companyId, repo.companyId ?? ''),
          isNull(ghMemberDeposits.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Deposit not found');
    return row;
  }

  private async views(repo: RepoContext, deps: readonly Deposit[]) {
    if (!deps.length) return [];
    const ids = deps.map((d) => d.id);
    const allocs = await repo.tx
      .select({
        depositId: ghDepositAllocations.depositId,
        month: ghMemberInstallments.month,
        amount: ghDepositAllocations.amount,
      })
      .from(ghDepositAllocations)
      .innerJoin(
        ghMemberInstallments,
        eq(ghMemberInstallments.id, ghDepositAllocations.installmentId),
      )
      .where(
        and(inArray(ghDepositAllocations.depositId, ids), isNull(ghDepositAllocations.deletedAt)),
      )
      .orderBy(asc(ghMemberInstallments.month));
    const vids = deps.map((d) => d.voucherId).filter((v): v is string => !!v);
    const vouchers = vids.length
      ? (
          await repo.tx.execute<{ id: string; doc_no: string }>(
            sql`select id, doc_no from acc_vouchers where id in (${sql.join(
              vids.map((v) => sql`${v}::uuid`),
              sql`, `,
            )})`,
          )
        ).rows
      : [];
    const vmap = new Map(vouchers.map((v) => [v.id, v.doc_no]));
    const members = new Map(
      (
        await repo.tx
          .select({ id: ghMembers.id, memberNo: ghMembers.memberNo, name: parties.name })
          .from(ghMembers)
          .innerJoin(parties, eq(parties.id, ghMembers.partyId))
          .where(inArray(ghMembers.id, [...new Set(deps.map((d) => d.memberId))]))
      ).map((m) => [m.id, m]),
    );
    return deps.map((d) => ({
      id: d.id,
      docNo: d.docNo,
      date: d.depositDate,
      amount: d.amount,
      mode: d.mode as 'cash',
      member: {
        rosterId: d.rosterId,
        memberNo: members.get(d.memberId)?.memberNo ?? '',
        name: members.get(d.memberId)?.name ?? '',
      },
      status: d.status as 'received',
      voucher:
        d.voucherId && vmap.get(d.voucherId)
          ? { id: d.voucherId, docNo: vmap.get(d.voucherId)! }
          : null,
      allocations:
        d.status === 'received'
          ? allocs
              .filter((a) => a.depositId === d.id)
              .map((a) => ({ month: monthOf(a.month), amount: a.amount }))
          : [],
      unallocated: d.unallocated,
      cancelReason: d.cancelReason,
    }));
  }

  async depositView(repo: RepoContext, id: string) {
    const [v] = await this.views(repo, [await this.deposit(repo, id)]);
    return v!;
  }

  /** Open installments of a member, oldest first (advance pays future months too). */
  private async openInstallments(repo: RepoContext, rosterId: string) {
    const rows = await repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.rosterId, rosterId),
          isNull(ghMemberInstallments.deletedAt),
          sql`${ghMemberInstallments.paid} < ${ghMemberInstallments.amount}`,
        ),
      )
      .orderBy(asc(ghMemberInstallments.month), asc(ghMemberInstallments.createdAt))
      .for('update');
    return rows.map((r) => ({ id: r.id, month: r.month, open: m2(D(r.amount).minus(r.paid)) }));
  }

  /** A member's deposit into the joint account (`gh.deposit.create`). */
  async record(
    repo: RepoContext,
    projectId: string,
    input: {
      rosterId: string;
      date: string;
      amount: string;
      mode: 'cash' | 'cheque' | 'pay_order' | 'bank_transfer' | 'mobile_banking';
      accountId: string;
      chequeNo?: string | null | undefined;
      chequeDate?: string | null | undefined;
      bankName?: string | null | undefined;
      referenceNo?: string | null | undefined;
      remarks?: string | null | undefined;
    },
  ) {
    const { book } = await this.context(repo, projectId);
    this.funds.assertOpen(book);
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    const amount = m2(input.amount);
    if (D(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    const [member] = await this.roster(repo, projectId, input.rosterId);
    if (!member)
      throw invalid('rosterId', 'Choose a member of this project’s roster', 'not_on_roster');
    if (member.status !== 'active')
      throw rule(
        'member_not_active',
        `${member.memberNo} is no longer active on the roster`,
        'rosterId',
      );
    await this.funds.assertCashBank(repo, book, input.accountId);
    const docNo = (
      await this.numbering.next(repo.tx, {
        companyId: repo.companyId ?? '',
        docType: DEPOSIT_DOC_TYPE,
        date: input.date,
      })
    ).number;
    const id = newId();
    const fund = this.funds.inBook(repo, book);
    const narration = `Member deposit ${docNo} · ${member.memberNo} ${member.name}`;
    const cheque = input.mode === 'cheque' || input.mode === 'pay_order';
    const posted = await this.funds.deps.accounting.post(fund, {
      voucherType: 'receipt',
      postingDate: input.date,
      narration,
      partyId: member.partyId,
      sourceEntity: DEPOSIT_ENTITY,
      sourceId: id,
      lines: [
        {
          accountId: input.accountId,
          debit: amount,
          narration,
          ...(cheque
            ? {
                chequeNo: input.chequeNo?.trim() || null,
                chequeDate: input.chequeDate ?? input.date,
              }
            : {}),
        },
        {
          accountId: await this.funds.deps.accounting.mapping(fund, FUND_MAPPINGS.deposits),
          partyId: member.partyId,
          credit: amount,
          narration,
        },
      ],
    });
    const { allocations, unallocated } = allocateOldestFirst(
      await this.openInstallments(repo, member.rosterId),
      amount,
    );
    const stamp = this.gh.stamp(repo);
    await repo.tx.insert(ghMemberDeposits).values({
      id,
      ...stamp,
      projectId,
      fundBookId: book.id,
      rosterId: member.rosterId,
      memberId: member.memberId,
      partyId: member.partyId,
      docNo,
      depositDate: input.date,
      amount,
      mode: input.mode,
      accountId: input.accountId,
      chequeNo: cheque ? input.chequeNo?.trim() || null : null,
      chequeDate: cheque ? (input.chequeDate ?? input.date) : null,
      bankName: input.bankName?.trim() || null,
      referenceNo: input.referenceNo?.trim() || null,
      remarks: input.remarks?.trim() || null,
      voucherId: posted.voucherId,
      unallocated,
    });
    for (const a of allocations) {
      await repo.tx.insert(ghDepositAllocations).values({
        id: newId(),
        ...stamp,
        depositId: id,
        installmentId: a.id,
        amount: a.amount,
      });
      await repo.tx
        .update(ghMemberInstallments)
        .set({
          paid: sql`${ghMemberInstallments.paid} + ${a.amount}::numeric`,
          updatedAt: this.now(),
        })
        .where(eq(ghMemberInstallments.id, a.id));
    }
    await this.gh.audit(repo, 'create', DEPOSIT_ENTITY, id, {
      docNo,
      member: member.memberNo,
      amount,
      voucher: posted.docNo,
      allocations: allocations.map((a) => `${monthOf(a.month)}:${a.amount}`),
    });
    // Paid what was due → an apartment allotted to the member may be handed over (§16).
    if (allocations.some((a) => monthOf(a.month) <= monthOf(this.today())))
      await new NoticeService(this.now).announceHandoverReady(repo, { rosterId: member.rosterId });
    return this.depositView(repo, id);
  }

  /** Cancels a deposit (`gh.deposit.cancel`): voucher reversed, months unpaid again. */
  async cancel(repo: RepoContext, id: string, input: { reason: string }) {
    const d = await this.deposit(repo, id, true);
    const { book } = await this.context(repo, d.projectId);
    this.funds.assertOpen(book);
    if (d.status !== 'received')
      throw rule('deposit_cancelled', `Deposit ${d.docNo} is already cancelled`);
    if (d.voucherId)
      await this.funds.deps.accounting.reverse(
        this.funds.inBook(repo, book),
        d.voucherId,
        input.reason,
      );
    const allocs = await repo.tx
      .select()
      .from(ghDepositAllocations)
      .where(and(eq(ghDepositAllocations.depositId, id), isNull(ghDepositAllocations.deletedAt)));
    for (const a of allocs) {
      await repo.tx
        .update(ghMemberInstallments)
        .set({
          paid: sql`${ghMemberInstallments.paid} - ${a.amount}::numeric`,
          updatedAt: this.now(),
        })
        .where(eq(ghMemberInstallments.id, a.installmentId));
    }
    await repo.tx
      .update(ghDepositAllocations)
      .set({ deletedAt: this.now() })
      .where(eq(ghDepositAllocations.depositId, id));
    await repo.tx
      .update(ghMemberDeposits)
      .set({
        status: 'cancelled',
        cancelledOn: this.today(),
        cancelReason: input.reason.trim(),
        version: d.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghMemberDeposits.id, id));
    await this.gh.audit(repo, 'update', DEPOSIT_ENTITY, id, {
      cancelled: d.docNo,
      reason: input.reason,
    });
    return this.depositView(repo, id);
  }

  /** Expected vs paid per member per month of a year (monthly collection grid). */
  async collection(repo: RepoContext, projectId: string, year: number) {
    const { project } = await this.context(repo, projectId);
    const months = monthsFrom(`${year}-01`, 12);
    const inst = await repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          gte(ghMemberInstallments.month, `${year}-01-01`),
          lte(ghMemberInstallments.month, `${year}-12-01`),
          isNull(ghMemberInstallments.deletedAt),
        ),
      );
    const plan = await this.planning.activePlan(repo, projectId);
    const thisMonth = monthOf(this.today());
    const roster = await this.roster(repo, projectId);
    const rows = roster
      .filter((r) => r.status === 'active' || inst.some((i) => i.rosterId === r.rosterId))
      .map((r) => {
        const own = inst.filter((i) => i.rosterId === r.rosterId);
        const cells = months.map((month) => {
          const of = own.filter((i) => monthOf(i.month) === month);
          const expected = of.reduce((a, i) => a.plus(i.amount), D('0'));
          const paid = of.reduce((a, i) => a.plus(i.paid), D('0'));
          const state = expected.isZero()
            ? 'none'
            : paid.gte(expected)
              ? 'paid'
              : paid.gt(0)
                ? 'partial'
                : month > thisMonth
                  ? 'future'
                  : month === thisMonth
                    ? 'due'
                    : 'overdue';
          return { month, expected: m2(expected), paid: m2(paid), state: state as 'none' };
        });
        return {
          rosterId: r.rosterId,
          memberNo: r.memberNo,
          name: r.name,
          units: r.units,
          cells,
          expected: m2(cells.reduce((a, c) => a.plus(c.expected), D('0'))),
          paid: m2(cells.reduce((a, c) => a.plus(c.paid), D('0'))),
        };
      });
    return {
      project,
      year,
      months,
      method: (plan?.method as 'custom' | undefined) ?? null,
      rows,
      totals: months.map((month, i) => ({
        month,
        expected: m2(rows.reduce((a, r) => a.plus(r.cells[i]!.expected), D('0'))),
        paid: m2(rows.reduce((a, r) => a.plus(r.cells[i]!.paid), D('0'))),
      })),
    };
  }

  /** The member's statement in the joint account, schedule and deposits. */
  async ledger(repo: RepoContext, projectId: string, rosterId: string) {
    const { project, book } = await this.context(repo, projectId);
    const [member] = await this.roster(repo, projectId, rosterId);
    if (!member) throw new AppError('NOT_FOUND', 'Member not on this project’s roster');
    const fund = this.funds.inBook(repo, book);
    const account = await this.funds.deps.accounting.mapping(fund, FUND_MAPPINGS.deposits);
    const res = await repo.tx.execute<{
      date: string;
      doc_no: string;
      narration: string | null;
      debit: string;
      credit: string;
    }>(sql`
      select posting_date::text as date, doc_no, narration, debit::text, credit::text
      from acc_ledger_entries
      where company_id = ${book.id} and account_id = ${account} and party_id = ${member.partyId}
      order by posting_date, created_at, line_no`);
    let bal = D('0');
    const entries = res.rows.map((r) => {
      bal = bal.plus(r.credit).minus(r.debit);
      return {
        date: r.date,
        docNo: r.doc_no,
        narration: r.narration,
        debit: m2(r.debit),
        credit: m2(r.credit),
        balance: m2(bal),
      };
    });
    const inst = (await this.planning.installments(repo, projectId, [rosterId])).filter(
      (i) => i.rosterId === rosterId,
    );
    const thisMonth = monthOf(this.today());
    const scheduled = inst.reduce((a, i) => a.plus(i.amount), D('0'));
    const dueRows = inst.filter((i) => monthOf(i.month) <= thisMonth);
    const dueToDate = dueRows.reduce((a, i) => a.plus(i.amount), D('0'));
    const overdue = inst
      .filter((i) => monthOf(i.month) < thisMonth)
      .reduce((a, i) => a.plus(D(i.amount).minus(i.paid)), D('0'));
    const deposits = await repo.tx
      .select()
      .from(ghMemberDeposits)
      .where(and(eq(ghMemberDeposits.rosterId, rosterId), isNull(ghMemberDeposits.deletedAt)))
      .orderBy(desc(ghMemberDeposits.depositDate), desc(ghMemberDeposits.createdAt));
    const received = deposits
      .filter((d) => d.status === 'received')
      .reduce((a, d) => a.plus(d.amount), D('0'));
    const advance = deposits
      .filter((d) => d.status === 'received')
      .reduce((a, d) => a.plus(d.unallocated), D('0'));
    return {
      project,
      member: {
        rosterId: member.rosterId,
        memberNo: member.memberNo,
        name: member.name,
        phone: member.phone,
        units: member.units,
        status: member.status,
      },
      summary: {
        scheduled: m2(scheduled),
        dueToDate: m2(dueToDate),
        paid: m2(received),
        overdue: m2(overdue),
        advance: m2(advance),
      },
      entries,
      agrees: bal.eq(received),
      schedule: inst.map((i) => ({
        month: monthOf(i.month),
        amount: i.amount,
        paid: i.paid,
        kind: i.kind as 'plan',
      })),
      deposits: await this.views(repo, deposits),
    };
  }

  // ---------------------------------------------------------------- reconciliation

  /** Runs the three checks on the project's book and stores the result (`gh.reconcile.run`). */
  async reconcile(repo: RepoContext, projectId: string, trigger: 'job' | 'user' = 'user') {
    const { book } = await this.context(repo, projectId);
    const fund = this.funds.inBook(repo, book);
    const depositsAccount = await this.funds.deps.accounting.mapping(fund, FUND_MAPPINGS.deposits);
    const deposits = await repo.tx
      .select()
      .from(ghMemberDeposits)
      .where(and(eq(ghMemberDeposits.projectId, projectId), isNull(ghMemberDeposits.deletedAt)));
    const received = deposits.filter((d) => d.status === 'received');
    const sumReceived = received.reduce((a, d) => a.plus(d.amount), D('0'));
    // (a) cash/bank against the records that move it.
    const bal = await this.funds.balance(repo, book);
    const flows = await repo.tx.execute<{ source: string | null; amount: string }>(sql`
      select le.source_entity as source, coalesce(sum(le.debit - le.credit), 0)::text as amount
      from acc_ledger_entries le join acc_accounts a on a.id = le.account_id
      where le.company_id = ${book.id} and a.cash_bank in ('cash', 'bank')
      group by le.source_entity`);
    const expenses = await repo.tx.execute<{ amount: string }>(sql`
      select coalesce(sum(amount), 0)::text as amount from gh_task_expenses
      where project_id = ${projectId} and status = 'posted' and deleted_at is null`);
    const transfers = await repo.tx.execute<{ amount: string }>(sql`
      select coalesce(sum(case when to_company_id = ${book.id} then amount else -amount end), 0)::text as amount
      from acc_inter_book_transfers
      where status = 'posted' and deleted_at is null and (company_id = ${book.id} or to_company_id = ${book.id})`);
    // Replacement settlements (P5b-10): paid-in moved off the outgoing member, refunds paid out.
    const settled = await repo.tx.execute<{
      paid_in: string;
      direct: string;
      refunded: string;
    }>(sql`
      select coalesce(sum(s.paid_in), 0)::text as paid_in,
        coalesce(sum(s.direct_payment), 0)::text as direct,
        coalesce((select sum(r.amount) from gh_settlement_refunds r
          join gh_settlements x on x.id = r.settlement_id
          where x.project_id = ${projectId} and r.paid_on is not null and r.deleted_at is null), 0)::text as refunded
      from gh_settlements s
      where s.project_id = ${projectId} and s.deleted_at is null and s.voucher_id is not null`);
    const st = settled.rows[0] ?? { paid_in: '0', direct: '0', refunded: '0' };
    const expectedA = sumReceived
      .minus(expenses.rows[0]?.amount ?? '0')
      .plus(transfers.rows[0]?.amount ?? '0')
      .minus(st.refunded);
    const known = new Set([
      DEPOSIT_ENTITY,
      EXPENSE_ENTITY,
      'accounting.inter_book_transfer',
      'group_housing.settlement_refund',
    ]);
    const itemsA: CheckItem[] = flows.rows
      .filter((f) => !known.has(f.source ?? '') && !D(f.amount).isZero())
      .map((f) => ({
        kind: 'other_movement',
        ref: f.source ?? 'manual',
        amount: m2(f.amount),
        date: null,
      }));
    const diffA = D(bal.balance).minus(expectedA);
    // (b) member deposits liability = Σ deposits; every entry on a member.
    const liab = await repo.tx.execute<{ party: string | null; amount: string }>(sql`
      select party_id as party, coalesce(sum(credit - debit), 0)::text as amount
      from acc_ledger_entries where company_id = ${book.id} and account_id = ${depositsAccount}
      group by party_id`);
    const liability = liab.rows.reduce((a, r) => a.plus(r.amount), D('0'));
    const itemsB: CheckItem[] = liab.rows
      .filter((r) => !r.party && !D(r.amount).isZero())
      .map((r) => ({ kind: 'no_member', ref: 'no member', amount: m2(r.amount), date: null }));
    const expectedB = sumReceived.minus(st.paid_in).plus(st.direct);
    const diffB = liability.minus(expectedB);
    // (c) every deposit has its voucher, every deposit voucher its deposit (net per deposit id).
    const posted = await repo.tx.execute<{
      source_id: string;
      amount: string;
      doc_no: string;
      date: string;
    }>(sql`
      select source_id, coalesce(sum(credit - debit), 0)::text as amount, min(doc_no) as doc_no,
        min(posting_date)::text as date
      from acc_ledger_entries
      where company_id = ${book.id} and source_entity = ${DEPOSIT_ENTITY} and account_id = ${depositsAccount}
      group by source_id`);
    const postedBy = new Map(posted.rows.map((p) => [p.source_id, p]));
    const byId = new Map(deposits.map((d) => [d.id, d]));
    const itemsC: CheckItem[] = [];
    for (const d of deposits) {
      const net = D(postedBy.get(d.id)?.amount ?? '0');
      const want = d.status === 'received' ? D(d.amount) : D('0');
      if (net.eq(want)) continue;
      itemsC.push({
        kind: net.isZero() ? 'deposit_without_voucher' : 'amount_mismatch',
        ref: d.docNo,
        amount: m2(want.minus(net)),
        date: d.depositDate,
      });
    }
    for (const p of posted.rows)
      if (!byId.has(p.source_id) && !D(p.amount).isZero())
        itemsC.push({
          kind: 'voucher_without_deposit',
          ref: p.doc_no,
          amount: m2(p.amount),
          date: p.date,
        });
    const postedTotal = posted.rows.reduce((a, p) => a.plus(p.amount), D('0'));
    const checks = [
      {
        key: 'a' as const,
        ok: diffA.isZero() && !itemsA.length,
        expected: m2(expectedA),
        actual: bal.balance,
        difference: m2(diffA),
        items: itemsA,
      },
      {
        key: 'b' as const,
        ok: diffB.isZero() && !itemsB.length,
        expected: m2(expectedB),
        actual: m2(liability),
        difference: m2(diffB),
        items: itemsB,
      },
      {
        key: 'c' as const,
        ok: !itemsC.length,
        expected: m2(sumReceived),
        actual: m2(postedTotal),
        difference: m2(postedTotal.minus(sumReceived)),
        items: itemsC,
      },
    ];
    const id = newId();
    const [previous] = await repo.tx
      .select({ status: ghReconciliationRuns.status })
      .from(ghReconciliationRuns)
      .where(
        and(eq(ghReconciliationRuns.projectId, projectId), isNull(ghReconciliationRuns.deletedAt)),
      )
      .orderBy(desc(ghReconciliationRuns.runAt))
      .limit(1);
    const run = {
      id,
      ...this.gh.stamp(repo),
      projectId,
      fundBookId: book.id,
      runAt: this.now(),
      trigger,
      status: checks.every((c) => c.ok) ? 'balanced' : 'difference',
      checks,
    };
    await repo.tx.insert(ghReconciliationRuns).values(run);
    // A new difference → those who reconcile are told (§16); not again while it stays.
    if (run.status === 'difference' && previous?.status !== 'difference') {
      const [p] = await repo.tx
        .execute<{ name: string }>(sql`select name from re_projects where id = ${projectId}`)
        .then((r) => r.rows);
      await publish(
        repo,
        reconciliationDifference,
        {
          runId: id,
          projectId,
          projectName: p?.name ?? '',
          cashDifference: checks[0]!.difference,
          depositsDifference: checks[1]!.difference,
          items: checks.reduce((n, c) => n + c.items.length, 0),
          notifyUserIds: await holders(repo, 'gh.reconcile.run'),
          companyId: companyOf(repo),
        },
        { aggregate: EVENT_AGGREGATE.project, aggregateId: projectId },
      );
    }
    return runView({
      ...run,
      version: 1,
      deletedAt: null,
      cf: {},
    });
  }

  async reconciliations(repo: RepoContext, projectId: string) {
    await this.context(repo, projectId);
    const rows = await repo.tx
      .select()
      .from(ghReconciliationRuns)
      .where(
        and(eq(ghReconciliationRuns.projectId, projectId), isNull(ghReconciliationRuns.deletedAt)),
      )
      .orderBy(desc(ghReconciliationRuns.runAt))
      .limit(60);
    return { items: rows.map(runView) };
  }

  /** The daily job: every group project of the company with a joint account (system user). */
  async reconcileAll(repo: RepoContext) {
    const res = await repo.tx.execute<{ id: string; code: string }>(sql`
      select p.id, p.code from re_projects p
      join companies c on c.project_id = p.id and c.kind = 'fund' and c.deleted_at is null
      where p.company_id = ${repo.companyId} and p.delivery_model = 'group' and p.deleted_at is null`);
    const out: { project: string; status: string }[] = [];
    for (const p of res.rows) {
      const run = await this.reconcile(repo, p.id, 'job');
      out.push({ project: p.code, status: run.status });
    }
    return out;
  }
}

function runView(r: typeof ghReconciliationRuns.$inferSelect) {
  return {
    id: r.id,
    runAt: r.runAt.toISOString(),
    trigger: r.trigger as 'job',
    status: r.status as 'balanced',
    checks: r.checks as {
      key: 'a';
      ok: boolean;
      expected: string;
      actual: string;
      difference: string;
      items: CheckItem[];
    }[],
  };
}

/** The `n` months ending with `month`, oldest first. */
function monthsBack(month: string, n: number) {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const startK = y * 12 + (m - 1) - (n - 1);
  return monthsFrom(`${Math.floor(startK / 12)}-${String((startK % 12) + 1).padStart(2, '0')}`, n);
}
