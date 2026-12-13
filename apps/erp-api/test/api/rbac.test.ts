// AC (P1-04): permissions from the database through the evaluator — /auth/me per company,
// requirePermission, team/branch/project data, admin-service guardrails + audit, and cache
// invalidation across two API instances on a real Valkey (pub/sub).
import { MeResponseSchema } from '@nexus/contracts';
import { hashPassword, scopeFilter } from '@nexus/core-auth';
import {
  auditLog,
  companies,
  rolePermissions,
  roles,
  userCompanyAccess,
  userRoles,
  users,
  withTenant,
} from '@nexus/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Redis } from 'ioredis';
import pino from 'pino';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { RbacAdminService } from '../../src/rbac/admin-service.js';
import { ValkeyPermissionCache } from '../../src/rbac/cache.js';
import { createCatalog, MODULE_MANIFESTS } from '../../src/rbac/catalog.js';
import { requirePermission } from '../../src/rbac/http.js';
import { PermissionService } from '../../src/rbac/permission-service.js';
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
let companyB: string;
const silent = pino({ level: 'silent' });

beforeAll(async () => {
  world = await startAuthWorld();
  const [b] = await world.owner.db
    .insert(companies)
    .values({ tenantId: world.tenantId, code: 'BETA', name: 'Beta Properties Ltd.' })
    .returning({ id: companies.id });
  companyB = b!.id;
  await world.owner.db.insert(userCompanyAccess).values({
    tenantId: world.tenantId,
    userId: world.salesId,
    companyId: companyB,
    isDefault: false,
  });
  // The seeded admin must change the password first; clear that for these tests.
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
});

afterAll(async () => {
  await world?.close();
});

/** Removes every role Salma holds and every custom role, between tests. */
beforeEach(async () => {
  const custom = world.owner.db
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.isSystem, false));
  await world.owner.db.delete(userRoles).where(eq(userRoles.userId, world.salesId));
  await world.owner.db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await world.owner.db.delete(roles).where(eq(roles.isSystem, false));
});

const actor = () => ({ tenantId: world.tenantId, userId: world.adminId });

async function setup() {
  const built = await buildAuthApp(world, {
    registerRoutes: (router) => {
      router.get('/guarded/units', requirePermission('re.unit.read'), (_req, res) => {
        res.json({ ok: true });
      });
      router.post(
        '/guarded/approve',
        requirePermission('re.booking.approve', (req) => ({
          amount: String((req.body as { amount: string }).amount),
        })),
        (_req, res) => {
          res.json({ ok: true });
        },
      );
    },
  });
  const admin = new RbacAdminService(world.app.db, built.permissions, () => world.clock.now);
  const salma = new Browser(built.app);
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  return { ...built, admin, salma };
}

async function me(browser: Browser, companyId?: string) {
  const res = await browser.get('/auth/me', companyId ? { 'X-Company-Id': companyId } : {});
  expect(res.status).toBe(200);
  return MeResponseSchema.parse(res.body);
}

async function roleWith(
  admin: RbacAdminService,
  key: string,
  grants: Parameters<RbacAdminService['setRolePermissions']>[2],
) {
  const id = await admin.createRole(actor(), { key, name: { en: key } });
  await admin.setRolePermissions(actor(), id, grants);
  return id;
}

