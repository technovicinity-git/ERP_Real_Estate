// In-app feedback (P9-13): any signed-in office user sends a note (with a screenshot if they
// choose); it is stored in the tenant and audited without the image bytes; only
// `core.feedback.read` lists it; the client can turn sending off.
import { FeedbackListResponseSchema, SendFeedbackResponseSchema } from '@nexus/contracts';
import { auditLog, feedback } from '@nexus/db';
import { and, eq, sql } from 'drizzle-orm';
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

/** The smallest valid PNG (1×1, transparent). */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.12';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('feedback (P9-13)', () => {
  it('a user without any permission sends feedback with a screenshot; it waits for the agent', async () => {
    const res = await salma.post('/feedback', {
      kind: 'problem',
      message: '  The receipt number is hard to find after saving.  ',
      page: '/real-estate/collections/new',
      screenshot: { mime: 'image/png', data: PNG.toString('base64') },
    });
    expect(res.status).toBe(201);
    const { item } = SendFeedbackResponseSchema.parse(res.body);
    expect(item).toMatchObject({
      kind: 'problem',
      message: 'The receipt number is hard to find after saving.',
      page: '/real-estate/collections/new',
      hasScreenshot: true,
      status: 'pending',
      sentAt: null,
    });
    const [row] = await world.owner.db.select().from(feedback).where(eq(feedback.id, item.id));
    expect(row?.screenshot?.equals(PNG)).toBe(true);
    expect(row?.tenantId).toBe(world.tenantId);
    // Audited — that a screenshot came, not its bytes.
    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'core.feedback'), eq(auditLog.recordId, item.id)));
    expect(audit?.action).toBe('create');
    expect(JSON.stringify(audit?.after)).not.toContain(PNG.toString('base64'));
  });

  it('only core.feedback.read lists it and shows the screenshot', async () => {
    expectError(await salma.get('/admin/feedback'), 403, 'FORBIDDEN');
    const list = await admin.get('/admin/feedback');
    expect(list.status).toBe(200);
    const body = FeedbackListResponseSchema.parse(list.body);
    expect(body.meta.total).toBe(1);
    const [item] = body.items;
    expect(item?.user.name).toBeTruthy();
    expectError(await salma.get(`/admin/feedback/${item?.id}/screenshot`), 403, 'FORBIDDEN');
    const shot = await admin.get(`/admin/feedback/${item?.id}/screenshot`);
    expect(shot.status).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    expect(shot.headers['x-content-type-options']).toBe('nosniff');
  });

  it('refuses a short note, an outside page, and bytes that are not the image they claim', async () => {
    expectError(
      await salma.post('/feedback', { kind: 'idea', message: 'ok', page: '/' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await salma.post('/feedback', {
        kind: 'idea',
        message: 'A longer note',
        page: 'https://evil.example/',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await salma.post('/feedback', {
        kind: 'idea',
        message: 'A longer note',
        page: '/',
        screenshot: { mime: 'image/png', data: Buffer.from('<svg onload=x>').toString('base64') },
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('the client can turn sending off', async () => {
    const off = await admin.put('/admin/settings/flag:core_admin.feedback', { value: false });
    expect(off.status).toBe(200);
    expectError(
      await salma.post('/feedback', { kind: 'question', message: 'Is this on?', page: '/' }),
      403,
      'FORBIDDEN',
    );
    expect(
      (await admin.put('/admin/settings/flag:core_admin.feedback', { value: true, version: 1 }))
        .status,
    ).toBe(200);
    expect(
      (await salma.post('/feedback', { kind: 'question', message: 'Is this on?', page: '/' }))
        .status,
    ).toBe(201);
  });
});
