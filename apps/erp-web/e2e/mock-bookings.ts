// Mock of the booking API for browser flows (P5-07, P5-08): start/resume a draft for a held unit,
// the wizard's saves, `…/ready`, the `confirm`/`cancel` transitions (a discount above the limit
// goes to the approvals inbox; approving it confirms the booking), applicants with the phone/NID
// duplicate check, payment plans and reschedule. Schedules and discounts come from the REAL rules
// of @nexus/module-real-estate (generateSchedule, discountAmount, checkSchedule, dueStatus);
// erp-api's test/api/bookings.test.ts covers the database side.
import type {
  ApprovalRequestView,
  AvailabilityUnit,
  BookingDetail,
  BookingIssue,
  ScheduleLine,
  ScheduleRowInput,
  UnitPrice,
} from '@nexus/contracts';
import { Decimal } from '@nexus/contracts';
import {
  checkSchedule,
  discountAmount,
  dueStatus,
  generateSchedule,
  type PlanDef,
  PlanError,
} from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
let seq = 0x20000;
const nextId = () => uuid((seq += 1));
const TODAY = '2026-12-06';
const NOW = '2026-12-06T04:00:00.000Z';
export const BOOKING_APPROVAL_ID = uuid(0xa201);
export const PLAN_ID = uuid(0xe301);
const DISCOUNT_ABOVE = '100000.00';

const STANDARD_36: PlanDef = {
  rounding: 'nearest_100',
  remainderTo: 'last',
  items: [
    { itemType: 'booking_money', basis: 'percent', value: '10' },
    { itemType: 'down_payment', basis: 'percent', value: '20', offsetDays: 30 },
    {
      itemType: 'installment',
      basis: 'percent',
      value: '60',
      count: 36,
      frequency: 'monthly',
      offsetDays: 60,
    },
    { itemType: 'milestone', basis: 'percent', value: '10', milestoneKey: 'handover' },
  ],
};

interface Party {
  id: string;
  code: string;
  name: string;
  phone: string | null;
  nid: string | null;
}

interface Booking {
  id: string;
  docNo: string | null;
  status: BookingDetail['status'];
  version: number;
  step: number;
  unit: AvailabilityUnit;
  holdId: string;
  holdExpiresAt: string;
  applicants: { partyId: string; role: 'primary' | 'co_applicant' }[];
  nominees: BookingDetail['nominees'];
  discountKind: BookingDetail['discountKind'];
  discountValue: string | null;
  discountReason: string | null;
  planId: string | null;
  custom: ScheduleRowInput[] | null;
  saved: ScheduleLine[] | null;
  documentsMissing: boolean;
  revisions: BookingDetail['revisions'];
  cancelReason: string | null;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string, details?: unknown) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e', details } });
const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');

export class MockBookings {
  readonly bookings: Booking[] = [];
  readonly parties: Party[] = [
    {
      id: uuid(0xc001),
      code: 'CUS-000001',
      name: 'Karim Ahmed',
      phone: '01711000001',
      nid: '1234567890',
    },
  ];

  constructor(
    private readonly approvals: ApprovalRequestView[],
    private readonly units: {
      unit: (id: string) => AvailabilityUnit | undefined;
      projectOf: (u: AvailabilityUnit) => string;
      price: (u: AvailabilityUnit) => UnitPrice;
      move: (u: AvailabilityUnit, to: AvailabilityUnit['status']) => void;
    },
  ) {}

  claims(path: string) {
    return (
      path.startsWith('/real-estate/bookings') ||
      path.startsWith('/real-estate/payment-plans') ||
      path.startsWith('/real-estate/applicants') ||
      path.startsWith('/e/real_estate.booking/')
    );
  }

  /** Approval decided in the inbox → the booking follows (like the workflow engine). */
  private sync(b: Booking) {
    const req = this.approvals.find((a) => a.recordId === b.id);
    if (b.status !== 'pending_approval' || !req || req.status === 'pending') return;
    if (req.status === 'approved') this.confirmNow(b);
    else b.status = 'draft';
  }

  private confirmNow(b: Booking) {
    b.status = 'confirmed';
    b.docNo = `BK-2026-${String(this.bookings.indexOf(b) + 1).padStart(5, '0')}`;
    this.units.move(b.unit, 'booked');
    b.unit.hold = null;
    b.saved = this.preview(b).lines;
    b.revisions.push({
      revision: 1,
      kind: 'generated',
      reason: null,
      total: this.amount(b),
      at: NOW,
      byName: 'Salma Begum',
      rows: b.saved.length,
    });
    b.version += 1;
  }

