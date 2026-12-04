// Number series administration (P1-09): permissions, format validation, preview, the lock once
// a series has issued numbers, one active series per document type, the company's {FY} style,
// audit rows — and a number issued through the same engine documents will use.
import {
  NumberSeriesListResponseSchema,
  NumberSeriesResponseSchema,
  type NumberSeriesView,
} from '@nexus/contracts';
import {
  auditLog,
  branches,
  companies,
  numberSeries,
  roles,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { NumberSeriesAdmin } from '../../src/numbering/number-series-admin.js';
import { createCatalog } from '../../src/rbac/catalog.js';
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
let branchId: string;
let branchCode: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  const [branch] = await world.owner.db
    .select()
    .from(branches)
    .where(eq(branches.companyId, world.companyId));
  branchId = branch!.id;
  branchCode = branch!.code;
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  await world.owner.db.execute('delete from number_series_counters');
  await world.owner.db.delete(numberSeries);
  await world.owner.db
    .update(companies)
    .set({ fiscalYearLabel: 'long' })
    .where(eq(companies.id, world.companyId));
  const custom = world.owner.db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.isSystem, false));
  await world.owner.db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await world.owner.db.delete(roles).where(eq(roles.isSystem, false));
});

async function browsers() {
  const admin = new NumberSeriesAdmin(
    world.app.db,
    createCatalog().documentTypes,
    () => world.clock.now,
  );
  const { app } = await buildAuthApp(world, { numberSeries: admin });
  const a = new Browser(app);
  expect((await a.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const salma = new Browser(app);
  salma.ip = '203.0.113.8';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  return { admin: a, salma, service: admin };
}

const MR = {
  key: 'mr',
  name: 'Money receipts',
  docType: 're.money_receipt',
  format: '{PREFIX}-{FY}-{#####}',
  resetPolicy: 'fiscal_yearly',
};

async function create(b: Browser, body: object = MR): Promise<NumberSeriesView> {
  const res = await b.post('/admin/number-series', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return NumberSeriesResponseSchema.parse(res.body).series;
}

/** Issues a number like a document would (inside a tenant transaction). */
async function issue(service: NumberSeriesAdmin, docType = 're.money_receipt', extra = {}) {
  return withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
    service.numbering.next(tx, {
      companyId: world.companyId,
      docType,
      date: '2026-12-04',
      ...extra,
    }),
  );
}

async function grantSalma(admin: Browser, keys: string[]) {
  const created = await admin.post('/admin/roles', { key: `ns_${Date.now()}`, name: { en: 'NS' } });
  const id = (created.body as { id: string }).id;
  const grants = keys.map((key) => ({ key, scope: 'all' }));
  expect((await admin.put(`/admin/roles/${id}/permissions`, { grants })).status).toBe(200);
  expect(
    (await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null }))
      .status,
  ).toBe(200);
}

