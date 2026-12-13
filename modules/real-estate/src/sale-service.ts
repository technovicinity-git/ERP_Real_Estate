// Sales (08-MODULES/real-estate.md §3.3; wireframe re-sale-360.md; P5-09). A sale is made from a
// confirmed booking by the booking workflow's `convert` transition: the unit becomes `sold`, the
// sale is numbered (`re.sale`), the booking's applicants and nominees are copied (later
// transfers change the sale, not the booking) and the booking's schedule and receipts point at
// the sale. Sale 360° shows everything about the sale with cards computed here.
import {
  AppError,
  type ProgressStatus,
  type SaleAfter,
  type SaleDetail,
  type SaleStatus,
  type TimelineEntry,
  type UpdateSaleRequest,
} from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import type { RepoContext } from '@nexus/db';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import type { BookingService, NumberIssuer, TransitionHookContext } from './booking-service.js';
import { BOOKING_ENTITY } from './booking-service.js';
import { COLLECTION_ENTITY, type CollectionService } from './collection-service.js';
import { saleCreated } from './events.js';
import {
  reBookingApplicants,
  reBookingNominees,
  reCollections,
  reFloors,
  reProjects,
  reSaleApplicants,
  reSaleNominees,
  reSales,
  reSchedules,
  reUnits,
} from './schema.js';
import type { RealEstateService } from './service.js';

export const SALE_DOC_TYPE = 're.sale';
export const SALE_ENTITY = 'real_estate.sale';

export interface SaleDeps {
  numbering: NumberIssuer;
  now?: () => Date;
}

const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};

/** Scalar audit values only (timeline details). */
function scalars(after: unknown): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (!after || typeof after !== 'object') return out;
  for (const [k, v] of Object.entries(after as Record<string, unknown>)) {
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v))
      out[k] = v as string | number | boolean | null;
  }
  return out;
}

export class SaleService {
  private readonly now: () => Date;
  /** Transfers, registration, handover… (the after-sale service, wired after construction). */
  private after:
    ((repo: RepoContext, saleId: string, bookingId: string) => Promise<SaleAfter>) | null = null;

  /** Same-transaction listeners after a sale is made (commissions, P5-13). */
  private readonly made: ((
    repo: RepoContext,
    bookingId: string,
    saleId: string,
  ) => Promise<void>)[] = [];

  onSaleMade(fn: (repo: RepoContext, bookingId: string, saleId: string) => Promise<void>) {
    this.made.push(fn);
  }

  useAfter(fn: (repo: RepoContext, saleId: string, bookingId: string) => Promise<SaleAfter>) {
    this.after = fn;
  }