  private price(b: Booking) {
    return this.units.price(b.unit);
  }
  private discount(b: Booking) {
    return discountAmount(this.price(b).total, b.discountKind, b.discountValue);
  }
  private amount(b: Booking) {
    return new Decimal(this.price(b).total).minus(this.discount(b)).toFixed(2);
  }

  private preview(b: Booking): { lines: ScheduleLine[]; error: string | null } {
    const line = (l: Omit<ScheduleLine, 'id' | 'paidAmount' | 'waivedAmount' | 'status'>) => ({
      ...l,
      id: null,
      paidAmount: '0.00',
      waivedAmount: '0.00',
      status: dueStatus({ ...l, paidAmount: '0', waivedAmount: '0' }, TODAY),
    });
    if (b.custom) {
      return {
        lines: b.custom.map((r, i) =>
          line({
            seq: i + 1,
            dueType: r.dueType,
            partNo: 1,
            partCount: 1,
            label: r.label ?? null,
            dueDate: r.dueDate,
            milestoneKey: r.milestoneKey ?? null,
            chargeKey: null,
            amount: new Decimal(String(r.amount)).toFixed(2),
          }),
        ),
        error:
          checkSchedule(
            b.custom.map((r) => ({
              dueType: r.dueType,
              dueDate: r.dueDate,
              amount: String(r.amount),
            })),
            this.amount(b),
          )[0]?.message ?? null,
      };
    }
    if (!b.planId) return { lines: [], error: null };
    try {
      return {
        lines: generateSchedule(STANDARD_36, { total: this.amount(b), bookingDate: TODAY }).map(
          line,
        ),
        error: null,
      };
    } catch (e) {
      if (e instanceof PlanError) return { lines: [], error: e.message };
      throw e;
    }
  }

  detail(b: Booking): BookingDetail {
    this.sync(b);
    const price = this.price(b);
    const disc = this.discount(b);
    const amount = this.amount(b);
    const pv = b.saved ? { lines: b.saved, error: null } : this.preview(b);
    const issues: BookingIssue[] = [];
    if (b.status === 'draft') {
      if (!b.applicants.some((a) => a.role === 'primary'))
        issues.push({
          step: 2,
          path: 'applicants',
          code: 'applicant_required',
          message: 'Add the primary applicant',
        });
      if (b.nominees.length) {
        const share = b.nominees.reduce((s, n) => s.plus(n.sharePercent), new Decimal(0));
        if (!share.eq(100))
          issues.push({
            step: 2,
            path: 'nominees',
            code: 'nominee_shares',
            message: `Nominee shares add up to ${share.toString()}%, not 100%`,
          });
      }
      if (b.discountKind !== 'none' && !b.discountReason)
        issues.push({
          step: 3,
          path: 'discountReason',
          code: 'required',
          message: 'Say why there is a discount',
        });
      if (!b.planId && !b.custom)
        issues.push({
          step: 4,
          path: 'planId',
          code: 'plan_required',
          message: 'Choose a payment plan',
        });
      else if (pv.error)
        issues.push({ step: 4, path: 'schedule', code: 'schedule_invalid', message: pv.error });
    }
    const pending = this.approvals.find((a) => a.recordId === b.id && a.status === 'pending');
    const needsApproval = new Decimal(disc).gt(DISCOUNT_ABOVE) || b.custom !== null;
    return {
      id: b.id,
      docNo: b.docNo,
      status: b.status,
      version: b.version,
      step: b.step,
      ready: issues.length === 0,
      bookingDate: TODAY,
      project: { id: this.units.projectOf(b.unit), code: 'LVR', name: 'Lake View Residence' },
      unit: {
        id: b.unit.id,
        code: b.unit.code,
        status: b.unit.status,
        unitType: b.unit.unitType,
        sizeSft: b.unit.sizeSft,
        floorLabel: String(b.unit.level),
        facing: b.unit.facing,
      },
      hold:
        b.status === 'draft' || b.status === 'pending_approval'
          ? { id: b.holdId, expiresAt: b.holdExpiresAt, status: 'active' }
          : null,
      leadId: null,
      applicants: b.applicants.map((a) => {
        const p = this.parties.find((x) => x.id === a.partyId)!;
        return { ...a, code: p.code, name: p.name, phone: p.phone, nid: p.nid };
      }),
      nominees: b.nominees,
      price,
      priceChanged: false,
      currentTotal: price.total,
      discountKind: b.discountKind,
      discountValue: b.discountValue,
      discountAmount: disc,
      discountReason: b.discountReason,
      amount,
      amountInWords: { en: `Taka ${amount} only`, bn: `${amount} টাকা মাত্র` },
      bookingMoney: pv.lines.find((l) => l.dueType === 'booking_money')?.amount ?? '0.00',
      discountApprovalAbove: DISCOUNT_ABOVE,
      planId: b.planId,
      agent: null,
      scheduleCustom: b.custom !== null,
      schedule: pv.lines,
      scheduleError: pv.error,
      documentsMissing: b.documentsMissing,
      note: null,
      issues,
      needsApproval: b.status === 'draft' && needsApproval,
      approvalRequestId: pending?.id ?? null,
      revisions: b.revisions,
      cancelReason: b.cancelReason,
    };
  }

