// CRM leads (P5-05) on a real database. AC: duplicate leads are refused by phone (any spelling of
// the same Bangladesh mobile); web lead capture with an API key adds the enquiry to the existing
// lead instead of doubling it; keys are hashed, unknown keys refused, capture is rate-limited.
import { normalizePhone } from '@nexus/contracts';
import { type RepoContext, withTenant } from '@nexus/db';
import { coreAdminPublic } from '@nexus/module-core-admin';
import { CrmService } from '@nexus/module-crm';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;
let admin: Browser;
let app: Parameters<typeof request>[0];
let sourceId: string;
let rawKey: string;

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  const res = await admin.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}
const capture = (body: Record<string, unknown>, key = rawKey, ip = '198.51.100.7') =>
  request(app)
    .post('/api/v1/public/crm/leads')
    .set('X-Api-Key', key)
    .set('X-Forwarded-For', ip)
    .send(body);

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  app = built.app;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.130';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  sourceId = (await create('crm.source', { code: 'WEB', name: 'Website' })).id;
});

afterAll(async () => {
  await world?.close();
});

describe('phone rule', () => {
  it('normalizes Bangladesh mobiles in any spelling', () => {
    for (const v of [
      '01711-000000',
      '+880 1711 000000',
      '8801711000000',
      '1711000000',
      '00880-1711000000',
    ])
      expect(normalizePhone(v)).toBe('01711000000');
    expect(normalizePhone('+44 20 7946 0958')).toBe('442079460958');
    expect(normalizePhone('123')).toBeNull();
  });
});

describe('leads (P5-05)', () => {
  let leadId: string;

  it('refuses a second lead with the same phone, however it is written', async () => {
    leadId = (await create('crm.lead', { name: 'Rahim Uddin', phone: '01811-222333' })).id;
    const res = await admin.post('/e/crm.lead', { name: 'R. Uddin', phone: '+880 1811 222333' });
    expectError(res, 409, 'DUPLICATE');
    expect(JSON.stringify(res.body)).toContain('duplicate_phone');
    const other = await create('crm.lead', { name: 'Someone', phone: '01911000111' });
    const move = await admin.patch(`/e/crm.lead/${other.id}`, {
      version: other.version,
      phone: '8801811222333',
    });
    expectError(move, 409, 'DUPLICATE');
  });

  it('moves along the pipeline; a lost lead says why', async () => {
    const lead = (await admin.get(`/e/crm.lead/${leadId}`)).body as { data: Row };
    const ok = await admin.patch(`/e/crm.lead/${leadId}`, {
      version: lead.data.version,
      status: 'contacted',
      activities: [
        {
          activity_type: 'call',
          happened_at: '2026-12-01T10:00:00Z',
          summary: 'Wants 3 bed, south',
        },
      ],
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const lost = await admin.patch(`/e/crm.lead/${leadId}`, {
      version: (ok.body as { data: Row }).data.version,
      status: 'lost',
    });
    expect(lost.status).toBe(400);
    expect(JSON.stringify(lost.body)).toContain('lost_reason_id');
  });

  it('converts a lead to a customer once (links an existing customer by phone)', async () => {
    const res = await admin.post(`/crm/leads/${leadId}/convert`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = res.body as { partyId: string; created: boolean };
    expect(out.created).toBe(true);
    const again = await admin.post(`/crm/leads/${leadId}/convert`, {});
    expect((again.body as { partyId: string }).partyId).toBe(out.partyId);
    const twin = await create('crm.lead', { name: 'Twin', phone: '01611000222' });
    await create('core_admin.party', {
      code: 'C-TW',
      name: 'Twin Customer',
      phone: '+8801611000222',
    });
    const linked = await admin.post(`/crm/leads/${twin.id}/convert`, {});
    expect(linked.body).toMatchObject({ created: false });
  });

  it('a confirmed booking wins its lead (event handler)', async () => {
    const crm = new CrmService({ coreAdmin: coreAdminPublic });
    const lead = await create('crm.lead', { name: 'Buyer', phone: '01511000333' });
    const party = await create('core_admin.party', { code: 'C-BY', name: 'Buyer' });
    const repoOf = (tx: RepoContext['tx']): RepoContext => ({
      tx,
      tenantId: world.tenantId,
      companyId: world.companyId,
      companyIds: [world.companyId],
      userId: null,
    });
    const bookingId = crypto.randomUUID();
    const won = await withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
      crm.markWon(repoOf(tx), { leadId: lead.id, bookingId, partyId: party.id }),
    );
    expect(won).toBe(true);
    const after = ((await admin.get(`/e/crm.lead/${lead.id}`)).body as { data: Row }).data;
    expect(after).toMatchObject({ status: 'won', booking_id: bookingId, party_id: party.id });
  });
});

describe('web lead capture (P5-05)', () => {
  it('a key is shown once and stored as a hash; generic create is refused', async () => {
    const res = await admin.post('/crm/capture-keys', { label: 'Website form', sourceId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    rawKey = (res.body as { key: string }).key;
    expect(rawKey).toMatch(/^nxl_/);
    const rows = await world.owner.db.execute<{ key_hash: string }>(
      sql`select key_hash from crm_capture_keys`,
    );
    expect(rows.rows[0]!.key_hash).not.toContain(rawKey.slice(13));
    expect(rows.rows[0]!.key_hash).toHaveLength(64);
    const generic = await admin.post('/e/crm.capture_key', { label: 'x' });
    expect(generic.status).toBeGreaterThanOrEqual(400);
  });

  it('creates a lead without a session or CSRF token; same phone → same lead', async () => {
    const first = await capture({ name: 'Nasima Akter', phone: '01722-111222', message: '2 bed?' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const { leadId } = first.body as { leadId: string };
    const lead = ((await admin.get(`/e/crm.lead/${leadId}`)).body as { data: Row }).data;
    expect(lead).toMatchObject({ name: 'Nasima Akter', status: 'new', source_id: sourceId });
    const again = await capture({ name: 'Nasima', phone: '+8801722111222', message: 'Price?' });
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ leadId, duplicate: true });
    const acts = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from crm_activities where lead_id = ${leadId} and activity_type = 'web'`,
    );
    expect(acts.rows[0]!.n).toBe(2);
  });

  it('refuses unknown or inactive keys and bad enquiries', async () => {
    expectError(await capture({ name: 'X', phone: '01700000000' }, 'nope'), 401, 'UNAUTHENTICATED');
    expectError(
      await capture({ name: '', phone: '12' }, rawKey, '198.51.100.8'),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('rate-limits per client IP', async () => {
    const ip = '198.51.100.99';
    const codes: number[] = [];
    for (let i = 0; i < 12; i++)
      codes.push(
        (
          await capture(
            { name: `P${i}`, phone: `0171300${String(i).padStart(4, '0')}` },
            rawKey,
            ip,
          )
        ).status,
      );
    expect(codes.slice(0, 10).every((c) => c === 201)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });
});
