// Setup (P9-10): the company profile (prints read it) and the setup checklist computed from data
// — steps turn done as the client configures, steps are only for users who can open their screen.
import { CompanyProfileSchema, SetupChecklistResponseSchema } from '@nexus/contracts';
import { auditLog, roles, userRoles } from '@nexus/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formatAddress } from '../../src/setup/service.js';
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

async function checklist() {
  const res = await admin.get('/setup/checklist');
  expect(res.status).toBe(200);
  const body = SetupChecklistResponseSchema.parse(res.body);
  return { ...body, step: (k: string) => body.steps.find((s) => s.key === k) };
}

describe('setup checklist and company profile (P9-10)', () => {
  it('starts with what a fresh install lacks', async () => {
    const c = await checklist();
    expect(c.step('company')).toMatchObject({ done: false, href: '/admin/company' });
    // Salma is active, in the company, without a role.
    expect(c.step('users')).toMatchObject({ done: true, count: 1 });
    expect(c.step('roles')).toMatchObject({ done: false, count: 1 });
    expect(c.step('books')).toMatchObject({ done: false, count: 0, group: 'accounting' });
    expect(c.step('projects')).toMatchObject({ done: false, group: 'sales' });
    expect(c.step('number_series')?.done).toBe(false);
    expect(c.step('number_series')?.count).toBeGreaterThan(0);
    expect(c.step('sms')).toMatchObject({ optional: true, done: false });
    expect(c.total).toBe(c.steps.filter((s) => !s.optional).length);
    expect(c.done).toBe(c.steps.filter((s) => !s.optional && s.done).length);
  });

  it('saves the company profile (validated, versioned, audited) and the step turns done', async () => {
    const before = CompanyProfileSchema.parse((await admin.get('/admin/company')).body);
    expect(before.address).toBeNull();
    const bad = await admin.put('/admin/company', {
      name: before.name,
      bin: 'BIN-ABC',
      version: before.version,
    });
    expectError(bad, 400, 'VALIDATION_FAILED');

    const body = {
      name: before.name,
      legalName: 'Demo Developers Limited',
      bin: '000123456-0101',
      tin: '123456789012',
      tradeLicense: 'TRAD/DNCC/012345/2026',
      address: {
        line1: 'House 12, Road 5',
        line2: 'Dhanmondi',
        city: 'Dhaka',
        postcode: '1209',
        phone: '+8801711000000',
        email: 'info@demo.test',
      },
      version: before.version,
    };
    const saved = await admin.put('/admin/company', body);
    expect(saved.status).toBe(200);
    const profile = CompanyProfileSchema.parse(saved.body);
    expect(profile).toMatchObject({
      legalName: 'Demo Developers Limited',
      version: before.version + 1,
    });
    expect(profile.address?.city).toBe('Dhaka');
    // A stale version is refused.
    expectError(await admin.put('/admin/company', body), 409, 'VERSION_CONFLICT');
    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entity, 'core.company'), eq(auditLog.action, 'settings_change')));
    expect(audit?.after).toMatchObject({ bin: '000123456-0101' });

    expect((await checklist()).step('company')?.done).toBe(true);
    expect(formatAddress(profile.address)).toBe('House 12, Road 5, Dhanmondi, Dhaka 1209');
  });

  it('roles turn done once every working user holds a role', async () => {
    const [role] = await world.owner.db
      .insert(roles)
      .values({ tenantId: world.tenantId, key: 'sales_executive', name: { en: 'Sales' } })
      .returning();
    await world.owner.db.insert(userRoles).values({
      tenantId: world.tenantId,
      userId: world.salesId,
      roleId: role!.id,
      companyId: null,
    });
    expect((await checklist()).step('roles')).toMatchObject({ done: true, count: 0 });
  });

  it('is only for users with the menu key; steps follow their screens', async () => {
    expectError(await salma.get('/setup/checklist'), 403, 'FORBIDDEN');
    expectError(await salma.get('/admin/company'), 403, 'FORBIDDEN');
  });
});