  private request(b: Booking): ApprovalRequestView {
    return {
      id: BOOKING_APPROVAL_ID,
      entity: 'real_estate.booking',
      entityLabel: { en: 'Booking', bn: 'বুকিং' },
      recordId: b.id,
      title: `Booking ${b.unit.code}`,
      workflow: 'booking',
      transition: 'confirm',
      transitionLabel: { en: 'Confirm', bn: 'নিশ্চিত করুন' },
      fromState: 'draft',
      toState: 'confirmed',
      status: 'pending',
      stepIndex: 0,
      steps: [
        {
          name: { en: 'Sales manager', bn: 'বিক্রয় ব্যবস্থাপক' },
          rule: 'any',
          approvers: [{ type: 'permission', value: 're.booking.approve' }],
          escalated: false,
          slaHours: 24,
          decisions: [],
        },
      ],
      amount: this.amount(b),
      requestedBy: '0190f5a2-0000-7000-8000-0000000000bb',
      requesterName: 'Salma Begum',
      requestedAt: NOW,
      dueAt: '2026-12-07T04:00:00.000Z',
      overdue: false,
      comment: null,
      canDecide: true,
      mine: false,
    };
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    if (method === 'GET' && path === '/real-estate/payment-plans')
      return json(route, 200, {
        items: [
          {
            id: PLAN_ID,
            code: 'STD36',
            name: 'Standard 36 months',
            nameBn: 'স্ট্যান্ডার্ড ৩৬ মাস',
            projectId: null,
          },
        ],
      });
    if (method === 'GET' && path === '/real-estate/applicants/duplicates') {
      const phone = digits(query.get('phone')).slice(-10);
      const nid = digits(query.get('nid'));
      const items = this.parties.flatMap((p): (Party & { matchedOn: 'phone' | 'nid' })[] => {
        if (nid && digits(p.nid) === nid) return [{ ...p, matchedOn: 'nid' as const }];
        if (phone.length >= 10 && digits(p.phone).slice(-10) === phone)
          return [{ ...p, matchedOn: 'phone' as const }];
        return [];
      });
      return json(route, 200, { items });
    }
    if (method === 'POST' && path === '/real-estate/applicants') {
      const b = body as { name: string; phone: string; nid?: string };
      const p: Party = {
        id: nextId(),
        code: `CUS-${String(this.parties.length + 1).padStart(6, '0')}`,
        name: b.name,
        phone: b.phone,
        nid: b.nid ?? null,
      };
      this.parties.push(p);
      return json(route, 201, p);
    }
    if (method === 'POST' && path === '/real-estate/bookings') {
      const { unitId } = body as { unitId: string };
      const u = this.units.unit(unitId);
      if (!u) return error(route, 404, 'NOT_FOUND', 'Unit not found');
      const draft = this.bookings.find((x) => x.unit.id === unitId && x.status === 'draft');
      if (draft) return json(route, 200, { id: draft.id, resumed: true });
      if (u.status !== 'available')
        return error(route, 409, 'UNIT_NOT_AVAILABLE', `${u.code} is not available`);
      this.units.move(u, 'held');
      const b: Booking = {
        id: nextId(),
        docNo: null,
        status: 'draft',
        version: 1,
        step: 1,
        unit: u,
        holdId: nextId(),
        holdExpiresAt: '2026-12-08T04:00:00.000Z',
        applicants: [],
        nominees: [],
        discountKind: 'none',
        discountValue: null,
        discountReason: null,
        planId: null,
        custom: null,
        saved: null,
        documentsMissing: false,
        revisions: [],
        cancelReason: null,
      };
      u.hold = {
        id: b.holdId,
        expiresAt: b.holdExpiresAt,
        holderName: null,
        draft: true,
        bookingId: b.id,
      };
      this.bookings.push(b);
      return json(route, 201, { id: b.id, resumed: false });
    }

    const m = /^\/(?:real-estate\/bookings|e\/real_estate\.booking)\/([^/]+)(\/.*)?$/.exec(path);
    const b = m ? this.bookings.find((x) => x.id === m[1]) : undefined;
    if (!m || !b) return error(route, 404, 'NOT_FOUND', 'Booking not found');
    const rest = m[2] ?? '';
    const isApi = path.startsWith('/real-estate/');

    if (isApi && rest === '' && method === 'GET') return json(route, 200, this.detail(b));
    if (isApi && rest === '' && method === 'PATCH') {
      const p = body as Record<string, unknown> & { version: number };
      if (p.version !== b.version)
        return error(route, 409, 'VERSION_CONFLICT', 'Someone else changed this booking');
      if (typeof p['step'] === 'number') b.step = p['step'];
      if (p['applicants']) b.applicants = p['applicants'] as Booking['applicants'];
      if (p['nominees']) b.nominees = p['nominees'] as Booking['nominees'];
      if (p['discountKind']) b.discountKind = p['discountKind'] as Booking['discountKind'];
      if ('discountValue' in p) b.discountValue = (p['discountValue'] as string | null) ?? null;
      if ('discountReason' in p) b.discountReason = (p['discountReason'] as string | null) ?? null;
      if (b.discountKind === 'none') b.discountValue = null;
      if ('planId' in p) b.planId = (p['planId'] as string | null) ?? null;
      if ('schedule' in p) b.custom = (p['schedule'] as ScheduleRowInput[] | null) ?? null;
      if (typeof p['documentsMissing'] === 'boolean') b.documentsMissing = p['documentsMissing'];
      b.version += 1;
      return json(route, 200, this.detail(b));
    }
    if (isApi && rest === '/ready' && method === 'POST') {
      const d = this.detail(b);
      if (d.issues.length)
        return error(
          route,
          400,
          'VALIDATION_FAILED',
          d.issues[0]!.message,
          d.issues.map((i) => ({ path: i.path, code: i.code, message: i.message })),
        );
      return json(route, 200, d);
    }
    if (isApi && rest === '/reschedule' && method === 'POST') {
      const r = body as { reason: string; rows: ScheduleRowInput[] };
      const rows = r.rows.map((x) => ({
        dueType: x.dueType,
        label: x.label ?? null,
        dueDate: x.dueDate,
        milestoneKey: x.milestoneKey ?? null,
        amount: String(x.amount),
      }));
      const issues = checkSchedule(rows, this.amount(b));
      if (issues.length) return error(route, 400, 'VALIDATION_FAILED', issues[0]!.message, issues);
      b.saved = rows.map((x, i) => ({
        id: nextId(),
        seq: i + 1,
        dueType: x.dueType,
        partNo: 1,
        partCount: 1,
        label: x.label ?? null,
        dueDate: x.dueDate,
        milestoneKey: x.milestoneKey ?? null,
        chargeKey: null,
        amount: new Decimal(x.amount).toFixed(2),
        paidAmount: '0.00',
        waivedAmount: '0.00',
        status: dueStatus({ ...x, paidAmount: '0', waivedAmount: '0' }, TODAY),
      }));
      b.revisions.push({
        revision: b.revisions.length + 1,
        kind: 'rescheduled',
        reason: r.reason,
        total: this.amount(b),
        at: NOW,
        byName: 'Salma Begum',
        rows: rows.length,
      });
      b.version += 1;
      return json(route, 200, this.detail(b));
    }
    if (!isApi && rest === '/attachments') return json(route, 200, { items: [] });
    if (!isApi && rest === '/transition' && method === 'POST') {
      const t = body as { transition: string; comment?: string };
      const d = this.detail(b);
      if (t.transition === 'confirm' && b.status === 'draft') {
        if (d.issues.length)
          return error(route, 409, 'INVALID_STATE', 'The conditions for "confirm" are not met');
        if (d.needsApproval) {
          b.status = 'pending_approval';
          const req = this.request(b);
          this.approvals.push(req);
          return json(route, 202, { outcome: 'pending', state: 'pending_approval', request: req });
        }
        this.confirmNow(b);
        return json(route, 200, { outcome: 'done', state: 'confirmed', request: null });
      }
      if (t.transition === 'cancel' && b.status === 'confirmed') {
        if (!t.comment) return error(route, 400, 'VALIDATION_FAILED', 'A comment is required');
        b.status = 'cancelled';
        b.cancelReason = t.comment;
        this.units.move(b.unit, 'available');
        b.version += 1;
        return json(route, 200, { outcome: 'done', state: 'cancelled', request: null });
      }
      return error(route, 409, 'INVALID_STATE', 'Not allowed now');
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
