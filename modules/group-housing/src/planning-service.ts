// Planning of a group project (08-MODULES/group-housing.md §6; P5b-07; wireframe
// gh-boq-budget-editor). A plan version holds the BOQ lines (amount = qty × rate, server Decimal)
// and the contingency % per category; the budget agreed must equal Σ BOQ + Σ contingency before
// the version can be submitted or approved (`not_reconciled`). One version is worked on at a
// time (draft → submitted → approved | rejected); a revision copies the approved version and
// supersedes it only when approved, so every version stays viewable with its diff. From the
// approved budget the installment plan is derived (equal per unit, by entitlement size or custom
// weights; nearest-100 rounding, the remainder in the last month) and it sums exactly to the
// funding total; a later derivation replaces only future, unpaid months.
import {
  AppError,
  BOQ_CATEGORIES,
  type BoqCategory,
  type DerivationMethod,
  toBusinessDate,
} from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from 'drizzle-orm';

import { D, invalid, m2, type ProjectFunds, rule } from './funds.js';
import {
  boqAmount,
  type BoqLine,
  budgetByCategory,
  deriveInstallments,
  firstDay,
  monthOf,
  monthsFrom,
  planDiff,
  reconcileBudget,
} from './plan-rules.js';
import {
  ghBoqItems,
  ghBudgetLines,
  ghInstallmentPlans,
  ghMemberInstallments,
  ghMembers,
  ghMilestones,
  ghPlanVersions,
  ghRoster,
  ghTasks,
  parties,
} from './schema.js';
import type { GroupHousingService } from './service.js';

export const PLAN_ENTITY = 'group_housing.plan_version';
export const INSTALLMENT_PLAN_ENTITY = 'group_housing.installment_plan';
export const MILESTONE_ENTITY = 'group_housing.milestone';

type Plan = typeof ghPlanVersions.$inferSelect;
type Item = typeof ghBoqItems.$inferSelect;

const conflict = (what: string) =>
  new AppError(
    'VERSION_CONFLICT',
    `Someone else changed this ${what}. Reload to see their changes.`,
  );

const summary = (p: Plan) => ({
  id: p.id,
  versionNo: p.versionNo,
  status: p.status as 'draft',
  changeReason: p.changeReason,
  budgetTotal: p.budgetTotal,
  submittedAt: p.submittedAt ? p.submittedAt.toISOString() : null,
  approvedOn: p.approvedOn,
});

const asLine = (i: Item): BoqLine => ({
  category: i.category as BoqCategory,
  code: i.code,
  description: i.description,
  quantity: i.quantity,
  rate: i.rate,
  amount: i.amount,
});

