// Default automations and print templates of the sales cycle (P5-17) on a real database.
// - "Send reminder" on Sale 360 queues the SMS that fits (due / overdue) to the primary applicant;
//   it needs `re.sale.remind`;
// - the schedule automations remind on the due date and N days before (the client's setting);
// - a money receipt sends the thank-you SMS (event trigger with the payer's phone);
// - a booking waiting for approval tells the holders of `re.booking.approve` (not the requester);
// - allotment letter, agreement, customer statement (ledger with a running balance) and handover
//   letter render in English and Bangla with what the module computes for them.
import { todayIn } from '@nexus/contracts';
import type { EventEnvelope } from '@nexus/core-events';
import { outboxEvents } from '@nexus/db';
import {
  ActionRunner,
  AutomationContextRegistry,
  AutomationEngine,
  type RecordChanged,
} from '@nexus/engine';
import { NoticeService } from '@nexus/module-real-estate';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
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
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
let engine: AutomationEngine;
let projectId: string;
let planId: string;
let cashId: string;
const unitIds = new Map<string, string>();
const TODAY = todayIn('Asia/Dhaka');
/** 10:00 in Dhaka today (04:00 UTC), when the reminder automations run. */
const AT_TEN = new Date(`${TODAY}T04:00:00Z`);

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  const res = await admin.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}

/** A booking for `code` made ready (and confirmed unless `discount` asks for approval). */
async function booking(code: string, phone: string, discount?: string) {
  const start = await salma.post('/real-estate/bookings', { unitId: unitIds.get(code) });
  const bookingId = (start.body as { id: string }).id;
  const party = await salma.post('/real-estate/applicants', {
    name: `Buyer ${code}`,
    phone,
  });
  expect(party.status, JSON.stringify(party.body)).toBe(201);
  const v = async () =>
    ((await salma.get(`/real-estate/bookings/${bookingId}`)).body as { version: number }).version;
  const p = await salma.patch(`/real-estate/bookings/${bookingId}`, {
    version: await v(),
    applicants: [{ partyId: (party.body as { id: string }).id, role: 'primary' }],
    planId,
    ...(discount
      ? {
          discountKind: 'amount',
          discountValue: discount,
          discountReason: 'Corporate client offer',
        }
      : {}),
  });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  const ready = await salma.post(`/real-estate/bookings/${bookingId}/ready`, {
    version: await v(),
  });
  expect(ready.status, JSON.stringify(ready.body)).toBe(200);
  const c = await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
    transition: 'confirm',
  });
  // 202 = waiting for the discount approval.
  expect([200, 202], JSON.stringify(c.body)).toContain(c.status);
  return bookingId;
}

async function sale(code: string, phone: string) {
  const bookingId = await booking(code, phone);
  const conv = await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
    transition: 'convert',
  });
  expect(conv.status, JSON.stringify(conv.body)).toBe(200);
  const saleId = (
    (await salma.get(`/real-estate/bookings/${bookingId}/sale`)).body as { sale: { id: string } }
  ).sale.id;
  return { bookingId, saleId };
}

/** Delivers waiting outbox events of these types to the automation engine (as the worker does). */
async function deliver(types: string[]) {
  const events = await world.owner.db
    .select()
    .from(outboxEvents)
    .where(and(inArray(outboxEvents.eventType, types), isNull(outboxEvents.publishedAt)))
    .orderBy(asc(outboxEvents.createdAt));
  for (const e of events) {
    await world.owner.db
      .update(outboxEvents)
      .set({ publishedAt: new Date() })
      .where(eq(outboxEvents.id, e.id));
    const envelope: EventEnvelope = {
      id: e.id,
      type: e.eventType,
      tenantId: e.tenantId,
      companyId: e.companyId,
      aggregate: e.aggregate,
      aggregateId: e.aggregateId,
      actorId: e.actorId,
      requestId: e.requestId,
      occurredAt: e.createdAt.toISOString(),
    };
    if (e.eventType === 'core.record.changed')
      await engine.onRecordChanged(e.payload as RecordChanged, envelope);
    else await engine.onEvent(e.eventType, e.payload, envelope);
  }
}

