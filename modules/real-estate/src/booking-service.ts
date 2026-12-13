// Bookings, applicants, payment plans and schedules (08-MODULES/real-estate.md §2.6, §3.2–§3.4;
// wireframe re-booking-wizard.md; P5-07, P5-08). A booking starts as a draft that holds its unit
// (hold of kind `draft`); the wizard saves it step by step. Confirming is the `confirm`
// transition of workflow `booking`: a discount above the setting, or a hand-edited schedule,
// waits in `pending_approval` for a holder of `re.booking.approve` (the unit stays held); on
// confirmation the unit is booked, the booking gets its number and its schedule rows. The unit's
// status changes only through `RealEstateService.changeStatus`.
import {
  AppError,
  type BookingDetail,
  type BookingIssue,
  type CreateApplicantRequest,
  type CreateBookingRequest,
  Decimal,
  type RescheduleRequest,
  type ScheduleLine,
  todayIn,
  type UnitPrice,
  type UnitStatus,
  type UnitType,
  type UpdateBookingRequest,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import type { RepoContext, Transaction } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

import { bookingCancelled, bookingConfirmed } from './events.js';
import {
  checkSchedule,
  discountAmount,
  dueStatus,
  generateSchedule,
  holdExpiry,
  isExtraDue,
  isVatDue,
  type PlanDef,
  PlanError,
  type PlanFrequency,
  type PlanItem,
  type ScheduleLine as PlanLine,
  vatDuePlan,
} from './rules.js';
import {
  coreParties,
  reApplicantProfiles,
  reBookingApplicants,
  reBookingNominees,
  reBookings,
  reCollectionAllocations,
  reCollections,
  reFloors,
  reHolds,
  rePaymentPlanItems,
  rePaymentPlans,
  reProjectMilestones,
  reSales,
  reScheduleRevisions,
  reSchedules,
  reUnits,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const DISCOUNT_APPROVAL_SETTING = 'real_estate.discount_approval_above';
export const CUSTOM_SCHEDULE_APPROVAL_SETTING = 'real_estate.custom_schedule_needs_approval';
export const DEFAULT_DISCOUNT_APPROVAL_ABOVE = '100000';
export const BOOKING_DOC_TYPE = 're.booking';
export const BOOKING_ENTITY = 'real_estate.booking';

/** Issues document numbers (erp-api's number series service; same shape accounting uses). */
export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

/**
 * BD compliance's property VAT (P8-01, structural): the VAT % a unit sale carries on top of its
 * price by kind, size and district, or null when the company doesn't charge it.
 */
export interface PropertyVatPort {
  propertyVat(
    repo: RepoContext,
    input: { unitType: string; sizeSft: string | null; district: string | null; date: string },
  ): Promise<{ code: string; pct: string } | null>;
}

export interface BookingDeps {
  numbering: NumberIssuer;
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** Amount in words (core-print, server side). */
  amountInWords?: (amount: string, locale: 'en' | 'bn') => string;
  now?: () => Date;
}

/** What a workflow service hook gets (structural; erp-api's `TransitionHookContext`). */
export interface TransitionHookContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
}

type Booking = typeof reBookings.$inferSelect;
type StoredRow = {
  dueType: PlanLine['dueType'];
  label: string | null;
  dueDate: string | null;
  milestoneKey: string | null;
  amount: string;
};

const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);
const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};
const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback);
const moneySetting = (v: unknown, fallback: string) => {
  const s = typeof v === 'number' || typeof v === 'string' ? String(v) : '';
  return /^\d+(\.\d+)?$/.test(s) ? s : fallback;
};

export class BookingService {
  private readonly now: () => Date;
  /** Same-transaction listeners (commissions, P5-13): after a confirm / a cancel. */
  private readonly confirmed: ((repo: RepoContext, bookingId: string) => Promise<void>)[] = [];
  private readonly cancelled: ((repo: RepoContext, bookingId: string) => Promise<void>)[] = [];

  onConfirmed(fn: (repo: RepoContext, bookingId: string) => Promise<void>) {
    this.confirmed.push(fn);
  }

  onCancelled(fn: (repo: RepoContext, bookingId: string) => Promise<void>) {
    this.cancelled.push(fn);
  }