export class PlanningService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly funds: ProjectFunds,
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  private async plan(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghPlanVersions)
      .where(
        and(
          eq(ghPlanVersions.id, id),
          eq(ghPlanVersions.companyId, repo.companyId ?? ''),
          isNull(ghPlanVersions.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Plan version not found');
    return row;
  }

  private draft(p: Plan) {
    if (p.status !== 'draft')
      throw rule(
        'plan_locked',
        `Plan v${p.versionNo} is ${p.status}: start a new revision to change it`,
      );
  }

  private async bump(repo: RepoContext, p: Plan, set: Partial<typeof ghPlanVersions.$inferInsert>) {
    await repo.tx
      .update(ghPlanVersions)
      .set({ ...set, version: p.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghPlanVersions.id, p.id));
  }

  private async touch(repo: RepoContext, planId: string) {
    await repo.tx
      .update(ghPlanVersions)
      .set({ updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghPlanVersions.id, planId));
  }

  private async items(repo: RepoContext, planId: string) {
    return repo.tx
      .select()
      .from(ghBoqItems)
      .where(and(eq(ghBoqItems.planVersionId, planId), isNull(ghBoqItems.deletedAt)))
      .orderBy(asc(ghBoqItems.category), asc(ghBoqItems.code));
  }

  private async pcts(repo: RepoContext, planId: string) {
    const rows = await repo.tx
      .select({ category: ghBudgetLines.category, pct: ghBudgetLines.contingencyPct })
      .from(ghBudgetLines)
      .where(and(eq(ghBudgetLines.planVersionId, planId), isNull(ghBudgetLines.deletedAt)));
    return new Map(rows.map((r) => [r.category as BoqCategory, r.pct]));
  }

  /** Budget rows and the reconciliation of a version (computed, never stored). */
  async figures(repo: RepoContext, p: Plan) {
    const items = await this.items(repo, p.id);
    const budget = budgetByCategory(items.map(asLine), await this.pcts(repo, p.id));
    return { items, budget, ...reconcileBudget(p.budgetTotal, budget) };
  }

  private async liveDiff(repo: RepoContext, p: Plan) {
    if (!p.basedOnId) return null;
    const base = await this.plan(repo, p.basedOnId);
    const before = await this.figures(repo, base);
    const after = await this.figures(repo, p);
    return {
      against: { id: base.id, versionNo: base.versionNo },
      ...planDiff(before.items.map(asLine), after.items.map(asLine), {
        before: before.computedTotal,
        after: after.computedTotal,
      }),
    };
  }

  async detail(repo: RepoContext, id: string) {
    const p = await this.plan(repo, id);
    const project = await this.gh.groupProject(repo, p.projectId);
    const f = await this.figures(repo, p);
    const base = p.basedOnId ? await this.plan(repo, p.basedOnId) : null;
    const diff =
      p.status === 'draft' || !p.diff
        ? await this.liveDiff(repo, p)
        : (p.diff as Awaited<ReturnType<PlanningService['liveDiff']>>);
    const changed = new Map<string, 'added' | 'changed'>();
    for (const l of diff?.lines ?? [])
      if (l.kind !== 'removed') changed.set(`${l.category}|${l.code}`, l.kind);
    return {
      id: p.id,
      version: p.version,
      versionNo: p.versionNo,
      status: p.status as 'draft',
      project: { id: project.id, code: project.code, name: project.name },
      changeReason: p.changeReason,
      basedOn: base ? { id: base.id, versionNo: base.versionNo } : null,
      budgetTotal: p.budgetTotal,
      boqTotal: f.boqTotal,
      contingencyTotal: f.contingencyTotal,
      computedTotal: f.computedTotal,
      reconciled: f.reconciled,
      difference: f.difference,
      items: f.items.map((i) => ({
        id: i.id,
        version: i.version,
        category: i.category as BoqCategory,
        code: i.code,
        description: i.description,
        unit: i.unit,
        quantity: i.quantity,
        rate: i.rate,
        amount: i.amount,
        change: diff ? (changed.get(`${i.category}|${i.code}`) ?? 'same') : null,
      })),
      budget: f.budget,
      diff,
      submittedBy: p.submittedBy,
      submittedAt: p.submittedAt ? p.submittedAt.toISOString() : null,
      approvedBy: p.approvedBy,
      approvedOn: p.approvedOn,
      reviewComment: p.reviewComment,
      updatedAt: p.updatedAt.toISOString(),
    };
  }

  private async versions(repo: RepoContext, projectId: string) {
    return repo.tx
      .select()
      .from(ghPlanVersions)
      .where(and(eq(ghPlanVersions.projectId, projectId), isNull(ghPlanVersions.deletedAt)))
      .orderBy(desc(ghPlanVersions.versionNo));
  }

  /** The approved version of a project, if any. */
  async approvedOf(repo: RepoContext, projectId: string) {
    return (await this.versions(repo, projectId)).find((v) => v.status === 'approved') ?? null;
  }

  async activePlan(repo: RepoContext, projectId: string) {
    const [row] = await repo.tx
      .select()
      .from(ghInstallmentPlans)
      .where(
        and(
          eq(ghInstallmentPlans.projectId, projectId),
          eq(ghInstallmentPlans.status, 'active'),
          isNull(ghInstallmentPlans.deletedAt),
        ),
      );
    return row ?? null;
  }

  async overview(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const versions = await this.versions(repo, projectId);
    const plan = await this.activePlan(repo, projectId);
    const planVersion = plan ? versions.find((v) => v.id === plan.planVersionId) : undefined;
    const [roster] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ghRoster)
      .where(
        and(
          eq(ghRoster.projectId, projectId),
          eq(ghRoster.status, 'active'),
          isNull(ghRoster.deletedAt),
        ),
      );
    const approved = versions.find((v) => v.status === 'approved');
    const open = versions.find((v) => v.status === 'draft' || v.status === 'submitted');
    return {
      project: { id: project.id, code: project.code, name: project.name },
      versions: versions.map(summary),
      approved: approved ? summary(approved) : null,
      open: open ? summary(open) : null,
      installmentPlan: plan
        ? {
            id: plan.id,
            planVersionNo: planVersion?.versionNo ?? 0,
            method: plan.method as DerivationMethod,
            rounding: plan.rounding as 'nearest_100',
            startMonth: monthOf(plan.startMonth),
            tenureMonths: plan.tenureMonths,
            fundingTotal: plan.fundingTotal,
            fundsHeld: plan.fundsHeld,
            derivedOn: plan.derivedOn,
          }
        : null,
      milestones: await this.milestones(repo, projectId),
      rosterActive: roster?.n ?? 0,
    };
  }

  /** A new version (`gh.plan.edit`): v1 empty, later a copy of the approved version. */
  async createVersion(
    repo: RepoContext,
    projectId: string,
    input: { changeReason?: string | null | undefined; copyApproved?: boolean | undefined },
  ) {
    await this.gh.groupProject(repo, projectId);
    // Serialise version numbers per project.
    await repo.tx.execute(sql`select id from re_projects where id = ${projectId} for update`);
    const versions = await this.versions(repo, projectId);
    const open = versions.find((v) => v.status === 'draft' || v.status === 'submitted');
    if (open)
      throw rule(
        'plan_open',
        `Plan v${open.versionNo} is still ${open.status}: finish it first`,
        'projectId',
        { id: open.id },
      );
    const approved = versions.find((v) => v.status === 'approved') ?? null;
    const id = newId();
    const stamp = this.gh.stamp(repo);
    await repo.tx.insert(ghPlanVersions).values({
      id,
      ...stamp,
      projectId,
      versionNo: (versions[0]?.versionNo ?? 0) + 1,
      changeReason: input.changeReason?.trim() || null,
      basedOnId: approved?.id ?? null,
      budgetTotal: approved?.budgetTotal ?? null,
    });
    if (approved && input.copyApproved !== false) await this.copyLines(repo, approved.id, id);
    await this.gh.audit(repo, 'create', PLAN_ENTITY, id, {
      project: projectId,
      basedOn: approved?.versionNo ?? null,
    });
    return this.detail(repo, id);
  }

  private async copyLines(repo: RepoContext, fromId: string, toId: string) {
    const stamp = this.gh.stamp(repo);
    const items = await this.items(repo, fromId);
    if (items.length)
      await repo.tx.insert(ghBoqItems).values(
        items.map((i) => ({
          id: newId(),
          ...stamp,
          planVersionId: toId,
          category: i.category,
          code: i.code,
          description: i.description,
          unit: i.unit,
          quantity: i.quantity,
          rate: i.rate,
          amount: i.amount,
        })),
      );
    const pcts = await this.pcts(repo, fromId);
    if (pcts.size)
      await repo.tx.insert(ghBudgetLines).values(
        [...pcts].map(([category, pct]) => ({
          id: newId(),
          ...stamp,
          planVersionId: toId,
          category,
          contingencyPct: pct,
        })),
      );
  }

  /** Empty draft: copy the lines of the version it is based on (`gh.plan.edit`). */
  async copyBase(repo: RepoContext, id: string) {
    const p = await this.plan(repo, id, true);
    this.draft(p);
    if (!p.basedOnId) throw rule('no_base', 'This is the first version: there is nothing to copy');
    if ((await this.items(repo, id)).length)
      throw rule('plan_not_empty', 'The version has lines already');
    await repo.tx.delete(ghBudgetLines).where(eq(ghBudgetLines.planVersionId, id));
    await this.copyLines(repo, p.basedOnId, id);
    await this.touch(repo, id);
    return this.detail(repo, id);
  }

  async update(
    repo: RepoContext,
    id: string,
    input: {
      version: number;
      budgetTotal?: string | null | undefined;
      changeReason?: string | null | undefined;
    },
  ) {
    const p = await this.plan(repo, id, true);
    if (p.version !== input.version) throw conflict('plan version');
    this.draft(p);
    await this.bump(repo, p, {
      ...(input.budgetTotal !== undefined ? { budgetTotal: input.budgetTotal ?? null } : {}),
      ...(input.changeReason !== undefined
        ? { changeReason: input.changeReason?.trim() || null }
        : {}),
    });
    return this.detail(repo, id);
  }

  private async ensureBudgetLine(repo: RepoContext, planId: string, category: string) {
    await repo.tx.execute(sql`
      insert into gh_budget_lines (id, tenant_id, company_id, created_by, updated_by, plan_version_id, category)
      select ${newId()}, ${repo.tenantId}, ${repo.companyId}, ${repo.userId}, ${repo.userId}, ${planId}, ${category}
      where not exists (select 1 from gh_budget_lines where plan_version_id = ${planId}
        and category = ${category} and deleted_at is null)`);
  }

  /** One BOQ line saved (row-level autosave, conflict per row). */
  async saveItem(
    repo: RepoContext,
    id: string,
    input: {
      id?: string | null | undefined;
      version?: number | null | undefined;
      category: BoqCategory;
      code: string;
      description: string;
      unit: string;
      quantity: string;
      rate: string;
    },
  ) {
    const p = await this.plan(repo, id);
    this.draft(p);
    const amount = boqAmount(input.quantity, input.rate);
    const [dup] = await repo.tx
      .select({ id: ghBoqItems.id })
      .from(ghBoqItems)
      .where(
        and(
          eq(ghBoqItems.planVersionId, id),
          eq(ghBoqItems.category, input.category),
          eq(ghBoqItems.code, input.code.trim()),
          isNull(ghBoqItems.deletedAt),
        ),
      );
    if (dup && dup.id !== input.id)
      throw rule('duplicate_code', `Code ${input.code} is used in this category`, 'code');
    const values = {
      category: input.category,
      code: input.code.trim(),
      description: input.description.trim(),
      unit: input.unit.trim(),
      quantity: input.quantity,
      rate: m2(input.rate),
      amount,
    };
    let itemId = input.id ?? null;
    if (itemId) {
      const [row] = await repo.tx
        .select()
        .from(ghBoqItems)
        .where(
          and(
            eq(ghBoqItems.id, itemId),
            eq(ghBoqItems.planVersionId, id),
            isNull(ghBoqItems.deletedAt),
          ),
        )
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 'BOQ line not found');
      if (input.version !== undefined && input.version !== null && row.version !== input.version)
        throw conflict('BOQ line');
      await repo.tx
        .update(ghBoqItems)
        .set({ ...values, version: row.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
        .where(eq(ghBoqItems.id, itemId));
    } else {
      itemId = newId();
      await repo.tx
        .insert(ghBoqItems)
        .values({ id: itemId, ...this.gh.stamp(repo), planVersionId: id, ...values });
    }
    await this.ensureBudgetLine(repo, id, input.category);
    await this.touch(repo, id);
    return this.detail(repo, id);
  }

  async deleteItem(repo: RepoContext, id: string, itemId: string, input: { version: number }) {
    const p = await this.plan(repo, id);
    this.draft(p);
    const [row] = await repo.tx
      .select()
      .from(ghBoqItems)
      .where(
        and(
          eq(ghBoqItems.id, itemId),
          eq(ghBoqItems.planVersionId, id),
          isNull(ghBoqItems.deletedAt),
        ),
      )
      .for('update');
    if (!row) throw new AppError('NOT_FOUND', 'BOQ line not found');
    if (row.version !== input.version) throw conflict('BOQ line');
    await repo.tx
      .update(ghBoqItems)
      .set({ deletedAt: this.now(), updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghBoqItems.id, itemId));
    await this.touch(repo, id);
    return this.detail(repo, id);
  }

  /** Contingency % per category (0–50; "same % for all" sends every category). */
  async saveBudget(
    repo: RepoContext,
    id: string,
    input: { version: number; lines: { category: BoqCategory; contingencyPct: string }[] },
  ) {
    const p = await this.plan(repo, id, true);
    if (p.version !== input.version) throw conflict('plan version');
    this.draft(p);
    for (const l of input.lines) {
      await this.ensureBudgetLine(repo, id, l.category);
      await repo.tx
        .update(ghBudgetLines)
        .set({ contingencyPct: l.contingencyPct, updatedAt: this.now(), updatedBy: repo.userId })
        .where(
          and(
            eq(ghBudgetLines.planVersionId, id),
            eq(ghBudgetLines.category, l.category),
            isNull(ghBudgetLines.deletedAt),
          ),
        );
    }
    await this.bump(repo, p, {});
    return this.detail(repo, id);
  }

  private async assertReconciled(repo: RepoContext, p: Plan) {
    const f = await this.figures(repo, p);
    if (!f.reconciled)
      throw rule(
        'not_reconciled',
        p.budgetTotal === null
          ? 'Enter the budget: it must equal BOQ + contingency'
          : `Budget ${p.budgetTotal} ≠ BOQ + contingency ${f.computedTotal} (difference ${f.difference ?? '0.00'})`,
        'budgetTotal',
      );
    return f;
  }

  /** draft → submitted (`gh.plan.submit`): reconciled; v2+ needs the change reason; diff stored. */
  async submit(
    repo: RepoContext,
    id: string,
    input: { version: number; changeReason?: string | null | undefined },
  ) {
    const p = await this.plan(repo, id, true);
    if (p.version !== input.version) throw conflict('plan version');
    this.draft(p);
    const reason = input.changeReason?.trim() || p.changeReason;
    if (p.versionNo > 1 && !reason)
      throw invalid('changeReason', 'Say what changed in this revision', 'required');
    await this.assertReconciled(repo, p);
    await this.bump(repo, p, {
      status: 'submitted',
      changeReason: reason ?? null,
      diff: await this.liveDiff(repo, p),
      submittedBy: repo.userId,
      submittedAt: this.now(),
      reviewComment: null,
    });
    await this.gh.audit(repo, 'transition', PLAN_ENTITY, id, { to: 'submitted' });
    return this.detail(repo, id);
  }

  /** submitted → approved (`gh.plan.approve`); the earlier approved version is superseded. */
  async approve(
    repo: RepoContext,
    id: string,
    input: { version: number; comment?: string | null | undefined },
  ) {
    const p = await this.plan(repo, id, true);
    if (p.version !== input.version) throw conflict('plan version');
    if (p.status !== 'submitted')
      throw rule(
        'plan_not_submitted',
        `Plan v${p.versionNo} is ${p.status}, not waiting for approval`,
      );
    await this.assertReconciled(repo, p);
    await repo.tx
      .update(ghPlanVersions)
      .set({ status: 'superseded', updatedAt: this.now(), updatedBy: repo.userId })
      .where(
        and(
          eq(ghPlanVersions.projectId, p.projectId),
          eq(ghPlanVersions.status, 'approved'),
          isNull(ghPlanVersions.deletedAt),
        ),
      );
    await this.bump(repo, p, {
      status: 'approved',
      approvedBy: repo.userId,
      approvedOn: this.today(),
      reviewComment: input.comment?.trim() || null,
    });
    await this.gh.audit(repo, 'transition', PLAN_ENTITY, id, { to: 'approved' });
    return this.detail(repo, id);
  }

  /** submitted → rejected (`gh.plan.approve`, comment required). */
  async reject(repo: RepoContext, id: string, input: { version: number; comment: string }) {
    const p = await this.plan(repo, id, true);
    if (p.version !== input.version) throw conflict('plan version');
    if (p.status !== 'submitted')
      throw rule(
        'plan_not_submitted',
        `Plan v${p.versionNo} is ${p.status}, not waiting for approval`,
      );
    await this.bump(repo, p, { status: 'rejected', reviewComment: input.comment.trim() });
    await this.gh.audit(repo, 'transition', PLAN_ENTITY, id, { to: 'rejected' });
    return this.detail(repo, id);
  }

  // ---------------------------------------------------------------- installment derivation

  private async rosterMembers(repo: RepoContext, projectId: string) {
    return repo.tx
      .select({
        rosterId: ghRoster.id,
        memberNo: ghMembers.memberNo,
        name: parties.name,
        units: ghRoster.unitsCount,
        entitlement: ghRoster.entitlement,
      })
      .from(ghRoster)
      .innerJoin(ghMembers, eq(ghMembers.id, ghRoster.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(
        and(
          eq(ghRoster.projectId, projectId),
          eq(ghRoster.status, 'active'),
          isNull(ghRoster.deletedAt),
        ),
      )
      .orderBy(asc(ghMembers.memberNo));
  }

  /** What a derivation would create (`gh.installment_plan.derive`); nothing is written. */
  async preview(
    repo: RepoContext,
    projectId: string,
    input: {
      startMonth: string;
      tenureMonths: number;
      method: DerivationMethod;
      rounding?: 'nearest_100' | 'none' | undefined;
      fundsHeld?: string | null | undefined;
      weights?: Record<string, string> | null | undefined;
    },
  ) {
    await this.gh.groupProject(repo, projectId);
    const approved = await this.approvedOf(repo, projectId);
    if (!approved?.budgetTotal)
      throw rule(
        'no_approved_plan',
        'Approve a plan version first: installments come from its budget',
      );
    const thisMonth = monthOf(this.today());
    if (input.startMonth < thisMonth)
      throw invalid('startMonth', 'Start this month or later: past months never change', 'past');
    const active = await this.activePlan(repo, projectId);
    const existing = await repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          eq(ghMemberInstallments.kind, 'plan'),
          isNull(ghMemberInstallments.deletedAt),
        ),
      );
    const start = firstDay(input.startMonth);
    const paidInRange = existing.filter((r) => r.month >= start && D(r.paid).gt(0));
    if (paidInRange.length)
      throw rule(
        'paid_months_in_range',
        `Months from ${monthOf(paidInRange[0]!.month)} have payments: start after the last paid month`,
        'startMonth',
      );
    const kept = existing.filter((r) => r.month < start);
    const keptTotal = kept.reduce((a, r) => a.plus(r.amount), D('0'));
    let fundsHeld = input.fundsHeld ?? active?.fundsHeld ?? null;
    if (fundsHeld === null) {
      const book = await this.funds.book(repo, projectId);
      fundsHeld = (await this.funds.balance(repo, book)).balance;
    }
    const fundingTotal = D(approved.budgetTotal).minus(fundsHeld).minus(keptTotal);
    if (fundingTotal.lte(0))
      throw rule('nothing_to_fund', 'The money held and the installments so far cover the budget');
    const roster = await this.rosterMembers(repo, projectId);
    const weightOf = (r: (typeof roster)[number]) => {
      if (input.method === 'equal_per_unit') return String(r.units);
      if (input.method === 'custom') return input.weights?.[r.rosterId] ?? '0';
      const size = r.entitlement?.trim() ?? '';
      if (!/^\d+(\.\d+)?$/.test(size))
        throw rule(
          'entitlement_missing',
          `${r.memberNo} ${r.name} has no entitlement size on the roster`,
          'method',
        );
      return size;
    };
    const members = roster.map((r) => ({ ...r, weight: weightOf(r) }));
    if (!members.some((m) => D(m.weight).gt(0)))
      throw rule('no_weights', 'No member on the roster has units or a weight', 'method');
    const months = monthsFrom(input.startMonth, input.tenureMonths);
    const rounding = input.rounding ?? 'nearest_100';
    const d = deriveInstallments({
      total: m2(fundingTotal),
      members: members.map((m) => ({ id: m.rosterId, weight: m.weight })),
      months: months.length,
      rounding,
    });
    const monthTotals = months.map((month, i) => ({
      month,
      total: m2([...d.amounts.values()].reduce((a, list) => a.plus(list[i] ?? '0'), D('0'))),
    }));
    return {
      planVersion: { id: approved.id, versionNo: approved.versionNo },
      budget: approved.budgetTotal,
      fundsHeld: m2(fundsHeld),
      keptTotal: m2(keptTotal),
      keptMonths: new Set(kept.map((k) => k.month)).size,
      fundingTotal: m2(fundingTotal),
      method: input.method,
      rounding,
      startMonth: input.startMonth,
      tenureMonths: input.tenureMonths,
      members: members
        .filter((m) => d.amounts.has(m.rosterId))
        .map((m) => {
          const list = d.amounts.get(m.rosterId)!;
          return {
            rosterId: m.rosterId,
            memberNo: m.memberNo,
            name: m.name,
            units: m.units,
            weight: m.weight,
            share: d.shares.get(m.rosterId)!,
            monthly: list[0]!,
            last: list[list.length - 1]!,
          };
        }),
      months: monthTotals,
      sum: m2(monthTotals.reduce((a, m) => a.plus(m.total), D('0'))),
      amounts: d.amounts,
      months_: months,
    };
  }

  /** Derives (or re-derives) the plan: future unpaid months are replaced, the rest kept. */
  async derive(
    repo: RepoContext,
    projectId: string,
    input: Parameters<PlanningService['preview']>[2],
  ) {
    await repo.tx.execute(sql`select id from re_projects where id = ${projectId} for update`);
    const pv = await this.preview(repo, projectId, input);
    const start = firstDay(input.startMonth);
    await repo.tx
      .update(ghInstallmentPlans)
      .set({ status: 'superseded', updatedAt: this.now(), updatedBy: repo.userId })
      .where(
        and(
          eq(ghInstallmentPlans.projectId, projectId),
          eq(ghInstallmentPlans.status, 'active'),
          isNull(ghInstallmentPlans.deletedAt),
        ),
      );
    await repo.tx
      .update(ghMemberInstallments)
      .set({ deletedAt: this.now(), updatedAt: this.now(), updatedBy: repo.userId })
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          eq(ghMemberInstallments.kind, 'plan'),
          gte(ghMemberInstallments.month, start),
          isNull(ghMemberInstallments.deletedAt),
        ),
      );
    const id = newId();
    const stamp = this.gh.stamp(repo);
    await repo.tx.insert(ghInstallmentPlans).values({
      id,
      ...stamp,
      projectId,
      planVersionId: pv.planVersion.id,
      method: pv.method,
      rounding: pv.rounding,
      startMonth: start,
      tenureMonths: pv.tenureMonths,
      fundingTotal: pv.fundingTotal,
      fundsHeld: pv.fundsHeld,
      keptTotal: pv.keptTotal,
      weights: input.method === 'custom' ? (input.weights ?? {}) : null,
      derivedOn: this.today(),
    });
    const rows = [...pv.amounts].flatMap(([rosterId, list]) =>
      list.map((amount, i) => ({
        id: newId(),
        ...stamp,
        projectId,
        rosterId,
        installmentPlanId: id,
        month: firstDay(pv.months_[i]!),
        amount,
      })),
    );
    for (let i = 0; i < rows.length; i += 500)
      await repo.tx.insert(ghMemberInstallments).values(rows.slice(i, i + 500));
    await this.gh.audit(repo, 'create', INSTALLMENT_PLAN_ENTITY, id, {
      project: projectId,
      planVersion: pv.planVersion.versionNo,
      method: pv.method,
      fundingTotal: pv.fundingTotal,
      startMonth: pv.startMonth,
      tenureMonths: pv.tenureMonths,
    });
    return this.overview(repo, projectId);
  }

  // ---------------------------------------------------------------- milestones

  async milestones(repo: RepoContext, projectId: string) {
    const rows = await repo.tx
      .select({
        m: ghMilestones,
        tasks: sql<number>`(select count(*)::int from gh_tasks t where t.milestone_id = ${ghMilestones.id} and t.deleted_at is null)`,
      })
      .from(ghMilestones)
      .where(and(eq(ghMilestones.projectId, projectId), isNull(ghMilestones.deletedAt)))
      .orderBy(asc(ghMilestones.plannedDate), asc(ghMilestones.name));
    return rows.map(({ m, tasks }) => ({
      id: m.id,
      version: m.version,
      name: m.name,
      nameBn: m.nameBn,
      plannedDate: m.plannedDate,
      reachedOn: m.reachedOn,
      tasks,
    }));
  }

  async saveMilestone(
    repo: RepoContext,
    projectId: string,
    milestoneId: string | null,
    input: {
      version?: number | null | undefined;
      name: string;
      nameBn?: string | null | undefined;
      plannedDate: string;
      reachedOn?: string | null | undefined;
    },
  ) {
    await this.gh.groupProject(repo, projectId);
    if (input.reachedOn && input.reachedOn > this.today())
      throw invalid('reachedOn', 'Not in the future', 'future');
    const values = {
      name: input.name.trim(),
      nameBn: input.nameBn?.trim() || null,
      plannedDate: input.plannedDate,
      reachedOn: input.reachedOn ?? null,
    };
    if (milestoneId) {
      const [m] = await repo.tx
        .select()
        .from(ghMilestones)
        .where(
          and(
            eq(ghMilestones.id, milestoneId),
            eq(ghMilestones.projectId, projectId),
            isNull(ghMilestones.deletedAt),
          ),
        )
        .for('update');
      if (!m) throw new AppError('NOT_FOUND', 'Milestone not found');
      if (input.version !== undefined && input.version !== null && m.version !== input.version)
        throw conflict('milestone');
      await repo.tx
        .update(ghMilestones)
        .set({ ...values, version: m.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
        .where(eq(ghMilestones.id, m.id));
      await this.gh.audit(repo, 'update', MILESTONE_ENTITY, m.id, values);
    } else {
      const id = newId();
      await repo.tx
        .insert(ghMilestones)
        .values({ id, ...this.gh.stamp(repo), projectId, ...values });
      await this.gh.audit(repo, 'create', MILESTONE_ENTITY, id, values);
    }
    return this.milestones(repo, projectId);
  }

  async deleteMilestone(repo: RepoContext, projectId: string, milestoneId: string) {
    const [used] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ghTasks)
      .where(and(eq(ghTasks.milestoneId, milestoneId), isNull(ghTasks.deletedAt)));
    if (used?.n)
      throw rule('milestone_has_tasks', 'Tasks belong to this milestone: move them first');
    await repo.tx
      .update(ghMilestones)
      .set({ deletedAt: this.now(), updatedAt: this.now(), updatedBy: repo.userId })
      .where(and(eq(ghMilestones.id, milestoneId), eq(ghMilestones.projectId, projectId)));
    return this.milestones(repo, projectId);
  }

  /** Budget, contingency and BOQ of the approved version by category (execution's spend view). */
  async approvedBudget(repo: RepoContext, projectId: string) {
    const approved = await this.approvedOf(repo, projectId);
    if (!approved)
      return new Map<BoqCategory, { boq: string; contingency: string; total: string }>();
    const f = await this.figures(repo, approved);
    return new Map(
      f.budget.map((b) => [
        b.category,
        { boq: b.boqAmount, contingency: b.contingency, total: b.total },
      ]),
    );
  }

  /** Every category in order (for empty states). */
  static categories = BOQ_CATEGORIES;

  /** Installments of a project (for the funding screens). */
  async installments(repo: RepoContext, projectId: string, rosterIds?: readonly string[]) {
    return repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          isNull(ghMemberInstallments.deletedAt),
          rosterIds ? inArray(ghMemberInstallments.rosterId, [...rosterIds]) : undefined,
        ),
      )
      .orderBy(asc(ghMemberInstallments.month), asc(ghMemberInstallments.createdAt));
  }

  /** Installments due before a month (`lt`), used by dues and the defaulter view. */
  async dueBefore(repo: RepoContext, projectId: string, month: string) {
    return repo.tx
      .select()
      .from(ghMemberInstallments)
      .where(
        and(
          eq(ghMemberInstallments.projectId, projectId),
          lt(ghMemberInstallments.month, firstDay(month)),
          isNull(ghMemberInstallments.deletedAt),
        ),
      );
  }
}