async function messages(recordId: string) {
  const r = await world.owner.db.execute<{ template_key: string; to_addr: string; body: string }>(
    sql`select template_key, to_addr, body from message_log where record_id = ${recordId}
        order by created_at`,
  );
  return r.rows;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.170';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const role = await admin.post('/admin/roles', { key: 'notice_sales', name: { en: 'Sales' } });
  const roleId = (role.body as { id: string }).id;
  const grants = [
    're.booking.read',
    're.booking.create',
    're.unit.read',
    're.project.read',
    'core.party.read',
    'core.party.create',
    'wf.booking.confirm',
    'wf.booking.convert',
    're.sale.read',
    're.sale.remind',
    're.collection.read',
    're.collection.create',
    'print.allotment_letter',
    'print.sale_agreement',
    'print.customer_statement',
  ];
  await admin.put(`/admin/roles/${roleId}/permissions`, {
    grants: grants.map((key) => ({ key, scope: 'company' })),
  });
  await admin.post(`/admin/users/${world.salesId}/roles`, { roleId, companyId: null });
  // The admin also approves bookings through an ordinary role (super-admins get no notices).
  const approver = await admin.post('/admin/roles', { key: 'approver', name: { en: 'Approver' } });
  const approverId = (approver.body as { id: string }).id;
  await admin.put(`/admin/roles/${approverId}/permissions`, {
    grants: [{ key: 're.booking.approve', scope: 'company' }],
  });
  await admin.post(`/admin/users/${world.adminId}/roles`, { roleId: approverId, companyId: null });
  salma = new Browser(built.app);
  salma.ip = '203.0.113.171';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  cashId = accounts.items.find((a) => a.code === '1101')!.id;
  for (const [key, docType] of [
    ['bk', 're.booking'],
    ['sa', 're.sale'],
    ['mr', 're.money_receipt'],
  ] as const)
    await admin.post('/admin/number-series', {
      key,
      name: key,
      docType,
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
  projectId = (
    await create('real_estate.project', {
      code: 'NV',
      name: 'North View',
      project_type: 'apartment',
      milestones: [{ key: 'roof', name: 'Roof casting' }],
    })
  ).id;
  const b = await create('real_estate.building', {
    project_id: projectId,
    code: 'A',
    name: 'Tower A',
    floors_count: 4,
  });
  await admin.post(`/real-estate/buildings/${b.id}/generate-units`, {
    positions: ['A', 'B'],
    fromLevel: 1,
    toLevel: 3,
    unitType: 'flat',
    sizeSft: '1000',
  });
  const list = await create('real_estate.price_list', {
    project_id: projectId,
    name: 'Launch',
    effective_from: '2020-01-01',
    rates: [{ rate_per_sft: '10000' }],
  });
  await admin.post(`/real-estate/price-lists/${list.id}/apply`, {});
  const units = (await admin.get(`/real-estate/availability?projectId=${projectId}`)).body as {
    units: { id: string; code: string }[];
  };
  for (const u of units.units) unitIds.set(u.code, u.id);
  // Booking money today, down payment in 10 days, the rest at the roof casting.
  planId = (
    await create('real_estate.payment_plan', {
      code: 'P1',
      name: 'Plan',
      rounding: 'nearest_100',
      remainder_to: 'last',
      items: [
        { seq: 1, item_type: 'booking_money', basis: 'percent', value: '20' },
        { seq: 2, item_type: 'down_payment', basis: 'percent', value: '30', offset_days: 10 },
        { seq: 3, item_type: 'milestone', basis: 'percent', value: '50', milestone_key: 'roof' },
      ],
    })
  ).id;

  // The worker's engine, with the module's facts (as erp-worker wires it).
  const context = new AutomationContextRegistry();
  const notices = new NoticeService({ collections: built.collections! });
  for (const [entity, provider] of Object.entries(notices.automationContext()))
    context.register(entity, (repo, id) => provider(repo, id));
  engine = new AutomationEngine({
    db: world.app.db,
    metadata: built.metadata,
    context,
    settings: (tenantId) => built.settings.values(tenantId),
    runner: new ActionRunner({
      messaging: built.messaging.messaging,
      notifications: built.messaging.notifications,
    }),
    now: () => AT_TEN,
  });
});

afterAll(async () => {
  await world?.close();
});

describe('Send reminder (Sale 360)', () => {
  let saleId: string;

  it('queues the due reminder to the primary applicant', async () => {
    saleId = (await sale('A-1', '01711-800001')).saleId;
    const res = await salma.post(`/real-estate/sales/${saleId}/remind`, { locale: 'en' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ kind: 'due', to: '01711-800001' });
    const [m] = await messages(saleId);
    expect(m).toMatchObject({ template_key: 're.due_reminder', to_addr: '+8801711800001' });
    expect(m!.body).toContain('North View A-1');
    expect(m!.body).toContain('20,00,000');
  });

  it('refuses when the customer has no phone', async () => {
    const { saleId: noPhone } = await sale('A-2', '01711-800002');
    // The customer's number was removed later (party edited).
    await world.owner.db.execute(sql`update parties set phone = null where name = 'Buyer A-2'`);
    const res = await salma.post(`/real-estate/sales/${noPhone}/remind`, { locale: 'en' });
    expectError(res, 422, 'BUSINESS_RULE');
    expect(JSON.stringify(res.body)).toContain('no_phone');
  });
});

describe('default automations', () => {
  it('remind on the due date and N days before (the client’s setting)', async () => {
    const { saleId } = await sale('B-1', '01711-800003');
    const before = (await messages(saleId)).length;
    let runs = await engine.runScheduled(world.tenantId, AT_TEN);
    const today = runs.find((r) => r.automation === 're.due_reminder_today');
    expect(today?.ran).toBeGreaterThanOrEqual(1);
    const sent = (await messages(saleId)).slice(before);
    expect(sent.map((m) => m.template_key)).toEqual(['re.due_reminder']);

    // Booking money paid: the next due is the down payment, 10 days away.
    const res = await salma.post('/real-estate/collections', {
      bookingId: (
        await world.owner.db.execute<{ booking_id: string }>(
          sql`select booking_id from re_sales where id = ${saleId}`,
        )
      ).rows[0]!.booking_id,
      receiptDate: TODAY,
      mode: 'cash',
      depositAccountId: cashId,
      amount: '2000000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const setting = await admin.put('/admin/settings/real_estate.reminder_days_before', {
      value: 10,
    });
    expect(setting.status, JSON.stringify(setting.body)).toBe(200);
    // The next run (a later 10:00): the down payment is 10 days away = the setting.
    runs = await engine.runScheduled(world.tenantId, new Date(AT_TEN.getTime() + 86_400_000));
    expect(runs.find((r) => r.automation === 're.due_reminder_before')?.ran).toBe(1);
    const after = await messages(saleId);
    expect(after.filter((m) => m.template_key === 're.due_reminder').length).toBe(2);
    expect(after.at(-1)!.body).toContain('30,00,000');
  });

  it('thanks the payer by SMS for a money receipt', async () => {
    await deliver(['real_estate.collection.received']);
    const r = await world.owner.db.execute<{ to_addr: string; body: string }>(
      sql`select to_addr, body from message_log where template_key = 're.collection_receipt'`,
    );
    expect(r.rows.length).toBe(1);
    expect(r.rows[0]).toMatchObject({ to_addr: '+8801711800003' });
    expect(r.rows[0]!.body).toContain('North View B-1');
  });

  it('tells the approvers (not the requester) about a booking waiting for approval', async () => {
    const bookingId = await booking('B-2', '01711-800004', '200000');
    const status = await world.owner.db.execute<{ status: string }>(
      sql`select status from re_bookings where id = ${bookingId}`,
    );
    expect(status.rows[0]!.status).toBe('pending_approval');
    await deliver(['core.workflow.submitted']);
    const n = await world.owner.db.execute<{ user_id: string; kind: string; title: unknown }>(
      sql`select user_id, kind, title from notifications where record_id = ${bookingId}`,
    );
    expect(n.rows.map((r) => r.user_id)).toEqual([world.adminId]);
    expect(n.rows[0]).toMatchObject({
      kind: 're.booking_approval_notice',
      title: { en: 'Booking waiting for your approval' },
    });
  });
});

describe('print templates', () => {
  let saleId: string;
  let bookingId: string;

  it('allotment letter and agreement show the unit, price and schedule (EN and BN)', async () => {
    ({ saleId, bookingId } = await sale('A-3', '01711-800005'));
    const letter = await salma.get(
      `/print/allotment_letter/real_estate.booking/${bookingId}/preview?locale=en`,
    );
    expect(letter.status, letter.text).toBe(200);
    expect(letter.text).toContain('Allotment letter');
    expect(letter.text).toContain('North View');
    expect(letter.text).toContain('Booking money');
    expect(letter.text).toContain('On the milestone');
    const bn = await salma.get(
      `/print/sale_agreement/real_estate.sale/${saleId}/preview?locale=bn`,
    );
    expect(bn.status, bn.text).toBe(200);
    expect(bn.text).toContain('বিক্রয় চুক্তিপত্র');
    expect(bn.text).toContain('Buyer A-3');
  });

  it('the customer statement is a ledger with a running balance', async () => {
    const res = await salma.post('/real-estate/collections', {
      bookingId,
      receiptDate: TODAY,
      mode: 'cash',
      depositAccountId: cashId,
      amount: '500000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const html = (
      await salma.get(`/print/customer_statement/real_estate.sale/${saleId}/preview?locale=en`)
    ).text;
    expect(html).toContain('Customer statement');
    // Booking money 20,00,000 due today, 5,00,000 paid: 15,00,000 still owed.
    expect(html).toContain('20,00,000.00');
    expect(html).toContain('15,00,000.00');
    expect(html).toContain('Coming installments');
  });

  it('needs print.<template>', async () => {
    expectError(
      await salma.get(`/print/handover_letter/real_estate.handover/${saleId}/preview`),
      403,
      'FORBIDDEN',
    );
  });
});
