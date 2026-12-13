// P1-06 viewer API: GET /admin/audit-log (filters, cursor paging across ties, scope by the
// caller's core.audit.read data scope) and GET /admin/audit-log/:id.
import { AuditLogResponseSchema } from '@nexus/contracts';
import { auditLog, roles, userRoles, users } from '@nexus/db';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { decodeCursor, encodeCursor } from '../../src/admin/audit.js';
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
const ENTITY = 'test.thing';
const OTHER_COMPANY = '0190f5a2-0000-7000-8000-00000000c0c0';
const WINDOW = 'from=2026-11-01T00:00:00Z&to=2026-11-30T23:59:59Z';

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  const at = (d: number, h = 0) => new Date(Date.UTC(2026, 10, d, h));
  // Five rows in November: two share the same instant (the cursor must break the tie by id).
  await world.owner.db.insert(auditLog).values([
    {
      tenantId: world.tenantId,
      companyId: world.companyId,
      userId: world.adminId,
      action: 'create',
      entity: ENTITY,
      recordId: 'r1',
      at: at(1),
      after: { a: 1 },
    },
    {
      tenantId: world.tenantId,
      companyId: world.companyId,
      userId: world.salesId,
      action: 'update',
      entity: ENTITY,
      recordId: 'r1',
      at: at(5),
      diff: { a: { from: 1, to: 2 } },
    },
    {
      tenantId: world.tenantId,
      companyId: world.companyId,
      userId: world.salesId,
      action: 'update',
      entity: ENTITY,
      recordId: 'r2',
      at: at(10),
    },
    {
      tenantId: world.tenantId,
      companyId: world.companyId,
      userId: world.adminId,
      action: 'delete',
      entity: ENTITY,
      recordId: 'r2',
      at: at(10),
    },
    {
      tenantId: world.tenantId,
      companyId: null,
      userId: world.salesId,
      action: 'export',
      entity: ENTITY,
      recordId: 'r3',
      at: at(20),
    },
    // Another company, and another month (outside the window).
    {
      tenantId: world.tenantId,
      companyId: OTHER_COMPANY,
      userId: world.adminId,
      action: 'create',
      entity: ENTITY,
      recordId: 'x1',
      at: at(15),
    },
    {
      tenantId: world.tenantId,
      companyId: world.companyId,
      userId: world.adminId,
      action: 'create',
      entity: ENTITY,
      recordId: 'old',
      at: new Date(Date.UTC(2026, 8, 1)),
    },
  ]);
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  const custom = world.owner.db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.isSystem, false));
  await world.owner.db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await world.owner.db.delete(roles).where(eq(roles.isSystem, false));
});

async function signIn(who: { username: string; password: string }, ip: string) {
  const { app } = await buildAuthApp(world);
  const b = new Browser(app);
  b.ip = ip;
  expect((await b.login(who.username, who.password)).status).toBe(200);
  return b;
}

const list = async (b: Browser, query: string) => {
  const res = await b.get(`/admin/audit-log?entity=${ENTITY}&${query}`);
  expect(res.status).toBe(200);
  return AuditLogResponseSchema.parse(res.body);
};

/** Gives Salma `core.audit.read` with this scope (through the admin API). */
async function giveSalmaAudit(admin: Browser, scope: 'own' | 'company' | 'all') {
  const created = await admin.post('/admin/roles', {
    key: `auditor_${scope}`,
    name: { en: 'Auditor' },
  });
  const id = (created.body as { id: string }).id;
  expect(
    (
      await admin.put(`/admin/roles/${id}/permissions`, {
        grants: [{ key: 'core.audit.read', scope }],
      })
    ).status,
  ).toBe(200);
  expect(
    (await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: id, companyId: null }))
      .status,
  ).toBe(200);
}

