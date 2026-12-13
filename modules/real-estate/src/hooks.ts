// Coded hooks the generic engine calls for the real-estate entities (`/e/:entity`, P5-01..P5-03,
// P5-06). Shapes are structural: erp-api's registry accepts them as they are.
//   - real_estate.project: gets its own cost centre (core_admin) on create; can't be deleted
//     while it has buildings or units;
//   - real_estate.building: its floors follow `floors_count` / `basements` (added, or removed when
//     unused); can't be deleted while it has units;
//   - real_estate.unit: the floor belongs to the building and the building to the project; the
//     status, ownership and landowner link never change here (unit status service only); a unit
//     no longer on offer keeps its price; the stored price follows the price list in force;
//     only available or blocked units without a landowner link can be deleted;
//   - real_estate.landowner_agreement: shares add up to 100; its allocated units become
//     landowner units, not for sale (and go back on offer when dropped or terminated);
//   - real_estate.price_list: rate rows and rules point at this project's buildings;
//   - real_estate.hold: holds are made and ended only through the hold actions;
//   - real_estate.booking: written only by the booking wizard's endpoints and its workflow;
//   - real_estate.payment_plan: its lines must make a schedule (percent lines total 100%);
//   - real_estate.lease: a draft is edited here (unit in the project, end after start); the
//     status, number and billing fields move only through the lease actions; only a draft is
//     deleted; an active or ended lease keeps its terms (its note may change).
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

import type { BookingService } from './booking-service.js';
import { checkCommissionStages } from './rules.js';
import {
  reBuildings,
  reCommissionRuleStages,
  reFloors,
  reHolds,
  reLandownerAllocations,
  reLandownerParties,
  rePriceListRates,
  reUnits,
} from './schema.js';

/** Lease fields only the lease actions set (P5-15). */
const LEASE_SYSTEM_FIELDS = [
  'doc_no',
  'status',
  'activated_on',
  'invoiced_through',
  'ended_on',
  'end_reason',
];
import type { RealEstateService } from './service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
  afterDelete?(ctx: EntityHookContext): Promise<void> | void;
}

export const HOOK_KEYS = {
  project: 'real_estate.project',
  building: 'real_estate.building',
  unit: 'real_estate.unit',
  landownerAgreement: 'real_estate.landowner_agreement',
  priceList: 'real_estate.price_list',
  hold: 'real_estate.hold',
  booking: 'real_estate.booking',
  paymentPlan: 'real_estate.payment_plan',
  sale: 'real_estate.sale',
  collection: 'real_estate.collection',
  afterSale: 'real_estate.after_sale',
  commissionRule: 'real_estate.commission_rule',
  lease: 'real_estate.lease',
} as const;

const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
const rule = (code: string, message: string) =>
  new AppError('BUSINESS_RULE', message, { rule: code });
const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
/** A scalar field value as text (numbers from JSON, strings from the DB). */
const text = (v: unknown, fallback: string): string =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
const idOf = (ctx: EntityHookContext): string => String(ctx.record['id'] ?? ctx.previous?.['id']);

async function exists(query: PromiseLike<{ n: number }[]>) {
  return (await query).length > 0;
}

/** Fields only the unit status service writes. */
const SERVICE_FIELDS = ['status', 'ownership', 'landowner_agreement_id', 'block_reason'] as const;
/** What the customer was offered: fixed once the unit is held or later. */
const PRICE_FIELDS = [
  'size_sft',
  'size_katha',
  'base_rate_per_sft',
  'base_price',
  'parking_included',
  'parking_price',
  'utility_charge',
  'other_charges',
  'unit_type',
] as const;

