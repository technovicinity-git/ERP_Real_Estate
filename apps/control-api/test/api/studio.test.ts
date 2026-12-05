// Studio API (P3-07 AC: an invalid draft is blocked with errors; P3-12: publish signed packages,
// diff, rollback, starter templates, copy between instances).
import { satisfiesRange } from '@nexus/core-metadata';
import { verifyPackage } from '@nexus/licensing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Browser, buildApp, signedIn, startWorld, type World } from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let consultant: Browser;
let instanceId: string;
let stagingId: string;

const t = (en: string) => ({ en, bn: en });
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;
const BLOOD_DONOR = {
  op: 'addField',
  entity: 'hr_payroll.employee',
  field: { key: 'blood_donor', type: 'boolean', storage: 'cf', label: t('Blood donor') },
};

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world);
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  consultant = await signedIn(world, built, 'consultant', 'consultant@vendor.test');
  const client = await owner.post('/clients', { code: 'ABC', name: 'ABC Properties' });
  const clientId = (client.body as { client: { id: string } }).client.id;
  const prod = await owner.post(`/clients/${clientId}/instances`, {
    name: 'Production',
    kind: 'vps',
  });
  instanceId = (prod.body as { instance: { id: string } }).instance.id;
  const staging = await owner.post(`/clients/${clientId}/instances`, {
    name: 'Staging',
    kind: 'vps',
    env: 'staging',
  });
  stagingId = (staging.body as { instance: { id: string } }).instance.id;
  expect((await owner.get(`/studio/${instanceId}`)).status).toBe(422); // no subscription yet
  await owner.post(`/clients/${clientId}/subscriptions`, {
    plan: 'standard',
    startsOn: '2026-12-01',
    endsOn: '2027-11-30',
    maxUsers: 20,
    maxCompanies: 1,
    maxBranches: 3,
    selection: {
      modules: ['core_admin', 'reports', 'accounting', 'hr_payroll'],
      features: ['hr_payroll.attendance'],
    },
    amount: '10000',
    status: 'active',
  });
});

afterAll(async () => {
  await world?.close();
});