describe('GET /admin/audit-log', () => {
  it('needs core.audit.read', async () => {
    const salma = await signIn(SALES, '203.0.113.8');
    expectError(await salma.get('/admin/audit-log'), 403, 'FORBIDDEN');
  });

  it('lists the window newest first, with names', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const page = await list(admin, WINDOW);
    expect(page.data.map((e) => e.recordId)).toEqual(['r3', 'x1', 'r2', 'r2', 'r1', 'r1']);
    expect(page.meta.nextCursor).toBeNull();
    const r1 = page.data.find((e) => e.action === 'update' && e.recordId === 'r1');
    expect(r1).toMatchObject({
      user: { id: world.salesId, fullName: 'Salma Begum' },
      company: { id: world.companyId, name: 'Demo Developers Ltd.' },
      diff: { a: { from: 1, to: 2 } },
    });
    expect(page.data.find((e) => e.recordId === 'r3')?.company).toBeNull();
  });

  it('pages with a cursor: no gap or overlap, ties broken by id', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await list(
        admin,
        `${WINDOW}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
      );
      seen.push(...page.data.map((e) => `${e.id}`));
      cursor = page.meta.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    const all = (await list(admin, WINDOW)).data.map((e) => `${e.id}`);
    expect(seen).toEqual(all);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it('filters by action, record, user and company; the default window is 30 days', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const ids = async (q: string) =>
      (await list(admin, `${WINDOW}&${q}`)).data.map((e) => e.recordId);
    expect(await ids('action=create&action=delete')).toEqual(['x1', 'r2', 'r1']);
    expect(await ids('action=update,export')).toEqual(['r3', 'r2', 'r1']);
    expect(await ids('recordId=r1')).toEqual(['r1', 'r1']);
    expect(await ids(`userId=${world.salesId}`)).toEqual(['r3', 'r2', 'r1']);
    expect(await ids(`companyId=${OTHER_COMPANY}`)).toEqual(['x1']);
    // The world clock is 2026-12-02: the last 30 days start on Nov 2.
    expect((await list(admin, '')).data.map((e) => e.recordId)).toEqual([
      'r3',
      'x1',
      'r2',
      'r2',
      'r1',
    ]);
    expect((await list(admin, 'from=2026-09-01T00:00:00Z&recordId=old')).data).toHaveLength(1);
  });

  it('rejects a bad cursor, an unknown action and an inverted window', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    expectError(await admin.get('/admin/audit-log?cursor=nonsense'), 400, 'VALIDATION_FAILED');
    expectError(await admin.get('/admin/audit-log?action=hack'), 400, 'VALIDATION_FAILED');
    expectError(
      await admin.get('/admin/audit-log?from=2026-11-30T00:00:00Z&to=2026-11-01T00:00:00Z'),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await admin.get('/admin/audit-log?limit=500'), 400, 'VALIDATION_FAILED');
  });

  it('scope own: only what the caller did', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    await giveSalmaAudit(admin, 'own');
    const salma = await signIn(SALES, '203.0.113.8');
    const page = await list(salma, WINDOW);
    expect(page.data.map((e) => e.recordId)).toEqual(['r3', 'r2', 'r1']);
    expect(page.data.every((e) => e.user?.id === world.salesId)).toBe(true);
    // An admin's row is outside her scope: 404, not 403.
    const adminRow = (await list(admin, `${WINDOW}&action=delete`)).data[0]!;
    expectError(await salma.get(`/admin/audit-log/${adminRow.id}`), 404, 'NOT_FOUND');
  });

  it('scope company: the current company only; company-less rows need "all"', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    await giveSalmaAudit(admin, 'company');
    const salma = await signIn(SALES, '203.0.113.8');
    expect((await list(salma, WINDOW)).data.map((e) => e.recordId)).toEqual([
      'r2',
      'r2',
      'r1',
      'r1',
    ]);
  });
});

describe('GET /admin/audit-log/:id', () => {
  it('returns one entry; unknown → 404', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const first = (await list(admin, `${WINDOW}&recordId=r3`)).data[0]!;
    const res = await admin.get(`/admin/audit-log/${first.id}`);
    expect(res.body).toEqual(first);
    expectError(await admin.get('/admin/audit-log/999999999'), 404, 'NOT_FOUND');
  });
});

describe('cursor', () => {
  it('round-trips and refuses garbage', () => {
    const c = encodeCursor('2026-11-10 00:00:00.123456+00', 42);
    expect(decodeCursor(c)).toEqual({ at: '2026-11-10 00:00:00.123456+00', id: 42 });
    for (const bad of ['', 'x', Buffer.from('nope|abc').toString('base64url')]) {
      expect(() => decodeCursor(bad)).toThrow(
        expect.objectContaining({ code: 'VALIDATION_FAILED' }),
      );
    }
  });
});
