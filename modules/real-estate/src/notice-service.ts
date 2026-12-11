// Reminders, notices and print data of the real-estate module (P5-17; real-estate §9, §7).
//
// - Automation context: the default automations (metadata, editable in Studio) run on sales,
//   leases, bookings, holds and money receipts; this service gives them what their record
//   doesn't hold — the customer's name and phone, the project and unit, what is overdue and the
//   days to the next due, who may approve — as template variables (camelCase).
// - "Send reminder" on Sale 360: the overdue reminder when something is overdue, else the next
//   due, by SMS to the primary applicant (queued through the client's SMS provider).
// - Print data: the customer statement (a ledger with a running balance), the sale agreement,
//   the allotment letter and the handover letter get the sale/booking as Sale 360 shows it.
import { AppError, toBusinessDate } from '@nexus/contracts';
import { permissionHolders, type RepoContext } from '@nexus/db';
import { sql } from 'drizzle-orm';

import type { BookingService } from './booking-service.js';
import type { CollectionService } from './collection-service.js';
import { daysUntil, pickReminder, statementLines } from './rules.js';
import type { SaleService } from './sale-service.js';
import { DHAKA } from './service.js';

export const DUE_REMINDER_TEMPLATE = 're.due_reminder';
export const OVERDUE_REMINDER_TEMPLATE = 're.overdue_reminder';
export const RENT_REMINDER_TEMPLATE = 're.rent_reminder';
export const BOOKING_APPROVAL_TEMPLATE = 're.booking_approval_notice';
export const HOLD_EXPIRED_TEMPLATE = 're.hold_expired_notice';

/** Queues a message through the client's providers (the engine's messaging service). */
export interface MessagePort {
  queue(
    repo: RepoContext,
    input: {
      channel: 'sms';
      to: string;
      template: string;
      vars: Record<string, string>;
      locale: 'en' | 'bn';
      entity: string;
      recordId: string;
    },
  ): Promise<string>;
}

export interface NoticeDeps {
  collections: Pick<CollectionService, 'summary'>;
  sales?: SaleService;
  bookings?: BookingService;
  messages?: MessagePort;
  now?: () => Date;
}

type Facts = Record<string, string | number | string[] | null>;

const one = async <T extends Record<string, unknown>>(
  repo: RepoContext,
  query: ReturnType<typeof sql>,
): Promise<T | undefined> => (await repo.tx.execute<T>(query)).rows[0] as T | undefined;

export class NoticeService {
  private readonly now: () => Date;

