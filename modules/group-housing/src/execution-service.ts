// Execution of a group project (08-MODULES/group-housing.md §8, §14; P5b-09; wireframe
// gh-execution-task-board). Tasks move planned → funded → in progress → done. Funding is the
// check: with the fund book locked, the available money (cash/bank − committed to funded tasks)
// must cover the task's remaining planned cost; the figures are stored on the task and in its
// check history, so work can't outrun collections and two tasks can't use the same money.
// Expenses post in the fund book (Dr construction WIP of the BOQ category / Cr cash/bank) and
// never take a task past its planned cost plus approved cover. An overrun is covered by the
// project's policy through an approval: `contingency_first` draws the category's contingency
// (memorandum, the money is already in the joint account), `member_call` adds an extra
// installment next month spread by units, `company_cover` posts an inter-book transfer from the
// company (company: Dr project support / Cr bank; fund: Dr bank / Cr contributions), `block`
// refuses spending above plan.
import {
  AppError,
  BOQ_CATEGORIES,
  type BoqCategory,
  type OverrunPolicy,
  toBusinessDate,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { EVENT_AGGREGATE, taskBlocked, taskFunded } from './events.js';
import { EXPENSE_ENTITY } from './funding-service.js';
import { D, type FundBook, invalid, m2, type ProjectFunds, rule } from './funds.js';
import { companyOf, projectManagers } from './notice-service.js';
import {
  deriveInstallments,
  firstDay,
  fundingCheck,
  monthOf,
  monthsFrom,
  remainingOf,
} from './plan-rules.js';
import type { PlanningService } from './planning-service.js';
import {
  ghMemberInstallments,
  ghMilestones,
  ghOverrunCovers,
  ghProjectRequirements,
  ghRoster,
  ghTaskExpenses,
  ghTaskFundingChecks,
  ghTasks,
  parties,
} from './schema.js';
import type { GroupHousingService } from './service.js';

export const TASK_ENTITY = 'group_housing.task';
export const OVERRUN_ENTITY = 'group_housing.overrun_cover';

/** Construction WIP account of each BOQ category in the joint account (manifest mappings). */
export const WIP_MAPPINGS: Record<BoqCategory, string> = {
  piling: 'gh.wip_piling',
  structure: 'gh.wip_structure',
  finishing: 'gh.wip_finishing',
  lift: 'gh.wip_lift_generator',
  generator: 'gh.wip_lift_generator',
  amenities: 'gh.wip_amenities',
  design: 'gh.wip_design',
  other: 'gh.construction_wip',
};
/** Company-book account of a company cover (company template 5106). */
export const PROJECT_SUPPORT_MAPPING = 'gh.project_support';

type Task = typeof ghTasks.$inferSelect;
type Cover = typeof ghOverrunCovers.$inferSelect;

/** A business date plus days (`YYYY-MM-DD`). */
const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const conflict = () =>
  new AppError('VERSION_CONFLICT', 'Someone else changed this task. The board was refreshed.');

export class ExecutionService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly funds: ProjectFunds,
    private readonly planning: PlanningService,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  private async context(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const book = await this.funds.book(repo, projectId);
    this.funds.assertAccess(repo, book);
    return { project: { id: project.id, code: project.code, name: project.name }, book };
  }

  async policy(repo: RepoContext, projectId: string): Promise<OverrunPolicy> {
    const [r] = await repo.tx
      .select({ policy: ghProjectRequirements.overrunPolicy })
      .from(ghProjectRequirements)
      .where(
        and(
          eq(ghProjectRequirements.projectId, projectId),
          isNull(ghProjectRequirements.deletedAt),
        ),
      );
    return (r?.policy as OverrunPolicy | undefined) ?? 'contingency_first';
  }

  private async task(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghTasks)
      .where(
        and(
          eq(ghTasks.id, id),
          eq(ghTasks.companyId, repo.companyId ?? ''),
          isNull(ghTasks.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Task not found');
    return row;
  }

  private async milestoneNames(repo: RepoContext, ids: string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await repo.tx
      .select({ id: ghMilestones.id, name: ghMilestones.name })
      .from(ghMilestones)
      .where(inArray(ghMilestones.id, ids));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private card(
    t: Task,
    available: string,
    milestones: Map<string, string>,
    covers: Cover[],
    policy: OverrunPolicy,
  ) {
    const remaining = remainingOf(t.plannedCost, t.covered, t.spent);
    const check = fundingCheck(available, remaining);
    const pending = covers.find((c) => c.taskId === t.id && c.status === 'pending');
    return {
      id: t.id,
      version: t.version,
      name: t.name,
      category: t.category as BoqCategory,
      milestone: t.milestoneId
        ? { id: t.milestoneId, name: milestones.get(t.milestoneId) ?? '' }
        : null,
      plannedStart: t.plannedStart,
      plannedEnd: t.plannedEnd,
      plannedCost: t.plannedCost,
      covered: t.covered,
      spent: t.spent,
      remaining,
      status: t.status as 'planned',
      fundedOn: t.fundedOn,
      startedOn: t.startedOn,
      completedOn: t.completedOn,
      short: t.status === 'planned' ? check.short : null,
      overrun: pending
        ? { amount: pending.amount, pending: true, blocked: false }
        : policy === 'block' &&
            t.status !== 'done' &&
            D(t.spent).gte(D(t.plannedCost).plus(t.covered)) &&
            D(t.spent).gt(0)
          ? { amount: '0.00', pending: false, blocked: true }
          : null,
    };
  }

  async board(repo: RepoContext, projectId: string) {
    const { project, book } = await this.context(repo, projectId);
    const pos = await this.funds.position(repo, projectId, book);
    const tasks = await repo.tx
      .select()
      .from(ghTasks)
      .where(and(eq(ghTasks.projectId, projectId), isNull(ghTasks.deletedAt)))
      .orderBy(asc(ghTasks.plannedStart), asc(ghTasks.name));
    const covers = await this.covers(repo, projectId);
    const policy = await this.policy(repo, projectId);
    const names = await this.milestoneNames(repo, [
      ...new Set(tasks.map((t) => t.milestoneId).filter((v): v is string => !!v)),
    ]);
    return {
      project,
      book,
      balance: pos.balance,
      committed: pos.committed,
      available: pos.available,
      policy,
      tasks: tasks.map((t) => this.card(t, pos.available, names, covers, policy)),
      milestones: await this.planning.milestones(repo, projectId),
      spend: await this.spend(repo, projectId, tasks, covers),
    };
  }

  private async covers(repo: RepoContext, projectId: string) {
    return repo.tx
      .select()
      .from(ghOverrunCovers)
      .where(and(eq(ghOverrunCovers.projectId, projectId), isNull(ghOverrunCovers.deletedAt)))
      .orderBy(desc(ghOverrunCovers.createdAt));
  }

  private async contingencyLeft(
    repo: RepoContext,
    projectId: string,
    category: BoqCategory,
    covers?: Cover[],
  ) {
    const budget = await this.planning.approvedBudget(repo, projectId);
    const all = covers ?? (await this.covers(repo, projectId));
    const used = all
      .filter(
        (c) =>
          c.status === 'approved' && c.policy === 'contingency_first' && c.category === category,
      )
      .reduce((a, c) => a.plus(c.amount), D('0'));
    return {
      contingency: budget.get(category)?.contingency ?? '0.00',
      used: m2(used),
      left: m2(D(budget.get(category)?.contingency ?? '0').minus(used)),
    };
  }

  /** Actual vs BOQ vs budget per category (approved version), contingency used. */
  private async spend(repo: RepoContext, projectId: string, tasks: Task[], covers: Cover[]) {
    const budget = await this.planning.approvedBudget(repo, projectId);
    const out = [];
    for (const category of BOQ_CATEGORIES) {
      const own = tasks.filter((t) => t.category === category && t.status !== 'cancelled');
      const b = budget.get(category);
      if (!b && !own.length) continue;
      const c = await this.contingencyLeft(repo, projectId, category, covers);
      out.push({
        category,
        boq: b?.boq ?? '0.00',
        budget: b?.total ?? '0.00',
        contingency: c.contingency,
        contingencyUsed: c.used,
        planned: m2(own.reduce((a, t) => a.plus(t.plannedCost), D('0'))),
        actual: m2(own.reduce((a, t) => a.plus(t.spent), D('0'))),
      });
    }
    return out;
  }

  async detail(repo: RepoContext, id: string) {
    const t = await this.task(repo, id);
    const { book } = await this.context(repo, t.projectId);
    const pos = await this.funds.position(repo, t.projectId, book);
    const covers = (await this.covers(repo, t.projectId)).filter((c) => c.taskId === id);
    const policy = await this.policy(repo, t.projectId);
    const names = await this.milestoneNames(repo, t.milestoneId ? [t.milestoneId] : []);
    const expenses = await repo.tx
      .select({ e: ghTaskExpenses, partyName: parties.name })
      .from(ghTaskExpenses)
      .leftJoin(parties, eq(parties.id, ghTaskExpenses.partyId))
      .where(and(eq(ghTaskExpenses.taskId, id), isNull(ghTaskExpenses.deletedAt)))
      .orderBy(desc(ghTaskExpenses.expenseDate), desc(ghTaskExpenses.createdAt));
    const accounts = await this.funds.accounts(repo, book);
    const accById = new Map(accounts.map((a) => [a.id, a]));
    const vids = expenses.map((x) => x.e.voucherId).filter((v): v is string => !!v);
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
    const checks = await repo.tx
      .select()
      .from(ghTaskFundingChecks)
      .where(and(eq(ghTaskFundingChecks.taskId, id), isNull(ghTaskFundingChecks.deletedAt)))
      .orderBy(desc(ghTaskFundingChecks.checkedAt));
    return {
      task: this.card(t, pos.available, names, covers, policy),
      expenses: expenses.map(({ e, partyName }) => {
        const a = accById.get(e.accountId);
        return {
          id: e.id,
          date: e.expenseDate,
          amount: e.amount,
          description: e.description,
          billRef: e.billRef,
          party: e.partyId ? { id: e.partyId, name: partyName ?? '' } : null,
          account: a ? { id: a.id, code: a.code, name: a.name } : null,
          status: e.status as 'posted',
          voucher:
            e.voucherId && vmap.get(e.voucherId)
              ? { id: e.voucherId, docNo: vmap.get(e.voucherId)! }
              : null,
        };
      }),
      checks: checks.map((c) => ({
        checkedAt: c.checkedAt.toISOString(),
        remaining: c.remaining,
        available: c.available,
        ok: c.ok,
      })),
      covers: covers.map(coverView),
      policy,
      contingencyLeft: (await this.contingencyLeft(repo, t.projectId, t.category as BoqCategory))
        .left,
      accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: a.name })),
    };
  }

  /** New task or an edit (`gh.task.create` / `gh.task.update`); cost changes only while planned. */
  async saveTask(
    repo: RepoContext,
    projectId: string,
    taskId: string | null,
    input: {
      version?: number | null | undefined;
      name: string;
      category: BoqCategory;
      milestoneId?: string | null | undefined;
      plannedStart: string;
      plannedEnd: string;
      plannedCost: string;
    },
  ) {
    await this.gh.groupProject(repo, projectId);
    if (input.milestoneId) {
      const [m] = await repo.tx
        .select({ id: ghMilestones.id })
        .from(ghMilestones)
        .where(
          and(
            eq(ghMilestones.id, input.milestoneId),
            eq(ghMilestones.projectId, projectId),
            isNull(ghMilestones.deletedAt),
          ),
        );
      if (!m) throw invalid('milestoneId', 'Choose a milestone of this project', 'not_found');
    }
    const values = {
      name: input.name.trim(),
      category: input.category,
      milestoneId: input.milestoneId ?? null,
      plannedStart: input.plannedStart,
      plannedEnd: input.plannedEnd,
      plannedCost: m2(input.plannedCost),
    };
    if (!taskId) {
      const id = newId();
      await repo.tx.insert(ghTasks).values({ id, ...this.gh.stamp(repo), projectId, ...values });
      await this.gh.audit(repo, 'create', TASK_ENTITY, id, values);
      return this.detail(repo, id);
    }
    const t = await this.task(repo, taskId, true);
    if (t.projectId !== projectId) throw new AppError('NOT_FOUND', 'Task not found');
    if (input.version !== undefined && input.version !== null && t.version !== input.version)
      throw conflict();
    if (
      t.status !== 'planned' &&
      (!D(values.plannedCost).eq(t.plannedCost) || values.category !== t.category)
    )
      throw rule(
        'task_funded',
        'The task is funded: its cost and category no longer change (request overrun cover instead)',
        'plannedCost',
      );
    if (t.status === 'done' || t.status === 'cancelled')
      throw rule('task_closed', `The task is ${t.status}`);
    await repo.tx
      .update(ghTasks)
      .set({ ...values, version: t.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghTasks.id, t.id));
    await this.gh.audit(repo, 'update', TASK_ENTITY, t.id, values);
    return this.detail(repo, t.id);
  }

  async updateTask(
    repo: RepoContext,
    id: string,
    input: Parameters<ExecutionService['saveTask']>[3],
  ) {
    const t = await this.task(repo, id);
    return this.saveTask(repo, t.projectId, id, input);
  }

  private async move(
    repo: RepoContext,
    t: Task,
    set: Partial<typeof ghTasks.$inferInsert>,
    to: string,
  ) {
    await repo.tx
      .update(ghTasks)
      .set({
        ...set,
        status: to,
        version: t.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghTasks.id, t.id));
    await this.gh.audit(repo, 'transition', TASK_ENTITY, t.id, { from: t.status, to, ...set });
  }

  /** planned → funded (`gh.task.fund`): the funding check, figures stored, book locked. */
  async fund(repo: RepoContext, id: string, input: { version: number }) {
    const t0 = await this.task(repo, id);
    const { book, project } = await this.context(repo, t0.projectId);
    this.funds.assertOpen(book);
    await this.funds.lock(repo, book);
    const t = await this.task(repo, id, true);
    if (t.version !== input.version) throw conflict();
    if (t.status !== 'planned')
      throw rule('task_not_planned', `The task is ${t.status}, not planned`);
    const pos = await this.funds.position(repo, t.projectId, book);
    const remaining = remainingOf(t.plannedCost, t.covered, t.spent);
    const check = fundingCheck(pos.available, remaining);
    if (!check.ok)
      throw rule(
        'not_enough_funds',
        `Available is ${pos.available} — not enough (short ${check.short}). Nothing was changed.`,
        'available',
        { available: pos.available, short: check.short, remaining },
      );
    const at = this.now();
    await repo.tx.insert(ghTaskFundingChecks).values({
      id: newId(),
      ...this.gh.stamp(repo),
      taskId: t.id,
      checkedAt: at,
      remaining,
      available: pos.available,
      ok: true,
    });
    await this.move(
      repo,
      t,
      {
        fundedOn: this.today(),
        fundingCheckedAt: at,
        availableAtCheck: pos.available,
        statusReason: null,
      },
      'funded',
    );
    // Task funded → the project manager is told (§16, default automation).
    await publish(
      repo,
      taskFunded,
      {
        taskId: t.id,
        projectId: t.projectId,
        projectName: project.name,
        taskName: t.name,
        amount: remaining,
        available: pos.available,
        notifyUserIds: await projectManagers(repo, t.projectId),
        companyId: companyOf(repo),
      },
      { aggregate: EVENT_AGGREGATE.project, aggregateId: t.projectId },
    );
    return {
      detail: await this.detail(repo, id),
      check: { remaining, available: pos.available, after: check.after },
    };
  }

  /**
   * Funding look-ahead (daily, with the reconciliation job; §16): planned tasks starting within
   * `days` (or already due) that the joint account can't fund now get a failed check stored and
   * the project manager is told — once, until the task is funded or a check passes again.
   */
  async lookAhead(repo: RepoContext, projectId: string, days = 7) {
    const { book, project } = await this.context(repo, projectId);
    if (book.closedAt) return { blocked: 0, told: 0 };
    const until = addDays(this.today(), days);
    const tasks = await repo.tx
      .select()
      .from(ghTasks)
      .where(
        and(
          eq(ghTasks.projectId, projectId),
          eq(ghTasks.status, 'planned'),
          sql`${ghTasks.plannedStart} <= ${until}`,
          isNull(ghTasks.deletedAt),
        ),
      )
      .orderBy(asc(ghTasks.plannedStart));
    if (!tasks.length) return { blocked: 0, told: 0 };
    const pos = await this.funds.position(repo, projectId, book);
    let blocked = 0;
    let told = 0;
    let managers: string[] | null = null;
    for (const t of tasks) {
      const remaining = remainingOf(t.plannedCost, t.covered, t.spent);
      const check = fundingCheck(pos.available, remaining);
      if (check.ok) continue;
      blocked++;
      const [last] = await repo.tx
        .select({ ok: ghTaskFundingChecks.ok })
        .from(ghTaskFundingChecks)
        .where(and(eq(ghTaskFundingChecks.taskId, t.id), isNull(ghTaskFundingChecks.deletedAt)))
        .orderBy(desc(ghTaskFundingChecks.checkedAt))
        .limit(1);
      if (last && !last.ok) continue; // told already
      await repo.tx.insert(ghTaskFundingChecks).values({
        id: newId(),
        ...this.gh.stamp(repo),
        taskId: t.id,
        checkedAt: this.now(),
        remaining,
        available: pos.available,
        ok: false,
      });
      managers ??= await projectManagers(repo, projectId);
      await publish(
        repo,
        taskBlocked,
        {
          taskId: t.id,
          projectId,
          projectName: project.name,
          taskName: t.name,
          plannedStart: t.plannedStart,
          amount: remaining,
          available: pos.available,
          shortfall: check.short ?? '0.00',
          notifyUserIds: managers,
          companyId: companyOf(repo),
        },
        { aggregate: EVENT_AGGREGATE.project, aggregateId: projectId },
      );
      told++;
    }
    return { blocked, told };
  }

  /** The daily job: the look-ahead on every open group project of the company with a joint account. */
  async lookAheadAll(repo: RepoContext) {
    const res = await repo.tx.execute<{ id: string; code: string }>(sql`
      select p.id, p.code from re_projects p
      join companies c on c.project_id = p.id and c.kind = 'fund' and c.deleted_at is null
      where p.company_id = ${repo.companyId} and p.delivery_model = 'group'
        and p.status <> 'closed' and p.deleted_at is null`);
    const out = [];
    for (const p of res.rows) out.push({ project: p.code, ...(await this.lookAhead(repo, p.id)) });
    return out;
  }

  /** funded → in progress (`gh.task.update`); the money was committed at funding. */
  async start(
    repo: RepoContext,
    id: string,
    input: { version: number; date?: string | null | undefined },
  ) {
    const t = await this.task(repo, id, true);
    if (t.version !== input.version) throw conflict();
    if (t.status !== 'funded') throw rule('task_not_funded', 'Fund the task before starting it');
    await this.move(repo, t, { startedOn: input.date ?? this.today() }, 'in_progress');
    return this.detail(repo, id);
  }

  async complete(
    repo: RepoContext,
    id: string,
    input: { version: number; date?: string | null | undefined },
  ) {
    const t = await this.task(repo, id, true);
    if (t.version !== input.version) throw conflict();
    if (t.status !== 'in_progress')
      throw rule('task_not_started', 'Only a started task is completed');
    const date = input.date ?? this.today();
    if (date > this.today()) throw invalid('date', 'Not in the future', 'future');
    await this.move(repo, t, { completedOn: date }, 'done');
    return this.detail(repo, id);
  }

  /** funded → planned with a reason, only without expenses (frees the money). */
  async unfund(
    repo: RepoContext,
    id: string,
    input: { version: number; reason?: string | null | undefined },
  ) {
    const t = await this.task(repo, id, true);
    if (t.version !== input.version) throw conflict();
    if (t.status !== 'funded') throw rule('task_not_funded', 'Only a funded task can be un-funded');
    if (!input.reason?.trim()) throw invalid('reason', 'Give the reason', 'required');
    if (D(t.spent).gt(0)) throw rule('task_has_expenses', 'The task has expenses: it stays funded');
    await this.move(
      repo,
      t,
      {
        fundedOn: null,
        fundingCheckedAt: null,
        availableAtCheck: null,
        statusReason: input.reason.trim(),
      },
      'planned',
    );
    return this.detail(repo, id);
  }

  async cancel(
    repo: RepoContext,
    id: string,
    input: { version: number; reason?: string | null | undefined },
  ) {
    const t = await this.task(repo, id, true);
    if (t.version !== input.version) throw conflict();
    if (t.status !== 'planned' && t.status !== 'funded')
      throw rule('task_not_cancellable', `A task ${t.status} can’t be cancelled`);
    if (!input.reason?.trim()) throw invalid('reason', 'Give the reason', 'required');
    if (D(t.spent).gt(0))
      throw rule('task_has_expenses', 'The task has expenses: complete it instead');
    await this.move(repo, t, { statusReason: input.reason.trim() }, 'cancelled');
    return this.detail(repo, id);
  }

  // ---------------------------------------------------------------- expenses

  /** An expense of a funded or started task (`gh.expense.create`), posted in the fund book. */
  async addExpense(
    repo: RepoContext,
    id: string,
    input: {
      date: string;
      amount: string;
      description: string;
      billRef?: string | null | undefined;
      partyId?: string | null | undefined;
      accountId: string;
    },
  ) {
    const t = await this.task(repo, id, true);
    const { book } = await this.context(repo, t.projectId);
    this.funds.assertOpen(book);
    if (t.status !== 'funded' && t.status !== 'in_progress')
      throw rule('task_not_funded', 'Expenses are recorded on funded or started tasks only');
    const amount = m2(input.amount);
    if (D(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    const limit = D(t.plannedCost).plus(t.covered);
    const after = D(t.spent).plus(amount);
    if (after.gt(limit)) {
      const over = m2(after.minus(limit));
      if ((await this.policy(repo, t.projectId)) === 'block')
        throw rule(
          'overrun_blocked',
          'This project blocks spending above plan. Ask for a plan revision.',
          'amount',
          { over },
        );
      throw rule(
        'overrun_needs_cover',
        `This takes the task ${over} over its plan: request overrun cover first`,
        'amount',
        { over },
      );
    }
    await this.funds.assertCashBank(repo, book, input.accountId);
    const fund = this.funds.inBook(repo, book);
    const expenseId = newId();
    const narration =
      `Task expense · ${t.name} · ${input.description.trim()}${input.billRef ? ` · bill ${input.billRef}` : ''}`.slice(
        0,
        500,
      );
    const posted = await this.funds.deps.accounting.post(fund, {
      voucherType: 'journal',
      postingDate: input.date,
      narration,
      partyId: input.partyId ?? null,
      sourceEntity: EXPENSE_ENTITY,
      sourceId: expenseId,
      lines: [
        {
          accountId: await this.funds.deps.accounting.mapping(
            fund,
            WIP_MAPPINGS[t.category as BoqCategory],
          ),
          debit: amount,
          narration,
        },
        { accountId: input.accountId, credit: amount, narration },
      ],
    });
    await repo.tx.insert(ghTaskExpenses).values({
      id: expenseId,
      ...this.gh.stamp(repo),
      taskId: t.id,
      projectId: t.projectId,
      fundBookId: book.id,
      category: t.category,
      expenseDate: input.date,
      amount,
      description: input.description.trim(),
      billRef: input.billRef?.trim() || null,
      partyId: input.partyId ?? null,
      accountId: input.accountId,
      voucherId: posted.voucherId,
    });
    await repo.tx
      .update(ghTasks)
      .set({
        spent: m2(after),
        version: t.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghTasks.id, t.id));
    await this.gh.audit(repo, 'create', EXPENSE_ENTITY, expenseId, {
      task: t.name,
      amount,
      voucher: posted.docNo,
    });
    return this.detail(repo, id);
  }

  async cancelExpense(repo: RepoContext, id: string, expenseId: string, input: { reason: string }) {
    const t = await this.task(repo, id, true);
    const { book } = await this.context(repo, t.projectId);
    this.funds.assertOpen(book);
    const [e] = await repo.tx
      .select()
      .from(ghTaskExpenses)
      .where(
        and(
          eq(ghTaskExpenses.id, expenseId),
          eq(ghTaskExpenses.taskId, id),
          isNull(ghTaskExpenses.deletedAt),
        ),
      )
      .for('update');
    if (!e) throw new AppError('NOT_FOUND', 'Expense not found');
    if (e.status !== 'posted') throw rule('expense_cancelled', 'This expense is already cancelled');
    if (e.voucherId)
      await this.funds.deps.accounting.reverse(
        this.funds.inBook(repo, book),
        e.voucherId,
        input.reason,
      );
    await repo.tx
      .update(ghTaskExpenses)
      .set({
        status: 'cancelled',
        cancelledOn: this.today(),
        cancelReason: input.reason.trim(),
        version: e.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghTaskExpenses.id, e.id));
    await repo.tx
      .update(ghTasks)
      .set({
        spent: m2(D(t.spent).minus(e.amount)),
        version: t.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghTasks.id, t.id));
    await this.gh.audit(repo, 'update', EXPENSE_ENTITY, e.id, {
      cancelled: true,
      reason: input.reason,
    });
    return this.detail(repo, id);
  }

  // ---------------------------------------------------------------- overrun cover

  private postingsPreview(t: Task, policy: OverrunPolicy, amount: string) {
    const cat = t.category as BoqCategory;
    if (policy === 'contingency_first')
      return [
        { book: 'memo' as const, debit: `contingency:${cat}`, credit: `task:${t.name}`, amount },
      ];
    if (policy === 'member_call') {
      const next = monthsFrom(monthOf(this.today()), 2)[1]!;
      return [
        {
          book: 'memo' as const,
          debit: `installments:${next}`,
          credit: 'members by units',
          amount,
        },
      ];
    }
    return [
      { book: 'company' as const, debit: PROJECT_SUPPORT_MAPPING, credit: 'acc.bank', amount },
      { book: 'fund' as const, debit: 'acc.bank', credit: 'acc.interbook_clearing', amount },
    ];
  }

  /** Request cover for an overrun (`gh.task.update`); the project's policy applies. */
  async requestCover(repo: RepoContext, id: string, input: { amount: string; reason: string }) {
    const t = await this.task(repo, id, true);
    await this.context(repo, t.projectId);
    if (t.status !== 'funded' && t.status !== 'in_progress')
      throw rule('task_not_funded', 'Cover is requested for funded or started tasks');
    const policy = await this.policy(repo, t.projectId);
    if (policy === 'block')
      throw rule(
        'overrun_blocked',
        'This project blocks spending above plan. Ask for a plan revision.',
      );
    const amount = m2(input.amount);
    if (D(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    const covers = await this.covers(repo, t.projectId);
    if (covers.some((c) => c.taskId === id && c.status === 'pending'))
      throw rule('cover_pending', 'A cover request for this task is waiting for approval');
    if (policy === 'contingency_first') {
      const c = await this.contingencyLeft(repo, t.projectId, t.category as BoqCategory, covers);
      if (D(c.left).lt(amount))
        throw rule(
          'contingency_exhausted',
          `Contingency left for this category is ${c.left}`,
          'amount',
          { left: c.left },
        );
    }
    const coverId = newId();
    await repo.tx.insert(ghOverrunCovers).values({
      id: coverId,
      ...this.gh.stamp(repo),
      taskId: t.id,
      projectId: t.projectId,
      category: t.category,
      amount,
      policy,
      reason: input.reason.trim(),
      postings: this.postingsPreview(t, policy, amount),
    });
    await this.gh.audit(repo, 'create', OVERRUN_ENTITY, coverId, { task: t.name, amount, policy });
    return this.detail(repo, id);
  }

  private async cover(repo: RepoContext, coverId: string) {
    const [c] = await repo.tx
      .select()
      .from(ghOverrunCovers)
      .where(
        and(
          eq(ghOverrunCovers.id, coverId),
          eq(ghOverrunCovers.companyId, repo.companyId ?? ''),
          isNull(ghOverrunCovers.deletedAt),
        ),
      )
      .for('update');
    if (!c) throw new AppError('NOT_FOUND', 'Cover request not found');
    return c;
  }

  /** Approves a cover (`gh.overrun.approve`) and applies the policy recorded on it. */
  async approveCover(
    repo: RepoContext,
    coverId: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const c = await this.cover(repo, coverId);
    if (c.version !== input.version) throw conflict();
    if (c.status !== 'pending') throw rule('cover_decided', `This request is already ${c.status}`);
    const t = await this.task(repo, c.taskId, true);
    const { book } = await this.context(repo, t.projectId);
    this.funds.assertOpen(book);
    let result: string;
    let transferId: string | null = null;
    const policy = c.policy as OverrunPolicy;
    if (policy === 'contingency_first') {
      const left = await this.contingencyLeft(repo, t.projectId, t.category as BoqCategory);
      if (D(left.left).lt(c.amount))
        throw rule('contingency_exhausted', `Contingency left for this category is ${left.left}`);
      result = `contingency ${t.category} −${c.amount} (left ${m2(D(left.left).minus(c.amount))})`;
    } else if (policy === 'member_call') {
      const month = monthsFrom(monthOf(this.today()), 2)[1]!;
      const roster = await repo.tx
        .select({ id: ghRoster.id, units: ghRoster.unitsCount })
        .from(ghRoster)
        .where(
          and(
            eq(ghRoster.projectId, t.projectId),
            eq(ghRoster.status, 'active'),
            isNull(ghRoster.deletedAt),
          ),
        );
      const members = roster
        .filter((r) => r.units > 0)
        .map((r) => ({ id: r.id, weight: String(r.units) }));
      if (!members.length) throw rule('no_weights', 'No member on the roster has units to call on');
      const d = deriveInstallments({ total: c.amount, members, months: 1, rounding: 'none' });
      const stamp = this.gh.stamp(repo);
      await repo.tx.insert(ghMemberInstallments).values(
        [...d.amounts].map(([rosterId, [amount]]) => ({
          id: newId(),
          ...stamp,
          projectId: t.projectId,
          rosterId,
          overrunCoverId: c.id,
          kind: 'overrun_call',
          month: firstDay(month),
          amount: amount!,
        })),
      );
      result = `member call ${c.amount} over ${members.length} members in ${month}`;
    } else {
      const fromAccountId = await this.funds.deps.accounting.mapping(repo, 'acc.bank');
      const counter = await this.funds.deps.accounting.mapping(repo, PROJECT_SUPPORT_MAPPING);
      const tr = await this.funds.deps.fundBooks.transfer(repo, {
        toCompanyId: book.id,
        transferDate: this.today(),
        amount: c.amount,
        purpose: `Overrun cover · ${t.name}`,
        fromAccountId,
        fromCounterAccountId: counter,
        sourceEntity: OVERRUN_ENTITY,
        sourceId: c.id,
      });
      transferId = tr.id;
      result = `company cover ${c.amount} by transfer ${tr.docNo}`;
    }
    await repo.tx
      .update(ghOverrunCovers)
      .set({
        status: 'approved',
        decidedBy: repo.userId,
        decidedAt: this.now(),
        comment: input.comment?.trim() || null,
        result,
        transferId,
        version: c.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghOverrunCovers.id, c.id));
    await repo.tx
      .update(ghTasks)
      .set({
        covered: m2(D(t.covered).plus(c.amount)),
        version: t.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghTasks.id, t.id));
    await this.gh.audit(repo, 'transition', OVERRUN_ENTITY, c.id, { to: 'approved', result });
    return this.detail(repo, t.id);
  }

  async rejectCover(
    repo: RepoContext,
    coverId: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const c = await this.cover(repo, coverId);
    if (c.version !== input.version) throw conflict();
    if (c.status !== 'pending') throw rule('cover_decided', `This request is already ${c.status}`);
    if (!input.comment?.trim()) throw invalid('comment', 'Say why it is rejected', 'required');
    await repo.tx
      .update(ghOverrunCovers)
      .set({
        status: 'rejected',
        decidedBy: repo.userId,
        decidedAt: this.now(),
        comment: input.comment.trim(),
        version: c.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghOverrunCovers.id, c.id));
    await this.gh.audit(repo, 'transition', OVERRUN_ENTITY, c.id, { to: 'rejected' });
    return this.detail(repo, c.taskId);
  }

  /** The fund book the task's money lives in (routes resolve access through it). */
  async bookOfTask(repo: RepoContext, id: string): Promise<FundBook> {
    const t = await this.task(repo, id);
    return this.funds.book(repo, t.projectId);
  }
}

function coverView(c: Cover) {
  return {
    id: c.id,
    version: c.version,
    amount: c.amount,
    policy: c.policy as OverrunPolicy,
    status: c.status as 'pending',
    reason: c.reason,
    postings: c.postings as { book: 'memo'; debit: string; credit: string; amount: string }[],
    requestedAt: c.createdAt.toISOString(),
    decidedAt: c.decidedAt ? c.decidedAt.toISOString() : null,
    comment: c.comment,
    result: c.result,
  };
}
