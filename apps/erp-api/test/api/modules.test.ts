// Module loader in the runtime (P2-03 AC): a deselected HRM has no tables, routes, menus,
// permissions or reports; a feature disabled after it had data turns read-only and the data
// stays intact.
import { createDb, runMigrations, seedInstance } from '@nexus/db';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  startTestDatabase,
  type TestDatabase,
} from '../../../../packages/db/test/support/postgres.js';
import { createApp } from '../../src/app.js';
import { Readiness } from '../../src/health.js';
import { createLogger } from '../../src/logger.js';
import { devLicense, loadModules, migrationModules } from '../../src/modules/registry.js';
import { expectError } from '../support/app.js';

const WITHOUT_HR = (() => {
  const all = devLicense();
  return {
    modules: all.modules.filter((m) => m !== 'hr_payroll'),
    features: all.features.filter((f) => !f.startsWith('hr_payroll.')),
  };
})();

function appFor(license: Parameters<typeof loadModules>[0]) {
  return createApp({
    logger: createLogger({ logLevel: 'silent', nodeEnv: 'test' }),
    readiness: new Readiness(),
    modules: loadModules(license),
  });
}

const tableExists = async (url: string, table: string) => {
  const db = createDb({ connectionString: url });
  try {
    const result = await db.db.execute<{ t: string | null }>(
      sql`select to_regclass(${`public.${table}`})::text as t`,
    );
    return result.rows[0]?.t !== null;
  } finally {
    await db.close();
  }
};

let pg: TestDatabase;

beforeAll(async () => {
  pg = await startTestDatabase();
});

afterAll(async () => {
  await pg?.stop();
});

describe('deselected HRM', () => {
  it('creates no HR tables', async () => {
    const applied = await runMigrations({
      connectionString: pg.ownerUrl,
      modules: migrationModules(loadModules(WITHOUT_HR)),
    });
    expect(applied).not.toContain('hr_payroll');
    expect(await tableExists(pg.ownerUrl, 'hr_employees')).toBe(false);
    // Runs every selected module's migrations in the test body: give it the migration (hook) budget.
  }, 180_000);

  it('answers 402 MODULE_NOT_LICENSED on its routes', async () => {
    const app = appFor(WITHOUT_HR);
    expectError(await request(app).get('/api/v1/hr/employees'), 402, 'MODULE_NOT_LICENSED');
    expectError(await request(app).post('/api/v1/hr/payroll/runs'), 402, 'MODULE_NOT_LICENSED');
  });

  it('has no menus, permissions, reports or entities', () => {
    const set = loadModules(WITHOUT_HR);
    const catalog = set.catalog();
    expect(catalog.entries.some((e) => e.key.startsWith('hr.'))).toBe(false);
    expect(catalog.entries.some((e) => e.key.startsWith('menu.hr.'))).toBe(false);
    const md = set.baseMetadata();
    expect(md.menu.groups.some((g) => g.key === 'hr')).toBe(false);
    expect(md.reports.some((r) => r.key.startsWith('hr.'))).toBe(false);
    expect(md.entities.some((e) => e.module === 'hr_payroll')).toBe(false);
  });
});

describe('enabling HRM later, then disabling attendance with data', () => {
  it('migrates HR when enabled; attendance turns read-only with its data intact', async () => {
    // Enable later: the next migrate run creates the module's tables.
    const applied = await runMigrations({
      connectionString: pg.ownerUrl,
      modules: migrationModules(loadModules()),
    });
    expect(applied).toContain('hr_payroll');
    expect(await tableExists(pg.ownerUrl, 'hr_attendance')).toBe(true);

    // Data recorded while attendance was on.
    const owner = createDb({ connectionString: pg.ownerUrl });
    try {
      const seeded = await seedInstance(
        owner.db,
        {
          tenant: { code: 'demo', name: 'Demo' },
          company: { code: 'DEMO', name: 'Demo Ltd.' },
          admin: { username: 'admin', fullName: 'Admin', password: 'Temp-admin-pass-1' },
        },
        { hashPassword: () => Promise.resolve('x') },
      );
      const scope = sql`${seeded.tenantId}::uuid, ${seeded.companyId}::uuid`;
      await owner.db.execute(sql`
        with e as (
          insert into hr_employees (id, tenant_id, company_id, code, full_name, joining_date)
          values (gen_random_uuid(), ${scope}, 'E-1', 'Karim', '2026-01-01') returning id)
        insert into hr_attendance (id, tenant_id, company_id, employee_id, work_date, status)
        select gen_random_uuid(), ${scope}, e.id, '2026-12-01', 'present' from e`);

      const license = {
        ...devLicense(),
        features: devLicense().features.filter((f) => f !== 'hr_payroll.attendance'),
        dataModes: { 'hr_payroll.attendance': 'readonly' as const },
      };
      const set = loadModules(license);
      expect(set.featureMode('hr_payroll.attendance')).toBe('readonly');
      // Still migrated (tables kept), data intact.
      await runMigrations({ connectionString: pg.ownerUrl, modules: migrationModules(set) });
      const rows = await owner.db.execute<{ n: number }>(
        sql`select count(*)::int as n from hr_attendance`,
      );
      expect(rows.rows[0]?.n).toBe(1);
      // Read, export, print stay; nothing new.
      const catalog = set.catalog();
      expect(catalog.has('hr.attendance.read')).toBe(true);
      expect(catalog.has('hr.attendance.export')).toBe(true);
      expect(catalog.has('hr.attendance.create')).toBe(false);
      expect(catalog.has('menu.hr.attendance')).toBe(true); // the data stays reachable
      // Writes to its routes are refused; reads pass the guard (404: no such route yet).
      const app = appFor(license);
      expectError(await request(app).post('/api/v1/hr/attendance/import'), 402, 'LICENSE_READONLY');
      expectError(await request(app).get('/api/v1/hr/attendance'), 404, 'NOT_FOUND');
    } finally {
      await owner.close();
    }
  });
});