  constructor(
    private readonly re: RealEstateService,
    private readonly bookings: BookingService,
    private readonly collections: CollectionService,
    private readonly deps: SaleDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * `real_estate.booking.convert` (transition `convert`, `wf.booking.convert`): makes the sale.
   * The unit goes booked → sold through the status service.
   */
  async onConvert(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.bookings.booking(repo, ctx.recordId, true);
    if (!b.docNo || !b.partyId) throw new AppError('INVALID_STATE', 'The booking isn’t confirmed');
    const [existing] = await repo.tx
      .select({ docNo: reSales.docNo })
      .from(reSales)
      .where(and(eq(reSales.bookingId, b.id), isNull(reSales.deletedAt)));
    if (existing)
      throw new AppError('INVALID_STATE', `Sale ${existing.docNo} was already made from it`);
    await this.re.changeStatus(repo, b.unitId, 'sold', {
      reason: 'Sale made from the booking',
      sourceEntity: 're.sale',
      sourceId: b.id,
    });
    const today = this.collections.today();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: SALE_DOC_TYPE,
        date: today,
      })
    ).number;
    const stamp = this.re.stamp(repo);
    await repo.tx.insert(reSales).values({
      ...stamp,
      docNo,
      bookingId: b.id,
      projectId: b.projectId,
      unitId: b.unitId,
      partyId: b.partyId,
      saleDate: today,
      agreementDate: today,
      totalPrice: b.amount,
      salespersonId: b.salespersonId,
      agentId: b.agentId,
      note: b.note,
    });
    const applicants = await repo.tx
      .select()
      .from(reBookingApplicants)
      .where(and(eq(reBookingApplicants.bookingId, b.id), isNull(reBookingApplicants.deletedAt)))
      .orderBy(asc(reBookingApplicants.seq));
    if (applicants.length)
      await repo.tx.insert(reSaleApplicants).values(
        applicants.map((a, i) => ({
          ...this.re.stamp(repo),
          saleId: stamp.id,
          partyId: a.partyId,
          role: a.role,
          sortOrder: i,
        })),
      );
    const nominees = await repo.tx
      .select()
      .from(reBookingNominees)
      .where(and(eq(reBookingNominees.bookingId, b.id), isNull(reBookingNominees.deletedAt)))
      .orderBy(asc(reBookingNominees.createdAt));
    if (nominees.length)
      await repo.tx.insert(reSaleNominees).values(
        nominees.map((n, i) => ({
          ...this.re.stamp(repo),
          saleId: stamp.id,
          name: n.name,
          relation: n.relation,
          sharePercent: n.sharePercent,
          phone: n.phone,
          nid: n.nid,
          sortOrder: i,
        })),
      );
    await repo.tx
      .update(reSchedules)
      .set({ saleId: stamp.id })
      .where(eq(reSchedules.bookingId, b.id));
    await repo.tx
      .update(reCollections)
      .set({ saleId: stamp.id })
      .where(eq(reCollections.bookingId, b.id));
    await this.re.audit(repo, 'create', SALE_ENTITY, stamp.id, {
      docNo,
      booking: b.docNo,
      totalPrice: b.amount,
    });
    await publish(
      repo,
      saleCreated,
      {
        saleId: stamp.id,
        docNo,
        bookingId: b.id,
        unitId: b.unitId,
        projectId: b.projectId,
        partyId: b.partyId,
        totalPrice: b.amount,
        companyId: companyOf(repo),
      },
      { aggregate: SALE_ENTITY, aggregateId: stamp.id },
    );
    for (const fn of this.made) await fn(repo, b.id, stamp.id);
  }

  /** The sale made from a booking (booking page "Open sale"). */
  async ofBooking(repo: RepoContext, bookingId: string) {
    await this.bookings.booking(repo, bookingId);
    const [s] = await repo.tx
      .select({ id: reSales.id, docNo: reSales.docNo })
      .from(reSales)
      .where(and(eq(reSales.bookingId, bookingId), isNull(reSales.deletedAt)));
    return s ?? null;
  }

  private async sale(repo: RepoContext, id: string) {
    const [s] = await repo.tx
      .select()
      .from(reSales)
      .where(
        and(eq(reSales.id, id), eq(reSales.companyId, companyOf(repo)), isNull(reSales.deletedAt)),
      );
    if (!s) throw new AppError('NOT_FOUND', 'Sale not found');
    await this.re.project(repo, s.projectId); // project row scope
    return s;
  }

  /** Sale 360° (wireframe re-sale-360): header, cards, schedule, receipts, history. */
  async detail(repo: RepoContext, id: string): Promise<SaleDetail> {
    const s = await this.sale(repo, id);
    const today = this.collections.today();
    const [unit] = await repo.tx
      .select({
        id: reUnits.id,
        code: reUnits.code,
        sizeSft: reUnits.sizeSft,
        floorLabel: reFloors.label,
      })
      .from(reUnits)
      .leftJoin(reFloors, eq(reFloors.id, reUnits.floorId))
      .where(eq(reUnits.id, s.unitId));
    const [project] = await repo.tx
      .select({ id: reProjects.id, code: reProjects.code, name: reProjects.name })
      .from(reProjects)
      .where(eq(reProjects.id, s.projectId));
    const applicants = await repo.tx.execute<{
      party_id: string;
      role: 'primary' | 'co_applicant';
      code: string;
      name: string;
      phone: string | null;
      nid: string | null;
    }>(
      sql`select a.party_id, a.role, p.code, p.name, p.phone, p.nid
          from re_sale_applicants a join parties p on p.id = a.party_id
          where a.sale_id = ${s.id} and a.deleted_at is null order by a.sort_order`,
    );
    const nominees = await repo.tx
      .select()
      .from(reSaleNominees)
      .where(and(eq(reSaleNominees.saleId, s.id), isNull(reSaleNominees.deletedAt)))
      .orderBy(asc(reSaleNominees.sortOrder));
    const [booking] = await repo.tx
      .execute<{ doc_no: string | null }>(
        sql`select doc_no from re_bookings where id = ${s.bookingId}`,
      )
      .then((r) => r.rows);
    const [schedule, collections, revisions, summary] = await Promise.all([
      this.bookings.scheduleRows(repo, s.bookingId, today),
      this.collections.list(repo, s.bookingId),
      this.bookings.revisions(repo, s.bookingId),
      this.collections.summary(repo, s.bookingId),
    ]);
    const bounced = collections.find((c) => c.status === 'bounced');
    const [bouncedRow] = bounced
      ? await repo.tx
          .select({ on: reCollections.bouncedOn })
          .from(reCollections)
          .where(eq(reCollections.id, bounced.id))
      : [];
    return {
      id: s.id,
      docNo: s.docNo,
      status: s.status as SaleStatus,
      version: s.version,
      saleDate: s.saleDate,
      agreementNo: s.agreementNo,
      agreementDate: s.agreementDate,
      note: s.note,
      booking: { id: s.bookingId, docNo: booking?.doc_no ?? null },
      project: project!,
      unit: {
        id: unit!.id,
        code: unit!.code,
        sizeSft: unit!.sizeSft,
        floorLabel: unit!.floorLabel,
      },
      applicants: applicants.rows.map((a) => ({
        partyId: a.party_id,
        role: a.role,
        code: a.code,
        name: a.name,
        phone: a.phone,
        nid: a.nid,
      })),
      nominees: nominees.map((n) => ({
        name: n.name,
        relation: n.relation,
        sharePercent: String(Number(n.sharePercent)),
        phone: n.phone,
        nid: n.nid,
      })),
      registrationStatus: s.registrationStatus as ProgressStatus,
      handoverStatus: s.handoverStatus as ProgressStatus,
      summary,
      schedule,
      collections,
      revisions,
      bounced:
        bounced && bouncedRow?.on
          ? { chequeNo: bounced.chequeNo ?? '', date: bouncedRow.on }
          : null,
      after: this.after
        ? await this.after(repo, s.id, s.bookingId)
        : {
            transfers: [],
            registration: null,
            handover: null,
            cancellation: null,
            waivers: [],
            revenueOn: s.revenueOn,
            commission: null,
          },
    };
  }

  /** Agreement details (`re.sale.write`); the rest of a sale changes through its actions. */
  async update(repo: RepoContext, id: string, input: UpdateSaleRequest) {
    const s = await this.sale(repo, id);
    if (s.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this sale; reload it');
    if (s.status !== 'active')
      throw new AppError('INVALID_STATE', `Sale ${s.docNo} is ${s.status}`);
    const set: Partial<typeof reSales.$inferInsert> = {};
    if (input.agreementNo !== undefined) set.agreementNo = input.agreementNo?.trim() || null;
    if (input.agreementDate !== undefined) set.agreementDate = input.agreementDate ?? null;
    if (input.note !== undefined) set.note = input.note?.trim() || null;
    await repo.tx
      .update(reSales)
      .set({ ...set, updatedAt: this.now(), updatedBy: repo.userId, version: s.version + 1 })
      .where(eq(reSales.id, s.id));
    await this.re.audit(repo, 'update', SALE_ENTITY, s.id, {
      agreementNo: set.agreementNo ?? s.agreementNo,
      agreementDate: set.agreementDate ?? s.agreementDate,
    });
    return this.detail(repo, id);
  }

  /** Timeline: the audit trail of the booking, the sale and its receipts (newest first). */
  async timeline(repo: RepoContext, id: string): Promise<TimelineEntry[]> {
    const s = await this.sale(repo, id);
    const rows = await repo.tx.execute<{
      created_at: Date | string;
      entity: string;
      record_id: string;
      action: string;
      after: unknown;
      actor: string | null;
    }>(
      sql`select a.at as created_at, a.entity, a.record_id, a.action, a.after, u.full_name as actor
          from audit_log a left join users u on u.id = a.user_id
          where a.company_id = ${s.companyId} and (
            (a.entity = ${SALE_ENTITY} and a.record_id = ${s.id})
            or (a.entity = ${BOOKING_ENTITY} and a.record_id = ${s.bookingId})
            or (a.entity = ${COLLECTION_ENTITY} and a.record_id in
                (select c.id::text from re_collections c where c.booking_id = ${s.bookingId})))
          order by a.at desc limit 200`,
    );
    return rows.rows.map((r) => ({
      at: new Date(r.created_at).toISOString(),
      entity: r.entity,
      recordId: r.record_id,
      action: r.action,
      details: scalars(r.after),
      actorName: r.actor,
    }));
  }
}
