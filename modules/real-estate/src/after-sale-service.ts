// After the sale (08-MODULES/real-estate.md §3.6–§3.10, §6; P5-11, P5-12).
// - Late fees: once a month (job `real_estate.late_fees`) each booking gets one late-fee due for
//   the previous month, worked out day by day per overdue due (`lateFeeForDue`); the income is
//   booked when the fee is paid. Waivers of late fees and charges need approval (workflow
//   `waiver`).
// - Cancellation (workflow `cancellation`, approval by `re.cancellation.approve`): what the
//   customer holds with us less forfeiture, admin fee and other deductions is refundable — Dr
//   customer advance; Cr cancellation income, Cr refund payable. Open dues are cancelled, the unit
//   is offered again (or blocked). Refunds are paid in instalments: Dr refund payable, Cr cash/bank.
// - Transfer (workflow `transfer`, approval by `re.sale.transfer`): new applicants, a transfer fee
//   due, and the customer advance moves from the old customer to the new one.
// - Registration and handover, in either order: unit registered / handed over; handover with dues
//   still open needs approval (`re.handover.approve`). Revenue is recognised on handover (or on
//   registration, setting): Dr customer advance (+ receivable for what is still unpaid), Cr sales.
//   The sale is completed when both are done.
import {
  AppError,
  type CancellationDetail,
  type CancellationPreview,
  type CancellationPreviewRequest,
  type CreateCancellationRequest,
  type CreateTransferRequest,
  type CreateWaiverRequest,
  Decimal,
  type Handover,
  HANDOVER_ITEMS,
  type PayRefundRequest,
  type Registration,
  type SaleAfter,
  toBusinessDate,
  type Transfer,
  type UpdateHandoverRequest,
  type UpdateRegistrationRequest,
  type Waiver,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import type { RepoContext } from '@nexus/db';
import type { AccountingPublic, DraftLine } from '@nexus/module-accounting';
import { and, asc, desc, eq, inArray, isNull, lte, ne, or, sql } from 'drizzle-orm';

import type { BookingService, TransitionHookContext } from './booking-service.js';
import { ADVANCE_MAPPING, type CollectionService } from './collection-service.js';
import { saleCancelled, saleTransferred } from './events.js';
import {
  addDays,
  cancellationAmounts,
  checkRefundPlan,
  endOfPreviousMonth,
  isExtraDue,
  isVatDue,
  lateFeeForDue,
  type LateFeeMethod,
  type LateFeePolicy,
} from './rules.js';
import {
  coreParties,
  reBookings,
  reCancellations,
  reCollectionAllocations,
  reCollections,
  reCommissions,
  reHandovers,
  reProjects,
  reRefunds,
  reRegistrations,
  reSaleApplicants,
  reSales,
  reSchedules,
  reTransfers,
  reUnits,
  reWaivers,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const WAIVER_ENTITY = 'real_estate.waiver';
export const CANCELLATION_ENTITY = 'real_estate.cancellation';
export const TRANSFER_ENTITY = 'real_estate.transfer';
export const REGISTRATION_ENTITY = 'real_estate.registration';
export const HANDOVER_ENTITY = 'real_estate.handover';

export const LATE_FEE_SETTINGS = {
  method: 'real_estate.late_fee_method',
  rate: 'real_estate.late_fee_rate',
  perDay: 'real_estate.late_fee_per_day',
  grace: 'real_estate.late_fee_grace_days',
  cap: 'real_estate.late_fee_cap_percent',
} as const;
export const WAIVER_APPROVAL_SETTING = 'real_estate.waiver_approval_above';
export const FORFEITURE_SETTING = 'real_estate.forfeiture_percent';
export const ADMIN_FEE_SETTING = 'real_estate.cancellation_admin_fee';
export const TRANSFER_FEE_SETTING = 'real_estate.transfer_fee';
export const REVENUE_SETTING = 'real_estate.revenue_recognition';

export interface AfterSaleDeps {
  accounting: AccountingPublic;
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};
const rule = (r: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: r,
    ...(path ? { details: [{ path, code: r, message }] } : {}),
  });
const invalid = (path: string, message: string, code = 'invalid') =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
const num = (v: unknown, fallback: string) => {
  const t = typeof v === 'number' || typeof v === 'string' ? String(v) : '';
  return /^\d+(\.\d+)?$/.test(t) ? t : fallback;
};
const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

type Checklist = { key: string; done: boolean; note?: string | null }[];

export class AfterSaleService {
  private readonly now: () => Date;
  /** Same-transaction listeners after a cancellation is carried out (commissions, P5-13). */
  private readonly cancelled: ((repo: RepoContext, bookingId: string) => Promise<void>)[] = [];

  onCancelled(fn: (repo: RepoContext, bookingId: string) => Promise<void>) {
    this.cancelled.push(fn);
  }

  constructor(
    private readonly re: RealEstateService,
    private readonly bookings: BookingService,
    private readonly collections: CollectionService,
    private readonly deps: AfterSaleDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  private async settings(tenantId: string) {
    const v = (await this.deps.settings?.(tenantId)) ?? {};
    const method = v[LATE_FEE_SETTINGS.method];
    const revenue = v[REVENUE_SETTING];
    return {
      lateFee: {
        method: (['percent_per_month', 'fixed_per_day'].includes(String(method))
          ? method
          : 'none') as LateFeeMethod,
        ratePercent: num(v[LATE_FEE_SETTINGS.rate], '2'),
        perDay: num(v[LATE_FEE_SETTINGS.perDay], '0'),
        graceDays: Number(num(v[LATE_FEE_SETTINGS.grace], '7')),
        capPercent: num(v[LATE_FEE_SETTINGS.cap], '10'),
      } satisfies LateFeePolicy,
      forfeiturePercent: num(v[FORFEITURE_SETTING], '10'),
      adminFee: num(v[ADMIN_FEE_SETTING], '0'),
      transferFee: num(v[TRANSFER_FEE_SETTING], '0'),
      revenue: (['on_registration', 'manual'].includes(String(revenue))
        ? revenue
        : 'on_handover') as 'on_handover' | 'on_registration' | 'manual',
    };
  }

  // ---------------------------------------------------------------- shared

  private async saleRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(reSales)
      .where(
        and(eq(reSales.id, id), eq(reSales.companyId, companyOf(repo)), isNull(reSales.deletedAt)),
      );
    const [s] = lock ? await q.for('update') : await q;
    if (!s) throw notFound('Sale');
    await this.re.project(repo, s.projectId);
    return s;
  }

  private async saleOfBooking(repo: RepoContext, bookingId: string) {
    const [s] = await repo.tx
      .select()
      .from(reSales)
      .where(and(eq(reSales.bookingId, bookingId), isNull(reSales.deletedAt)));
    return s ?? null;
  }

  /** What is still owed on the booking: open dues, penalties included. */
  async owed(repo: RepoContext, bookingId: string): Promise<string> {
    const [r] = await repo.tx
      .select({
        v: sql<string>`coalesce(sum(${reSchedules.amount} - ${reSchedules.paidAmount} - ${reSchedules.waivedAmount}), 0)::text`,
      })
      .from(reSchedules)
      .where(
        and(
          eq(reSchedules.bookingId, bookingId),
          eq(reSchedules.status, 'open'),
          isNull(reSchedules.deletedAt),
        ),
      );
    return m2(r?.v ?? '0');
  }

  // ---------------------------------------------------------------- late fees (P5-11)

  /**
   * Charges every booking its late fee for the months not charged yet (through the end of last
   * month): one `late_fee` due per booking dated `today`. Idempotent — a due charged through a
   * date is not charged for those days again. Returns the bookings charged.
   */
  async chargeLateFees(repo: RepoContext, today = this.today()) {
    const { lateFee } = await this.settings(repo.tenantId);
    if (lateFee.method === 'none') return { charged: 0, total: '0.00' };
    const periodEnd = endOfPreviousMonth(today);
    const rows = await repo.tx
      .select({ s: reSchedules })
      .from(reSchedules)
      .innerJoin(reBookings, eq(reBookings.id, reSchedules.bookingId))
      .leftJoin(reSales, and(eq(reSales.bookingId, reBookings.id), isNull(reSales.deletedAt)))
      .where(
        and(
          eq(reSchedules.companyId, companyOf(repo)),
          isNull(reSchedules.deletedAt),
          inArray(reSchedules.status, ['open', 'settled']),
          lte(reSchedules.dueDate, periodEnd),
          or(isNull(reSchedules.lateFeeThrough), sql`${reSchedules.lateFeeThrough} < ${periodEnd}`),
          inArray(reBookings.status, ['confirmed', 'converted']),
          or(isNull(reSales.id), eq(reSales.status, 'active')),
        ),
      )
      .orderBy(asc(reSchedules.bookingId), asc(reSchedules.seq))
      .for('update', { of: reSchedules });
    // No late fee on late fees and charges, nor on VAT (P8-01).
    const dues = rows.map((r) => r.s).filter((d) => !isExtraDue(d) && !isVatDue(d));
    if (!dues.length) return { charged: 0, total: '0.00' };
    const pays = await repo.tx
      .select({
        scheduleId: reCollectionAllocations.scheduleId,
        appliedOn: reCollectionAllocations.appliedOn,
        amount: reCollectionAllocations.amount,
      })
      .from(reCollectionAllocations)
      .where(
        and(
          inArray(
            reCollectionAllocations.scheduleId,
            dues.map((d) => d.id),
          ),
          isNull(reCollectionAllocations.reversedAt),
        ),
      );
    const perBooking = new Map<string, Decimal>();
    const now = this.now();
    for (const d of dues) {
      const out = lateFeeForDue(
        {
          amount: d.amount,
          dueDate: d.dueDate!,
          lateFeeThrough: d.lateFeeThrough,
          lateFeeTotal: d.lateFeeTotal,
          waived: d.waivedAmount,
          payments: pays
            .filter((p) => p.scheduleId === d.id)
            .map((p) => ({ appliedOn: p.appliedOn, amount: p.amount })),
        },
        lateFee,
        periodEnd,
      );
      await repo.tx
        .update(reSchedules)
        .set({
          lateFeeThrough: periodEnd,
          lateFeeTotal: sql`${reSchedules.lateFeeTotal} + ${out.fee}::numeric`,
          updatedAt: now,
        })
        .where(eq(reSchedules.id, d.id));
      if (new Decimal(out.fee).gt(0))
        perBooking.set(d.bookingId, (perBooking.get(d.bookingId) ?? new Decimal(0)).plus(out.fee));
    }
    let total = new Decimal(0);
    for (const [bookingId, fee] of perBooking) {
      await this.collections.addCharge(repo, bookingId, 'late_fee', m2(fee), today);
      total = total.plus(fee);
    }
    return { charged: perBooking.size, total: m2(total) };
  }

  // ---------------------------------------------------------------- waivers (P5-11)

  private waiverView(w: typeof reWaivers.$inferSelect): Waiver {
    return {
      id: w.id,
      version: w.version,
      scheduleId: w.scheduleId,
      amount: m2(w.amount),
      reason: w.reason,
      status: w.status as Waiver['status'],
      createdAt: w.createdAt.toISOString(),
    };
  }

  /** A waiver request for a late fee or charge (approved through the workflow `waiver`). */
  async createWaiver(repo: RepoContext, input: CreateWaiverRequest): Promise<Waiver> {
    const [due] = await repo.tx
      .select()
      .from(reSchedules)
      .where(
        and(
          eq(reSchedules.id, input.scheduleId),
          eq(reSchedules.companyId, companyOf(repo)),
          isNull(reSchedules.deletedAt),
        ),
      );
    if (!due) throw notFound('Due');
    await this.re.project(repo, due.projectId);
    if (!isExtraDue(due))
      throw rule('not_waivable', 'Only late fees and charges can be waived', 'scheduleId');
    const left = new Decimal(due.amount).minus(due.paidAmount).minus(due.waivedAmount);
    if (due.status !== 'open' || left.lte(0))
      throw rule('nothing_left', 'Nothing is left on this due');
    if (new Decimal(String(input.amount)).gt(left))
      throw invalid('amount', `Only ${m2(left)} is left on this due`, 'too_big');
    const sale = await this.saleOfBooking(repo, due.bookingId);
    const [w] = await repo.tx
      .insert(reWaivers)
      .values({
        ...this.re.stamp(repo),
        bookingId: due.bookingId,
        saleId: sale?.id ?? null,
        projectId: due.projectId,
        scheduleId: due.id,
        amount: m2(String(input.amount)),
        reason: input.reason.trim(),
      })
      .returning();
    await this.re.audit(repo, 'create', WAIVER_ENTITY, w!.id, {
      amount: w!.amount,
      reason: w!.reason,
    });
    return this.waiverView(w!);
  }

  /** `real_estate.waiver.apply`: the due's waived amount goes up (it may be settled). */
  async onWaiverApply(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const [w] = await repo.tx
      .select()
      .from(reWaivers)
      .where(eq(reWaivers.id, ctx.recordId))
      .for('update');
    if (!w) throw notFound('Waiver');
    const [due] = await repo.tx
      .select()
      .from(reSchedules)
      .where(eq(reSchedules.id, w.scheduleId))
      .for('update');
    const left = new Decimal(due!.amount).minus(due!.paidAmount).minus(due!.waivedAmount);
    if (due!.status !== 'open' || new Decimal(w.amount).gt(left))
      throw rule('nothing_left', `Only ${m2(Decimal.max(left, 0))} is left on this due`);
    const settled = new Decimal(w.amount).eq(left);
    await repo.tx
      .update(reSchedules)
      .set({
        waivedAmount: sql`${reSchedules.waivedAmount} + ${w.amount}::numeric`,
        status: settled ? 'settled' : 'open',
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reSchedules.id, due!.id));
    await repo.tx.update(reWaivers).set({ appliedOn: this.today() }).where(eq(reWaivers.id, w.id));
    await this.re.audit(repo, 'transition', WAIVER_ENTITY, w.id, {
      to: 'approved',
      amount: w.amount,
    });
  }

  // ---------------------------------------------------------------- cancellation (P5-12)

  private async blockers(
    repo: RepoContext,
    bookingId: string,
    exceptCancellation?: string,
  ): Promise<string[]> {
    const b = await this.bookings.booking(repo, bookingId);
    const sale = await this.saleOfBooking(repo, bookingId);
    const out: string[] = [];
    if (sale) {
      if (sale.status !== 'active') out.push(`Sale ${sale.docNo} is ${sale.status}`);
      if (sale.registrationStatus !== 'not_started' || sale.handoverStatus !== 'not_started')
        out.push('Registration or handover has started');
      if (sale.revenueVoucherId) out.push('The sale’s revenue is already recognised');
    } else if (b.status !== 'confirmed') {
      out.push('Only a confirmed booking or an active sale can be cancelled');
    }
    const [cheque] = await repo.tx
      .select({ no: reCollections.chequeNo })
      .from(reCollections)
      .where(
        and(
          eq(reCollections.bookingId, bookingId),
          eq(reCollections.status, 'received'),
          inArray(reCollections.mode, ['cheque', 'pay_order']),
          isNull(reCollections.deletedAt),
        ),
      )
      .limit(1);
    if (cheque) out.push(`Cheque ${cheque.no ?? ''} is not cleared yet: clear or cancel it first`);
    if (sale) {
      const [t] = await repo.tx
        .select({ id: reTransfers.id })
        .from(reTransfers)
        .where(
          and(
            eq(reTransfers.saleId, sale.id),
            inArray(reTransfers.status, ['draft', 'pending_approval']),
            isNull(reTransfers.deletedAt),
          ),
        )
        .limit(1);
      if (t) out.push('A transfer is open');
    }
    const [c] = await repo.tx
      .select({ id: reCancellations.id })
      .from(reCancellations)
      .where(
        and(
          eq(reCancellations.bookingId, bookingId),
          inArray(reCancellations.status, ['draft', 'pending_approval', 'approved']),
          isNull(reCancellations.deletedAt),
          ...(exceptCancellation ? [ne(reCancellations.id, exceptCancellation)] : []),
        ),
      )
      .limit(1);
    if (c) out.push('A cancellation is already open');
    return out;
  }

  private async amounts(repo: RepoContext, input: CancellationPreviewRequest) {
    const s = await this.settings(repo.tenantId);
    const basis = input.forfeitureBasis ?? 'percent';
    const value = input.forfeitureValue ?? (basis === 'percent' ? s.forfeiturePercent : '0');
    const paid = await this.collections.heldAdvance(repo, input.bookingId);
    return {
      basis,
      value,
      ...cancellationAmounts({
        paid,
        basis,
        value,
        adminFee: input.adminFee !== undefined ? String(input.adminFee) : s.adminFee,
        other: input.otherDeduction !== undefined ? String(input.otherDeduction) : '0',
      }),
    };
  }

  async previewCancellation(
    repo: RepoContext,
    input: CancellationPreviewRequest,
  ): Promise<CancellationPreview> {
    const a = await this.amounts(repo, input);
    return {
      paid: a.paid,
      forfeitureBasis: a.basis,
      forfeitureValue: a.value,
      forfeiture: a.forfeiture,
      adminFee: a.adminFee,
      other: a.other,
      refundable: a.refundable,
      blockers: await this.blockers(repo, input.bookingId),
    };
  }

  /** A cancellation request (`re.cancellation.create`); approval runs the cancellation. */
  async createCancellation(repo: RepoContext, input: CreateCancellationRequest) {
    const blockers = await this.blockers(repo, input.bookingId);
    if (blockers.length) throw rule('cannot_cancel', blockers[0]!);
    const b = await this.bookings.booking(repo, input.bookingId);
    const sale = await this.saleOfBooking(repo, b.id);
    const a = await this.amounts(repo, input);
    const today = this.today();
    const plan = (input.refunds ?? []).map((r) => ({
      dueDate: r.dueDate,
      amount: m2(String(r.amount)),
    }));
    if (!plan.length && new Decimal(a.refundable).gt(0))
      plan.push({ dueDate: addDays(today, 30), amount: a.refundable });
    const issues = checkRefundPlan(plan, a.refundable, today);
    if (issues.length)
      throw new AppError('VALIDATION_FAILED', issues[0]!.message, { details: issues });
    const [c] = await repo.tx
      .insert(reCancellations)
      .values({
        ...this.re.stamp(repo),
        bookingId: b.id,
        saleId: sale?.id ?? null,
        projectId: b.projectId,
        unitId: b.unitId,
        partyId: sale?.partyId ?? b.partyId!,
        requestDate: today,
        reason: input.reason.trim(),
        paidTotal: a.paid,
        forfeitureBasis: a.basis,
        forfeitureValue: a.value,
        forfeitureAmount: a.forfeiture,
        adminFee: a.adminFee,
        otherDeduction: a.other,
        otherDeductionNote: input.otherDeductionNote?.trim() || null,
        refundable: a.refundable,
        unitAfter: input.unitAfter ?? 'available',
      })
      .returning();
    if (plan.length)
      await repo.tx.insert(reRefunds).values(
        plan.map((r, i) => ({
          ...this.re.stamp(repo),
          cancellationId: c!.id,
          seq: i + 1,
          dueDate: r.dueDate,
          amount: r.amount,
        })),
      );
    await this.re.audit(repo, 'create', CANCELLATION_ENTITY, c!.id, {
      paid: a.paid,
      forfeiture: a.forfeiture,
      refundable: a.refundable,
      reason: c!.reason,
    });
    return this.cancellationDetail(repo, c!.id);
  }

  /**
   * `real_estate.cancellation.approve`: the cancellation is carried out. What the customer held
   * must not have changed since the request (else request again).
   */
  async onCancellationApprove(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const [c] = await repo.tx
      .select()
      .from(reCancellations)
      .where(eq(reCancellations.id, ctx.recordId))
      .for('update');
    if (!c) throw notFound('Cancellation');
    await this.bookings.booking(repo, c.bookingId, true);
    const blockers = await this.blockers(repo, c.bookingId, c.id);
    if (blockers.length) throw rule('cannot_cancel', blockers[0]!);
    const held = await this.collections.heldAdvance(repo, c.bookingId);
    if (!new Decimal(held).eq(c.paidTotal))
      throw rule(
        'paid_changed',
        `Money received changed since the request (${m2(c.paidTotal)} → ${held}): withdraw it and request again`,
      );
    const today = this.today();
    const now = this.now();
    let voucherId: string | null = null;
    if (new Decimal(c.paidTotal).gt(0)) {
      const narration = `Cancellation of ${c.saleId ? 'sale' : 'booking'} · ${c.reason}`.slice(
        0,
        200,
      );
      const income = new Decimal(c.forfeitureAmount).plus(c.adminFee).plus(c.otherDeduction);
      const lines: DraftLine[] = [
        {
          accountId: await this.deps.accounting.mapping(repo, ADVANCE_MAPPING),
          partyId: c.partyId,
          debit: m2(c.paidTotal),
          narration,
        },
      ];
      if (income.gt(0))
        lines.push({
          accountId: await this.deps.accounting.mapping(repo, 're.cancellation_income'),
          credit: m2(income),
          narration,
        });
      if (new Decimal(c.refundable).gt(0))
        lines.push({
          accountId: await this.deps.accounting.mapping(repo, 're.refund_payable'),
          partyId: c.partyId,
          credit: m2(c.refundable),
          narration,
        });
      voucherId = (
        await this.deps.accounting.post(repo, {
          voucherType: 'journal',
          postingDate: today,
          narration,
          partyId: c.partyId,
          sourceEntity: CANCELLATION_ENTITY,
          sourceId: c.id,
          lines,
        })
      ).voucherId;
    }
    await repo.tx
      .update(reSchedules)
      .set({ status: 'cancelled', updatedAt: now, updatedBy: repo.userId })
      .where(and(eq(reSchedules.bookingId, c.bookingId), eq(reSchedules.status, 'open')));
    await repo.tx
      .update(reCollections)
      .set({ advanceAmount: '0', updatedAt: now })
      .where(eq(reCollections.bookingId, c.bookingId));
    if (c.saleId) {
      await repo.tx
        .update(reSales)
        .set({ status: 'cancelled', cancelledOn: today, updatedAt: now, updatedBy: repo.userId })
        .where(eq(reSales.id, c.saleId));
    } else {
      await repo.tx
        .update(reBookings)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelReason: c.reason,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(reBookings.id, c.bookingId));
    }
    await this.re.changeStatus(repo, c.unitId, 'available', {
      reason: `Cancelled: ${c.reason}`,
      sourceEntity: 're.cancellation',
      sourceId: c.id,
    });
    if (c.unitAfter === 'blocked') await this.re.block(repo, c.unitId, `Cancelled: ${c.reason}`);
    await repo.tx
      .update(reCancellations)
      .set({ executedOn: today, voucherId })
      .where(eq(reCancellations.id, c.id));
    await this.re.audit(repo, 'transition', CANCELLATION_ENTITY, c.id, {
      to: 'approved',
      refundable: c.refundable,
      forfeiture: c.forfeitureAmount,
    });
    await publish(
      repo,
      saleCancelled,
      {
        cancellationId: c.id,
        bookingId: c.bookingId,
        saleId: c.saleId,
        unitId: c.unitId,
        refundable: m2(c.refundable),
        companyId: companyOf(repo),
      },
      { aggregate: CANCELLATION_ENTITY, aggregateId: c.id },
    );
    for (const fn of this.cancelled) await fn(repo, c.bookingId);
  }

  async cancellationDetail(repo: RepoContext, id: string): Promise<CancellationDetail> {
    const [row] = await repo.tx
      .select({
        c: reCancellations,
        bookingNo: reBookings.docNo,
        saleNo: reSales.docNo,
        unitCode: reUnits.code,
        projectName: reProjects.name,
        customerName: coreParties.name,
      })
      .from(reCancellations)
      .innerJoin(reBookings, eq(reBookings.id, reCancellations.bookingId))
      .leftJoin(reSales, eq(reSales.id, reCancellations.saleId))
      .innerJoin(reUnits, eq(reUnits.id, reCancellations.unitId))
      .innerJoin(reProjects, eq(reProjects.id, reCancellations.projectId))
      .innerJoin(coreParties, eq(coreParties.id, reCancellations.partyId))
      .where(
        and(
          eq(reCancellations.id, id),
          eq(reCancellations.companyId, companyOf(repo)),
          isNull(reCancellations.deletedAt),
        ),
      );
    if (!row) throw notFound('Cancellation');
    await this.re.project(repo, row.c.projectId);
    const refunds = await repo.tx.execute<{
      id: string;
      seq: number;
      due_date: string;
      amount: string;
      status: 'open' | 'paid';
      paid_on: string | null;
      doc_no: string | null;
    }>(
      sql`select r.id, r.seq, r.due_date::text, r.amount::text, r.status, r.paid_on::text, v.doc_no
          from re_refunds r left join acc_vouchers v on v.id = r.voucher_id
          where r.cancellation_id = ${id} and r.deleted_at is null order by r.seq`,
    );
    const voucher = row.c.voucherId
      ? ((
          await repo.tx.execute<{ doc_no: string | null }>(
            sql`select doc_no from acc_vouchers where id = ${row.c.voucherId}`,
          )
        ).rows[0]?.doc_no ?? null)
      : null;
    const c = row.c;
    return {
      id: c.id,
      version: c.version,
      status: c.status as CancellationDetail['status'],
      booking: { id: c.bookingId, docNo: row.bookingNo },
      sale: c.saleId && row.saleNo ? { id: c.saleId, docNo: row.saleNo } : null,
      unitCode: row.unitCode,
      projectName: row.projectName,
      customerName: row.customerName,
      requestDate: c.requestDate,
      reason: c.reason,
      paid: m2(c.paidTotal),
      forfeitureBasis: c.forfeitureBasis as CancellationDetail['forfeitureBasis'],
      forfeitureValue: String(Number(c.forfeitureValue)),
      forfeiture: m2(c.forfeitureAmount),
      adminFee: m2(c.adminFee),
      other: m2(c.otherDeduction),
      otherNote: c.otherDeductionNote,
      refundable: m2(c.refundable),
      refunded: m2(c.refunded),
      unitAfter: c.unitAfter as 'available' | 'blocked',
      executedOn: c.executedOn,
      voucherDocNo: voucher,
      refunds: refunds.rows.map((r) => ({
        id: r.id,
        seq: r.seq,
        dueDate: r.due_date,
        amount: m2(r.amount),
        status: r.status,
        paidOn: r.paid_on,
        voucherDocNo: r.doc_no,
      })),
    };
  }

  /** Pays one refund instalment (`re.cancellation.refund`): Dr refund payable, Cr cash/bank. */
  async payRefund(
    repo: RepoContext,
    cancellationId: string,
    refundId: string,
    input: PayRefundRequest,
  ) {
    const [c] = await repo.tx
      .select()
      .from(reCancellations)
      .where(
        and(
          eq(reCancellations.id, cancellationId),
          eq(reCancellations.companyId, companyOf(repo)),
          isNull(reCancellations.deletedAt),
        ),
      )
      .for('update');
    if (!c) throw notFound('Cancellation');
    await this.re.project(repo, c.projectId);
    if (c.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this cancellation; reload it');
    if (c.status !== 'approved')
      throw new AppError('INVALID_STATE', 'Refunds are paid after the cancellation is approved');
    const [r] = await repo.tx
      .select()
      .from(reRefunds)
      .where(and(eq(reRefunds.id, refundId), eq(reRefunds.cancellationId, c.id)))
      .for('update');
    if (!r) throw notFound('Refund');
    if (r.status === 'paid') throw new AppError('INVALID_STATE', 'This refund is already paid');
    if (input.date > this.today())
      throw invalid('date', 'A payment can’t be dated in the future', 'future');
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    if (!accounts.some((a) => a.id === input.accountId))
      throw invalid('accountId', 'Choose a cash or bank account', 'required');
    const narration = `Refund ${r.seq} of a cancellation · ${c.reason}`.slice(0, 200);
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'payment',
      postingDate: input.date,
      narration,
      partyId: c.partyId,
      sourceEntity: CANCELLATION_ENTITY,
      sourceId: c.id,
      lines: [
        {
          accountId: await this.deps.accounting.mapping(repo, 're.refund_payable'),
          partyId: c.partyId,
          debit: m2(r.amount),
          narration,
        },
        {
          accountId: input.accountId,
          credit: m2(r.amount),
          narration,
          chequeNo: input.chequeNo?.trim() || null,
          chequeDate: input.chequeNo ? input.date : null,
        },
      ],
    });
    await repo.tx
      .update(reRefunds)
      .set({
        status: 'paid',
        paidOn: input.date,
        accountId: input.accountId,
        chequeNo: input.chequeNo?.trim() || null,
        voucherId: posted.voucherId,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reRefunds.id, r.id));
    await repo.tx
      .update(reCancellations)
      .set({
        refunded: sql`${reCancellations.refunded} + ${r.amount}::numeric`,
        version: c.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reCancellations.id, c.id));
    await this.re.audit(repo, 'update', CANCELLATION_ENTITY, c.id, {
      refundPaid: r.seq,
      amount: m2(r.amount),
      voucher: posted.docNo,
    });
    return this.cancellationDetail(repo, c.id);
  }

  // ---------------------------------------------------------------- transfer (P5-12)

  private async names(repo: RepoContext, ids: readonly string[]) {
    if (!ids.length) return new Map<string, string>();
    const rows = await repo.tx
      .select({ id: coreParties.id, name: coreParties.name })
      .from(coreParties)
      .where(inArray(coreParties.id, [...ids]));
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** A transfer request (`re.sale.write`); approval by `re.sale.transfer` carries it out. */
  async createTransfer(repo: RepoContext, input: CreateTransferRequest): Promise<Transfer> {
    const s = await this.saleRow(repo, input.saleId, true);
    if (s.status !== 'active') throw rule('sale_closed', `Sale ${s.docNo} is ${s.status}`);
    if (s.registrationStatus !== 'not_started')
      throw rule('registered', 'A sale is transferred before its registration starts');
    if (s.revenueVoucherId) throw rule('revenue_recognised', 'The unit is already handed over');
    const parties = await this.names(
      repo,
      input.applicants.map((a) => a.partyId),
    );
    if (parties.size !== new Set(input.applicants.map((a) => a.partyId)).size)
      throw invalid('applicants', 'Unknown applicant', 'invalid');
    const from = await repo.tx
      .select({ partyId: reSaleApplicants.partyId, role: reSaleApplicants.role })
      .from(reSaleApplicants)
      .where(and(eq(reSaleApplicants.saleId, s.id), isNull(reSaleApplicants.deletedAt)))
      .orderBy(asc(reSaleApplicants.sortOrder));
    const toPrimary = input.applicants.find((a) => a.role === 'primary')!.partyId;
    if (
      from.length === input.applicants.length &&
      from.every((f) => input.applicants.some((a) => a.partyId === f.partyId && a.role === f.role))
    )
      throw invalid('applicants', 'The new applicants are the same as now', 'unchanged');
    const settings = await this.settings(repo.tenantId);
    const [t] = await repo.tx
      .insert(reTransfers)
      .values({
        ...this.re.stamp(repo),
        saleId: s.id,
        bookingId: s.bookingId,
        projectId: s.projectId,
        transferDate: this.today(),
        fromApplicants: from,
        toApplicants: input.applicants,
        fromPartyId: s.partyId,
        toPartyId: toPrimary,
        fee: m2(input.fee !== undefined ? String(input.fee) : settings.transferFee),
        agreementNo: input.agreementNo?.trim() || null,
        reason: input.reason.trim(),
      })
      .returning();
    await this.re.audit(repo, 'create', TRANSFER_ENTITY, t!.id, {
      sale: s.docNo,
      fee: t!.fee,
      reason: t!.reason,
    });
    return (await this.transfers(repo, s.id)).find((x) => x.id === t!.id)!;
  }

  /** `real_estate.transfer.approve`: new applicants, the fee due, the advance moves. */
  async onTransferApprove(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const [t] = await repo.tx
      .select()
      .from(reTransfers)
      .where(eq(reTransfers.id, ctx.recordId))
      .for('update');
    if (!t) throw notFound('Transfer');
    const s = await this.saleRow(repo, t.saleId, true);
    if (s.status !== 'active' || s.registrationStatus !== 'not_started' || s.revenueVoucherId)
      throw rule('cannot_transfer', `Sale ${s.docNo} can’t be transferred now`);
    const now = this.now();
    const today = this.today();
    const to = t.toApplicants as { partyId: string; role: 'primary' | 'co_applicant' }[];
    await repo.tx
      .update(reSaleApplicants)
      .set({ deletedAt: now, updatedAt: now, updatedBy: repo.userId })
      .where(and(eq(reSaleApplicants.saleId, s.id), isNull(reSaleApplicants.deletedAt)));
    await repo.tx.insert(reSaleApplicants).values(
      to.map((a, i) => ({
        ...this.re.stamp(repo),
        saleId: s.id,
        partyId: a.partyId,
        role: a.role,
        sortOrder: i,
      })),
    );
    await repo.tx
      .update(reSales)
      .set({
        partyId: t.toPartyId,
        ...(t.agreementNo ? { agreementNo: t.agreementNo, agreementDate: today } : {}),
        version: s.version + 1,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(reSales.id, s.id));
    // What the old customer held with us is now the new customer's.
    let voucherId: string | null = null;
    const held = await this.collections.heldAdvance(repo, s.bookingId);
    if (t.fromPartyId !== t.toPartyId && new Decimal(held).gt(0)) {
      const advance = await this.deps.accounting.mapping(repo, ADVANCE_MAPPING);
      const narration = `Transfer of sale ${s.docNo}`;
      voucherId = (
        await this.deps.accounting.post(repo, {
          voucherType: 'journal',
          postingDate: today,
          narration,
          sourceEntity: TRANSFER_ENTITY,
          sourceId: t.id,
          lines: [
            { accountId: advance, partyId: t.fromPartyId, debit: held, narration },
            { accountId: advance, partyId: t.toPartyId, credit: held, narration },
          ],
        })
      ).voucherId;
    }
    const feeId = new Decimal(t.fee).gt(0)
      ? await this.collections.addCharge(repo, s.bookingId, 'transfer_fee', t.fee, today)
      : null;
    await repo.tx
      .update(reTransfers)
      .set({ executedOn: today, voucherId, feeScheduleId: feeId })
      .where(eq(reTransfers.id, t.id));
    await this.re.audit(repo, 'transition', TRANSFER_ENTITY, t.id, {
      to: 'approved',
      sale: s.docNo,
      fee: t.fee,
      advanceMoved: held,
    });
    await publish(
      repo,
      saleTransferred,
      {
        transferId: t.id,
        saleId: s.id,
        fromPartyId: t.fromPartyId,
        toPartyId: t.toPartyId,
        companyId: companyOf(repo),
      },
      { aggregate: TRANSFER_ENTITY, aggregateId: t.id },
    );
  }

  private async transfers(repo: RepoContext, saleId: string): Promise<Transfer[]> {
    const rows = await repo.tx
      .select()
      .from(reTransfers)
      .where(and(eq(reTransfers.saleId, saleId), isNull(reTransfers.deletedAt)))
      .orderBy(desc(reTransfers.createdAt));
    const ids = rows.flatMap((r) => [
      ...(r.fromApplicants as { partyId: string }[]).map((a) => a.partyId),
      ...(r.toApplicants as { partyId: string }[]).map((a) => a.partyId),
    ]);
    const names = await this.names(repo, ids);
    return rows.map((r) => ({
      id: r.id,
      version: r.version,
      status: r.status as Transfer['status'],
      transferDate: r.transferDate,
      fromNames: (r.fromApplicants as { partyId: string }[]).map((a) => names.get(a.partyId) ?? ''),
      toNames: (r.toApplicants as { partyId: string }[]).map((a) => names.get(a.partyId) ?? ''),
      fee: m2(r.fee),
      reason: r.reason,
      executedOn: r.executedOn,
    }));
  }

  // ---------------------------------------------------------------- registration (P5-12)

  private registrationView(r: typeof reRegistrations.$inferSelect): Registration {
    return {
      id: r.id,
      version: r.version,
      status: r.status as Registration['status'],
      deedType: r.deedType,
      deedNo: r.deedNo,
      deedDate: r.deedDate,
      subRegistryOffice: r.subRegistryOffice,
      registrationCost: m2(r.registrationCost),
      costPaidBy: r.costPaidBy as Registration['costPaidBy'],
      stampDuty: m2(r.stampDuty),
      gainTax: m2(r.gainTax),
      mutationNo: r.mutationNo,
      mutationStatus: r.mutationStatus as Registration['mutationStatus'],
      note: r.note,
      completedOn: r.completedOn,
    };
  }

  async startRegistration(repo: RepoContext, saleId: string): Promise<Registration> {
    const s = await this.saleRow(repo, saleId, true);
    if (s.status !== 'active') throw rule('sale_closed', `Sale ${s.docNo} is ${s.status}`);
    if (s.registrationStatus !== 'not_started')
      throw new AppError('INVALID_STATE', 'Registration has already started');
    const [r] = await repo.tx
      .insert(reRegistrations)
      .values({ ...this.re.stamp(repo), saleId: s.id, projectId: s.projectId })
      .returning();
    await repo.tx
      .update(reSales)
      .set({ registrationStatus: 'in_progress', updatedAt: this.now() })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'create', REGISTRATION_ENTITY, r!.id, { sale: s.docNo });
    return this.registrationView(r!);
  }

  private async registration(repo: RepoContext, id: string) {
    const [r] = await repo.tx
      .select()
      .from(reRegistrations)
      .where(
        and(
          eq(reRegistrations.id, id),
          eq(reRegistrations.companyId, companyOf(repo)),
          isNull(reRegistrations.deletedAt),
        ),
      )
      .for('update');
    if (!r) throw notFound('Registration');
    await this.re.project(repo, r.projectId);
    return r;
  }

  async updateRegistration(repo: RepoContext, id: string, input: UpdateRegistrationRequest) {
    const r = await this.registration(repo, id);
    if (r.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this registration; reload it');
    if (r.status === 'done') throw new AppError('INVALID_STATE', 'The registration is done');
    const set: Partial<typeof reRegistrations.$inferInsert> = {};
    const strOrNull = (v: string | null | undefined) =>
      v === undefined ? undefined : v?.trim() || null;
    if (input.deedType !== undefined) set.deedType = input.deedType.trim() || 'saf_kabala';
    if (input.deedNo !== undefined) set.deedNo = strOrNull(input.deedNo) ?? null;
    if (input.deedDate !== undefined) set.deedDate = input.deedDate ?? null;
    if (input.subRegistryOffice !== undefined)
      set.subRegistryOffice = strOrNull(input.subRegistryOffice) ?? null;
    if (input.registrationCost !== undefined)
      set.registrationCost = m2(String(input.registrationCost));
    if (input.costPaidBy !== undefined) set.costPaidBy = input.costPaidBy;
    if (input.stampDuty !== undefined) set.stampDuty = m2(String(input.stampDuty));
    if (input.gainTax !== undefined) set.gainTax = m2(String(input.gainTax));
    if (input.mutationNo !== undefined) set.mutationNo = strOrNull(input.mutationNo) ?? null;
    if (input.mutationStatus !== undefined) set.mutationStatus = input.mutationStatus;
    if (input.note !== undefined) set.note = strOrNull(input.note) ?? null;
    const [out] = await repo.tx
      .update(reRegistrations)
      .set({ ...set, version: r.version + 1, updatedAt: this.now(), updatedBy: repo.userId })
      .where(eq(reRegistrations.id, r.id))
      .returning();
    await this.re.audit(repo, 'update', REGISTRATION_ENTITY, r.id, {
      deedNo: out!.deedNo,
      deedDate: out!.deedDate,
    });
    return this.registrationView(out!);
  }

  /** The deed is registered: unit `registered`, revenue if the policy says so, maybe completed. */
  async completeRegistration(repo: RepoContext, id: string, version: number) {
    const r = await this.registration(repo, id);
    if (r.version !== version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this registration; reload it');
    if (r.status === 'done') throw new AppError('INVALID_STATE', 'The registration is done');
    const missing = [
      ...(r.deedNo ? [] : [{ path: 'deedNo', code: 'required', message: 'Required' }]),
      ...(r.deedDate ? [] : [{ path: 'deedDate', code: 'required', message: 'Required' }]),
    ];
    if (missing.length)
      throw new AppError('VALIDATION_FAILED', 'Enter the deed number and date first', {
        details: missing,
      });
    const s = await this.saleRow(repo, r.saleId, true);
    const today = this.today();
    await this.re.changeStatus(repo, s.unitId, 'registered', {
      reason: `Deed ${r.deedNo}`,
      sourceEntity: 're.registration',
      sourceId: r.id,
    });
    const [out] = await repo.tx
      .update(reRegistrations)
      .set({ status: 'done', completedOn: today, version: r.version + 1, updatedAt: this.now() })
      .where(eq(reRegistrations.id, r.id))
      .returning();
    await repo.tx
      .update(reSales)
      .set({ registrationStatus: 'done', updatedAt: this.now() })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'transition', REGISTRATION_ENTITY, r.id, {
      to: 'done',
      deedNo: r.deedNo,
    });
    if ((await this.settings(repo.tenantId)).revenue === 'on_registration')
      await this.recognizeRevenue(repo, s.id);
    await this.maybeComplete(repo, s.id);
    return this.registrationView(out!);
  }

  // ---------------------------------------------------------------- handover (P5-12)

  private handoverView(h: typeof reHandovers.$inferSelect): Handover {
    return {
      id: h.id,
      version: h.version,
      status: h.status as Handover['status'],
      handoverDate: h.handoverDate,
      checklist: h.checklist as Checklist,
      outstanding: m2(h.outstanding),
      exceptionReason: h.exceptionReason,
      note: h.note,
      ready: h.ready,
      completedOn: h.completedOn,
    };
  }

  async startHandover(repo: RepoContext, saleId: string): Promise<Handover> {
    const s = await this.saleRow(repo, saleId, true);
    if (s.status !== 'active') throw rule('sale_closed', `Sale ${s.docNo} is ${s.status}`);
    if (s.handoverStatus !== 'not_started')
      throw new AppError('INVALID_STATE', 'Handover has already started');
    const [h] = await repo.tx
      .insert(reHandovers)
      .values({
        ...this.re.stamp(repo),
        saleId: s.id,
        projectId: s.projectId,
        checklist: HANDOVER_ITEMS.map((key) => ({ key, done: false })),
        outstanding: await this.owed(repo, s.bookingId),
      })
      .returning();
    await repo.tx
      .update(reSales)
      .set({ handoverStatus: 'in_progress', updatedAt: this.now() })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'create', HANDOVER_ENTITY, h!.id, { sale: s.docNo });
    return this.handoverView(h!);
  }

  private async handover(repo: RepoContext, id: string) {
    const [h] = await repo.tx
      .select()
      .from(reHandovers)
      .where(
        and(
          eq(reHandovers.id, id),
          eq(reHandovers.companyId, companyOf(repo)),
          isNull(reHandovers.deletedAt),
        ),
      )
      .for('update');
    if (!h) throw notFound('Handover');
    await this.re.project(repo, h.projectId);
    return h;
  }

  /**
   * Checklist, date, note and the exception reason (dues still open). What is still owed is
   * worked out again; `ready` (all ticked, dated, and nothing owed or a reason given) lets the
   * `complete` transition run — with approval when something is still owed.
   */
  async updateHandover(repo: RepoContext, id: string, input: UpdateHandoverRequest) {
    const h = await this.handover(repo, id);
    if (h.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this handover; reload it');
    if (h.status !== 'in_progress')
      throw new AppError('INVALID_STATE', 'The handover can’t be changed now');
    const [s] = await repo.tx.select().from(reSales).where(eq(reSales.id, h.saleId));
    const checklist = (input.checklist ?? (h.checklist as Checklist)).map((c) => ({
      key: c.key,
      done: c.done,
      ...(c.note ? { note: c.note } : {}),
    }));
    const handoverDate =
      input.handoverDate !== undefined ? (input.handoverDate ?? null) : h.handoverDate;
    const exceptionReason =
      input.exceptionReason !== undefined
        ? input.exceptionReason?.trim() || null
        : h.exceptionReason;
    if (handoverDate && handoverDate > this.today())
      throw invalid('handoverDate', 'Not in the future', 'future');
    const outstanding = await this.owed(repo, s!.bookingId);
    const ready =
      !!handoverDate &&
      checklist.length > 0 &&
      checklist.every((c) => c.done) &&
      (new Decimal(outstanding).isZero() || !!exceptionReason);
    const [out] = await repo.tx
      .update(reHandovers)
      .set({
        checklist,
        handoverDate,
        exceptionReason,
        note: input.note !== undefined ? input.note?.trim() || null : h.note,
        outstanding,
        ready,
        version: h.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reHandovers.id, h.id))
      .returning();
    return this.handoverView(out!);
  }

  /** `real_estate.handover.complete`: unit handed over, revenue (default policy), maybe completed. */
  async onHandoverComplete(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const h = await this.handover(repo, ctx.recordId);
    if (!h.ready) throw rule('not_ready', 'Tick the checklist and set the handover date first');
    const s = await this.saleRow(repo, h.saleId, true);
    const today = this.today();
    await this.re.changeStatus(repo, s.unitId, 'handed_over', {
      reason: 'Handed over',
      sourceEntity: 're.handover',
      sourceId: h.id,
    });
    await repo.tx
      .update(reHandovers)
      .set({ completedOn: today, updatedAt: this.now() })
      .where(eq(reHandovers.id, h.id));
    await repo.tx
      .update(reSales)
      .set({ handoverStatus: 'done', updatedAt: this.now() })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'transition', HANDOVER_ENTITY, h.id, {
      to: 'done',
      outstanding: h.outstanding,
      exception: h.exceptionReason,
    });
    if ((await this.settings(repo.tenantId)).revenue === 'on_handover')
      await this.recognizeRevenue(repo, s.id);
    await this.maybeComplete(repo, s.id);
  }

  // ---------------------------------------------------------------- revenue & completion

  /**
   * Sale revenue (§6): Dr customer advance (what the customer paid towards the price, up to the
   * price) and Dr installments receivable (the rest), Cr apartment or plot sales. Once.
   */
  async recognizeRevenue(repo: RepoContext, saleId: string) {
    const s = await this.saleRow(repo, saleId, true);
    if (s.revenueVoucherId) return null;
    const [unit] = await repo.tx
      .select({ type: reUnits.unitType, code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, s.unitId));
    const [project] = await repo.tx
      .select({ costCenterId: reProjects.costCenterId })
      .from(reProjects)
      .where(eq(reProjects.id, s.projectId));
    const total = new Decimal(s.totalPrice);
    const held = new Decimal(await this.collections.heldAdvance(repo, s.bookingId));
    const fromAdvance = Decimal.min(held, total);
    const receivable = total.minus(fromAdvance);
    const narration = `Sale ${s.docNo} · ${unit?.code ?? ''} · revenue`;
    const lines = [
      ...(fromAdvance.gt(0)
        ? [
            {
              accountId: await this.deps.accounting.mapping(repo, ADVANCE_MAPPING),
              partyId: s.partyId,
              debit: m2(fromAdvance),
              narration,
            },
          ]
        : []),
      ...(receivable.gt(0)
        ? [
            {
              accountId: await this.deps.accounting.mapping(repo, 're.customer_receivable'),
              partyId: s.partyId,
              debit: m2(receivable),
              narration,
            },
          ]
        : []),
      {
        accountId: await this.deps.accounting.mapping(
          repo,
          unit?.type === 'plot' ? 're.sales_plot' : 're.sales_apartment',
        ),
        costCenterId: project?.costCenterId ?? null,
        credit: m2(total),
        narration,
      },
    ];
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: this.today(),
      narration,
      partyId: s.partyId,
      sourceEntity: 'real_estate.sale',
      sourceId: s.id,
      lines,
    });
    await repo.tx
      .update(reSales)
      .set({ revenueVoucherId: posted.voucherId, revenueOn: this.today(), updatedAt: this.now() })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'update', 'real_estate.sale', s.id, {
      revenue: m2(total),
      voucher: posted.docNo,
    });
    return posted;
  }

  private async maybeComplete(repo: RepoContext, saleId: string) {
    const [s] = await repo.tx.select().from(reSales).where(eq(reSales.id, saleId));
    if (s?.status === 'active' && s.registrationStatus === 'done' && s.handoverStatus === 'done') {
      await repo.tx
        .update(reSales)
        .set({ status: 'completed', completedOn: this.today(), updatedAt: this.now() })
        .where(eq(reSales.id, saleId));
      await this.re.audit(repo, 'transition', 'real_estate.sale', saleId, { to: 'completed' });
    }
  }

  // ---------------------------------------------------------------- Sale 360°

  private async commissionOf(repo: RepoContext, bookingId: string) {
    const [c] = await repo.tx
      .select({
        id: reCommissions.id,
        total: reCommissions.total,
        earned: reCommissions.earned,
        paid: reCommissions.paid,
        agentName: coreParties.name,
      })
      .from(reCommissions)
      .innerJoin(coreParties, eq(coreParties.id, reCommissions.agentId))
      .where(and(eq(reCommissions.bookingId, bookingId), isNull(reCommissions.deletedAt)));
    return c
      ? {
          id: c.id,
          agentName: c.agentName,
          total: m2(c.total),
          earned: m2(c.earned),
          paid: m2(c.paid),
        }
      : null;
  }

  async afterOf(repo: RepoContext, saleId: string, bookingId: string): Promise<SaleAfter> {
    const [reg] = await repo.tx
      .select()
      .from(reRegistrations)
      .where(and(eq(reRegistrations.saleId, saleId), isNull(reRegistrations.deletedAt)));
    const [ho] = await repo.tx
      .select()
      .from(reHandovers)
      .where(and(eq(reHandovers.saleId, saleId), isNull(reHandovers.deletedAt)));
    const [can] = await repo.tx
      .select({ id: reCancellations.id, status: reCancellations.status })
      .from(reCancellations)
      .where(
        and(
          eq(reCancellations.bookingId, bookingId),
          inArray(reCancellations.status, ['draft', 'pending_approval', 'approved']),
          isNull(reCancellations.deletedAt),
        ),
      )
      .orderBy(desc(reCancellations.createdAt))
      .limit(1);
    const waivers = await repo.tx
      .select()
      .from(reWaivers)
      .where(and(eq(reWaivers.bookingId, bookingId), isNull(reWaivers.deletedAt)))
      .orderBy(desc(reWaivers.createdAt));
    const [s] = await repo.tx
      .select({ revenueOn: reSales.revenueOn })
      .from(reSales)
      .where(eq(reSales.id, saleId));
    return {
      transfers: await this.transfers(repo, saleId),
      registration: reg ? this.registrationView(reg) : null,
      handover: ho ? this.handoverView(ho) : null,
      cancellation: can ? { id: can.id, status: can.status as CancellationDetail['status'] } : null,
      waivers: waivers.map((w) => this.waiverView(w)),
      revenueOn: s?.revenueOn ?? null,
      commission: await this.commissionOf(repo, bookingId),
    };
  }
}
