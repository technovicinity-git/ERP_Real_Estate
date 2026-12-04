// AC (P1-10): templates with variables; the log records each message's status. Plus the client's
// own providers (secrets write-only and never audited in clear), test sends, failover, retries,
// the server-SMTP fallback, template wording, the message log and the bell.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import {
  MessageLogResponseSchema,
  MessageTemplatesResponseSchema,
  NotificationsResponseSchema,
  ProviderResponseSchema,
  ProvidersResponseSchema,
  TestProviderResponseSchema,
} from '@nexus/contracts';
import { deliverMessage, messageQueued, RetryLaterError } from '@nexus/core-messaging';
import {
  auditLog,
  integrationProviders,
  messageLog,
  messageTemplates,
  notifications,
  outboxEvents,
  type RepoContext,
  roles,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { MessagingDeps } from '../../src/app.js';
import { MemoryMailer } from '../../src/mail/mailer.js';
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
let gateway: Server;
let gatewayUrl: string;
/** What the local SMS gateway answers, per path. */
const answers = new Map<string, { status: number; body: string }>();
const received: { path: string; body: string }[] = [];

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  gateway = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => (body += c.toString()));
    req.on('end', () => {
      const path = new URL(req.url!, 'http://x').pathname;
      received.push({ path, body });
      const a = answers.get(path) ?? { status: 200, body: '{"status":"SUCCESS","id":"G-1"}' };
      res.writeHead(a.status, { 'content-type': 'application/json' });
      res.end(a.body);
    });
  });
  await new Promise<void>((r) => gateway.listen(0, '127.0.0.1', r));
  gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}`;
});

afterAll(async () => {
  gateway?.close();
  await world?.close();
});

beforeEach(async () => {
  answers.clear();
  received.length = 0;
  const db = world.owner.db;
  await db.delete(messageLog);
  await db.delete(integrationProviders);
  await db.delete(messageTemplates);
  await db.delete(notifications);
  const custom = db.select({ id: roles.id }).from(roles).where(eq(roles.isSystem, false));
  await db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await db.delete(roles).where(eq(roles.isSystem, false));
});

async function setup(options: Parameters<typeof buildAuthApp>[1] = {}) {
  const mailer = new MemoryMailer();
  const built = await buildAuthApp(world, { mailer, ...options });
  const admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const salma = new Browser(built.app);
  salma.ip = '203.0.113.8';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  return { ...built, admin, salma, mailer };
}

const gatewayProvider = (path: string, name = `Gateway ${path}`, extra: object = {}) => ({
  channel: 'sms',
  name,
  preset: 'custom',
  config: {
    method: 'POST',
    url: `${gatewayUrl}${path}`,
    bodyType: 'json',
    body: [
      { key: 'to', value: '{{to}}' },
      { key: 'text', value: '{{message}}' },
      { key: 'key', value: '{{secret.apiKey}}' },
    ],
    secretNames: ['apiKey'],
    success: { jsonPath: 'status', jsonEquals: 'SUCCESS' },
    messageIdPath: 'id',
  },
  secrets: { apiKey: 'gw-secret-123456' },
  ...extra,
});

async function addProvider(admin: Browser, body: object) {
  const res = await admin.post('/admin/integrations/providers', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return ProviderResponseSchema.parse(res.body).provider;
}

/** A repository context like a request's, for calling services directly. */
function repoIn(tx: RepoContext['tx']): RepoContext {
  return {
    tx,
    tenantId: world.tenantId,
    companyId: world.companyId,
    companyIds: [world.companyId],
    userId: world.adminId,
  };
}

async function queue(
  m: MessagingDeps,
  request: Parameters<MessagingDeps['messaging']['queue']>[1],
) {
  return withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
    m.messaging.queue(repoIn(tx), request),
  );
}

const logRow = async (id: string) =>
  (await world.owner.db.select().from(messageLog).where(eq(messageLog.id, id)))[0]!;

const RECEIPT_VARS = {
  customerName: 'Rahim Uddin',
  amount: '500000',
  receiptNo: 'MR-2026-27-00042',
  projectName: 'Lake View',
  unitNo: 'A-5',
  companyName: 'Nexus Developers',
};

describe('providers in platform settings', () => {
  it('saves an SMS gateway; secrets are write-only and never audited in clear', async () => {
    const { admin } = await setup();
    const created = await addProvider(admin, gatewayProvider('/a'));
    expect(created).toMatchObject({ channel: 'sms', kind: 'http', priority: 1, enabled: true });
    expect(created.secrets).toEqual({ apiKey: { set: true } });
    const list = await admin.get('/admin/integrations/providers?channel=sms');
    expect(JSON.stringify(list.body)).not.toContain('gw-secret-123456');
    expect(ProvidersResponseSchema.parse(list.body).items).toHaveLength(1);

    const [row] = await world.owner.db
      .select()
      .from(integrationProviders)
      .where(eq(integrationProviders.id, created.id));
    expect(row!.secretsEnc).toMatch(/^v1\./);
    expect(row!.secretsEnc).not.toContain('gw-secret');
    const audits = await world.owner.db
      .select()
      .from(auditLog)
      .where(
        and(eq(auditLog.entity, 'core.integration_provider'), eq(auditLog.recordId, created.id)),
      );
    expect(JSON.stringify(audits)).not.toContain('gw-secret');
    expect(JSON.stringify(audits)).not.toContain(row!.secretsEnc!);
    expect((audits[0]!.after as Record<string, unknown>)['secrets_enc']).toMatch(/^\[redacted:/);

    // A blank secret keeps the saved one; null clears it.
    let res = await admin.patch(`/admin/integrations/providers/${created.id}`, {
      version: created.version,
      name: 'Main gateway',
      secrets: { apiKey: '' },
    });
    const kept = ProviderResponseSchema.parse(res.body).provider;
    expect(kept).toMatchObject({ name: 'Main gateway', secrets: { apiKey: { set: true } } });
    res = await admin.patch(`/admin/integrations/providers/${created.id}`, {
      version: kept.version,
      secrets: { apiKey: null },
    });
    expect(ProviderResponseSchema.parse(res.body).provider.secrets).toEqual({
      apiKey: { set: false },
    });
  });

  it('validates the settings per field; checks permissions', async () => {
    const { admin, salma } = await setup();
    const err = expectError(
      await admin.post('/admin/integrations/providers', {
        ...gatewayProvider('/a'),
        config: { method: 'PUT', url: 'ftp://x' },
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.map((d) => d.path).sort()).toEqual(['config.method', 'config.url']);
    expectError(await salma.get('/admin/integrations/providers'), 403, 'FORBIDDEN');
    expectError(
      await salma.post('/admin/integrations/providers', gatewayProvider('/a')),
      403,
      'FORBIDDEN',
    );
    const presets = (await admin.get('/admin/integrations/presets')).body as {
      items: { key: string }[];
    };
    expect(presets.items.map((p) => p.key)).toEqual(
      expect.arrayContaining(['gmail', 'ssl_wireless', 'bulksmsbd', 'twilio']),
    );
  });

  it('a test send goes through that provider only, now, and is logged', async () => {
    const { admin } = await setup();
    const p = await addProvider(admin, gatewayProvider('/t'));
    const res = await admin.post(`/admin/integrations/providers/${p.id}/test`, {
      to: '01712-345678',
    });
    const result = TestProviderResponseSchema.parse(res.body);
    expect(result).toMatchObject({ ok: true, status: 200, providerRef: 'G-1' });
    const sent = JSON.parse(received.at(-1)!.body) as Record<string, string>;
    expect(sent).toMatchObject({ to: '8801712345678', key: 'gw-secret-123456' });
    expect(sent['text']).toContain(`via Gateway /t`);
    expect(await logRow(result.messageId)).toMatchObject({
      status: 'sent',
      templateKey: 'core.test_message',
      providerId: p.id,
      toAddr: '+8801712345678',
    });
    answers.set('/t', { status: 401, body: '{"error":"bad key gw-secret-123456"}' });
    const failed = TestProviderResponseSchema.parse(
      (await admin.post(`/admin/integrations/providers/${p.id}/test`, { to: '01712345678' })).body,
    );
    expect(failed).toMatchObject({ ok: false, status: 401, error: 'HTTP 401' });
    expect(failed.response).toBe('{"error":"bad key ••••"}');
  });
});

describe('AC: templates with variables; the log records the status', () => {
  it('queues in the caller’s transaction, the worker delivers: queued → sent with the reference', async () => {
    const { admin, messaging } = await setup();
    const p = await addProvider(admin, gatewayProvider('/ok'));
    const id = await queue(messaging, {
      channel: 'sms',
      to: '+880 1712 345678',
      template: 're.collection_receipt',
      vars: RECEIPT_VARS,
      locale: 'en',
      entity: 're.collection',
      recordId: 'c-1',
    });
    expect(await logRow(id)).toMatchObject({
      status: 'queued',
      attempts: 0,
      body: 'Dear Rahim Uddin, we received Tk 5,00,000.00 for Lake View A-5 (receipt MR-2026-27-00042). Thank you. Nexus Developers',
    });
    const [event] = await world.owner.db
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.aggregateId, id));
    expect(event).toMatchObject({ eventType: messageQueued.type, payload: { messageId: id } });

    const outcome = await deliverMessage(
      world.app.db,
      world.tenantId,
      id,
      messaging.messaging.deliveryDeps(),
    );
    expect(outcome.status).toBe('sent');
    expect(await logRow(id)).toMatchObject({
      status: 'sent',
      attempts: 1,
      providerId: p.id,
      providerRef: 'G-1',
      error: null,
    });
    // Delivering again (a repeated job) does nothing.
    expect(
      (await deliverMessage(world.app.db, world.tenantId, id, messaging.messaging.deliveryDeps()))
        .status,
    ).toBe('skipped');
    expect(received).toHaveLength(1);

    const log = MessageLogResponseSchema.parse(
      (await admin.get('/admin/message-log?status=sent')).body,
    );
    expect(log.items[0]).toMatchObject({
      id,
      status: 'sent',
      provider: { id: p.id },
      providerRef: 'G-1',
    });
  });

  it('Bangla wording with Bangla digits; a missing variable is refused and nothing is queued', async () => {
    const { messaging } = await setup();
    const id = await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 're.collection_receipt',
      vars: RECEIPT_VARS,
      locale: 'bn',
    });
    expect((await logRow(id)).body).toContain('৳৫,০০,০০০.০০');
    const before = (await world.owner.db.select().from(messageLog)).length;
    await expect(
      queue(messaging, {
        channel: 'sms',
        to: '01712345678',
        template: 're.collection_receipt',
        vars: { ...RECEIPT_VARS, receiptNo: '' },
        locale: 'en',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [{ path: 'vars.receiptNo', code: 'missing_variable' }],
    });
    await expect(
      queue(messaging, {
        channel: 'sms',
        to: 'nope',
        template: 're.collection_receipt',
        vars: RECEIPT_VARS,
        locale: 'en',
      }),
    ).rejects.toMatchObject({ details: [{ code: 'invalid_phone' }] });
    expect((await world.owner.db.select().from(messageLog)).length).toBe(before);
  });

  it('fails over to the next provider; all failing → retried, then failed; retry resends', async () => {
    const { admin, messaging } = await setup();
    answers.set('/down', { status: 503, body: 'maintenance' });
    const first = await addProvider(admin, gatewayProvider('/down', 'Primary'));
    const second = await addProvider(admin, gatewayProvider('/ok2', 'Backup'));
    expect(second.priority).toBe(2);
    let id = await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 'core.test_message',
      vars: { provider: 'x', app: 'Nexus' },
      locale: 'en',
    });
    const deps = messaging.messaging.deliveryDeps();
    expect((await deliverMessage(world.app.db, world.tenantId, id, deps)).status).toBe('sent');
    expect(await logRow(id)).toMatchObject({ status: 'sent', providerId: second.id });
    expect(received.map((r) => r.path)).toEqual(['/down', '/ok2']);

    answers.set('/ok2', { status: 500, body: '{}' });
    id = await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 'core.test_message',
      vars: { provider: 'x', app: 'Nexus' },
      locale: 'en',
    });
    const { deliverMessageHandler } = await import('@nexus/core-messaging');
    const handler = deliverMessageHandler(world.app.db, deps);
    await expect(handler({ messageId: id }, { tenantId: world.tenantId })).rejects.toBeInstanceOf(
      RetryLaterError,
    );
    expect(await logRow(id)).toMatchObject({
      status: 'queued',
      attempts: 1,
      error: 'HTTP 503 · HTTP 500',
    });
    await expect(handler({ messageId: id }, { tenantId: world.tenantId })).rejects.toBeInstanceOf(
      RetryLaterError,
    );
    await handler({ messageId: id }, { tenantId: world.tenantId }); // third attempt: final
    expect(await logRow(id)).toMatchObject({
      status: 'failed',
      attempts: 3,
      providerId: second.id,
    });
    expect(first.id).not.toBe(second.id);

    // Retry from the log: queued again, attempts start over, a new event for the worker.
    answers.delete('/ok2');
    const retried = await admin.post(`/admin/message-log/${id}/retry`);
    expect(retried.body).toMatchObject({ status: 'queued', attempts: 0, error: null });
    expectError(await admin.post(`/admin/message-log/${id}/retry`), 409, 'INVALID_STATE');
    await handler({ messageId: id }, { tenantId: world.tenantId });
    expect((await logRow(id)).status).toBe('sent');
  });

  it('SMS with no provider fails at once (no_provider); e-mail uses the server SMTP fallback', async () => {
    const { messaging, mailer } = await setup();
    const sms = await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 'core.test_message',
      vars: { provider: 'x', app: 'N' },
      locale: 'en',
    });
    expect(
      (await deliverMessage(world.app.db, world.tenantId, sms, messaging.messaging.deliveryDeps()))
        .status,
    ).toBe('failed');
    expect(await logRow(sms)).toMatchObject({ status: 'failed', error: 'no_provider' });

    const mail = await queue(messaging, {
      channel: 'email',
      to: 'buyer@example.com',
      template: 're.collection_receipt',
      vars: { ...RECEIPT_VARS, receivedOn: '2026-12-04' },
      locale: 'en',
    });
    expect(
      (await deliverMessage(world.app.db, world.tenantId, mail, messaging.messaging.deliveryDeps()))
        .status,
    ).toBe('sent');
    expect(mailer.sent.at(-1)).toMatchObject({
      to: 'buyer@example.com',
      subject: 'Payment received — MR-2026-27-00042',
    });
    expect(mailer.sent.at(-1)!.text).toContain('on 04 Dec 2026');
    expect(mailer.sent.at(-1)!.html).toContain('<html lang="en">');
    expect(await logRow(mail)).toMatchObject({ status: 'sent', providerId: null });
  });

  it("the client's SMTP provider is used once set up (not the fallback)", async () => {
    const sentMail: Record<string, unknown>[] = [];
    const { admin, messaging, mailer } = await setup({
      adapters: {
        smtpTransport: () => ({
          sendMail: (m) => (sentMail.push(m), Promise.resolve({ messageId: '<m1@x>' })),
        }),
      },
    });
    const p = await addProvider(admin, {
      channel: 'email',
      name: 'Company mail',
      preset: 'gmail',
      config: {
        host: 'smtp.gmail.com',
        port: 587,
        security: 'starttls',
        username: 'ops@x.test',
        fromAddress: 'ops@x.test',
        fromName: 'Nexus',
      },
      secrets: { password: 'app-pass-123' },
    });
    expect(p.secrets).toEqual({ password: { set: true } });
    const id = await queue(messaging, {
      channel: 'email',
      to: 'buyer@example.com',
      template: 'core.test_message',
      vars: { provider: 'x', app: 'N' },
      locale: 'bn',
    });
    await deliverMessage(world.app.db, world.tenantId, id, messaging.messaging.deliveryDeps());
    expect(await logRow(id)).toMatchObject({
      status: 'sent',
      providerId: p.id,
      providerRef: '<m1@x>',
    });
    expect(sentMail[0]).toMatchObject({ to: 'buyer@example.com', subject: 'N: পরীক্ষামূলক ই-মেইল' });
    expect(mailer.sent).toHaveLength(0);
  });

  it('the log checks permissions and filters', async () => {
    const { admin, salma, messaging } = await setup();
    await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 'core.test_message',
      vars: { provider: 'x', app: 'N' },
      locale: 'en',
    });
    expectError(await salma.get('/admin/message-log'), 403, 'FORBIDDEN');
    expect(
      MessageLogResponseSchema.parse((await admin.get('/admin/message-log?q=8801712')).body).items,
    ).toHaveLength(1);
    expect(
      MessageLogResponseSchema.parse((await admin.get('/admin/message-log?channel=email')).body)
        .items,
    ).toHaveLength(0);
    const page = MessageLogResponseSchema.parse(
      (await admin.get('/admin/message-log?limit=1')).body,
    );
    expect(page.nextCursor).toBeNull();
  });
});

describe('message templates (the client changes the wording)', () => {
  const path = '/admin/message-templates/re.collection_receipt/sms/en';

  it('lists defaults, saves a wording with the declared variables only, previews, resets', async () => {
    const { admin, messaging } = await setup();
    const list = MessageTemplatesResponseSchema.parse(
      (await admin.get('/admin/message-templates')).body,
    );
    const receipt = list.items.find((t) => t.key === 're.collection_receipt')!;
    expect(receipt.variables.map((v) => v.name)).toContain('receiptNo');
    expect(receipt.texts.find((t) => t.channel === 'sms' && t.locale === 'en')).toMatchObject({
      custom: false,
      version: null,
    });

    let err = expectError(
      await admin.put(path, { body: 'Hi {{customer}}, Tk {{amount|euro}}' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.map((d) => d.code)).toEqual(['unknown_variable', 'unknown_format']);

    const preview = await admin.post('/admin/message-templates/preview', {
      key: 're.collection_receipt',
      channel: 'sms',
      locale: 'en',
      body: '{{customerName}}: {{amount|money}} received ({{receiptNo}})',
    });
    expect(preview.body).toEqual({
      subject: null,
      text: 'Rahim Uddin: Tk 5,00,000.00 received (MR-2026-27-00042)',
      problems: [],
      sms: { encoding: 'gsm', characters: 55, parts: 1 },
    });

    const saved = await admin.put(path, {
      body: '{{customerName}}: {{amount|money}} received ({{receiptNo}})',
    });
    expect(saved.status).toBe(200);
    const text = MessageTemplatesResponseSchema.shape.items.element
      .parse(saved.body)
      .texts.find((t) => t.channel === 'sms' && t.locale === 'en')!;
    expect(text).toMatchObject({ custom: true, version: 1 });
    const id = await queue(messaging, {
      channel: 'sms',
      to: '01712345678',
      template: 're.collection_receipt',
      vars: RECEIPT_VARS,
      locale: 'en',
    });
    expect((await logRow(id)).body).toBe('Rahim Uddin: Tk 5,00,000.00 received (MR-2026-27-00042)');

    expectError(await admin.put(path, { body: 'x {{receiptNo}}' }), 409, 'VERSION_CONFLICT');
    expect((await admin.put(path, { body: 'x {{receiptNo}}', version: 1 })).status).toBe(200);
    const reset = await admin.delete(`${path}?version=2`);
    expect(reset.status).toBe(200);
    const after = MessageTemplatesResponseSchema.shape.items.element
      .parse(reset.body)
      .texts.find((t) => t.channel === 'sms' && t.locale === 'en')!;
    expect(after).toMatchObject({ custom: false, body: after.defaultBody });
    err = expectError(
      await admin.put('/admin/message-templates/re.collection_receipt/in_app/en', { body: 'x' }),
      404,
      'NOT_FOUND',
    );
    expect(err.code).toBe('NOT_FOUND');
    const audits = await world.owner.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entity, 'core.message_template'));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['create', 'update', 'delete']),
    );
  });
});

describe('the bell', () => {
  it('each user sees and marks only their own notifications', async () => {
    const { admin, salma, messaging } = await setup();
    const notify = messaging.notifications.changeDecisionNotifier();
    await notify(world.tenantId, {
      userId: world.salesId,
      changeId: 'x',
      keys: 'acc.voucher.approve',
      by: 'Admin',
      approved: true,
    });
    await notify(world.tenantId, {
      userId: world.salesId,
      changeId: 'y',
      keys: 'core.role.assign',
      by: 'Admin',
      approved: false,
      reason: 'No',
    });
    await notify(world.tenantId, {
      userId: world.adminId,
      changeId: 'z',
      keys: 'k',
      by: 'R',
      approved: true,
    });

    const mine = NotificationsResponseSchema.parse((await salma.get('/notifications')).body);
    expect(mine.unread).toBe(2);
    expect(mine.items.map((n) => n.kind)).toEqual([
      'core.access_change_rejected',
      'core.access_change_approved',
    ]);
    expect(mine.items[1]!.title).toEqual({
      en: 'Your access change was approved',
      bn: 'আপনার অ্যাক্সেস পরিবর্তন অনুমোদিত হয়েছে',
    });
    const adminItem = NotificationsResponseSchema.parse((await admin.get('/notifications')).body)
      .items[0]!;

    // Marking someone else's id does nothing.
    expect((await salma.post('/notifications/read', { ids: [adminItem.id] })).body).toEqual({
      unread: 2,
    });
    expect((await salma.post('/notifications/read', { ids: [mine.items[0]!.id] })).body).toEqual({
      unread: 1,
    });
    expect(
      NotificationsResponseSchema.parse((await salma.get('/notifications?unread=true')).body).items,
    ).toHaveLength(1);
    expect((await salma.post('/notifications/read', { all: true })).body).toEqual({ unread: 0 });
    expect((await salma.get('/notifications/unread-count')).body).toEqual({ unread: 0 });
    expect((await admin.get('/notifications/unread-count')).body).toEqual({ unread: 1 });
  });
});
