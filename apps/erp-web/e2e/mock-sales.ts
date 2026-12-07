// Mock of the sales and money-receipt API for browser flows (P5-09, P5-10): one sale with a
// part-paid overdue installment, two more overdue dues and a late fee (wireframe re-sale-360
// sample), a second sale whose cheque bounced, sale search, the allocation preview, receipts with
// Idempotency-Key replay, and the money receipt's print preview. Allocation, cards and due
// statuses come from the REAL rules of @nexus/module-real-estate (allocate, saleSummary,
// dueStatus); erp-api's test/api/sales-collections.test.ts covers the database side.
import type {
  CollectionDetail,
  CollectionListItem,
  CollectionTarget,
  SaleDetail,
  ScheduleLine,
} from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import {
  allocate,
  cancellationAmounts,
  dueStatus,
  type OpenDue,
  saleSummary,
} from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
let seq = 0x30000;
const nextId = () => uuid((seq += 1));
const TODAY = todayIn('Asia/Dhaka');
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const SALE_ID = uuid(0xf001);
export const SALE_BOOKING_ID = uuid(0xf002);
export const BOUNCED_SALE_ID = uuid(0xf011);
const BOUNCED_BOOKING_ID = uuid(0xf012);
const CASH_ID = uuid(0xf101);
const BANK_ID = uuid(0xf102);

const json = (route: Route, status: number, body: unknown, headers: Record<string, string> = {}) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body), headers });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });
const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);

type Due = OpenDue & Omit<ScheduleLine, 'status' | 'amount' | 'paidAmount' | 'waivedAmount' | 'id'>;

interface SaleState {
  detail: Omit<SaleDetail, 'summary' | 'schedule' | 'collections'>;
  dues: Due[];
  receipts: CollectionDetail[];
}

function line(
  id: number,
  seqNo: number,
  dueType: ScheduleLine['dueType'],
  dueDate: string | null,
  amount: string,
  paid = '0',
  extra: Partial<Due> = {},
): Due {
  return {
    id: uuid(id),
    seq: seqNo,
    dueType,
    partNo: 1,
    partCount: 1,
    label: null,
    dueDate,
    milestoneKey: dueType === 'milestone' ? 'handover' : null,
    chargeKey: null,
    amount: m2(amount),
    paidAmount: m2(paid),
    waivedAmount: '0.00',
    ...extra,
  };
}

function sale(
  id: string,
  bookingId: string,
  no: string,
  unit: string,
  customer: string,
  phone: string,
): SaleState['detail'] {
  return {
    id,
    docNo: no,
    status: 'active',
    version: 1,
    saleDate: day(-200),
    agreementNo: null,
    agreementDate: day(-200),
    note: null,
    booking: { id: bookingId, docNo: no.replace('SA', 'BK') },
    project: { id: uuid(0xe001), code: 'LV', name: 'Lake View Residence' },
    unit: { id: nextId(), code: unit, sizeSft: '1450.0000', floorLabel: '5' },
    applicants: [
      {
        partyId: nextId(),
        role: 'primary',
        code: 'CUS-000001',
        name: customer,
        phone,
        nid: '1990123456789',
      },
      {
        partyId: nextId(),
        role: 'co_applicant',
        code: 'CUS-000002',
        name: 'Salma Begum',
        phone: null,
        nid: null,
      },
    ],
    nominees: [{ name: 'Nadia Uddin', relation: 'Daughter', sharePercent: '100' }],
    registrationStatus: 'not_started',
    handoverStatus: 'not_started',
    revisions: [
      {
        revision: 1,
        kind: 'generated',
        reason: null,
        total: '8923750.00',
        at: `${day(-200)}T04:00:00.000Z`,
        byName: 'Salma Begum',
        rows: 41,
      },
    ],
    bounced: null,
    after: {
      transfers: [],
      registration: null,
      handover: null,
      cancellation: null,
      commission: null,
      waivers: [],
      revenueOn: null,
    },
  };
}

export class MockSales {
  readonly sales = new Map<string, SaleState>();
  /** Receipt POST bodies with their Idempotency-Key (one receipt per key). */
  readonly posts: { key: string | null; body: Record<string, unknown> }[] = [];

