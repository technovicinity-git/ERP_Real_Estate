// Automation engine (P2-13 AC): a daily due-reminder automation sends an SMS through the client's
// (mocked) SMS gateway; plus record triggers with conditions, idempotent runs, the loop guard
// and the run log.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { EventEnvelope } from '@nexus/core-events';
import { deliverMessage } from '@nexus/core-messaging';
import { automationRuns, messageLog, outboxEvents } from '@nexus/db';
import { ActionRunner, AutomationEngine, type RecordChanged } from '@nexus/engine';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';
import { install, testPackage } from '../support/metadata.js';

const INSTALLMENT = 'x.installment';
const t = (en: string) => ({ en, bn: en });
const TODAY = '2026-12-02'; // world clock (2026-12-02T04:00Z = 10:00 in Dhaka)

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let engine: AutomationEngine;
let gateway: Server;
const received: { body: Record<string, unknown> }[] = [];

const automationOps = [
  {
    op: 'addEntity' as const,
    entity: {
      key: INSTALLMENT,
      module: 'x',
      table: 'x_installment',
      label: t('Installment'),
      labelPlural: t('Installments'),
      scope: 'company' as const,
      kind: 'transaction' as const,
      titleField: 'customer',
      isCustom: true,
      permissionsKey: 'x.installment',
      fields: [
        {
          key: 'customer',
          type: 'text' as const,
          storage: 'column' as const,
          label: t('Customer'),
        },
        { key: 'phone', type: 'phone' as const, storage: 'column' as const, label: t('Phone') },
        { key: 'amount', type: 'money' as const, storage: 'column' as const, label: t('Amount') },
        { key: 'due_date', type: 'date' as const, storage: 'column' as const, label: t('Due') },
        {
          key: 'status',
          type: 'select' as const,
          storage: 'column' as const,
          label: t('Status'),
          options: [
            { value: 'due', label: t('Due') },
            { value: 'paid', label: t('Paid') },
          ],
        },
        {
          key: 'reminded',
          type: 'boolean' as const,
          storage: 'column' as const,
          label: t('Reminded'),
        },
        { key: 'note', type: 'text' as const, storage: 'column' as const, label: t('Note') },
      ],
    },
  },
  {
    op: 'putNotificationTemplate' as const,
    template: {
      key: 'x.installment_due',
      label: t('Installment due'),
      variables: [
        { name: 'customer', label: t('Customer'), example: 'Rahim' },
        { name: 'amount', label: t('Amount'), example: '25000.00' },
        { name: 'due_date', label: t('Due'), example: '2026-12-02' },
      ],
      defaults: {
        sms: {
          en: { body: 'Dear {{customer}}, Tk {{amount|money}} is due on {{due_date|date}}.' },
          bn: { body: 'প্রিয় {{customer}}, {{due_date|date}} তারিখে {{amount|money}} টাকা বকেয়া।' },
        },
      },
    },
  },
  {
    op: 'putAutomation' as const,
    automation: {
      key: 'installment.due_reminder',
      enabled: true,
      trigger: {
        type: 'schedule' as const,
        cron: '0 9 * * *',
        entity: INSTALLMENT,
        filter: {
          and: [
            { field: 'status', op: 'eq' as const, value: 'due' },
            { field: 'due_date', op: 'date_rel' as const, value: 'today' as const },
          ],
        },
      },
      actions: [
        { type: 'send_sms' as const, template: 'x.installment_due', to: { var: 'phone' } },
        { type: 'set_field' as const, field: 'reminded', value: true },
      ],
    },
  },
  {
    op: 'putAutomation' as const,
    automation: {
      key: 'installment.paid_note',
      enabled: true,
      trigger: {
        type: 'record' as const,
        entity: INSTALLMENT,
        on: 'update' as const,
        fieldsChanged: ['status'],
      },
      condition: { '==': [{ var: 'status' }, 'paid'] },
      actions: [
        { type: 'set_field' as const, field: 'note', value: { cat: ['Paid ', { var: 'amount' }] } },
      ],
    },
  },
  {
    // Rewrites its own trigger field: the loop guard must stop it.
    op: 'putAutomation' as const,
    automation: {
      key: 'installment.echo',
      enabled: true,
      trigger: {
        type: 'record' as const,
        entity: INSTALLMENT,
        on: 'update' as const,
        fieldsChanged: ['customer'],
      },
      condition: { in: ['echo', { var: 'customer' }] },
      actions: [
        {
          type: 'set_field' as const,
          field: 'customer',
          value: { cat: [{ var: 'customer' }, '+'] },
        },
      ],
    },
  },
];

/** What the worker does: hand every unpublished `core.record.changed` event to the engine. */
async function relayRecordEvents() {
  let processed = 0;
  for (;;) {
    const events = await world.owner.db
      .select()
      .from(outboxEvents)
      .where(
        and(eq(outboxEvents.eventType, 'core.record.changed'), isNull(outboxEvents.publishedAt)),
      )
      .orderBy(asc(outboxEvents.createdAt));
    if (!events.length) return processed;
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
      await engine.onRecordChanged(e.payload as RecordChanged, envelope);
      processed += 1;
    }
  }
}

async function create(values: Record<string, unknown>) {
  const res = await admin.post(`/e/${INSTALLMENT}`, values);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: { id: string; version: number } }).data;
}