describe('catalog from the module manifests', () => {
  it('every shipped manifest is valid and contributes its documented keys', () => {
    const catalog = createCatalog();
    expect(MODULE_MANIFESTS.map((m) => m.key)).toEqual([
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
    for (const key of [
      'core.role.assign',
      'acc.voucher.post',
      'acc.period.lock',
      're.collection.allocate',
      're.lease.create',
      'gh.task.fund',
      'gh.portal.pay',
      'inv.stock.read',
      'menu.inv.items',
      'menu.re.units',
      'menu.home.dashboard',
    ]) {
      expect(catalog.has(key), key).toBe(true);
    }
    expect(catalog.get('gh.portal.pay')?.portal).toBe(true);
    expect(catalog.get('acc.voucher.post')).toMatchObject({ risk: 'high', supportsLimit: true });
    expect(catalog.get('system.package.apply')?.vendorLocked).toBe(true);
    expect(catalog.get('re.lease.read')?.feature).toBe('real_estate.rental');
    for (const entry of catalog.entries) expect(entry.label.bn, entry.key).toBeTruthy();
  });
});

describe('/auth/me and requirePermission', () => {
  it('super admin: every grantable key; a user without roles: none', async () => {
    const { app, salma } = await setup();
    const admin = new Browser(app);
    expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
    const adminMe = await me(admin);
    const grantable = createCatalog().entries.filter((e) => !e.vendorLocked);
    expect(adminMe.permissions).toHaveLength(grantable.length);
    expect(adminMe.permissions).not.toContain('system.package.apply');
    expect((await me(salma)).permissions).toEqual([]);
  });

  it('a role assigned in company A applies in A only (X-Company-Id)', async () => {
    const { admin, salma } = await setup();
    const roleId = await roleWith(admin, 'sales_exec', [
      { key: 're.unit.read', scope: 'company' },
      { key: 'menu.re.units', scope: 'all' },
    ]);
    await admin.assignRole(actor(), world.salesId, roleId, world.companyId);

    expect((await me(salma, world.companyId)).permissions).toEqual([
      'menu.re.units',
      're.unit.read',
    ]);
    expect((await me(salma)).permissions).toEqual(['menu.re.units', 're.unit.read']); // default A
    expect((await me(salma, companyB)).permissions).toEqual([]);

    expect((await salma.get('/guarded/units', { 'X-Company-Id': world.companyId })).status).toBe(
      200,
    );
    expectError(await salma.get('/guarded/units', { 'X-Company-Id': companyB }), 403, 'FORBIDDEN');
  });

  it('a role with no company applies in every company', async () => {
    const { admin, salma } = await setup();
    const roleId = await roleWith(admin, 'viewer', [{ key: 're.unit.read', scope: 'company' }]);
    await admin.assignRole(actor(), world.salesId, roleId, null);
    expect((await me(salma, companyB)).permissions).toEqual(['re.unit.read']);
  });

  it('amount limits apply in requirePermission; the edge is allowed', async () => {
    const { admin, salma } = await setup();
    const roleId = await roleWith(admin, 'approver', [
      { key: 're.booking.approve', scope: 'company', amountLimit: '200000.00' },
    ]);
    await admin.assignRole(actor(), world.salesId, roleId, null);
    expect((await salma.post('/guarded/approve', { amount: '200000.00' })).status).toBe(200);
    expectError(await salma.post('/guarded/approve', { amount: '200000.01' }), 403, 'FORBIDDEN');
  });

  it('a deny override beats the role', async () => {
    const { admin, salma } = await setup();
    const roleId = await roleWith(admin, 'viewer', [{ key: 're.unit.read', scope: 'company' }]);
    await admin.assignRole(actor(), world.salesId, roleId, null);
    await admin.setOverride(actor(), world.salesId, {
      key: 're.unit.read',
      effect: 'deny',
      reason: 'Audit in progress',
    });
    expect((await me(salma)).permissions).toEqual([]);
    await admin.removeOverride(actor(), world.salesId, 're.unit.read');
    expect((await me(salma)).permissions).toEqual(['re.unit.read']);
  });

  it('a delegation of roles applies during its dates', async () => {
    const { admin, salma } = await setup();
    const roleId = await roleWith(admin, 'manager', [{ key: 're.unit.block', scope: 'company' }]);
    await admin.assignRole(actor(), world.adminId, roleId, null);
    const today = '2026-12-02'; // the world clock: 2026-12-02T04:00Z = 10:00 in Dhaka
    const { id } = await admin.createDelegation(actor(), {
      fromUserId: world.adminId,
      toUserId: world.salesId,
      kind: 'roles',
      roleIds: [roleId],
      startsOn: today,
      endsOn: today,
      reason: 'Leave cover',
    });
    expect((await me(salma)).permissions).toContain('re.unit.block');
    // The delegate gets the role's permissions, never the delegator's super admin.
    expect((await me(salma)).permissions).toEqual(['re.unit.block']);
    await admin.revokeDelegation(actor(), id!);
    expect((await me(salma)).permissions).toEqual([]);
  });

  it('team, branch and project data reach the scope filter', async () => {
    const { admin, permissions } = await setup();
    const hash = await hashPassword('Team-pass-1234');
    const [u1] = await world.owner.db
      .insert(users)
      .values({
        tenantId: world.tenantId,
        username: 'team.one',
        fullName: 'Team One',
        passwordHash: hash,
        managerUserId: world.salesId,
      })
      .returning({ id: users.id });
    const [u2] = await world.owner.db
      .insert(users)
      .values({
        tenantId: world.tenantId,
        username: 'team.two',
        fullName: 'Team Two',
        passwordHash: hash,
        managerUserId: u1!.id,
      })
      .returning({ id: users.id });
    const project = '0190f5a2-0000-7000-8000-00000000ab01';
    await admin.setDataAssignments(actor(), world.salesId, 'project', [project]);
    const roleId = await roleWith(admin, 'field', [
      { key: 're.sale.read', scope: 'team' },
      { key: 're.collection.read', scope: 'project' },
    ]);
    await admin.assignRole(actor(), world.salesId, roleId, null);

    const eff = await permissions.forUser(world.tenantId, world.salesId, world.companyId);
    const team = scopeFilter(eff, 're.sale.read');
    expect(team.kind === 'any' && team.terms[0]).toEqual({
      kind: 'team',
      userIds: expect.arrayContaining([world.salesId, u1!.id, u2!.id]) as string[],
    });
    expect(scopeFilter(eff, 're.collection.read')).toEqual({
      kind: 'any',
      terms: [{ kind: 'project', projectIds: [project] }],
    });
    await world.owner.db.delete(users).where(eq(users.id, u2!.id));
    await world.owner.db.delete(users).where(eq(users.id, u1!.id));
  });
});

describe('admin service guardrails and audit', () => {
  it('Super Admin (a system role) cannot be edited, deleted or cloned', async () => {
    const { admin } = await setup();
    const [sa] = await world.owner.db.select().from(roles).where(eq(roles.isSuperAdmin, true));
    await expect(admin.setRolePermissions(actor(), sa!.id, [])).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    await expect(admin.deleteRole(actor(), sa!.id)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    await expect(
      admin.cloneRole(actor(), sa!.id, { key: 'sa_copy', name: { en: 'Copy' } }),
    ).rejects.toMatchObject({ code: 'INVALID_STATE' });
  });

  it('the last active Super Admin cannot be removed', async () => {
    const { admin } = await setup();
    const [sa] = await world.owner.db.select().from(roles).where(eq(roles.isSuperAdmin, true));
    await expect(admin.unassignRole(actor(), world.adminId, sa!.id, null)).rejects.toMatchObject({
      code: 'INVALID_STATE',
    });
    // With a second super admin it works (then restore).
    await admin.assignRole(actor(), world.salesId, sa!.id, null);
    await admin.unassignRole(actor(), world.salesId, sa!.id, null);
  });

  it('vendor-locked, unknown, scope/portal mismatch and limits on unlimited keys are refused', async () => {
    const { admin } = await setup();
    const id = await admin.createRole(actor(), { key: 'checks', name: { en: 'Checks' } });
    const refuse = (grants: Parameters<RbacAdminService['setRolePermissions']>[2]) =>
      expect(admin.setRolePermissions(actor(), id, grants)).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
    await refuse([{ key: 'system.package.apply', scope: 'all' }]);
    await refuse([{ key: 'hr.payroll.run', scope: 'all' }]);
    await refuse([{ key: 're.unit.read', scope: 'self' }]);
    await refuse([{ key: 'gh.portal.pay', scope: 'company' }]);
    await refuse([{ key: 're.unit.read', scope: 'company', amountLimit: '10.00' }]);
    await refuse([{ key: 'acc.voucher.post', scope: 'company', amountLimit: '1.234' }]);
    await refuse([
      { key: 're.unit.read', scope: 'company' },
      { key: 're.unit.read', scope: 'all' },
    ]);
  });

  it('a role in use cannot be deleted; an unused one is soft-deleted', async () => {
    const { admin } = await setup();
    const id = await roleWith(admin, 'temp', [{ key: 're.unit.read', scope: 'company' }]);
    await admin.assignRole(actor(), world.salesId, id, null);
    await expect(admin.deleteRole(actor(), id)).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await admin.unassignRole(actor(), world.salesId, id, null);
    await admin.deleteRole(actor(), id);
    const [row] = await world.owner.db.select().from(roles).where(eq(roles.id, id));
    expect(row?.deletedAt).not.toBeNull();
  });

  it('clone copies permissions; every write is audited as rbac_change with before/after', async () => {
    const { admin } = await setup();
    const source = await roleWith(admin, 'source', [
      { key: 're.unit.read', scope: 'project' },
      { key: 'acc.voucher.post', scope: 'company', amountLimit: '5000.00' },
    ]);
    const copy = await admin.cloneRole(actor(), source, { key: 'copy', name: { en: 'Copy' } });
    const copied = await world.owner.db
      .select({
        key: rolePermissions.permissionKey,
        scope: rolePermissions.scope,
        limit: rolePermissions.amountLimit,
      })
      .from(rolePermissions)
      .where(eq(rolePermissions.roleId, copy));
    expect(copied).toEqual(
      expect.arrayContaining([
        { key: 're.unit.read', scope: 'project', limit: null },
        { key: 'acc.voucher.post', scope: 'company', limit: '5000.00' },
      ]),
    );
    const rows = await withTenant({ db: world.owner.db, tenantId: world.tenantId }, (tx) =>
      tx
        .select({ action: auditLog.action, entity: auditLog.entity, after: auditLog.after })
        .from(auditLog)
        .where(and(eq(auditLog.action, 'rbac_change'), eq(auditLog.userId, world.adminId)))
        .orderBy(desc(auditLog.id))
        .limit(3),
    );
    expect(rows.map((r) => r.entity)).toEqual(['role', 'role_permissions', 'role']);
    expect(rows[1]?.after).toEqual([
      { key: 're.unit.read', scope: 'project' },
      { key: 'acc.voucher.post', scope: 'company', amountLimit: '5000.00' },
    ]);
  });
});

describe('cache invalidation across API instances (real Valkey, pub/sub)', () => {
  let valkey: StartedTestContainer;
  const clients: Redis[] = [];
  const caches: ValkeyPermissionCache[] = [];

  beforeAll(async () => {
    valkey = await new GenericContainer('valkey/valkey:8.1')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start();
  });

  afterAll(async () => {
    for (const c of caches) await c.close();
    for (const c of clients) c.disconnect();
    await valkey?.stop();
  });

  async function instance() {
    const host = valkey.getHost() === 'localhost' ? '127.0.0.1' : valkey.getHost();
    const redis = new Redis({ host, port: valkey.getMappedPort(6379) });
    clients.push(redis);
    const cache = await ValkeyPermissionCache.create(redis, silent, () =>
      world.clock.now.getTime(),
    );
    caches.push(cache);
    return new PermissionService({
      db: world.app.db,
      catalog: createCatalog(),
      cache,
      now: () => world.clock.now,
    });
  }

  it('a change made through one instance reaches the other on its next request', async () => {
    const one = await instance();
    const two = await instance();
    const admin = new RbacAdminService(world.app.db, one, () => world.clock.now);
    const roleId = await admin.createRole(actor(), { key: 'cached', name: { en: 'Cached' } });
    await admin.setRolePermissions(actor(), roleId, [{ key: 're.unit.read', scope: 'company' }]);
    await admin.assignRole(actor(), world.salesId, roleId, null);

    const keys = async (svc: PermissionService) =>
      Object.keys((await svc.forUser(world.tenantId, world.salesId, world.companyId)).grants);
    expect(await keys(two)).toEqual(['re.unit.read']);

    // Proof the cache is in use: a change that bypasses the service is NOT seen yet…
    await world.owner.db.insert(rolePermissions).values({
      tenantId: world.tenantId,
      roleId,
      permissionKey: 're.unit.block',
      scope: 'company',
    });
    expect(await keys(two)).toEqual(['re.unit.read']);

    // …and a change through the admin service (instance one) invalidates instance two.
    await admin.setRolePermissions(actor(), roleId, [
      { key: 're.unit.read', scope: 'company' },
      { key: 're.sale.read', scope: 'own' },
    ]);
    await vi.waitFor(async () =>
      expect((await keys(two)).sort()).toEqual(['re.sale.read', 're.unit.read']),
    );
  });

  it('with Valkey unreachable, permissions are still computed correctly (no cache)', async () => {
    const dead = new Redis({
      host: '127.0.0.1',
      port: 1,
      lazyConnect: true,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    clients.push(dead);
    const cache = await ValkeyPermissionCache.create(dead, silent);
    caches.push(cache);
    const service = new PermissionService({
      db: world.app.db,
      catalog: createCatalog(),
      cache,
      now: () => world.clock.now,
    });
    const admin = new RbacAdminService(world.app.db, service, () => world.clock.now);
    const roleId = await roleWith(admin, 'offline', [{ key: 're.unit.read', scope: 'company' }]);
    await admin.assignRole(actor(), world.salesId, roleId, null);
    const eff = await service.forUser(world.tenantId, world.salesId, world.companyId);
    expect(Object.keys(eff.grants)).toEqual(['re.unit.read']);
  });
});