  constructor() {
    const s1: SaleState = {
      detail: sale(
        SALE_ID,
        SALE_BOOKING_ID,
        'SA-2026-27-00042',
        'A-5',
        'Rahim Uddin',
        '01711-000000',
      ),
      dues: [
        line(0xd01, 1, 'booking_money', day(-200), '892375', '892375'),
        line(0xd02, 2, 'down_payment', day(-170), '1784750', '1784750'),
        line(0xd03, 9, 'installment', day(-77), '148700', '50000', { partNo: 7, partCount: 36 }),
        line(0xd04, 10, 'installment', day(-48), '148700', '0', { partNo: 8, partCount: 36 }),
        line(0xd05, 11, 'installment', day(-17), '148700', '0', { partNo: 9, partCount: 36 }),
        line(0xd06, 12, 'charge', day(-2), '3300', '0', {
          chargeKey: 'late_fee',
          label: 'Late fee',
        }),
        line(0xd07, 13, 'installment', day(13), '148700', '0', { partNo: 10, partCount: 36 }),
        line(0xd08, 41, 'milestone', null, '892375'),
      ],
      receipts: [],
    };
    this.sales.set(SALE_ID, s1);
    const s2: SaleState = {
      detail: {
        ...sale(
          BOUNCED_SALE_ID,
          BOUNCED_BOOKING_ID,
          'SA-2026-27-00043',
          'B-7',
          'Karim Ahmed',
          '01811-000000',
        ),
        bounced: { chequeNo: '004512', date: day(-20) },
      },
      dues: [
        line(0xd11, 1, 'booking_money', day(-100), '750000', '750000'),
        line(0xd12, 2, 'down_payment', day(-40), '1500000', '0'),
        line(0xd13, 3, 'installment', day(20), '125000', '0'),
      ],
      receipts: [],
    };
    s2.receipts.push(this.receipt(s2, '750000.00', 'cash', 'cleared', day(-100), [s2.dues[0]!]));
    const bounced = this.receipt(s2, '1500000.00', 'cheque', 'bounced', day(-40), []);
    bounced.chequeNo = '004512';
    bounced.chequeDate = day(-38);
    bounced.allocations = [{ ...this.alloc(s2.dues[1]!, '1500000.00', day(-40)), reversed: true }];
    s2.receipts.unshift(bounced);
    this.sales.set(BOUNCED_SALE_ID, s2);
    s1.receipts.push(
      this.receipt(s1, '2727125.00', 'cash', 'received', day(-77), [s1.dues[0]!, s1.dues[1]!]),
    );
  }

  private alloc(d: Due, amount: string, date: string) {
    return {
      scheduleId: d.id,
      seq: d.seq,
      dueType: d.dueType,
      partNo: d.partNo,
      partCount: d.partCount,
      label: d.label,
      dueDate: d.dueDate,
      amount: m2(amount),
      source: 'receipt' as const,
      appliedOn: date,
      reversed: false,
    };
  }

  private receipt(
    s: SaleState,
    amount: string,
    mode: CollectionDetail['mode'],
    status: CollectionDetail['status'],
    date: string,
    paid: Due[],
  ): CollectionDetail {
    const n =
      [...this.sales.values()].reduce((c, x) => c + x.receipts.length, 0) +
      s.receipts.length +
      1870;
    const sum = saleSummary(s.dues, TODAY);
    return {
      id: nextId(),
      docNo: `MR-2026-27-${String(n).padStart(5, '0')}`,
      receiptDate: date,
      mode,
      amount: m2(amount),
      allocated: m2(amount),
      advance: '0.00',
      status,
      chequeNo: null,
      chequeDate: null,
      pdc: false,
      payerName: s.detail.applicants[0]!.name,
      unitCode: s.detail.unit.code,
      saleDocNo: s.detail.docNo,
      version: 1,
      amountInWords: { en: `Taka ${amount} only`, bn: `${amount} টাকা মাত্র` },
      booking: s.detail.booking,
      sale: { id: s.detail.id, docNo: s.detail.docNo },
      projectName: s.detail.project.name,
      payerId: s.detail.applicants[0]!.partyId,
      depositAccount: mode === 'cash' ? { id: CASH_ID, name: 'Cash — Head office' } : null,
      bankName: null,
      branch: null,
      referenceNo: null,
      provider: null,
      senderNo: null,
      voucherDocNo: 'RV-2026-27-00010',
      manual: false,
      remarks: null,
      cancelReason: status === 'bounced' ? 'Insufficient funds' : null,
      allocations: paid.map((d) => this.alloc(d, d.amount, date)),
      overdueAfter: sum.overdue,
      nextDue: sum.nextDue,
    };
  }

