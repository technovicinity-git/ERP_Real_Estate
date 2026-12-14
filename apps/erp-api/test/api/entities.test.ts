// The metadata engine end to end (P2-04…P2-07 AC):
//   - installing a package: validated, DDL for custom entities (create/alter/archive, logged),
//     cf expression indexes; the effective metadata reloads and the catalog follows;
//   - generic CRUD `/e/:entity` for a BASE entity (hr employee, with custom fields in cf) and a
//     CUSTOM entity (x_ table with a child table, rollup, formula, conditional required);
//   - permissions, field access, validation, licensing (402), filter/sort compiler safety;
//   - EXPLAIN: filtering/sorting on an indexed cf field uses its index.
import { compileFilter, metaDdlLog, metaPackages, withTenant } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { EntityModels } from '../../src/entities/model.js';
import { loadModules } from '../../src/modules/registry.js';
import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';
import { DEPARTMENT, EMPLOYEE, install, SITE_VISIT, testPackage } from '../support/metadata.js';

let world: AuthWorld;
let admin: Browser;
let salma: Browser;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let departmentId: string;

const columnsOf = async (table: string) =>
  (
    await world.owner.db.execute<{ c: string }>(
      sql`select column_name as c from information_schema.columns where table_name = ${table} order by ordinal_position`,
    )
  ).rows.map((r) => r.c);

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const result = await install(world);
  expect(result.ddl.map((d) => `${d.action} ${d.target}`)).toEqual(
    expect.arrayContaining([
      'create_table x.site_visit',
      'create_table x.site_visit_line',
      'add_index hr_payroll.employee.cf.blood_type',
      'add_index hr_payroll.employee.cf.tax_ref',
    ]),
  );
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.9';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  const dept = await admin.post(`/e/${DEPARTMENT}`, { code: 'SALES', name: 'Sales' });
  expect(dept.status, JSON.stringify(dept.body)).toBe(201);
  departmentId = (dept.body as { data: { id: string } }).data.id;
});

afterAll(async () => {
  await world?.close();
});

describe('package install (P2-04, P2-06)', () => {
  it('created the custom tables with standard + typed columns, logged every statement', async () => {
    expect(await columnsOf('x_site_visit')).toEqual([
      'id',
      'tenant_id',
      'company_id',
      'created_at',
      'created_by',
      'updated_at',
      'updated_by',
      'version',
      'deleted_at',
      'cf',
      'visitor',
      'phone',
      'visited_on',
      'host_id',
      'mode',
      'cheque_no',
      'budget',
    ]);
    const log = await world.owner.db.select().from(metaDdlLog);
    expect(log.length).toBeGreaterThan(5);
    expect(log.every((l) => l.packageVersion === 1)).toBe(true);
  });

  it('the effective metadata reloads; new keys reach the permission catalog', async () => {
    const loaded = await built.metadata.get(world.tenantId);
    expect(loaded.packageVersion).toBe(1);
    expect(loaded.metadata.entities.map((e) => e.key)).toContain(SITE_VISIT);
    expect(built.permissions.catalog.has('x.site_visit.create')).toBe(true);
    expect(built.permissions.catalog.has('menu.crm.site_visits')).toBe(true);
  });

  it('a second package adds columns and ARCHIVES removed/retyped ones (data kept)', async () => {
    const res = await admin.post(`/e/${SITE_VISIT}`, { visitor: 'Archive me', budget: '100.00' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const pkg = testPackage(2, [
      { op: 'archiveField', entity: SITE_VISIT, field: 'budget' },
      {
        op: 'addField',
        entity: SITE_VISIT,
        field: { key: 'rating', type: 'int', storage: 'column', label: { en: 'Rating' } },
      },
    ]);
    // The formula used budget: it must go too, or the package is refused.
    pkg.operations = pkg.operations.map((op) =>
      op.op === 'addEntity' && op.entity.key === SITE_VISIT
        ? {
            ...op,
            entity: {
              ...op.entity,
              fields: op.entity.fields.filter((f) => f.key !== 'budget_with_vat'),
            },
          }
        : op,
    );
    const result = await install(world, pkg);
    expect(result.ddl.map((d) => d.action)).toEqual(
      expect.arrayContaining(['archive_column', 'add_column']),
    );
    const cols = await columnsOf('x_site_visit');
    expect(cols).toContain('rating');
    expect(cols).not.toContain('budget');
    const archived = cols.find((c) => c.startsWith('zz_budget_'))!;
    expect(archived).toBeDefined();
    const kept = await world.owner.db.execute<{ v: string }>(
      sql`select ${sql.identifier(archived)}::text as v from x_site_visit where visitor = 'Archive me'`,
    );
    expect(kept.rows[0]?.v).toBe('100.00');
    // Back to version 1's structure for the remaining tests (budget is re-added as a column).
    await install(world, testPackage(3));
    expect(await columnsOf('x_site_visit')).toContain('budget');
  });

  it('refuses an invalid package with readable errors and keeps the active one', async () => {
    const bad = testPackage(9, [{ op: 'hideField', entity: EMPLOYEE, field: 'no_such_field' }]);
    await expect(install(world, bad)).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      details: [
        expect.objectContaining({
          path: 'entities.hr_payroll.employee.fields.no_such_field',
          message: expect.stringContaining('No field "no_such_field"') as string,
        }),
      ],
    });
    await expect(install(world, testPackage(2))).rejects.toMatchObject({ code: 'INVALID_STATE' });
    const [active] = await world.owner.db
      .select({ version: metaPackages.version })
      .from(metaPackages)
      .where(sql`status = 'active'`);
    expect(active?.version).toBe(3);
  });
});