describe('number series admin', () => {
  it('lists enabled document types with their defaults', async () => {
    const { admin } = await browsers();
    const res = await admin.get('/admin/number-series/doc-types');
    expect(res.status).toBe(200);
    const items = (res.body as { items: { key: string; prefix: string }[] }).items;
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 're.money_receipt', prefix: 'MR' }),
        expect.objectContaining({ key: 'acc.journal', prefix: 'JV' }),
      ]),
    );
  });

  it('creates a series, shows the next number, and issues gap-free numbers', async () => {
    const { admin, service } = await browsers();
    const series = await create(admin);
    expect(series).toMatchObject({
      key: 'mr',
      inUse: false,
      nextNumber: 'MR-2026-27-00001',
      lastValue: 0,
      periodKey: 'FY2026',
      branch: null,
      docTypeEnabled: true,
    });
    expect((await issue(service)).number).toBe('MR-2026-27-00001');
    expect((await issue(service)).number).toBe('MR-2026-27-00002');
    const list = NumberSeriesListResponseSchema.parse(
      (await admin.get('/admin/number-series')).body,
    );
    expect(list.items[0]).toMatchObject({
      inUse: true,
      lastValue: 2,
      nextNumber: 'MR-2026-27-00003',
    });
    expect(list.settings).toMatchObject({ fiscalYearLabel: 'long', fiscalYearStart: 7 });

    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'core.number_series'), eq(auditLog.recordId, series.id)));
    expect(audit).toMatchObject({ action: 'create', userId: world.adminId });
  });

  it('validates the format, the document type and the branch', async () => {
    const { admin } = await browsers();
    let err = expectError(
      await admin.post('/admin/number-series', { ...MR, format: 'MR-{#####}' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details).toEqual([
      expect.objectContaining({ path: 'format', code: 'period_missing' }),
    ]);
    err = expectError(
      await admin.post('/admin/number-series', { ...MR, format: 'MR {XX}' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.map((d) => d.code)).toEqual([
      'invalid_character',
      'unknown_token',
      'counter_missing',
      'period_missing',
    ]);
    err = expectError(
      await admin.post('/admin/number-series', { ...MR, branchId }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.[0]?.code).toBe('branch_missing');
    err = expectError(
      await admin.post('/admin/number-series', { ...MR, docType: 'xx.nothing' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.[0]).toMatchObject({ path: 'docType', code: 'unknown_document_type' });
    err = expectError(
      await admin.post('/admin/number-series', {
        ...MR,
        branchId: '00000000-0000-4000-8000-000000000000',
        format: '{BR}-{FY}-{###}',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.[0]).toMatchObject({ path: 'branchId', code: 'not_found' });
  });

  it('previews a format as you type', async () => {
    const { admin } = await browsers();
    let res = await admin.post('/admin/number-series/preview', {
      docType: 're.money_receipt',
      format: '{PREFIX}-{BR}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
      branchId,
      startValue: 120,
    });
    expect(res.body).toEqual({ sample: `MR-${branchCode}-2026-27-00120`, problems: [] });
    res = await admin.post('/admin/number-series/preview', {
      docType: 're.money_receipt',
      format: 'MR-{##}',
      resetPolicy: 'monthly',
    });
    expect(res.body).toEqual({
      sample: null,
      problems: [
        { code: 'counter_width', value: '{##}' },
        { code: 'period_missing', value: 'monthly' },
      ],
    });
  });

  it('allows one active series per document type and branch', async () => {
    const { admin } = await browsers();
    const first = await create(admin);
    expectError(await admin.post('/admin/number-series', { ...MR, key: 'mr2' }), 409, 'DUPLICATE');
    // An inactive second one is fine; a branch-specific one too.
    const second = await create(admin, { ...MR, key: 'mr2', active: false });
    await create(admin, { ...MR, key: 'mr-br', branchId, format: '{PREFIX}-{BR}-{FY}-{####}' });
    // Activating the second while the first is active: refused.
    expectError(
      await admin.patch(`/admin/number-series/${second.id}`, {
        version: second.version,
        active: true,
      }),
      409,
      'DUPLICATE',
    );
    const off = await admin.patch(`/admin/number-series/${first.id}`, {
      version: first.version,
      active: false,
    });
    expect(off.status).toBe(200);
    const on = await admin.patch(`/admin/number-series/${second.id}`, {
      version: second.version,
      active: true,
    });
    expect(on.status).toBe(200);
  });

  it('locks the numbering once the series has issued numbers', async () => {
    const { admin, service } = await browsers();
    const series = await create(admin);
    // Unused: the format may still change.
    let res = await admin.patch(`/admin/number-series/${series.id}`, {
      version: series.version,
      format: 'RCPT-{FY}-{######}',
      startValue: 1001,
    });
    expect(res.status).toBe(200);
    const edited = NumberSeriesResponseSchema.parse(res.body).series;
    expect(edited.nextNumber).toBe('RCPT-2026-27-001001');

    expect((await issue(service)).number).toBe('RCPT-2026-27-001001');
    res = await admin.patch(`/admin/number-series/${series.id}`, {
      version: edited.version,
      format: 'X-{FY}-{######}',
      resetPolicy: 'fiscal_yearly',
    });
    const err = expectError(res, 409, 'INVALID_STATE');
    expect(err.details).toEqual([
      expect.objectContaining({ path: 'format', code: 'series_in_use' }),
    ]);
    // Name changes and deactivating are still fine; a stale version is refused.
    res = await admin.patch(`/admin/number-series/${series.id}`, {
      version: edited.version,
      name: 'Receipts (old)',
    });
    expect(res.status).toBe(200);
    expectError(
      await admin.patch(`/admin/number-series/${series.id}`, {
        version: edited.version,
        active: false,
      }),
      409,
      'VERSION_CONFLICT',
    );
  });

  it("prints {FY} in the company's style, set by the admin and audited", async () => {
    const { admin, service } = await browsers();
    await create(admin);
    const res = await admin.put('/admin/number-series/settings', { fiscalYearLabel: 'compact' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ companyId: world.companyId, fiscalYearLabel: 'compact' });
    expect((await issue(service)).number).toBe('MR-2627-00001');
    expectError(
      await admin.put('/admin/number-series/settings', { fiscalYearLabel: 'roman' }),
      400,
      'VALIDATION_FAILED',
    );
    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'core.company'), eq(auditLog.action, 'settings_change')));
    expect(audit).toMatchObject({
      before: { fiscal_year_label: 'long' },
      after: { fiscal_year_label: 'compact' },
    });
  });

  it('checks permissions: read, create and update separately', async () => {
    const { admin, salma } = await browsers();
    const series = await create(admin);
    expectError(await salma.get('/admin/number-series'), 403, 'FORBIDDEN');
    await grantSalma(admin, ['core.number_series.read']);
    expect((await salma.get('/admin/number-series')).status).toBe(200);
    expectError(await salma.post('/admin/number-series', { ...MR, key: 'x' }), 403, 'FORBIDDEN');
    expectError(
      await salma.patch(`/admin/number-series/${series.id}`, { version: 1, name: 'x' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await salma.put('/admin/number-series/settings', { fiscalYearLabel: 'start' }),
      403,
      'FORBIDDEN',
    );
  });

  it('hides document types of features that are off', async () => {
    const catalog = createCatalog({
      modules: ['core_admin', 'reports', 'accounting', 'real_estate'],
      features: [],
    });
    const keys = catalog.documentTypes.map((d) => d.key);
    expect(keys).toContain('re.money_receipt');
    expect(keys).not.toContain('re.lease');
    expect(keys).not.toContain('gh.member');
    // A series whose type is off issues nothing.
    const service = new NumberSeriesAdmin(world.app.db, catalog.documentTypes);
    const { admin } = await browsers();
    await create(admin, {
      key: 'ls',
      name: 'Leases',
      docType: 're.lease',
      format: '{PREFIX}-{#####}',
      resetPolicy: 'never',
    });
    await expect(issue(service, 're.lease')).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });
});
