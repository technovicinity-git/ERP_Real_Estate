// Construction (08-MODULES/real-estate.md §5; P5-14). Progress is recorded per work package — for
// one building or the whole project — as a percent on a date. A project milestone can carry a
// trigger (work package + percent, optionally one building): when recorded progress meets it in
// its building, or in every building of the project, the milestone is reached in the same
// transaction — its waiting dues get their date (the "milestone triggers dues" rule, through the
// booking service) and `real_estate.milestone.reached` is published. The project's construction
// budget is kept by cost head, each mapped to an account; actuals are what the ledger shows on
// that account with the project's cost centre (lifetime, so a budget can span fiscal years).
import {
  type AddProgressRequest,
  type AddProgressResponse,
  AppError,
  type ConstructionOverview,
  type CostHead,
  Decimal,
  type SetBudgetRequest,
  toBusinessDate,
  type WorkPackage,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import type { RepoContext } from '@nexus/db';
import type { AccountingPublic } from '@nexus/module-accounting';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';

import type { BookingService } from './booking-service.js';
import { milestoneReachedEvent } from './events.js';
import { latestProgress, milestoneReached, type ProgressEntry, WORK_PACKAGES } from './rules.js';
import {
  reBuildings,
  reConstructionBudgetLines,
  reConstructionProgress,
  reProjectMilestones,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const PROGRESS_ENTITY = 'real_estate.construction_progress';

export interface ConstructionDeps {
  accounting: AccountingPublic;
  now?: () => Date;
}

const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};

export class ConstructionService {
  private readonly now: () => Date;

  constructor(
    private readonly re: RealEstateService,
    private readonly bookings: BookingService,
    private readonly deps: ConstructionDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  private async buildings(repo: RepoContext, projectId: string) {
    return repo.tx
      .select({ id: reBuildings.id, code: reBuildings.code, name: reBuildings.name })
      .from(reBuildings)
      .where(and(eq(reBuildings.projectId, projectId), isNull(reBuildings.deletedAt)))
      .orderBy(asc(reBuildings.sortOrder), asc(reBuildings.code));
  }

  private async entries(repo: RepoContext, projectId: string): Promise<ProgressEntry[]> {
    const rows = await repo.tx
      .select()
      .from(reConstructionProgress)
      .where(
        and(
          eq(reConstructionProgress.projectId, projectId),
          isNull(reConstructionProgress.deletedAt),
        ),
      )
      .orderBy(asc(reConstructionProgress.progressDate), asc(reConstructionProgress.createdAt));
    return rows.map((r, i) => ({
      buildingId: r.buildingId,
      workPackage: r.workPackage,
      percent: r.percent,
      progressDate: r.progressDate,
      order: i,
    }));
  }

  /**
   * Records progress (`re.construction.create`) and reaches the milestones it triggers. Returns
   * the overview and what was reached.
   */
  async addProgress(
    repo: RepoContext,
    projectId: string,
    input: AddProgressRequest,
  ): Promise<AddProgressResponse> {
    const project = await this.re.project(repo, projectId);
    // One recording at a time per project (milestones are evaluated on a consistent picture).
    await repo.tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`re.progress:${project.id}`}))`,
    );
    const buildings = await this.buildings(repo, project.id);
    if (input.buildingId && !buildings.some((b) => b.id === input.buildingId))
      throw new AppError('VALIDATION_FAILED', 'Not a building of this project', {
        details: [
          { path: 'buildingId', code: 'invalid', message: 'Not a building of this project' },
        ],
      });
    if (input.date > this.today())
      throw new AppError('VALIDATION_FAILED', 'Progress can’t be dated in the future', {
        details: [{ path: 'date', code: 'future', message: 'Not in the future' }],
      });
    const [row] = await repo.tx
      .insert(reConstructionProgress)
      .values({
        ...this.re.stamp(repo),
        projectId: project.id,
        buildingId: input.buildingId ?? null,
        workPackage: input.workPackage,
        percent: m2(String(input.percent)),
        progressDate: input.date,
        note: input.note?.trim() || null,
      })
      .returning();
    await this.re.audit(repo, 'create', PROGRESS_ENTITY, row!.id, {
      workPackage: input.workPackage,
      percent: row!.percent,
      building: buildings.find((b) => b.id === input.buildingId)?.code ?? null,
      date: input.date,
    });

    const entries = await this.entries(repo, project.id);
    const open = await repo.tx
      .select()
      .from(reProjectMilestones)
      .where(
        and(
          eq(reProjectMilestones.projectId, project.id),
          isNull(reProjectMilestones.reachedOn),
          isNull(reProjectMilestones.deletedAt),
        ),
      );
    const reached: AddProgressResponse['reached'] = [];
    for (const ms of open) {
      if (ms.workPackage !== input.workPackage) continue;
      if (
        !milestoneReached(
          {
            workPackage: ms.workPackage,
            triggerPercent: ms.triggerPercent,
            buildingId: ms.buildingId,
          },
          entries,
          buildings.map((b) => b.id),
        )
      )
        continue;
      const out = await this.bookings.reachMilestone(repo, project.id, ms.key, input.date);
      reached.push({ key: ms.key, name: ms.name, dated: out.dated });
      await publish(
        repo,
        milestoneReachedEvent,
        {
          projectId: project.id,
          milestoneKey: ms.key,
          date: input.date,
          dated: out.dated,
          companyId: companyOf(repo),
        },
        { aggregate: 'real_estate.project', aggregateId: project.id },
      );
    }
    return { overview: await this.overview(repo, project.id), reached };
  }

  /** The project's construction budget by cost head (`re.construction.update`): replaced whole. */
  async setBudget(repo: RepoContext, projectId: string, input: SetBudgetRequest) {
    const project = await this.re.project(repo, projectId);
    const heads = input.lines.map((l) => l.costHead);
    if (new Set(heads).size !== heads.length)
      throw new AppError('VALIDATION_FAILED', 'Each cost head once', {
        details: [{ path: 'lines', code: 'duplicate', message: 'Each cost head once' }],
      });
    const names = await this.deps.accounting.accountNames(
      repo,
      input.lines.map((l) => l.accountId),
    );
    input.lines.forEach((l, i) => {
      if (!names.has(l.accountId))
        throw new AppError('VALIDATION_FAILED', 'Unknown account', {
          details: [{ path: `lines.${i}.accountId`, code: 'invalid', message: 'Unknown account' }],
        });
    });
    const now = this.now();
    await repo.tx
      .update(reConstructionBudgetLines)
      .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
      .where(
        and(
          eq(reConstructionBudgetLines.projectId, project.id),
          isNull(reConstructionBudgetLines.deletedAt),
        ),
      );
    if (input.lines.length)
      await repo.tx.insert(reConstructionBudgetLines).values(
        input.lines.map((l) => ({
          ...this.re.stamp(repo),
          projectId: project.id,
          costHead: l.costHead,
          accountId: l.accountId,
          amount: m2(String(l.amount)),
          note: l.note?.trim() || null,
        })),
      );
    await this.re.audit(repo, 'update', 're.project', project.id, {
      budget: m2(input.lines.reduce((s, l) => s.plus(String(l.amount)), new Decimal(0))),
      lines: input.lines.length,
    });
    return this.overview(repo, project.id);
  }

  /** Progress by building and work package, milestones, recent entries, budget vs actual. */
  async overview(repo: RepoContext, projectId: string): Promise<ConstructionOverview> {
    const project = await this.re.project(repo, projectId);
    const buildings = await this.buildings(repo, project.id);
    const entries = await this.entries(repo, project.id);
    const ids = buildings.map((b) => b.id);
    const packages = WORK_PACKAGES.filter((p) => entries.some((e) => e.workPackage === p)).map(
      (p) => {
        const latest = latestProgress(entries, p, ids);
        const values = [...latest.values()].map((v) => new Decimal(v));
        const avg = values.length
          ? values.reduce((a, b) => a.plus(b), new Decimal(0)).div(values.length)
          : new Decimal(0);
        return {
          workPackage: p,
          byBuilding: Object.fromEntries(latest),
          average: m2(avg),
        };
      },
    );
    const overall = packages.length
      ? m2(packages.reduce((a, p) => a.plus(p.average), new Decimal(0)).div(packages.length))
      : '0.00';
    const milestones = await repo.tx
      .select()
      .from(reProjectMilestones)
      .where(
        and(eq(reProjectMilestones.projectId, project.id), isNull(reProjectMilestones.deletedAt)),
      )
      .orderBy(asc(reProjectMilestones.expectedOn), asc(reProjectMilestones.createdAt));
    const recent = await repo.tx.execute<{
      id: string;
      progress_date: string;
      building_id: string | null;
      work_package: WorkPackage;
      percent: string;
      note: string | null;
      by_name: string | null;
    }>(
      sql`select p.id, p.progress_date::text, p.building_id, p.work_package, p.percent::text, p.note,
            u.full_name as by_name
          from re_construction_progress p left join users u on u.id = p.created_by
          where p.project_id = ${project.id} and p.deleted_at is null
          order by p.progress_date desc, p.created_at desc limit 30`,
    );
    const lines = await repo.tx
      .select()
      .from(reConstructionBudgetLines)
      .where(
        and(
          eq(reConstructionBudgetLines.projectId, project.id),
          isNull(reConstructionBudgetLines.deletedAt),
        ),
      )
      .orderBy(desc(reConstructionBudgetLines.amount));
    const accountIds = lines.map((l) => l.accountId);
    const [names, actuals] = await Promise.all([
      this.deps.accounting.accountNames(repo, accountIds),
      project.costCenterId
        ? this.deps.accounting.costCenterActuals(repo, {
            costCenterId: project.costCenterId,
            accountIds,
          })
        : Promise.resolve(new Map<string, string>()),
    ]);
    let tb = new Decimal(0);
    let ta = new Decimal(0);
    const budgetLines = lines.map((l) => {
      const actual = new Decimal(actuals.get(l.accountId) ?? '0');
      tb = tb.plus(l.amount);
      ta = ta.plus(actual);
      return {
        costHead: l.costHead as CostHead,
        accountId: l.accountId,
        accountCode: names.get(l.accountId)?.code ?? '',
        accountName: names.get(l.accountId)?.name ?? '',
        budget: m2(l.amount),
        actual: m2(actual),
        variance: m2(new Decimal(l.amount).minus(actual)),
        note: l.note,
      };
    });
    const code = (id: string | null) => buildings.find((b) => b.id === id)?.code ?? null;
    return {
      project: { id: project.id, code: project.code, name: project.name },
      buildings,
      packages,
      overall,
      milestones: milestones.map((ms) => ({
        id: ms.id,
        key: ms.key,
        name: ms.name,
        expectedOn: ms.expectedOn,
        reachedOn: ms.reachedOn,
        workPackage: (ms.workPackage as WorkPackage | null) ?? null,
        triggerPercent:
          ms.triggerPercent === null ? null : new Decimal(ms.triggerPercent).toString(),
        buildingCode: code(ms.buildingId),
      })),
      recent: recent.rows.map((r) => ({
        id: r.id,
        date: r.progress_date,
        buildingCode: code(r.building_id),
        workPackage: r.work_package,
        percent: m2(r.percent),
        note: r.note,
        byName: r.by_name,
      })),
      budget: {
        lines: budgetLines,
        totals: { budget: m2(tb), actual: m2(ta), variance: m2(tb.minus(ta)) },
      },
    };
  }
}
