// Clients, instances, catalog, subscriptions (P3-02 AC: screens + API tests) and the feature
// selection rules on the server (P3-02b): the runtime's validation, prices, impact, presets.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { auditLog } from '../../src/db/schema.js';
import { type Browser, buildApp, signedIn, startWorld, type World } from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let support: Browser;
let clientId: string;

const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

const subscriptionInput = (selection: Record<string, unknown>) => ({
  plan: 'custom',
  startsOn: '2026-12-01',
  endsOn: '2027-11-30',
  maxUsers: 50,
  maxCompanies: 3,
  maxBranches: 10,
  selection,
  amount: '25000.00',
  status: 'active',
});

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world);
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  support = await signedIn(world, built, 'support', 'support@vendor.test');
});

afterAll(async () => {
  await world?.close();
});

describe('clients', () => {
  it('creates, lists with search, updates with a version, audits', async () => {
    const created = await owner.post('/clients', {
      code: 'ABC',
      name: 'ABC Properties',
      legalName: 'ABC Properties Ltd.',
      bin: '000123456-0101',
      contacts: [{ name: 'Rahim', role: 'MD', email: 'md@abc.test' }],
      contractStart: '2026-12-01',
      contractEnd: '2027-11-30',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const client = (created.body as { client: { id: string; version: number } }).client;
    clientId = client.id;
    expect((await owner.post('/clients', { code: 'ABC', name: 'Other' })).status).toBe(409);
    await owner.post('/clients', { code: 'XYZ', name: 'XYZ Builders' });

    const list = await owner.get('/clients?q=abc');
    expect(list.body).toMatchObject({
      data: [{ code: 'ABC', instanceCount: 0 }],
      meta: { total: 1 },
    });
    const updated = await owner.send('patch', `/clients/${clientId}`, {
      version: 1,
      name: 'ABC Properties Group',
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect((updated.body as { client: { version: number } }).client.version).toBe(2);
    // A PATCH changes only what it sends.
    expect((updated.body as { client: { contacts: unknown[] } }).client.contacts).toHaveLength(1);
    expect(
      code(await owner.send('patch', `/clients/${clientId}`, { version: 1, name: 'Stale' })),
    ).toBe('VERSION_CONFLICT');
    const bad = await owner.send('patch', `/clients/${clientId}`, {
      version: 2,
      contractEnd: '2026-01-01',
    });
    expect(code(bad)).toBe('VALIDATION_FAILED');
    const rows = await world.owner.db.select().from(auditLog);
    expect(rows.find((r) => r.action === 'client_updated')?.after).toEqual({
      name: 'ABC Properties Group',
    });
  });

  it('checks permission keys: support reads, cannot write', async () => {
    expect((await support.get('/clients')).status).toBe(200);
    expect((await support.post('/clients', { code: 'NOPE', name: 'x' })).status).toBe(403);
    expect((await support.get('/catalog')).status).toBe(403);
  });
});

describe('instances', () => {
  it('creates instances, refuses deleting a client that has them', async () => {
    const res = await owner.post(`/clients/${clientId}/instances`, {
      name: 'Production',
      kind: 'vps',
      domain: 'ERP.abc.test',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      instance: { domain: 'erp.abc.test', status: 'pending', env: 'prod' },
    });
    expect(
      (
        await owner.post(`/clients/${clientId}/instances`, {
          name: 'x',
          kind: 'vps',
          domain: 'not a domain',
        })
      ).status,
    ).toBe(400);
    const list = await owner.get(`/clients/${clientId}/instances`);
    expect((list.body as { data: unknown[] }).data).toHaveLength(1);
    const del = await owner.send('delete', `/clients/${clientId}?version=2`);
    expect(code(del)).toBe('BUSINESS_RULE');
  });
});

describe('catalog and subscriptions', () => {
  it('serves the tree from the manifests, presets and vendor prices', async () => {
    const res = await owner.get('/catalog');
    expect(res.status).toBe(200);
    const body = res.body as {
      tree: {
        key: string;
        alwaysOn: boolean;
        children: { key: string; children: { key: string }[] }[];
      }[];
      presets: { key: string; selection: { modules: string[]; features: string[] } }[];
    };
    expect(body.tree.map((n) => n.key)).toEqual([
      'core_admin',
      'reports',
      'accounting',
      'real_estate',
      'group_housing',
      'crm',
      'inventory',
      'purchase',
      'hr_payroll',
      'sales',
      'bd_compliance',
      'payments_sslcommerz',
    ]);
    const hr = body.tree.find((n) => n.key === 'hr_payroll')!;
    expect(
      hr.children.find((c) => c.key === 'hr_payroll.payroll')!.children.map((c) => c.key),
    ).toEqual(['hr_payroll.payroll.pf']);
    const starter = body.presets.find((p) => p.key === 'starter')!;
    expect(starter.selection.modules.sort()).toEqual([
      'accounting',
      'core_admin',
      'real_estate',
      'reports',
    ]);
    const gh = body.presets.find((p) => p.key === 'group_housing_developer')!;
    expect(gh.selection.features).toEqual(
      expect.arrayContaining(['group_housing.allocation', 'group_housing.portal']),
    );

    expect(
      (await owner.send('put', '/catalog/hr_payroll', { priceMonthly: '3000.50', active: true }))
        .status,
    ).toBe(200);
    expect(
      code(await owner.send('put', '/catalog/core_admin', { priceMonthly: null, active: false })),
    ).toBe('BUSINESS_RULE');
    const impact = await owner.post('/catalog/impact', {
      selection: { modules: [], features: [] },
      remove: ['hr_payroll'],
    });
    expect((impact.body as { entities: string[] }).entities).toContain('hr_payroll.employee');
  });

  it('validates the selection like the runtime and prices it exactly', async () => {
    const broken = await owner.post(
      `/clients/${clientId}/subscriptions`,
      subscriptionInput({
        modules: ['core_admin', 'reports', 'hr_payroll'],
        features: ['hr_payroll.payroll.pf'],
      }),
    );
    expect(code(broken)).toBe('VALIDATION_FAILED');
    const codes = (broken.body as { error: { details: { code: string }[] } }).error.details.map(
      (d) => d.code,
    );
    expect(codes).toEqual(expect.arrayContaining(['missing_dependency', 'parent_feature_off']));

    const ok = await owner.post(
      `/clients/${clientId}/subscriptions`,
      subscriptionInput({
        modules: ['core_admin', 'reports', 'accounting', 'hr_payroll'],
        features: ['hr_payroll.attendance', 'hr_payroll.payroll'],
      }),
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const sub = (
      ok.body as {
        subscription: { id: string; catalogTotal: string; amount: string; version: number };
      }
    ).subscription;
    expect(sub.catalogTotal).toBe('3000.50');
    expect(sub.amount).toBe('25000.00');
    const bad = await owner.send('put', `/subscriptions/${sub.id}`, {
      version: 1,
      subscription: { ...subscriptionInput({ modules: [], features: [] }), endsOn: '2026-01-01' },
    });
    expect(code(bad)).toBe('VALIDATION_FAILED');
  });

  it('a module withdrawn from sale can’t be added to new selections', async () => {
    await owner.send('put', '/catalog/crm', { priceMonthly: null, active: false });
    const res = await owner.post(
      `/clients/${clientId}/subscriptions`,
      subscriptionInput({ modules: ['core_admin', 'reports', 'crm'], features: [] }),
    );
    expect(
      (res.body as { error: { details: { code: string }[] } }).error.details.map((d) => d.code),
    ).toContain('not_on_sale');
    await owner.send('put', '/catalog/crm', { priceMonthly: null, active: true });
  });
});
