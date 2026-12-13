// Report engine (P2-15 AC): definition → safe SQL — SQL injection attempts stay data; the row
// scope applies; plus grouping/aggregates (exact money), joins through lookups, required
// parameters, field access, CSV/XLSX exports, the list export and scheduled reports.
import { tmpdir } from 'node:os';
import path from 'node:path';

import { LocalStorageDriver } from '@nexus/core-files';
import { ReportDefinitionSchema } from '@nexus/core-metadata';
import { previewReport } from '@nexus/core-report';
import { messageLog } from '@nexus/db';
import { runScheduledReports } from '@nexus/engine';
import { eq, sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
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
import { EMPLOYEE, install, SITE_VISIT, testPackage } from '../support/metadata.js';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
const t = (en: string) => ({ en, bn: en });

const report = {
  op: 'putReport' as const,
  report: {
    key: 'x.visits_by_mode',
    label: t('Visits by payment mode'),
    category: 'crm',
    source: { entity: SITE_VISIT, joins: [] },
    columns: [
      { key: 'mode', expr: 'mode', label: t('Mode') },
      { key: 'visits', expr: 'count(*)', label: t('Visits'), format: 'number' as const },
      { key: 'budget', expr: 'sum(budget)', label: t('Budget'), format: 'money' as const },
    ],
    params: [
      { key: 'from', type: 'date' as const, label: t('From') },
      { key: 'to', type: 'date' as const, label: t('To') },
      { key: 'who', type: 'text' as const, label: t('Visitor') },
    ],
    filters: [
      { field: 'visited_on', op: 'gte' as const, param: 'from', required: true },
      { field: 'visited_on', op: 'lte' as const, param: 'to', required: true },
      { field: 'visitor', op: 'eq' as const, param: 'who' },
    ],
    groupBy: ['mode'],
    orderBy: [{ expr: 'mode', dir: 'asc' as const }],
    chart: { type: 'bar' as const, x: 'mode', y: ['budget'] },
  },
};
const dashboard = {
  op: 'putDashboard' as const,
  dashboard: {
    key: 'crm.visits',
    label: t('Visits'),
    dateRange: 'this_month' as const,
    widgets: [
      {
        key: 'budget',
        type: 'kpi' as const,
        title: t('Budget this period'),
        report: 'x.visits_by_mode',
        value: 'budget',
        compareTo: 'previous_period' as const,
        layout: { x: 0, y: 0, w: 4, h: 2 },
      },
      {
        key: 'by_mode',
        type: 'chart' as const,
        title: t('By payment mode'),
        report: 'x.visits_by_mode',
        layout: { x: 4, y: 0, w: 8, h: 4 },
      },
      {
        key: 'hosts',
        type: 'list' as const,
        title: t('Hosts'),
        report: 'x.visits_by_host',
        layout: { x: 0, y: 4, w: 12, h: 3 },
      },
    ],
  },
};
const hostReport = {
  op: 'putReport' as const,
  report: {
    key: 'x.visits_by_host',
    label: t('Visits by host department'),
    category: 'crm',
    source: { entity: SITE_VISIT, joins: [{ path: 'host_id', type: 'inner' as const }] },
    columns: [
      { key: 'host', expr: 'host_id.full_name', label: t('Host') },
      {
        key: 'gross',
        expr: 'host_id.gross_salary',
        label: t('Host salary'),
        format: 'money' as const,
      },
      { key: 'visitor', expr: 'visitor', label: t('Visitor') },
    ],
    orderBy: [{ expr: 'visitor', dir: 'asc' as const }],
  },
};

async function visit(values: Record<string, unknown>) {
  const res = await admin.post(`/e/${SITE_VISIT}`, values);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: { id: string } }).data.id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world, testPackage(1, [report, hostReport, dashboard]));
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.41';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  const emp = await admin.post(`/e/${EMPLOYEE}`, {
    code: 'E-1',
    full_name: 'Karim Host',
    joining_date: '2026-01-01',
    gross_salary: '50000.00',
  });
  const host = (emp.body as { data: { id: string } }).data.id;
  await visit({
    visitor: 'A',
    visited_on: '2026-12-01',
    mode: 'cash',
    budget: '1000.25',
    host_id: host,
  });
  await visit({ visitor: 'B', visited_on: '2026-12-02', mode: 'cash', budget: '500.50' });
  await visit({
    visitor: 'C',
    visited_on: '2026-12-03',
    mode: 'cheque',
    cheque_no: 'Q1',
    budget: '0.10',
  });
  await visit({ visitor: 'D', visited_on: '2026-11-15', mode: 'cash', budget: '9999.00' }); // outside the period
  // Salma's own visit (owner scope test).
  const own = await visit({
    visitor: 'Salma-own',
    visited_on: '2026-12-02',
    mode: 'cheque',
    cheque_no: 'Q2',
    budget: '200.00',
  });
  await world.owner.db.execute(
    sql`update x_site_visit set created_by = ${world.salesId}::uuid where id = ${own}::uuid`,
  );
});

