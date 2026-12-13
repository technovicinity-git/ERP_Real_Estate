// The member portal (08-MODULES/group-housing.md §13; P5b-12; wireframe gh-member-portal). The
// signed-in user (kind `member`) is resolved to their member record (`portal_user_id`), and every
// read below is keyed by that member — their roster rows, installments, deposits, member ledger
// (their party in their projects' joint accounts), allocations — never by an id from the request:
// another member's receipt is simply "not found". Contact details are the only thing a member
// changes (through core_admin's public service, audited). Online payment shows only when the
// payments module is licensed (P8-04); costs are never shown here.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { monthOf } from './plan-rules.js';
import {
  ghAllocations,
  ghDepositAllocations,
  ghGroupMembers,
  ghGroups,
  ghLands,
  ghLotteryDraws,
  ghMemberDeposits,
  ghMemberInstallments,
  ghMembers,
  ghMilestones,
  ghRoster,
  ghTasks,
  ghUnitSales,
  parties,
  reProjects,
} from './schema.js';
import type { GroupHousingService, PartyPort } from './service.js';

export const PORTAL_ENTITY = 'group_housing.member';

const D = (v: string | Decimal) => new Decimal(v);
const m2 = (v: string | Decimal) => D(v).toFixed(2);

export interface PortalDeps {
  parties: Pick<PartyPort, 'updateContact'>;
  /** Online payment is offered (payments_sslcommerz licensed). */
  onlinePayment?: () => boolean;
  now?: () => Date;
}

