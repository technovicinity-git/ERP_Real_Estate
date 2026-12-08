// Defaults and member replacement (08-MODULES/group-housing.md §9, §14; P5b-10; wireframe
// gh-replacement-wizard). A roster member is a defaulter when their overdue installments reach the
// project's rule (months, or an amount); the daily job flags and clears them. A replacement hands
// some or all of the outgoing member's units to an incoming member: the settlement is calculated
// on the server (the same calculation for the preview and the approval), approval posts it in the
// joint account (Dr member deposits — outgoing / Cr refund payable — outgoing or member deposits —
// incoming when paid directly / Cr forfeiture income), moves the open installments (overdue and
// future) to the incoming member's new roster row — paid months stay with the outgoing member —
// and adds a takeover installment of the paid-in money. Refunds are paid from the joint account
// on their schedule; ownership passes (the land units) when the transfer checklist is complete.
import {
  AppError,
  type ReplacementInput,
  toBusinessDate,
  TRANSFER_CHECKLIST,
  type TransferChecklistItem,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { refundSchedule, settlementOf, shareOf } from './alloc-rules.js';
import { defaulterFlagged, EVENT_AGGREGATE } from './events.js';
import { D, invalid, m2, type ProjectFunds, rule } from './funds.js';
import { companyOf, holders } from './notice-service.js';
import { firstDay, monthOf } from './plan-rules.js';
import type { PlanningService } from './planning-service.js';
import {
  ghLands,
  ghLandUnits,
  ghMemberDeposits,
  ghMemberInstallments,
  ghMembers,
  ghProjectRequirements,
  ghReplacements,
  ghRoster,
  ghSettlementRefunds,
  ghSettlements,
  ghTransferChecklistItems,
  parties,
  reProjects,
} from './schema.js';
import type { GroupHousingService, NumberIssuer } from './service.js';

export const REPLACEMENT_ENTITY = 'group_housing.replacement';
export const SETTLEMENT_ENTITY = 'group_housing.settlement';
export const REFUND_ENTITY = 'group_housing.settlement_refund';
export const REPLACEMENT_DOC_TYPE = 'gh.replacement';
export const DEFAULTER_JOB = 'gh.flag_defaulters';

const MAP = {
  deposits: 'gh.member_deposits',
  refund: 'gh.refund_payable',
  forfeiture: 'gh.forfeiture_income',
} as const;

type Replacement = typeof ghReplacements.$inferSelect;

const conflict = () =>
  new AppError('VERSION_CONFLICT', 'Someone else changed this replacement. Reload it.');

export class ReplacementService {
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

  async rules(repo: RepoContext, projectId: string) {
    const [r] = await repo.tx
      .select()
      .from(ghProjectRequirements)
      .where(
        and(
          eq(ghProjectRequirements.projectId, projectId),
          isNull(ghProjectRequirements.deletedAt),
        ),
      );
    return {
      months: r?.defaultAfterMonths ?? 2,
      amount: r?.defaultAfterAmount ?? null,
      forfeiturePct: r?.forfeiturePct ?? '10',
      forfeitureFixed: r?.forfeitureFixed ?? null,
      adminFee: r?.adminFee ?? '0',
      minWitnesses: r?.minWitnesses ?? 2,
    };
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
        entitlement: ghRoster.entitlement,
        status: ghRoster.status,
        overdueAmount: ghRoster.overdueAmount,
        overdueMonths: ghRoster.overdueMonths,
        defaulterSince: ghRoster.defaulterSince,
        version: ghRoster.version,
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

  /** Overdue per roster member: open installments of months before this month. */
  private async overdue(repo: RepoContext, projectId: string) {
    const res = await repo.tx.execute<{
      roster_id: string;
      amount: string;
      months: number;
      oldest: string | null;
    }>(sql`
      select roster_id, sum(amount - paid)::text as amount,
        count(distinct month)::int as months, min(month)::text as oldest
      from gh_member_installments
      where project_id = ${projectId} and deleted_at is null and paid < amount
        and month < ${firstDay(monthOf(this.today()))}
      group by roster_id`);
    return new Map(res.rows.map((r) => [r.roster_id, r]));
  }

  /** Flags members reaching the rule as defaulters and clears those back in order. */
  async flag(repo: RepoContext, projectId: string) {
    const rule = await this.rules(repo, projectId);
    const due = await this.overdue(repo, projectId);
    let flagged = 0;
    let cleared = 0;
    const newly: {
      rosterId: string;
      memberNo: string;
      name: string;
      amount: string;
      months: number;
    }[] = [];
    for (const r of await this.roster(repo, projectId)) {
      if (r.status !== 'active' && r.status !== 'defaulter') continue;
      const o = due.get(r.rosterId);
      const amount = o ? D(o.amount) : D('0');
      const months = o?.months ?? 0;
      const isDefaulter =
        months >= rule.months || (rule.amount !== null && amount.gt(0) && amount.gte(rule.amount));
      const status = isDefaulter ? 'defaulter' : 'active';
      if (status !== r.status) {
        if (isDefaulter) {
          flagged++;
          newly.push({
            rosterId: r.rosterId,
            memberNo: r.memberNo,
            name: r.name,
            amount: m2(amount),
            months,
          });
        } else cleared++;
      }
      await repo.tx
        .update(ghRoster)
        .set({
          overdueAmount: m2(amount),
          overdueMonths: months,
          status,
          defaulterSince: isDefaulter ? (r.defaulterSince ?? this.today()) : null,
          ...(status !== r.status ? { version: r.version + 1, updatedAt: this.now() } : {}),
        })
        .where(eq(ghRoster.id, r.rosterId));
    }
    // Defaulter flagged → the committee's office side is told (§16, default automation).
    if (newly.length) {
      const [p] = await repo.tx
        .select({ name: reProjects.name })
        .from(reProjects)
        .where(eq(reProjects.id, projectId));
      const notifyUserIds = await holders(repo, 'gh.replacement.approve');
      for (const n of newly)
        await publish(
          repo,
          defaulterFlagged,
          {
            rosterId: n.rosterId,
            projectId,
            projectName: p?.name ?? '',
            memberNo: n.memberNo,
            memberName: n.name,
            overdueAmount: n.amount,
            overdueMonths: n.months,
            notifyUserIds,
            companyId: companyOf(repo),
          },
          { aggregate: EVENT_AGGREGATE.roster, aggregateId: n.rosterId },
        );
    }
    return { flagged, cleared };
  }

  /** The daily job: every group project of the company. */
  async flagAll(repo: RepoContext) {
    const res = await repo.tx.execute<{ id: string; code: string }>(sql`
      select id, code from re_projects where company_id = ${repo.companyId}
        and delivery_model = 'group' and status <> 'closed' and deleted_at is null`);
    const out = [];
    for (const p of res.rows) out.push({ project: p.code, ...(await this.flag(repo, p.id)) });
    return out;
  }

  /** Defaulters board: refreshed flags, defaulters first, and the project's replacements. */
  async defaulters(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    await this.flag(repo, projectId);
    const rule = await this.rules(repo, projectId);
    const due = await this.overdue(repo, projectId);
    const roster = await this.roster(repo, projectId);
    const reps = await repo.tx
      .select()
      .from(ghReplacements)
      .where(and(eq(ghReplacements.projectId, projectId), isNull(ghReplacements.deletedAt)))
      .orderBy(desc(ghReplacements.createdAt));
    const openBy = new Map(
      reps
        .filter((r) => ['draft', 'submitted', 'approved'].includes(r.status))
        .map((r) => [r.outgoingRosterId, r]),
    );
    const members = await this.membersById(
      repo,
      reps.map((r) => r.incomingMemberId),
    );
    const byRoster = new Map(roster.map((r) => [r.rosterId, r]));
    const rows = roster
      .filter((r) => r.status === 'defaulter' || (due.get(r.rosterId) && r.status === 'active'))
      .map((r) => {
        const o = due.get(r.rosterId);
        const rep = openBy.get(r.rosterId);
        return {
          rosterId: r.rosterId,
          memberId: r.memberId,
          memberNo: r.memberNo,
          name: r.name,
          phone: r.phone,
          units: r.units,
          status: r.status,
          overdueAmount: m2(o?.amount ?? '0'),
          overdueMonths: o?.months ?? 0,
          oldestDue: o?.oldest ? monthOf(o.oldest) : null,
          defaulterSince: r.defaulterSince,
          replacement: rep ? { id: rep.id, docNo: rep.docNo, status: rep.status } : null,
        };
      })
      .sort((a, b) =>
        a.status === b.status
          ? b.overdueMonths - a.overdueMonths
          : a.status === 'defaulter'
            ? -1
            : 1,
      );
    return {
      project: { id: project.id, code: project.code, name: project.name },
      rule: { months: rule.months, amount: rule.amount },
      defaulters: rows,
      upToDate: roster.filter((r) => r.status === 'active' && !due.get(r.rosterId)).length,
      replacements: reps.map((r) => {
        const o = byRoster.get(r.outgoingRosterId);
        const m = members.get(r.incomingMemberId);
        return {
          id: r.id,
          docNo: r.docNo,
          status: r.status,
          outgoing: {
            rosterId: r.outgoingRosterId,
            memberNo: o?.memberNo ?? '',
            name: o?.name ?? '',
          },
          incoming: {
            memberId: r.incomingMemberId,
            memberNo: m?.memberNo ?? '',
            name: m?.name ?? '',
          },
          units: r.units,
          effectiveOn: r.effectiveOn,
        };
      }),
    };
  }

  private async membersById(repo: RepoContext, ids: string[]) {
    if (!ids.length) return new Map<string, { memberNo: string; name: string; partyId: string }>();
    const rows = await repo.tx
      .select({
        id: ghMembers.id,
        memberNo: ghMembers.memberNo,
        name: parties.name,
        partyId: ghMembers.partyId,
      })
      .from(ghMembers)
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(inArray(ghMembers.id, [...new Set(ids)]));
    return new Map(rows.map((r) => [r.id, r]));
  }

  private async installmentsOf(repo: RepoContext, rosterId: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(eq(ghMemberInstallments.rosterId, rosterId), isNull(ghMemberInstallments.deletedAt)),
      )
      .orderBy(asc(ghMemberInstallments.month), asc(ghMemberInstallments.createdAt));
    return lock ? q.for('update') : q;
  }

  /** The whole calculation (preview = approval). */
  private async compute(
    repo: RepoContext,
    projectId: string,
    input: ReplacementInput,
    exceptId: string | null,
    lock = false,
  ) {
    await this.gh.groupProject(repo, projectId);
    const [out] = await this.roster(repo, projectId, input.outgoingRosterId);
    if (!out)
      throw invalid(
        'outgoingRosterId',
        'Choose a member of this project’s roster',
        'not_on_roster',
      );
    if (out.status !== 'active' && out.status !== 'defaulter')
      throw rule(
        'not_active',
        `${out.memberNo} ${out.name} is not an active roster member`,
        'outgoingRosterId',
      );
    const [open] = await repo.tx
      .select({ id: ghReplacements.id, docNo: ghReplacements.docNo })
      .from(ghReplacements)
      .where(
        and(
          eq(ghReplacements.outgoingRosterId, out.rosterId),
          inArray(ghReplacements.status, ['draft', 'submitted']),
          isNull(ghReplacements.deletedAt),
        ),
      );
    if (open && open.id !== exceptId)
      throw rule(
        'replacement_open',
        `${out.name} has a replacement in progress (${open.docNo})`,
        'outgoingRosterId',
      );
    const incoming = await this.gh.member(repo, input.incomingMemberId);
    if (incoming.id === out.memberId)
      throw invalid(
        'incomingMemberId',
        'Choose someone other than the outgoing member',
        'same_member',
      );
    const [onRoster] = await repo.tx
      .select({ id: ghRoster.id, units: ghRoster.unitsCount })
      .from(ghRoster)
      .where(
        and(
          eq(ghRoster.projectId, projectId),
          eq(ghRoster.memberId, incoming.id),
          inArray(ghRoster.status, ['active', 'defaulter']),
          isNull(ghRoster.deletedAt),
        ),
      );
    if (onRoster)
      throw rule(
        'already_on_roster',
        `${incoming.name} is already on this project’s roster (${onRoster.units} units)`,
        'incomingMemberId',
      );
    const units = input.units ?? out.units;
    if (units > out.units)
      throw invalid('units', `${out.name} holds ${out.units} units`, 'too_many');
    const rows = await this.installmentsOf(repo, out.rosterId, lock);
    const lastPaid = rows
      .filter((r) => D(r.paid).gt(0))
      .map((r) => monthOf(r.month))
      .sort()
      .at(-1);
    if (lastPaid && monthOf(input.effectiveOn) < lastPaid)
      throw invalid(
        'effectiveOn',
        `Not before the last paid month (${lastPaid})`,
        'before_last_paid',
      );
    const deposits = await repo.tx
      .select({ unallocated: ghMemberDeposits.unallocated })
      .from(ghMemberDeposits)
      .where(
        and(
          eq(ghMemberDeposits.rosterId, out.rosterId),
          eq(ghMemberDeposits.status, 'received'),
          isNull(ghMemberDeposits.deletedAt),
        ),
      );
    const paidAll = rows
      .reduce((a, r) => a.plus(r.paid), D('0'))
      .plus(deposits.reduce((a, d) => a.plus(d.unallocated), D('0')));
    const paidIn = shareOf(m2(paidAll), units, out.units);
    const r = await this.rules(repo, projectId);
    const direct = (input.payMode ?? 'joint_account') === 'direct';
    const s = settlementOf({
      paidIn,
      forfeiturePct: r.forfeiturePct,
      forfeitureFixed: r.forfeitureFixed,
      adminFee: r.adminFee,
      direct,
    });
    const thisMonth = monthOf(this.today());
    const moves = rows
      .filter((x) => D(x.paid).lt(x.amount))
      .map((x) => ({ row: x, move: shareOf(m2(D(x.amount).minus(x.paid)), units, out.units) }))
      .filter((x) => D(x.move).gt(0));
    const dues = moves
      .filter((x) => monthOf(x.row.month) < thisMonth)
      .reduce((a, x) => a.plus(x.move), D('0'));
    const future = moves.filter((x) => monthOf(x.row.month) >= thisMonth);
    const refunds = refundSchedule(
      s.refundOwed,
      input.refundCount ?? 1,
      input.refundStart ?? input.effectiveOn,
    );
    const postings: {
      side: 'debit' | 'credit';
      account: string;
      party: string | null;
      amount: string;
    }[] = [];
    if (D(s.paidIn).gt(0)) {
      postings.push({ side: 'debit', account: MAP.deposits, party: out.name, amount: s.paidIn });
      if (D(s.refundOwed).gt(0))
        postings.push({
          side: 'credit',
          account: MAP.refund,
          party: out.name,
          amount: s.refundOwed,
        });
      if (D(s.directPayment).gt(0))
        postings.push({
          side: 'credit',
          account: MAP.deposits,
          party: incoming.name,
          amount: s.directPayment,
        });
      const income = D(s.forfeiture).plus(s.adminFee);
      if (income.gt(0))
        postings.push({ side: 'credit', account: MAP.forfeiture, party: null, amount: m2(income) });
    }
    return {
      out,
      incoming,
      units,
      moves,
      settlement: s,
      preview: {
        outgoing: {
          rosterId: out.rosterId,
          memberNo: out.memberNo,
          name: out.name,
          units: out.units,
          status: out.status,
          entitlement: out.entitlement,
          overdue: m2(out.overdueAmount),
        },
        incoming: { memberId: incoming.id, memberNo: incoming.memberNo, name: incoming.name },
        units,
        effectiveOn: input.effectiveOn,
        payMode: direct ? ('direct' as const) : ('joint_account' as const),
        figures: {
          ...s,
          duesTransferred: m2(dues),
          futureMonths: new Set(future.map((x) => x.row.month)).size,
          futureAmount: m2(future.reduce((a, x) => a.plus(x.move), D('0'))),
          incomingPays: m2(D(s.paidIn).plus(dues)),
          refunds,
          postings,
        },
      },
    };
  }

  async preview(repo: RepoContext, projectId: string, input: ReplacementInput) {
    return (await this.compute(repo, projectId, input, null)).preview;
  }

  private async row(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghReplacements)
      .where(
        and(
          eq(ghReplacements.id, id),
          eq(ghReplacements.companyId, repo.companyId ?? ''),
          isNull(ghReplacements.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw new AppError('NOT_FOUND', 'Replacement not found');
    return r;
  }

  private inputOf(r: Replacement): ReplacementInput {
    return {
      outgoingRosterId: r.outgoingRosterId,
      incomingMemberId: r.incomingMemberId,
      units: r.units,
      effectiveOn: r.effectiveOn,
      payMode: r.payMode as 'direct',
      refundCount: r.refundCount,
      refundStart: r.refundStart,
    };
  }

  /** Saves a draft (`gh.replacement.create`). */
  async create(repo: RepoContext, projectId: string, input: ReplacementInput) {
    const c = await this.compute(repo, projectId, input, null);
    const id = newId();
    const docNo = (
      await this.numbering.next(repo.tx, {
        companyId: repo.companyId ?? '',
        docType: REPLACEMENT_DOC_TYPE,
        date: this.today(),
      })
    ).number;
    await repo.tx.insert(ghReplacements).values({
      id,
      ...this.gh.stamp(repo),
      projectId,
      docNo,
      outgoingRosterId: c.out.rosterId,
      incomingMemberId: c.incoming.id,
      units: c.units,
      effectiveOn: input.effectiveOn,
      payMode: c.preview.payMode,
      refundCount: input.refundCount ?? 1,
      refundStart: input.refundStart ?? null,
    });
    await this.gh.audit(repo, 'create', REPLACEMENT_ENTITY, id, {
      docNo,
      outgoing: c.out.memberNo,
      incoming: c.incoming.memberNo,
    });
    return this.detail(repo, id);
  }

  async update(repo: RepoContext, id: string, input: ReplacementInput & { version: number }) {
    const r = await this.row(repo, id, true);
    if (r.version !== input.version) throw conflict();
    if (r.status !== 'draft' && r.status !== 'rejected')
      throw rule('replacement_locked', `Replacement ${r.docNo} is ${r.status}`);
    const c = await this.compute(repo, r.projectId, input, r.id);
    await repo.tx
      .update(ghReplacements)
      .set({
        outgoingRosterId: c.out.rosterId,
        incomingMemberId: c.incoming.id,
        units: c.units,
        effectiveOn: input.effectiveOn,
        payMode: c.preview.payMode,
        refundCount: input.refundCount ?? 1,
        refundStart: input.refundStart ?? null,
        status: 'draft',
        version: r.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghReplacements.id, id));
    return this.detail(repo, id);
  }

  async submit(repo: RepoContext, id: string, input: { version: number }) {
    const r = await this.row(repo, id, true);
    if (r.version !== input.version) throw conflict();
    if (r.status !== 'draft' && r.status !== 'rejected')
      throw rule('replacement_locked', `Replacement ${r.docNo} is ${r.status}`);
    await this.compute(repo, r.projectId, this.inputOf(r), r.id);
    await this.set(repo, r, {
      status: 'submitted',
      submittedAt: this.now(),
      submittedBy: repo.userId,
      comment: null,
    });
    return this.detail(repo, id);
  }

  async reject(
    repo: RepoContext,
    id: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const r = await this.row(repo, id, true);
    if (r.version !== input.version) throw conflict();
    if (r.status !== 'submitted')
      throw rule('replacement_not_submitted', `Replacement ${r.docNo} is ${r.status}`);
    if (!input.comment?.trim()) throw invalid('comment', 'Say why it is rejected', 'required');
    await this.set(repo, r, {
      status: 'rejected',
      decidedAt: this.now(),
      decidedBy: repo.userId,
      comment: input.comment.trim(),
    });
    return this.detail(repo, id);
  }

  async cancel(
    repo: RepoContext,
    id: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const r = await this.row(repo, id, true);
    if (r.version !== input.version) throw conflict();
    if (!['draft', 'submitted', 'rejected'].includes(r.status))
      throw rule('replacement_locked', `Replacement ${r.docNo} is ${r.status}`);
    await this.set(repo, r, { status: 'cancelled', comment: input.comment?.trim() || null });
    return this.detail(repo, id);
  }

  private async set(
    repo: RepoContext,
    r: Replacement,
    values: Partial<typeof ghReplacements.$inferInsert>,
  ) {
    await repo.tx
      .update(ghReplacements)
      .set({ ...values, version: r.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghReplacements.id, r.id));
    await this.gh.audit(repo, 'transition', REPLACEMENT_ENTITY, r.id, {
      to: values.status ?? r.status,
    });
  }

  /** submitted → approved (`gh.replacement.approve`): posts the settlement and moves the dues. */
  async approve(
    repo: RepoContext,
    id: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const r = await this.row(repo, id, true);
    if (r.version !== input.version) throw conflict();
    if (r.status !== 'submitted')
      throw rule('replacement_not_submitted', `Replacement ${r.docNo} is ${r.status}`);
    const book = await this.funds.book(repo, r.projectId);
    this.funds.assertAccess(repo, book);
    this.funds.assertOpen(book);
    const c = await this.compute(repo, r.projectId, this.inputOf(r), r.id, true);
    const s = c.settlement;
    const fund = this.funds.inBook(repo, book);
    const today = this.today();
    const settlementId = newId();
    let voucherId: string | null = null;
    if (D(s.paidIn).gt(0)) {
      const narration = `Replacement ${r.docNo} · ${c.out.memberNo} ${c.out.name} → ${c.incoming.memberNo} ${c.incoming.name}`;
      const acc = this.funds.deps.accounting;
      const lines: {
        accountId: string;
        partyId?: string | null;
        debit?: string;
        credit?: string;
        narration?: string;
      }[] = [
        {
          accountId: await acc.mapping(fund, MAP.deposits),
          partyId: c.out.partyId,
          debit: s.paidIn,
          narration,
        },
      ];
      if (D(s.refundOwed).gt(0))
        lines.push({
          accountId: await acc.mapping(fund, MAP.refund),
          partyId: c.out.partyId,
          credit: s.refundOwed,
          narration,
        });
      if (D(s.directPayment).gt(0))
        lines.push({
          accountId: await acc.mapping(fund, MAP.deposits),
          partyId: c.incoming.partyId,
          credit: s.directPayment,
          narration,
        });
      const income = D(s.forfeiture).plus(s.adminFee);
      if (income.gt(0))
        lines.push({
          accountId: await acc.mapping(fund, MAP.forfeiture),
          credit: m2(income),
          narration,
        });
      const posted = await acc.post(fund, {
        voucherType: 'journal',
        postingDate: r.effectiveOn > today ? today : r.effectiveOn,
        narration,
        partyId: c.out.partyId,
        sourceEntity: SETTLEMENT_ENTITY,
        sourceId: settlementId,
        lines,
      });
      voucherId = posted.voucherId;
    }
    // The incoming member's roster row takes the units and the entitlement.
    const stamp = this.gh.stamp(repo);
    const incomingRosterId = newId();
    await repo.tx.insert(ghRoster).values({
      id: incomingRosterId,
      ...stamp,
      projectId: r.projectId,
      memberId: c.incoming.id,
      unitsCount: c.units,
      entitlement: c.out.entitlement,
      joinedOn: r.effectiveOn,
      status: 'active',
      displayName: `${c.incoming.memberNo} · ${c.incoming.name}`,
    });
    const left = c.out.units - c.units;
    await repo.tx
      .update(ghRoster)
      .set({
        unitsCount: left,
        status: left === 0 ? 'replaced' : c.out.status,
        version: c.out.version + 1,
        updatedAt: this.now(),
      })
      .where(eq(ghRoster.id, c.out.rosterId));
    // Open installments (overdue and future) move; paid parts stay with the outgoing member.
    for (const { row, move } of c.moves) {
      await repo.tx
        .update(ghMemberInstallments)
        .set({
          amount: m2(D(row.amount).minus(move)),
          updatedAt: this.now(),
          updatedBy: repo.userId,
        })
        .where(eq(ghMemberInstallments.id, row.id));
      await repo.tx.insert(ghMemberInstallments).values({
        id: newId(),
        ...stamp,
        projectId: r.projectId,
        rosterId: incomingRosterId,
        installmentPlanId: row.installmentPlanId,
        overrunCoverId: row.overrunCoverId,
        kind: row.kind,
        month: row.month,
        amount: move,
        movedFromId: row.id,
      });
    }
    if (D(s.paidIn).gt(0))
      await repo.tx.insert(ghMemberInstallments).values({
        id: newId(),
        ...stamp,
        projectId: r.projectId,
        rosterId: incomingRosterId,
        kind: 'takeover',
        month: firstDay(monthOf(r.effectiveOn)),
        amount: s.paidIn,
        paid: s.directPayment,
      });
    await repo.tx.insert(ghSettlements).values({
      id: settlementId,
      ...stamp,
      projectId: r.projectId,
      kind: 'replacement',
      replacementId: r.id,
      rosterId: c.out.rosterId,
      memberId: c.out.memberId,
      partyId: c.out.partyId,
      incomingMemberId: c.incoming.id,
      units: c.units,
      paidIn: s.paidIn,
      forfeiture: s.forfeiture,
      adminFee: s.adminFee,
      refundOwed: s.refundOwed,
      directPayment: s.directPayment,
      duesTransferred: c.preview.figures.duesTransferred,
      incomingPays: c.preview.figures.incomingPays,
      status: D(s.refundOwed).gt(0) ? 'open' : 'settled',
      settledOn: D(s.refundOwed).gt(0) ? null : today,
      voucherId,
    });
    const refunds = c.preview.figures.refunds;
    if (refunds.length)
      await repo.tx.insert(ghSettlementRefunds).values(
        refunds.map((x) => ({
          id: newId(),
          ...stamp,
          settlementId,
          seq: x.seq,
          dueOn: x.dueOn,
          amount: x.amount,
        })),
      );
    await repo.tx
      .insert(ghTransferChecklistItems)
      .values(
        TRANSFER_CHECKLIST.map((item) => ({ id: newId(), ...stamp, replacementId: r.id, item })),
      );
    await this.set(repo, r, {
      status: 'approved',
      decidedAt: this.now(),
      decidedBy: repo.userId,
      comment: input.comment?.trim() || null,
      incomingRosterId,
      voucherId,
    });
    return this.detail(repo, id);
  }

  private async settlementOf(repo: RepoContext, replacementId: string) {
    const [s] = await repo.tx
      .select()
      .from(ghSettlements)
      .where(and(eq(ghSettlements.replacementId, replacementId), isNull(ghSettlements.deletedAt)));
    return s ?? null;
  }

  /** Pays one refund instalment from the joint account (`gh.settlement.update`). */
  async payRefund(
    repo: RepoContext,
    id: string,
    input: { refundId: string; date: string; accountId: string },
  ) {
    const r = await this.row(repo, id, true);
    const s = await this.settlementOf(repo, r.id);
    if (!s) throw rule('not_approved', 'The replacement isn’t approved yet');
    const book = await this.funds.book(repo, r.projectId);
    this.funds.assertAccess(repo, book);
    this.funds.assertOpen(book);
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    await this.funds.assertCashBank(repo, book, input.accountId);
    const [x] = await repo.tx
      .select()
      .from(ghSettlementRefunds)
      .where(
        and(eq(ghSettlementRefunds.id, input.refundId), eq(ghSettlementRefunds.settlementId, s.id)),
      )
      .for('update');
    if (!x) throw new AppError('NOT_FOUND', 'Refund not found');
    if (x.paidOn) throw rule('refund_paid', 'This refund is paid already');
    const fund = this.funds.inBook(repo, book);
    const narration = `Refund ${x.seq} · ${r.docNo}`;
    const posted = await this.funds.deps.accounting.post(fund, {
      voucherType: 'journal',
      postingDate: input.date,
      narration,
      partyId: s.partyId,
      sourceEntity: REFUND_ENTITY,
      sourceId: x.id,
      lines: [
        {
          accountId: await this.funds.deps.accounting.mapping(fund, MAP.refund),
          partyId: s.partyId,
          debit: x.amount,
          narration,
        },
        { accountId: input.accountId, credit: x.amount, narration },
      ],
    });
    await repo.tx
      .update(ghSettlementRefunds)
      .set({
        paidOn: input.date,
        accountId: input.accountId,
        voucherId: posted.voucherId,
        version: x.version + 1,
        updatedAt: this.now(),
      })
      .where(eq(ghSettlementRefunds.id, x.id));
    const paid = D(s.refundPaid).plus(x.amount);
    const done = paid.gte(s.refundOwed);
    await repo.tx
      .update(ghSettlements)
      .set({
        refundPaid: m2(paid),
        status: done ? 'settled' : 'open',
        settledOn: done ? input.date : null,
        updatedAt: this.now(),
      })
      .where(eq(ghSettlements.id, s.id));
    await this.gh.audit(repo, 'update', REFUND_ENTITY, x.id, {
      paid: x.amount,
      voucher: posted.docNo,
    });
    await this.maybeSettle(repo, r.id);
    return this.detail(repo, id);
  }

  /** Ticks (or unticks) a checklist item (`gh.transfer_checklist.complete`). */
  async tick(
    repo: RepoContext,
    id: string,
    input: {
      item: TransferChecklistItem;
      done: boolean;
      date?: string | null | undefined;
      note?: string | null | undefined;
    },
  ) {
    const r = await this.row(repo, id, true);
    if (r.status !== 'approved')
      throw rule('not_approved', `Replacement ${r.docNo} is ${r.status}`);
    const date = input.date ?? this.today();
    if (date > this.today()) throw invalid('date', 'Not in the future', 'future');
    await repo.tx
      .update(ghTransferChecklistItems)
      .set({
        doneOn: input.done ? date : null,
        doneBy: input.done ? repo.userId : null,
        note: input.note?.trim() || null,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(
        and(
          eq(ghTransferChecklistItems.replacementId, r.id),
          eq(ghTransferChecklistItems.item, input.item),
        ),
      );
    await this.maybeSettle(repo, r.id);
    return this.detail(repo, id);
  }

  /** Every item ticked and every refund paid: ownership passes (the land units), settled. */
  private async maybeSettle(repo: RepoContext, id: string) {
    const r = await this.row(repo, id, true);
    if (r.status !== 'approved') return;
    const items = await repo.tx
      .select({ doneOn: ghTransferChecklistItems.doneOn })
      .from(ghTransferChecklistItems)
      .where(
        and(
          eq(ghTransferChecklistItems.replacementId, id),
          isNull(ghTransferChecklistItems.deletedAt),
        ),
      );
    const s = await this.settlementOf(repo, id);
    if (items.some((i) => !i.doneOn) || s?.status !== 'settled') return;
    const [out] = await repo.tx
      .select({ memberId: ghRoster.memberId })
      .from(ghRoster)
      .where(eq(ghRoster.id, r.outgoingRosterId));
    const units = await repo.tx
      .select({ id: ghLandUnits.id })
      .from(ghLandUnits)
      .innerJoin(ghLands, eq(ghLands.id, ghLandUnits.landId))
      .where(
        and(
          eq(ghLands.projectId, r.projectId),
          eq(ghLandUnits.memberId, out?.memberId ?? ''),
          eq(ghLandUnits.status, 'sold'),
          isNull(ghLandUnits.deletedAt),
        ),
      )
      .orderBy(asc(ghLandUnits.code))
      .limit(r.units);
    if (units.length)
      await repo.tx
        .update(ghLandUnits)
        .set({ memberId: r.incomingMemberId, updatedAt: this.now(), updatedBy: repo.userId })
        .where(
          inArray(
            ghLandUnits.id,
            units.map((u) => u.id),
          ),
        );
    await this.set(repo, r, { status: 'settled' });
  }

  async detail(repo: RepoContext, id: string) {
    const r = await this.row(repo, id);
    const project = await this.gh.groupProject(repo, r.projectId);
    const s = await this.settlementOf(repo, r.id);
    // After approval the figures are the posted settlement; before, a fresh preview.
    let preview;
    if (s) {
      const [out] = await this.roster(repo, r.projectId, r.outgoingRosterId);
      const m = (await this.membersById(repo, [r.incomingMemberId])).get(r.incomingMemberId);
      preview = {
        outgoing: {
          rosterId: r.outgoingRosterId,
          memberNo: out?.memberNo ?? '',
          name: out?.name ?? '',
          units: out?.units ?? 0,
          status: out?.status ?? '',
          entitlement: out?.entitlement ?? null,
          overdue: m2(out?.overdueAmount ?? '0'),
        },
        incoming: {
          memberId: r.incomingMemberId,
          memberNo: m?.memberNo ?? '',
          name: m?.name ?? '',
        },
        units: r.units,
        effectiveOn: r.effectiveOn,
        payMode: r.payMode as 'direct',
        figures: {
          paidIn: s.paidIn,
          forfeiture: s.forfeiture,
          adminFee: s.adminFee,
          refundOwed: s.refundOwed,
          directPayment: s.directPayment,
          duesTransferred: s.duesTransferred,
          futureMonths: 0,
          futureAmount: '0.00',
          incomingPays: s.incomingPays,
          refunds: [],
          postings: [],
        },
      };
    } else {
      preview = await this.compute(repo, r.projectId, this.inputOf(r), r.id).then(
        (c) => c.preview,
        async (e: unknown) => {
          // A cancelled request no longer has to be valid: show what it named, without figures.
          if (r.status !== 'cancelled') throw e;
          const [out] = await this.roster(repo, r.projectId, r.outgoingRosterId);
          const m = (await this.membersById(repo, [r.incomingMemberId])).get(r.incomingMemberId);
          const zero = '0.00';
          return {
            outgoing: {
              rosterId: r.outgoingRosterId,
              memberNo: out?.memberNo ?? '',
              name: out?.name ?? '',
              units: out?.units ?? 0,
              status: out?.status ?? '',
              entitlement: out?.entitlement ?? null,
              overdue: zero,
            },
            incoming: {
              memberId: r.incomingMemberId,
              memberNo: m?.memberNo ?? '',
              name: m?.name ?? '',
            },
            units: r.units,
            effectiveOn: r.effectiveOn,
            payMode: r.payMode as 'direct',
            figures: {
              paidIn: zero,
              forfeiture: zero,
              adminFee: zero,
              refundOwed: zero,
              directPayment: zero,
              duesTransferred: zero,
              futureMonths: 0,
              futureAmount: zero,
              incomingPays: zero,
              refunds: [],
              postings: [],
            },
          };
        },
      );
    }
    const refunds = s
      ? await repo.tx
          .select()
          .from(ghSettlementRefunds)
          .where(
            and(eq(ghSettlementRefunds.settlementId, s.id), isNull(ghSettlementRefunds.deletedAt)),
          )
          .orderBy(asc(ghSettlementRefunds.seq))
      : [];
    const vids = [r.voucherId, ...refunds.map((x) => x.voucherId)].filter((v): v is string => !!v);
    const vmap = new Map(
      vids.length
        ? (
            await repo.tx.execute<{ id: string; doc_no: string }>(
              sql`select id, doc_no from acc_vouchers where id in (${sql.join(
                vids.map((v) => sql`${v}::uuid`),
                sql`, `,
              )})`,
            )
          ).rows.map((v) => [v.id, v.doc_no])
        : [],
    );
    const items = await repo.tx
      .select()
      .from(ghTransferChecklistItems)
      .where(
        and(
          eq(ghTransferChecklistItems.replacementId, r.id),
          isNull(ghTransferChecklistItems.deletedAt),
        ),
      );
    const byItem = new Map(items.map((i) => [i.item, i]));
    let accounts: { id: string; code: string; name: string }[] = [];
    const book = await this.funds.deps.fundBooks.fundBookOf(repo, r.projectId);
    if (book && (!repo.userId || repo.companyIds.includes(book.id)))
      accounts = (
        await this.funds.accounts(repo, {
          id: book.id,
          code: book.code,
          name: book.name,
          closedAt: null,
        })
      ).map((a) => ({ id: a.id, code: a.code, name: a.name }));
    return {
      ...preview,
      id: r.id,
      docNo: r.docNo,
      version: r.version,
      status: r.status as 'draft',
      project: { id: project.id, code: project.code, name: project.name },
      refundCount: r.refundCount,
      refundStart: r.refundStart,
      submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null,
      decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
      comment: r.comment,
      voucher:
        r.voucherId && vmap.get(r.voucherId)
          ? { id: r.voucherId, docNo: vmap.get(r.voucherId)! }
          : null,
      settlement: s
        ? {
            id: s.id,
            status: s.status as 'open',
            refundPaid: s.refundPaid,
            refunds: refunds.map((x) => ({
              id: x.id,
              seq: x.seq,
              dueOn: x.dueOn,
              amount: x.amount,
              paidOn: x.paidOn,
              voucher:
                x.voucherId && vmap.get(x.voucherId)
                  ? { id: x.voucherId, docNo: vmap.get(x.voucherId)! }
                  : null,
            })),
          }
        : null,
      checklist: s
        ? TRANSFER_CHECKLIST.map((item) => ({
            item,
            doneOn: byItem.get(item)?.doneOn ?? null,
            doneBy: byItem.get(item)?.doneBy ?? null,
            note: byItem.get(item)?.note ?? null,
          }))
        : [],
      accounts,
    };
  }
}
