// Group housing service (08-MODULES/group-housing.md §1–§2; P5b-02, P5b-03). The only writer
// of land unit status and Group membership:
//   - land units: generated from the land (company units for sale, the landowner's share never
//     on sale); reserve / sell / release are conditional row updates — two people selling the
//     same unit at once: the second update finds it taken and fails (one wins);
//   - members: one per person (party); registration runs the duplicate check on phone/NID;
//   - Groups: a member joins a Group of a land when they hold units on it (live preview), at
//     most one active Group per land; stay-or-exit decisions (workflow `group_decision`):
//     approving `stay` copies the Group's members into the project roster — from then on the
//     roster is the source for committees, funding, replacement and allocation.
import { AppError, todayIn } from '@nexus/contracts';
import { auditLog, newId, type RepoContext, type Transaction } from '@nexus/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { type LandStatus, landStatusOf, planLandUnits } from './rules.js';
import {
  ghGroupDecisions,
  ghGroupMembers,
  ghGroups,
  ghLands,
  ghLandUnits,
  ghMembers,
  ghProjectGroups,
  ghProjectLands,
  ghRoster,
  parties,
  reProjects,
} from './schema.js';

export const MEMBER_DOC_TYPE = 'gh.member';
export const LAND_ENTITY = 'group_housing.land';
export const MEMBER_ENTITY = 'group_housing.member';
export const GROUP_ENTITY = 'group_housing.group';
export const DECISION_ENTITY = 'group_housing.group_decision';

export interface PartyMatch {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  nid: string | null;
  matchedOn: 'phone' | 'nid';
}

/** core_admin's public party service (structural). */
export interface PartyPort {
  createParty(
    repo: RepoContext,
    input: {
      name: string;
      nameBn?: string | null;
      partyType?: 'member';
      phone?: string | null;
      email?: string | null;
      nid?: string | null;
      address?: string | null;
    },
  ): Promise<{ id: string; code: string }>;
  findParties(
    repo: RepoContext,
    input: { phone?: string | null; nid?: string | null },
  ): Promise<PartyMatch[]>;
  /** A party's contact details (the member portal, P5b-12). */
  updateContact(
    repo: RepoContext,
    partyId: string,
    input: { phone?: string | null; email?: string | null; address?: string | null },
  ): Promise<{ before: Record<string, string | null>; after: Record<string, string | null> }>;
  /** The company's cost centre with this code, created when missing (lands get one, §11). */
  ensureCostCenter(
    repo: RepoContext,
    input: { code: string; name: string; nameBn?: string | null; ccType?: 'other' | 'project' },
  ): Promise<string>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface GroupHousingDeps {
  parties: PartyPort;
  numbering: NumberIssuer;
  now?: () => Date;
}

/** Workflow transition context (structural, as erp-api passes it). */
export interface TransitionHookContext {
  repo: RepoContext;
  recordId: string;
  record: Record<string, unknown>;
  transition: string;
  comment: string | null;
  can?: (key: string, options?: { amount?: string }) => Promise<boolean>;
}

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

type Land = typeof ghLands.$inferSelect;

export class GroupHousingService {
  private readonly now: () => Date;

