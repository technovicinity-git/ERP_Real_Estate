// Support inbox (P9-13): an installation's agent forwards the feedback its users send, signed
// with the agent key, one item a call; a repeat is harmless. Vendor support lists it, opens the
// screenshot and marks it read or done (audited); finance can't see it.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

import { canonicalJson, type ForwardFeedbackRequest } from '@nexus/licensing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Browser, buildApp, signedIn, startWorld, type World } from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let support: Browser;
let finance: Browser;
let instanceId: string;
let lid: string;

const agentKeys = generateKeyPairSync('ed25519');
const agentPem = agentKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const REMOTE = '0193e5a0-0000-7000-8000-000000000001';

function item(overrides: Partial<ForwardFeedbackRequest['item']> = {}) {
  return {
    id: REMOTE,
    kind: 'problem' as const,
    message: 'The receipt print cuts off the last line',
    page: '/collections/receipts',
    locale: 'en' as const,
    runtimeVersion: '1.0.0',
    userName: 'Salma Akter',
    username: 'salma',
    sentAt: '2026-12-05T03:55:00.000Z',
    screenshot: { mime: 'image/png' as const, data: PNG.toString('base64') },
    ...overrides,
  };
}

async function forward(
  it: ForwardFeedbackRequest['item'],
  opts: { key?: typeof agentKeys.privateKey; ts?: string } = {},
) {
  const body: ForwardFeedbackRequest = {
    lid,
    nonce: randomBytes(12).toString('base64url'),
    ts: opts.ts ?? world.clock.now.toISOString(),
    item: it,
  };
  const signature = sign(
    null,
    Buffer.from(canonicalJson(body)),
    opts.key ?? agentKeys.privateKey,
  ).toString('base64url');
  return request(built.app)
    .post(`/v1/feedback/${instanceId}`)
    .set({ 'X-Agent-Signature': signature })
    .send(body);
}

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world, {
    config: { idleTimeoutMinutes: 30 * 24 * 60, absoluteTimeoutHours: 60 * 24 },
  });
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  support = await signedIn(world, built, 'support', 'support@vendor.test');
  finance = await signedIn(world, built, 'finance', 'finance@vendor.test');
  const client = await owner.post('/clients', {
    code: 'FDB',
    name: 'Feedback Homes',
    legalName: 'Feedback Homes Ltd',
  });
  const clientId = (client.body as { client: { id: string } }).client.id;
  const inst = await owner.post(`/clients/${clientId}/instances`, {
    name: 'Production',
    kind: 'vps',
  });
  instanceId = (inst.body as { instance: { id: string } }).instance.id;
  const sub = await owner.post(`/clients/${clientId}/subscriptions`, {
    plan: 'standard',
    startsOn: '2026-12-01',
    endsOn: '2027-11-30',
    maxUsers: 10,
    maxCompanies: 1,
    maxBranches: 1,
    selection: { modules: ['core_admin'], features: [] },
    amount: '1000',
    status: 'active',
  });
  expect(sub.status, JSON.stringify(sub.body)).toBe(201);
  const subscriptionId = (sub.body as { subscription: { id: string } }).subscription.id;
  const issued = await owner.post(`/instances/${instanceId}/licenses`, { subscriptionId });
  const { activationKey, license } = issued.body as {
    activationKey: string;
    license: { lid: string };
  };
  lid = license.lid;
  const act = await request(built.app)
    .post('/v1/activate')
    .send({
      licenseKey: activationKey,
      installId: 'inst_fdb12345',
      fingerprint: `sha256:${'d'.repeat(64)}`,
      domain: 'erp.fdb.test',
      agentPublicKey: agentPem,
    });
  expect(act.status, JSON.stringify(act.body)).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

type List = {
  items: {
    id: string;
    client: { name: string };
    instance: { name: string };
    kind: string;
    message: string;
    userName: string;
    hasScreenshot: boolean;
    status: string;
  }[];
  meta: { total: number; unread: number };
};

describe('forwarding (agent)', () => {
  it('stores a signed item once, however often the agent repeats it', async () => {
    expect((await forward(item())).status).toBe(204);
    expect((await forward(item({ message: 'changed on retry' }))).status).toBe(204);
    const list = (await support.get('/support/feedback')).body as List;
    expect(list.meta).toMatchObject({ total: 1, unread: 1 });
    expect(list.items[0]).toMatchObject({
      client: { name: 'Feedback Homes' },
      instance: { name: 'Production' },
      kind: 'problem',
      message: 'The receipt print cuts off the last line',
      userName: 'Salma Akter',
      hasScreenshot: true,
      status: 'new',
    });
  });

  it('refuses a wrong key, an old timestamp and an unknown license', async () => {
    const other = generateKeyPairSync('ed25519').privateKey;
    const id = '0193e5a0-0000-7000-8000-000000000002';
    expect((await forward(item({ id }), { key: other })).status).toBe(401);
    const old = new Date(world.clock.now.getTime() - 60 * 60_000).toISOString();
    expect((await forward(item({ id }), { ts: old })).status).toBe(401);
    const saved = lid;
    lid = 'lic_unknown';
    expect((await forward(item({ id }))).status).toBe(401);
    lid = saved;
    const rows = await world.owner.db.execute(sql`select count(*)::int as n from support_feedback`);
    expect(rows.rows[0]).toEqual({ n: 1 });
  });

  it('accepts a screenshot near the 700 KB cap (bigger than the 64 KB agent body limit)', async () => {
    const big = Buffer.alloc(700 * 1024, 1);
    PNG.copy(big);
    const res = await forward(
      item({
        id: '0193e5a0-0000-7000-8000-000000000003',
        kind: 'idea',
        screenshot: { mime: 'image/png', data: big.toString('base64') },
      }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(204);
  });
});

describe('inbox (vendor console)', () => {
  it('shows the screenshot and lets support mark items; the change is audited', async () => {
    const list = (await support.get('/support/feedback?status=new')).body as List;
    expect(list.meta.total).toBe(2);
    const first = list.items.find((i) => i.kind === 'problem')!;
    const shot = await support.get(`/support/feedback/${first.id}/screenshot`);
    expect(shot.status).toBe(200);
    expect(shot.headers['content-type']).toBe('image/png');
    expect(shot.headers['x-content-type-options']).toBe('nosniff');

    expect(
      (await support.send('patch', `/support/feedback/${first.id}`, { status: 'done' })).status,
    ).toBe(204);
    const after = (await support.get('/support/feedback')).body as List;
    expect(after.meta.unread).toBe(1);
    expect((await support.get('/support/feedback?status=done')).body).toMatchObject({
      meta: { total: 1 },
    });
    const audit = await world.owner.db.execute(
      sql`select before, after from audit_log where entity = 'support_feedback'`,
    );
    expect(audit.rows).toEqual([{ before: { status: 'new' }, after: { status: 'done' } }]);
  });

  it('is closed to finance; status values are checked', async () => {
    expect((await finance.get('/support/feedback')).status).toBe(403);
    const list = (await support.get('/support/feedback')).body as List;
    expect(
      (await support.send('patch', `/support/feedback/${list.items[0]!.id}`, { status: 'gone' }))
        .status,
    ).toBe(400);
    expect(
      (
        await support.send('patch', '/support/feedback/0193e5a0-0000-7000-8000-0000000000ff', {
          status: 'read',
        })
      ).status,
    ).toBe(404);
  });
});
