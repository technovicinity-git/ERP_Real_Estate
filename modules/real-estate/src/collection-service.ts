// Money receipts (08-MODULES/real-estate.md §3.5, §6; wireframe re-receive-payment.md; P5-10).
// A receipt is taken on a confirmed booking or its sale: the amount goes to the dues already due,
// oldest first (late fees and other penalty dues first or last per the setting) or by hand
// (`re.collection.allocate`); what is left is the customer's advance, applied to later dues as
// they fall due (job `real_estate.advance_apply` and every new receipt). Posting (default
// under-construction policy): Dr cash/bank, Cr customer advance. A cheque or pay order goes
// through accounting's cheque register (Dr cheques in hand, Cr customer advance); clearing,
// bouncing or cancelling it there is told back to `onCheque` in the same transaction: a bounce
// or cancellation reverses the receipt's allocations (the dues open again). Saving is
// idempotent: the `Idempotency-Key` of a retried request returns the receipt already saved.
import {
  type AllocationPreview,
  type AllocationPreviewRequest,
  type AllocationView,
  AppError,
  type CancelCollectionRequest,
  type CollectionDetail,
  type CollectionListItem,
  type CollectionMode,
  type CollectionTarget,
  type CreateCollectionRequest,
  Decimal,
  INSTRUMENT_MODES,
  type ScheduleLine,
  toBusinessDate,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import type { RepoContext } from '@nexus/db';
import type { AccountingPublic, ChequeChange } from '@nexus/module-accounting';
import { and, asc, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { BookingService, NumberIssuer } from './booking-service.js';
import { collectionReceived } from './events.js';
import {
  allocate,
  type AllocationLine,
  checkManualAllocation,
  dueStatus,
  isVatDue,
  type OpenDue,
  PlanError,
  saleSummary,
} from './rules.js';
import {
  coreParties,
  reBookings,
  reCollectionAllocations,
  reCollections,
  reProjects,
  reSales,
  reSchedules,
  reUnits,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const MONEY_RECEIPT_DOC_TYPE = 're.money_receipt';
export const COLLECTION_ENTITY = 'real_estate.collection';
export const LATE_FEE_ORDER_SETTING = 'real_estate.late_fee_allocation';
export const BACKDATE_SETTING = 'real_estate.collection_backdate';
export const ADVANCE_MAPPING = 're.customer_advance';
export const RECEIVABLE_MAPPING = 're.customer_receivable';
export const BOUNCE_CHARGE_SETTING = 'real_estate.cheque_bounce_charge';
/** Output VAT on property sales (P8-01): a VAT due paid moves out of the customer's account. */
export const VAT_OUTPUT_MAPPING = 're.vat_output';

/** Income account of a penalty due when it is paid (null: not a penalty). */
export function penaltyIncomeMapping(dueType: string, chargeKey: string | null): string | null {
  if (dueType === 'late_fee') return 're.late_fee_income';
  if (dueType !== 'charge') return null;
  if (chargeKey === 'late_fee' || chargeKey === 'bounce') return 're.late_fee_income';
  if (chargeKey === 'transfer_fee') return 're.transfer_fee_income';
  return null;
}
const moneySetting = (v: unknown, fallback: string) => {
  const t = typeof v === 'number' || typeof v === 'string' ? String(v) : '';
  return /^\d+(\.\d+)?$/.test(t) ? t : fallback;
};

/** Accounting's cheque register as receipts use it (wired by erp-api from the banking service). */
export interface ChequePort {
  receive(
    repo: RepoContext,
    input: {
      chequeNo: string;
      chequeDate: string;
      amount: string;
      counterAccountId: string;
      partyId: string;
      drawerBank: string | null;
      receivedOn: string;
      narration: string;
    },
  ): Promise<{ id: string; voucherId: string | null }>;
  cancel(repo: RepoContext, chequeId: string, reason: string, date: string): Promise<void>;
}

export interface CollectionDeps {
  accounting: AccountingPublic;
  cheques: ChequePort;
  numbering: NumberIssuer;
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  amountInWords?: (amount: string, locale: 'en' | 'bn') => string;
  now?: () => Date;
}

type Collection = typeof reCollections.$inferSelect;

const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};
const invalid = (path: string, message: string, code = 'invalid') =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
const rule = (r: string, message: string) => new AppError('BUSINESS_RULE', message, { rule: r });

/** Stable hash of what a request asks for (a reused key with another body is refused). */
function requestHash(input: CreateCollectionRequest): string {
  const keys = Object.keys(input).sort();
  const text = JSON.stringify(input, keys);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0') + String(text.length);
}

export class CollectionService {
  private readonly now: () => Date;
  /** Same-transaction listeners after money comes in (commission stages, P5-13). */
  private readonly received: ((repo: RepoContext, bookingId: string) => Promise<void>)[] = [];

  onReceived(fn: (repo: RepoContext, bookingId: string) => Promise<void>) {
    this.received.push(fn);
  }

  constructor(
    private readonly re: RealEstateService,
    private readonly bookings: BookingService,
    private readonly deps: CollectionDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  private async settings(tenantId: string) {
    const v = (await this.deps.settings?.(tenantId)) ?? {};
    return {
      lateFees: v[LATE_FEE_ORDER_SETTING] === 'first' ? ('first' as const) : ('last' as const),
      backdate: v[BACKDATE_SETTING] === true,
    };
  }

  private words(amount: string) {
    const w = this.deps.amountInWords;
    return { en: w ? w(amount, 'en') : amount, bn: w ? w(amount, 'bn') : amount };
  }

  // ---------------------------------------------------------------- reading

  private async openDues(repo: RepoContext, bookingId: string): Promise<OpenDue[]> {
    const rows = await repo.tx
      .select()
      .from(reSchedules)
      .where(
        and(
          eq(reSchedules.bookingId, bookingId),
          eq(reSchedules.status, 'open'),
          isNull(reSchedules.deletedAt),
        ),
      )
      .orderBy(asc(reSchedules.seq));
    return rows.map((r) => ({
      id: r.id,
      seq: r.seq,
      dueType: r.dueType,
      chargeKey: r.chargeKey,
      dueDate: r.dueDate,
      amount: m2(r.amount),
      paidAmount: m2(r.paidAmount),
      waivedAmount: m2(r.waivedAmount),
    }));
  }

  /** All live dues (open and settled) for the cards. */
  private async liveDues(repo: RepoContext, bookingIds: readonly string[]) {
    if (!bookingIds.length) return [];
    const rows = await repo.tx
      .select()
      .from(reSchedules)
      .where(
        and(
          inArray(reSchedules.bookingId, [...bookingIds]),
          inArray(reSchedules.status, ['open', 'settled']),
          isNull(reSchedules.deletedAt),
        ),
      );
    return rows.map((r) => ({
      bookingId: r.bookingId,
      id: r.id,
      seq: r.seq,
      dueType: r.dueType,
      chargeKey: r.chargeKey,
      dueDate: r.dueDate,
      amount: m2(r.amount),
      paidAmount: m2(r.paidAmount),
      waivedAmount: m2(r.waivedAmount),
    }));
  }

  /** Cheques received but not cleared yet, per booking. */
  private async pendingClearance(repo: RepoContext, bookingIds: readonly string[]) {
    if (!bookingIds.length) return new Map<string, string>();
    const rows = await repo.tx
      .select({
        bookingId: reCollections.bookingId,
        total: sql<string>`coalesce(sum(${reCollections.amount}), 0)::text`,
      })
      .from(reCollections)
      .where(
        and(
          inArray(reCollections.bookingId, [...bookingIds]),
          eq(reCollections.status, 'received'),
          inArray(reCollections.mode, [...INSTRUMENT_MODES]),
          isNull(reCollections.deletedAt),
        ),
      )
      .groupBy(reCollections.bookingId);
    return new Map(rows.map((r) => [r.bookingId, m2(r.total)]));
  }

  /** Cards of a booking/sale (Sale 360°, search results). */
  async summary(repo: RepoContext, bookingId: string) {
    const [dues, pending] = await Promise.all([
      this.liveDues(repo, [bookingId]),
      this.pendingClearance(repo, [bookingId]),
    ]);
    return saleSummary(dues, this.today(), pending.get(bookingId) ?? '0');
  }

  /**
   * What a customer is asked to pay online (payment links, P8-04): who they are, the unit, the
   * dues already due (oldest first, with what is left on each), their total, the next due and
   * everything still owed; `reason` when the booking or sale can't receive money now.
   */
  async payable(repo: RepoContext, bookingId: string) {
    const { booking, sale, reason } = await this.target(repo, bookingId);
    const project = await this.re.project(repo, booking.projectId);
    const [unit] = await repo.tx
      .select({ code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, booking.unitId));
    const partyId = sale?.partyId ?? booking.partyId;
    const [party] = partyId
      ? await repo.tx
          .select({
            id: coreParties.id,
            name: coreParties.name,
            phone: coreParties.phone,
            email: coreParties.email,
            address: coreParties.address,
          })
          .from(coreParties)
          .where(eq(coreParties.id, partyId))
      : [];
    const today = this.today();
    const rows = await repo.tx
      .select()
      .from(reSchedules)
      .where(
        and(
          eq(reSchedules.bookingId, bookingId),
          eq(reSchedules.status, 'open'),
          isNull(reSchedules.deletedAt),
        ),
      )
      .orderBy(asc(reSchedules.dueDate), asc(reSchedules.seq));
    const left = (r: (typeof rows)[number]) =>
      new Decimal(r.amount).minus(r.paidAmount).minus(r.waivedAmount);
    const open = rows.filter((r) => left(r).gt(0));
    const now = open.filter((r) => r.dueDate !== null && r.dueDate <= today);
    const next = open.find((r) => r.dueDate !== null && r.dueDate > today) ?? null;
    const sum = (list: typeof rows) => m2(list.reduce((s, r) => s.plus(left(r)), new Decimal(0)));
    return {
      bookingId: booking.id,
      saleId: sale?.id ?? null,
      docNo: sale?.docNo ?? booking.docNo,
      reason,
      customer: party ?? null,
      unitCode: unit?.code ?? '',
      project: { id: project.id, name: project.name, nameBn: project.nameBn },
      dues: now.map((r) => ({
        dueType: r.dueType,
        chargeKey: r.chargeKey,
        label: r.label,
        partNo: r.partNo,
        partCount: r.partCount,
        dueDate: r.dueDate!,
        left: m2(left(r)),
      })),
      dueNow: sum(now),
      nextDue: next ? { date: next.dueDate!, amount: m2(left(next)) } : null,
      outstanding: sum(open),
    };
  }

  /** What can receive money: a confirmed booking or the active sale made from it. */
  private async target(repo: RepoContext, bookingId: string, lock = false) {
    const b = await this.bookings.booking(repo, bookingId, lock);
    const [sale] = await repo.tx
      .select()
      .from(reSales)
      .where(and(eq(reSales.bookingId, b.id), isNull(reSales.deletedAt)));
    let reason: string | null = null;
    if (sale && sale.status !== 'active' && sale.status !== 'completed')
      reason = `Sale ${sale.docNo} is ${sale.status}`;
    else if (!sale && b.status !== 'confirmed')
      reason =
        b.status === 'cancelled'
          ? `Booking ${b.docNo ?? ''} is cancelled`.replace('  ', ' ')
          : 'The booking isn’t confirmed yet';
    return { booking: b, sale: sale ?? null, reason };
  }

  /**
   * Sales and confirmed bookings by unit code, sale/booking number, customer name or phone
   * (wireframe §3 "Several matches"), within the user's project scope.
   */
  async search(repo: RepoContext, q: string): Promise<CollectionTarget[]> {
    const text = q.trim();
    const like = `%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
    const digits = text.replace(/\D/g, '');
    const phone = digits.length >= 6 ? `%${digits.slice(-10)}%` : null;
    const rows = await repo.tx
      .select({
        bookingId: reBookings.id,
        bookingNo: reBookings.docNo,
        bookingStatus: reBookings.status,
        saleId: reSales.id,
        saleNo: reSales.docNo,
        saleStatus: reSales.status,
        unitCode: reUnits.code,
        projectName: reProjects.name,
        customerName: coreParties.name,
        phone: coreParties.phone,
      })
      .from(reBookings)
      .innerJoin(reUnits, eq(reUnits.id, reBookings.unitId))
      .innerJoin(reProjects, eq(reProjects.id, reBookings.projectId))
      .leftJoin(reSales, and(eq(reSales.bookingId, reBookings.id), isNull(reSales.deletedAt)))
      .innerJoin(
        coreParties,
        sql`${coreParties.id} = coalesce(${reSales.partyId}, ${reBookings.partyId})`,
      )
      .where(
        and(
          eq(reBookings.companyId, companyOf(repo)),
          isNull(reBookings.deletedAt),
          inArray(reBookings.status, ['confirmed', 'converted', 'cancelled']),
          this.re.projectScope(repo, reProjects.id),
          sql`(${reBookings.id}::text = ${text} or ${reUnits.code} ilike ${like} or ${reBookings.docNo} ilike ${like}
            or ${reSales.docNo} ilike ${like} or ${coreParties.name} ilike ${like}
            ${phone ? sql`or regexp_replace(coalesce(${coreParties.phone}, ''), '\\D', '', 'g') like ${phone}` : sql``})`,
        ),
      )
      .orderBy(
        sql`case when ${reUnits.code} ilike ${text} then 0 else 1 end`,
        desc(reBookings.createdAt),
      )
      .limit(10);
    const ids = rows.map((r) => r.bookingId);
    const [dues, pending] = await Promise.all([
      this.liveDues(repo, ids),
      this.pendingClearance(repo, ids),
    ]);
    const today = this.today();
    return rows.map((r) => {
      const mine = dues.filter((d) => d.bookingId === r.bookingId);
      const summary = saleSummary(mine, today, pending.get(r.bookingId) ?? '0');
      const dueNow = mine
        .filter((d) => d.dueDate !== null && d.dueDate <= today)
        .reduce(
          (s, d) => s.plus(d.amount).minus(d.paidAmount).minus(d.waivedAmount),
          new Decimal(0),
        );
      const reason =
        r.saleId && r.saleStatus !== 'active' && r.saleStatus !== 'completed'
          ? `Sale ${r.saleNo ?? ''} is ${r.saleStatus ?? ''}`
          : !r.saleId && r.bookingStatus !== 'confirmed'
            ? `Booking ${r.bookingNo ?? ''} is ${r.bookingStatus}`
            : null;
      return {
        bookingId: r.bookingId,
        saleId: r.saleId,
        docNo: r.saleNo ?? r.bookingNo ?? '',
        unitCode: r.unitCode,
        projectName: r.projectName,
        customerName: r.customerName,
        phone: r.phone,
        status: r.saleId ? r.saleStatus! : r.bookingStatus,
        summary,
        dueNow: m2(Decimal.max(dueNow, 0)),
        canReceive: reason === null,
        reason,
      };
    });
  }

  private openView(d: OpenDue, lines: readonly ScheduleLine[]) {
    const line = lines.find((l) => l.id === d.id);
    return {
      id: d.id,
      seq: d.seq,
      dueType: (line?.dueType ?? d.dueType) as ScheduleLine['dueType'],
      partNo: line?.partNo ?? 1,
      partCount: line?.partCount ?? 1,
      label: line?.label ?? null,
      dueDate: d.dueDate,
      milestoneKey: line?.milestoneKey ?? null,
      chargeKey: d.chargeKey,
      amount: d.amount,
      paidAmount: d.paidAmount,
      waivedAmount: d.waivedAmount,
      status: dueStatus(d, this.today()),
      left: m2(new Decimal(d.amount).minus(d.paidAmount).minus(d.waivedAmount)),
    };
  }

  /** What a payment would settle (server-side; the screen never sums money). */
  async preview(repo: RepoContext, input: AllocationPreviewRequest): Promise<AllocationPreview> {
    const { booking } = await this.target(repo, input.bookingId);
    const date = input.receiptDate ?? this.today();
    const { lateFees } = await this.settings(repo.tenantId);
    const dues = await this.openDues(repo, booking.id);
    const lines = await this.bookings.scheduleRows(repo, booking.id, this.today());
    let out: ReturnType<typeof allocate>;
    try {
      out = allocate(dues, String(input.amount), date, lateFees);
    } catch (e) {
      if (e instanceof PlanError) throw invalid('amount', e.message, 'too_small');
      throw e;
    }
    const after = dues.map((d) => {
      const l = out.lines.find((x) => x.scheduleId === d.id);
      return l ? { ...d, paidAmount: m2(new Decimal(d.paidAmount).plus(l.amount)) } : d;
    });
    return {
      lines: out.lines.map((l) => {
        const v = this.openView(
          dues.find((d) => d.id === l.scheduleId)!,
          lines,
        );
        return {
          id: v.id,
          seq: v.seq,
          dueType: v.dueType,
          partNo: v.partNo,
          partCount: v.partCount,
          label: v.label,
          dueDate: v.dueDate,
          amount: l.amount,
          full: l.full,
        };
      }),
      allocated: out.allocated,
      advance: out.advance,
      amountInWords: this.words(m2(String(input.amount))),
      openDues: dues.map((d) => this.openView(d, lines)),
      nextDue: saleSummary(after, date).nextDue,
    };
  }

  async depositAccounts(repo: RepoContext) {
    return this.deps.accounting.cashBankAccounts(repo);
  }

  // ---------------------------------------------------------------- receiving

  /** Adds allocations and raises the dues' paid amounts (rows locked by the booking lock). */
  /**
   * Whose account money of a booking goes to: the sale's (else the booking's) primary customer,
   * on customer advances — or on the receivable once the sale's revenue was recognised.
   */
  async postingTarget(repo: RepoContext, bookingId: string) {
    const [row] = await repo.tx
      .select({
        bookingParty: reBookings.partyId,
        saleParty: reSales.partyId,
        revenue: reSales.revenueVoucherId,
      })
      .from(reBookings)
      .leftJoin(reSales, and(eq(reSales.bookingId, reBookings.id), isNull(reSales.deletedAt)))
      .where(eq(reBookings.id, bookingId));
    const partyId = row?.saleParty ?? row?.bookingParty;
    if (!partyId) throw new AppError('INVALID_STATE', 'The booking has no customer');
    const accountId = await this.deps.accounting.mapping(
      repo,
      row?.revenue ? RECEIVABLE_MAPPING : ADVANCE_MAPPING,
    );
    return { partyId, accountId };
  }

  /**
   * What the customer has paid towards the price and still holds with us: live receipts less
   * what went to penalties (late fees, charges — already income).
   */
  async heldAdvance(repo: RepoContext, bookingId: string): Promise<string> {
    const [r] = await repo.tx
      .execute<{ received: string; penalties: string }>(
        sql`select
            (select coalesce(sum(amount), 0) from re_collections
              where booking_id = ${bookingId} and status in ('received', 'cleared') and deleted_at is null)::text as received,
            (select coalesce(sum(amount), 0) from re_collection_allocations
              where booking_id = ${bookingId} and reversed_at is null and voucher_id is not null)::text as penalties`,
      )
      .then((x) => x.rows);
    return m2(new Decimal(r?.received ?? '0').minus(r?.penalties ?? '0'));
  }

  private async applyLines(
    repo: RepoContext,
    c: { id: string; bookingId: string; docNo?: string },
    lines: readonly AllocationLine[],
    source: 'receipt' | 'advance',
    date: string,
  ) {
    const now = this.now();
    let target: { partyId: string; accountId: string } | null = null;
    for (const l of lines) {
      const [due] = await repo.tx
        .update(reSchedules)
        .set({
          paidAmount: sql`${reSchedules.paidAmount} + ${l.amount}::numeric`,
          status: sql`case when ${reSchedules.paidAmount} + ${l.amount}::numeric + ${reSchedules.waivedAmount} >= ${reSchedules.amount} then 'settled' else 'open' end`,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(reSchedules.id, l.scheduleId))
        .returning();
      // A late fee or charge paid is income now, VAT paid is owed to the government (P8-01):
      // either way out of the customer's account.
      let voucherId: string | null = null;
      const vat = isVatDue(due!);
      const income = vat ? VAT_OUTPUT_MAPPING : penaltyIncomeMapping(due!.dueType, due!.chargeKey);
      if (income) {
        target ??= await this.postingTarget(repo, c.bookingId);
        const what = vat ? 'VAT' : (due!.chargeKey ?? due!.dueType);
        const narration = `${what} paid${c.docNo ? ` · ${c.docNo}` : ''}`;
        voucherId = (
          await this.deps.accounting.post(repo, {
            voucherType: 'journal',
            postingDate: date,
            narration,
            partyId: target.partyId,
            sourceEntity: COLLECTION_ENTITY,
            sourceId: c.id,
            lines: [
              { accountId: target.accountId, partyId: target.partyId, debit: l.amount, narration },
              {
                accountId: await this.deps.accounting.mapping(repo, income),
                credit: l.amount,
                narration,
              },
            ],
          })
        ).voucherId;
      }
      await repo.tx.insert(reCollectionAllocations).values({
        voucherId,
        ...this.re.stamp(repo),
        collectionId: c.id,
        scheduleId: l.scheduleId,
        bookingId: c.bookingId,
        amount: l.amount,
        dueType: due!.dueType,
        partNo: due!.partNo,
        partCount: due!.partCount,
        dueDate: due!.dueDate,
        source,
        appliedOn: date,
      });
    }
  }

  /**
   * Applies the booking's advances (oldest receipt first) to the dues already due on `date`.
   * Called before a new receipt is allocated and by the daily job. Returns what was applied.
   */
  async applyAdvance(repo: RepoContext, bookingId: string, date = this.today()) {
    const advances = await repo.tx
      .select()
      .from(reCollections)
      .where(
        and(
          eq(reCollections.bookingId, bookingId),
          gt(reCollections.advanceAmount, '0'),
          inArray(reCollections.status, ['received', 'cleared']),
          isNull(reCollections.deletedAt),
        ),
      )
      .orderBy(asc(reCollections.receiptDate), asc(reCollections.createdAt))
      .for('update');
    let applied = new Decimal(0);
    for (const c of advances) {
      const dues = await this.openDues(repo, bookingId);
      if (!dues.some((d) => d.dueDate !== null && d.dueDate <= date)) break;
      const out = allocate(dues, m2(c.advanceAmount), date);
      if (new Decimal(out.allocated).isZero()) continue;
      await this.applyLines(repo, c, out.lines, 'advance', date);
      await repo.tx
        .update(reCollections)
        .set({
          advanceAmount: out.advance,
          allocatedAmount: sql`${reCollections.allocatedAmount} + ${out.allocated}::numeric`,
          updatedAt: this.now(),
        })
        .where(eq(reCollections.id, c.id));
      applied = applied.plus(out.allocated);
    }
    return m2(applied);
  }

  /** Bookings with advance left and dues already due on `date` (the job's work list). */
  async bookingsWithAdvance(repo: RepoContext, date = this.today(), limit = 500) {
    const rows = await repo.tx
      .selectDistinct({ bookingId: reCollections.bookingId })
      .from(reCollections)
      .innerJoin(
        reSchedules,
        and(
          eq(reSchedules.bookingId, reCollections.bookingId),
          eq(reSchedules.status, 'open'),
          isNull(reSchedules.deletedAt),
          sql`${reSchedules.dueDate} <= ${date}`,
        ),
      )
      .where(
        and(
          gt(reCollections.advanceAmount, '0'),
          inArray(reCollections.status, ['received', 'cleared']),
          isNull(reCollections.deletedAt),
        ),
      )
      .limit(limit);
    return rows.map((r) => r.bookingId);
  }

  /**
   * Saves a money receipt (`re.collection.create`; manual allocation needs
   * `re.collection.allocate`, checked by the route). With an `Idempotency-Key`, a retry returns
   * the receipt saved the first time (`replayed`), and the same key with another request is
   * refused.
   */
  async receive(
    repo: RepoContext,
    input: CreateCollectionRequest,
    idempotencyKey?: string | null,
  ): Promise<{ detail: CollectionDetail; replayed: boolean }> {
    const companyId = companyOf(repo);
    const hash = requestHash(input);
    if (idempotencyKey) {
      await repo.tx.execute(
        sql`select pg_advisory_xact_lock(hashtext(${`${companyId}:re.collection:${idempotencyKey}`}))`,
      );
      const [done] = await repo.tx
        .select({ id: reCollections.id, hash: reCollections.requestHash })
        .from(reCollections)
        .where(
          and(
            eq(reCollections.companyId, companyId),
            eq(reCollections.idempotencyKey, idempotencyKey),
          ),
        );
      if (done) {
        if (done.hash !== hash)
          throw new AppError(
            'DUPLICATE',
            'This Idempotency-Key was already used for another receipt',
            { rule: 'idempotency_key_reused' },
          );
        return { detail: await this.detail(repo, done.id), replayed: true };
      }
    }
    const amount = m2(String(input.amount));
    if (new Decimal(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    const { booking, sale, reason } = await this.target(repo, input.bookingId, true);
    if (reason) throw rule('cannot_receive', reason);
    const today = this.today();
    const settings = await this.settings(repo.tenantId);
    if (input.receiptDate > today)
      throw invalid('receiptDate', 'A receipt can’t be dated in the future', 'future');
    if (input.receiptDate < today && !settings.backdate)
      throw invalid(
        'receiptDate',
        'Back-dated receipts are switched off in the settings',
        'backdate_off',
      );
    const mode = input.mode;
    const instrument = INSTRUMENT_MODES.includes(mode);
    const payerId = input.payerPartyId ?? sale?.partyId ?? booking.partyId;
    if (!payerId) throw invalid('payerPartyId', 'Choose who paid', 'required');
    const [payer] = await repo.tx
      .select({ id: coreParties.id, name: coreParties.name })
      .from(coreParties)
      .where(and(eq(coreParties.id, payerId), isNull(coreParties.deletedAt)));
    if (!payer) throw invalid('payerPartyId', 'Unknown payer', 'invalid');
    let depositName: string | null = null;
    if (!instrument) {
      const accounts = await this.deps.accounting.cashBankAccounts(repo);
      const acc = accounts.find((a) => a.id === input.depositAccountId);
      if (!acc) throw invalid('depositAccountId', 'Choose a cash or bank account', 'required');
      depositName = acc.name;
    }

    // Advance from earlier receipts goes first, so this money meets the dues still open.
    await this.applyAdvance(repo, booking.id, input.receiptDate);
    const dues = await this.openDues(repo, booking.id);
    let lines: AllocationLine[];
    let allocated: string;
    let advance: string;
    if (input.allocations) {
      const check = checkManualAllocation(
        dues,
        amount,
        input.allocations.map((a) => ({ scheduleId: a.scheduleId, amount: m2(String(a.amount)) })),
      );
      if (check.issues.length)
        throw new AppError('VALIDATION_FAILED', check.issues[0]!.message, {
          details: check.issues,
        });
      lines = input.allocations.map((a) => {
        const d = dues.find((x) => x.id === a.scheduleId)!;
        const left = new Decimal(d.amount).minus(d.paidAmount).minus(d.waivedAmount);
        return {
          scheduleId: a.scheduleId,
          amount: m2(String(a.amount)),
          full: left.eq(String(a.amount)),
        };
      });
      allocated = check.allocated;
      advance = check.advance;
    } else {
      ({ lines, allocated, advance } = allocate(
        dues,
        amount,
        input.receiptDate,
        settings.lateFees,
      ));
    }

    const [unit] = await repo.tx
      .select({ code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, booking.unitId));
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId,
        docType: MONEY_RECEIPT_DOC_TYPE,
        date: input.receiptDate,
      })
    ).number;
    const id = this.re.stamp(repo).id;
    const target = await this.postingTarget(repo, booking.id);
    const narration = `Money receipt ${docNo} · ${unit?.code ?? ''} · ${payer.name}`;
    let chequeId: string | null;
    let voucherId: string | null;
    if (instrument) {
      const cheque = await this.deps.cheques.receive(repo, {
        chequeNo: input.chequeNo!.trim(),
        chequeDate: input.chequeDate!,
        amount,
        counterAccountId: target.accountId,
        partyId: target.partyId,
        drawerBank: input.bankName?.trim() || null,
        receivedOn: input.receiptDate,
        narration,
      });
      chequeId = cheque.id;
      voucherId = cheque.voucherId;
    } else {
      const posted = await this.deps.accounting.post(repo, {
        voucherType: 'receipt',
        postingDate: input.receiptDate,
        narration,
        partyId: target.partyId,
        sourceEntity: COLLECTION_ENTITY,
        sourceId: id,
        lines: [
          { accountId: input.depositAccountId!, debit: amount, narration },
          { accountId: target.accountId, partyId: target.partyId, credit: amount, narration },
        ],
      });
      chequeId = null;
      voucherId = posted.voucherId;
    }
    const stamp = this.re.stamp(repo);
    await repo.tx.insert(reCollections).values({
      ...stamp,
      id,
      docNo,
      receiptDate: input.receiptDate,
      bookingId: booking.id,
      saleId: sale?.id ?? null,
      projectId: booking.projectId,
      unitId: booking.unitId,
      payerPartyId: payer.id,
      amount,
      allocatedAmount: allocated,
      advanceAmount: advance,
      mode,
      depositAccountId: instrument ? null : input.depositAccountId!,
      bankName: input.bankName?.trim() || null,
      branch: input.branch?.trim() || null,
      chequeNo: input.chequeNo?.trim() || null,
      chequeDate: instrument ? input.chequeDate! : null,
      referenceNo: input.referenceNo?.trim() || null,
      provider: input.provider?.trim() || null,
      senderNo: input.senderNo?.trim() || null,
      chequeId,
      voucherId,
      status: 'received',
      manual: !!input.allocations,
      remarks: input.remarks?.trim() || null,
      locale: input.locale ?? 'en',
      idempotencyKey: idempotencyKey ?? null,
      requestHash: hash,
    });
    await this.applyLines(
      repo,
      { id, bookingId: booking.id, docNo },
      lines,
      'receipt',
      input.receiptDate,
    );
    await this.re.audit(repo, 'create', COLLECTION_ENTITY, id, {
      docNo,
      amount,
      mode,
      allocated,
      advance,
      booking: booking.docNo,
      sale: sale?.docNo ?? null,
      deposit: depositName,
      chequeNo: input.chequeNo ?? null,
    });
    await publish(
      repo,
      collectionReceived,
      {
        collectionId: id,
        docNo,
        bookingId: booking.id,
        saleId: sale?.id ?? null,
        payerPartyId: payer.id,
        amount,
        mode,
        receiptDate: input.receiptDate,
        locale: input.locale ?? 'en',
        companyId,
      },
      { aggregate: COLLECTION_ENTITY, aggregateId: id },
    );
    for (const fn of this.received) await fn(repo, booking.id);
    return { detail: await this.detail(repo, id), replayed: false };
  }

  // ---------------------------------------------------------------- reversal

  private async collection(repo: RepoContext, id: string, lock = false): Promise<Collection> {
    const q = repo.tx
      .select()
      .from(reCollections)
      .where(
        and(
          eq(reCollections.id, id),
          eq(reCollections.companyId, companyOf(repo)),
          isNull(reCollections.deletedAt),
        ),
      );
    const [c] = lock ? await q.for('update') : await q;
    if (!c) throw new AppError('NOT_FOUND', 'Money receipt not found');
    await this.re.project(repo, c.projectId); // project row scope
    return c;
  }

  /** The receipt's live allocations come off the dues (which open again); rows stay. */
  private async reverseAllocations(repo: RepoContext, c: Collection, reason: string) {
    const now = this.now();
    const live = await repo.tx
      .select()
      .from(reCollectionAllocations)
      .where(
        and(
          eq(reCollectionAllocations.collectionId, c.id),
          isNull(reCollectionAllocations.reversedAt),
        ),
      );
    for (const a of live) {
      if (a.voucherId)
        await this.deps.accounting.reverse(repo, a.voucherId, `${reason} (${c.docNo})`);
      await repo.tx
        .update(reSchedules)
        .set({
          paidAmount: sql`${reSchedules.paidAmount} - ${a.amount}::numeric`,
          status: sql`case when ${reSchedules.status} = 'cancelled' then 'cancelled' else 'open' end`,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(reSchedules.id, a.scheduleId));
      await repo.tx
        .update(reCollectionAllocations)
        .set({ reversedAt: now, reversalReason: reason.slice(0, 500), updatedAt: now })
        .where(eq(reCollectionAllocations.id, a.id));
    }
    return live.length;
  }

  /**
   * The cheque register changed one of our cheques (same transaction): cleared → the receipt is
   * cleared; its clearing reversed → received again; bounced or cancelled → the receipt's
   * allocations are reversed and its dues open again.
   */
  async onCheque(repo: RepoContext, change: ChequeChange) {
    const [c] = await repo.tx
      .select()
      .from(reCollections)
      .where(and(eq(reCollections.chequeId, change.chequeId), isNull(reCollections.deletedAt)))
      .for('update');
    if (!c) return;
    const now = this.now();
    if (change.status === 'cleared' || change.status === 'pending') {
      await repo.tx
        .update(reCollections)
        .set({
          status: change.status === 'cleared' ? 'cleared' : 'received',
          clearedOn: change.status === 'cleared' ? change.date : null,
          updatedAt: now,
          updatedBy: repo.userId,
          version: sql`${reCollections.version} + 1`,
        })
        .where(eq(reCollections.id, c.id));
      await this.re.audit(repo, 'transition', COLLECTION_ENTITY, c.id, {
        to: change.status === 'cleared' ? 'cleared' : 'received',
        chequeNo: c.chequeNo,
        date: change.date,
      });
      return;
    }
    const bounced = change.status === 'bounced';
    const reason = `${bounced ? 'Cheque bounced' : 'Cheque cancelled'}${change.reason ? `: ${change.reason}` : ''}`;
    await this.reverseAllocations(repo, c, reason);
    await repo.tx
      .update(reCollections)
      .set({
        status: bounced ? 'bounced' : 'cancelled',
        bouncedOn: bounced ? change.date : null,
        cancelledOn: bounced ? null : change.date,
        cancelReason: change.reason,
        advanceAmount: '0',
        updatedAt: now,
        updatedBy: repo.userId,
        version: sql`${reCollections.version} + 1`,
      })
      .where(eq(reCollections.id, c.id));
    await this.re.audit(repo, 'transition', COLLECTION_ENTITY, c.id, {
      to: bounced ? 'bounced' : 'cancelled',
      chequeNo: c.chequeNo,
      date: change.date,
      reason: change.reason,
    });
    if (bounced) {
      const charge = moneySetting(
        ((await this.deps.settings?.(repo.tenantId)) ?? {})[BOUNCE_CHARGE_SETTING],
        '0',
      );
      if (new Decimal(charge).gt(0))
        await this.addCharge(repo, c.bookingId, 'bounce', charge, change.date);
    }
  }

  /** A charge due on a booking (bounce charge, transfer fee, late fee): after its other dues. */
  async addCharge(
    repo: RepoContext,
    bookingId: string,
    chargeKey: 'bounce' | 'transfer_fee' | 'late_fee',
    amount: string,
    dueDate: string,
  ) {
    const [last] = await repo.tx
      .select({ seq: sql<number>`coalesce(max(${reSchedules.seq}), 0)::int` })
      .from(reSchedules)
      .where(and(eq(reSchedules.bookingId, bookingId), isNull(reSchedules.deletedAt)));
    const [b] = await repo.tx
      .select({ projectId: reBookings.projectId })
      .from(reBookings)
      .where(eq(reBookings.id, bookingId));
    const [sale] = await repo.tx
      .select({ id: reSales.id })
      .from(reSales)
      .where(and(eq(reSales.bookingId, bookingId), isNull(reSales.deletedAt)));
    const [row] = await repo.tx
      .insert(reSchedules)
      .values({
        ...this.re.stamp(repo),
        bookingId,
        saleId: sale?.id ?? null,
        projectId: b!.projectId,
        seq: (last?.seq ?? 0) + 1,
        dueType: 'charge',
        chargeKey,
        dueDate,
        amount: m2(amount),
      })
      .returning({ id: reSchedules.id });
    await this.re.audit(repo, 'create', 'real_estate.schedule', row!.id, {
      chargeKey,
      amount: m2(amount),
      dueDate,
    });
    return row!.id;
  }

  /**
   * Cancels a receipt (`re.collection.cancel`, reason required): cash/bank → its voucher is
   * reversed and its allocations come off; a cheque not cleared yet → cancelled in the cheque
   * register (which tells `onCheque`). A cleared cheque is refunded through a sale cancellation.
   */
  async cancel(repo: RepoContext, id: string, input: CancelCollectionRequest) {
    const c = await this.collection(repo, id, true);
    if (c.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this receipt; reload it');
    if (c.status === 'cancelled' || c.status === 'bounced')
      throw new AppError('INVALID_STATE', `Receipt ${c.docNo} is already ${c.status}`);
    const reason = input.reason.trim();
    const date = this.today();
    if (c.chequeId) {
      if (c.status === 'cleared')
        throw rule(
          'cheque_cleared',
          `The cheque of ${c.docNo} has cleared: reverse its clearing in the cheque register first`,
        );
      await this.deps.cheques.cancel(repo, c.chequeId, reason, date);
      const after = await this.collection(repo, id);
      if (after.status !== 'cancelled')
        await this.onCheque(repo, {
          chequeId: c.chequeId,
          status: 'cancelled',
          date,
          reason,
          charges: null,
        });
    } else {
      if (c.voucherId)
        await this.deps.accounting.reverse(
          repo,
          c.voucherId,
          `Receipt ${c.docNo} cancelled: ${reason}`,
        );
      await this.reverseAllocations(repo, c, `Receipt cancelled: ${reason}`);
      await repo.tx
        .update(reCollections)
        .set({
          status: 'cancelled',
          cancelledOn: date,
          cancelReason: reason,
          advanceAmount: '0',
          updatedAt: this.now(),
          updatedBy: repo.userId,
          version: sql`${reCollections.version} + 1`,
        })
        .where(eq(reCollections.id, c.id));
      await this.re.audit(repo, 'transition', COLLECTION_ENTITY, c.id, { to: 'cancelled', reason });
    }
    return this.detail(repo, id);
  }

  // ---------------------------------------------------------------- views

  private listQuery(repo: RepoContext) {
    return repo.tx
      .select({
        c: reCollections,
        payerName: coreParties.name,
        unitCode: reUnits.code,
        saleNo: reSales.docNo,
      })
      .from(reCollections)
      .innerJoin(coreParties, eq(coreParties.id, reCollections.payerPartyId))
      .innerJoin(reUnits, eq(reUnits.id, reCollections.unitId))
      .leftJoin(reSales, eq(reSales.id, reCollections.saleId));
  }

  private item(r: {
    c: Collection;
    payerName: string;
    unitCode: string;
    saleNo: string | null;
  }): CollectionListItem {
    const c = r.c;
    return {
      id: c.id,
      docNo: c.docNo,
      receiptDate: c.receiptDate,
      mode: c.mode as CollectionMode,
      amount: m2(c.amount),
      allocated: m2(c.allocatedAmount),
      advance: m2(c.advanceAmount),
      status: c.status as CollectionListItem['status'],
      chequeNo: c.chequeNo,
      chequeDate: c.chequeDate,
      pdc: !!c.chequeDate && c.chequeDate > c.receiptDate,
      payerName: r.payerName,
      unitCode: r.unitCode,
      saleDocNo: r.saleNo,
    };
  }

  async list(repo: RepoContext, bookingId: string): Promise<CollectionListItem[]> {
    const rows = await this.listQuery(repo)
      .where(and(eq(reCollections.bookingId, bookingId), isNull(reCollections.deletedAt)))
      .orderBy(desc(reCollections.receiptDate), desc(reCollections.createdAt));
    return rows.map((r) => this.item(r));
  }

  /** Today's last receipts by this user (reprint on the empty screen). */
  async recent(repo: RepoContext, limit = 5): Promise<CollectionListItem[]> {
    const rows = await this.listQuery(repo)
      .where(
        and(
          eq(reCollections.companyId, companyOf(repo)),
          eq(reCollections.receiptDate, this.today()),
          repo.userId ? eq(reCollections.createdBy, repo.userId) : sql`false`,
          isNull(reCollections.deletedAt),
        ),
      )
      .orderBy(desc(reCollections.createdAt))
      .limit(limit);
    return rows.map((r) => this.item(r));
  }

  async detail(repo: RepoContext, id: string): Promise<CollectionDetail> {
    const c = await this.collection(repo, id);
    const [row] = await this.listQuery(repo).where(eq(reCollections.id, id));
    const allocs = await repo.tx
      .select({ a: reCollectionAllocations, s: reSchedules })
      .from(reCollectionAllocations)
      .innerJoin(reSchedules, eq(reSchedules.id, reCollectionAllocations.scheduleId))
      .where(eq(reCollectionAllocations.collectionId, id))
      .orderBy(asc(reCollectionAllocations.createdAt), asc(reSchedules.seq));
    const [booking] = await repo.tx
      .select({ docNo: reBookings.docNo })
      .from(reBookings)
      .where(eq(reBookings.id, c.bookingId));
    const [project] = await repo.tx
      .select({ name: reProjects.name })
      .from(reProjects)
      .where(eq(reProjects.id, c.projectId));
    const [deposit] = c.depositAccountId
      ? (await this.deps.accounting.cashBankAccounts(repo)).filter(
          (a) => a.id === c.depositAccountId,
        )
      : [];
    const voucher = c.voucherId
      ? await repo.tx.execute<{ doc_no: string | null }>(
          sql`select doc_no from acc_vouchers where id = ${c.voucherId}`,
        )
      : null;
    const summary = await this.summary(repo, c.bookingId);
    const allocations: AllocationView[] = allocs.map(({ a, s }) => ({
      scheduleId: s.id,
      seq: s.seq,
      dueType: s.dueType as AllocationView['dueType'],
      partNo: s.partNo,
      partCount: s.partCount,
      label: s.label,
      dueDate: s.dueDate,
      amount: m2(a.amount),
      source: a.source as 'receipt' | 'advance',
      appliedOn: a.appliedOn,
      reversed: a.reversedAt !== null,
    }));
    return {
      ...this.item(row!),
      version: c.version,
      amountInWords: this.words(m2(c.amount)),
      booking: { id: c.bookingId, docNo: booking?.docNo ?? null },
      sale: c.saleId && row?.saleNo ? { id: c.saleId, docNo: row.saleNo } : null,
      projectName: project?.name ?? '',
      payerId: c.payerPartyId,
      depositAccount: deposit ? { id: deposit.id, name: deposit.name } : null,
      bankName: c.bankName,
      branch: c.branch,
      referenceNo: c.referenceNo,
      provider: c.provider,
      senderNo: c.senderNo,
      voucherDocNo: voucher?.rows[0]?.doc_no ?? null,
      manual: c.manual,
      remarks: c.remarks,
      cancelReason: c.cancelReason,
      allocations,
      overdueAfter: summary.overdue,
      nextDue: summary.nextDue,
    };
  }
}