  constructor(private readonly deps: GroupHousingDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  stamp(repo: RepoContext) {
    const now = this.now();
    return {
      tenantId: repo.tenantId,
      companyId: companyOf(repo),
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
    };
  }

  async audit(
    repo: RepoContext,
    action: 'create' | 'update' | 'transition',
    entity: string,
    recordId: string,
    after: Record<string, unknown>,
  ) {
    await repo.tx.insert(auditLog).values({
      tenantId: repo.tenantId,
      companyId: repo.companyId,
      userId: repo.userId,
      action,
      entity,
      recordId,
      before: null,
      after,
      diff: null,
      ip: repo.meta?.ip ?? null,
      userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
      requestId: repo.meta?.requestId ?? null,
    });
  }

  // ---------------------------------------------------------------- lands

  async land(repo: RepoContext, id: string, lock = false): Promise<Land> {
    const q = repo.tx
      .select()
      .from(ghLands)
      .where(
        and(eq(ghLands.id, id), eq(ghLands.companyId, companyOf(repo)), isNull(ghLands.deletedAt)),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw notFound('Land');
    return row;
  }

  landSummary(l: Land) {
    return {
      id: l.id,
      docNo: l.docNo,
      name: l.name,
      acquisitionType: l.acquisitionType as 'purchase' | 'deal',
      status: l.status as LandStatus,
      totalUnits: l.totalUnits,
      companyUnits: l.companyUnits,
      ownerUnits: l.ownerUnits,
      unitsReserved: l.unitsReserved,
      unitsSold: l.unitsSold,
      unitPrice: l.unitPrice,
      projectId: l.projectId,
    };
  }

  /** The land's units with their holders; expired reservations read as available. */
  async landUnits(repo: RepoContext, landId: string) {
    const land = await this.land(repo, landId);
    const rows = await repo.tx
      .select({
        id: ghLandUnits.id,
        seq: ghLandUnits.seq,
        code: ghLandUnits.code,
        ownerType: ghLandUnits.ownerType,
        shareBasis: ghLandUnits.shareBasis,
        sizeDecimal: ghLandUnits.sizeDecimal,
        status: ghLandUnits.status,
        reservedUntil: ghLandUnits.reservedUntil,
        saleId: ghLandUnits.saleId,
        memberId: ghMembers.id,
        memberNo: ghMembers.memberNo,
        memberName: parties.name,
      })
      .from(ghLandUnits)
      .leftJoin(ghMembers, eq(ghMembers.id, ghLandUnits.memberId))
      .leftJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(and(eq(ghLandUnits.landId, landId), isNull(ghLandUnits.deletedAt)))
      .orderBy(asc(ghLandUnits.seq));
    const now = this.now();
    return {
      land: this.landSummary(land),
      units: rows.map((u) => {
        const expired =
          u.status === 'reserved' && u.reservedUntil !== null && u.reservedUntil <= now;
        return {
          id: u.id,
          seq: u.seq,
          code: u.code,
          ownerType: u.ownerType as 'company' | 'landowner',
          shareBasis: u.shareBasis as 'equal' | 'size',
          sizeDecimal: u.sizeDecimal,
          status: (expired ? 'available' : u.status) as 'available' | 'reserved' | 'sold',
          reservedUntil: expired || !u.reservedUntil ? null : u.reservedUntil.toISOString(),
          member:
            u.memberId && u.memberNo
              ? { id: u.memberId, memberNo: u.memberNo, name: u.memberName ?? '' }
              : null,
          saleId: u.saleId,
        };
      }),
    };
  }

  /**
   * (Re)generates a land's units: allowed until a unit is reserved or sold and while the land
   * isn't in a project. The last `ownerUnits` are the landowner's share.
   */
  async generateUnits(
    repo: RepoContext,
    landId: string,
    input: {
      totalUnits: number;
      ownerUnits: number;
      shareBasis: 'equal' | 'size';
      sizeDecimal?: string | null | undefined;
    },
  ) {
    const land = await this.land(repo, landId, true);
    if (land.status === 'in_project' || land.status === 'closed')
      throw rule('land_locked', 'The land is in a project: its units can no longer change');
    if (input.ownerUnits > 0 && land.acquisitionType !== 'deal')
      throw rule(
        'owner_units_on_purchase',
        'Only a deal land has landowner units: a purchased land’s units are all the company’s',
        'ownerUnits',
      );
    const [taken] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ghLandUnits)
      .where(
        and(
          eq(ghLandUnits.landId, landId),
          isNull(ghLandUnits.deletedAt),
          sql`${ghLandUnits.status} <> 'available'`,
        ),
      );
    if ((taken?.n ?? 0) > 0)
      throw rule('units_in_use', 'Units are already reserved or sold: they can’t be regenerated');
    await repo.tx.delete(ghLandUnits).where(eq(ghLandUnits.landId, landId));
    const plan = planLandUnits(land.docNo, input.totalUnits, input.ownerUnits);
    const stamp = this.stamp(repo);
    await repo.tx.insert(ghLandUnits).values(
      plan.map((p) => ({
        id: newId(),
        ...stamp,
        landId,
        seq: p.seq,
        code: p.code,
        shareBasis: input.shareBasis,
        sizeDecimal: input.shareBasis === 'size' ? (input.sizeDecimal ?? null) : null,
        ownerType: p.ownerType,
      })),
    );
    const companyUnits = input.totalUnits - input.ownerUnits;
    await repo.tx
      .update(ghLands)
      .set({
        totalUnits: input.totalUnits,
        companyUnits,
        ownerUnits: input.ownerUnits,
        unitsReserved: 0,
        unitsSold: 0,
        status: landStatusOf(land.status as LandStatus, { companyUnits, sold: 0 }),
        version: land.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghLands.id, landId));
    await this.audit(repo, 'update', LAND_ENTITY, landId, {
      generatedUnits: input.totalUnits,
      ownerUnits: input.ownerUnits,
    });
    return this.landUnits(repo, landId);
  }

  /** Recounts a land's reserved/sold units and its status (same transaction as the change). */
  async refreshLand(repo: RepoContext, landId: string) {
    const land = await this.land(repo, landId, true);
    const [c] = await repo.tx
      .select({
        sold: sql<number>`count(*) filter (where ${ghLandUnits.status} = 'sold')::int`,
        reserved: sql<number>`count(*) filter (where ${ghLandUnits.status} = 'reserved' and ${ghLandUnits.reservedUntil} > now())::int`,
      })
      .from(ghLandUnits)
      .where(and(eq(ghLandUnits.landId, landId), isNull(ghLandUnits.deletedAt)));
    const sold = c?.sold ?? 0;
    const reserved = c?.reserved ?? 0;
    await repo.tx
      .update(ghLands)
      .set({
        unitsSold: sold,
        unitsReserved: reserved,
        status: landStatusOf(land.status as LandStatus, { companyUnits: land.companyUnits, sold }),
        updatedAt: this.now(),
      })
      .where(eq(ghLands.id, landId));
  }

  /** Units of the request's company by id; refuses landowner units and unknown ids. */
  private async unitsFor(repo: RepoContext, unitIds: readonly string[]) {
    const ids = [...new Set(unitIds)];
    const rows = await repo.tx
      .select({
        id: ghLandUnits.id,
        landId: ghLandUnits.landId,
        code: ghLandUnits.code,
        ownerType: ghLandUnits.ownerType,
      })
      .from(ghLandUnits)
      .where(
        and(
          inArray(ghLandUnits.id, ids),
          eq(ghLandUnits.companyId, companyOf(repo)),
          isNull(ghLandUnits.deletedAt),
        ),
      );
    if (rows.length !== ids.length) throw notFound('Land unit');
    const owner = rows.find((r) => r.ownerType !== 'company');
    if (owner)
      throw rule('landowner_unit', `${owner.code} is the landowner’s share: it is never on sale`);
    return { ids, rows, landIds: [...new Set(rows.map((r) => r.landId))] };
  }

  private async landsOpenForSale(repo: RepoContext, landIds: readonly string[]) {
    for (const id of landIds) {
      const land = await this.land(repo, id);
      if (land.status === 'in_project' || land.status === 'closed')
        throw rule(
          'land_locked',
          `${land.name} is in a project: use replacement instead of a sale`,
        );
    }
  }

  /** Reserves available units for `hours` (expired reservations are available again). */
  async reserve(repo: RepoContext, input: { unitIds: string[]; hours: number }) {
    const { ids, rows, landIds } = await this.unitsFor(repo, input.unitIds);
    await this.landsOpenForSale(repo, landIds);
    const until = new Date(this.now().getTime() + input.hours * 3_600_000);
    const done = await repo.tx
      .update(ghLandUnits)
      .set({
        status: 'reserved',
        reservedUntil: until,
        reservedBy: repo.userId,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${ghLandUnits.version} + 1`,
      })
      .where(
        and(
          inArray(ghLandUnits.id, ids),
          eq(ghLandUnits.ownerType, 'company'),
          sql`(${ghLandUnits.status} = 'available' or (${ghLandUnits.status} = 'reserved' and ${ghLandUnits.reservedUntil} <= now()))`,
        ),
      )
      .returning({ id: ghLandUnits.id });
    this.assertAll(done, rows, 'reserved or sold');
    for (const id of landIds) await this.refreshLand(repo, id);
    await this.audit(repo, 'update', 'group_housing.land_unit', ids[0]!, {
      reserved: rows.map((r) => r.code),
      until: until.toISOString(),
    });
    return { units: ids, reservedUntil: until.toISOString() };
  }

  private assertAll(
    done: readonly { id: string }[],
    rows: readonly { id: string; code: string }[],
    state: string,
  ) {
    if (done.length === rows.length) return;
    const got = new Set(done.map((d) => d.id));
    const missed = rows.filter((r) => !got.has(r.id)).map((r) => r.code);
    throw rule(
      'unit_unavailable',
      `${missed.join(', ')} ${missed.length === 1 ? 'is' : 'are'} already ${state}: choose other units`,
    );
  }

  /**
   * Sells units to a member (the unit sale's confirm, P5b-04): available units, or reserved
   * by this user / reservation expired. Conditional update under row locks: concurrent sales
   * of a unit → exactly one succeeds, the other gets `unit_unavailable`.
   */
  async sell(
    repo: RepoContext,
    input: { unitIds: string[]; memberId: string; saleId?: string | null },
  ) {
    const { ids, rows, landIds } = await this.unitsFor(repo, input.unitIds);
    await this.landsOpenForSale(repo, landIds);
    await this.member(repo, input.memberId);
    const done = await repo.tx
      .update(ghLandUnits)
      .set({
        status: 'sold',
        memberId: input.memberId,
        saleId: input.saleId ?? null,
        reservedUntil: null,
        reservedBy: null,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${ghLandUnits.version} + 1`,
      })
      .where(
        and(
          inArray(ghLandUnits.id, ids),
          eq(ghLandUnits.ownerType, 'company'),
          repo.userId
            ? sql`(${ghLandUnits.status} = 'available' or (${ghLandUnits.status} = 'reserved' and (${ghLandUnits.reservedBy} = ${repo.userId}::uuid or ${ghLandUnits.reservedUntil} <= now())))`
            : sql`${ghLandUnits.status} in ('available', 'reserved')`,
        ),
      )
      .returning({ id: ghLandUnits.id });
    this.assertAll(done, rows, 'reserved or sold');
    for (const id of landIds) await this.refreshLand(repo, id);
    await this.audit(repo, 'update', 'group_housing.land_unit', ids[0]!, {
      sold: rows.map((r) => r.code),
      memberId: input.memberId,
      saleId: input.saleId ?? null,
    });
    return { units: ids };
  }

  /** Releases reservations (sold units are released by cancelling their sale). */
  async release(repo: RepoContext, input: { unitIds: string[] }) {
    const { ids, rows, landIds } = await this.unitsFor(repo, input.unitIds);
    const done = await repo.tx
      .update(ghLandUnits)
      .set({
        status: 'available',
        reservedUntil: null,
        reservedBy: null,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${ghLandUnits.version} + 1`,
      })
      .where(and(inArray(ghLandUnits.id, ids), eq(ghLandUnits.status, 'reserved')))
      .returning({ id: ghLandUnits.id });
    this.assertAll(done, rows, 'not reserved');
    for (const id of landIds) await this.refreshLand(repo, id);
    await this.audit(repo, 'update', 'group_housing.land_unit', ids[0]!, {
      released: rows.map((r) => r.code),
    });
    return { units: ids };
  }

  // ---------------------------------------------------------------- members

  /** Links (or unlinks) the member's portal user (P5b-12, office invitation). */
  async linkPortalUser(repo: RepoContext, memberId: string, userId: string | null) {
    await repo.tx
      .update(ghMembers)
      .set({ portalUserId: userId, updatedAt: this.now(), updatedBy: repo.userId })
      .where(and(eq(ghMembers.id, memberId), eq(ghMembers.companyId, companyOf(repo))));
  }

  /** The member's portal user id, if invited. */
  async portalUserOf(repo: RepoContext, memberId: string) {
    const [m] = await repo.tx
      .select({ userId: ghMembers.portalUserId })
      .from(ghMembers)
      .where(and(eq(ghMembers.id, memberId), eq(ghMembers.companyId, companyOf(repo))));
    return m?.userId ?? null;
  }

  async member(repo: RepoContext, id: string) {
    const [row] = await repo.tx
      .select({
        id: ghMembers.id,
        memberNo: ghMembers.memberNo,
        partyId: ghMembers.partyId,
        status: ghMembers.status,
        registeredOn: ghMembers.registeredOn,
        name: parties.name,
        nameBn: parties.nameBn,
        phone: parties.phone,
        nid: parties.nid,
      })
      .from(ghMembers)
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(
        and(
          eq(ghMembers.id, id),
          eq(ghMembers.companyId, companyOf(repo)),
          isNull(ghMembers.deletedAt),
        ),
      );
    if (!row) throw notFound('Member');
    return { ...row, status: row.status as 'registered' };
  }

  private async memberOfParty(repo: RepoContext, partyIds: readonly string[]) {
    if (!partyIds.length) return null;
    const [row] = await repo.tx
      .select({ id: ghMembers.id, memberNo: ghMembers.memberNo, partyId: ghMembers.partyId })
      .from(ghMembers)
      .where(
        and(
          inArray(ghMembers.partyId, [...partyIds]),
          eq(ghMembers.companyId, companyOf(repo)),
          isNull(ghMembers.deletedAt),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Registers a person once (§2): an existing party (`partyId`), or a new person — refused when
   * the phone or NID already belongs to someone (choose that person instead).
   */
  async registerMember(
    repo: RepoContext,
    input: {
      partyId?: string | null | undefined;
      name?: string | null | undefined;
      nameBn?: string | null | undefined;
      phone?: string | null | undefined;
      nid?: string | null | undefined;
      email?: string | null | undefined;
      address?: string | null | undefined;
      registeredOn?: string | null | undefined;
      notes?: string | null | undefined;
    },
  ) {
    const companyId = companyOf(repo);
    let partyId = input.partyId ?? null;
    if (partyId) {
      const [p] = await repo.tx
        .select({ id: parties.id })
        .from(parties)
        .where(and(eq(parties.id, partyId), isNull(parties.deletedAt)));
      if (!p) throw notFound('Person');
      const existing = await this.memberOfParty(repo, [partyId]);
      if (existing)
        throw rule(
          'duplicate_member',
          `This person is already member ${existing.memberNo}`,
          'partyId',
        );
    } else {
      if (!input.name || !input.phone)
        throw new AppError('VALIDATION_FAILED', 'Enter the person’s name and phone', {
          details: [{ path: 'name', code: 'required', message: 'Required' }],
        });
      const matches = await this.deps.parties.findParties(repo, {
        phone: input.phone,
        nid: input.nid ?? null,
      });
      if (matches.length) {
        const member = await this.memberOfParty(
          repo,
          matches.map((m) => m.id),
        );
        const m = matches.find((x) => x.id === member?.partyId) ?? matches[0]!;
        const path = m.matchedOn === 'nid' ? 'nid' : 'phone';
        throw member
          ? rule(
              'duplicate_member',
              `${m.name} (${m.matchedOn === 'nid' ? 'NID' : 'phone'}) is already member ${member.memberNo}`,
              path,
            )
          : new AppError(
              'BUSINESS_RULE',
              `${m.name} (${m.code}) has this ${m.matchedOn === 'nid' ? 'NID' : 'phone'}: register that person instead`,
              {
                rule: 'duplicate_person',
                details: [
                  { path, code: 'duplicate_person', message: `${m.code} ${m.name}` },
                  { path: 'partyId', code: 'match', message: m.id },
                ],
              },
            );
      }
      const created = await this.deps.parties.createParty(repo, {
        name: input.name,
        nameBn: input.nameBn ?? null,
        partyType: 'member',
        phone: input.phone,
        email: input.email ?? null,
        nid: input.nid ?? null,
        address: input.address ?? null,
      });
      partyId = created.id;
    }
    const registeredOn = input.registeredOn ?? todayIn();
    const { number } = await this.deps.numbering.next(repo.tx, {
      companyId,
      docType: MEMBER_DOC_TYPE,
      date: registeredOn,
    });
    const id = newId();
    await repo.tx.insert(ghMembers).values({
      id,
      ...this.stamp(repo),
      memberNo: number,
      partyId,
      registeredOn,
      notes: input.notes ?? null,
    });
    await this.audit(repo, 'create', MEMBER_ENTITY, id, { memberNo: number, partyId });
    return this.member(repo, id);
  }

  // ---------------------------------------------------------------- Groups

  async group(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghGroups)
      .where(
        and(
          eq(ghGroups.id, id),
          eq(ghGroups.companyId, companyOf(repo)),
          isNull(ghGroups.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw notFound('Group');
    return row;
  }

  /** Sold units on a land per member: the live preview of what each member takes. */
  private async unitsByMember(repo: RepoContext, landId: string) {
    const rows = await repo.tx
      .select({ id: ghLandUnits.id, code: ghLandUnits.code, memberId: ghLandUnits.memberId })
      .from(ghLandUnits)
      .where(
        and(
          eq(ghLandUnits.landId, landId),
          eq(ghLandUnits.status, 'sold'),
          isNull(ghLandUnits.deletedAt),
        ),
      )
      .orderBy(asc(ghLandUnits.seq));
    const out = new Map<string, { id: string; code: string }[]>();
    for (const r of rows) {
      if (!r.memberId) continue;
      out.set(r.memberId, [...(out.get(r.memberId) ?? []), { id: r.id, code: r.code }]);
    }
    return out;
  }

  private async memberNames(repo: RepoContext, ids: readonly string[]) {
    if (!ids.length) return new Map<string, { memberNo: string; name: string }>();
    const rows = await repo.tx
      .select({ id: ghMembers.id, memberNo: ghMembers.memberNo, name: parties.name })
      .from(ghMembers)
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(inArray(ghMembers.id, [...ids]));
    return new Map(rows.map((r) => [r.id, { memberNo: r.memberNo, name: r.name }]));
  }

  /** The Group builder: members with their units, candidates on the land, totals, history. */
  async groupPreview(repo: RepoContext, groupId: string) {
    const g = await this.group(repo, groupId);
    const land = await this.land(repo, g.landId);
    const units = await this.unitsByMember(repo, g.landId);
    const links = await repo.tx
      .select()
      .from(ghGroupMembers)
      .where(and(eq(ghGroupMembers.landId, g.landId), isNull(ghGroupMembers.deletedAt)));
    const inThis = links.filter((l) => l.groupId === g.id);
    const activeOnLand = new Set(links.filter((l) => !l.leftOn).map((l) => l.memberId));
    const names = await this.memberNames(repo, [
      ...new Set([...inThis.map((l) => l.memberId), ...units.keys()]),
    ]);
    const who = (id: string) => names.get(id) ?? { memberNo: '', name: '' };
    const members = inThis
      .filter((l) => !l.leftOn)
      .map((l) => ({
        memberId: l.memberId,
        ...who(l.memberId),
        units: units.get(l.memberId) ?? [],
        joinedOn: l.joinedOn,
      }));
    const candidates = [...units.keys()]
      .filter((id) => !activeOnLand.has(id))
      .map((id) => ({ memberId: id, ...who(id), units: units.get(id) ?? [] }));
    return {
      group: {
        id: g.id,
        code: g.code,
        name: g.name,
        status: g.status as 'forming',
        version: g.version,
        projectId: g.projectId,
      },
      land: this.landSummary(land),
      members,
      candidates,
      totals: {
        members: members.length,
        units: members.reduce((n, m) => n + m.units.length, 0),
        landCompanyUnits: land.companyUnits,
        landSold: land.unitsSold,
      },
      history: inThis
        .filter((l) => l.leftOn)
        .map((l) => ({
          memberId: l.memberId,
          ...who(l.memberId),
          joinedOn: l.joinedOn,
          leftOn: l.leftOn!,
          leftReason: l.leftReason,
        })),
    };
  }

  private async refreshGroup(repo: RepoContext, groupId: string) {
    const g = await this.group(repo, groupId, true);
    const units = await this.unitsByMember(repo, g.landId);
    const active = await repo.tx
      .select({ memberId: ghGroupMembers.memberId, id: ghGroupMembers.id })
      .from(ghGroupMembers)
      .where(
        and(
          eq(ghGroupMembers.groupId, groupId),
          isNull(ghGroupMembers.leftOn),
          isNull(ghGroupMembers.deletedAt),
        ),
      );
    for (const a of active)
      await repo.tx
        .update(ghGroupMembers)
        .set({ unitsCount: units.get(a.memberId)?.length ?? 0 })
        .where(eq(ghGroupMembers.id, a.id));
    const status =
      g.status === 'forming' || g.status === 'assigned'
        ? active.length
          ? 'assigned'
          : 'forming'
        : g.status;
    await repo.tx
      .update(ghGroups)
      .set({
        membersCount: active.length,
        unitsCount: active.reduce((n, a) => n + (units.get(a.memberId)?.length ?? 0), 0),
        status,
        version: g.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghGroups.id, groupId));
  }

  private assertOpen(g: { status: string; name: string }) {
    if (g.status !== 'forming' && g.status !== 'assigned')
      throw rule(
        'group_locked',
        `${g.name} has a decision on record: its members change through the project roster`,
      );
  }

  /** Adds a unit holder of the Group's land (one active Group per member and land). */
  async addGroupMember(repo: RepoContext, groupId: string, memberId: string) {
    const g = await this.group(repo, groupId, true);
    this.assertOpen(g);
    await this.member(repo, memberId);
    const units = (await this.unitsByMember(repo, g.landId)).get(memberId) ?? [];
    if (!units.length)
      throw rule('no_units_on_land', 'The member holds no units on this Group’s land', 'memberId');
    const [already] = await repo.tx
      .select({ groupId: ghGroupMembers.groupId })
      .from(ghGroupMembers)
      .where(
        and(
          eq(ghGroupMembers.landId, g.landId),
          eq(ghGroupMembers.memberId, memberId),
          isNull(ghGroupMembers.leftOn),
          isNull(ghGroupMembers.deletedAt),
        ),
      );
    if (already) {
      const other = await this.group(repo, already.groupId);
      throw rule(
        'already_in_group',
        `The member is already in ${other.name} on this land`,
        'memberId',
      );
    }
    await repo.tx.insert(ghGroupMembers).values({
      id: newId(),
      ...this.stamp(repo),
      groupId,
      landId: g.landId,
      memberId,
      unitsCount: units.length,
      joinedOn: todayIn(),
    });
    await this.refreshGroup(repo, groupId);
    await this.audit(repo, 'update', GROUP_ENTITY, groupId, { added: memberId });
    return this.groupPreview(repo, groupId);
  }

  async removeGroupMember(repo: RepoContext, groupId: string, memberId: string, reason: string) {
    const g = await this.group(repo, groupId, true);
    this.assertOpen(g);
    const done = await repo.tx
      .update(ghGroupMembers)
      .set({
        leftOn: todayIn(),
        leftReason: reason.trim(),
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(
        and(
          eq(ghGroupMembers.groupId, groupId),
          eq(ghGroupMembers.memberId, memberId),
          isNull(ghGroupMembers.leftOn),
          isNull(ghGroupMembers.deletedAt),
        ),
      )
      .returning({ id: ghGroupMembers.id });
    if (!done.length) throw notFound('Group member');
    await this.refreshGroup(repo, groupId);
    await this.audit(repo, 'update', GROUP_ENTITY, groupId, { removed: memberId, reason });
    return this.groupPreview(repo, groupId);
  }

  // ---------------------------------------------------------------- decisions

  /** Entity hook: a decision is for a Group with members, and one open decision at a time. */
  async checkDecision(repo: RepoContext, record: Record<string, unknown>, id: string | null) {
    const groupId = typeof record['group_id'] === 'string' ? record['group_id'] : null;
    if (!groupId) return;
    const g = await this.group(repo, groupId);
    if (g.status === 'exited' || g.status === 'in_project')
      throw rule(
        'group_closed',
        `${g.name} is ${g.status === 'exited' ? 'exited' : 'in a project'}`,
        'group_id',
      );
    if (!g.membersCount) throw rule('group_empty', `${g.name} has no members yet`, 'group_id');
    const open = await repo.tx
      .select({ id: ghGroupDecisions.id })
      .from(ghGroupDecisions)
      .where(
        and(
          eq(ghGroupDecisions.groupId, groupId),
          isNull(ghGroupDecisions.deletedAt),
          sql`${ghGroupDecisions.status} <> 'approved'`,
        ),
      );
    if (open.some((o) => o.id !== id))
      throw rule('decision_open', `${g.name} already has a decision waiting`, 'group_id');
  }

  private async decision(repo: RepoContext, id: string) {
    const [row] = await repo.tx
      .select()
      .from(ghGroupDecisions)
      .where(
        and(
          eq(ghGroupDecisions.id, id),
          eq(ghGroupDecisions.companyId, companyOf(repo)),
          isNull(ghGroupDecisions.deletedAt),
        ),
      );
    if (!row) throw notFound('Decision');
    return row;
  }

  /** Workflow `group_decision.record`: the Group waits for the approval. */
  async onDecisionRecorded(ctx: TransitionHookContext) {
    if (ctx.can && !(await ctx.can('gh.group_decision.record')))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    const d = await this.decision(ctx.repo, ctx.recordId);
    const g = await this.group(ctx.repo, d.groupId, true);
    await ctx.repo.tx
      .update(ghGroups)
      .set({ status: 'decision_pending', version: g.version + 1, updatedAt: this.now() })
      .where(eq(ghGroups.id, g.id));
  }

  /**
   * Workflow `group_decision.approve`: `stay` copies the Group's active members into the
   * project roster (the decision's project, else the Group's or the land's); `exit` ends the
   * members' Group membership (their exit settlements follow the replacement rules, §9).
   */
  async onDecisionApproved(ctx: TransitionHookContext) {
    if (ctx.can && !(await ctx.can('gh.group_decision.approve')))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    const repo = ctx.repo;
    const d = await this.decision(repo, ctx.recordId);
    const g = await this.group(repo, d.groupId, true);
    let copied = 0;
    let projectId: string | null = null;
    if (d.decision === 'stay') {
      const land = await this.land(repo, g.landId);
      projectId = d.projectId ?? g.projectId ?? land.projectId;
      if (projectId) {
        // Into the project now: its members join the roster.
        copied = await this.joinProject(repo, g.id, projectId, d.decidedOn);
      } else {
        // Stayed, no project yet: listed as unassigned until a project takes the Group in.
        await repo.tx
          .update(ghGroups)
          .set({ status: 'stayed', version: g.version + 1, updatedAt: this.now() })
          .where(eq(ghGroups.id, g.id));
      }
    } else {
      await repo.tx
        .update(ghGroupMembers)
        .set({ leftOn: d.decidedOn, leftReason: 'Group exited', updatedAt: this.now() })
        .where(
          and(
            eq(ghGroupMembers.groupId, g.id),
            isNull(ghGroupMembers.leftOn),
            isNull(ghGroupMembers.deletedAt),
          ),
        );
      await repo.tx
        .update(ghGroups)
        .set({ status: 'exited', membersCount: 0, version: g.version + 1, updatedAt: this.now() })
        .where(eq(ghGroups.id, g.id));
    }
    await repo.tx
      .update(ghGroupDecisions)
      .set({
        approvedAt: this.now(),
        approvedBy: repo.userId,
        membersCopied: copied,
        projectId,
      })
      .where(eq(ghGroupDecisions.id, d.id));
    await this.audit(repo, 'transition', DECISION_ENTITY, d.id, {
      decision: d.decision,
      projectId,
      membersCopied: copied,
    });
  }

  // ---------------------------------------------------------------- projects (P5b-05)

  /** A group project of this company (404 otherwise, 422 when it is a developer project). */
  async groupProject(repo: RepoContext, projectId: string) {
    const [project] = await repo.tx
      .select()
      .from(reProjects)
      .where(
        and(
          eq(reProjects.id, projectId),
          eq(reProjects.companyId, companyOf(repo)),
          isNull(reProjects.deletedAt),
        ),
      );
    if (!project) throw notFound('Project');
    if (project.deliveryModel !== 'group')
      throw rule('not_group_project', 'The project isn’t a group project', 'project_id');
    return project;
  }

  /**
   * A land moves into a group project: its unit sales stop (status `in_project`), open
   * reservations must be released first, and its Groups wait for their stay-or-exit decision.
   */
  async linkLand(repo: RepoContext, projectId: string, landId: string, on: string) {
    await this.groupProject(repo, projectId);
    const land = await this.land(repo, landId, true);
    if (land.projectId === projectId) return land;
    if (land.projectId)
      throw rule('land_in_other_project', `${land.name} is already in another project`, 'landId');
    if (land.status === 'closed') throw rule('land_closed', `${land.name} is closed`, 'landId');
    const [reserved] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(ghLandUnits)
      .where(
        and(
          eq(ghLandUnits.landId, landId),
          eq(ghLandUnits.status, 'reserved'),
          sql`${ghLandUnits.reservedUntil} > now()`,
          isNull(ghLandUnits.deletedAt),
        ),
      );
    if ((reserved?.n ?? 0) > 0)
      throw rule(
        'units_reserved',
        `${land.name} has reserved units: sell or release them first`,
        'landId',
      );
    await repo.tx
      .update(ghLands)
      .set({
        projectId,
        status: 'in_project',
        version: land.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghLands.id, landId));
    await repo.tx.insert(ghProjectLands).values({
      id: newId(),
      ...this.stamp(repo),
      projectId,
      landId,
      addedOn: on,
    });
    // The land's open Groups now have a project to decide about.
    await repo.tx
      .update(ghGroups)
      .set({ projectId, updatedAt: this.now(), updatedBy: repo.userId })
      .where(
        and(
          eq(ghGroups.landId, landId),
          inArray(ghGroups.status, ['forming', 'assigned', 'decision_pending', 'stayed']),
          isNull(ghGroups.deletedAt),
        ),
      );
    await this.audit(repo, 'update', LAND_ENTITY, landId, { projectId, status: 'in_project' });
    return land;
  }

  /**
   * A Group joins a group project (after its stay decision): its land moves in too, its active
   * members are copied into the roster (once per member and project) and become active members;
   * the Group is `in_project`. Returns how many members were added to the roster.
   */
  async joinProject(repo: RepoContext, groupId: string, projectId: string, on: string) {
    const g = await this.group(repo, groupId, true);
    if (g.status === 'in_project' && g.projectId === projectId) return 0;
    if (g.status === 'exited') throw rule('group_closed', `${g.name} has exited`, 'groupId');
    await this.linkLand(repo, projectId, g.landId, on);
    const active = await repo.tx
      .select({
        memberId: ghGroupMembers.memberId,
        unitsCount: ghGroupMembers.unitsCount,
        memberNo: ghMembers.memberNo,
        name: parties.name,
      })
      .from(ghGroupMembers)
      .innerJoin(ghMembers, eq(ghMembers.id, ghGroupMembers.memberId))
      .innerJoin(parties, eq(parties.id, ghMembers.partyId))
      .where(
        and(
          eq(ghGroupMembers.groupId, g.id),
          isNull(ghGroupMembers.leftOn),
          isNull(ghGroupMembers.deletedAt),
        ),
      );
    const onRoster = new Set(
      (
        await repo.tx
          .select({ memberId: ghRoster.memberId })
          .from(ghRoster)
          .where(and(eq(ghRoster.projectId, projectId), isNull(ghRoster.deletedAt)))
      ).map((r) => r.memberId),
    );
    const fresh = active.filter((a) => !onRoster.has(a.memberId));
    if (fresh.length) {
      const stamp = this.stamp(repo);
      await repo.tx.insert(ghRoster).values(
        fresh.map((a) => ({
          id: newId(),
          ...stamp,
          projectId,
          memberId: a.memberId,
          sourceGroupId: g.id,
          unitsCount: a.unitsCount,
          joinedOn: on,
          displayName: `${a.memberNo} · ${a.name}`,
        })),
      );
      await repo.tx
        .update(ghMembers)
        .set({ status: 'active', updatedAt: this.now(), updatedBy: repo.userId })
        .where(
          and(
            inArray(
              ghMembers.id,
              fresh.map((a) => a.memberId),
            ),
            eq(ghMembers.status, 'registered'),
          ),
        );
    }
    await repo.tx
      .update(ghGroups)
      .set({ status: 'in_project', projectId, version: g.version + 1, updatedAt: this.now() })
      .where(eq(ghGroups.id, g.id));
    await repo.tx.insert(ghProjectGroups).values({
      id: newId(),
      ...this.stamp(repo),
      projectId,
      groupId: g.id,
      addedOn: on,
      membersAdded: fresh.length,
    });
    await this.audit(repo, 'update', GROUP_ENTITY, g.id, {
      projectId,
      status: 'in_project',
      rosterAdded: fresh.length,
    });
    return fresh.length;
  }

  /** Units of a cancelled sale go back on sale (P5b-04). */
  async unsell(repo: RepoContext, saleId: string) {
    const rows = await repo.tx
      .update(ghLandUnits)
      .set({
        status: 'available',
        memberId: null,
        saleId: null,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${ghLandUnits.version} + 1`,
      })
      .where(and(eq(ghLandUnits.saleId, saleId), eq(ghLandUnits.status, 'sold')))
      .returning({ landId: ghLandUnits.landId });
    for (const landId of new Set(rows.map((r) => r.landId))) await this.refreshLand(repo, landId);
    return rows.length;
  }
}
