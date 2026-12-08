// Allocation of a group project's apartments (08-MODULES/group-housing.md §10; P5b-11; wireframe
// gh-lottery-draw). The inventory check compares the project's apartments (real-estate units,
// matched to the requirement's apartment types by size; landowner units are allocated by their
// agreement and left out) with the roster's entitlements; any mismatch blocks the commitment.
// Committing freezes the pools, draws a secret seed on the server and publishes its SHA-256; the
// draw (one pool at a time or all) shuffles each pool's tickets from the seed and records the
// allocations both ways; the reveal publishes the seed and verifies it re-runs to the same
// result. A re-draw supersedes the draw with a reason (kept with its result). Handover needs the
// member's dues cleared or an exception; the project closes only with every apartment handed
// over, refunds paid, the joint account at zero and the committee's sign-off — then the project
// and its fund book are closed.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import {
  drawPool,
  LOTTERY_ALGORITHM,
  newSeed,
  type Pool,
  poolTickets,
  seedHash,
  seedMatches,
} from './alloc-rules.js';
import { EVENT_AGGREGATE, lotteryPublished } from './events.js';
import { D, type FundBook, invalid, m2, type ProjectFunds, rule } from './funds.js';
import { companyOf, NoticeService } from './notice-service.js';
import { firstDay, monthOf } from './plan-rules.js';
import {
  ghAllocations,
  ghApartmentTypes,
  ghCommittees,
  ghCommitteeSeats,
  ghLotteryDraws,
  ghMemberInstallments,
  ghMembers,
  ghProjectClosures,
  ghProjectRequirements,
  ghRoster,
  ghSettlements,
  parties,
  reFloors,
  reUnits,
} from './schema.js';
import type { GroupHousingService, NumberIssuer } from './service.js';

export const DRAW_ENTITY = 'group_housing.lottery_draw';
export const ALLOCATION_ENTITY = 'group_housing.allocation';
export const CLOSURE_ENTITY = 'group_housing.project_closure';
export const DRAW_DOC_TYPE = 'gh.lottery';

/** real_estate's public service: closes a project (structural). */
export interface ProjectClosePort {
  closeProject(repo: RepoContext, projectId: string): Promise<void>;
}
/** accounting's fund books: closes a joint account (structural). */
export interface FundClosePort {
  closeFundBook(repo: RepoContext, companyId: string): Promise<unknown>;
}

type Draw = typeof ghLotteryDraws.$inferSelect;
interface StoredPool extends Pool {
  drawn: boolean;
}
interface Witness {
  id: string;
  name: string;
  seat: string;
}

const conflict = () =>
  new AppError('VERSION_CONFLICT', 'Someone else changed this draw. Reload it.');
const sameSize = (a: string | null, b: string | null) =>
  a !== null && b !== null && new Decimal(a).eq(b);

