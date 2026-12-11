// Notices of the default automations (08-MODULES/group-housing.md §16, P5b-13): who is told and
// the facts a reminder needs.
//   - Recipients: the holders of a permission key in the company (never role names); the task
//     notices go to the project's manager when it names an active staff user, else to those who
//     fund tasks (`gh.task.fund`).
//   - Roster facts (`group_housing.roster`, the reminder automations run per active roster row):
//     member name and phone, project, the next installment (due on the last day of its month) and
//     the days to it, and what is overdue (months before this one, the defaulter rule's measure).
//   - Handover ready: an allotted apartment of a revealed draw whose member owes nothing due.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { permissionHolders, type RepoContext } from '@nexus/db';
import { sql } from 'drizzle-orm';

import { EVENT_AGGREGATE, handoverReady } from './events.js';
import { firstDay, monthOf } from './plan-rules.js';

export const DUE_REMINDER_TEMPLATE = 'gh.installment_reminder';
export const OVERDUE_REMINDER_TEMPLATE = 'gh.overdue_reminder';
export const DEFAULTER_TEMPLATE = 'gh.defaulter_flagged';
export const TASK_FUNDED_TEMPLATE = 'gh.task_funded';
export const TASK_BLOCKED_TEMPLATE = 'gh.task_blocked';
export const RECONCILIATION_TEMPLATE = 'gh.reconciliation_difference';
export const LOTTERY_TEMPLATE = 'gh.lottery_result';
export const HANDOVER_TEMPLATE = 'gh.handover_ready';

type Facts = Record<string, unknown>;

/** The request's company (events carry it). */
export function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

/** Users holding a permission in the request's company (at most 50). */
export function holders(repo: RepoContext, permission: string): Promise<string[]> {
  return permissionHolders(repo.tx, { permission, companyId: repo.companyId });
}

/** The project's manager (an active staff user), else those who fund tasks. */
export async function projectManagers(repo: RepoContext, projectId: string): Promise<string[]> {
  const res = await repo.tx.execute<{ id: string }>(sql`
    select u.id from re_projects p
      join users u on u.id = p.project_manager_id and u.status = 'active'
       and u.kind = 'staff' and u.deleted_at is null
     where p.id = ${projectId}::uuid`);
  if (res.rows.length) return res.rows.map((r) => r.id);
  return holders(repo, 'gh.task.fund');
}

/** The last day of a `YYYY-MM` month. */
export function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m, 0));
  return d.toISOString().slice(0, 10);
}

const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

export type OpenInstallment = { month: string; open: string };

/**
 * What a member owes as of `today`: overdue = open installments of months before this month
 * (amount and distinct months); the next due = the earliest open month from this month on, due on
 * its last day.
 */
export function dueFacts(rows: OpenInstallment[], today: string) {
  const thisMonth = monthOf(today);
  let overdue = new Decimal(0);
  const overdueMonths = new Set<string>();
  let nextMonth: string | null = null;
  let nextAmount = new Decimal(0);
  for (const r of [...rows].sort((a, b) => a.month.localeCompare(b.month))) {
    const month = monthOf(r.month);
    if (month < thisMonth) {
      overdue = overdue.plus(r.open);
      overdueMonths.add(month);
    } else if (nextMonth === null || nextMonth === month) {
      nextMonth = month;
      nextAmount = nextAmount.plus(r.open);
    }
  }
  const nextDueDate = nextMonth ? lastDayOf(nextMonth) : null;
  return {
    overdueAmount: overdue.toFixed(2),
    overdueMonths: overdueMonths.size,
    nextDueMonth: nextMonth,
    nextDueDate,
    nextDueAmount: nextMonth ? nextAmount.toFixed(2) : null,
    daysToNextDue: nextDueDate ? daysBetween(today, nextDueDate) : null,
  };
}

export class NoticeService {
  private readonly now: () => Date;

  constructor(now?: () => Date) {
    this.now = now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  /** Facts per entity for the automation engine (the worker registers them). */
  automationContext(): Record<string, (repo: RepoContext, id: string) => Promise<Facts | null>> {
    return { [EVENT_AGGREGATE.roster]: (repo, id) => this.rosterFacts(repo, id) };
  }

  /** A roster row: the member, the project and what they owe (reminders). */
  async rosterFacts(repo: RepoContext, rosterId: string): Promise<Facts | null> {
    const head = await repo.tx.execute<{
      status: string;
      member_no: string;
      member_name: string;
      member_phone: string | null;
      member_email: string | null;
      project_name: string;
      company_name: string;
    }>(sql`
      select r.status, m.member_no, pa.name as member_name, pa.phone as member_phone,
             pa.email as member_email,
             p.name as project_name, c.name as company_name
        from gh_roster r
        join gh_members m on m.id = r.member_id
        join parties pa on pa.id = m.party_id
        join re_projects p on p.id = r.project_id
        join companies c on c.id = r.company_id
       where r.id = ${rosterId}::uuid and r.deleted_at is null`);
    const h = head.rows[0];
    if (!h) return null;
    const open = await repo.tx.execute<OpenInstallment>(sql`
      select month::text as month, (amount - paid)::text as open
        from gh_member_installments
       where roster_id = ${rosterId}::uuid and deleted_at is null and paid < amount`);
    return {
      rosterStatus: h.status,
      memberNo: h.member_no,
      memberName: h.member_name,
      memberPhone: h.member_phone ?? null,
      memberEmail: h.member_email ?? null,
      projectName: h.project_name,
      companyName: h.company_name,
      ...dueFacts(open.rows, this.today()),
    };
  }

  /**
   * Publishes "handover ready" for the given allocations whose draw is revealed, still allotted,
   * and whose member owes nothing up to this month.
   */
  async announceHandoverReady(
    repo: RepoContext,
    where: { allocationIds?: string[]; rosterId?: string },
  ) {
    const filter = where.allocationIds
      ? sql`a.id = any(${sql.param(where.allocationIds)}::uuid[])`
      : sql`a.roster_id = ${where.rosterId ?? null}::uuid`;
    const cutoff = firstDay(monthOf(this.today()));
    const res = await repo.tx.execute<{
      id: string;
      unit_code: string;
      project_name: string;
      member_name: string;
      member_phone: string | null;
    }>(sql`
      select a.id, a.unit_code, p.name as project_name, pa.name as member_name,
             pa.phone as member_phone
        from gh_allocations a
        join gh_lottery_draws dr on dr.id = a.draw_id and dr.status = 'revealed'
        join re_projects p on p.id = a.project_id
        join gh_members m on m.id = a.member_id
        join parties pa on pa.id = m.party_id
       where ${filter} and a.deleted_at is null and a.status = 'allotted'
         and not exists (
           select 1 from gh_member_installments i
            where i.roster_id = a.roster_id and i.deleted_at is null and i.paid < i.amount
              and i.month <= ${cutoff}::date)`);
    for (const a of res.rows)
      await publish(
        repo,
        handoverReady,
        {
          allocationId: a.id,
          projectName: a.project_name,
          memberName: a.member_name,
          memberPhone: a.member_phone ?? null,
          unitCode: a.unit_code,
          companyId: companyOf(repo),
        },
        { aggregate: EVENT_AGGREGATE.allocation, aggregateId: a.id },
      );
    return res.rows.length;
  }
}