  constructor(
    private readonly re: RealEstateService,
    private readonly deps: BookingDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  private vat: PropertyVatPort | null = null;

  /** Property VAT on top of the price (BD compliance, P8-01). */
  useVat(port: PropertyVatPort) {
    this.vat = port;
  }

  /** The VAT a booking's unit carries on `date` (null: none or no BD compliance). */
  async vatQuote(repo: RepoContext, b: { unitId: string; projectId: string }, date: string) {
    if (!this.vat) return null;
    const [unit] = await repo.tx
      .select({ unitType: reUnits.unitType, sizeSft: reUnits.sizeSft })
      .from(reUnits)
      .where(eq(reUnits.id, b.unitId));
    if (!unit) return null;
    const project = await this.re.project(repo, b.projectId);
    return this.vat.propertyVat(repo, {
      unitType: unit.unitType,
      sizeSft: unit.sizeSft,
      district: project.district,
      date,
    });
  }

  /** The detail's VAT: the rate fixed when confirmed, else today's quote while still open. */
  private async vatOf(
    repo: RepoContext,
    b: {
      unitId: string;
      projectId: string;
      amount: string;
      vatPct: string | null;
      vatCode: string | null;
    },
    open: boolean,
  ) {
    const rate = open
      ? await this.vatQuote(repo, b, todayIn(DHAKA))
      : b.vatPct
        ? { pct: b.vatPct, code: b.vatCode }
        : null;
    if (!rate) return null;
    return {
      pct: new Decimal(rate.pct).toString(),
      code: rate.code,
      amount: new Decimal(b.amount)
        .times(rate.pct)
        .div(100)
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        .toFixed(2),
    };
  }

  /**
   * Keeps the booking's VAT dues in step with its price dues at the rate it was confirmed at
   * (one per price due, same date or milestone; paid VAT is never taken back).
   */
  async syncVat(repo: RepoContext, bookingId: string) {
    const [b] = await repo.tx
      .select({ vatPct: reBookings.vatPct, projectId: reBookings.projectId })
      .from(reBookings)
      .where(eq(reBookings.id, bookingId));
    if (!b) return;
    const rows = await repo.tx
      .select()
      .from(reSchedules)
      .where(and(eq(reSchedules.bookingId, bookingId), isNull(reSchedules.deletedAt)))
      .orderBy(asc(reSchedules.seq))
      .for('update');
    const plan = vatDuePlan(rows, b.vatPct);
    const now = this.now();
    if (plan.remove.length)
      await repo.tx
        .update(reSchedules)
        .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
        .where(inArray(reSchedules.id, plan.remove));
    for (const u of plan.update)
      await repo.tx
        .update(reSchedules)
        .set({
          amount: u.amount,
          dueDate: u.dueDate,
          milestoneKey: u.milestoneKey,
          status: u.status,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(reSchedules.id, u.id));
    if (plan.insert.length) {
      const byId = new Map(rows.map((r) => [r.id, r]));
      let seq = rows.reduce((max, r) => Math.max(max, r.seq), 0);
      await repo.tx.insert(reSchedules).values(
        plan.insert.map((v) => ({
          ...this.re.stamp(repo),
          bookingId,
          saleId: byId.get(v.vatFor)?.saleId ?? null,
          projectId: b.projectId,
          seq: ++seq,
          dueType: 'vat',
          partNo: v.partNo ?? 1,
          partCount: v.partCount ?? 1,
          label: v.label,
          dueDate: v.dueDate,
          milestoneKey: v.milestoneKey,
          amount: v.amount,
          vatFor: v.vatFor,
        })),
      );
    }
    // VAT dues come after the other dues, in their price dues' order (a reschedule renumbers the
    // price dues; on the same date the price is allocated before its VAT).
    const live = await repo.tx
      .select({
        id: reSchedules.id,
        seq: reSchedules.seq,
        dueType: reSchedules.dueType,
        vatFor: reSchedules.vatFor,
      })
      .from(reSchedules)
      .where(and(eq(reSchedules.bookingId, bookingId), isNull(reSchedules.deletedAt)));
    const seqOf = new Map(live.map((r) => [r.id, r.seq]));
    const others = live.filter((r) => !isVatDue(r));
    const vatRows = live
      .filter((r) => isVatDue(r))
      .sort((a, c) => (seqOf.get(a.vatFor ?? '') ?? a.seq) - (seqOf.get(c.vatFor ?? '') ?? c.seq));
    let next = others.reduce((max, r) => Math.max(max, r.seq), 0);
    const firstVat = Math.min(...vatRows.map((r) => r.seq));
    if (vatRows.length && firstVat <= next)
      for (const r of vatRows)
        await repo.tx.update(reSchedules).set({ seq: ++next }).where(eq(reSchedules.id, r.id));
  }

  private async approvalSettings(tenantId: string) {
    const v = (await this.deps.settings?.(tenantId)) ?? {};
    return {
      discountAbove: moneySetting(v[DISCOUNT_APPROVAL_SETTING], DEFAULT_DISCOUNT_APPROVAL_ABOVE),
      customNeedsApproval: bool(v[CUSTOM_SCHEDULE_APPROVAL_SETTING], true),
    };
  }

  // ---------------------------------------------------------------- payment plans

  /** Active plans offered for a project: its own and the company-wide ones. */
  async plans(repo: RepoContext, projectId: string | null) {
    const rows = await repo.tx
      .select({
        id: rePaymentPlans.id,
        code: rePaymentPlans.code,
        name: rePaymentPlans.name,
        nameBn: rePaymentPlans.nameBn,
        projectId: rePaymentPlans.projectId,
      })
      .from(rePaymentPlans)
      .where(
        and(
          eq(rePaymentPlans.companyId, companyOf(repo)),
          eq(rePaymentPlans.active, true),
          isNull(rePaymentPlans.deletedAt),
          projectId
            ? sql`(${rePaymentPlans.projectId} is null or ${rePaymentPlans.projectId} = ${projectId})`
            : sql`true`,
        ),
      )
      .orderBy(asc(rePaymentPlans.code));
    return { items: rows };
  }

  async planDef(repo: RepoContext, planId: string): Promise<PlanDef> {
    const [p] = await repo.tx
      .select()
      .from(rePaymentPlans)
      .where(and(eq(rePaymentPlans.id, planId), isNull(rePaymentPlans.deletedAt)));
    if (!p) throw notFound('Payment plan');
    const items = await repo.tx
      .select()
      .from(rePaymentPlanItems)
      .where(and(eq(rePaymentPlanItems.planId, planId), isNull(rePaymentPlanItems.deletedAt)))
      .orderBy(asc(rePaymentPlanItems.seq), asc(rePaymentPlanItems.createdAt));
    return {
      rounding: p.rounding as PlanDef['rounding'],
      remainderTo: p.remainderTo as PlanDef['remainderTo'],
      items: items.map((i): PlanItem => ({
        itemType: i.itemType as PlanItem['itemType'],
        basis: i.basis as PlanItem['basis'],
        value: i.value,
        count: i.count,
        frequency: (i.frequency ?? null) as PlanFrequency | null,
        offsetDays: i.offsetDays,
        milestoneKey: i.milestoneKey,
        chargeKey: i.chargeKey,
        label: i.label,
      })),
    };
  }

  /** Plan checks on save (entity hook): its lines must make a schedule for a sample price. */
  checkPlan(def: PlanDef) {
    try {
      generateSchedule(def, {
        total: '10000000',
        bookingDate: '2026-01-01',
        charges: { parking: '0', utility: '0', other: '0' },
      });
    } catch (e) {
      if (e instanceof PlanError)
        throw new AppError('VALIDATION_FAILED', e.message, {
          details: [{ path: 'items', code: e.code, message: e.message }],
        });
      throw e;
    }
  }

  // ---------------------------------------------------------------- drafts

  async booking(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(reBookings)
      .where(
        and(
          eq(reBookings.id, id),
          eq(reBookings.companyId, companyOf(repo)),
          isNull(reBookings.deletedAt),
        ),
      );
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw notFound('Booking');
    await this.re.project(repo, b.projectId); // project row scope
    return b;
  }

  /**
   * Starts a booking for a unit (`re.booking.create`): an available unit gets a draft hold; a
   * unit already held for a customer is taken over (the customer becomes the applicant). A
   * draft already open for the unit is returned instead of a second one.
   */
  async createDraft(repo: RepoContext, input: CreateBookingRequest) {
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
    await this.re.project(repo, u.projectId);
    // Serializes drafts of one unit: the loser of a race finds the winner's draft below.
    await repo.tx.execute(sql`select 1 from re_units where id = ${u.id} for update`);
    const [open] = await repo.tx
      .select({ id: reBookings.id })
      .from(reBookings)
      .where(
        and(
          eq(reBookings.unitId, u.id),
          inArray(reBookings.status, ['draft', 'pending_approval']),
          isNull(reBookings.deletedAt),
        ),
      );
    if (open) return { id: open.id, resumed: true };

    const id = crypto.randomUUID();
    const [hold] = await repo.tx
      .select()
      .from(reHolds)
      .where(and(eq(reHolds.unitId, u.id), eq(reHolds.status, 'active'), isNull(reHolds.deletedAt)))
      .for('update');
    // Someone else's draft got there first (a race lost on the lock): open theirs.
    if (hold?.kind === 'draft' && hold.bookingId) return { id: hold.bookingId, resumed: true };
    let holdId: string;
    let partyId = input.partyId ?? null;
    let leadId = input.leadId ?? null;
    if (hold) {
      // The customer's hold becomes the booking's.
      await repo.tx.update(reHolds).set({ bookingId: id }).where(eq(reHolds.id, hold.id));
      holdId = hold.id;
      partyId ??= hold.partyId;
      leadId ??= hold.leadId;
    } else {
      holdId = await this.draftHold(repo, u, id, input.version);
    }
    const price = await this.re.priceOf(repo, u.id);
    const plans = await this.plans(repo, u.projectId);
    const plan = plans.items.find((p) => p.projectId === u.projectId) ?? plans.items[0];
    await repo.tx.insert(reBookings).values({
      ...this.re.stamp(repo),
      id,
      projectId: u.projectId,
      unitId: u.id,
      bookingDate: todayIn(DHAKA),
      partyId,
      leadId,
      holdId,
      salespersonId: repo.userId,
      priceListId: price.priceList?.id ?? null,
      priceSnapshot: price,
      unitPrice: price.total,
      amount: price.total,
      planId: plan?.id ?? null,
    });
    if (partyId) {
      await repo.tx.insert(reBookingApplicants).values({
        ...this.re.stamp(repo),
        bookingId: id,
        partyId,
        role: 'primary',
        seq: 0,
      });
    }
    await this.re.audit(repo, 'create', BOOKING_ENTITY, id, { unit: u.code, holdId });
    return { id, resumed: false };
  }

  private async draftHold(
    repo: RepoContext,
    u: { id: string; code: string; projectId: string },
    bookingId: string,
    version: number | undefined,
  ) {
    const holdId = crypto.randomUUID();
    await this.re.changeStatus(repo, u.id, 'held', {
      reason: 'Booking draft',
      sourceEntity: 're.booking',
      sourceId: bookingId,
      expectVersion: version,
    });
    const now = this.now();
    const hours = await this.re.defaultHoldHours(repo.tenantId);
    await repo.tx.insert(reHolds).values({
      ...this.re.stamp(repo),
      id: holdId,
      unitId: u.id,
      projectId: u.projectId,
      customerName: 'Booking draft',
      heldBy: repo.userId,
      heldAt: now,
      expiresAt: holdExpiry(now, hours),
      kind: 'draft',
      bookingId,
    });
    await this.re.audit(repo, 'create', 're.hold', holdId, { unit: u.code, kind: 'draft' });
    return holdId;
  }

  /** Saves wizard changes of a draft (`re.booking.create`); the draft must be made ready again. */
  async update(repo: RepoContext, id: string, input: UpdateBookingRequest) {
    const b = await this.booking(repo, id, true);
    if (b.status !== 'draft')
      throw new AppError('INVALID_STATE', 'Only a draft booking can be changed');
    if (b.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'The booking was changed in another window; reload');
    const set: Partial<typeof reBookings.$inferInsert> = {};
    if (input.step !== undefined) set.step = input.step;
    if (input.bookingDate !== undefined) set.bookingDate = input.bookingDate;
    if (input.documentsMissing !== undefined) set.documentsMissing = input.documentsMissing;
    if (input.note !== undefined) set.note = input.note || null;
    if (input.agentId !== undefined) {
      if (input.agentId) {
        const [agent] = await repo.tx
          .select({ id: coreParties.id })
          .from(coreParties)
          .where(and(eq(coreParties.id, input.agentId), isNull(coreParties.deletedAt)));
        if (!agent)
          throw new AppError('VALIDATION_FAILED', 'Unknown agent', {
            details: [{ path: 'agentId', code: 'invalid', message: 'Unknown agent' }],
          });
      }
      set.agentId = input.agentId;
    }
    if (input.planId !== undefined) set.planId = input.planId;
    if (input.schedule !== undefined) {
      set.scheduleCustom = input.schedule !== null;
      set.scheduleDraft = input.schedule
        ? input.schedule.map((r): StoredRow => ({
            dueType: r.dueType,
            label: r.label ?? null,
            dueDate: r.dueDate,
            milestoneKey: r.milestoneKey ?? null,
            amount: m2(r.amount),
          }))
        : null;
    }
    let price = b.priceSnapshot as UnitPrice;
    if (input.acceptPrice) {
      price = await this.re.priceOf(repo, b.unitId);
      set.priceSnapshot = price;
      set.priceListId = price.priceList?.id ?? null;
      set.unitPrice = price.total;
    }
    const kind = input.discountKind ?? (b.discountKind as 'none' | 'amount' | 'percent');
    const value =
      input.discountValue !== undefined ? (input.discountValue ?? null) : b.discountValue;
    if (
      input.discountKind !== undefined ||
      input.discountValue !== undefined ||
      input.acceptPrice
    ) {
      set.discountKind = kind;
      set.discountValue = kind === 'none' ? null : value;
    }
    if (input.discountReason !== undefined) set.discountReason = input.discountReason || null;
    const discount = discountAmount(price.total, kind, kind === 'none' ? null : value);
    set.discountAmount = discount;
    set.amount = Decimal.max(new Decimal(price.total).minus(discount), 0).toFixed(2);

    if (input.applicants !== undefined) {
      const primaries = input.applicants.filter((a) => a.role === 'primary');
      if (input.applicants.length && primaries.length !== 1)
        throw new AppError('VALIDATION_FAILED', 'Choose one primary applicant', {
          details: [{ path: 'applicants', code: 'one_primary', message: 'One primary applicant' }],
        });
      const ids = [...new Set(input.applicants.map((a) => a.partyId))];
      if (ids.length !== input.applicants.length)
        throw new AppError('VALIDATION_FAILED', 'An applicant is listed twice', {
          details: [{ path: 'applicants', code: 'duplicate', message: 'Listed twice' }],
        });
      const found = ids.length
        ? await repo.tx
            .select({ id: coreParties.id, name: coreParties.name })
            .from(coreParties)
            .where(and(inArray(coreParties.id, ids), isNull(coreParties.deletedAt)))
        : [];
      if (found.length !== ids.length) throw notFound('Applicant');
      await repo.tx.delete(reBookingApplicants).where(eq(reBookingApplicants.bookingId, id));
      if (input.applicants.length)
        await repo.tx.insert(reBookingApplicants).values(
          input.applicants.map((a, i) => ({
            ...this.re.stamp(repo),
            bookingId: id,
            partyId: a.partyId,
            role: a.role,
            seq: i,
          })),
        );
      const primary = primaries[0]?.partyId ?? null;
      set.partyId = primary;
      if (b.holdId && primary) {
        const name = found.find((f) => f.id === primary)!.name;
        await repo.tx
          .update(reHolds)
          .set({ partyId: primary, customerName: name })
          .where(and(eq(reHolds.id, b.holdId), eq(reHolds.kind, 'draft')));
      }
    }
    if (input.nominees !== undefined) {
      await repo.tx.delete(reBookingNominees).where(eq(reBookingNominees.bookingId, id));
      if (input.nominees.length)
        await repo.tx.insert(reBookingNominees).values(
          input.nominees.map((n) => ({
            ...this.re.stamp(repo),
            bookingId: id,
            name: n.name,
            relation: n.relation,
            sharePercent: n.sharePercent,
            phone: n.phone ?? null,
            nid: n.nid ?? null,
          })),
        );
    }
    await repo.tx
      .update(reBookings)
      .set({
        ...set,
        ready: false,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${reBookings.version} + 1`,
      })
      .where(eq(reBookings.id, id));
    const changed = Object.keys(input).filter((k) => k !== 'version' && k !== 'step');
    if (changed.length)
      await this.re.audit(repo, 'update', BOOKING_ENTITY, id, { changed, step: input.step });
    return this.detail(repo, id);
  }

  /**
   * Checks the draft and marks it ready to confirm (wizard: Confirm). Problems → 422 with one
   * detail per problem (the wizard jumps to the step of the first one).
   */
  async markReady(repo: RepoContext, id: string, version: number) {
    const b = await this.booking(repo, id, true);
    if (b.status !== 'draft')
      throw new AppError('INVALID_STATE', 'Only a draft booking can be confirmed');
    if (b.version !== version)
      throw new AppError('VERSION_CONFLICT', 'The booking was changed in another window; reload');
    const d = await this.detail(repo, id);
    if (d.issues.length)
      throw new AppError('VALIDATION_FAILED', d.issues[0]!.message, {
        details: d.issues.map((i) => ({ path: i.path, code: i.code, message: i.message })),
      });
    const [p] = d.applicants.filter((a) => a.role === 'primary');
    const firstDue = d.schedule.find((r) => r.dueType === 'booking_money');
    await repo.tx
      .update(reBookings)
      .set({
        ready: true,
        partyId: p!.partyId,
        bookingMoney: firstDue?.amount ?? '0',
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${reBookings.version} + 1`,
      })
      .where(eq(reBookings.id, id));
    return this.detail(repo, id);
  }

  // ---------------------------------------------------------------- detail

  async applicants(repo: RepoContext, bookingId: string) {
    return repo.tx
      .select({
        partyId: reBookingApplicants.partyId,
        role: reBookingApplicants.role,
        code: coreParties.code,
        name: coreParties.name,
        phone: coreParties.phone,
        nid: coreParties.nid,
      })
      .from(reBookingApplicants)
      .innerJoin(coreParties, eq(coreParties.id, reBookingApplicants.partyId))
      .where(
        and(eq(reBookingApplicants.bookingId, bookingId), isNull(reBookingApplicants.deletedAt)),
      )
      .orderBy(asc(reBookingApplicants.seq));
  }

  /** The schedule a draft would get (plan or edited rows), or the error that prevents it. */
  async previewSchedule(
    repo: RepoContext,
    b: Booking,
    price: UnitPrice,
  ): Promise<{ lines: PlanLine[]; error: string | null }> {
    try {
      if (b.scheduleCustom) {
        const rows = (b.scheduleDraft as StoredRow[] | null) ?? [];
        const issues = checkSchedule(rows, b.amount);
        if (issues.length) return { lines: this.customLines(rows), error: issues[0]!.message };
        return { lines: this.customLines(rows), error: null };
      }
      if (!b.planId) return { lines: [], error: null };
      const def = await this.planDef(repo, b.planId);
      return {
        lines: generateSchedule(def, {
          total: b.amount,
          bookingDate: b.bookingDate,
          charges: { parking: price.parking, utility: price.utility, other: price.other },
        }),
        error: null,
      };
    } catch (e) {
      if (e instanceof PlanError) return { lines: [], error: e.message };
      throw e;
    }
  }

  private customLines(rows: readonly StoredRow[]): PlanLine[] {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.dueType, (counts.get(r.dueType) ?? 0) + 1);
    const seen = new Map<string, number>();
    return rows.map((r, i) => {
      const n = (seen.get(r.dueType) ?? 0) + 1;
      seen.set(r.dueType, n);
      return {
        seq: i + 1,
        dueType: r.dueType,
        partNo: n,
        partCount: counts.get(r.dueType)!,
        label: r.label,
        dueDate: r.dueDate,
        milestoneKey: r.milestoneKey,
        chargeKey: null,
        amount: m2(r.amount),
      };
    });
  }

  async detail(repo: RepoContext, id: string): Promise<BookingDetail> {
    const b = await this.booking(repo, id);
    const project = await this.re.project(repo, b.projectId);
    const [unit] = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        status: reUnits.status,
        unitType: reUnits.unitType,
        sizeSft: reUnits.sizeSft,
        facing: reUnits.facing,
        floorLabel: reFloors.label,
      })
      .from(reUnits)
      .leftJoin(reFloors, eq(reFloors.id, reUnits.floorId))
      .where(eq(reUnits.id, b.unitId));
    const [hold] = b.holdId
      ? await repo.tx
          .select({ id: reHolds.id, expiresAt: reHolds.expiresAt, status: reHolds.status })
          .from(reHolds)
          .where(eq(reHolds.id, b.holdId))
      : [];
    const applicants = await this.applicants(repo, id);
    const nominees = await repo.tx
      .select({
        name: reBookingNominees.name,
        relation: reBookingNominees.relation,
        sharePercent: reBookingNominees.sharePercent,
        phone: reBookingNominees.phone,
        nid: reBookingNominees.nid,
      })
      .from(reBookingNominees)
      .where(and(eq(reBookingNominees.bookingId, id), isNull(reBookingNominees.deletedAt)))
      .orderBy(asc(reBookingNominees.createdAt));
    const price = b.priceSnapshot as UnitPrice;
    const open = b.status === 'draft' || b.status === 'pending_approval';
    const current = b.status === 'draft' ? await this.re.priceOf(repo, b.unitId) : price;
    const priceChanged = !new Decimal(current.total).eq(price.total);
    const today = todayIn(DHAKA);
    let schedule: ScheduleLine[];
    let scheduleError: string | null = null;
    if (open || b.status === 'cancelled') {
      const preview = await this.previewSchedule(repo, b, price);
      scheduleError = preview.error;
      schedule = preview.lines.map((l) => ({
        ...l,
        id: null,
        paidAmount: '0.00',
        waivedAmount: '0.00',
        status: dueStatus({ ...l, paidAmount: '0', waivedAmount: '0' }, today),
      }));
    } else {
      schedule = await this.scheduleRows(repo, id, today);
    }
    const settings = await this.approvalSettings(repo.tenantId);
    const needsApproval =
      new Decimal(b.discountAmount).gt(settings.discountAbove) ||
      (b.scheduleCustom && settings.customNeedsApproval);
    const issues: BookingIssue[] = [];
    if (b.status === 'draft') {
      const holdActive = hold?.status === 'active';
      if (!holdActive && unit!.status !== 'available')
        issues.push({
          step: 1,
          path: 'unitId',
          code: 'unit_not_available',
          message: `${unit!.code} is ${unit!.status.replace('_', ' ')} now`,
        });
      if (!applicants.some((a) => a.role === 'primary'))
        issues.push({
          step: 2,
          path: 'applicants',
          code: 'applicant_required',
          message: 'Add the primary applicant',
        });
      if (nominees.length) {
        const share = nominees.reduce((s, n) => s.plus(n.sharePercent), new Decimal(0));
        if (!share.eq(100))
          issues.push({
            step: 2,
            path: 'nominees',
            code: 'nominee_shares',
            message: `Nominee shares add up to ${share.toString()}%, not 100%`,
          });
      }
      if (b.discountKind !== 'none') {
        if (new Decimal(b.discountAmount).gte(price.total))
          issues.push({
            step: 3,
            path: 'discountValue',
            code: 'discount_too_big',
            message: 'The discount is more than the price',
          });
        if (!b.discountReason)
          issues.push({
            step: 3,
            path: 'discountReason',
            code: 'required',
            message: 'Say why there is a discount',
          });
      }
      if (!b.planId && !b.scheduleCustom)
        issues.push({
          step: 4,
          path: 'planId',
          code: 'plan_required',
          message: 'Choose a payment plan',
        });
      else if (scheduleError)
        issues.push({
          step: 4,
          path: 'schedule',
          code: 'schedule_invalid',
          message: scheduleError,
        });
      if (priceChanged)
        issues.push({
          step: 6,
          path: 'acceptPrice',
          code: 'price_changed',
          message: 'The price list changed; accept the new price first',
        });
    }
    const pending = await repo.tx.execute<{ id: string }>(
      sql`select id from workflow_requests where entity = ${BOOKING_ENTITY} and record_id = ${id} and status = 'pending' limit 1`,
    );
    const words = this.deps.amountInWords;
    return {
      id: b.id,
      docNo: b.docNo,
      status: b.status as BookingDetail['status'],
      version: b.version,
      step: b.step,
      ready: b.ready,
      bookingDate: b.bookingDate,
      project: { id: project.id, code: project.code, name: project.name },
      unit: {
        id: unit!.id,
        code: unit!.code,
        status: unit!.status as UnitStatus,
        unitType: unit!.unitType as UnitType,
        sizeSft: unit!.sizeSft,
        floorLabel: unit!.floorLabel,
        facing: unit!.facing,
      },
      hold: hold
        ? {
            id: hold.id,
            expiresAt: hold.expiresAt.toISOString(),
            status: hold.status as 'active' | 'released' | 'expired' | 'converted',
          }
        : null,
      leadId: b.leadId,
      agent: b.agentId ? await this.partyRef(repo, b.agentId) : null,
      applicants: applicants.map((a) => ({ ...a, role: a.role as 'primary' | 'co_applicant' })),
      nominees: nominees.map((n) => ({
        ...n,
        sharePercent: new Decimal(n.sharePercent).toString(),
      })),
      price,
      priceChanged: b.status === 'draft' && priceChanged,
      currentTotal: current.total,
      discountKind: b.discountKind as BookingDetail['discountKind'],
      discountValue: b.discountValue === null ? null : new Decimal(b.discountValue).toString(),
      discountAmount: m2(b.discountAmount),
      discountReason: b.discountReason,
      amount: m2(b.amount),
      vat: await this.vatOf(repo, b, open),
      amountInWords: {
        en: words ? words(b.amount, 'en') : '',
        bn: words ? words(b.amount, 'bn') : '',
      },
      bookingMoney:
        schedule.find((r) => r.dueType === 'booking_money')?.amount ?? m2(b.bookingMoney),
      discountApprovalAbove: m2(settings.discountAbove),
      planId: b.planId,
      scheduleCustom: b.scheduleCustom,
      schedule,
      scheduleError,
      documentsMissing: b.documentsMissing,
      note: b.note,
      issues,
      needsApproval: open && needsApproval,
      approvalRequestId: pending.rows[0]?.id ?? null,
      revisions: await this.revisions(repo, id),
      cancelReason: b.cancelReason,
    };
  }

  async scheduleRows(repo: RepoContext, bookingId: string, today: string) {
    const rows = await repo.tx
      .select()
      .from(reSchedules)
      .where(and(eq(reSchedules.bookingId, bookingId), isNull(reSchedules.deletedAt)))
      .orderBy(asc(reSchedules.seq));
    return rows.map((r): ScheduleLine => ({
      id: r.id,
      seq: r.seq,
      dueType: r.dueType as ScheduleLine['dueType'],
      partNo: r.partNo,
      partCount: r.partCount,
      label: r.label,
      dueDate: r.dueDate,
      milestoneKey: r.milestoneKey,
      chargeKey: r.chargeKey,
      amount: m2(r.amount),
      paidAmount: m2(r.paidAmount),
      waivedAmount: m2(r.waivedAmount),
      status: r.status === 'cancelled' ? 'waived' : dueStatus(r, today),
    }));
  }

  async revisions(repo: RepoContext, bookingId: string) {
    const rows = await repo.tx.execute<{
      revision: number;
      kind: 'generated' | 'rescheduled' | 'milestone';
      reason: string | null;
      total: string;
      created_at: Date | string;
      by_name: string | null;
      n: number;
    }>(
      sql`select r.revision, r.kind, r.reason, r.total::text as total, r.created_at, u.full_name as by_name,
            jsonb_array_length(r.rows)::int as n
          from re_schedule_revisions r left join users u on u.id = r.created_by
          where r.booking_id = ${bookingId} order by r.revision desc`,
    );
    return rows.rows.map((r) => ({
      revision: r.revision,
      kind: r.kind,
      reason: r.reason,
      total: m2(r.total),
      at: new Date(r.created_at).toISOString(),
      byName: r.by_name,
      rows: r.n,
    }));
  }

  // ---------------------------------------------------------------- workflow hooks

  /**
   * `real_estate.booking.confirm` (after approval when one was needed): the unit is booked (its
   * hold converted), the booking numbered, its schedule rows written (revision 1).
   */
  async onConfirm(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.booking(repo, ctx.recordId, true);
    if (!b.ready) throw new AppError('INVALID_STATE', 'Check the booking first (not ready)');
    const price = b.priceSnapshot as UnitPrice;
    const preview = await this.previewSchedule(repo, b, price);
    if (preview.error || !preview.lines.length)
      throw new AppError('BUSINESS_RULE', preview.error ?? 'The booking has no schedule', {
        rule: 'schedule_invalid',
      });
    const [hold] = b.holdId
      ? await repo.tx.select().from(reHolds).where(eq(reHolds.id, b.holdId)).for('update')
      : [];
    if (hold?.status === 'active') {
      await repo.tx
        .update(reHolds)
        .set({ status: 'converted', releasedAt: this.now(), releasedBy: repo.userId })
        .where(eq(reHolds.id, hold.id));
    }
    // held → booked, or available → booked when the draft hold ran out (409 if someone else
    // took the unit meanwhile).
    await this.re.changeStatus(repo, b.unitId, 'booked', {
      reason: 'Booking confirmed',
      sourceEntity: 're.booking',
      sourceId: b.id,
    });
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: BOOKING_DOC_TYPE,
        date: b.bookingDate,
      })
    ).number;
    await this.writeSchedule(repo, b, preview.lines);
    await this.addRevision(repo, b.id, 'generated', null, b.amount, preview.lines);
    const vat = await this.vatQuote(repo, b, b.bookingDate);
    const now = this.now();
    await repo.tx
      .update(reBookings)
      .set({
        docNo,
        confirmedAt: now,
        confirmedBy: repo.userId,
        bookingMoney: preview.lines.find((l) => l.dueType === 'booking_money')?.amount ?? '0',
        vatPct: vat?.pct ?? null,
        vatCode: vat?.code ?? null,
        updatedAt: now,
      })
      .where(eq(reBookings.id, b.id));
    await this.syncVat(repo, b.id);
    await this.re.audit(repo, 'transition', BOOKING_ENTITY, b.id, {
      to: 'confirmed',
      docNo,
      amount: b.amount,
      discount: b.discountAmount,
    });
    await publish(
      repo,
      bookingConfirmed,
      {
        bookingId: b.id,
        docNo,
        unitId: b.unitId,
        projectId: b.projectId,
        partyId: b.partyId!,
        leadId: b.leadId,
        companyId: companyOf(repo),
      },
      { aggregate: BOOKING_ENTITY, aggregateId: b.id },
    );
    for (const fn of this.confirmed) await fn(repo, b.id);
  }

  private async partyRef(repo: RepoContext, id: string) {
    const [p] = await repo.tx
      .select({ id: coreParties.id, name: coreParties.name })
      .from(coreParties)
      .where(eq(coreParties.id, id));
    return p ?? null;
  }

  /** `real_estate.booking.cancel`: the unit is offered again; open dues are cancelled. */
  async onCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.booking(repo, ctx.recordId, true);
    const [paid] = await repo.tx
      .select({ id: reCollections.id })
      .from(reCollections)
      .where(
        and(
          eq(reCollections.bookingId, b.id),
          inArray(reCollections.status, ['received', 'cleared']),
          isNull(reCollections.deletedAt),
        ),
      )
      .limit(1);
    if (paid)
      throw new AppError(
        'BUSINESS_RULE',
        'Money was received on this booking: cancel its receipts first, or cancel the sale with a refund',
        { rule: 'has_collections' },
      );
    const now = this.now();
    if (b.holdId) {
      const [hold] = await repo.tx.select().from(reHolds).where(eq(reHolds.id, b.holdId));
      if (hold?.status === 'active') await this.re.release(repo, hold.id, 'Booking cancelled');
    }
    const [u] = await repo.tx
      .select({ status: reUnits.status })
      .from(reUnits)
      .where(eq(reUnits.id, b.unitId));
    if (u?.status === 'booked' && b.confirmedAt) {
      await this.re.changeStatus(repo, b.unitId, 'available', {
        reason: ctx.comment ?? 'Booking cancelled',
        sourceEntity: 're.booking',
        sourceId: b.id,
      });
    }
    await repo.tx
      .update(reSchedules)
      .set({ status: 'cancelled', updatedAt: now, updatedBy: repo.userId })
      .where(and(eq(reSchedules.bookingId, b.id), eq(reSchedules.status, 'open')));
    await repo.tx
      .update(reBookings)
      .set({ cancelledAt: now, cancelReason: ctx.comment, updatedAt: now })
      .where(eq(reBookings.id, b.id));
    await publish(
      repo,
      bookingCancelled,
      { bookingId: b.id, unitId: b.unitId, leadId: b.leadId, companyId: companyOf(repo) },
      { aggregate: BOOKING_ENTITY, aggregateId: b.id },
    );
    for (const fn of this.cancelled) await fn(repo, b.id);
  }

  // ---------------------------------------------------------------- schedules (P5-08)

  private async writeSchedule(
    repo: RepoContext,
    b: Booking,
    lines: readonly PlanLine[],
    paid: readonly {
      paidAmount: string;
      waivedAmount: string;
      lateFeeThrough?: string | null;
      lateFeeTotal?: string;
    }[] = [],
    saleId: string | null = null,
  ) {
    return repo.tx
      .insert(reSchedules)
      .values(
        lines.map((l, i) => ({
          ...this.re.stamp(repo),
          bookingId: b.id,
          saleId,
          projectId: b.projectId,
          seq: l.seq,
          dueType: l.dueType,
          partNo: l.partNo,
          partCount: l.partCount,
          label: l.label,
          dueDate: l.dueDate,
          milestoneKey: l.milestoneKey,
          chargeKey: l.chargeKey,
          amount: l.amount,
          paidAmount: paid[i]?.paidAmount ?? '0',
          waivedAmount: paid[i]?.waivedAmount ?? '0',
          lateFeeThrough: paid[i]?.lateFeeThrough ?? null,
          lateFeeTotal: paid[i]?.lateFeeTotal ?? '0',
          status:
            paid[i] && new Decimal(paid[i].paidAmount).plus(paid[i].waivedAmount).gte(l.amount)
              ? 'settled'
              : 'open',
        })),
      )
      .returning({ id: reSchedules.id });
  }

  private async addRevision(
    repo: RepoContext,
    bookingId: string,
    kind: 'generated' | 'rescheduled' | 'milestone',
    reason: string | null,
    total: string,
    rows: readonly unknown[],
  ) {
    const [last] = await repo.tx
      .select({ revision: reScheduleRevisions.revision })
      .from(reScheduleRevisions)
      .where(eq(reScheduleRevisions.bookingId, bookingId))
      .orderBy(desc(reScheduleRevisions.revision))
      .limit(1);
    await repo.tx.insert(reScheduleRevisions).values({
      ...this.re.stamp(repo),
      bookingId,
      revision: (last?.revision ?? 0) + 1,
      kind,
      reason,
      total,
      rows,
    });
  }

  /**
   * Reschedules a confirmed booking's dues (`re.schedule.reschedule`): the new dues add up to the
   * booking amount exactly, none is below what was paid on the due in its place; the old
   * schedule is kept as a revision.
   */
  async reschedule(repo: RepoContext, bookingId: string, input: RescheduleRequest) {
    const b = await this.booking(repo, bookingId, true);
    if (b.status !== 'confirmed' && b.status !== 'converted')
      throw new AppError('INVALID_STATE', 'Only a confirmed booking or a sale can be rescheduled');
    const [sale] = await repo.tx
      .select({ id: reSales.id, status: reSales.status })
      .from(reSales)
      .where(and(eq(reSales.bookingId, bookingId), isNull(reSales.deletedAt)));
    if (sale && sale.status !== 'active')
      throw new AppError('INVALID_STATE', 'This sale is closed: its schedule can’t change');
    // Late fees and charges are not part of the price: a reschedule leaves them as they are.
    const old = (
      await repo.tx
        .select()
        .from(reSchedules)
        .where(and(eq(reSchedules.bookingId, bookingId), isNull(reSchedules.deletedAt)))
        .orderBy(asc(reSchedules.seq))
    ).filter((r) => !isExtraDue(r) && !isVatDue(r) && r.status !== 'cancelled');
    const paid = input.rows.map((_, i) => ({
      paidAmount: old[i]?.paidAmount ?? '0',
      waivedAmount: old[i]?.waivedAmount ?? '0',
      lateFeeThrough: old[i]?.lateFeeThrough ?? null,
      lateFeeTotal: old[i]?.lateFeeTotal ?? '0',
    }));
    const rows: StoredRow[] = input.rows.map((r) => ({
      dueType: r.dueType,
      label: r.label ?? null,
      dueDate: r.dueDate,
      milestoneKey: r.milestoneKey ?? null,
      amount: m2(r.amount),
    }));
    const lost = old
      .slice(input.rows.length)
      .some((o) => new Decimal(o.paidAmount).plus(o.waivedAmount).gt(0));
    const issues = checkSchedule(
      rows.map((r, i) => ({ ...r, ...paid[i]! })),
      b.amount,
    );
    if (lost)
      issues.push({ path: 'rows', code: 'paid_dropped', message: 'A paid due can’t be removed' });
    if (issues.length)
      throw new AppError('VALIDATION_FAILED', issues[0]!.message, { details: issues });
    const now = this.now();
    if (old.length)
      await repo.tx
        .update(reSchedules)
        .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
        .where(
          inArray(
            reSchedules.id,
            old.map((o) => o.id),
          ),
        );
    const fresh = await this.writeSchedule(repo, b, this.customLines(rows), paid, sale?.id ?? null);
    // Receipts stay with the due in the same place (paid amounts were carried the same way).
    for (const [i, o] of old.entries()) {
      const to = fresh[i];
      if (!to) continue;
      await repo.tx
        .update(reCollectionAllocations)
        .set({ scheduleId: to.id, updatedAt: now, updatedBy: repo.userId })
        .where(eq(reCollectionAllocations.scheduleId, o.id));
      // The VAT due follows its price due (P8-01).
      await repo.tx
        .update(reSchedules)
        .set({ vatFor: to.id, updatedAt: now, updatedBy: repo.userId })
        .where(and(eq(reSchedules.vatFor, o.id), isNull(reSchedules.deletedAt)));
    }
    await this.syncVat(repo, bookingId);
    await this.addRevision(
      repo,
      bookingId,
      'rescheduled',
      input.reason,
      b.amount,
      old.map((o) => ({
        seq: o.seq,
        dueType: o.dueType,
        dueDate: o.dueDate,
        amount: o.amount,
        paidAmount: o.paidAmount,
      })),
    );
    await this.re.audit(repo, 'update', BOOKING_ENTITY, bookingId, {
      rescheduled: true,
      reason: input.reason,
      before: old.length,
      after: rows.length,
    });
    return this.detail(repo, bookingId);
  }

  /**
   * A project milestone is reached (`re.schedule.edit`): its open milestone dues of confirmed
   * bookings get the date as their due date.
   */
  async reachMilestone(repo: RepoContext, projectId: string, key: string, date: string) {
    await this.re.project(repo, projectId);
    const [ms] = await repo.tx
      .select()
      .from(reProjectMilestones)
      .where(
        and(
          eq(reProjectMilestones.projectId, projectId),
          eq(reProjectMilestones.key, key),
          isNull(reProjectMilestones.deletedAt),
        ),
      );
    if (ms)
      await repo.tx
        .update(reProjectMilestones)
        .set({ reachedOn: date, updatedAt: this.now(), updatedBy: repo.userId })
        .where(eq(reProjectMilestones.id, ms.id));
    else
      await repo.tx.insert(reProjectMilestones).values({
        ...this.re.stamp(repo),
        projectId,
        key,
        name: key,
        reachedOn: date,
      });
    const dated = await repo.tx
      .update(reSchedules)
      .set({ dueDate: date, updatedAt: this.now(), updatedBy: repo.userId })
      .where(
        and(
          eq(reSchedules.projectId, projectId),
          eq(reSchedules.milestoneKey, key),
          isNull(reSchedules.dueDate),
          eq(reSchedules.status, 'open'),
          isNull(reSchedules.deletedAt),
        ),
      )
      .returning({ bookingId: reSchedules.bookingId, seq: reSchedules.seq });
    const byBooking = new Map<string, number[]>();
    for (const d of dated)
      byBooking.set(d.bookingId, [...(byBooking.get(d.bookingId) ?? []), d.seq]);
    for (const [bookingId, seqs] of byBooking) {
      const [bk] = await repo.tx
        .select({ amount: reBookings.amount })
        .from(reBookings)
        .where(eq(reBookings.id, bookingId));
      await this.addRevision(
        repo,
        bookingId,
        'milestone',
        `${key} reached on ${date}`,
        bk!.amount,
        seqs,
      );
    }
    await this.re.audit(repo, 'update', 're.project', projectId, {
      milestone: key,
      reachedOn: date,
      dated: dated.length,
    });
    return { milestoneKey: key, date, dated: dated.length };
  }

  // ---------------------------------------------------------------- applicants

  duplicates(repo: RepoContext, q: { phone?: string; nid?: string }) {
    return this.re.coreAdmin.findParties(repo, q).then((items) => ({ items }));
  }

  /**
   * Creates an applicant: a customer party (core_admin) and the booking profile. Same phone or
   * NID as someone else → 409 DUPLICATE listing them, unless a reason is given ("Create
   * anyway"; audited).
   */
  async createApplicant(repo: RepoContext, input: CreateApplicantRequest) {
    const matches = await this.re.coreAdmin.findParties(repo, {
      phone: input.phone,
      nid: input.nid || null,
    });
    if (matches.length && !input.duplicateReason?.trim()) {
      throw new AppError('DUPLICATE', `${matches[0]!.name} has the same ${matches[0]!.matchedOn}`, {
        details: matches.map((x) => ({
          path: x.matchedOn,
          code: 'duplicate',
          message: JSON.stringify(x),
        })),
      });
    }
    const party = await this.re.coreAdmin.createParty(repo, {
      name: input.name,
      nameBn: input.nameBn ?? null,
      phone: input.phone,
      email: input.email || null,
      nid: input.nid || null,
      address: input.presentAddress ?? null,
    });
    await repo.tx.insert(reApplicantProfiles).values({
      ...this.re.stamp(repo),
      partyId: party.id,
      fatherName: input.fatherName ?? null,
      motherName: input.motherName ?? null,
      spouseName: input.spouseName ?? null,
      dateOfBirth: input.dateOfBirth ?? null,
      profession: input.profession ?? null,
      passportNo: input.passportNo ?? null,
      presentAddress: input.presentAddress ?? null,
      permanentAddress: input.permanentAddress ?? null,
      nrb: input.nrb ?? false,
    });
    await this.re.audit(repo, 'create', 'core_admin.party', party.id, {
      code: party.code,
      name: input.name,
      ...(matches.length
        ? { duplicateOf: matches.map((x) => x.code), duplicateReason: input.duplicateReason }
        : {}),
    });
    return {
      id: party.id,
      code: party.code,
      name: input.name,
      phone: input.phone,
      nid: input.nid || null,
    };
  }
}