  private bySale(id: string) {
    return this.sales.get(id);
  }
  private byBooking(id: string) {
    return [...this.sales.values()].find((s) => s.detail.booking.id === id);
  }

  private lines(s: SaleState): ScheduleLine[] {
    return s.dues.map((d) => ({ ...d, status: dueStatus(d, TODAY) }));
  }

  detail(s: SaleState): SaleDetail {
    const pending = s.receipts
      .filter((r) => r.status === 'received' && r.chequeNo)
      .reduce((x, r) => x.plus(r.amount), new Decimal(0));
    return {
      ...s.detail,
      summary: saleSummary(s.dues, TODAY, pending.toFixed(2)),
      schedule: this.lines(s),
      collections: s.receipts.map((r): CollectionListItem => ({
        id: r.id,
        docNo: r.docNo,
        receiptDate: r.receiptDate,
        mode: r.mode,
        amount: r.amount,
        allocated: r.allocated,
        advance: r.advance,
        status: r.status,
        chequeNo: r.chequeNo,
        chequeDate: r.chequeDate,
        pdc: r.pdc,
        payerName: r.payerName,
        unitCode: r.unitCode,
        saleDocNo: r.saleDocNo,
      })),
    };
  }

  private target(s: SaleState): CollectionTarget {
    const summary = saleSummary(s.dues, TODAY);
    const dueNow = s.dues
      .filter((d) => d.dueDate !== null && d.dueDate <= TODAY)
      .reduce((x, d) => x.plus(d.amount).minus(d.paidAmount), new Decimal(0));
    return {
      bookingId: s.detail.booking.id,
      saleId: s.detail.id,
      docNo: s.detail.docNo,
      unitCode: s.detail.unit.code,
      projectName: s.detail.project.name,
      customerName: s.detail.applicants[0]!.name,
      phone: s.detail.applicants[0]!.phone,
      status: s.detail.status,
      summary,
      dueNow: dueNow.toFixed(2),
      canReceive: true,
      reason: null,
    };
  }

  claims(path: string) {
    return (
      path.startsWith('/real-estate/sales') ||
      path.startsWith('/real-estate/collections') ||
      /^\/real-estate\/bookings\/[^/]+\/sale$/.test(path) ||
      path.startsWith('/e/real_estate.sale/') ||
      path.startsWith('/print/money_receipt/') ||
      /^\/real-estate\/(waivers|cancellations|handovers|registrations|transfers)/.test(path) ||
      /^\/e\/real_estate\.(waiver|cancellation|handover|transfer)\//.test(path)
    );
  }

  /** Requests made through the after-sale actions (P5-11, P5-12). */
  readonly requests: { kind: string; body: unknown }[] = [];
  private cancellations = new Map<string, Record<string, unknown>>();

  private held(s: SaleState) {
    return s.receipts
      .filter((r) => r.status === 'received' || r.status === 'cleared')
      .reduce((x, r) => x.plus(r.amount), new Decimal(0))
      .toFixed(2);
  }

