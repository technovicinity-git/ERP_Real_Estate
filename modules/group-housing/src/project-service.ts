// Group projects (08-MODULES/group-housing.md §4; P5b-05). A group project is a real_estate
// project with delivery_model `group`, made here in one step: the project (through
// real_estate's public service), its joint account (the fund book, through accounting's public
// service, code `<code>-JA`) and the lands moving in. Groups join after their stay decision (or
// from the project page); their members are copied into the roster. The unassigned list shows
// what is between stages: lands without a project and stayed Groups outside one — nothing is
// dropped between stages.
import { AppError, toBusinessDate } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';

import type { LandStatus } from './rules.js';
import {
  ghCommittees,
  ghGroups,
  ghLands,
  ghProjectGroups,
  ghProjectRequirements,
  ghRoster,
  reProjects,
} from './schema.js';
import type { GroupHousingService } from './service.js';

/** real_estate's public project service (structural). */
export interface ProjectPort {
  createProject(
    repo: RepoContext,
    input: {
      code: string;
      name: string;
      nameBn?: string | null;
      deliveryModel: 'group';
      district?: string | null;
      address?: string | null;
      description?: string | null;
    },
  ): Promise<{ id: string; code: string; name: string }>;
}

interface Book {
  id: string;
  code: string;
  name: string;
}

/** accounting's fund book service (structural). */
export interface FundBookPort {
  openFundBook(
    repo: RepoContext,
    input: { projectId: string; code: string; name: string; today?: string },
  ): Promise<Book>;
  fundBookOf(repo: RepoContext, projectId: string): Promise<Book | null>;
}

export interface GroupProjectDeps {
  projects: ProjectPort;
  fundBooks: FundBookPort;
  now?: () => Date;
}

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

type Land = typeof ghLands.$inferSelect;
type Group = typeof ghGroups.$inferSelect;

const landRow = (l: Land) => ({
  id: l.id,
  docNo: l.docNo,
  name: l.name,
  status: l.status as LandStatus,
  companyUnits: l.companyUnits,
  ownerUnits: l.ownerUnits,
  unitsSold: l.unitsSold,
  unitsReserved: l.unitsReserved,
});

