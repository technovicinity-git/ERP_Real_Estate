// Bookings and payment schedules (P5-07, P5-08) on a real database.
// P5-07 AC: a discount above the setting waits for approval (`pending_approval`, unit still held)
// and is confirmed from the approver's inbox; applicants are deduplicated by phone/NID; nominee
// shares total 100. P5-08 AC: the schedule adds up to the price exactly (Standard 36M on
// 7,500,000); milestone dues get their date when the milestone is reached; a reschedule keeps
// the sum and the history.
import type { BookingDetail } from '@nexus/contracts';
import { Decimal } from '@nexus/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

let world: AuthWorld;
let admin: Browser;
let salma: Browser;
let projectId: string;
let planId: string;
const unitIds = new Map<string, string>();

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  const res = await admin.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}

async function grant(userId: string, keys: string[]) {
  const role = await admin.post('/admin/roles', { key: 'booking_sales', name: { en: 'Sales' } });
  const id = (role.body as { id: string }).id;
  const res = await admin.put(`/admin/roles/${id}/permissions`, {
    grants: keys.map((key) => ({ key, scope: 'company' })),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null });
}

const sum = (rows: { amount: string }[]) =>
  rows.reduce((s, r) => s.plus(r.amount), new Decimal(0)).toFixed(2);