  private afterSale(
    route: Route,
    method: string,
    path: string,
    body: unknown,
  ): Promise<void> | null {
    const all = [...this.sales.values()];
    if (path === '/real-estate/waivers' && method === 'POST') {
      const b = body as { scheduleId: string; amount: string; reason: string };
      const s = all.find((x) => x.dues.some((d) => d.id === b.scheduleId))!;
      const w = {
        id: nextId(),
        version: 1,
        scheduleId: b.scheduleId,
        amount: m2(b.amount),
        reason: b.reason,
        status: 'requested' as const,
        createdAt: `${TODAY}T05:00:00.000Z`,
      };
      s.detail.after.waivers.unshift(w);
      this.requests.push({ kind: 'waiver', body: b });
      return json(route, 201, w);
    }
    let m = /^\/e\/real_estate\.(waiver|cancellation|handover|transfer)\/([^/]+)\/transition$/.exec(
      path,
    );
    if (m && method === 'POST') {
      const [, kind, id] = m;
      this.requests.push({ kind: `${kind}.transition`, body });
      for (const s of all) {
        const w = s.detail.after.waivers.find((x) => x.id === id);
        if (w) w.status = 'pending_approval';
        const c = s.detail.after.cancellation;
        if (c && c.id === id) c.status = 'pending_approval';
        const h = s.detail.after.handover;
        if (h && h.id === id) h.status = 'pending_approval';
      }
      return json(route, 202, { outcome: 'pending', state: 'pending_approval', request: null });
    }
    if (path === '/real-estate/cancellations/preview' && method === 'POST') {
      const b = body as {
        bookingId: string;
        forfeitureBasis?: 'percent' | 'fixed' | 'none';
        forfeitureValue?: string;
        adminFee?: string;
      };
      const s = this.byBooking(b.bookingId)!;
      const basis = b.forfeitureBasis ?? 'percent';
      const value = b.forfeitureValue ?? (basis === 'percent' ? '10' : '0');
      const a = cancellationAmounts({
        paid: this.held(s),
        basis,
        value,
        adminFee: b.adminFee ?? '0',
        other: '0',
      });
      return json(route, 200, {
        paid: a.paid,
        forfeitureBasis: basis,
        forfeitureValue: value,
        forfeiture: a.forfeiture,
        adminFee: a.adminFee,
        other: a.other,
        refundable: a.refundable,
        blockers: [],
      });
    }
    if (path === '/real-estate/cancellations' && method === 'POST') {
      const b = body as { bookingId: string } & Record<string, unknown>;
      const s = this.byBooking(b.bookingId)!;
      const id = nextId();
      this.cancellations.set(id, b);
      s.detail.after.cancellation = { id, status: 'draft' };
      this.requests.push({ kind: 'cancellation', body: b });
      const a = cancellationAmounts({
        paid: this.held(s),
        basis: 'percent',
        value: typeof b['forfeitureValue'] === 'string' ? b['forfeitureValue'] : '10',
        adminFee: typeof b['adminFee'] === 'string' ? b['adminFee'] : '0',
        other: '0',
      });
      return json(route, 201, {
        id,
        version: 1,
        status: 'draft',
        booking: s.detail.booking,
        sale: { id: s.detail.id, docNo: s.detail.docNo },
        unitCode: s.detail.unit.code,
        projectName: s.detail.project.name,
        customerName: s.detail.applicants[0]!.name,
        requestDate: TODAY,
        reason: String(b['reason']),
        paid: a.paid,
        forfeitureBasis: 'percent',
        forfeitureValue: '10',
        forfeiture: a.forfeiture,
        adminFee: a.adminFee,
        other: a.other,
        otherNote: null,
        refundable: a.refundable,
        refunded: '0.00',
        unitAfter: 'available',
        executedOn: null,
        voucherDocNo: null,
        refunds: [],
      });
    }
    m = /^\/real-estate\/sales\/([^/]+)\/handover$/.exec(path);
    if (m && method === 'POST') {
      const s = this.bySale(m[1]!)!;
      const owed = saleSummary(s.dues, TODAY);
      s.detail.after.handover = {
        id: nextId(),
        version: 1,
        status: 'in_progress',
        handoverDate: null,
        checklist: ['keys', 'electricity', 'gas', 'water', 'fittings', 'documents'].map((key) => ({
          key,
          done: false,
        })),
        outstanding: m2(new Decimal(owed.outstanding).plus(owed.overdue)),
        exceptionReason: null,
        note: null,
        ready: false,
        completedOn: null,
      };
      s.detail.handoverStatus = 'in_progress';
      return json(route, 201, s.detail.after.handover);
    }
    m = /^\/real-estate\/handovers\/([^/]+)$/.exec(path);
    if (m && method === 'PATCH') {
      const s = all.find((x) => x.detail.after.handover?.id === m[1])!;
      const h = s.detail.after.handover!;
      const b = body as {
        handoverDate?: string | null;
        checklist?: typeof h.checklist;
        exceptionReason?: string | null;
      };
      if (b.handoverDate !== undefined) h.handoverDate = b.handoverDate;
      if (b.checklist) h.checklist = b.checklist;
      if (b.exceptionReason !== undefined) h.exceptionReason = b.exceptionReason;
      h.ready =
        !!h.handoverDate &&
        h.checklist.every((c) => c.done) &&
        (new Decimal(h.outstanding).isZero() || !!h.exceptionReason);
      h.version += 1;
      return json(route, 200, h);
    }
    return null;
  }