beforeAll(async () => {
  gateway = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      received.push({ body: JSON.parse(body) as Record<string, unknown> });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"SUCCESS","id":"G-1"}');
    });
  });
  await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world, testPackage(1, automationOps));
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  // The client's own SMS gateway (platform settings → Integrations, P1-10).
  const provider = await admin.post('/admin/integrations/providers', {
    channel: 'sms',
    name: 'Test gateway',
    preset: 'custom',
    config: {
      method: 'POST',
      url: `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/send`,
      bodyType: 'json',
      body: [
        { key: 'to', value: '{{to}}' },
        { key: 'text', value: '{{message}}' },
      ],
      success: { jsonPath: 'status', jsonEquals: 'SUCCESS' },
      messageIdPath: 'id',
    },
  });
  expect(provider.status, JSON.stringify(provider.body)).toBe(201);
  engine = new AutomationEngine({
    db: world.app.db,
    metadata: built.metadata,
    runner: new ActionRunner({
      messaging: built.messaging.messaging,
      notifications: built.messaging.notifications,
    }),
    now: () => world.clock.now,
  });
});

afterAll(async () => {
  gateway?.close();
  await world?.close();
});

describe('due reminder (schedule trigger)', () => {
  it('at 09:00 Dhaka sends one SMS per installment due today, through the client’s gateway', async () => {
    const due = await create({
      customer: 'Rahim',
      phone: '01711000001',
      amount: '25000.00',
      due_date: TODAY,
      status: 'due',
    });
    await create({
      customer: 'Karim',
      phone: '01711000002',
      amount: '1000.00',
      due_date: '2026-12-03',
      status: 'due',
    });
    await create({
      customer: 'Salam',
      phone: '01711000003',
      amount: '5000.00',
      due_date: TODAY,
      status: 'paid',
    });

    // 08:59 Dhaka: not due yet.
    expect(await engine.runScheduled(world.tenantId, new Date('2026-12-02T02:59:00Z'))).toEqual([]);
    const at9 = new Date('2026-12-02T03:00:00Z'); // 09:00 Asia/Dhaka
    const [summary] = await engine.runScheduled(world.tenantId, at9);
    expect(summary).toEqual({
      automation: 'installment.due_reminder',
      ran: 1,
      skipped: 0,
      failed: 0,
    });

    const [message] = await world.owner.db
      .select()
      .from(messageLog)
      .where(eq(messageLog.templateKey, 'x.installment_due'));
    expect(message).toMatchObject({ channel: 'sms', status: 'queued', recordId: due.id });
    expect(message!.body).toContain('Rahim');
    expect(message!.body).toContain('25,000.00');

    // The worker delivers it through the client's provider.
    const outcome = await deliverMessage(
      world.app.db,
      world.tenantId,
      message!.id,
      built.messaging.messaging.deliveryDeps(),
    );
    expect(outcome.status).toBe('sent');
    expect(received).toHaveLength(1);
    expect(String(received[0]!.body['text'])).toContain('Tk 25,000.00');

    // The record was marked; the run is logged; the same minute never runs twice.
    expect(
      ((await admin.get(`/e/${INSTALLMENT}/${due.id}`)).body as { data: { reminded: boolean } })
        .data.reminded,
    ).toBe(true);
    const [again] = await engine.runScheduled(world.tenantId, at9);
    expect(again).toMatchObject({ ran: 0, skipped: 1 });
    const runs = await world.owner.db
      .select()
      .from(automationRuns)
      .where(eq(automationRuns.automation, 'installment.due_reminder'));
    expect(runs.map((r) => r.status)).toEqual(['success']);
    expect(runs[0]!.actions).toEqual([
      expect.objectContaining({ type: 'send_sms', ok: true }),
      expect.objectContaining({ type: 'set_field', ok: true }),
    ]);
  });
});

describe('record triggers', () => {
  it('run on the matching change when the condition holds', async () => {
    await relayRecordEvents(); // creations above: no create automations
    const row = await create({ customer: 'Hasan', amount: '7000.00', status: 'due' });
    await admin.patch(`/e/${INSTALLMENT}/${row.id}`, { version: row.version, status: 'paid' });
    await relayRecordEvents();
    const after = (await admin.get(`/e/${INSTALLMENT}/${row.id}`)).body as {
      data: { note: string };
    };
    expect(after.data.note).toBe('Paid 7000.00');
  });

  it('the loop guard stops an automation that keeps triggering itself (depth 3)', async () => {
    const row = await create({ customer: 'start', amount: '1.00', status: 'due' });
    await admin.patch(`/e/${INSTALLMENT}/${row.id}`, { version: row.version, customer: 'echo' });
    await relayRecordEvents();
    const after = (await admin.get(`/e/${INSTALLMENT}/${row.id}`)).body as {
      data: { customer: string };
    };
    expect(after.data.customer).toBe('echo+++');
    const runs = await world.owner.db
      .select({
        status: automationRuns.status,
        depth: automationRuns.depth,
        error: automationRuns.error,
      })
      .from(automationRuns)
      .where(
        and(eq(automationRuns.automation, 'installment.echo'), eq(automationRuns.recordId, row.id)),
      )
      .orderBy(asc(automationRuns.depth));
    expect(runs).toEqual([
      { status: 'success', depth: 0, error: null },
      { status: 'success', depth: 1, error: null },
      { status: 'success', depth: 2, error: null },
      { status: 'skipped', depth: 3, error: 'loop_guard: depth limit reached' },
    ]);
  });
});