afterAll(async () => {
  await world?.close();
});

const DEC = { from: '2026-12-01', to: '2026-12-31' };

describe('running', () => {
  it('groups and aggregates exactly within the parameters', async () => {
    const res = await admin.post('/reports/x.visits_by_mode/run', { params: DEC });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { rows: unknown[] }).rows).toEqual([
      { mode: 'cash', visits: '2', budget: '1500.75' },
      { mode: 'cheque', visits: '2', budget: '200.10' },
    ]);
  });

  it('refuses missing required parameters and bad values, with their paths', async () => {
    const missing = expectError(
      await admin.post('/reports/x.visits_by_mode/run', { params: {} }),
      400,
      'VALIDATION_FAILED',
    );
    expect(missing.details?.map((d) => d.path)).toEqual(['params.from', 'params.to']);
    const bad = expectError(
      await admin.post('/reports/x.visits_by_mode/run', { params: { ...DEC, from: '2026-02-30' } }),
      400,
      'VALIDATION_FAILED',
    );
    expect(bad.details?.[0]?.path).toBe('params.from');
  });

  it('joins through lookups (inner join: visits without a host are left out)', async () => {
    const res = await admin.post('/reports/x.visits_by_host/run', {});
    expect((res.body as { rows: unknown[] }).rows).toEqual([
      { host: 'Karim Host', gross: '50000.00', visitor: 'A' },
    ]);
  });

  it('lists only the reports the user may see', async () => {
    const all = (await admin.get('/reports')).body as { items: { key: string }[] };
    expect(all.items.map((r) => r.key)).toEqual(
      expect.arrayContaining(['x.visits_by_mode', 'hr.employee_list']),
    );
    expect(((await salma.get('/reports')).body as { items: unknown[] }).items).toEqual([]);
    expectError(
      await salma.post('/reports/x.visits_by_mode/run', { params: DEC }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('Studio sample preview (P3-11)', () => {
  it('gives the same rows as the runtime SQL on the same fixture data', async () => {
    const { metadata } = await built.metadata.get(world.tenantId);
    const rowsOf = async (entity: string) =>
      (
        (await world.owner.db.execute(
          sql.raw(
            `select * from ${metadata.entities.find((e) => e.key === entity)!.table} where deleted_at is null`,
          ),
        )) as unknown as { rows: Record<string, unknown>[] }
      ).rows.map((r) =>
        Object.fromEntries(
          Object.entries(r).map(([k, v]) => [
            k,
            v instanceof Date ? v.toISOString().slice(0, 10) : v,
          ]),
        ),
      );
    const rows = new Map([
      [SITE_VISIT, await rowsOf(SITE_VISIT)],
      [EMPLOYEE, await rowsOf(EMPLOYEE)],
    ]);
    for (const [key, params] of [
      ['x.visits_by_mode', DEC],
      ['x.visits_by_host', {}],
    ] as const) {
      const def = metadata.reports.find((r) => r.key === key)!;
      const preview = previewReport(def, {
        entity: (k) => metadata.entities.find((e) => e.key === k),
        rows: (k) => rows.get(k) ?? [],
        params,
        limit: 200,
      });
      const runtime = await admin.post(`/reports/${key}/run`, { params });
      const normal = (list: Record<string, unknown>[]) =>
        list.map((r) =>
          Object.fromEntries(
            Object.entries(r).map(([k, v]) => [
              k,
              v === null || v === undefined
                ? null
                : typeof v === 'object'
                  ? JSON.stringify(v)
                  : String(v as string | number),
            ]),
          ),
        );
      expect(normal(preview.rows)).toEqual(
        normal((runtime.body as { rows: Record<string, unknown>[] }).rows),
      );
    }
  });
});

describe('SQL injection', () => {
  it('hostile parameter values are bound as data', async () => {
    for (const who of ["A' or '1'='1", "A'; drop table users; --", 'A" OR 1=1 --', '\\x27']) {
      const res = await admin.post('/reports/x.visits_by_mode/run', { params: { ...DEC, who } });
      expect(res.status).toBe(200);
      expect((res.body as { rows: unknown[] }).rows).toEqual([]);
    }
    expect(
      (await world.owner.db.execute(sql`select count(*)::int as n from users`)).rows[0],
    ).toEqual({ n: 2 });
  });

  it('hostile definitions never reach SQL: the schema refuses them', () => {
    const base = report.report;
    for (const expr of [
      'amount); drop table users; --',
      'sum(amount) from users --',
      'count(*) union select 1',
      'a"b',
    ]) {
      expect(
        ReportDefinitionSchema.safeParse({ ...base, columns: [{ key: 'x', expr, label: t('X') }] })
          .success,
      ).toBe(false);
    }
    expect(
      ReportDefinitionSchema.safeParse({ ...base, source: { sqlView: 'v; drop table users' } })
        .success,
    ).toBe(false);
  });

  it('unknown report keys and parameter names are just unknown', async () => {
    expectError(
      await admin.post("/reports/x.visits_by_mode'--/run", { params: DEC }),
      400,
      'VALIDATION_FAILED',
    );
    const res = await admin.post('/reports/x.visits_by_mode/run', {
      params: { ...DEC, 'from) or (1=1': 'x' },
    });
    expect(res.status).toBe(200);
  });
});

describe('row scope', () => {
  it('a user with "own" scope only aggregates their own rows', async () => {
    const role = await admin.post('/admin/roles', {
      key: `rpt_${Date.now()}`,
      name: { en: 'Reports' },
    });
    const id = (role.body as { id: string }).id;
    await admin.put(`/admin/roles/${id}/permissions`, {
      grants: [
        { key: 'report.x.visits_by_mode', scope: 'all' },
        { key: 'x.site_visit.read', scope: 'own' },
        { key: 'x.site_visit.export', scope: 'own' },
      ],
    });
    await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null });
    const res = await salma.post('/reports/x.visits_by_mode/run', { params: DEC });
    expect((res.body as { rows: unknown[] }).rows).toEqual([
      { mode: 'cheque', visits: '1', budget: '200.00' },
    ]);
    // The list export respects the same scope.
    const csv = await salma.get(`/e/${SITE_VISIT}/export?format=csv`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Salma-own');
    expect(csv.text).not.toContain('Karim');
  });
});

describe('exports', () => {
  it('CSV with a BOM and XLSX with typed cells', async () => {
    const csv = await admin.post('/reports/x.visits_by_mode/run', { params: DEC, format: 'csv' });
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain('Mode,Visits,Budget');
    expect(csv.text).toContain('cash,2,1500.75');

    const res = await adminRaw('/reports/x.visits_by_mode/run', { params: DEC, format: 'xlsx' });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0]!;
    expect(sheet.getRow(1).values).toEqual([undefined, 'Mode', 'Visits', 'Budget']);
    expect(sheet.getRow(2).getCell(3).value).toBe(1500.75);
  });

  it('PDF runs as a worker job', async () => {
    const res = await admin.post('/reports/x.visits_by_mode/run', { params: DEC, format: 'pdf' });
    expect(res.status).toBe(202);
    expect((await admin.get(`/jobs/${(res.body as { jobId: string }).jobId}`)).body).toMatchObject({
      job: { kind: 'report', status: 'queued' },
    });
  });
});

describe('dashboards (P2-16)', () => {
  it('KPI (with the previous period) and chart widgets render from report definitions', async () => {
    const res = await admin.get('/dashboards/crm.visits?from=2026-12-01&to=2026-12-31');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as {
      range: unknown;
      widgets: {
        key: string;
        value: string | null;
        previous: string | null;
        rows: unknown[];
        chart: unknown;
        error: string | null;
      }[];
    };
    expect(body.range).toEqual({ from: '2026-12-01', to: '2026-12-31', preset: 'this_month' });
    const kpi = body.widgets.find((w) => w.key === 'budget')!;
    expect(kpi).toMatchObject({ value: '1700.85', previous: '9999', error: null });
    const chart = body.widgets.find((w) => w.key === 'by_mode')!;
    expect(chart.chart).toEqual({ type: 'bar', x: 'mode', y: ['budget'] });
    expect(chart.rows).toHaveLength(2);
    expect(
      ((await admin.get('/dashboards')).body as { items: { key: string }[] }).items.map(
        (d) => d.key,
      ),
    ).toContain('crm.visits');
  });

  it('per role: a user sees only dashboards and widgets their permissions allow', async () => {
    expectError(await salma.get('/dashboards/crm.visits'), 403, 'FORBIDDEN');
    const role = await admin.post('/admin/roles', {
      key: `dash_${Date.now()}`,
      name: { en: 'Dash' },
    });
    const id = (role.body as { id: string }).id;
    await admin.put(`/admin/roles/${id}/permissions`, {
      grants: [
        { key: 'dashboard.crm.visits', scope: 'all' },
        { key: 'report.x.visits_by_mode', scope: 'all' },
        { key: 'x.site_visit.read', scope: 'own' },
      ],
    });
    await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null });
    const res = await salma.get('/dashboards/crm.visits?from=2026-12-01&to=2026-12-31');
    const widgets = (res.body as { widgets: { key: string; value: string | null }[] }).widgets;
    expect(widgets.map((w) => w.key)).toEqual(['budget', 'by_mode']); // no report.x.visits_by_host
    expect(widgets[0]!.value).toBe('200'); // own rows only
  });
});