  constructor(private readonly deps: NoticeDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  // ---------------------------------------------------------------- automation facts

  /** A sale: customer, unit, and where its dues stand (reminders). */
  async saleFacts(repo: RepoContext, saleId: string): Promise<Facts | null> {
    const s = await one<{
      booking_id: string;
      doc_no: string;
      status: string;
      project_name: string;
      unit_code: string;
      customer_name: string | null;
      customer_phone: string | null;
      company_name: string;
    }>(
      repo,
      sql`select s.booking_id, s.doc_no, s.status, p.name as project_name, u.code as unit_code,
                 pa.name as customer_name, pa.phone as customer_phone, c.name as company_name
            from re_sales s
            join re_projects p on p.id = s.project_id
            join re_units u on u.id = s.unit_id
            join companies c on c.id = s.company_id
            left join parties pa on pa.id = s.party_id
           where s.id = ${saleId}::uuid`,
    );
    if (!s) return null;
    const summary = await this.deps.collections.summary(repo, s.booking_id);
    const today = this.today();
    return {
      saleNo: s.doc_no,
      saleStatus: s.status,
      customerName: s.customer_name ?? '',
      customerPhone: s.customer_phone ?? null,
      projectName: s.project_name,
      unitNo: s.unit_code,
      companyName: s.company_name,
      outstanding: summary.outstanding,
      overdueAmount: summary.overdue,
      overdueCount: summary.overdueCount,
      nextDueDate: summary.nextDue?.date ?? null,
      nextDueAmount: summary.nextDue?.amount ?? null,
      daysToNextDue: summary.nextDue ? daysUntil(today, summary.nextDue.date) : null,
    };
  }

  /** A money receipt: the `re.collection_receipt` variables and the payer's phone. */
  async collectionFacts(repo: RepoContext, collectionId: string): Promise<Facts | null> {
    const c = await one<{
      doc_no: string;
      amount: string;
      receipt_date: string;
      status: string;
      payer_name: string;
      payer_phone: string | null;
      project_name: string;
      unit_code: string;
      company_name: string;
    }>(
      repo,
      sql`select c.doc_no, c.amount::text as amount, c.receipt_date::text as receipt_date, c.status,
                 pa.name as payer_name, pa.phone as payer_phone, p.name as project_name,
                 u.code as unit_code, co.name as company_name
            from re_collections c
            join re_bookings b on b.id = c.booking_id
            join re_projects p on p.id = b.project_id
            join re_units u on u.id = b.unit_id
            join companies co on co.id = c.company_id
            join parties pa on pa.id = c.payer_party_id
           where c.id = ${collectionId}::uuid`,
    );
    if (!c) return null;
    return {
      receiptNo: c.doc_no,
      receiptStatus: c.status,
      amount: c.amount,
      receivedOn: c.receipt_date,
      customerName: c.payer_name,
      customerPhone: c.payer_phone,
      projectName: c.project_name,
      unitNo: c.unit_code,
      companyName: c.company_name,
    };
  }

  /** A booking: who it is for and who may approve it (the approval notice). */
  async bookingFacts(repo: RepoContext, bookingId: string): Promise<Facts | null> {
    const b = await one<{
      doc_no: string | null;
      status: string;
      company_id: string;
      updated_by: string | null;
      requested_by: string | null;
      customer_name: string | null;
      project_name: string;
      unit_code: string;
      amount: string;
      discount_amount: string;
    }>(
      repo,
      sql`select b.doc_no, b.status, b.company_id, b.updated_by, pa.name as customer_name,
                 p.name as project_name, u.code as unit_code, b.amount::text as amount,
                 b.discount_amount::text as discount_amount,
                 (select w.requested_by from workflow_requests w
                   where w.record_id = b.id and w.status = 'pending'
                   order by w.requested_at desc limit 1) as requested_by
            from re_bookings b
            join re_projects p on p.id = b.project_id
            join re_units u on u.id = b.unit_id
            left join parties pa on pa.id = b.party_id
           where b.id = ${bookingId}::uuid`,
    );
    if (!b) return null;
    return {
      bookingNo: b.doc_no ?? '',
      customerName: b.customer_name ?? '',
      projectName: b.project_name,
      unitNo: b.unit_code,
      bookingAmount: b.amount,
      discountAmount: b.discount_amount,
      approverIds: await permissionHolders(repo.tx, {
        permission: 're.booking.approve',
        companyId: b.company_id,
        except: [b.requested_by ?? b.updated_by], // not the person who asked
      }),
    };
  }

  /** A unit hold: the unit and the salesperson who placed it (hold expired notice). */
  async holdFacts(repo: RepoContext, holdId: string): Promise<Facts | null> {
    const h = await one<{
      customer_name: string;
      held_by: string | null;
      project_name: string;
      unit_code: string;
      expires_at: string;
    }>(
      repo,
      sql`select h.customer_name, h.held_by, p.name as project_name, u.code as unit_code,
                 h.expires_at::text as expires_at
            from re_holds h
            join re_projects p on p.id = h.project_id
            join re_units u on u.id = h.unit_id
           where h.id = ${holdId}::uuid`,
    );
    if (!h) return null;
    return {
      customerName: h.customer_name,
      projectName: h.project_name,
      unitNo: h.unit_code,
      heldByIds: h.held_by ? [h.held_by] : [],
    };
  }

  /** A lease: the tenant and the rent past its due date (rent reminder). */
  async leaseFacts(repo: RepoContext, leaseId: string): Promise<Facts | null> {
    const today = this.today();
    const l = await one<{
      doc_no: string | null;
      tenant_name: string;
      tenant_phone: string | null;
      project_name: string;
      unit_code: string;
      company_name: string;
      overdue: string;
      overdue_count: number;
    }>(
      repo,
      sql`select l.doc_no, pa.name as tenant_name, pa.phone as tenant_phone,
                 p.name as project_name, u.code as unit_code, c.name as company_name,
                 coalesce(sum(i.total - i.paid) filter (where i.id is not null), 0)::numeric(18,2)::text as overdue,
                 count(i.id)::int as overdue_count
            from re_leases l
            join parties pa on pa.id = l.tenant_party_id
            join re_projects p on p.id = l.project_id
            join re_units u on u.id = l.unit_id
            join companies c on c.id = l.company_id
            left join re_rent_invoices i on i.lease_id = l.id and i.deleted_at is null
                 and i.status in ('open', 'partial') and i.due_date < ${today}::date
           where l.id = ${leaseId}::uuid
           group by l.doc_no, pa.name, pa.phone, p.name, u.code, c.name`,
    );
    if (!l) return null;
    return {
      leaseNo: l.doc_no ?? '',
      tenantName: l.tenant_name,
      tenantPhone: l.tenant_phone,
      projectName: l.project_name,
      unitNo: l.unit_code,
      companyName: l.company_name,
      rentOverdue: l.overdue,
      rentOverdueCount: l.overdue_count,
    };
  }

  /** Providers by entity for the automation engine (`AutomationContextRegistry`). */
  automationContext(): Record<
    string,
    (repo: RepoContext, id: string) => Promise<Record<string, unknown> | null>
  > {
    return {
      'real_estate.sale': (repo, id) => this.saleFacts(repo, id),
      'real_estate.collection': (repo, id) => this.collectionFacts(repo, id),
      'real_estate.booking': (repo, id) => this.bookingFacts(repo, id),
      'real_estate.hold': (repo, id) => this.holdFacts(repo, id),
      'real_estate.lease': (repo, id) => this.leaseFacts(repo, id),
    };
  }

  // ---------------------------------------------------------------- Send reminder (Sale 360)

  /**
   * Sends the customer the reminder that fits now (overdue first, else the next due) by SMS.
   * 422 `no_phone` / `nothing_due` when there is nobody to send it to or nothing to remind of.
   */
  async remind(repo: RepoContext, saleId: string, locale: 'en' | 'bn') {
    if (!this.deps.sales || !this.deps.messages)
      throw new AppError('INTERNAL', 'Reminders are not available here');
    await this.deps.sales.detail(repo, saleId); // the sale exists and is in the user's projects
    const facts = (await this.saleFacts(repo, saleId))!;
    if (facts['saleStatus'] !== 'active')
      throw new AppError('BUSINESS_RULE', 'Only an active sale gets reminders', {
        rule: 'sale_not_active',
      });
    const pick = pickReminder({
      customerPhone: facts['customerPhone'] as string | null,
      overdueCount: facts['overdueCount'] as number,
      nextDueDate: facts['nextDueDate'] as string | null,
    });
    if ('problem' in pick)
      throw new AppError(
        'BUSINESS_RULE',
        pick.problem === 'no_phone'
          ? 'The customer has no phone number'
          : 'Nothing is due on this sale',
        { rule: pick.problem },
      );
    const template = pick.kind === 'overdue' ? OVERDUE_REMINDER_TEMPLATE : DUE_REMINDER_TEMPLATE;
    const vars = Object.fromEntries(
      Object.entries(facts)
        .filter(([, v]) => v !== null && !Array.isArray(v))
        .map(([k, v]) => [k, String(v)]),
    );
    const to = facts['customerPhone'] as string;
    const messageId = await this.deps.messages.queue(repo, {
      channel: 'sms',
      to,
      template,
      vars,
      locale,
      entity: 'real_estate.sale',
      recordId: saleId,
    });
    return { kind: pick.kind, to, messageId };
  }

  // ---------------------------------------------------------------- print data

  /** What a print template of this module needs beyond its record (`PrintData.extra`). */
  async printData(
    repo: RepoContext,
    template: string,
    recordId: string,
    record: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (!this.deps.sales) return {};
    switch (template) {
      case 'customer_statement':
      case 'sale_agreement':
        return this.salePrint(repo, recordId);
      case 'handover_letter': {
        if (typeof record['sale_id'] !== 'string') return {};
        const h = await one<{ checklist: unknown }>(
          repo,
          sql`select checklist from re_handovers where id = ${recordId}::uuid`,
        );
        return {
          ...(await this.salePrint(repo, record['sale_id'])),
          checklist: Array.isArray(h?.checklist) ? h.checklist : [],
        };
      }
      case 'allotment_letter':
        return this.bookingPrint(repo, recordId);
      default:
        return {};
    }
  }

  private async salePrint(repo: RepoContext, saleId: string) {
    const d = await this.deps.sales!.detail(repo, saleId);
    const statement = statementLines(
      d.schedule,
      d.collections.map((c) => ({
        docNo: c.docNo,
        receiptDate: c.receiptDate,
        mode: c.mode,
        amount: c.amount,
        status: c.status,
        chequeNo: c.chequeNo,
      })),
      this.today(),
    );
    const primary = d.applicants.find((a) => a.role === 'primary') ?? d.applicants[0] ?? null;
    return {
      sale: {
        docNo: d.docNo,
        saleDate: d.saleDate,
        agreementNo: d.agreementNo,
        agreementDate: d.agreementDate,
        bookingNo: d.booking.docNo,
        project: d.project,
        unit: d.unit,
        summary: d.summary,
      },
      customer: primary,
      applicants: d.applicants,
      nominees: d.nominees,
      schedule: d.schedule,
      statement,
    };
  }

  private async bookingPrint(repo: RepoContext, bookingId: string) {
    if (!this.deps.bookings) return {};
    const d = await this.deps.bookings.detail(repo, bookingId);
    const primary = d.applicants.find((a) => a.role === 'primary') ?? d.applicants[0] ?? null;
    return {
      booking: {
        docNo: d.docNo,
        bookingDate: d.bookingDate,
        status: d.status,
        project: d.project,
        unit: d.unit,
        amount: d.amount,
        bookingMoney: d.bookingMoney,
        discountAmount: d.discountAmount,
      },
      customer: primary,
      applicants: d.applicants,
      nominees: d.nominees,
      schedule: d.schedule,
    };
  }
}