describe('draft and validation (P3-07)', () => {
  it('starts from the licensed base: base entities of the selected modules only', async () => {
    const res = await owner.get(`/studio/${instanceId}`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ctx = res.body as {
      selectionSource: string;
      baseEntities: { key: string }[];
      draft: { version: number; operations: unknown[] };
      requiresRuntime: string;
    };
    expect(ctx.selectionSource).toBe('subscription');
    expect(ctx.baseEntities.map((e) => e.key)).toContain('hr_payroll.employee');
    expect(ctx.draft).toEqual({ operations: [], version: 0, updatedAt: null });
    expect(ctx.requiresRuntime).toBe('>=1.0.0 <2.0.0');
  });

  it('blocks an invalid draft with readable errors per operation', async () => {
    const bad = [
      {
        op: 'addField',
        entity: 'hr_payroll.employee',
        field: { key: 'x_col', type: 'text', storage: 'column', label: t('X') },
      },
      { op: 'hideField', entity: 'crm.lead', field: 'name' },
      { op: 'nonsense' },
    ];
    const res = await owner.post(`/studio/${instanceId}/validate`, { operations: bad });
    expect(res.status).toBe(200);
    const body = res.body as { ok: boolean; errors: { op?: number; code: string }[] };
    expect(body.ok).toBe(false);
    expect(body.errors.some((e) => e.op === 2)).toBe(true);
    const valid = await owner.post(`/studio/${instanceId}/validate`, {
      operations: [bad[0], bad[1]],
    });
    const errs = (valid.body as { errors: { op?: number; code: string }[] }).errors;
    expect(errs.some((e) => e.op === 0)).toBe(true);
    expect(errs.some((e) => e.op === 1)).toBe(true);
    // An invalid saved draft can't be published.
    const saved = await owner.send('put', `/studio/${instanceId}/draft`, {
      version: 0,
      operations: [bad[0]],
    });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect(code(await owner.post(`/studio/${instanceId}/publish`, {}))).toBe('VALIDATION_FAILED');
  });

  it('accepts what the console builds: a custom entity, base field overrides and hiding', async () => {
    // The same shapes as apps/control-web/src/features/studio/ops.ts produces.
    const consoleOps = [
      {
        op: 'addEntity',
        entity: {
          key: 'x.site_visit',
          module: 'x',
          table: 'x_site_visit',
          label: t('Site visit'),
          labelPlural: t('Site visits'),
          scope: 'company',
          kind: 'master',
          titleField: 'name',
          searchFields: ['name'],
          isCustom: true,
          permissionsKey: 'x.site_visit',
          fields: [
            { key: 'name', type: 'text', storage: 'column', required: true, label: t('Visitor') },
            { key: 'visited_on', type: 'date', storage: 'column', label: t('Date') },
            {
              key: 'host_id',
              type: 'lookup',
              storage: 'column',
              label: t('Host'),
              lookup: { entity: 'hr_payroll.employee' },
            },
          ],
        },
      },
      {
        op: 'patchField',
        entity: 'hr_payroll.employee',
        field: 'phone',
        patch: { label: { en: 'Mobile', bn: 'মোবাইল' }, required: true },
      },
      { op: 'hideField', entity: 'hr_payroll.employee', field: 'full_name_bn' },
      {
        op: 'addField',
        entity: 'hr_payroll.employee',
        field: {
          key: 'grade',
          type: 'select',
          storage: 'cf',
          label: t('Grade'),
          options: [{ value: 'a', label: t('A') }],
        },
      },
    ];
    const res = await owner.post(`/studio/${instanceId}/validate`, { operations: consoleOps });
    expect(res.body, JSON.stringify(res.body)).toMatchObject({ ok: true, errors: [] });
  });

  it('saves with an optimistic lock and shows the effective entities', async () => {
    expect(
      code(
        await owner.send('put', `/studio/${instanceId}/draft`, {
          version: 0,
          operations: [BLOOD_DONOR],
        }),
      ),
    ).toBe('VERSION_CONFLICT');
    const res = await owner.send('put', `/studio/${instanceId}/draft`, {
      version: 1,
      operations: [BLOOD_DONOR],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ctx = res.body as {
      draft: { version: number };
      issues: unknown[];
      effectiveEntities: { key: string; fields: { key: string }[] }[];
    };
    expect(ctx.draft.version).toBe(2);
    expect(ctx.issues, JSON.stringify(ctx.issues)).toEqual([]);
    expect(
      ctx.effectiveEntities.find((e) => e.key === 'hr_payroll.employee')!.fields.map((f) => f.key),
    ).toContain('blood_donor');
  });
});

describe('publish, diff, rollback (P3-12)', () => {
  it('publishes a signed package the runtime would accept', async () => {
    const diff = await owner.get(`/studio/${instanceId}/diff`);
    expect(diff.body).toMatchObject({
      publishedVersion: null,
      added: 1,
      removed: 0,
      lines: [{ kind: 'added', op: 'addField', target: 'hr_payroll.employee.blood_donor' }],
    });
    expect((await consultant.post(`/studio/${instanceId}/publish`, { notes: 'x' })).status).toBe(
      201,
    ); // consultants hold studio.package.publish
    const pkg = (await owner.get(`/studio/${instanceId}/packages`)).body as {
      data: { version: number }[];
    };
    expect(pkg.data.map((p) => p.version)).toEqual([1]);
    const offer = await built.services.studio.packageFor(instanceId, 0);
    const payload = verifyPackage(offer!.package, built.services.signer.publicKeys('package'), {
      instanceId,
      installedVersion: 0,
      runtimeSatisfies: (range) => satisfiesRange('1.0.0', range),
    });
    expect(payload).toMatchObject({
      version: 1,
      overlay: { packageVersion: 1, operations: [BLOOD_DONOR] },
      notes: 'x',
    });
    expect(await built.services.studio.packageFor(instanceId, 1)).toBeNull();
  });

  it('rolls back by publishing the old overlay as a new version', async () => {
    await owner.send('put', `/studio/${instanceId}/draft`, { version: 2, operations: [] });
    expect((await owner.get(`/studio/${instanceId}/diff`)).body).toMatchObject({
      publishedVersion: 1,
      added: 0,
      removed: 1,
    });
    expect(
      (await owner.post(`/studio/${instanceId}/publish`, { notes: 'remove field' })).status,
    ).toBe(201);
    const rb = await owner.post(`/studio/${instanceId}/packages/1/rollback`, {});
    expect(rb.status, JSON.stringify(rb.body)).toBe(201);
    expect(rb.body).toMatchObject({
      package: { version: 3, rollbackOf: 1, operations: 1, notes: 'Rollback to version 1' },
    });
  });
});

describe('templates and copy (P3-12, 04 §3.4)', () => {
  it('saves a draft as a starter template and applies it to another instance; copies published config', async () => {
    await owner.send('put', `/studio/${instanceId}/draft`, {
      version: 3,
      operations: [BLOOD_DONOR],
    });
    const tpl = await owner.post('/studio/templates', {
      key: 'blood_donor',
      name: 'Blood donor field',
      fromInstanceId: instanceId,
    });
    expect(tpl.status, JSON.stringify(tpl.body)).toBe(201);
    expect(
      (
        await owner.post('/studio/templates', {
          key: 'blood_donor',
          name: 'Again',
          fromInstanceId: instanceId,
        })
      ).status,
    ).toBe(409);
    const applied = await owner.post(`/studio/${stagingId}/apply-template`, {
      key: 'blood_donor',
      version: 0,
    });
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect((applied.body as { draft: { operations: unknown[] } }).draft.operations).toEqual([
      BLOOD_DONOR,
    ]);
    const copied = await owner.post(`/studio/${stagingId}/copy-from`, {
      fromInstanceId: instanceId,
      source: 'published',
      version: 1,
    });
    expect(
      (copied.body as { draft: { operations: unknown[]; version: number } }).draft,
    ).toMatchObject({ operations: [BLOOD_DONOR], version: 2 });
  });

  it('needs studio keys: support can read, not edit or publish', async () => {
    const support = await signedIn(world, built, 'support', 'support@vendor.test');
    expect((await support.get(`/studio/${instanceId}`)).status).toBe(200);
    expect(
      (await support.send('put', `/studio/${instanceId}/draft`, { version: 4, operations: [] }))
        .status,
    ).toBe(403);
    expect((await support.post(`/studio/${instanceId}/publish`, {})).status).toBe(403);
  });
});