export function realEstateHooks(
  service: RealEstateService,
  bookings?: BookingService,
): Record<string, EntityHookSet> {
  const project: EntityHookSet = {
    async afterCreate(ctx) {
      await service.ensureProjectCostCenter(ctx.repo, idOf(ctx));
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      const used =
        (await exists(
          ctx.repo.tx
            .select({ n: sql<number>`1` })
            .from(reBuildings)
            .where(and(eq(reBuildings.projectId, id), isNull(reBuildings.deletedAt)))
            .limit(1),
        )) ||
        (await exists(
          ctx.repo.tx
            .select({ n: sql<number>`1` })
            .from(reUnits)
            .where(and(eq(reUnits.projectId, id), isNull(reUnits.deletedAt)))
            .limit(1),
        ));
      if (used) throw rule('project_in_use', 'Delete the project’s buildings and units first');
    },
  };

  const building: EntityHookSet = {
    async afterCreate(ctx) {
      await service.syncFloors(ctx.repo, idOf(ctx));
    },
    async afterUpdate(ctx) {
      if (ctx.changed.some((k) => k === 'floors_count' || k === 'basements' || k === 'code'))
        await service.syncFloors(ctx.repo, idOf(ctx));
      if (ctx.changed.includes('project_id') && ctx.previous?.['project_id'] !== undefined) {
        const used = await exists(
          ctx.repo.tx
            .select({ n: sql<number>`1` })
            .from(reUnits)
            .where(and(eq(reUnits.buildingId, idOf(ctx)), isNull(reUnits.deletedAt)))
            .limit(1),
        );
        if (used)
          throw fieldError(
            'project_id',
            'in_use',
            'The building has units; it stays in its project',
          );
      }
    },
    async beforeDelete(ctx) {
      const used = await exists(
        ctx.repo.tx
          .select({ n: sql<number>`1` })
          .from(reUnits)
          .where(and(eq(reUnits.buildingId, idOf(ctx)), isNull(reUnits.deletedAt)))
          .limit(1),
      );
      if (used) throw rule('building_in_use', 'Delete or move the building’s units first');
      await ctx.repo.tx
        .update(reFloors)
        .set({ deletedAt: new Date(), updatedBy: ctx.repo.userId })
        .where(and(eq(reFloors.buildingId, idOf(ctx)), isNull(reFloors.deletedAt)));
    },
  };

  /** Building ↔ project and floor ↔ building agree; the floor's building fills the building. */
  async function placeUnit(ctx: EntityHookContext) {
    const projectId = str(value(ctx, 'project_id'));
    const floorId = str(value(ctx, 'floor_id'));
    let buildingId = str(value(ctx, 'building_id'));
    if (floorId) {
      const [f] = await ctx.repo.tx
        .select({ buildingId: reFloors.buildingId, projectId: reFloors.projectId })
        .from(reFloors)
        .where(and(eq(reFloors.id, floorId), isNull(reFloors.deletedAt)));
      if (!f) throw fieldError('floor_id', 'not_found', 'Floor not found');
      if (buildingId && buildingId !== f.buildingId)
        throw fieldError('floor_id', 'other_building', 'The floor is in another building');
      buildingId = f.buildingId;
      ctx.record['building_id'] = buildingId;
    }
    if (buildingId) {
      const [b] = await ctx.repo.tx
        .select({ projectId: reBuildings.projectId })
        .from(reBuildings)
        .where(and(eq(reBuildings.id, buildingId), isNull(reBuildings.deletedAt)));
      if (!b) throw fieldError('building_id', 'not_found', 'Building not found');
      if (b.projectId !== projectId)
        throw fieldError('building_id', 'other_project', 'The building is in another project');
    }
    const size = str(value(ctx, 'size_sft')) ?? str(value(ctx, 'size_katha'));
    if (!size) throw fieldError('size_sft', 'required', 'Enter the size (sft, or katha for plots)');
  }

  const unit: EntityHookSet = {
    async beforeCreate(ctx) {
      const status = str(ctx.record['status']);
      if (status && status !== 'available')
        throw fieldError('status', 'via_service', 'A new unit starts available');
      for (const k of SERVICE_FIELDS.slice(1)) delete ctx.record[k];
      await placeUnit(ctx);
    },
    async beforeUpdate(ctx) {
      for (const k of SERVICE_FIELDS) {
        if (ctx.changed.includes(k))
          throw fieldError(
            k,
            'via_service',
            'The status changes through hold, booking or block, not by editing the unit',
          );
      }
      const status = text(ctx.previous?.['status'], 'available');
      if (status !== 'available' && status !== 'blocked') {
        const fixed = [...PRICE_FIELDS, 'project_id', 'building_id', 'floor_id', 'code'].find((k) =>
          ctx.changed.includes(k),
        );
        if (fixed)
          throw fieldError(
            fixed,
            'unit_committed',
            'The unit is held, booked or sold; its price and place are fixed',
          );
      }
      if (
        ctx.changed.some((k) =>
          ['project_id', 'building_id', 'floor_id', 'size_sft', 'size_katha'].includes(k),
        )
      )
        await placeUnit(ctx);
    },
    async afterCreate(ctx) {
      const projectId = String(ctx.record['project_id']);
      await service.repriceProject(ctx.repo, projectId, { ids: [idOf(ctx)] });
      await service.refreshProjectTotals(ctx.repo, projectId);
    },
    async afterUpdate(ctx) {
      const projectId = String(value(ctx, 'project_id'));
      if (
        ctx.changed.some(
          (k) =>
            (PRICE_FIELDS as readonly string[]).includes(k) ||
            ['floor_id', 'building_id', 'facing', 'corner', 'view_note', 'project_id'].includes(k),
        )
      )
        await service.repriceProject(ctx.repo, projectId, { ids: [idOf(ctx)] });
      if (ctx.changed.includes('project_id')) {
        await service.refreshProjectTotals(ctx.repo, projectId);
        const before = str(ctx.previous?.['project_id']);
        if (before) await service.refreshProjectTotals(ctx.repo, before);
      }
    },
    beforeDelete(ctx) {
      const status = text(ctx.previous?.['status'], '');
      if (status !== 'available' && status !== 'blocked')
        throw rule('unit_committed', 'Only an available or blocked unit can be deleted');
    },
    async afterDelete(ctx) {
      const projectId = str(ctx.previous?.['project_id']);
      if (projectId) await service.refreshProjectTotals(ctx.repo, projectId);
    },
  };

  function checkShares(ctx: EntityHookContext) {
    const dev = new Decimal(text(value(ctx, 'ratio_developer'), '0'));
    const land = new Decimal(text(value(ctx, 'ratio_landowner'), '0'));
    if (!dev.plus(land).eq(100))
      throw fieldError(
        'ratio_landowner',
        'ratio_total',
        'Developer and landowner shares add up to 100',
      );
  }

  async function partiesTotal(ctx: EntityHookContext) {
    const [row] = await ctx.repo.tx
      .select({
        n: sql<number>`count(*)::int`,
        total: sql<string>`coalesce(sum(${reLandownerParties.sharePercent}), 0)::text`,
      })
      .from(reLandownerParties)
      .where(
        and(eq(reLandownerParties.agreementId, idOf(ctx)), isNull(reLandownerParties.deletedAt)),
      );
    if (row && row.n > 0 && !new Decimal(row.total).eq(100))
      throw fieldError(
        'parties',
        'share_total',
        `The landowners' shares add up to ${new Decimal(row.total).toFixed(2)}%, not 100%`,
      );
  }

  const landownerAgreement: EntityHookSet = {
    beforeCreate: checkShares,
    beforeUpdate(ctx) {
      if (ctx.changed.includes('ratio_developer') || ctx.changed.includes('ratio_landowner'))
        checkShares(ctx);
      if (ctx.changed.includes('project_id'))
        throw fieldError('project_id', 'fixed', 'An agreement stays with its project');
    },
    async afterCreate(ctx) {
      await partiesTotal(ctx);
      await service.syncLandownerAllocations(ctx.repo, idOf(ctx));
    },
    async afterUpdate(ctx) {
      await partiesTotal(ctx);
      await service.syncLandownerAllocations(ctx.repo, idOf(ctx));
    },
    async afterDelete(ctx) {
      // Allocations of a deleted agreement stop counting: units back on offer.
      await ctx.repo.tx
        .update(reLandownerAllocations)
        .set({ deletedAt: new Date(), updatedBy: ctx.repo.userId })
        .where(
          and(
            eq(reLandownerAllocations.agreementId, idOf(ctx)),
            isNull(reLandownerAllocations.deletedAt),
          ),
        );
      await service.syncLandownerAllocations(ctx.repo, idOf(ctx));
    },
  };

  async function checkRates(ctx: EntityHookContext) {
    const projectId = String(value(ctx, 'project_id'));
    const rows = await ctx.repo.tx
      .select({ projectId: reBuildings.projectId })
      .from(rePriceListRates)
      .innerJoin(reBuildings, eq(reBuildings.id, rePriceListRates.buildingId))
      .where(and(eq(rePriceListRates.priceListId, idOf(ctx)), isNull(rePriceListRates.deletedAt)));
    if (rows.some((r) => r.projectId !== projectId))
      throw fieldError('rates', 'other_project', 'A rate row names a building of another project');
  }

  const priceList: EntityHookSet = {
    afterCreate: checkRates,
    afterUpdate: checkRates,
    beforeUpdate(ctx) {
      if (ctx.changed.includes('project_id'))
        throw fieldError('project_id', 'fixed', 'A price list stays with its project');
    },
  };

  const viaActions = () =>
    rule('hold_via_actions', 'Holds are made and released from the availability grid');
  const hold: EntityHookSet = {
    beforeCreate() {
      throw viaActions();
    },
    beforeUpdate(ctx) {
      // Only the note can change here.
      if (ctx.changed.some((k) => k !== 'note')) throw viaActions();
    },
    async beforeDelete(ctx) {
      const [h] = await ctx.repo.tx
        .select({ status: reHolds.status })
        .from(reHolds)
        .where(eq(reHolds.id, idOf(ctx)));
      if (h?.status === 'active') throw viaActions();
    },
  };

  const viaWizard = () =>
    rule('booking_via_wizard', 'Bookings are made and changed in the booking wizard');
  const booking: EntityHookSet = {
    beforeCreate() {
      throw viaWizard();
    },
    beforeUpdate() {
      throw viaWizard();
    },
    beforeDelete() {
      throw viaWizard();
    },
  };

  async function checkPlan(ctx: EntityHookContext) {
    if (!bookings) return;
    bookings.checkPlan(await bookings.planDef(ctx.repo, idOf(ctx)));
  }
  const paymentPlan: EntityHookSet = { afterCreate: checkPlan, afterUpdate: checkPlan };

  // Sales come from bookings (`convert`) and receipts from Receive payment: their own endpoints.
  const viaService = (what: string) =>
    rule('via_service', `${what} are changed through their own screen, not the generic API`);
  const sale: EntityHookSet = {
    beforeCreate: () => {
      throw viaService('Sales');
    },
    beforeUpdate: () => {
      throw viaService('Sales');
    },
    beforeDelete: () => {
      throw viaService('Sales');
    },
  };
  // Commission rules (P5-13): the payout stages add up to 100%.
  async function checkRule(ctx: EntityHookContext) {
    const rows = await ctx.repo.tx
      .select()
      .from(reCommissionRuleStages)
      .where(
        and(eq(reCommissionRuleStages.ruleId, idOf(ctx)), isNull(reCommissionRuleStages.deletedAt)),
      );
    const issues = checkCommissionStages(
      rows.map((r) => ({
        trigger: r.trigger as 'booking_confirmed' | 'sale_made' | 'collection_percent',
        thresholdPercent: r.thresholdPercent,
        sharePercent: r.sharePercent,
      })),
    );
    if (issues.length)
      throw new AppError('VALIDATION_FAILED', issues[0]!.message, { details: issues });
  }
  const commissionRule: EntityHookSet = { afterCreate: checkRule, afterUpdate: checkRule };

  // Waivers, cancellations, transfers, registrations and handovers: their own endpoints.
  const afterSale: EntityHookSet = {
    beforeCreate: () => {
      throw viaService('These records');
    },
    beforeUpdate: () => {
      throw viaService('These records');
    },
    beforeDelete: () => {
      throw viaService('These records');
    },
  };
  const collection: EntityHookSet = {
    beforeCreate: () => {
      throw viaService('Money receipts');
    },
    beforeUpdate: () => {
      throw viaService('Money receipts');
    },
    beforeDelete: () => {
      throw viaService('Money receipts');
    },
  };

  // Leases (P5-15): drafts are edited in the generic form; the lease actions do the rest.
  async function checkLeaseTerms(ctx: EntityHookContext) {
    const projectId = str(value(ctx, 'project_id'));
    const unitId = str(value(ctx, 'unit_id'));
    if (unitId && projectId) {
      const [u] = await ctx.repo.tx
        .select({ projectId: reUnits.projectId })
        .from(reUnits)
        .where(and(eq(reUnits.id, unitId), isNull(reUnits.deletedAt)));
      if (!u || u.projectId !== projectId)
        throw fieldError('unit_id', 'unit_project', 'The unit is not in this project');
    }
    const start = str(value(ctx, 'start_date'));
    const end = str(value(ctx, 'end_date'));
    if (start && end && end <= start)
      throw fieldError('end_date', 'before_start', 'The lease ends after it starts');
  }
  const lease: EntityHookSet = {
    beforeCreate: async (ctx) => {
      for (const k of LEASE_SYSTEM_FIELDS) {
        if (
          k === 'status'
            ? ![undefined, null, 'draft'].includes(ctx.record[k] as string)
            : ctx.record[k] != null
        )
          throw fieldError(k, 'read_only', 'Set by the lease actions');
      }
      ctx.record['status'] = 'draft';
      await checkLeaseTerms(ctx);
    },
    beforeUpdate: async (ctx) => {
      const touched = ctx.changed.filter((k) => k !== 'cf' && !k.startsWith('cf.'));
      const system = touched.find((k) => LEASE_SYSTEM_FIELDS.includes(k));
      if (system) throw fieldError(system, 'read_only', 'Set by the lease actions');
      if (ctx.previous?.['status'] !== 'draft') {
        const term = touched.find((k) => k !== 'note');
        if (term) throw rule('lease_terms_locked', 'An active or ended lease keeps its terms');
        return;
      }
      await checkLeaseTerms(ctx);
    },
    beforeDelete: (ctx) => {
      if (ctx.previous?.['status'] !== 'draft')
        throw rule('lease_not_draft', 'Only a draft lease can be deleted');
    },
  };

  return {
    [HOOK_KEYS.project]: project,
    [HOOK_KEYS.building]: building,
    [HOOK_KEYS.unit]: unit,
    [HOOK_KEYS.landownerAgreement]: landownerAgreement,
    [HOOK_KEYS.priceList]: priceList,
    [HOOK_KEYS.hold]: hold,
    ...(bookings
      ? {
          [HOOK_KEYS.booking]: booking,
          [HOOK_KEYS.paymentPlan]: paymentPlan,
          [HOOK_KEYS.sale]: sale,
          [HOOK_KEYS.collection]: collection,
          [HOOK_KEYS.afterSale]: afterSale,
          [HOOK_KEYS.commissionRule]: commissionRule,
          [HOOK_KEYS.lease]: lease,
        }
      : {}),
  };
}