  handle(
    route: Route,
    method: string,
    path: string,
    body: unknown,
    query: URLSearchParams,
    headers: Record<string, string>,
  ) {
    const handled = this.afterSale(route, method, path, body);
    if (handled) return handled;
    let m = /^\/print\/money_receipt\/real_estate\.collection\/([^/]+)\/preview$/.exec(path);
    if (m) {
      const r = [...this.sales.values()].flatMap((s) => s.receipts).find((x) => x.id === m![1]);
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: `<!doctype html><html lang="en"><head><title>Money receipt</title></head><body><h1>Money receipt ${r?.docNo ?? ''}</h1><p>Office copy</p><p>Customer copy</p></body></html>`,
      });
    }
    if (path.startsWith('/e/real_estate.sale/') && path.endsWith('/attachments'))
      return json(route, 200, { items: [] });
    m = /^\/real-estate\/bookings\/([^/]+)\/sale$/.exec(path);
    if (m) {
      const s = this.byBooking(m[1]!);
      return json(route, 200, { sale: s ? { id: s.detail.id, docNo: s.detail.docNo } : null });
    }
    // Send reminder (P5-17): the server picks overdue before due.
    m = /^\/real-estate\/sales\/([^/]+)\/remind$/.exec(path);
    if (m && method === 'POST') {
      const s = this.bySale(m[1]!);
      if (!s) return error(route, 404, 'NOT_FOUND', 'Sale not found');
      const d = this.detail(s);
      const phone = d.applicants.find((a) => a.role === 'primary')?.phone;
      if (!phone) return error(route, 422, 'BUSINESS_RULE', 'The customer has no phone number');
      this.requests.push({ kind: 'remind', body });
      return json(route, 201, {
        kind: d.summary.overdueCount > 0 ? 'overdue' : 'due',
        to: phone,
        messageId: '0190f5a2-0000-7000-8000-00000000e001',
      });
    }
    m = /^\/real-estate\/sales\/([^/]+)(\/timeline)?$/.exec(path);
    if (m && method === 'GET') {
      const s = this.bySale(m[1]!);
      if (!s) return error(route, 404, 'NOT_FOUND', 'Sale not found');
      if (m[2])
        return json(route, 200, {
          items: s.receipts.map((r) => ({
            at: `${r.receiptDate}T05:00:00.000Z`,
            entity: 'real_estate.collection',
            recordId: r.id,
            action: 'create',
            details: { docNo: r.docNo, amount: r.amount },
            actorName: 'Salma Begum',
          })),
        });
      return json(route, 200, this.detail(s));
    }
    if (path === '/real-estate/collections/search') {
      const q = (query.get('q') ?? '').toLowerCase();
      const digits = q.replace(/\D/g, '');
      const items = [...this.sales.values()]
        .filter(
          (s) =>
            s.detail.booking.id === q ||
            s.detail.unit.code.toLowerCase().includes(q) ||
            s.detail.docNo.toLowerCase().includes(q) ||
            s.detail.applicants[0]!.name.toLowerCase().includes(q) ||
            (digits.length >= 6 &&
              (s.detail.applicants[0]!.phone ?? '').replace(/\D/g, '').includes(digits)),
        )
        .map((s) => this.target(s));
      return json(route, 200, { items });
    }
    if (path === '/real-estate/collections/deposit-accounts')
      return json(route, 200, {
        items: [
          {
            id: CASH_ID,
            code: '1101',
            name: 'Cash — Head office',
            nameBn: 'নগদ — প্রধান কার্যালয়',
            kind: 'cash',
          },
          { id: BANK_ID, code: '1111', name: 'Dutch-Bangla Bank', nameBn: null, kind: 'bank' },
        ],
      });
    if (path === '/real-estate/collections/recent')
      return json(route, 200, {
        items: this.posts.length
          ? this.detail(this.sales.get(SALE_ID)!).collections.slice(0, 5)
          : [],
      });
    if (path === '/real-estate/collections/preview' && method === 'POST') {
      const b = body as { bookingId: string; amount: string; receiptDate?: string };
      const s = this.byBooking(b.bookingId)!;
      const out = allocate(s.dues, b.amount, b.receiptDate ?? TODAY, 'last');
      return json(route, 200, {
        lines: out.lines.map((l) => {
          const d = s.dues.find((x) => x.id === l.scheduleId)!;
          return {
            id: d.id,
            seq: d.seq,
            dueType: d.dueType,
            partNo: d.partNo,
            partCount: d.partCount,
            label: d.label,
            dueDate: d.dueDate,
            amount: l.amount,
            full: l.full,
          };
        }),
        allocated: out.allocated,
        advance: out.advance,
        amountInWords: { en: `Taka ${m2(b.amount)} only`, bn: `${m2(b.amount)} টাকা মাত্র` },
        openDues: s.dues
          .filter((d) => new Decimal(d.amount).gt(d.paidAmount))
          .map((d) => ({
            ...d,
            status: dueStatus(d, TODAY),
            left: m2(new Decimal(d.amount).minus(d.paidAmount)),
          })),
        nextDue: saleSummary(s.dues, TODAY).nextDue,
      });
    }
    if (path === '/real-estate/collections' && method === 'POST') {
      const b = body as Record<string, string> & {
        bookingId: string;
        amount: string;
        mode: string;
        receiptDate: string;
      };
      const key = headers['idempotency-key'] ?? null;
      this.posts.push({ key, body: b });
      const s = this.byBooking(b.bookingId)!;
      const replay = key ? s.receipts.find((r) => (r as { key?: string }).key === key) : undefined;
      if (replay) return json(route, 200, replay, { 'Idempotent-Replayed': 'true' });
      const out = allocate(s.dues, b.amount, b.receiptDate, 'last');
      for (const l of out.lines) {
        const d = s.dues.find((x) => x.id === l.scheduleId)!;
        d.paidAmount = m2(new Decimal(d.paidAmount).plus(l.amount));
      }
      const r = this.receipt(
        s,
        b.amount,
        b.mode as CollectionDetail['mode'],
        'received',
        b.receiptDate,
        [],
      );
      r.allocations = out.lines.map((l) =>
        this.alloc(
          s.dues.find((x) => x.id === l.scheduleId)!,
          l.amount,
          b.receiptDate,
        ),
      );
      r.allocated = out.allocated;
      r.advance = out.advance;
      r.chequeNo = b['chequeNo'] ?? null;
      r.chequeDate = b['chequeDate'] ?? null;
      r.pdc = !!b['chequeDate'] && b['chequeDate'] > b.receiptDate;
      (r as { key?: string | null }).key = key;
      s.receipts.unshift(r);
      return json(route, 201, r);
    }
    m = /^\/real-estate\/collections\/([^/]+)$/.exec(path);
    if (m && method === 'GET') {
      const r = [...this.sales.values()].flatMap((s) => s.receipts).find((x) => x.id === m[1]);
      return r ? json(route, 200, r) : error(route, 404, 'NOT_FOUND', 'Money receipt not found');
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