export class GroupProjectService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly deps: GroupProjectDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  private async groupRows(repo: RepoContext, groups: Group[]) {
    const landIds = [...new Set(groups.map((g) => g.landId))];
    const lands = landIds.length
      ? await repo.tx
          .select({ id: ghLands.id, docNo: ghLands.docNo, name: ghLands.name })
          .from(ghLands)
          .where(inArray(ghLands.id, landIds))
      : [];
    const byId = new Map(lands.map((l) => [l.id, l]));
    return groups.map((g) => ({
      id: g.id,
      code: g.code,
      name: g.name,
      status: g.status as 'forming',
      membersCount: g.membersCount,
      unitsCount: g.unitsCount,
      land: byId.get(g.landId) ?? { id: g.landId, docNo: '', name: '' },
    }));
  }

  /** New group project + joint account (fund book) + lands (`gh.project.create`). */
  async create(
    repo: RepoContext,
    input: {
      code: string;
      name: string;
      nameBn?: string | null | undefined;
      district?: string | null | undefined;
      address?: string | null | undefined;
      description?: string | null | undefined;
      landIds: string[];
    },
  ) {
    companyOf(repo);
    const project = await this.deps.projects.createProject(repo, {
      code: input.code,
      name: input.name,
      nameBn: input.nameBn ?? null,
      deliveryModel: 'group',
      district: input.district ?? null,
      address: input.address ?? null,
      description: input.description ?? null,
    });
    await this.deps.fundBooks.openFundBook(repo, {
      projectId: project.id,
      code: `${project.code}-JA`,
      name: `${project.name} joint account`,
      today: this.today(),
    });
    for (const landId of [...new Set(input.landIds)])
      await this.gh.linkLand(repo, project.id, landId, this.today());
    return this.detail(repo, project.id);
  }

  async list(repo: RepoContext) {
    const projects = await repo.tx
      .select()
      .from(reProjects)
      .where(
        and(
          eq(reProjects.companyId, companyOf(repo)),
          eq(reProjects.deliveryModel, 'group'),
          isNull(reProjects.deletedAt),
        ),
      )
      .orderBy(asc(reProjects.code));
    if (!projects.length) return { items: [] };
    const ids = projects.map((p) => p.id);
    const count = async (
      table: typeof ghLands | typeof ghProjectGroups | typeof ghRoster,
      extra?: ReturnType<typeof eq>,
    ) => {
      const rows = await repo.tx
        .select({ projectId: table.projectId, n: sql<number>`count(*)::int` })
        .from(table)
        .where(and(inArray(table.projectId, ids), isNull(table.deletedAt), extra))
        .groupBy(table.projectId);
      return new Map(rows.map((r) => [r.projectId, r.n]));
    };
    const lands = await count(ghLands);
    const groups = await count(ghProjectGroups);
    const roster = await count(ghRoster, eq(ghRoster.status, 'active'));
    const items = [];
    for (const p of projects) {
      const book = await this.deps.fundBooks.fundBookOf(repo, p.id);
      items.push({
        id: p.id,
        code: p.code,
        name: p.name,
        nameBn: p.nameBn,
        status: p.status,
        fundBook: book ? { id: book.id, code: book.code, name: book.name } : null,
        lands: lands.get(p.id) ?? 0,
        groups: groups.get(p.id) ?? 0,
        roster: roster.get(p.id) ?? 0,
      });
    }
    return { items };
  }

  async detail(repo: RepoContext, projectId: string) {
    const p = await this.gh.groupProject(repo, projectId);
    const book = await this.deps.fundBooks.fundBookOf(repo, p.id);
    const lands = await repo.tx
      .select()
      .from(ghLands)
      .where(and(eq(ghLands.projectId, p.id), isNull(ghLands.deletedAt)))
      .orderBy(asc(ghLands.docNo));
    const joined = await repo.tx
      .select({
        g: ghGroups,
        addedOn: ghProjectGroups.addedOn,
        added: ghProjectGroups.membersAdded,
      })
      .from(ghProjectGroups)
      .innerJoin(ghGroups, eq(ghGroups.id, ghProjectGroups.groupId))
      .where(and(eq(ghProjectGroups.projectId, p.id), isNull(ghProjectGroups.deletedAt)))
      .orderBy(asc(ghGroups.code));
    const joinedIds = joined.map((j) => j.g.id);
    const pending = await repo.tx
      .select()
      .from(ghGroups)
      .where(
        and(
          eq(ghGroups.projectId, p.id),
          inArray(ghGroups.status, ['forming', 'assigned', 'decision_pending', 'stayed']),
          joinedIds.length ? notInArray(ghGroups.id, joinedIds) : undefined,
          isNull(ghGroups.deletedAt),
        ),
      )
      .orderBy(asc(ghGroups.code));
    const [roster] = await repo.tx
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${ghRoster.status} = 'active'))::int`,
        units: sql<number>`coalesce(sum(${ghRoster.unitsCount}) filter (where ${ghRoster.status} = 'active'), 0)::int`,
      })
      .from(ghRoster)
      .where(and(eq(ghRoster.projectId, p.id), isNull(ghRoster.deletedAt)));
    const [requirement] = await repo.tx
      .select({ id: ghProjectRequirements.id })
      .from(ghProjectRequirements)
      .where(
        and(eq(ghProjectRequirements.projectId, p.id), isNull(ghProjectRequirements.deletedAt)),
      );
    const committees = await repo.tx
      .select({ id: ghCommittees.id, name: ghCommittees.name, status: ghCommittees.status })
      .from(ghCommittees)
      .where(and(eq(ghCommittees.projectId, p.id), isNull(ghCommittees.deletedAt)))
      .orderBy(asc(ghCommittees.formedOn));
    const joinedRows = await this.groupRows(
      repo,
      joined.map((j) => j.g),
    );
    return {
      project: {
        id: p.id,
        code: p.code,
        name: p.name,
        nameBn: p.nameBn,
        status: p.status,
        fundBook: book ? { id: book.id, code: book.code, name: book.name } : null,
      },
      lands: lands.map(landRow),
      groups: joinedRows.map((g, i) => ({
        ...g,
        addedOn: joined[i]!.addedOn,
        membersAdded: joined[i]!.added,
      })),
      pendingGroups: await this.groupRows(repo, pending),
      roster: roster ?? { total: 0, active: 0, units: 0 },
      requirementId: requirement?.id ?? null,
      committees,
    };
  }

  /** A land moves into the project (`gh.project.update`). */
  async addLand(repo: RepoContext, projectId: string, landId: string) {
    await this.gh.linkLand(repo, projectId, landId, this.today());
    return this.detail(repo, projectId);
  }

  /** A stayed Group joins the project; its members go on the roster (`gh.project.update`). */
  async addGroup(repo: RepoContext, projectId: string, groupId: string) {
    await this.gh.groupProject(repo, projectId);
    const g = await this.gh.group(repo, groupId);
    if (g.status === 'in_project' && g.projectId === projectId) return this.detail(repo, projectId);
    if (g.status !== 'stayed')
      throw rule(
        'group_not_stayed',
        `${g.name} has no approved stay decision: record and approve it first`,
        'groupId',
      );
    if (g.projectId && g.projectId !== projectId)
      throw rule('group_other_project', `${g.name} is in another project`, 'groupId');
    await this.gh.joinProject(repo, groupId, projectId, this.today());
    return this.detail(repo, projectId);
  }

  /** Lands without a project (not closed) and stayed Groups outside a project. */
  async unassigned(repo: RepoContext) {
    const lands = await repo.tx
      .select()
      .from(ghLands)
      .where(
        and(
          eq(ghLands.companyId, companyOf(repo)),
          isNull(ghLands.projectId),
          notInArray(ghLands.status, ['closed']),
          isNull(ghLands.deletedAt),
        ),
      )
      .orderBy(asc(ghLands.docNo));
    const groups = await repo.tx
      .select()
      .from(ghGroups)
      .where(
        and(
          eq(ghGroups.companyId, companyOf(repo)),
          eq(ghGroups.status, 'stayed'),
          isNull(ghGroups.deletedAt),
        ),
      )
      .orderBy(asc(ghGroups.code));
    // A stayed Group is unassigned until it joins (its land may already be in a project).
    return { lands: lands.map(landRow), groups: await this.groupRows(repo, groups) };
  }
}