describe('generic CRUD on a base entity with custom fields', () => {
  let id: string;
  let version: number;

  it('creates with column + cf fields, defaults and a lookup', async () => {
    const res = await admin.post(`/e/${EMPLOYEE}`, {
      code: 'E-001',
      full_name: 'Karim Ahmed',
      joining_date: '2026-01-15',
      department_id: departmentId,
      gross_salary: '45000.5',
      blood_type: 'O+',
      tax_ref: '123456789012',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const data = (res.body as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      code: 'E-001',
      employment_type: 'permanent', // default
      status: 'active',
      gross_salary: '45000.50', // exact money string
      blood_type: 'O+',
      tax_ref: '123456789012',
      version: 1,
    });
    id = data['id'] as string;
    version = data['version'] as number;
  });

  it('reads with lookup titles; lists with filter on cf, sort and search', async () => {
    await admin.post(`/e/${EMPLOYEE}`, {
      code: 'E-002',
      full_name: 'Salma Begum',
      joining_date: '2026-02-01',
      blood_type: 'A+',
    });
    const one = await admin.get(`/e/${EMPLOYEE}/${id}`);
    expect(one.status).toBe(200);
    // The linked party (P7-01) is a lookup too.
    const titles = (one.body as { titles: Record<string, unknown> }).titles;
    expect(Object.keys(titles).sort()).toEqual(['department_id', 'party_id']);
    expect(titles['department_id']).toEqual({ [departmentId]: 'Sales' });

    const filter = encodeURIComponent(
      JSON.stringify({ field: 'cf.blood_type', op: 'eq', value: 'A+' }),
    );
    const list = await admin.get(`/e/${EMPLOYEE}?filter=${filter}`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    expect((list.body as { data: { code: string }[] }).data.map((r) => r.code)).toEqual(['E-002']);

    const sorted = await admin.get(`/e/${EMPLOYEE}?sort=-code`);
    expect((sorted.body as { data: { code: string }[] }).data.map((r) => r.code)).toEqual([
      'E-002',
      'E-001',
    ]);
    expect((sorted.body as { meta: { total: number } }).meta.total).toBe(2);

    const search = await admin.get(`/e/${EMPLOYEE}?q=karim`);
    expect((search.body as { data: { code: string }[] }).data.map((r) => r.code)).toEqual([
      'E-001',
    ]);

    const lookup = await admin.get(`/e/${EMPLOYEE}/lookup?q=sal`);
    expect((lookup.body as { data: unknown[] }).data).toEqual([
      { id: expect.any(String) as string, title: 'Salma Begum', subtitle: 'E-002' },
    ]);
  });

  it('updates with the lock version; stale → 409; no-op keeps the version', async () => {
    const res = await admin.patch(`/e/${EMPLOYEE}/${id}`, {
      version,
      blood_type: 'B+',
      full_name: 'Karim A.',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { data: { version: number } }).data.version).toBe(version + 1);
    expectError(
      await admin.patch(`/e/${EMPLOYEE}/${id}`, { version, full_name: 'X' }),
      409,
      'VERSION_CONFLICT',
    );
    const same = await admin.patch(`/e/${EMPLOYEE}/${id}`, {
      version: version + 1,
      full_name: 'Karim A.',
    });
    expect((same.body as { data: { version: number } }).data.version).toBe(version + 1);
    version += 1;
  });

  it('validates every field on the server', async () => {
    const err = expectError(
      await admin.post(`/e/${EMPLOYEE}`, {
        code: 'bad code',
        joining_date: '2026-02-30',
        gross_salary: '1.234',
        blood_type: 'Z',
        employment_type: 'intern',
        department_id: '00000000-0000-4000-8000-000000000000',
        nope: 1,
        version: 3,
        id: 'x',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.map((d) => `${d.path}:${d.code}`).sort()).toEqual(
      [
        'code:invalid_format',
        'joining_date:invalid_format',
        'gross_salary:too_precise',
        'blood_type:invalid_option',
        'employment_type:invalid_option',
        'nope:unknown_field',
        'id:read_only',
        'full_name:required',
        'department_id:not_found',
      ].sort(),
    );
    // Unique cf (expression index) → 409 DUPLICATE.
    expectError(
      await admin.post(`/e/${EMPLOYEE}`, {
        code: 'E-003',
        full_name: 'Dup',
        joining_date: '2026-01-01',
        tax_ref: '123456789012',
      }),
      409,
      'DUPLICATE',
    );
  });

  it('soft deletes, restores, and keeps history', async () => {
    expect((await admin.delete(`/e/${EMPLOYEE}/${id}?version=${version}`)).status).toBe(204);
    expectError(await admin.get(`/e/${EMPLOYEE}/${id}`), 404, 'NOT_FOUND');
    const restored = await admin.post(`/e/${EMPLOYEE}/${id}/restore`, { version: version + 1 });
    expect(restored.status).toBe(200);
    const history = await admin.get(`/e/${EMPLOYEE}/${id}/history`);
    expect((history.body as { data: { action: string }[] }).data.map((h) => h.action)).toEqual([
      'restore',
      'delete',
      'update',
      'create',
    ]);
  });
});

describe('generic CRUD on a custom entity (child table, rollup, formula, conditions)', () => {
  it('creates with child rows; rollup, formula and default computed by the server', async () => {
    const res = await admin.post(`/e/${SITE_VISIT}`, {
      visitor: 'Mr. Rahman',
      budget: '1000.00',
      lines: [
        { item: 'Brochure', amount: '150.25' },
        { item: 'Transport', amount: '300' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const data = (res.body as { data: Record<string, unknown> }).data;
    expect(data).toMatchObject({
      visitor: 'Mr. Rahman',
      mode: 'cash',
      visited_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as string,
      budget_with_vat: '1150.00',
      total: '450.2500',
    });
    const lines = data['lines'] as { id: string; version: number; item: string }[];
    expect(lines.map((l) => l.item)).toEqual(['Brochure', 'Transport']);

    // Replace semantics: keep one (edited), drop one, add one.
    const updated = await admin.patch(`/e/${SITE_VISIT}/${data['id'] as string}`, {
      version: data['version'],
      lines: [
        { id: lines[0]!.id, version: lines[0]!.version, item: 'Brochure', amount: '100.00' },
        { item: 'Lunch', amount: '50.00' },
      ],
    });
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    const after = (updated.body as { data: Record<string, unknown> }).data;
    expect((after['lines'] as { item: string }[]).map((l) => l.item)).toEqual([
      'Brochure',
      'Lunch',
    ]);
    expect(after['total']).toBe('150.0000');
  });

  it('a conditional required rule applies on the server', async () => {
    const err = expectError(
      await admin.post(`/e/${SITE_VISIT}`, { visitor: 'Cheque payer', mode: 'cheque' }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details).toEqual([expect.objectContaining({ path: 'cheque_no', code: 'required' })]);
    const ok = await admin.post(`/e/${SITE_VISIT}`, {
      visitor: 'Cheque payer',
      mode: 'cheque',
      cheque_no: 'CHQ-9',
    });
    expect(ok.status).toBe(201);
  });

  it('child rows are validated against the child entity', async () => {
    const err = expectError(
      await admin.post(`/e/${SITE_VISIT}`, { visitor: 'V', lines: [{ amount: 'abc' }] }),
      400,
      'VALIDATION_FAILED',
    );
    expect(err.details?.map((d) => d.path).sort()).toEqual(['lines[0].amount', 'lines[0].item']);
  });

  it('comments: anyone who reads the record may comment; authors delete their own', async () => {
    const list = await admin.get(`/e/${SITE_VISIT}?q=Rahman`);
    const id = (list.body as { data: { id: string }[] }).data[0]!.id;
    const added = await admin.post(`/e/${SITE_VISIT}/${id}/comments`, {
      body: 'Called back on Sunday.',
    });
    expect(added.status).toBe(201);
    const comments = (
      added.body as { data: { id: string; mine: boolean; authorName: string; version: number }[] }
    ).data;
    expect(comments).toEqual([
      expect.objectContaining({ mine: true, authorName: 'System Administrator' }),
    ]);
    expect(
      (await admin.delete(`/e/${SITE_VISIT}/${id}/comments/${comments[0]!.id}?version=1`)).status,
    ).toBe(204);
  });
});

describe('permissions and field access', () => {
  it('without the entity permission: 403; with read only: 403 on create', async () => {
    expectError(await salma.get(`/e/${EMPLOYEE}`), 403, 'FORBIDDEN');
    const role = await admin.post('/admin/roles', {
      key: `hr_reader_${Date.now()}`,
      name: { en: 'HR reader' },
    });
    const roleId = (role.body as { id: string }).id;
    expect(
      (
        await admin.put(`/admin/roles/${roleId}/permissions`, {
          grants: [{ key: 'hr.employee.read', scope: 'all' }],
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await admin.put(`/admin/roles/${roleId}/field-access`, {
          rules: [
            { entity: 'hr.employee', field: '*', access: 'read' },
            { entity: 'hr.employee', field: 'gross_salary', access: 'hidden' },
            { entity: 'hr.employee', field: 'cf.tax_ref', access: 'mask' },
          ],
        })
      ).status,
    ).toBe(204);
    expect(
      (await admin.post(`/admin/users/${world.salesId}/roles`, { roleId, companyId: null })).status,
    ).toBe(200);

    const list = await salma.get(`/e/${EMPLOYEE}?sort=code`);
    expect(list.status, JSON.stringify(list.body)).toBe(200);
    const first = (list.body as { data: Record<string, unknown>[] }).data[0]!;
    expect(first).not.toHaveProperty('gross_salary');
    expect(first['tax_ref']).toBe('********9012');
    // A hidden field can't be filtered on either (it would leak values).
    const filter = encodeURIComponent(
      JSON.stringify({ field: 'gross_salary', op: 'gt', value: '1' }),
    );
    expectError(await salma.get(`/e/${EMPLOYEE}?filter=${filter}`), 400, 'VALIDATION_FAILED');
    expectError(
      await salma.post(`/e/${EMPLOYEE}`, {
        code: 'E-9',
        full_name: 'X',
        joining_date: '2026-01-01',
      }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('licensing (P2-03 at the API)', () => {
  it('an entity of a deselected feature: 402; read-only data refuses writes', async () => {
    const { devLicense } = await import('../../src/modules/registry.js');
    const all = devLicense();
    const off = await buildAuthApp(world, {
      license: { ...all, features: all.features.filter((f) => f !== 'hr_payroll.attendance') },
    });
    const b = new Browser(off.app);
    expect((await b.login(ADMIN.username, ADMIN.password)).status).toBe(200);
    expectError(await b.get('/e/hr_payroll.attendance'), 402, 'MODULE_NOT_LICENSED');

    const ro = await buildAuthApp(world, {
      license: {
        ...all,
        features: all.features.filter((f) => f !== 'hr_payroll.attendance'),
        dataModes: { 'hr_payroll.attendance': 'readonly' },
      },
    });
    const c = new Browser(ro.app);
    expect((await c.login(ADMIN.username, ADMIN.password)).status).toBe(200);
    expect((await c.get('/e/hr_payroll.attendance')).status).toBe(200);
    expectError(
      await c.post('/e/hr_payroll.attendance', { work_date: '2026-12-01' }),
      402,
      'LICENSE_READONLY',
    );
  });
});

describe('filter / sort compiler safety (SQL injection)', () => {
  it('refuses hostile field paths and treats hostile values as data', async () => {
    const hostilePath = encodeURIComponent(
      JSON.stringify({ field: 'code); drop table users; --', op: 'eq', value: 1 }),
    );
    expectError(await admin.get(`/e/${EMPLOYEE}?filter=${hostilePath}`), 400, 'VALIDATION_FAILED');
    const unknown = encodeURIComponent(
      JSON.stringify({ field: 'password_hash', op: 'eq', value: 'x' }),
    );
    expectError(await admin.get(`/e/${EMPLOYEE}?filter=${unknown}`), 400, 'VALIDATION_FAILED');
    const hostileValue = encodeURIComponent(
      JSON.stringify({ field: 'full_name', op: 'eq', value: "x' or '1'='1" }),
    );
    const res = await admin.get(`/e/${EMPLOYEE}?filter=${hostileValue}`);
    expect(res.status).toBe(200);
    expect((res.body as { data: unknown[] }).data).toEqual([]);
    expectError(await admin.get(`/e/${EMPLOYEE}?sort=code;drop`), 400, 'VALIDATION_FAILED');
    expectError(await admin.get(`/e/${EMPLOYEE}?sort=id_unknown`), 400, 'VALIDATION_FAILED');
    expectError(await admin.get('/e/x.drop table'), 400, 'VALIDATION_FAILED');
    const users = await world.owner.db.execute(sql`select count(*)::int as n from users`);
    expect(users.rows[0]).toEqual({ n: 2 });
  });
});

describe('cf indexes are used (P2-05 EXPLAIN)', () => {
  it('filtering and sorting on an indexed cf field use the expression index', async () => {
    await world.owner.db.execute(sql`
      insert into hr_employees (id, tenant_id, company_id, code, full_name, joining_date, cf)
      select gen_random_uuid(), ${world.tenantId}::uuid, ${world.companyId}::uuid,
             'B-' || g, 'Bulk ' || g, '2026-01-01',
             jsonb_build_object('blood_type', (array['A+','A-','B+','B-','O+','O-','AB+','AB-'])[1 + g % 8],
                                'bonus', (g % 997)::text || '.50')
      from generate_series(1, 20000) g`);
    await world.owner.db.execute(sql`analyze hr_employees`);
    const loaded = await built.metadata.get(world.tenantId);
    const models = new EntityModels(loaded.metadata, loaded.hash, loadModules());
    const model = models.get(EMPLOYEE);
    const where = compileFilter(
      { field: 'cf.blood_type', op: 'eq', value: 'AB-' },
      (p) => model.resolve(p),
      {
        today: '2026-12-04',
      },
    );
    const plan = async (query: ReturnType<typeof sql>) =>
      withTenant({ db: world.owner.db, tenantId: world.tenantId }, async (tx) =>
        (await tx.execute<{ 'QUERY PLAN': string }>(query)).rows
          .map((r) => r['QUERY PLAN'])
          .join('\n'),
      );
    const filterPlan = await plan(sql`explain select * from hr_employees "t" where ${where}`);
    expect(filterPlan).toMatch(/Index.*cfx_hr_employees_blood_type/);
    const sortPlan = await plan(
      sql`explain select * from hr_employees "t" order by ${model.resolve('cf.bonus').expr} desc limit 20`,
    );
    expect(sortPlan).toMatch(/Index Scan.*cfx_hr_employees_bonus/);
  });
});

describe('large lists (P9-09)', () => {
  it('counts up to the page plus 10,000 rows, then reports a lower bound', async () => {
    await world.owner.db.execute(sql`
      insert into parties (id, tenant_id, code, name, party_type)
      select gen_random_uuid(), ${world.tenantId}::uuid, 'BULK-' || lpad(g::text, 5, '0'),
             'Bulk party ' || g, 'customer'
        from generate_series(1, 10100) g`);
    type Page = { data: { code: string }[]; meta: Record<string, unknown> };
    const first = (await admin.get('/e/core_admin.party?pageSize=50&sort=-code&q=BULK'))
      .body as Page;
    expect(first.meta).toEqual({ page: 1, pageSize: 50, total: 10050, totalCapped: true });
    // Plain `desc` on a required column (index order) still lists the highest code first.
    expect(first.data[0]?.code).toBe('BULK-10100');
    const deep = (await admin.get('/e/core_admin.party?pageSize=50&page=3')).body as Page;
    // Deeper pages count further (window 10,150 here): all 10,102 parties, exactly.
    expect(deep.meta).toEqual({ page: 3, pageSize: 50, total: 10102 });
    // A filter that matches fewer rows than the window is counted exactly.
    const few = (await admin.get('/e/core_admin.party?pageSize=50&q=BULK-0001')).body as Page;
    expect(few.meta).toEqual({ page: 1, pageSize: 50, total: 10 });
    await world.owner.db.execute(sql`delete from parties where code like 'BULK-%'`);
  }, 120_000);
});