describe('scheduled reports', () => {
  it('validates the schedule; at its minute the report is e-mailed as an attachment', async () => {
    expectError(
      await admin.post('/reports/x.visits_by_mode/schedule', {
        name: 'Weekly',
        cron: 'every monday',
        params: DEC,
        recipients: ['md@demo.test'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await admin.post('/reports/x.visits_by_mode/schedule', {
        name: 'Weekly',
        cron: '0 8 * * 1',
        params: {},
        recipients: ['md@demo.test'],
      }),
      400,
      'VALIDATION_FAILED',
    );
    const created = await admin.post('/reports/x.visits_by_mode/schedule', {
      name: 'Weekly',
      cron: '0 8 * * 1',
      params: DEC,
      recipients: ['md@demo.test'],
      format: 'xlsx',
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const storage = new LocalStorageDriver(path.join(tmpdir(), `nexus-rpt-${Date.now()}`));
    const deps = {
      db: world.app.db,
      metadata: built.metadata,
      storage,
      messaging: built.messaging.messaging,
    };
    // Monday 2026-12-07 08:00 Dhaka = 02:00Z; a minute later nothing more.
    expect(
      await runScheduledReports(deps, world.tenantId, new Date('2026-12-07T02:00:00Z')),
    ).toEqual({ sent: 1, failed: 0 });
    expect(
      await runScheduledReports(deps, world.tenantId, new Date('2026-12-07T02:01:00Z')),
    ).toEqual({ sent: 0, failed: 0 });
    const [mail] = await world.owner.db
      .select()
      .from(messageLog)
      .where(eq(messageLog.templateKey, 'core.scheduled_report'));
    expect(mail).toMatchObject({ channel: 'email', toAddr: 'md@demo.test', status: 'queued' });
    expect(mail!.attachments).toEqual([
      expect.objectContaining({ name: 'x.visits_by_mode-2026-12-07.xlsx' }),
    ]);
    const list = await admin.get('/reports/x.visits_by_mode/schedules');
    expect((list.body as { items: { lastStatus: string }[] }).items[0]!.lastStatus).toBe('sent');
  });
});

/** POST returning the raw response bytes (XLSX). */
async function adminRaw(p: string, body: object): Promise<Buffer> {
  const { default: request } = await import('supertest');
  const csrf = admin.cookies.get('nexus_csrf')!;
  const res = await request(built.app)
    .post(`/api/v1${p}`)
    .set({
      Cookie: [...admin.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '),
      'X-CSRF-Token': csrf,
      'X-Forwarded-For': admin.ip,
    })
    .send(body)
    .buffer(true)
    .parse((r, done) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => done(null, Buffer.concat(chunks)));
    });
  return res.body as Buffer;
}