export class PortalService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly deps: PortalDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  private thisMonth() {
    return monthOf(toBusinessDate(this.now().getTime(), 'Asia/Dhaka'));
  }

  /** The signed-in member, their roster rows and projects. */
  private async me(repo: RepoContext) {
    if (!repo.userId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const [m] = await repo.tx
      .select({
        id: ghMembers.id,
        memberNo: ghMembers.memberNo,
        partyId: ghMembers.partyId,
        name: parties.name,
        nameBn: parties.nameBn,
      })
      .from(ghMembers)
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(and(eq(ghMembers.portalUserId, repo.userId), isNull(ghMembers.deletedAt)));
    if (!m)
      throw new AppError('FORBIDDEN', 'This account isn’t linked to a member', {
        rule: 'not_a_member',
      });
    const roster = await repo.tx
      .select({
        id: ghRoster.id,
        projectId: ghRoster.projectId,
        units: ghRoster.unitsCount,
        entitlement: ghRoster.entitlement,
        status: ghRoster.status,
      })
      .from(ghRoster)
      .where(and(eq(ghRoster.memberId, m.id), isNull(ghRoster.deletedAt)));
    const projectIds = [...new Set(roster.map((r) => r.projectId))];
    const projects = projectIds.length
      ? await repo.tx
          .select({ id: reProjects.id, code: reProjects.code, name: reProjects.name })
          .from(reProjects)
          .where(inArray(reProjects.id, projectIds))
      : [];
    return { member: m, roster, projects, rosterIds: roster.map((r) => r.id) };
  }

  private async installments(repo: RepoContext, rosterIds: string[]) {
    if (!rosterIds.length) return [];
    return repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          inArray(ghMemberInstallments.rosterId, rosterIds),
          isNull(ghMemberInstallments.deletedAt),
        ),
      )
      .orderBy(asc(ghMemberInstallments.month), asc(ghMemberInstallments.createdAt));
  }

  private async deposits(repo: RepoContext, memberId: string) {
    return repo.tx
      .select()
      .from(ghMemberDeposits)
      .where(and(eq(ghMemberDeposits.memberId, memberId), isNull(ghMemberDeposits.deletedAt)))
      .orderBy(desc(ghMemberDeposits.depositDate), desc(ghMemberDeposits.createdAt));
  }

  private async milestones(repo: RepoContext, projectId: string) {
    return repo.tx
      .select({
        name: ghMilestones.name,
        plannedDate: ghMilestones.plannedDate,
        reachedOn: ghMilestones.reachedOn,
      })
      .from(ghMilestones)
      .where(and(eq(ghMilestones.projectId, projectId), isNull(ghMilestones.deletedAt)))
      .orderBy(asc(ghMilestones.plannedDate));
  }

  private async tasks(repo: RepoContext, projectId: string) {
    return repo.tx
      .select({ name: ghTasks.name, status: ghTasks.status, plannedStart: ghTasks.plannedStart })
      .from(ghTasks)
      .where(
        and(
          eq(ghTasks.projectId, projectId),
          ne(ghTasks.status, 'cancelled'),
          isNull(ghTasks.deletedAt),
        ),
      )
      .orderBy(asc(ghTasks.plannedStart));
  }

  private async allocations(repo: RepoContext, memberId: string) {
    return repo.tx
      .select()
      .from(ghAllocations)
      .where(
        and(
          eq(ghAllocations.memberId, memberId),
          ne(ghAllocations.status, 'cancelled'),
          isNull(ghAllocations.deletedAt),
        ),
      )
      .orderBy(asc(ghAllocations.unitCode));
  }

  async home(repo: RepoContext) {
    const me = await this.me(repo);
    const rows = await this.installments(repo, me.rosterIds);
    const thisMonth = this.thisMonth();
    const open = rows.filter((r) => D(r.paid).lt(r.amount));
    const overdueRows = open.filter((r) => monthOf(r.month) < thisMonth);
    const nextRow = open.find((r) => monthOf(r.month) >= thisMonth);
    const deps = await this.deposits(repo, me.member.id);
    const received = deps.filter((d) => d.status === 'received');
    const allocs = await this.allocations(repo, me.member.id);
    const first = me.projects[0];
    let progress = null;
    if (first) {
      const ms = await this.milestones(repo, first.id);
      const ts = await this.tasks(repo, first.id);
      progress = {
        reached: ms.filter((m) => m.reachedOn).length,
        total: ms.length,
        now: ts.find((t) => t.status === 'in_progress')?.name ?? null,
        next: ts.find((t) => t.status === 'planned' || t.status === 'funded')?.name ?? null,
      };
    }
    return {
      member: { memberNo: me.member.memberNo, name: me.member.name, nameBn: me.member.nameBn },
      projects: me.projects,
      next: nextRow
        ? { month: monthOf(nextRow.month), amount: m2(D(nextRow.amount).minus(nextRow.paid)) }
        : null,
      overdue: {
        amount: m2(overdueRows.reduce((a, r) => a.plus(D(r.amount).minus(r.paid)), D('0'))),
        months: new Set(overdueRows.map((r) => r.month)).size,
      },
      paidSoFar: m2(received.reduce((a, d) => a.plus(d.amount), D('0'))),
      hasPlan: rows.length > 0,
      onlinePayment: this.deps.onlinePayment?.() ?? false,
      apartment: {
        status: !allocs.length
          ? ('not_allocated' as const)
          : allocs.every((a) => a.status === 'handed_over')
            ? ('handed_over' as const)
            : ('allotted' as const),
        units: allocs.map((a) => a.unitCode),
      },
      progress,
      recent: received
        .slice(0, 5)
        .map((d) => ({ id: d.id, docNo: d.docNo, date: d.depositDate, amount: d.amount })),
    };
  }

  async installmentsView(repo: RepoContext) {
    const me = await this.me(repo);
    const rows = await this.installments(repo, me.rosterIds);
    const thisMonth = this.thisMonth();
    const projectOf = new Map(
      me.roster.map((r) => [r.id, me.projects.find((p) => p.id === r.projectId)?.name ?? '']),
    );
    const deps = await this.deposits(repo, me.member.id);
    const received = deps.filter((d) => d.status === 'received');
    // The member's sub-ledger on member deposits in their projects' joint accounts.
    const ledger = me.projects.length
      ? (
          await repo.tx.execute<{
            date: string;
            doc_no: string;
            debit: string;
            credit: string;
          }>(sql`
            select le.posting_date::text as date, le.doc_no, le.debit::text, le.credit::text
            from acc_ledger_entries le
            join companies c on c.id = le.company_id and c.kind = 'fund'
            join acc_account_mappings am on am.company_id = c.id and am.mapping_key = 'gh.member_deposits'
              and am.account_id = le.account_id and am.deleted_at is null
            where c.project_id in (${sql.join(
              me.projects.map((p) => sql`${p.id}::uuid`),
              sql`, `,
            )})
              and le.party_id = ${me.member.partyId}
            order by le.posting_date, le.created_at, le.line_no`)
        ).rows
      : [];
    let bal = D('0');
    const due = rows.filter((r) => monthOf(r.month) <= thisMonth);
    return {
      summary: {
        scheduled: m2(rows.reduce((a, r) => a.plus(r.amount), D('0'))),
        dueToDate: m2(due.reduce((a, r) => a.plus(r.amount), D('0'))),
        paid: m2(received.reduce((a, d) => a.plus(d.amount), D('0'))),
        overdue: m2(
          rows
            .filter((r) => monthOf(r.month) < thisMonth)
            .reduce((a, r) => a.plus(D(r.amount).minus(r.paid)), D('0')),
        ),
        advance: m2(received.reduce((a, d) => a.plus(d.unallocated), D('0'))),
      },
      rows: rows
        .filter((r) => D(r.amount).gt(0))
        .map((r) => {
          const paid = D(r.paid);
          const month = monthOf(r.month);
          const status = paid.gte(r.amount)
            ? ('paid' as const)
            : paid.gt(0)
              ? ('partial' as const)
              : month < thisMonth
                ? ('overdue' as const)
                : month === thisMonth
                  ? ('due' as const)
                  : ('upcoming' as const);
          return {
            month,
            amount: r.amount,
            paid: r.paid,
            status,
            kind: r.kind as 'plan',
            project: projectOf.get(r.rosterId) ?? '',
          };
        }),
      ledger: ledger.map((e) => {
        bal = bal.plus(e.credit).minus(e.debit);
        return {
          date: e.date,
          docNo: e.doc_no,
          debit: m2(e.debit),
          credit: m2(e.credit),
          balance: m2(bal),
        };
      }),
      deposits: deps.map((d) => ({
        id: d.id,
        docNo: d.docNo,
        date: d.depositDate,
        amount: d.amount,
        status: d.status,
      })),
    };
  }

  /** One of the member's own receipts; any other id is "not found". */
  async receipt(repo: RepoContext, depositId: string) {
    const me = await this.me(repo);
    const [d] = await repo.tx
      .select()
      .from(ghMemberDeposits)
      .where(
        and(
          eq(ghMemberDeposits.id, depositId),
          eq(ghMemberDeposits.memberId, me.member.id),
          isNull(ghMemberDeposits.deletedAt),
        ),
      );
    if (!d) throw new AppError('NOT_FOUND', 'Receipt not found');
    const allocs = await repo.tx
      .select({ month: ghMemberInstallments.month, amount: ghDepositAllocations.amount })
      .from(ghDepositAllocations)
      .innerJoin(
        ghMemberInstallments,
        eq(ghMemberInstallments.id, ghDepositAllocations.installmentId),
      )
      .where(and(eq(ghDepositAllocations.depositId, d.id), isNull(ghDepositAllocations.deletedAt)))
      .orderBy(asc(ghMemberInstallments.month));
    const extra = await repo.tx.execute<{
      project: string;
      company: string;
      voucher: string | null;
    }>(sql`
      select p.name as project, c.name as company,
        (select doc_no from acc_vouchers where id = ${d.voucherId ?? null}::uuid) as voucher
      from re_projects p join companies c on c.id = p.company_id where p.id = ${d.projectId}`);
    const x = extra.rows[0];
    return {
      id: d.id,
      docNo: d.docNo,
      date: d.depositDate,
      amount: d.amount,
      mode: d.mode,
      chequeNo: d.chequeNo,
      bankName: d.bankName,
      referenceNo: d.referenceNo,
      status: d.status,
      member: { memberNo: me.member.memberNo, name: me.member.name },
      project: { name: x?.project ?? '' },
      company: { name: x?.company ?? '' },
      voucherNo: x?.voucher ?? null,
      allocations: allocs.map((a) => ({ month: monthOf(a.month), amount: a.amount })),
    };
  }

  async apartment(repo: RepoContext) {
    const me = await this.me(repo);
    const name = (id: string) => me.projects.find((p) => p.id === id)?.name ?? '';
    const allocs = await this.allocations(repo, me.member.id);
    const projectIds = me.projects.map((p) => p.id);
    const draws = projectIds.length
      ? await repo.tx
          .select()
          .from(ghLotteryDraws)
          .where(
            and(
              inArray(ghLotteryDraws.projectId, projectIds),
              ne(ghLotteryDraws.status, 'superseded'),
              isNull(ghLotteryDraws.deletedAt),
            ),
          )
      : [];
    return {
      entitlements: me.roster
        .filter((r) => r.status !== 'replaced' && r.status !== 'exited')
        .map((r) => ({ project: name(r.projectId), units: r.units, type: r.entitlement })),
      allocations: allocs.map((a) => ({
        project: name(a.projectId),
        unitCode: a.unitCode,
        floor: a.floor,
        type: a.aptType,
        sizeSft: a.sizeSft,
        status: a.status as 'allotted',
        handedOverOn: a.handedOverOn,
      })),
      // Only the commitment and the revealed seed: other members' results are never listed.
      draws: draws.map((d) => ({
        project: name(d.projectId),
        docNo: d.docNo,
        status: d.status,
        seedHash: d.seedHash,
        seed: d.seed,
        verified: d.verified,
      })),
    };
  }

  async progress(repo: RepoContext) {
    const me = await this.me(repo);
    const out = [];
    for (const p of me.projects) {
      const ts = await this.tasks(repo, p.id);
      out.push({
        project: p,
        milestones: await this.milestones(repo, p.id),
        tasks: {
          planned: ts.filter((t) => t.status === 'planned').length,
          funded: ts.filter((t) => t.status === 'funded').length,
          inProgress: ts.filter((t) => t.status === 'in_progress').length,
          done: ts.filter((t) => t.status === 'done').length,
        },
        now: ts.filter((t) => t.status === 'in_progress').map((t) => t.name),
        next: ts
          .filter((t) => t.status === 'planned' || t.status === 'funded')
          .slice(0, 3)
          .map((t) => t.name),
      });
    }
    return { projects: out };
  }

  async account(repo: RepoContext) {
    const me = await this.me(repo);
    const [p] = await repo.tx
      .select({ phone: parties.phone })
      .from(parties)
      .where(eq(parties.id, me.member.partyId));
    const contact = (
      await repo.tx.execute<{ email: string | null; address: string | null }>(
        sql`select email, address from parties where id = ${me.member.partyId}`,
      )
    ).rows[0];
    const groups = await repo.tx
      .select({ code: ghGroups.code, name: ghGroups.name, land: ghLands.docNo })
      .from(ghGroupMembers)
      .innerJoin(ghGroups, eq(ghGroups.id, ghGroupMembers.groupId))
      .innerJoin(ghLands, eq(ghLands.id, ghGroups.landId))
      .where(
        and(
          eq(ghGroupMembers.memberId, me.member.id),
          isNull(ghGroupMembers.leftOn),
          isNull(ghGroupMembers.deletedAt),
        ),
      );
    const purchases = await repo.tx
      .select({
        docNo: ghUnitSales.docNo,
        date: ghUnitSales.saleDate,
        land: ghLands.docNo,
        units: ghUnitSales.unitsCount,
        price: ghUnitSales.price,
      })
      .from(ghUnitSales)
      .innerJoin(ghLands, eq(ghLands.id, ghUnitSales.landId))
      .where(
        and(
          eq(ghUnitSales.memberId, me.member.id),
          eq(ghUnitSales.status, 'confirmed'),
          isNull(ghUnitSales.deletedAt),
        ),
      )
      .orderBy(asc(ghUnitSales.saleDate));
    return {
      memberNo: me.member.memberNo,
      name: me.member.name,
      nameBn: me.member.nameBn,
      phone: p?.phone ?? null,
      email: contact?.email ?? null,
      address: contact?.address ?? null,
      units: me.roster
        .filter((r) => r.status === 'active' || r.status === 'defaulter')
        .reduce((a, r) => a + r.units, 0),
      groups,
      purchases,
    };
  }

  /** The member's own phone, e-mail and address (`gh.portal.account.update`), audited. */
  async updateAccount(
    repo: RepoContext,
    input: {
      phone?: string | null | undefined;
      email?: string | null | undefined;
      address?: string | null | undefined;
    },
  ) {
    const me = await this.me(repo);
    const change = await this.deps.parties.updateContact(repo, me.member.partyId, {
      ...(input.phone !== undefined ? { phone: input.phone?.trim() || null } : {}),
      ...(input.email !== undefined ? { email: input.email?.trim() || null } : {}),
      ...(input.address !== undefined ? { address: input.address?.trim() || null } : {}),
    });
    await this.gh.audit(repo, 'update', PORTAL_ENTITY, me.member.id, {
      contact: change.after,
      before: change.before,
    });
    return this.account(repo);
  }
}