async function detail(id: string, who = salma) {
  const res = await who.get(`/real-estate/bookings/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as BookingDetail;
}
async function patch(id: string, body: Record<string, unknown>, who = salma) {
  const current = await detail(id, who);
  const res = await who.patch(`/real-estate/bookings/${id}`, { version: current.version, ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as BookingDetail;
}
async function startBooking(code: string, who = salma) {
  const res = await who.post('/real-estate/bookings', { unitId: unitIds.get(code) });
  expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
  return (res.body as { id: string }).id;
}
async function applicant(name: string, phone: string, nid?: string) {
  const res = await salma.post('/real-estate/applicants', { name, phone, ...(nid ? { nid } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { id: string }).id;
}
async function confirm(id: string, who = salma) {
  const d = await detail(id, who);
  const ready = await who.post(`/real-estate/bookings/${id}/ready`, { version: d.version });
  expect(ready.status, JSON.stringify(ready.body)).toBe(200);
  return who.post(`/e/real_estate.booking/${id}/transition`, { transition: 'confirm' });
}
const unitStatus = async (code: string) =>
  ((await admin.get(`/e/real_estate.unit/${unitIds.get(code)}`)).body as { data: Row }).data[
    'status'
  ];

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.120';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  await grant(world.salesId, [
    're.booking.read',
    're.booking.create',
    're.unit.read',
    're.project.read',
    'core.party.read',
    'core.party.create',
    'wf.booking.confirm',
    'wf.booking.cancel',
  ]);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.121';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  const series = await admin.post('/admin/number-series', {
    key: 'bk',
    name: 'Bookings',
    docType: 're.booking',
    format: '{PREFIX}-{FY}-{#####}',
    resetPolicy: 'fiscal_yearly',
  });
  expect(series.status, JSON.stringify(series.body)).toBe(201);
  projectId = (await create('real_estate.project', { code: 'GV', name: 'Green View' })).id;
  const building = await create('real_estate.building', {
    project_id: projectId,
    code: 'A',
    name: 'Tower A',
    floors_count: 6,
  });
  const gen = await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
    positions: ['A', 'B', 'C'],
    fromLevel: 1,
    toLevel: 4,
    unitType: 'flat',
    sizeSft: '1500',
  });
  expect(gen.status, JSON.stringify(gen.body)).toBe(201);
  const list = await create('real_estate.price_list', {
    project_id: projectId,
    name: 'Launch',
    effective_from: '2020-01-01',
    rates: [{ rate_per_sft: '5000' }],
  });
  expect((await admin.post(`/real-estate/price-lists/${list.id}/apply`, {})).status).toBe(200);
  const units = (await admin.get(`/real-estate/availability?projectId=${projectId}`)).body as {
    units: { id: string; code: string; total: string }[];
  };
  for (const u of units.units) unitIds.set(u.code, u.id);
  expect(units.units.find((u) => u.code === 'A-1')!.total).toBe('7500000.00');

  planId = (
    await create('real_estate.payment_plan', {
      code: 'STD36',
      name: 'Standard 36 months',
      rounding: 'nearest_100',
      remainder_to: 'last',
      items: [
        { seq: 1, item_type: 'booking_money', basis: 'percent', value: '10' },
        { seq: 2, item_type: 'down_payment', basis: 'percent', value: '20', offset_days: 30 },
        {
          seq: 3,
          item_type: 'installment',
          basis: 'percent',
          value: '60',
          count: 36,
          frequency: 'monthly',
          offset_days: 60,
        },
        {
          seq: 4,
          item_type: 'milestone',
          basis: 'percent',
          value: '10',
          milestone_key: 'handover',
        },
      ],
    })
  ).id;
});

afterAll(async () => {
  await world?.close();
});

describe('payment plans (P5-08)', () => {
  it('refuses a plan whose percent lines are not 100%', async () => {
    const res = await admin.post('/e/real_estate.payment_plan', {
      code: 'BAD',
      name: 'Bad',
      items: [{ seq: 1, item_type: 'booking_money', basis: 'percent', value: '10' }],
    });
    expectError(res, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(res.body)).toContain('percent_total');
  });

  it('offers the active plans of the project', async () => {
    const res = await salma.get(`/real-estate/payment-plans?projectId=${projectId}`);
    expect(res.status).toBe(200);
    expect((res.body as { items: { code: string }[] }).items.map((p) => p.code)).toEqual(['STD36']);
  });
});

describe('booking wizard (P5-07)', () => {
  let bookingId: string;
  let karim: string;

  it('a draft holds the unit ("Held (draft)") and resumes instead of doubling', async () => {
    bookingId = await startBooking('A-1');
    expect(await unitStatus('A-1')).toBe('held');
    const grid = (await salma.get(`/real-estate/availability?projectId=${projectId}`)).body as {
      units: { code: string; hold: { draft: boolean; bookingId: string | null } | null }[];
    };
    expect(grid.units.find((u) => u.code === 'A-1')!.hold).toMatchObject({
      draft: true,
      bookingId,
    });
    expect(await startBooking('A-1')).toBe(bookingId);
    const d = await detail(bookingId);
    expect(d).toMatchObject({ status: 'draft', amount: '7500000.00', planId });
    expect(d.amountInWords.en).toMatch(/seventy-five lakh/i);
    expect(d.issues.map((i) => i.code)).toEqual(['applicant_required']);
  });

  it('dedupes applicants by phone and NID; create anyway needs a reason', async () => {
    karim = await applicant('Karim Ahmed', '01711-000001', '1990123456789');
    const dup = await salma.get('/real-estate/applicants/duplicates?phone=+8801711000001');
    expect((dup.body as { items: { id: string; matchedOn: string }[] }).items).toEqual([
      expect.objectContaining({ id: karim, matchedOn: 'phone' }),
    ]);
    const res = await salma.post('/real-estate/applicants', {
      name: 'K. Ahmed',
      phone: '01999000000',
      nid: '1990123456789',
    });
    expectError(res, 409, 'DUPLICATE');
    const anyway = await salma.post('/real-estate/applicants', {
      name: 'K. Ahmed',
      phone: '01999000000',
      nid: '1990123456789',
      duplicateReason: 'Different person, same NID typed by the bank',
    });
    expect(anyway.status).toBe(201);
  });

  it('checks applicants and nominee shares', async () => {
    const one = await patch(bookingId, {
      step: 2,
      applicants: [{ partyId: karim, role: 'primary' }],
      nominees: [
        { name: 'Rina Ahmed', relation: 'Wife', sharePercent: '60' },
        { name: 'Rafi Ahmed', relation: 'Son', sharePercent: '30' },
      ],
    });
    expect(one.applicants[0]).toMatchObject({ partyId: karim, role: 'primary' });
    expect(one.issues.map((i) => i.code)).toEqual(['nominee_shares']);
    const res = await salma.patch(`/real-estate/bookings/${bookingId}`, {
      version: one.version,
      applicants: [
        { partyId: karim, role: 'primary' },
        { partyId: karim, role: 'co_applicant' },
      ],
    });
    expectError(res, 400, 'VALIDATION_FAILED');
    const two = await patch(bookingId, {
      nominees: [
        { name: 'Rina Ahmed', relation: 'Wife', sharePercent: '60' },
        { name: 'Rafi Ahmed', relation: 'Son', sharePercent: '40' },
      ],
    });
    expect(two.issues).toEqual([]);
  });

  it('previews the Standard 36M schedule: exact sum, milestone undated', async () => {
    const d = await detail(bookingId);
    expect(d.schedule).toHaveLength(39);
    expect(sum(d.schedule)).toBe('7500000.00');
    expect(d.bookingMoney).toBe('750000.00');
    expect(d.schedule.at(-1)).toMatchObject({ dueType: 'milestone', dueDate: null });
  });

  it('a discount above the limit waits for approval; the unit stays held; inbox approves', async () => {
    const res = await salma.patch(`/real-estate/bookings/${bookingId}`, {
      version: (await detail(bookingId)).version,
      discountKind: 'amount',
      discountValue: '150000',
    });
    const d = res.body as BookingDetail;
    expect(d.discountAmount).toBe('150000.00');
    expect(d.amount).toBe('7350000.00');
    expect(d.needsApproval).toBe(true);
    expect(d.issues.map((i) => i.code)).toEqual(['required']); // reason
    await patch(bookingId, { discountReason: 'Launch offer for a corporate client' });
    expect(sum((await detail(bookingId)).schedule)).toBe('7350000.00');

    const out = await confirm(bookingId);
    expect(out.status, JSON.stringify(out.body)).toBe(202);
    const pending = await detail(bookingId);
    expect(pending.status).toBe('pending_approval');
    expect(pending.approvalRequestId).toEqual(expect.any(String));
    expect(await unitStatus('A-1')).toBe('held');
    // Not editable while pending.
    const edit = await salma.patch(`/real-estate/bookings/${bookingId}`, {
      version: pending.version,
      note: 'x',
    });
    expectError(edit, 409, 'INVALID_STATE');

    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === bookingId)!;
    const ok = await admin.post(`/approvals/${req.id}/approve`, {});
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    const done = await detail(bookingId);
    expect(done.status).toBe('confirmed');
    expect(done.docNo).toMatch(/^BK-/);
    expect(await unitStatus('A-1')).toBe('booked');
    expect(done.hold?.status).toBe('converted');
    expect(done.schedule.every((r) => r.id)).toBe(true);
    expect(sum(done.schedule)).toBe('7350000.00');
    expect(done.revisions.map((r) => r.kind)).toEqual(['generated']);
  });

  it('a rejected approval puts the draft back (unit still held)', async () => {
    const id = await startBooking('A-2');
    await patch(id, {
      applicants: [{ partyId: karim, role: 'primary' }],
      discountKind: 'percent',
      discountValue: '5',
      discountReason: 'Repeat customer',
    });
    expect((await confirm(id)).status).toBe(202);
    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === id)!;
    const no = await admin.post(`/approvals/${req.id}/reject`, { comment: 'Too much' });
    expect(no.status, JSON.stringify(no.body)).toBe(200);
    expect((await detail(id)).status).toBe('draft');
    expect(await unitStatus('A-2')).toBe('held');
  });

  it('without a big discount it confirms at once; cancel frees the unit', async () => {
    const id = await startBooking('B-1');
    await patch(id, { applicants: [{ partyId: karim, role: 'primary' }] });
    const out = await confirm(id);
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(await unitStatus('B-1')).toBe('booked');
    const cancel = await salma.post(`/e/real_estate.booking/${id}/transition`, {
      transition: 'cancel',
      comment: 'Customer withdrew',
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect(await unitStatus('B-1')).toBe('available');
    const d = await detail(id);
    expect(d.status).toBe('cancelled');
    expect(d.schedule.every((r) => r.status === 'waived')).toBe(false); // preview after cancel
  });

  it('the generic API refuses to write bookings', async () => {
    const res = await admin.post('/e/real_estate.booking', { note: 'x' });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('two salespeople starting the same unit end up on one draft', async () => {
    const [a, b] = await Promise.all([startBooking('C-2'), startBooking('C-2', admin)]);
    expect(a).toBe(b);
    expect(await unitStatus('C-2')).toBe('held');
  });

  it('an edited schedule must add up and needs approval', async () => {
    const id = await startBooking('C-3');
    const d = await patch(id, {
      applicants: [{ partyId: karim, role: 'primary' }],
      schedule: [
        { dueType: 'booking_money', dueDate: '2027-01-01', amount: '1000000' },
        { dueType: 'installment', dueDate: '2027-02-01', amount: '6000000' },
      ],
    });
    expect(d.scheduleCustom).toBe(true);
    expect(d.issues.map((i) => i.code)).toEqual(['schedule_invalid']);
    const ok = await patch(id, {
      schedule: [
        { dueType: 'booking_money', dueDate: '2027-01-01', amount: '1000000' },
        { dueType: 'installment', dueDate: '2027-02-01', amount: '6500000' },
      ],
    });
    expect(ok.issues).toEqual([]);
    expect(ok.needsApproval).toBe(true);
  });
});

describe('schedules after confirmation (P5-08)', () => {
  let bookingId: string;

  beforeAll(async () => {
    const res = await salma.get('/real-estate/applicants/duplicates?phone=01711000001');
    const karim = (res.body as { items: { id: string }[] }).items[0]!.id;
    bookingId = await startBooking('A-3');
    await patch(bookingId, { applicants: [{ partyId: karim, role: 'primary' }] });
    expect((await confirm(bookingId)).status).toBe(200);
  });

  it('reaching a milestone dates its dues', async () => {
    const res = await admin.post(`/real-estate/projects/${projectId}/milestones/handover/reach`, {
      date: '2029-06-30',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { dated: number }).dated).toBeGreaterThanOrEqual(1);
    const d = await detail(bookingId);
    expect(d.schedule.at(-1)).toMatchObject({ dueType: 'milestone', dueDate: '2029-06-30' });
    expect(d.revisions[0]!.kind).toBe('milestone');
  });

  it('reschedules with the exact sum and keeps the old schedule', async () => {
    const bad = await admin.post(`/real-estate/bookings/${bookingId}/reschedule`, {
      reason: 'Customer asked',
      rows: [{ dueType: 'installment', dueDate: '2027-01-01', amount: '7000000' }],
    });
    expectError(bad, 400, 'VALIDATION_FAILED');
    expect(JSON.stringify(bad.body)).toContain('sum_mismatch');
    const res = await admin.post(`/real-estate/bookings/${bookingId}/reschedule`, {
      reason: 'Customer asked for 3 parts',
      rows: [
        { dueType: 'booking_money', dueDate: '2027-01-01', amount: '750000' },
        { dueType: 'installment', dueDate: '2027-06-01', amount: '3375000' },
        { dueType: 'installment', dueDate: '2027-12-01', amount: '3375000' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const d = res.body as BookingDetail;
    expect(d.schedule).toHaveLength(3);
    expect(sum(d.schedule)).toBe('7500000.00');
    expect(d.revisions.map((r) => r.kind)).toEqual(['rescheduled', 'milestone', 'generated']);
    expect(d.revisions[0]).toMatchObject({ reason: 'Customer asked for 3 parts', rows: 39 });
  });

  it('needs re.schedule.reschedule; revisions are insert-only', async () => {
    const res = await salma.post(`/real-estate/bookings/${bookingId}/reschedule`, {
      reason: 'x',
      rows: [{ dueType: 'installment', dueDate: '2027-01-01', amount: '7500000' }],
    });
    expectError(res, 403, 'FORBIDDEN');
    const err = await world.owner.db
      .execute(sql`update re_schedule_revisions set reason = 'x'`)
      .then(
        () => '',
        (e: unknown) => `${(e as Error).message} ${(e as { cause?: Error }).cause?.message ?? ''}`,
      );
    expect(err).toMatch(/insert-only/);
  });
});
