// Rental (08-MODULES/real-estate.md §11; P5-15). A lease lets a unit to a tenant (a party): it is
// drafted in the generic form, then **activated** here — numbered (LS), the unit taken off sale
// (available → not for sale; a unit already not for sale or blocked stays), the security deposit
// invoiced. Rent is billed monthly in advance on the billing day: the daily job (or "Bill now")
// raises one invoice per month due — rent raised by the escalation % on each full lease year,
// plus the service charge — and posts it (Dr rent receivable / Cr rent income with the project
// cost centre, Cr service charge income; the deposit: Cr security deposits held). Rent receipts
// (money receipt series) pay the open invoices oldest first (Dr cash/bank / Cr rent receivable);
// paying more than is owed is refused. A receipt can be cancelled (its voucher reversed, the
// invoices re-opened). Ending a lease stops billing after its month; past the end date the job
// ends it by itself. V1: whole months, no proration, no rent advance, cheques banked at once.
import {
  AppError,
  type CancelRentReceiptRequest,
  Decimal,
  type EndLeaseRequest,
  type LeaseDetail,
  type ReceiveRentRequest,
  type RentInvoice,
  type RentReceipt,
  toBusinessDate,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import type { AccountingPublic } from '@nexus/module-accounting';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { NumberIssuer } from './booking-service.js';
import { MONEY_RECEIPT_DOC_TYPE } from './collection-service.js';
import { allocateRent, duePeriods, rentOn } from './rules.js';
import {
  coreParties,
  reLeases,
  reProjects,
  reRentAllocations,
  reRentInvoices,
  reRentReceipts,
  reUnits,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const LEASE_ENTITY = 'real_estate.lease';
export const RENT_INVOICE_ENTITY = 'real_estate.rent_invoice';
export const RENT_RECEIPT_ENTITY = 'real_estate.rent_receipt';
export const LEASE_DOC_TYPE = 're.lease';
export const RENT_INVOICE_DOC_TYPE = 're.rent_invoice';

export interface RentalDeps {
  accounting: AccountingPublic;
  numbering: NumberIssuer;
  now?: () => Date;
}

const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};
const rule = (code: string, message: string) =>
  new AppError('BUSINESS_RULE', message, { rule: code });
const invalid = (path: string, message: string, code = 'invalid') =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
/** Statuses a unit can be let from. */
const LETTABLE = ['available', 'not_for_sale', 'blocked'];

type Lease = typeof reLeases.$inferSelect;

export class RentalService {
  private readonly now: () => Date;

  constructor(
    private readonly re: RealEstateService,
    private readonly deps: RentalDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  private async lease(repo: RepoContext, id: string, lock = false): Promise<Lease> {
    const q = repo.tx
      .select()
      .from(reLeases)
      .where(
        and(
          eq(reLeases.id, id),
          eq(reLeases.companyId, companyOf(repo)),
          isNull(reLeases.deletedAt),
        ),
      );
    const [l] = lock ? await q.for('update') : await q;
    if (!l) throw new AppError('NOT_FOUND', 'Lease not found');
    await this.re.project(repo, l.projectId); // project scope
    return l;
  }

  private checkVersion(l: Lease, version: number) {
    if (l.version !== version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this lease; reload it');
  }

  private async bump(repo: RepoContext, id: string, set: Partial<typeof reLeases.$inferInsert>) {
    await repo.tx
      .update(reLeases)
      .set({
        ...set,
        version: sql`${reLeases.version} + 1`,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reLeases.id, id));
  }

  /** Draft → active: numbered, the unit off sale, the deposit invoiced, months due billed. */
  async activate(repo: RepoContext, id: string, version: number) {
    const l = await this.lease(repo, id, true);
    this.checkVersion(l, version);
    if (l.status !== 'draft') throw rule('lease_not_draft', 'This lease is already active');
    const [unit] = await repo.tx
      .select({ code: reUnits.code, status: reUnits.status, projectId: reUnits.projectId })
      .from(reUnits)
      .where(eq(reUnits.id, l.unitId));
    if (!unit || unit.projectId !== l.projectId)
      throw invalid('unit_id', 'The unit is not in this project');
    if (!LETTABLE.includes(unit.status))
      throw rule('unit_not_lettable', `${unit.code} is being sold; it can't be let`);
    const [other] = await repo.tx
      .select({ docNo: reLeases.docNo })
      .from(reLeases)
      .where(
        and(
          eq(reLeases.unitId, l.unitId),
          eq(reLeases.status, 'active'),
          isNull(reLeases.deletedAt),
        ),
      );
    if (other) throw rule('unit_let', `${unit.code} is already let (${other.docNo ?? ''})`);
    if (unit.status === 'available') {
      await this.re.changeStatus(repo, l.unitId, 'not_for_sale', {
        reason: 'Let to a tenant',
        sourceEntity: LEASE_ENTITY,
        sourceId: l.id,
      });
    }
    const today = this.today();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: LEASE_DOC_TYPE,
        date: today,
      })
    ).number;
    await this.bump(repo, id, { status: 'active', docNo, activatedOn: today });
    if (new Decimal(l.securityDeposit).gt(0)) {
      const date = l.startDate > today ? l.startDate : today;
      await this.raise(
        repo,
        { ...l, docNo },
        {
          kind: 'deposit',
          period: null,
          invoiceDate: today,
          dueDate: date,
          rent: m2(l.securityDeposit),
          serviceCharge: '0.00',
        },
      );
    }
    await this.re.audit(repo, 'transition', LEASE_ENTITY, id, { to: 'active', docNo });
    await this.billLease(repo, id);
    return this.detail(repo, id);
  }

  /** Raises and posts one invoice. */
  private async raise(
    repo: RepoContext,
    l: Lease,
    inv: {
      kind: 'rent' | 'deposit';
      period: string | null;
      invoiceDate: string;
      dueDate: string;
      rent: string;
      serviceCharge: string;
    },
  ) {
    const total = m2(new Decimal(inv.rent).plus(inv.serviceCharge));
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: RENT_INVOICE_DOC_TYPE,
        date: inv.invoiceDate,
      })
    ).number;
    const [project] = await repo.tx
      .select({ costCenterId: reProjects.costCenterId })
      .from(reProjects)
      .where(eq(reProjects.id, l.projectId));
    const [unit] = await repo.tx
      .select({ code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, l.unitId));
    const id = this.re.stamp(repo).id;
    const narration =
      inv.kind === 'deposit'
        ? `Security deposit ${docNo} · ${unit?.code ?? ''} · ${l.docNo ?? ''}`
        : `Rent ${inv.period} ${docNo} · ${unit?.code ?? ''} · ${l.docNo ?? ''}`;
    const credit =
      inv.kind === 'deposit'
        ? [
            {
              accountId: await this.deps.accounting.mapping(repo, 're.security_deposit_held'),
              partyId: l.tenantPartyId,
              credit: total,
              narration,
            },
          ]
        : [
            {
              accountId: await this.deps.accounting.mapping(repo, 're.rent_income'),
              costCenterId: project?.costCenterId ?? null,
              credit: m2(inv.rent),
              narration,
            },
            ...(new Decimal(inv.serviceCharge).gt(0)
              ? [
                  {
                    accountId: await this.deps.accounting.mapping(repo, 're.service_charge_income'),
                    costCenterId: project?.costCenterId ?? null,
                    credit: m2(inv.serviceCharge),
                    narration,
                  },
                ]
              : []),
          ];
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: inv.invoiceDate,
      narration,
      partyId: l.tenantPartyId,
      sourceEntity: RENT_INVOICE_ENTITY,
      sourceId: id,
      lines: [
        {
          accountId: await this.deps.accounting.mapping(repo, 're.rent_receivable'),
          partyId: l.tenantPartyId,
          debit: total,
          narration,
        },
        ...credit,
      ],
    });
    await repo.tx.insert(reRentInvoices).values({
      ...this.re.stamp(repo),
      id,
      docNo,
      leaseId: l.id,
      projectId: l.projectId,
      unitId: l.unitId,
      tenantPartyId: l.tenantPartyId,
      kind: inv.kind,
      period: inv.period,
      invoiceDate: inv.invoiceDate,
      dueDate: inv.dueDate,
      rent: m2(inv.rent),
      serviceCharge: m2(inv.serviceCharge),
      total,
      voucherId: posted.voucherId,
    });
    await this.re.audit(repo, 'create', RENT_INVOICE_ENTITY, id, {
      docNo,
      kind: inv.kind,
      period: inv.period,
      total,
      voucher: posted.docNo,
    });
  }

  /**
   * Raises the invoices of the months that fell due (idempotent: each month once). A lease past
   * its end date with every month billed is ended. Returns how many invoices were raised.
   */
  async billLease(repo: RepoContext, id: string): Promise<number> {
    const l = await this.lease(repo, id, true);
    if (l.status !== 'active' || !l.docNo) return 0;
    const today = this.today();
    const lastDate = l.endedOn ?? l.endDate;
    const due = duePeriods(
      { startDate: l.startDate, lastDate, billingDay: l.billingDay },
      l.invoicedThrough,
      today,
    );
    for (const p of due) {
      await this.raise(repo, l, {
        kind: 'rent',
        period: p.period,
        invoiceDate: p.invoiceDate,
        dueDate: p.invoiceDate,
        rent: rentOn(l.rent, l.escalationPercent, l.startDate, p.invoiceDate),
        serviceCharge: m2(l.serviceCharge),
      });
    }
    const through = due.length ? due[due.length - 1]!.period : l.invoicedThrough;
    const over = today > l.endDate;
    if (due.length || over) {
      await this.bump(repo, id, {
        invoicedThrough: through,
        ...(over ? { status: 'ended', endedOn: l.endDate, endReason: 'Term over' } : {}),
      });
      if (over)
        await this.re.audit(repo, 'transition', LEASE_ENTITY, id, {
          to: 'ended',
          on: l.endDate,
        });
    }
    return due.length;
  }

  /** The daily job: every active lease of the company. */
  async billAll(repo: RepoContext): Promise<{ leases: number; invoices: number }> {
    const rows = await repo.tx
      .select({ id: reLeases.id })
      .from(reLeases)
      .where(
        and(
          eq(reLeases.companyId, companyOf(repo)),
          eq(reLeases.status, 'active'),
          isNull(reLeases.deletedAt),
        ),
      )
      .orderBy(asc(reLeases.docNo));
    let invoices = 0;
    for (const r of rows) invoices += await this.billLease(repo, r.id);
    return { leases: rows.length, invoices };
  }

  /** "Bill now" (`re.lease.update`). */
  async bill(repo: RepoContext, id: string, version: number) {
    const l = await this.lease(repo, id, true);
    this.checkVersion(l, version);
    if (l.status !== 'active') throw rule('lease_not_active', 'Only an active lease is billed');
    const raised = await this.billLease(repo, id);
    return { raised, lease: await this.detail(repo, id) };
  }

  /**
   * Ends the lease on a date (not in the future, not before the start): months after that one
   * are not billed; unpaid invoices already raised for them are cancelled (their posting
   * reversed). The unit stays off sale — put it back on offer from the unit when wanted.
   */
  async end(repo: RepoContext, id: string, input: EndLeaseRequest) {
    const l = await this.lease(repo, id, true);
    this.checkVersion(l, input.version);
    if (l.status !== 'active') throw rule('lease_not_active', 'Only an active lease can end');
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    if (input.date < l.startDate) throw invalid('date', 'Not before the lease starts', 'too_early');
    const endMonth = input.date.slice(0, 7);
    const later = await repo.tx
      .select()
      .from(reRentInvoices)
      .where(
        and(
          eq(reRentInvoices.leaseId, id),
          eq(reRentInvoices.kind, 'rent'),
          isNull(reRentInvoices.deletedAt),
          sql`${reRentInvoices.period} > ${endMonth}`,
          sql`${reRentInvoices.status} <> 'cancelled'`,
        ),
      )
      .for('update');
    if (later.some((i) => new Decimal(i.paid).gt(0)))
      throw rule(
        'rent_paid_after_end',
        'Rent after this date is already paid; cancel those receipts first',
      );
    for (const i of later) {
      if (i.voucherId)
        await this.deps.accounting.reverse(repo, i.voucherId, `Lease ${l.docNo ?? ''} ended`);
      await repo.tx
        .update(reRentInvoices)
        .set({ status: 'cancelled', updatedAt: this.now(), updatedBy: repo.userId })
        .where(eq(reRentInvoices.id, i.id));
    }
    const through =
      l.invoicedThrough && l.invoicedThrough > endMonth ? endMonth : l.invoicedThrough;
    await this.bump(repo, id, {
      status: 'ended',
      endedOn: input.date,
      endReason: input.reason?.trim() || null,
      invoicedThrough: through,
    });
    await this.re.audit(repo, 'transition', LEASE_ENTITY, id, {
      to: 'ended',
      on: input.date,
      cancelledInvoices: later.length,
    });
    return this.detail(repo, id);
  }

  /** A rent receipt: pays open invoices oldest first (`re.lease.collect`). */
  async receive(repo: RepoContext, id: string, input: ReceiveRentRequest) {
    const l = await this.lease(repo, id, true);
    this.checkVersion(l, input.version);
    if (l.status === 'draft') throw rule('lease_not_active', 'Activate the lease first');
    const amount = m2(String(input.amount));
    if (new Decimal(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    if (!accounts.some((a) => a.id === input.accountId))
      throw invalid('accountId', 'Choose a cash or bank account', 'required');
    const open = await repo.tx
      .select()
      .from(reRentInvoices)
      .where(
        and(
          eq(reRentInvoices.leaseId, id),
          inArray(reRentInvoices.status, ['open', 'partial']),
          isNull(reRentInvoices.deletedAt),
        ),
      )
      .for('update');
    const { lines, over } = allocateRent(
      amount,
      open.map((i) => ({
        id: i.id,
        dueDate: i.dueDate,
        docNo: i.docNo,
        total: i.total,
        paid: i.paid,
      })),
    );
    if (new Decimal(over).gt(0)) {
      const owed = m2(new Decimal(amount).minus(over));
      throw invalid('amount', `More than the tenant owes (${owed})`, 'more_than_owed');
    }
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: MONEY_RECEIPT_DOC_TYPE,
        date: input.date,
      })
    ).number;
    const [tenant] = await repo.tx
      .select({ name: coreParties.name })
      .from(coreParties)
      .where(eq(coreParties.id, l.tenantPartyId));
    const id2 = this.re.stamp(repo).id;
    const narration = `Rent receipt ${docNo} · ${l.docNo ?? ''} · ${tenant?.name ?? ''}`;
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'receipt',
      postingDate: input.date,
      narration,
      partyId: l.tenantPartyId,
      sourceEntity: RENT_RECEIPT_ENTITY,
      sourceId: id2,
      lines: [
        {
          accountId: input.accountId,
          debit: amount,
          narration,
          chequeNo: input.chequeNo?.trim() || null,
          chequeDate: input.mode === 'cheque' ? input.date : null,
        },
        {
          accountId: await this.deps.accounting.mapping(repo, 're.rent_receivable'),
          partyId: l.tenantPartyId,
          credit: amount,
          narration,
        },
      ],
    });
    await repo.tx.insert(reRentReceipts).values({
      ...this.re.stamp(repo),
      id: id2,
      docNo,
      leaseId: id,
      projectId: l.projectId,
      unitId: l.unitId,
      tenantPartyId: l.tenantPartyId,
      receiptDate: input.date,
      amount,
      mode: input.mode,
      accountId: input.accountId,
      chequeNo: input.chequeNo?.trim() || null,
      referenceNo: input.referenceNo?.trim() || null,
      remarks: input.remarks?.trim() || null,
      voucherId: posted.voucherId,
    });
    for (const line of lines) {
      await repo.tx.insert(reRentAllocations).values({
        ...this.re.stamp(repo),
        receiptId: id2,
        invoiceId: line.invoiceId,
        amount: line.amount,
      });
      await repo.tx
        .update(reRentInvoices)
        .set({
          paid: sql`${reRentInvoices.paid} + ${line.amount}::numeric`,
          status: line.full ? 'paid' : 'partial',
          updatedAt: this.now(),
          updatedBy: repo.userId,
        })
        .where(eq(reRentInvoices.id, line.invoiceId));
    }
    await this.bump(repo, id, {});
    await this.re.audit(repo, 'create', RENT_RECEIPT_ENTITY, id2, {
      docNo,
      amount,
      mode: input.mode,
      lease: l.docNo,
      voucher: posted.docNo,
    });
    return this.detail(repo, id);
  }

  /** Cancels a rent receipt (`re.lease.cancel`): voucher reversed, invoices re-opened. */
  async cancelReceipt(
    repo: RepoContext,
    id: string,
    receiptId: string,
    input: CancelRentReceiptRequest,
  ) {
    const l = await this.lease(repo, id, true);
    this.checkVersion(l, input.version);
    const [r] = await repo.tx
      .select()
      .from(reRentReceipts)
      .where(and(eq(reRentReceipts.id, receiptId), eq(reRentReceipts.leaseId, id)))
      .for('update');
    if (!r) throw new AppError('NOT_FOUND', 'Rent receipt not found');
    if (r.status !== 'received')
      throw rule('receipt_cancelled', 'This receipt is already cancelled');
    if (r.voucherId) await this.deps.accounting.reverse(repo, r.voucherId, input.reason);
    const allocations = await repo.tx
      .select()
      .from(reRentAllocations)
      .where(and(eq(reRentAllocations.receiptId, r.id), isNull(reRentAllocations.reversedAt)));
    const now = this.now();
    for (const a of allocations) {
      await repo.tx
        .update(reRentAllocations)
        .set({ reversedAt: now, updatedAt: now, updatedBy: repo.userId })
        .where(eq(reRentAllocations.id, a.id));
      await repo.tx
        .update(reRentInvoices)
        .set({
          paid: sql`${reRentInvoices.paid} - ${a.amount}::numeric`,
          status: sql`case when ${reRentInvoices.paid} - ${a.amount}::numeric = 0 then 'open' else 'partial' end`,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(reRentInvoices.id, a.invoiceId));
    }
    await repo.tx
      .update(reRentReceipts)
      .set({
        status: 'cancelled',
        cancelledOn: this.today(),
        cancelReason: input.reason.trim(),
        version: sql`${reRentReceipts.version} + 1`,
        updatedAt: now,
        updatedBy: repo.userId,
      })
      .where(eq(reRentReceipts.id, r.id));
    await this.bump(repo, id, {});
    await this.re.audit(repo, 'transition', RENT_RECEIPT_ENTITY, r.id, {
      to: 'cancelled',
      reason: input.reason.trim(),
    });
    return this.detail(repo, id);
  }

  async detail(repo: RepoContext, id: string): Promise<LeaseDetail> {
    const l = await this.lease(repo, id);
    const [names] = await repo.tx
      .select({
        projectName: reProjects.name,
        unitCode: reUnits.code,
        tenantName: coreParties.name,
        tenantPhone: coreParties.phone,
      })
      .from(reLeases)
      .innerJoin(reProjects, eq(reProjects.id, reLeases.projectId))
      .innerJoin(reUnits, eq(reUnits.id, reLeases.unitId))
      .innerJoin(coreParties, eq(coreParties.id, reLeases.tenantPartyId))
      .where(eq(reLeases.id, id));
    const today = this.today();
    const inv = await repo.tx.execute<{
      id: string;
      doc_no: string;
      kind: 'rent' | 'deposit';
      period: string | null;
      invoice_date: string;
      due_date: string;
      rent: string;
      service_charge: string;
      total: string;
      paid: string;
      status: RentInvoice['status'];
      voucher: string | null;
    }>(
      sql`select i.id, i.doc_no, i.kind, i.period, i.invoice_date::text, i.due_date::text,
            i.rent::text, i.service_charge::text, i.total::text, i.paid::text, i.status,
            v.doc_no as voucher
          from re_rent_invoices i left join acc_vouchers v on v.id = i.voucher_id
          where i.lease_id = ${id} and i.deleted_at is null
          order by i.due_date desc, i.doc_no desc`,
    );
    const rec = await repo.tx.execute<{
      id: string;
      doc_no: string;
      receipt_date: string;
      mode: RentReceipt['mode'];
      amount: string;
      status: RentReceipt['status'];
      account_name: string | null;
      cheque_no: string | null;
      reference_no: string | null;
      voucher: string | null;
      cancel_reason: string | null;
    }>(
      sql`select r.id, r.doc_no, r.receipt_date::text, r.mode, r.amount::text, r.status,
            a.name as account_name, r.cheque_no, r.reference_no, v.doc_no as voucher, r.cancel_reason
          from re_rent_receipts r
          left join acc_accounts a on a.id = r.account_id
          left join acc_vouchers v on v.id = r.voucher_id
          where r.lease_id = ${id} and r.deleted_at is null
          order by r.receipt_date desc, r.doc_no desc`,
    );
    const alloc = await repo.tx.execute<{ receipt_id: string; doc_no: string; amount: string }>(
      sql`select a.receipt_id, i.doc_no, a.amount::text from re_rent_allocations a
          join re_rent_invoices i on i.id = a.invoice_id
          join re_rent_receipts r on r.id = a.receipt_id
          where r.lease_id = ${id} order by i.due_date, i.doc_no`,
    );
    const invoices: RentInvoice[] = inv.rows.map((i) => {
      const open = i.status === 'open' || i.status === 'partial';
      return {
        id: i.id,
        docNo: i.doc_no,
        kind: i.kind,
        period: i.period,
        invoiceDate: i.invoice_date,
        dueDate: i.due_date,
        rent: m2(i.rent),
        serviceCharge: m2(i.service_charge),
        total: m2(i.total),
        paid: m2(i.paid),
        status: i.status,
        overdue: open && i.due_date < today,
        voucherDocNo: i.voucher,
      };
    });
    let invoiced = new Decimal(0);
    let paid = new Decimal(0);
    let overdue = new Decimal(0);
    let overdueCount = 0;
    let depositHeld = new Decimal(0);
    for (const i of invoices) {
      if (i.status === 'cancelled') continue;
      invoiced = invoiced.plus(i.total);
      paid = paid.plus(i.paid);
      if (i.kind === 'deposit') depositHeld = depositHeld.plus(i.paid);
      if (i.overdue) {
        overdue = overdue.plus(new Decimal(i.total).minus(i.paid));
        overdueCount += 1;
      }
    }
    return {
      id: l.id,
      version: l.version,
      docNo: l.docNo,
      status: l.status as LeaseDetail['status'],
      project: { id: l.projectId, name: names?.projectName ?? '' },
      unit: { id: l.unitId, code: names?.unitCode ?? '' },
      tenant: {
        id: l.tenantPartyId,
        name: names?.tenantName ?? '',
        phone: names?.tenantPhone ?? null,
      },
      startDate: l.startDate,
      endDate: l.endDate,
      rent: m2(l.rent),
      serviceCharge: m2(l.serviceCharge),
      securityDeposit: m2(l.securityDeposit),
      escalationPercent: new Decimal(l.escalationPercent).toString(),
      billingDay: l.billingDay,
      currentRent: rentOn(
        l.rent,
        l.escalationPercent,
        l.startDate,
        l.endedOn && l.endedOn < today ? l.endedOn : today,
      ),
      invoicedThrough: l.invoicedThrough,
      activatedOn: l.activatedOn,
      endedOn: l.endedOn,
      endReason: l.endReason,
      summary: {
        invoiced: m2(invoiced),
        paid: m2(paid),
        outstanding: m2(invoiced.minus(paid)),
        overdue: m2(overdue),
        overdueCount,
        depositHeld: m2(depositHeld),
      },
      invoices,
      receipts: rec.rows.map((r) => ({
        id: r.id,
        docNo: r.doc_no,
        receiptDate: r.receipt_date,
        mode: r.mode,
        amount: m2(r.amount),
        status: r.status,
        accountName: r.account_name,
        chequeNo: r.cheque_no,
        referenceNo: r.reference_no,
        voucherDocNo: r.voucher,
        cancelReason: r.cancel_reason,
        allocations: alloc.rows
          .filter((a) => a.receipt_id === r.id)
          .map((a) => ({ invoiceDocNo: a.doc_no, amount: m2(a.amount) })),
      })),
    };
  }
}
