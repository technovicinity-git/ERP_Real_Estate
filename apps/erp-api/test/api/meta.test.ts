// Metadata API (P2-08 AC): ETag → 304 while nothing changed; menus/entities/forms/views cut to
// the user; personal saved views; the client's settings and feature flags.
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
import { EMPLOYEE, install, SITE_VISIT } from '../support/metadata.js';

let world: AuthWorld;
let admin: Browser;
let salma: Browser;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.11';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('bootstrap', () => {
  it('menu and entities from metadata; 304 while unchanged', async () => {
    const res = await admin.get('/meta/bootstrap');
    expect(res.status).toBe(200);
    const body = res.body as {
      version: string;
      packageVersion: number;
      menu: { groups: { key: string; items: { key: string; path: string }[] }[] };
      entities: { key: string; can: { create: boolean } }[];
      featureFlags: Record<string, boolean>;
    };
    expect(body.packageVersion).toBe(1);
    expect(body.menu.groups.flatMap((g) => g.items.map((i) => i.path))).toContain(
      '/e/x/site_visit',
    );
    expect(body.entities.find((e) => e.key === SITE_VISIT)?.can.create).toBe(true);
    expect(body.entities.some((e) => e.key === 'x.site_visit_line')).toBe(false); // child
    expect(body.featureFlags).toEqual({
      'core_admin.feedback': true,
      'hr_payroll.attendance_location': false,
    });

    const tag = res.headers['etag'] as string;
    expect(tag).toMatch(/^W\/"/);
    const again = await admin.get('/meta/bootstrap', { 'If-None-Match': tag });
    expect(again.status).toBe(304);
    // Another language → another version.
    expect(
      (await admin.get('/meta/bootstrap', { 'If-None-Match': tag, 'Accept-Language': 'bn' }))
        .status,
    ).toBe(200);
  });

  it('a user without permissions sees no menu and no entities', async () => {
    const res = await salma.get('/meta/bootstrap');
    const body = res.body as { menu: { groups: unknown[] }; entities: unknown[] };
    expect(body.menu.groups).toEqual([]);
    expect(body.entities).toEqual([]);
    expectError(await salma.get(`/meta/entities/${EMPLOYEE}`), 403, 'FORBIDDEN');
  });
});

describe('entities, forms, views', () => {
  it('entity definition with field access; children of table fields', async () => {
    const res = await admin.get(`/meta/entities/${SITE_VISIT}`);
    expect(res.status).toBe(200);
    const body = res.body as {
      entity: { fields: { key: string }[] };
      fieldAccess: Record<string, string>;
      children: Record<string, unknown>;
    };
    expect(body.fieldAccess['visitor']).toBe('edit');
    expect(Object.keys(body.children)).toEqual(['lines']);
  });

  it('declared form for a base entity; a generated one for a custom entity', async () => {
    const emp = await admin.get(`/meta/forms/${EMPLOYEE}?mode=create`);
    expect(emp.body).toMatchObject({ generated: false, form: { key: 'employee.default' } });
    const visit = await admin.get(`/meta/forms/${SITE_VISIT}?mode=create`);
    const body = visit.body as {
      generated: boolean;
      form: { layout: { tabs: { sections: { items: Record<string, unknown>[] }[] }[] } };
    };
    expect(body.generated).toBe(true);
    const items = body.form.layout.tabs[0]!.sections.flatMap((s) => s.items);
    expect(items).toEqual(
      expect.arrayContaining([
        { field: 'visitor' },
        expect.objectContaining({ childTable: 'lines' }),
      ]),
    );
  });

  it('views plus personal saved views (only mine)', async () => {
    const created = await admin.post('/meta/user-views', {
      entity: SITE_VISIT,
      name: 'Cheques',
      definition: {
        filters: { field: 'mode', op: 'eq', value: 'cheque' },
        sort: [{ field: 'visitor', dir: 'asc' }],
      },
      isDefault: true,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const view = (created.body as { view: { id: string; version: number } }).view;
    expectError(
      await admin.post('/meta/user-views', { entity: SITE_VISIT, name: 'Cheques', definition: {} }),
      409,
      'DUPLICATE',
    );

    const list = await admin.get(`/meta/views/${SITE_VISIT}`);
    const body = list.body as {
      views: { key: string }[];
      saved: { name: string; isDefault: boolean }[];
    };
    expect(body.views.map((v) => v.key)).toEqual(['site_visit.list']);
    expect(body.saved).toEqual([expect.objectContaining({ name: 'Cheques', isDefault: true })]);

    const renamed = await admin.put(`/meta/user-views/${view.id}`, {
      version: view.version,
      name: 'Cheque visits',
    });
    expect((renamed.body as { view: { name: string } }).view.name).toBe('Cheque visits');
    expectError(
      await admin.put(`/meta/user-views/${view.id}`, { version: view.version, name: 'X' }),
      409,
      'VERSION_CONFLICT',
    );
    // Someone else's view doesn't exist for me.
    expectError(await salma.delete(`/meta/user-views/${view.id}`), 404, 'NOT_FOUND');
    expect((await admin.delete(`/meta/user-views/${view.id}`)).status).toBe(204);
  });
});

describe('client settings and feature flags', () => {
  type Settings = {
    modules: {
      key: string;
      settings: { key: string; value: unknown; source: string; version: number | null }[];
      flags: { key: string; value: boolean; source: string; version: number | null }[];
    }[];
  };
  const hr = (body: unknown) => (body as Settings).modules.find((m) => m.key === 'hr_payroll')!;

  it('lists every value with its source; the client overrides, then resets', async () => {
    const list = await admin.get('/admin/settings');
    expect(list.status).toBe(200);
    expect(
      hr(list.body).settings.find((s) => s.key === 'hr_payroll.probation_months'),
    ).toMatchObject({ value: 6, source: 'default', version: null });

    const set = await admin.put('/admin/settings/hr_payroll.probation_months', { value: 3 });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const item = hr(set.body).settings.find((s) => s.key === 'hr_payroll.probation_months')!;
    expect(item).toMatchObject({ value: 3, source: 'client', version: 1 });

    expectError(
      await admin.put('/admin/settings/hr_payroll.probation_months', { value: 30, version: 1 }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await admin.put('/admin/settings/hr_payroll.probation_months', { value: 4 }),
      409,
      'VERSION_CONFLICT',
    );
    const reset = await admin.put('/admin/settings/hr_payroll.probation_months', {
      value: null,
      version: 1,
    });
    expect(
      hr(reset.body).settings.find((s) => s.key === 'hr_payroll.probation_months'),
    ).toMatchObject({ value: 6, source: 'default' });
    expectError(await admin.put('/admin/settings/hr_payroll.nope', { value: 1 }), 404, 'NOT_FOUND');
  });

  it('feature flags reach bootstrap; others without setting.<module> see nothing', async () => {
    const flag = await admin.put('/admin/settings/flag:hr_payroll.attendance_location', {
      value: true,
    });
    expect(hr(flag.body).flags[0]).toMatchObject({ value: true, source: 'client' });
    const boot = await admin.get('/meta/bootstrap');
    expect(
      (boot.body as { featureFlags: Record<string, boolean> }).featureFlags[
        'hr_payroll.attendance_location'
      ],
    ).toBe(true);
    expect((await salma.get('/admin/settings')).body).toEqual({ modules: [] });
    expectError(
      await salma.put('/admin/settings/hr_payroll.probation_months', { value: 2 }),
      403,
      'FORBIDDEN',
    );
  });
});
