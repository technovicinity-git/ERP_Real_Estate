// Real-estate services (08-MODULES/real-estate.md §2–§3.1; P5-01..P5-04, P5-06). The ONLY code that
// changes a unit's status (`changeStatus`): it locks the unit, checks the status machine, sets the
// transaction-local flag the database guard trusts, writes the history row and the audit entry.
// Holds, blocks and landowner allocations go through it; bookings and sales will too (P5-07+).
// Pricing, floor and unit generation, and the availability grid's data live here as well.
import {
  AppError,
  type AvailabilityResponse,
  type AvailabilityUnit,
  type CreateHoldRequest,
  Decimal,
  type Hold,
  todayIn,
  type UnitPrice,
  type UnitStatus,
  type UnitType,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { type AuditAction, auditLog, newId, type RepoContext, scopeToSql } from '@nexus/db';
import type { CoreAdminPublic } from '@nexus/module-core-admin';
import { and, asc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';

import { holdExpired } from './events.js';
import {
  buildingLevels,
  canTransition,
  computePrice,
  DEFAULT_HOLD_HOURS,
  DEFAULT_HOLD_MAX_HOURS,
  floorLabel,
  holdExpiry,
  holdHours,
  listInForce,
  type PriceRate,
  type PriceRule,
  settingHours,
  unitCode,
} from './rules.js';
import {
  reBuildings,
  reFloors,
  reHolds,
  reLandownerAgreements,
  reLandownerAllocations,
  rePriceListRates,
  rePriceLists,
  rePriceRules,
  reProjects,
  reUnits,
  reUnitStatusHistory,
} from './schema.js';

export const HOLD_HOURS_SETTING = 'real_estate.hold_hours';
export const HOLD_MAX_HOURS_SETTING = 'real_estate.hold_max_hours';
export const DHAKA = 'Asia/Dhaka';

export interface RealEstateDeps {
  coreAdmin: CoreAdminPublic;
  /** Settings in force for the tenant (hold length). */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

export interface StatusChange {
  reason?: string | null;
  /** What caused it (`re.hold`, `re.landowner_agreement`, `re.booking`, …) and its id. */
  sourceEntity?: string | null;
  sourceId?: string | null;
  /** The unit version the user saw; a newer one → 409 VERSION_CONFLICT. */
  expectVersion?: number | undefined;
  /** Extra columns written with the status (block reason, ownership, agreement). */
  set?: Partial<{
    blockReason: string | null;
    ownership: 'developer' | 'landowner';
    landownerAgreementId: string | null;
  }>;
}

export interface GenerateUnitsInput {
  positions: string[];
  fromLevel: number;
  toLevel: number;
  unitType: UnitType;
  sizeSft?: string | null;
  bedrooms?: number | null;
  facingByPosition?: Record<string, string>;
}

const STATUS_LABEL: Record<UnitStatus, string> = {
  available: 'available',
  held: 'held',
  booked: 'booked',
  sold: 'sold',
  registered: 'registered',
  handed_over: 'handed over',
  blocked: 'blocked',
  not_for_sale: 'not for sale',
};

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });

export class RealEstateService {
  private readonly now: () => Date;

  constructor(private readonly deps: RealEstateDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** core_admin's public service (parties, cost centres). */
  get coreAdmin(): CoreAdminPublic {
    return this.deps.coreAdmin;
  }

  /** Default hold length in hours (settings). */
  async defaultHoldHours(tenantId: string) {
    return (await this.holdSettings(tenantId)).hours;
  }

  async audit(
    repo: RepoContext,
    action: AuditAction,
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

  /** Standard columns of a new row (id, tenant, company, who/when). */
  stamp(repo: RepoContext) {
    const now = this.now();
    return {
      id: newId(),
      tenantId: repo.tenantId,
      companyId: companyOf(repo),
      createdAt: now,
      createdBy: repo.userId,
      updatedAt: now,
      updatedBy: repo.userId,
    };
  }

  /** Project row scope (09 §2.3): the projects a user is assigned to, for project-keyed reads. */
  projectScope(repo: RepoContext, projectColumn: typeof reProjects.id) {
    return repo.scope
      ? scopeToSql(repo.scope, {
          project: projectColumn,
          owner: reProjects.createdBy,
          company: reProjects.companyId,
        })
      : sql`true`;
  }

  /** The project if the user's row scope reaches it, else 404. */
  async project(repo: RepoContext, projectId: string) {
    const [p] = await repo.tx
      .select()
      .from(reProjects)
      .where(
        and(
          eq(reProjects.id, projectId),
          eq(reProjects.companyId, companyOf(repo)),
          isNull(reProjects.deletedAt),
          this.projectScope(repo, reProjects.id),
        ),
      );
    if (!p) throw notFound('Project');
    return p;
  }

  // ---------------------------------------------------------------- unit status service

  /**
   * Moves a unit to `to` (real-estate §2.4). Locks the unit row, refuses moves the status machine
   * doesn't allow (409 UNIT_NOT_AVAILABLE when the unit isn't offerable any more, else
   * INVALID_STATE), and writes history + audit. Statuses change nowhere else: the database
   * refuses any other UPDATE of `status`.
   */
  async changeStatus(repo: RepoContext, unitId: string, to: UnitStatus, change: StatusChange = {}) {
    const [unit] = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        status: reUnits.status,
        version: reUnits.version,
      })
      .from(reUnits)
      .where(
        and(
          eq(reUnits.id, unitId),
          eq(reUnits.companyId, companyOf(repo)),
          isNull(reUnits.deletedAt),
        ),
      )
      .for('update');
    if (!unit) throw notFound('Unit');
    const from = unit.status as UnitStatus;
    if (change.expectVersion !== undefined && change.expectVersion !== unit.version) {
      throw new AppError(
        'VERSION_CONFLICT',
        `${unit.code} was changed by someone else; it is ${STATUS_LABEL[from]} now`,
      );
    }
    if (!canTransition(from, to)) {
      if (from !== 'available' && (to === 'held' || to === 'booked'))
        throw new AppError('UNIT_NOT_AVAILABLE', `${unit.code} is ${STATUS_LABEL[from]} now`);
      throw new AppError(
        'INVALID_STATE',
        `${unit.code} can't go from ${STATUS_LABEL[from]} to ${STATUS_LABEL[to]}`,
      );
    }
    const now = this.now();
    await repo.tx.execute(sql`select set_config('re.unit_status', 'service', true)`);
    try {
      await repo.tx
        .update(reUnits)
        .set({
          status: to,
          statusChangedAt: now,
          updatedAt: now,
          updatedBy: repo.userId,
          version: sql`${reUnits.version} + 1`,
          ...(change.set ?? {}),
        })
        .where(eq(reUnits.id, unitId));
    } finally {
      await repo.tx.execute(sql`select set_config('re.unit_status', '', true)`);
    }
    await repo.tx.insert(reUnitStatusHistory).values({
      ...this.stamp(repo),
      unitId,
      fromStatus: from,
      toStatus: to,
      reason: change.reason ?? null,
      sourceEntity: change.sourceEntity ?? null,
      sourceId: change.sourceId ?? null,
      changedAt: now,
    });
    await this.audit(repo, 'transition', 're.unit', unitId, {
      code: unit.code,
      from,
      to,
      ...(change.reason ? { reason: change.reason } : {}),
      ...(change.sourceEntity ? { source: change.sourceEntity, sourceId: change.sourceId } : {}),
    });
    return { unitId, status: to, version: unit.version + 1 };
  }

  /** Management block (`re.unit.block`): an available unit is no longer offered. */
  block(repo: RepoContext, unitId: string, reason: string, version?: number) {
    return this.changeStatus(repo, unitId, 'blocked', {
      reason,
      expectVersion: version,
      set: { blockReason: reason },
    });
  }

  unblock(repo: RepoContext, unitId: string, reason?: string | null, version?: number) {
    return this.changeStatus(repo, unitId, 'available', {
      reason: reason ?? null,
      expectVersion: version,
      set: { blockReason: null },
    });
  }

  // ---------------------------------------------------------------- projects, floors, units

  /**
   * Creates a project for another module (public, AGENTS §3 rule 14): group housing opens its
   * group projects here (`deliveryModel: 'group'`, P5b-05). Same result as the generic create:
   * a unique code, the project's own cost centre and an audit entry. The caller checked its
   * permission.
   */
  async createProject(
    repo: RepoContext,
    input: {
      code: string;
      name: string;
      nameBn?: string | null;
      deliveryModel: 'developer' | 'group';
      projectType?: 'apartment' | 'plot' | 'commercial' | 'mixed';
      district?: string | null;
      address?: string | null;
      description?: string | null;
    },
  ): Promise<{ id: string; code: string; name: string; costCenterId: string | null }> {
    const [taken] = await repo.tx
      .select({ id: reProjects.id })
      .from(reProjects)
      .where(
        and(
          eq(reProjects.companyId, companyOf(repo)),
          sql`lower(${reProjects.code}) = lower(${input.code})`,
          isNull(reProjects.deletedAt),
        ),
      );
    if (taken) throw rule('project_code_taken', `Project code ${input.code} is taken`, 'code');
    const row = this.stamp(repo);
    await repo.tx.insert(reProjects).values({
      ...row,
      code: input.code,
      name: input.name,
      nameBn: input.nameBn ?? null,
      deliveryModel: input.deliveryModel,
      projectType: input.projectType ?? 'apartment',
      ...(input.district ? { district: input.district } : {}),
      ...(input.address ? { address: input.address } : {}),
      ...(input.description ? { description: input.description } : {}),
    });
    await this.ensureProjectCostCenter(repo, row.id);
    const [p] = await repo.tx
      .select({ costCenterId: reProjects.costCenterId })
      .from(reProjects)
      .where(eq(reProjects.id, row.id));
    await this.audit(repo, 'create', 'real_estate.project', row.id, {
      code: input.code,
      name: input.name,
      deliveryModel: input.deliveryModel,
    });
    return {
      id: row.id,
      code: input.code,
      name: input.name,
      costCenterId: p?.costCenterId ?? null,
    };
  }

  /** A new project gets its own cost centre (code = project code), through core_admin. */
  /**
   * Closes a project for another module (public): group housing closes a group project once every
   * apartment is handed over and its joint account is settled (P5b-11). The caller checked its
   * permission and preconditions.
   */
  async closeProject(repo: RepoContext, projectId: string): Promise<void> {
    const [p] = await repo.tx
      .select({ id: reProjects.id, status: reProjects.status, version: reProjects.version })
      .from(reProjects)
      .where(
        and(
          eq(reProjects.id, projectId),
          eq(reProjects.companyId, companyOf(repo)),
          isNull(reProjects.deletedAt),
        ),
      )
      .for('update');
    if (!p) throw new AppError('NOT_FOUND', 'Project not found');
    if (p.status === 'closed') return;
    await repo.tx
      .update(reProjects)
      .set({
        status: 'closed',
        version: p.version + 1,
        updatedAt: new Date(),
        updatedBy: repo.userId,
      })
      .where(eq(reProjects.id, projectId));
    await this.audit(repo, 'update', 'real_estate.project', projectId, { status: 'closed' });
  }

  async ensureProjectCostCenter(repo: RepoContext, projectId: string) {
    const [p] = await repo.tx
      .select({
        code: reProjects.code,
        name: reProjects.name,
        nameBn: reProjects.nameBn,
        costCenterId: reProjects.costCenterId,
      })
      .from(reProjects)
      .where(eq(reProjects.id, projectId));
    if (!p || p.costCenterId) return;
    const id = await this.deps.coreAdmin.ensureCostCenter(repo, {
      code: p.code,
      name: p.name,
      nameBn: p.nameBn,
      ccType: 'project',
    });
    await repo.tx.update(reProjects).set({ costCenterId: id }).where(eq(reProjects.id, projectId));
  }

  /** `total_units` = the project's live units. */
  async refreshProjectTotals(repo: RepoContext, projectId: string) {
    await repo.tx
      .update(reProjects)
      .set({
        totalUnits: sql`(select count(*)::int from ${reUnits} where ${reUnits.projectId} = ${projectId} and ${reUnits.deletedAt} is null)`,
      })
      .where(eq(reProjects.id, projectId));
  }

  /**
   * A building's floors follow its floor count and basements: missing levels are added; levels
   * no longer in range are removed when no unit uses them (else 422 `floor_in_use`).
   */
  async syncFloors(repo: RepoContext, buildingId: string) {
    const [b] = await repo.tx.select().from(reBuildings).where(eq(reBuildings.id, buildingId));
    if (!b) return;
    const wanted = new Set(buildingLevels(b.floorsCount, b.basements));
    const floors = await repo.tx
      .select({ id: reFloors.id, level: reFloors.level })
      .from(reFloors)
      .where(and(eq(reFloors.buildingId, buildingId), isNull(reFloors.deletedAt)));
    const have = new Set(floors.map((f) => f.level));
    const missing = [...wanted].filter((l) => !have.has(l));
    if (missing.length) {
      await repo.tx.insert(reFloors).values(
        missing.map((level) => ({
          ...this.stamp(repo),
          projectId: b.projectId,
          buildingId,
          level,
          label: floorLabel(level),
          title: `${b.code} / ${floorLabel(level)}`,
        })),
      );
    }
    // Titles follow the building code.
    await repo.tx
      .update(reFloors)
      .set({ title: sql`${b.code} || ' / ' || ${reFloors.label}` })
      .where(and(eq(reFloors.buildingId, buildingId), isNull(reFloors.deletedAt)));
    const extra = floors.filter((f) => !wanted.has(f.level));
    if (extra.length) {
      const [used] = await repo.tx
        .select({ n: sql<number>`1` })
        .from(reUnits)
        .where(
          and(
            inArray(
              reUnits.floorId,
              extra.map((f) => f.id),
            ),
            isNull(reUnits.deletedAt),
          ),
        )
        .limit(1);
      if (used)
        throw rule(
          'floor_in_use',
          'Units are on the floors you removed; move or delete them first',
          'floors_count',
        );
      await repo.tx
        .update(reFloors)
        .set({ deletedAt: this.now(), updatedBy: repo.userId })
        .where(
          inArray(
            reFloors.id,
            extra.map((f) => f.id),
          ),
        );
    }
  }

  /**
   * Bulk "add units" for a building: one unit per position (column) and level, coded `A-5`.
   * Codes that exist already are skipped. Returns how many were created.
   */
  async generateUnits(repo: RepoContext, buildingId: string, input: GenerateUnitsInput) {
    const [b] = await repo.tx
      .select()
      .from(reBuildings)
      .where(
        and(
          eq(reBuildings.id, buildingId),
          eq(reBuildings.companyId, companyOf(repo)),
          isNull(reBuildings.deletedAt),
        ),
      );
    if (!b) throw notFound('Building');
    await this.project(repo, b.projectId);
    const floors = await repo.tx
      .select({ id: reFloors.id, level: reFloors.level })
      .from(reFloors)
      .where(and(eq(reFloors.buildingId, buildingId), isNull(reFloors.deletedAt)));
    const levels = floors.filter((f) => f.level >= input.fromLevel && f.level <= input.toLevel);
    if (!levels.length)
      throw rule('no_floors', 'The building has no floors in that range', 'fromLevel');
    const existing = new Set(
      (
        await repo.tx
          .select({ code: reUnits.code })
          .from(reUnits)
          .where(and(eq(reUnits.projectId, b.projectId), isNull(reUnits.deletedAt)))
      ).map((u) => u.code.toLowerCase()),
    );
    const rows = [];
    for (const f of levels) {
      for (const pos of input.positions) {
        const code = unitCode(pos, f.level);
        if (existing.has(code.toLowerCase())) continue;
        existing.add(code.toLowerCase());
        rows.push({
          ...this.stamp(repo),
          projectId: b.projectId,
          buildingId,
          floorId: f.id,
          code,
          position: pos,
          unitType: input.unitType,
          sizeSft: input.sizeSft ?? null,
          bedrooms: input.bedrooms ?? null,
          facing: input.facingByPosition?.[pos] ?? null,
        });
      }
    }
    for (let i = 0; i < rows.length; i += 500)
      await repo.tx.insert(reUnits).values(rows.slice(i, i + 500));
    if (rows.length) {
      await this.repriceProject(repo, b.projectId, { ids: rows.map((r) => r.id) });
      await this.refreshProjectTotals(repo, b.projectId);
      await this.audit(repo, 'create', 're.unit', buildingId, {
        generated: rows.length,
        building: b.code,
        positions: input.positions,
        levels: [input.fromLevel, input.toLevel],
      });
    }
    return { created: rows.length, skipped: levels.length * input.positions.length - rows.length };
  }

  // ---------------------------------------------------------------- pricing (P5-03)

  private async priceInputs(repo: RepoContext, projectId: string, date: string) {
    const lists = await repo.tx
      .select({
        id: rePriceLists.id,
        name: rePriceLists.name,
        effectiveFrom: rePriceLists.effectiveFrom,
        active: rePriceLists.active,
      })
      .from(rePriceLists)
      .where(and(eq(rePriceLists.projectId, projectId), isNull(rePriceLists.deletedAt)));
    const list = listInForce(lists, date);
    return { list, ...(await this.listRows(repo, list?.id ?? null)) };
  }

  private async listRows(repo: RepoContext, listId: string | null) {
    if (!listId) return { rates: [] as PriceRate[], rules: [] as PriceRule[] };
    const rates = await repo.tx
      .select({
        id: rePriceListRates.id,
        buildingId: rePriceListRates.buildingId,
        floorFrom: rePriceListRates.floorFrom,
        floorTo: rePriceListRates.floorTo,
        unitType: rePriceListRates.unitType,
        facing: rePriceListRates.facing,
        ratePerSft: rePriceListRates.ratePerSft,
      })
      .from(rePriceListRates)
      .where(and(eq(rePriceListRates.priceListId, listId), isNull(rePriceListRates.deletedAt)))
      .orderBy(asc(rePriceListRates.createdAt), asc(rePriceListRates.id));
    const rules = (await repo.tx
      .select({
        id: rePriceRules.id,
        ruleType: rePriceRules.ruleType,
        label: rePriceRules.label,
        floorFrom: rePriceRules.floorFrom,
        floorTo: rePriceRules.floorTo,
        facing: rePriceRules.facing,
        unitType: rePriceRules.unitType,
        viewNote: rePriceRules.viewNote,
        basis: rePriceRules.basis,
        value: rePriceRules.value,
      })
      .from(rePriceRules)
      .where(and(eq(rePriceRules.priceListId, listId), isNull(rePriceRules.deletedAt)))
      .orderBy(asc(rePriceRules.createdAt), asc(rePriceRules.id))) as PriceRule[];
    return { rates, rules };
  }

  private priceUnitQuery(repo: RepoContext) {
    return repo.tx
      .select({
        id: reUnits.id,
        projectId: reUnits.projectId,
        buildingId: reUnits.buildingId,
        level: reFloors.level,
        unitType: reUnits.unitType,
        facing: reUnits.facing,
        viewNote: reUnits.viewNote,
        corner: reUnits.corner,
        sizeSft: reUnits.sizeSft,
        sizeKatha: reUnits.sizeKatha,
        ownership: reUnits.ownership,
        status: reUnits.status,
        baseRatePerSft: reUnits.baseRatePerSft,
        basePrice: reUnits.basePrice,
        parkingIncluded: reUnits.parkingIncluded,
        parkingPrice: reUnits.parkingPrice,
        utilityCharge: reUnits.utilityCharge,
        otherCharges: reUnits.otherCharges,
      })
      .from(reUnits)
      .leftJoin(reFloors, eq(reFloors.id, reUnits.floorId));
  }

  /** A unit's price on a date (default today in Dhaka), with the breakdown. */
  async priceOf(repo: RepoContext, unitId: string, date?: string): Promise<UnitPrice> {
    const [u] = await this.priceUnitQuery(repo).where(
      and(
        eq(reUnits.id, unitId),
        eq(reUnits.companyId, companyOf(repo)),
        isNull(reUnits.deletedAt),
      ),
    );
    if (!u) throw notFound('Unit');
    await this.project(repo, u.projectId);
    const on = date ?? todayIn(DHAKA);
    const { list, rates, rules } = await this.priceInputs(repo, u.projectId, on);
    return { unitId, date: on, ...computePrice(u, list, rates, rules) };
  }

  /**
   * Stores the price in force today on the project's units (all, or `ids`): base rate, base price
   * and total. Only units still on offer are repriced — held, booked, sold units keep the price
   * their customer saw, and landowner units aren't for sale.
   */
  async repriceProject(
    repo: RepoContext,
    projectId: string,
    options: { ids?: string[]; listId?: string } = {},
  ) {
    const on = todayIn(DHAKA);
    const inForce = await this.priceInputs(repo, projectId, on);
    const { list, rates, rules } = options.listId
      ? await this.listForApply(repo, options.listId)
      : inForce;
    const units = await this.priceUnitQuery(repo).where(
      and(
        eq(reUnits.projectId, projectId),
        isNull(reUnits.deletedAt),
        ...(options.ids ? [inArray(reUnits.id, options.ids)] : []),
      ),
    );
    let updated = 0;
    let skipped = 0;
    for (const u of units) {
      if (u.status !== 'available' || u.ownership !== 'developer') {
        skipped++;
        continue;
      }
      const p = computePrice(u, list, rates, rules);
      const base = new Decimal(p.base).plus(p.premiumTotal).toFixed(2);
      await repo.tx
        .update(reUnits)
        .set({
          ...(p.rateSource === 'price_list' ? { baseRatePerSft: p.ratePerSft } : {}),
          basePrice: base,
          totalPrice: p.total,
          updatedAt: this.now(),
          updatedBy: repo.userId,
        })
        .where(eq(reUnits.id, u.id));
      updated++;
    }
    return { updated, skipped };
  }

  private async listForApply(repo: RepoContext, listId: string) {
    const [l] = await repo.tx
      .select({
        id: rePriceLists.id,
        name: rePriceLists.name,
        effectiveFrom: rePriceLists.effectiveFrom,
        active: rePriceLists.active,
      })
      .from(rePriceLists)
      .where(and(eq(rePriceLists.id, listId), isNull(rePriceLists.deletedAt)));
    if (!l) throw notFound('Price list');
    return { list: l, ...(await this.listRows(repo, l.id)) };
  }

  /** "Apply to units" of a price list (`re.price_list.update`): reprices the project's units. */
  async applyPriceList(repo: RepoContext, listId: string) {
    const [l] = await repo.tx
      .select({
        projectId: rePriceLists.projectId,
        name: rePriceLists.name,
        active: rePriceLists.active,
      })
      .from(rePriceLists)
      .where(
        and(
          eq(rePriceLists.id, listId),
          eq(rePriceLists.companyId, companyOf(repo)),
          isNull(rePriceLists.deletedAt),
        ),
      );
    if (!l) throw notFound('Price list');
    await this.project(repo, l.projectId);
    if (!l.active) throw rule('price_list_inactive', 'Activate the price list first', 'active');
    const out = await this.repriceProject(repo, l.projectId, { listId });
    await this.audit(repo, 'update', 're.price_list', listId, { applied: out, name: l.name });
    return out;
  }

  // ---------------------------------------------------------------- holds (P5-06)

  private async holdSettings(tenantId: string) {
    const values = (await this.deps.settings?.(tenantId)) ?? {};
    const max = settingHours(values[HOLD_MAX_HOURS_SETTING], DEFAULT_HOLD_MAX_HOURS);
    return {
      hours: Math.min(settingHours(values[HOLD_HOURS_SETTING], DEFAULT_HOLD_HOURS), max),
      max,
    };
  }

  private holdOut(row: typeof reHolds.$inferSelect, unitCodeValue: string): Hold {
    return {
      id: row.id,
      unitId: row.unitId,
      unitCode: unitCodeValue,
      partyId: row.partyId,
      customerName: row.customerName,
      phone: row.phone,
      heldAt: row.heldAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      holdMoney: new Decimal(row.holdMoney).toFixed(2),
      status: row.status as Hold['status'],
      note: row.note,
    };
  }

  /**
   * Holds an available unit for a customer (`re.hold.create`). Concurrency-safe: the unit row is
   * locked, so of two simultaneous holds one wins and the other gets 409 UNIT_NOT_AVAILABLE; the
   * partial unique index on active holds is the last line of defence.
   */
  async hold(repo: RepoContext, input: CreateHoldRequest) {
    const [u] = await repo.tx
      .select({ id: reUnits.id, code: reUnits.code, projectId: reUnits.projectId })
      .from(reUnits)
      .where(
        and(
          eq(reUnits.id, input.unitId),
          eq(reUnits.companyId, companyOf(repo)),
          isNull(reUnits.deletedAt),
        ),
      );
    if (!u) throw notFound('Unit');
    await this.project(repo, u.projectId);
    const settings = await this.holdSettings(repo.tenantId);
    if (input.hours !== undefined && input.hours > settings.max)
      throw new AppError('VALIDATION_FAILED', `A hold lasts at most ${settings.max} hours`, {
        details: [{ path: 'hours', code: 'too_big', message: `At most ${settings.max} hours` }],
      });
    const name = input.customerName?.trim() || null;
    if (!input.partyId && !name)
      throw new AppError('VALIDATION_FAILED', 'Choose a customer or type a name', {
        details: [{ path: 'customerName', code: 'required', message: 'Required' }],
      });
    const holdId = newId();
    // Locks the unit and checks it is available (409 for the loser of a race).
    const status = await this.changeStatus(repo, u.id, 'held', {
      sourceEntity: 're.hold',
      sourceId: holdId,
      expectVersion: input.version,
    });
    const now = this.now();
    const hours = holdHours(input.hours, settings.hours, settings.max);
    const customerName = name ?? (await this.partyName(repo, input.partyId!));
    const [row] = await repo.tx
      .insert(reHolds)
      .values({
        ...this.stamp(repo),
        id: holdId,
        unitId: u.id,
        projectId: u.projectId,
        partyId: input.partyId ?? null,
        customerName,
        phone: input.phone ?? null,
        heldBy: repo.userId,
        heldAt: now,
        expiresAt: holdExpiry(now, hours),
        holdMoney: input.holdMoney ?? '0',
        note: input.note ?? null,
      })
      .returning();
    await this.audit(repo, 'create', 're.hold', holdId, {
      unit: u.code,
      customerName,
      hours,
      expiresAt: row!.expiresAt.toISOString(),
    });
    return { hold: this.holdOut(row!, u.code), unitVersion: status.version };
  }

  private async partyName(repo: RepoContext, partyId: string): Promise<string> {
    const rows = await repo.tx.execute<{ name: string }>(
      sql`select name from parties where id = ${partyId} and deleted_at is null`,
    );
    const name = rows.rows[0]?.name;
    if (!name)
      throw new AppError('VALIDATION_FAILED', 'Customer not found', {
        details: [{ path: 'partyId', code: 'not_found', message: 'Customer not found' }],
      });
    return name;
  }

  /** Releases an active hold (`re.hold.release`): the unit is available again. */
  async release(repo: RepoContext, holdId: string, reason?: string | null) {
    const [h] = await repo.tx
      .select()
      .from(reHolds)
      .where(
        and(
          eq(reHolds.id, holdId),
          eq(reHolds.companyId, companyOf(repo)),
          isNull(reHolds.deletedAt),
        ),
      )
      .for('update');
    if (!h) throw notFound('Hold');
    await this.project(repo, h.projectId);
    if (h.status !== 'active')
      throw new AppError('INVALID_STATE', `The hold is ${h.status} already`);
    return this.endHold(repo, h, 'released', reason ?? null);
  }

  private async endHold(
    repo: RepoContext,
    h: typeof reHolds.$inferSelect,
    status: 'released' | 'expired',
    reason: string | null,
  ) {
    const now = this.now();
    await repo.tx
      .update(reHolds)
      .set({
        status,
        releasedAt: now,
        releasedBy: repo.userId,
        releaseReason: reason,
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${reHolds.version} + 1`,
      })
      .where(eq(reHolds.id, h.id));
    const [u] = await repo.tx
      .select({ status: reUnits.status, code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, h.unitId));
    const out =
      u?.status === 'held'
        ? await this.changeStatus(repo, h.unitId, 'available', {
            reason: status === 'expired' ? 'Hold expired' : reason,
            sourceEntity: 're.hold',
            sourceId: h.id,
          })
        : null;
    await this.audit(repo, 'transition', 're.hold', h.id, {
      unit: u?.code ?? null,
      to: status,
      ...(reason ? { reason } : {}),
    });
    // The salesperson hears about a customer hold that ran out (P5-17, automation).
    if (status === 'expired' && h.kind === 'customer')
      await publish(
        repo,
        holdExpired,
        {
          holdId: h.id,
          unitId: h.unitId,
          unitCode: u?.code ?? '',
          customerName: h.customerName,
          heldBy: h.heldBy,
          companyId: h.companyId,
        },
        { aggregate: 'real_estate.hold', aggregateId: h.id },
      );
    return {
      holdId: h.id,
      status,
      unitStatus: out?.status ?? u?.status ?? null,
    };
  }

  /**
   * Expired holds of the company → `expired`, their units available again (the scheduled job;
   * system context, no row scope). Rows another transaction holds are skipped and picked up on
   * the next run.
   */
  async expireHolds(repo: RepoContext, limit = 500) {
    const due = await repo.tx
      .select()
      .from(reHolds)
      .where(
        and(
          eq(reHolds.companyId, companyOf(repo)),
          eq(reHolds.status, 'active'),
          lt(reHolds.expiresAt, this.now()),
          isNull(reHolds.deletedAt),
          // A booking waiting for its discount approval keeps its unit.
          sql`not exists (select 1 from re_bookings b where b.hold_id = ${reHolds.id} and b.status = 'pending_approval')`,
        ),
      )
      .orderBy(asc(reHolds.expiresAt))
      .limit(limit)
      .for('update', { skipLocked: true });
    for (const h of due) await this.endHold(repo, h, 'expired', null);
    return { expired: due.length };
  }

  // ---------------------------------------------------------------- landowner allocations (P5-02)

  /**
   * After a landowner agreement is saved: its allocated units become landowner units, not for
   * sale; units dropped from it (or of a terminated/deleted agreement) are developer units on
   * offer again. A unit already held/booked/sold can't be allocated (422 `unit_not_available`).
   */
  async syncLandownerAllocations(repo: RepoContext, agreementId: string) {
    const [a] = await repo.tx
      .select()
      .from(reLandownerAgreements)
      .where(eq(reLandownerAgreements.id, agreementId));
    if (!a) return;
    const live = a.deletedAt === null && a.status !== 'terminated';
    const allocations = live
      ? await repo.tx
          .select({ unitId: reLandownerAllocations.unitId })
          .from(reLandownerAllocations)
          .where(
            and(
              eq(reLandownerAllocations.agreementId, agreementId),
              isNull(reLandownerAllocations.deletedAt),
            ),
          )
      : [];
    const wanted = new Set(allocations.map((x) => x.unitId));
    const current = await repo.tx
      .select({ id: reUnits.id, status: reUnits.status })
      .from(reUnits)
      .where(and(eq(reUnits.landownerAgreementId, agreementId), isNull(reUnits.deletedAt)));
    const have = new Set(current.map((u) => u.id));
    for (const u of current) {
      if (wanted.has(u.id)) continue;
      await this.changeStatus(repo, u.id, 'available', {
        reason: 'Released from the landowner agreement',
        sourceEntity: 're.landowner_agreement',
        sourceId: agreementId,
        set: { ownership: 'developer', landownerAgreementId: null },
      });
    }
    const adds = [...wanted].filter((id) => !have.has(id));
    if (!adds.length) return;
    const units = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        status: reUnits.status,
        projectId: reUnits.projectId,
        agreement: reUnits.landownerAgreementId,
      })
      .from(reUnits)
      .where(and(inArray(reUnits.id, adds), isNull(reUnits.deletedAt)));
    for (const u of units) {
      if (u.projectId !== a.projectId)
        throw rule('unit_other_project', `${u.code} belongs to another project`, 'allocations');
      if (u.status !== 'available' || (u.agreement && u.agreement !== agreementId))
        throw rule(
          'unit_not_available',
          `${u.code} is ${STATUS_LABEL[u.status as UnitStatus]} and can't be given to the landowner`,
          'allocations',
        );
      await this.changeStatus(repo, u.id, 'not_for_sale', {
        reason: 'Landowner share',
        sourceEntity: 're.landowner_agreement',
        sourceId: agreementId,
        set: { ownership: 'landowner', landownerAgreementId: agreementId },
      });
    }
  }

  // ---------------------------------------------------------------- availability grid (P5-04)

  /** Projects the user's row scope reaches, for the project picker. */
  async projects(repo: RepoContext) {
    const rows = await repo.tx
      .select({
        id: reProjects.id,
        code: reProjects.code,
        name: reProjects.name,
        nameBn: reProjects.nameBn,
        projectType: reProjects.projectType,
        status: reProjects.status,
      })
      .from(reProjects)
      .where(
        and(
          eq(reProjects.companyId, companyOf(repo)),
          isNull(reProjects.deletedAt),
          ne(reProjects.status, 'closed'),
          this.projectScope(repo, reProjects.id),
        ),
      )
      .orderBy(asc(reProjects.name));
    return { items: rows };
  }

  /**
   * One request for the whole project grid (wireframe §5): buildings with floors, units in a
   * compact shape with their active hold. Holder names only with `re.sale.read` (`showNames`).
   */
  async availability(
    repo: RepoContext,
    projectId: string,
    options: { showNames: boolean },
  ): Promise<AvailabilityResponse> {
    const p = await this.project(repo, projectId);
    const buildings = await repo.tx
      .select({ id: reBuildings.id, code: reBuildings.code, name: reBuildings.name })
      .from(reBuildings)
      .where(and(eq(reBuildings.projectId, projectId), isNull(reBuildings.deletedAt)))
      .orderBy(asc(reBuildings.sortOrder), asc(reBuildings.code));
    const floors = await repo.tx
      .select({
        id: reFloors.id,
        buildingId: reFloors.buildingId,
        level: reFloors.level,
        label: reFloors.label,
      })
      .from(reFloors)
      .where(and(eq(reFloors.projectId, projectId), isNull(reFloors.deletedAt)))
      .orderBy(asc(reFloors.level));
    const units = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        buildingId: reUnits.buildingId,
        floorId: reUnits.floorId,
        level: reFloors.level,
        position: reUnits.position,
        unitType: reUnits.unitType,
        sizeSft: reUnits.sizeSft,
        sizeKatha: reUnits.sizeKatha,
        bedrooms: reUnits.bedrooms,
        facing: reUnits.facing,
        view: reUnits.viewNote,
        corner: reUnits.corner,
        ownership: reUnits.ownership,
        status: reUnits.status,
        total: reUnits.totalPrice,
        version: reUnits.version,
        blockReason: reUnits.blockReason,
        holdId: reHolds.id,
        holdExpiresAt: reHolds.expiresAt,
        holderName: reHolds.customerName,
        holdKind: reHolds.kind,
        holdBookingId: reHolds.bookingId,
      })
      .from(reUnits)
      .leftJoin(reFloors, eq(reFloors.id, reUnits.floorId))
      .leftJoin(
        reHolds,
        and(
          eq(reHolds.unitId, reUnits.id),
          eq(reHolds.status, 'active'),
          isNull(reHolds.deletedAt),
        ),
      )
      .where(and(eq(reUnits.projectId, projectId), isNull(reUnits.deletedAt)))
      .orderBy(asc(reUnits.code));
    const settings = await this.holdSettings(repo.tenantId);
    return {
      project: {
        id: p.id,
        code: p.code,
        name: p.name,
        nameBn: p.nameBn,
        projectType: p.projectType,
        status: p.status,
      },
      buildings: buildings.map((b) => ({
        ...b,
        floors: floors
          .filter((f) => f.buildingId === b.id)
          .map((f) => ({ id: f.id, level: f.level, label: f.label })),
      })),
      units: units.map((u): AvailabilityUnit => ({
        id: u.id,
        code: u.code,
        buildingId: u.buildingId,
        floorId: u.floorId,
        level: u.level,
        position: u.position,
        unitType: u.unitType as UnitType,
        sizeSft: u.sizeSft,
        sizeKatha: u.sizeKatha,
        bedrooms: u.bedrooms,
        facing: u.facing,
        view: u.view,
        corner: u.corner,
        ownership: u.ownership as AvailabilityUnit['ownership'],
        status: u.status as UnitStatus,
        total: new Decimal(u.total).toFixed(2),
        version: u.version,
        blockReason: u.blockReason,
        hold: u.holdId
          ? {
              id: u.holdId,
              expiresAt: u.holdExpiresAt!.toISOString(),
              holderName: options.showNames ? u.holderName : null,
              draft: u.holdKind === 'draft',
              bookingId: u.holdBookingId,
            }
          : null,
      })),
      holdHours: settings.hours,
      holdMaxHours: settings.max,
      updatedAt: this.now().toISOString(),
    };
  }
}