export class LotteryService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly funds: ProjectFunds,
    private readonly numbering: NumberIssuer,
    private readonly ports: { projects: ProjectClosePort; fundBooks: FundClosePort },
    now?: () => Date,
  ) {
    this.now = now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  private named(p: { id: string; code: string; name: string }) {
    return { id: p.id, code: p.code, name: p.name };
  }

  private async minWitnesses(repo: RepoContext, projectId: string) {
    const [r] = await repo.tx
      .select({ n: ghProjectRequirements.minWitnesses })
      .from(ghProjectRequirements)
      .where(
        and(
          eq(ghProjectRequirements.projectId, projectId),
          isNull(ghProjectRequirements.deletedAt),
        ),
      );
    return r?.n ?? 2;
  }

  /** Seats now held on the project's registered committees (the possible witnesses). */
  private async seats(repo: RepoContext, projectId: string): Promise<Witness[]> {
    const rows = await repo.tx
      .select({ id: ghCommitteeSeats.id, seat: ghCommitteeSeats.seat, name: ghRoster.displayName })
      .from(ghCommitteeSeats)
      .innerJoin(ghCommittees, eq(ghCommittees.id, ghCommitteeSeats.committeeId))
      .innerJoin(ghRoster, eq(ghRoster.id, ghCommitteeSeats.rosterId))
      .where(
        and(
          eq(ghCommittees.projectId, projectId),
          eq(ghCommittees.status, 'registered'),
          isNull(ghCommitteeSeats.toDate),
          isNull(ghCommitteeSeats.deletedAt),
          isNull(ghCommittees.deletedAt),
        ),
      )
      .orderBy(asc(ghCommitteeSeats.seat));
    return rows.map((r) => ({ id: r.id, seat: r.seat, name: r.name ?? '' }));
  }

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
          inArray(ghRoster.status, ['active', 'defaulter']),
          isNull(ghRoster.deletedAt),
        ),
      )
      .orderBy(asc(ghMembers.memberNo));
  }

  /** Apartments vs entitlements per apartment type, plus the pools it would freeze. */
  private async check(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const types = await repo.tx
      .select({ type: ghApartmentTypes.type, sizeSft: ghApartmentTypes.sizeSft })
      .from(ghApartmentTypes)
      .innerJoin(
        ghProjectRequirements,
        eq(ghProjectRequirements.id, ghApartmentTypes.requirementId),
      )
      .where(
        and(
          eq(ghProjectRequirements.projectId, projectId),
          isNull(ghApartmentTypes.deletedAt),
          isNull(ghProjectRequirements.deletedAt),
        ),
      )
      .orderBy(asc(ghApartmentTypes.type));
    const units = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        sizeSft: reUnits.sizeSft,
        ownership: reUnits.ownership,
        floor: reFloors.title,
      })
      .from(reUnits)
      .leftJoin(reFloors, eq(reFloors.id, reUnits.floorId))
      .where(and(eq(reUnits.projectId, projectId), isNull(reUnits.deletedAt)))
      .orderBy(asc(reUnits.code));
    const roster = await this.rosterMembers(repo, projectId);
    const known = new Set(types.map((t) => t.type));
    const rows = [];
    const pools: StoredPool[] = [];
    for (const t of types) {
      const own = units.filter(
        (u) => u.ownership !== 'landowner' && sameSize(u.sizeSft, t.sizeSft),
      );
      const landowner = units.filter(
        (u) => u.ownership === 'landowner' && sameSize(u.sizeSft, t.sizeSft),
      ).length;
      const members = roster.filter((r) => r.entitlement === t.type && r.units > 0);
      const entitled = members.reduce((a, m) => a + m.units, 0);
      rows.push({
        type: t.type,
        sizeSft: t.sizeSft,
        apartments: own.length,
        landowner,
        entitled,
        ok: own.length === entitled && entitled > 0,
      });
      pools.push({
        type: t.type,
        sizeSft: t.sizeSft,
        tickets: poolTickets(members),
        units: own.map((u) => ({ id: u.id, code: u.code, floor: u.floor ?? null })),
        drawn: false,
      });
    }
    const missingEntitlement = roster
      .filter((r) => r.units > 0 && (!r.entitlement || !known.has(r.entitlement)))
      .map((r) => ({ rosterId: r.rosterId, memberNo: r.memberNo, name: r.name }));
    const unmatchedUnits = units
      .filter(
        (u) => u.ownership !== 'landowner' && !types.some((t) => sameSize(u.sizeSft, t.sizeSft)),
      )
      .map((u) => ({ id: u.id, code: u.code, sizeSft: u.sizeSft }));
    return {
      project: this.named(project),
      rows,
      pools,
      missingEntitlement,
      unmatchedUnits,
      ready:
        rows.length > 0 &&
        rows.every((r) => r.ok) &&
        !missingEntitlement.length &&
        !unmatchedUnits.length,
    };
  }

  async inventory(repo: RepoContext, projectId: string) {
    const c = await this.check(repo, projectId);
    return {
      project: c.project,
      rows: c.rows,
      missingEntitlement: c.missingEntitlement,
      unmatchedUnits: c.unmatchedUnits,
      ready: c.ready,
      minWitnesses: await this.minWitnesses(repo, projectId),
      seats: await this.seats(repo, projectId),
    };
  }

  private async draw(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghLotteryDraws)
      .where(
        and(
          eq(ghLotteryDraws.id, id),
          eq(ghLotteryDraws.companyId, repo.companyId ?? ''),
          isNull(ghLotteryDraws.deletedAt),
        ),
      );
    const [d] = lock ? await q.for('update') : await q;
    if (!d) throw new AppError('NOT_FOUND', 'Draw not found');
    return d;
  }

  private async bump(repo: RepoContext, d: Draw, set: Partial<typeof ghLotteryDraws.$inferInsert>) {
    await repo.tx
      .update(ghLotteryDraws)
      .set({ ...set, version: d.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(ghLotteryDraws.id, d.id));
    await this.gh.audit(repo, 'transition', DRAW_ENTITY, d.id, { to: set.status ?? d.status });
  }

  async detail(repo: RepoContext, id: string) {
    const d = await this.draw(repo, id);
    const project = await this.gh.groupProject(repo, d.projectId);
    const pools = (d.pools as StoredPool[]) ?? [];
    const result = await repo.tx
      .select({ a: ghAllocations, memberNo: ghMembers.memberNo, name: parties.name })
      .from(ghAllocations)
      .innerJoin(ghMembers, eq(ghMembers.id, ghAllocations.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(and(eq(ghAllocations.drawId, d.id), isNull(ghAllocations.deletedAt)))
      .orderBy(asc(ghAllocations.pool), asc(ghAllocations.ticket));
    return {
      id: d.id,
      docNo: d.docNo,
      version: d.version,
      status: d.status as 'prepared',
      project: this.named(project),
      algorithm: d.algorithm,
      seedHash: d.seedHash,
      seed: d.seed,
      pools: pools.map((p) => ({
        type: p.type,
        tickets: p.tickets.length,
        apartments: p.units.length,
        drawn: p.drawn,
      })),
      witnesses: (d.witnesses as Witness[]) ?? [],
      committedAt: d.committedAt?.toISOString() ?? null,
      drawnAt: d.drawnAt?.toISOString() ?? null,
      revealedAt: d.revealedAt?.toISOString() ?? null,
      verified: d.verified,
      supersededReason: d.supersededReason,
      result: result.map(({ a, memberNo, name }) => ({
        pool: a.pool,
        ticket: a.ticket,
        rosterId: a.rosterId,
        memberNo,
        name,
        unitId: a.unitId,
        unitCode: a.unitCode,
        floor: a.floor,
      })),
    };
  }

  /** A new draw for the project (`gh.lottery.prepare`). */
  async prepare(repo: RepoContext, projectId: string) {
    await this.gh.groupProject(repo, projectId);
    await repo.tx.execute(sql`select id from re_projects where id = ${projectId} for update`);
    const [live] = await repo.tx
      .select({ id: ghLotteryDraws.id, docNo: ghLotteryDraws.docNo })
      .from(ghLotteryDraws)
      .where(
        and(
          eq(ghLotteryDraws.projectId, projectId),
          ne(ghLotteryDraws.status, 'superseded'),
          isNull(ghLotteryDraws.deletedAt),
        ),
      );
    if (live)
      throw rule('draw_exists', `Draw ${live.docNo} is the project’s draw`, 'projectId', {
        id: live.id,
      });
    return this.newDraw(repo, projectId);
  }

  private async newDraw(repo: RepoContext, projectId: string) {
    const id = newId();
    const docNo = (
      await this.numbering.next(repo.tx, {
        companyId: repo.companyId ?? '',
        docType: DRAW_DOC_TYPE,
        date: this.today(),
      })
    ).number;
    await repo.tx
      .insert(ghLotteryDraws)
      .values({ id, ...this.gh.stamp(repo), projectId, docNo, algorithm: LOTTERY_ALGORITHM });
    await this.gh.audit(repo, 'create', DRAW_ENTITY, id, { docNo });
    return this.detail(repo, id);
  }

  /** prepared → committed: inventory must match; pools frozen; the seed's hash published. */
  async commit(
    repo: RepoContext,
    id: string,
    input: { version: number; witnessSeatIds: string[] },
  ) {
    const d = await this.draw(repo, id, true);
    if (d.version !== input.version) throw conflict();
    if (d.status !== 'prepared') throw rule('draw_not_prepared', `Draw ${d.docNo} is ${d.status}`);
    const c = await this.check(repo, d.projectId);
    if (!c.ready) {
      const bad = c.rows.find((r) => !r.ok);
      throw rule(
        'entitlement_mismatch',
        bad
          ? `${bad.type}: ${bad.apartments} apartments, ${bad.entitled} entitled`
          : 'Every roster member needs an apartment type and every apartment a matching type',
        'inventory',
      );
    }
    const seats = await this.seats(repo, d.projectId);
    const chosen = [...new Set(input.witnessSeatIds)].map((sid) => seats.find((s) => s.id === sid));
    if (chosen.some((s) => !s))
      throw invalid('witnessSeatIds', 'Choose witnesses from the committee’s seats', 'not_a_seat');
    const min = await this.minWitnesses(repo, d.projectId);
    if (chosen.length < min)
      throw rule(
        'too_few_witnesses',
        `At least ${min} witnesses must be present`,
        'witnessSeatIds',
      );
    const seed = newSeed();
    await this.bump(repo, d, {
      status: 'committed',
      pools: c.pools,
      seedSecret: seed,
      seedHash: seedHash(seed),
      witnesses: chosen,
      committedAt: this.now(),
    });
    return this.detail(repo, id);
  }

  /** Runs one pool (or every pool left) from the committed seed (`gh.lottery.draw`). */
  async run(
    repo: RepoContext,
    id: string,
    input: { version: number; pool?: string | null | undefined },
  ) {
    const d = await this.draw(repo, id, true);
    if (d.version !== input.version) throw conflict();
    if (d.status !== 'committed')
      throw rule('draw_not_committed', `Draw ${d.docNo} is ${d.status}`);
    const pools = d.pools as StoredPool[];
    const todo = pools.filter((p) => !p.drawn && (!input.pool || p.type === input.pool));
    if (!todo.length) throw invalid('pool', 'Nothing left to draw in that pool', 'drawn');
    const members = new Map(
      (
        await repo.tx
          .select({ id: ghRoster.id, memberId: ghRoster.memberId })
          .from(ghRoster)
          .where(eq(ghRoster.projectId, d.projectId))
      ).map((r) => [r.id, r.memberId]),
    );
    const stamp = this.gh.stamp(repo);
    for (const p of todo) {
      const res = drawPool(d.seedSecret ?? '', p);
      if (res.length)
        await repo.tx.insert(ghAllocations).values(
          res.map((x) => ({
            id: newId(),
            ...stamp,
            projectId: d.projectId,
            drawId: d.id,
            rosterId: x.rosterId,
            memberId: members.get(x.rosterId)!,
            unitId: x.unit.id,
            unitCode: x.unit.code,
            floor: x.unit.floor,
            aptType: p.type,
            sizeSft: p.sizeSft,
            pool: p.type,
            ticket: x.ticket,
          })),
        );
      p.drawn = true;
    }
    const all = pools.every((p) => p.drawn);
    await this.bump(repo, d, { pools, ...(all ? { status: 'drawn', drawnAt: this.now() } : {}) });
    return this.detail(repo, id);
  }

  /** Re-runs the draw from a seed and compares it with the recorded result. */
  private async rerun(repo: RepoContext, d: Draw, seed: string) {
    const stored = await repo.tx
      .select({
        pool: ghAllocations.pool,
        ticket: ghAllocations.ticket,
        rosterId: ghAllocations.rosterId,
        unitId: ghAllocations.unitId,
      })
      .from(ghAllocations)
      .where(and(eq(ghAllocations.drawId, d.id), isNull(ghAllocations.deletedAt)));
    const key = (x: { pool: string; ticket: number; rosterId: string; unitId: string }) =>
      `${x.pool}|${x.ticket}|${x.rosterId}|${x.unitId}`;
    const want = new Set(stored.map(key));
    let n = 0;
    let same = true;
    for (const p of d.pools as StoredPool[])
      for (const x of drawPool(seed, p)) {
        n++;
        if (
          !want.has(
            key({ pool: x.pool, ticket: x.ticket, rosterId: x.rosterId, unitId: x.unit.id }),
          )
        )
          same = false;
      }
    return { matches: same && n === stored.length, count: stored.length };
  }

  /** drawn → revealed: the seed is published and checked against the hash and the result. */
  async reveal(repo: RepoContext, id: string, input: { version: number }) {
    const d = await this.draw(repo, id, true);
    if (d.version !== input.version) throw conflict();
    if (d.status !== 'drawn') throw rule('draw_not_drawn', `Draw ${d.docNo} is ${d.status}`);
    const seed = d.seedSecret ?? '';
    const ok = seedMatches(seed, d.seedHash ?? '') && (await this.rerun(repo, d, seed)).matches;
    await this.bump(repo, d, { status: 'revealed', seed, revealedAt: this.now(), verified: ok });
    await this.announceResult(repo, d);
    return this.detail(repo, id);
  }

  /**
   * The result is published (§16): each member hears their apartment (portal + SMS by the default
   * automation) and those who owe nothing due hear the apartment can be handed over.
   */
  private async announceResult(repo: RepoContext, d: Draw) {
    const rows = await repo.tx
      .select({
        id: ghAllocations.id,
        unitCode: ghAllocations.unitCode,
        aptType: ghAllocations.aptType,
        floor: ghAllocations.floor,
        memberName: parties.name,
        memberPhone: parties.phone,
        projectName: sql<string>`(select name from re_projects where id = ${ghAllocations.projectId})`,
      })
      .from(ghAllocations)
      .innerJoin(ghMembers, eq(ghMembers.id, ghAllocations.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(
        and(
          eq(ghAllocations.drawId, d.id),
          eq(ghAllocations.status, 'allotted'),
          isNull(ghAllocations.deletedAt),
        ),
      );
    for (const a of rows)
      await publish(
        repo,
        lotteryPublished,
        {
          allocationId: a.id,
          drawNo: d.docNo,
          projectName: a.projectName,
          memberName: a.memberName,
          memberPhone: a.memberPhone ?? null,
          unitCode: a.unitCode,
          aptType: a.aptType,
          floor: a.floor ?? null,
          companyId: companyOf(repo),
        },
        { aggregate: EVENT_AGGREGATE.allocation, aggregateId: a.id },
      );
    if (rows.length)
      await new NoticeService(this.now).announceHandoverReady(repo, {
        allocationIds: rows.map((a) => a.id),
      });
  }

  /** Verification report: the revealed seed (or one given) against the hash and the result. */
  async verify(repo: RepoContext, id: string, input: { seed?: string | null | undefined }) {
    const d = await this.draw(repo, id);
    const seed = input.seed?.trim() || d.seed;
    if (!seed) throw rule('draw_not_revealed', 'The seed is revealed after the draw');
    const hashMatches = seedMatches(seed, d.seedHash ?? '');
    const r = await this.rerun(repo, d, seed);
    return {
      drawId: d.id,
      algorithm: d.algorithm,
      seed,
      seedHash: d.seedHash ?? '',
      hashMatches,
      rerunMatches: r.matches,
      allocations: r.count,
    };
  }

  /** Supersedes a drawn draw with a reason and opens a new one (`gh.lottery.redraw`). */
  async redraw(repo: RepoContext, id: string, input: { version: number; reason: string }) {
    const d = await this.draw(repo, id, true);
    if (d.version !== input.version) throw conflict();
    if (d.status !== 'drawn' && d.status !== 'revealed' && d.status !== 'committed')
      throw rule('draw_not_drawn', `Draw ${d.docNo} is ${d.status}`);
    const [handed] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ghAllocations)
      .where(
        and(
          eq(ghAllocations.drawId, d.id),
          eq(ghAllocations.status, 'handed_over'),
          isNull(ghAllocations.deletedAt),
        ),
      );
    if (handed?.n) throw rule('handover_done', 'Apartments of this draw are handed over already');
    await repo.tx
      .update(ghAllocations)
      .set({ status: 'cancelled', updatedAt: this.now(), updatedBy: repo.userId })
      .where(and(eq(ghAllocations.drawId, d.id), isNull(ghAllocations.deletedAt)));
    await this.bump(repo, d, { status: 'superseded', supersededReason: input.reason.trim() });
    return this.newDraw(repo, d.projectId);
  }

  // ---------------------------------------------------------------- allocation register

  /** Open dues of a member's roster rows up to this month. */
  private async dues(repo: RepoContext, rosterIds: string[]) {
    if (!rosterIds.length) return new Map<string, string>();
    const res = await repo.tx
      .select({
        rosterId: ghMemberInstallments.rosterId,
        due: sql<string>`sum(${ghMemberInstallments.amount} - ${ghMemberInstallments.paid})::text`,
      })
      .from(ghMemberInstallments)
      .where(
        and(
          inArray(ghMemberInstallments.rosterId, rosterIds),
          sql`${ghMemberInstallments.month} <= ${firstDay(monthOf(this.today()))}`,
          isNull(ghMemberInstallments.deletedAt),
        ),
      )
      .groupBy(ghMemberInstallments.rosterId);
    return new Map(res.map((r) => [r.rosterId, m2(r.due)]));
  }

  async overview(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const draws = await repo.tx
      .select()
      .from(ghLotteryDraws)
      .where(and(eq(ghLotteryDraws.projectId, projectId), isNull(ghLotteryDraws.deletedAt)))
      .orderBy(desc(ghLotteryDraws.createdAt));
    const rows = await repo.tx
      .select({
        a: ghAllocations,
        memberNo: ghMembers.memberNo,
        name: parties.name,
        drawNo: ghLotteryDraws.docNo,
      })
      .from(ghAllocations)
      .innerJoin(ghMembers, eq(ghMembers.id, ghAllocations.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .leftJoin(ghLotteryDraws, eq(ghLotteryDraws.id, ghAllocations.drawId))
      .where(
        and(
          eq(ghAllocations.projectId, projectId),
          ne(ghAllocations.status, 'cancelled'),
          isNull(ghAllocations.deletedAt),
        ),
      )
      .orderBy(asc(ghAllocations.unitCode));
    const dues = await this.dues(repo, [...new Set(rows.map((r) => r.a.rosterId))]);
    return {
      project: this.named(project),
      draws: draws.map((d) => ({
        id: d.id,
        docNo: d.docNo,
        status: d.status as 'prepared',
        committedAt: d.committedAt?.toISOString() ?? null,
      })),
      allocations: rows.map(({ a, memberNo, name, drawNo }) => ({
        id: a.id,
        drawNo,
        rosterId: a.rosterId,
        memberNo,
        name,
        unitId: a.unitId,
        unitCode: a.unitCode,
        floor: a.floor,
        type: a.aptType,
        status: a.status as 'allotted',
        handedOverOn: a.handedOverOn,
        handoverException: a.handoverException,
        memberDue: dues.get(a.rosterId) ?? '0.00',
      })),
    };
  }

  /** Hands an apartment over (`gh.allocation.update`): dues cleared, or the exception given. */
  async handover(
    repo: RepoContext,
    allocationId: string,
    input: {
      date: string;
      checklist?: string[] | undefined;
      exception?: string | null | undefined;
    },
  ) {
    const [a] = await repo.tx
      .select()
      .from(ghAllocations)
      .where(
        and(
          eq(ghAllocations.id, allocationId),
          eq(ghAllocations.companyId, repo.companyId ?? ''),
          isNull(ghAllocations.deletedAt),
        ),
      )
      .for('update');
    if (!a) throw new AppError('NOT_FOUND', 'Allocation not found');
    if (a.status !== 'allotted') throw rule('not_allotted', `${a.unitCode} is ${a.status}`);
    const [d] = a.drawId
      ? await repo.tx
          .select({ status: ghLotteryDraws.status })
          .from(ghLotteryDraws)
          .where(eq(ghLotteryDraws.id, a.drawId))
      : [];
    if (d && d.status !== 'revealed')
      throw rule('draw_not_revealed', 'Reveal the draw’s seed before handing over');
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    const due = (await this.dues(repo, [a.rosterId])).get(a.rosterId) ?? '0.00';
    if (D(due).gt(0) && !input.exception?.trim())
      throw rule(
        'dues_open',
        `The member still owes ${due}: clear the dues or record the exception`,
        'exception',
        { due },
      );
    await repo.tx
      .update(ghAllocations)
      .set({
        status: 'handed_over',
        handedOverOn: input.date,
        handoverChecklist: input.checklist ?? [],
        handoverException: D(due).gt(0) ? input.exception!.trim() : null,
        version: a.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghAllocations.id, a.id));
    await this.gh.audit(repo, 'update', ALLOCATION_ENTITY, a.id, { handedOver: input.date, due });
    return this.overview(repo, a.projectId);
  }

  // ---------------------------------------------------------------- closure

  private async closureRow(repo: RepoContext, projectId: string) {
    const [c] = await repo.tx
      .select()
      .from(ghProjectClosures)
      .where(and(eq(ghProjectClosures.projectId, projectId), isNull(ghProjectClosures.deletedAt)));
    return c ?? null;
  }

  async closure(repo: RepoContext, projectId: string) {
    const project = await this.gh.groupProject(repo, projectId);
    const [alloc] = await repo.tx
      .select({
        total: sql<number>`count(*)::int`,
        open: sql<number>`(count(*) filter (where ${ghAllocations.status} = 'allotted'))::int`,
      })
      .from(ghAllocations)
      .where(
        and(
          eq(ghAllocations.projectId, projectId),
          ne(ghAllocations.status, 'cancelled'),
          isNull(ghAllocations.deletedAt),
        ),
      );
    const [settle] = await repo.tx
      .select({
        total: sql<number>`count(*)::int`,
        open: sql<number>`(count(*) filter (where ${ghSettlements.status} = 'open'))::int`,
      })
      .from(ghSettlements)
      .where(and(eq(ghSettlements.projectId, projectId), isNull(ghSettlements.deletedAt)));
    const bookRow = await this.funds.deps.fundBooks.fundBookOf(repo, projectId);
    let balance = '0.00';
    if (bookRow) {
      const book: FundBook = {
        id: bookRow.id,
        code: bookRow.code,
        name: bookRow.name,
        closedAt: null,
      };
      balance = (await this.funds.balance(repo, book)).balance;
    }
    const c = await this.closureRow(repo, projectId);
    const checks = [
      {
        key: 'handovers' as const,
        ok: (alloc?.total ?? 0) > 0 && (alloc?.open ?? 0) === 0,
        detail: `${(alloc?.total ?? 0) - (alloc?.open ?? 0)} of ${alloc?.total ?? 0} apartments handed over`,
      },
      {
        key: 'fund_balance' as const,
        ok: D(balance).isZero(),
        detail: `Joint account balance ${balance}`,
      },
      {
        key: 'refunds' as const,
        ok: (settle?.open ?? 0) === 0,
        detail: `${settle?.open ?? 0} settlements with refunds open`,
      },
      {
        key: 'settlements' as const,
        ok: true,
        detail: `${settle?.total ?? 0} settlements recorded`,
      },
      {
        key: 'sign_off' as const,
        ok: !!c?.signedOffOn,
        detail: c?.signedOffOn ? `Signed off ${c.signedOffOn}` : 'Committee sign-off missing',
      },
    ];
    return {
      project: { ...this.named(project), status: project.status },
      checks,
      canClose: project.status !== 'closed' && checks.every((x) => x.ok),
      closedOn: c?.closedOn ?? null,
      signedOffOn: c?.signedOffOn ?? null,
    };
  }

  /** The committee's sign-off on closing (`gh.closure.update`). */
  async signOff(repo: RepoContext, projectId: string, input: { note?: string | null | undefined }) {
    await this.gh.groupProject(repo, projectId);
    const c = await this.closureRow(repo, projectId);
    const values = {
      signedOffBy: repo.userId,
      signedOffOn: this.today(),
      signOffNote: input.note?.trim() || null,
    };
    if (c)
      await repo.tx
        .update(ghProjectClosures)
        .set({ ...values, updatedAt: this.now() })
        .where(eq(ghProjectClosures.id, c.id));
    else
      await repo.tx
        .insert(ghProjectClosures)
        .values({ id: newId(), ...this.gh.stamp(repo), projectId, ...values });
    await this.gh.audit(repo, 'update', CLOSURE_ENTITY, projectId, { signedOff: true });
    return this.closure(repo, projectId);
  }

  /** Closes the project and its joint account (`gh.closure.update`); refused with any check open. */
  async close(repo: RepoContext, projectId: string) {
    await repo.tx.execute(sql`select id from re_projects where id = ${projectId} for update`);
    const state = await this.closure(repo, projectId);
    if (state.project.status === 'closed')
      throw rule('project_closed', 'The project is closed already');
    const open = state.checks.filter((x) => !x.ok);
    if (open.length)
      throw rule('closure_blocked', `Not yet: ${open.map((x) => x.detail).join('; ')}`, 'checks', {
        open: open.map((x) => x.key),
      });
    const book = await this.funds.deps.fundBooks.fundBookOf(repo, projectId);
    await this.ports.projects.closeProject(repo, projectId);
    if (book) await this.ports.fundBooks.closeFundBook(repo, book.id);
    const c = await this.closureRow(repo, projectId);
    if (c)
      await repo.tx
        .update(ghProjectClosures)
        .set({ closedOn: this.today(), checks: state.checks, updatedAt: this.now() })
        .where(eq(ghProjectClosures.id, c.id));
    await this.gh.audit(repo, 'update', CLOSURE_ENTITY, projectId, { closed: this.today() });
    return this.closure(repo, projectId);
  }
}
