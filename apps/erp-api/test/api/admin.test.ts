// AC (P1-04b): the Access Control & user administration API — permission guards, users (CRUD,
// unlock, sessions, companies, row scope + field masking), roles (CRUD, matrix, fields, clone,
// history), assignments with the last-Super-Admin and self-protection guards, overrides, the
// effective-permissions viewer with reasons, and segregation-of-duties block/warn.
import {
  AdminCatalogResponseSchema,
  EffectivePermissionsResponseSchema,
  HistoryResponseSchema,
  RoleDetailSchema,
  RoleListResponseSchema,
  UsersListResponseSchema,
} from '@nexus/contracts';
import { branches, roles, sodRules, userRoles, users } from '@nexus/db';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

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
let superAdminRoleId: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  const [sa] = await world.owner.db.select().from(roles).where(eq(roles.isSuperAdmin, true));
  superAdminRoleId = sa!.id;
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
  await world.owner.db.delete(sodRules);
  await world.owner.db
    .update(users)
    .set({ status: 'active', failedLoginCount: 0, lockedUntil: null })
    .where(eq(users.id, world.salesId));
});

async function browsers() {
  const { app } = await buildAuthApp(world);
  const admin = new Browser(app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const salma = new Browser(app);
  salma.ip = '203.0.113.8';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  return { app, admin, salma };
}

/** Creates a role with these grants through the API (as admin); returns its id. */
async function role(
  admin: Browser,
  key: string,
  grants: { key: string; scope: string; amountLimit?: string }[],
  fieldAccess: { entity: string; field: string; access: string }[] = [],
) {
  const created = await admin.post('/admin/roles', { key, name: { en: key, bn: key } });
  expect(created.status).toBe(201);
  const id = (created.body as { id: string }).id;
  expect((await admin.put(`/admin/roles/${id}/permissions`, { grants })).status).toBe(200);
  if (fieldAccess.length) {
    expect(
      (await admin.put(`/admin/roles/${id}/field-access`, { rules: fieldAccess })).status,
    ).toBe(204);
  }
  return id;
}

async function assign(admin: Browser, userId: string, roleId: string, companyId: string | null) {
  return admin.post(`/admin/users/${userId}/roles`, { roleId, companyId });
}

describe('guards', () => {
  it('every admin route needs its permission (403 without)', async () => {
    const { salma } = await browsers();
    const id = world.adminId;
    const calls: [string, string, object?][] = [
      ['GET', '/admin/permissions/catalog'],
      ['GET', '/admin/companies'],
      ['GET', '/admin/roles'],
      ['POST', '/admin/roles', { key: 'x_role', name: { en: 'X' } }],
      ['GET', `/admin/roles/${superAdminRoleId}`],
      ['PUT', `/admin/roles/${superAdminRoleId}/permissions`, { grants: [] }],
      ['GET', '/admin/users'],
      ['GET', `/admin/users/${id}`],
      ['PATCH', `/admin/users/${id}`, { fullName: 'X' }],
      ['POST', `/admin/users/${id}/roles`, { roleId: superAdminRoleId, companyId: null }],
      ['PUT', `/admin/users/${id}/overrides/re.unit.read`, { effect: 'deny', reason: 'x' }],
      ['GET', `/admin/users/${id}/effective`],
      ['GET', '/admin/sod-rules'],
    ];
    for (const [method, path, body] of calls) {
      const res =
        method === 'GET'
          ? await salma.get(path)
          : method === 'POST'
            ? await salma.post(path, body)
            : method === 'PUT'
              ? await salma.put(path, body ?? {})
              : await salma.patch(path, body ?? {});
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });
});

describe('catalog', () => {
  it('modules → entity rows (with labels) and resources; vendor-locked keys left out', async () => {
    const { admin } = await browsers();
    const catalog = AdminCatalogResponseSchema.parse(
      (await admin.get('/admin/permissions/catalog')).body,
    );
    const re = catalog.modules.find((m) => m.key === 'real_estate')!;
    expect(re.label.en).toBe('Real estate');
    const unit = re.entities.find((e) => e.key === 're.unit')!;
    expect(unit.label).toEqual({ en: 'units', bn: 'ইউনিট' });
    expect(unit.permissions.map((p) => p.action)).toEqual(['read', 'write', 'block', 'export']);
    expect(re.resources.map((r) => r.key)).toContain('menu.re.units');
    const all = catalog.modules.flatMap((m) => [
      ...m.entities.flatMap((e) => e.permissions),
      ...m.resources,
    ]);
    expect(all.some((p) => p.key.startsWith('system.'))).toBe(false);
    expect(
      catalog.fieldEntities.find((e) => e.key === 'core.user')?.fields.map((f) => f.name),
    ).toContain('email');
  });
});

describe('roles', () => {
  it('create → list → detail → matrix + fields → clone → deactivate → delete, with history', async () => {
    const { admin } = await browsers();
    const id = await role(
      admin,
      'collector',
      [
        { key: 're.collection.create', scope: 'project' },
        { key: 're.collection.cancel', scope: 'company', amountLimit: '50000.00' },
      ],
      [{ entity: 'core.user', field: 'phone', access: 'mask' }],
    );
    const list = RoleListResponseSchema.parse((await admin.get('/admin/roles')).body).items;
    expect(list[0]?.isSuperAdmin).toBe(true); // Super Admin first
    expect(list.find((r) => r.id === id)).toMatchObject({ key: 'collector', usersCount: 0 });

    const detail = RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body);
    expect(detail.grants).toEqual([
      { key: 're.collection.cancel', scope: 'company', amountLimit: '50000.00' },
      { key: 're.collection.create', scope: 'project', amountLimit: null },
    ]);
    expect(detail.fieldAccess).toEqual([{ entity: 'core.user', field: 'phone', access: 'mask' }]);

    const clone = await admin.post(`/admin/roles/${id}/clone`, {
      key: 'collector_two',
      name: { en: 'Collector 2' },
    });
    expect(clone.status).toBe(201);
    const cloned = RoleDetailSchema.parse(
      (await admin.get(`/admin/roles/${(clone.body as { id: string }).id}`)).body,
    );
    expect(cloned.grants).toHaveLength(2);

    expect((await admin.patch(`/admin/roles/${id}`, { active: false })).status).toBe(204);
    expect(RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body).active).toBe(false);
    const history = HistoryResponseSchema.parse(
      (await admin.get(`/admin/roles/${id}/history`)).body,
    );
    expect(history.items.map((h) => h.entity)).toEqual([
      'role',
      'role_field_access',
      'role_permissions',
      'role',
    ]);
    expect(history.items[0]?.actor?.fullName).toBe('System Administrator');

    expect((await admin.delete(`/admin/roles/${id}`)).status).toBe(204);
    expectError(await admin.get(`/admin/roles/${id}`), 404, 'NOT_FOUND');
  });

  it('Super Admin is read-only; bad keys and duplicates are refused', async () => {
    const { admin } = await browsers();
    expectError(
      await admin.put(`/admin/roles/${superAdminRoleId}/permissions`, { grants: [] }),
      409,
      'INVALID_STATE',
    );
    expectError(
      await admin.post('/admin/roles', { key: 'Bad Key', name: { en: 'x' } }),
      400,
      'VALIDATION_FAILED',
    );
    await role(admin, 'dup_role', []);
    expectError(
      await admin.post('/admin/roles', { key: 'dup_role', name: { en: 'x' } }),
      409,
      'DUPLICATE',
    );
  });
});

describe('users', () => {
  it('create with a temporary password → the user must change it at first sign-in', async () => {
    const { app, admin } = await browsers();
    const res = await admin.post('/admin/users', {
      username: 'Karim.Ahmed',
      fullName: 'Karim Ahmed',
      email: 'karim@demo.test',
      password: 'Temp-pass-12345',
      companyIds: [world.companyId],
      defaultCompanyId: world.companyId,
    });
    expect(res.status).toBe(201);
    const karim = new Browser(app);
    karim.ip = '203.0.113.30';
    const login = await karim.login('karim.ahmed', 'Temp-pass-12345');
    expect(login.body).toMatchObject({ mfaRequired: false, mustChangePassword: true });

    expectError(
      await admin.post('/admin/users', {
        username: 'karim.ahmed',
        fullName: 'Copy',
        password: 'Temp-pass-12345',
        companyIds: [world.companyId],
        defaultCompanyId: world.companyId,
      }),
      409,
      'DUPLICATE',
    );
    const weak = await admin.post('/admin/users', {
      username: 'weak.one',
      fullName: 'Weak',
      password: 'short',
      companyIds: [world.companyId],
      defaultCompanyId: world.companyId,
    });
    expect(expectError(weak, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('password');
  });

  it('search, edit, deactivate (ends sessions), unlock, companies, history', async () => {
    const { admin, salma } = await browsers();
    const list = UsersListResponseSchema.parse((await admin.get('/admin/users?q=salma')).body);
    expect(list.data.map((u) => u.username)).toEqual(['salma']);
    expect(list.meta.total).toBe(1);

    expect(
      (await admin.patch(`/admin/users/${world.salesId}`, { phone: '01712345678' })).status,
    ).toBe(204);
    expect(
      (await admin.patch(`/admin/users/${world.salesId}`, { status: 'inactive' })).status,
    ).toBe(204);
    expectError(await salma.get('/auth/me'), 401, 'SESSION_EXPIRED');
    expect((await admin.patch(`/admin/users/${world.salesId}`, { status: 'active' })).status).toBe(
      204,
    );

    await world.owner.db
      .update(users)
      .set({ failedLoginCount: 5, lockedUntil: new Date(world.clock.now.getTime() + 600_000) })
      .where(eq(users.id, world.salesId));
    expect((await admin.get(`/admin/users/${world.salesId}`)).body).toMatchObject({ locked: true });
    expect((await admin.post(`/admin/users/${world.salesId}/unlock`)).status).toBe(204);
    expect((await admin.get(`/admin/users/${world.salesId}`)).body).toMatchObject({
      locked: false,
    });

    const sole = await admin.put(`/admin/users/${world.salesId}/companies`, {
      companies: [{ companyId: world.companyId, isDefault: true }],
    });
    expect(sole.status).toBe(204);
    expectError(
      await admin.put(`/admin/users/${world.salesId}/companies`, {
        companies: [{ companyId: world.companyId, isDefault: false }],
      }),
      400,
      'VALIDATION_FAILED',
    );

    const history = HistoryResponseSchema.parse(
      (await admin.get(`/admin/users/${world.salesId}/history`)).body,
    );
    expect(history.items.length).toBeGreaterThanOrEqual(5);
    expect(JSON.stringify(history.items)).not.toContain('Temp-pass');
  });

  it('revoking sessions signs the user out everywhere', async () => {
    const { admin, salma } = await browsers();
    const res = await admin.post(`/admin/users/${world.salesId}/sessions/revoke`);
    expect(res.status).toBe(200);
    expect((res.body as { revoked: number }).revoked).toBeGreaterThanOrEqual(1);
    expectError(await salma.get('/auth/me'), 401, 'SESSION_EXPIRED');
  });

  it('an administrator can’t deactivate themselves', async () => {
    const { admin } = await browsers();
    expectError(
      await admin.patch(`/admin/users/${world.adminId}`, { status: 'inactive' }),
      409,
      'INVALID_STATE',
    );
  });
});

describe('records and fields: the users list applies scope and field access', () => {
  it('scope own → only me; e-mail masked, phone hidden; others → 404; field writes refused', async () => {
    const { admin, salma } = await browsers();
    await world.owner.db
      .update(users)
      .set({ phone: '01799887766' })
      .where(eq(users.id, world.salesId));
    const viewer = await role(
      admin,
      'self_viewer',
      [
        { key: 'core.user.read', scope: 'own' },
        { key: 'core.user.update', scope: 'own' },
      ],
      [
        { entity: 'core.user', field: 'email', access: 'mask' },
        { entity: 'core.user', field: 'phone', access: 'hidden' },
      ],
    );
    await assign(admin, world.salesId, viewer, null);

    const list = UsersListResponseSchema.parse((await salma.get('/admin/users')).body);
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({
      id: world.salesId,
      username: 'salma',
      email: '***********test',
    });
    expect(list.data[0]).not.toHaveProperty('phone');
    expect(list.fields).toMatchObject({ email: 'mask', phone: 'hidden', username: 'edit' });
    expect(JSON.stringify(list)).not.toContain('01799887766');

    expectError(await salma.get(`/admin/users/${world.adminId}`), 404, 'NOT_FOUND');
    const write = await salma.patch(`/admin/users/${world.salesId}`, { email: 'new@demo.test' });
    expect(expectError(write, 403, 'FIELD_FORBIDDEN').details?.[0]?.path).toBe('email');
    expect(
      (await salma.patch(`/admin/users/${world.salesId}`, { fullName: 'Salma B.' })).status,
    ).toBe(204);
    await world.owner.db
      .update(users)
      .set({ fullName: 'Salma Begum' })
      .where(eq(users.id, world.salesId));
  });

  it('scope company → the people of the current company', async () => {
    const { admin, salma } = await browsers();
    const viewer = await role(admin, 'company_viewer', [
      { key: 'core.user.read', scope: 'company' },
    ]);
    await assign(admin, world.salesId, viewer, null);
    const list = UsersListResponseSchema.parse((await salma.get('/admin/users')).body);
    // Everyone with access to the company (users created by earlier tests included).
    expect(list.data.map((u) => u.username)).toEqual(expect.arrayContaining(['admin', 'salma']));
    expect(list.meta.total).toBe(list.data.length);
  });
});

describe('role assignment, guards, overrides and the effective viewer', () => {
  it('the last active Super Admin can’t be removed, not even by another administrator', async () => {
    const { admin, salma } = await browsers();
    const assigner = await role(admin, 'assigner', [
      { key: 'core.role.assign', scope: 'all' },
      { key: 'core.role.read', scope: 'all' },
    ]);
    await assign(admin, world.salesId, assigner, null);
    const res = await salma.delete(
      `/admin/users/${world.adminId}/roles?roleId=${superAdminRoleId}`,
    );
    expect(expectError(res, 409, 'INVALID_STATE').message).toMatch(/last active Super Admin/);
    // Admins can't remove their own roles either.
    expectError(
      await admin.delete(`/admin/users/${world.adminId}/roles?roleId=${superAdminRoleId}`),
      409,
      'INVALID_STATE',
    );
  });

  it('assign per company / all, list, unassign', async () => {
    const { admin } = await browsers();
    const id = await role(admin, 'units_viewer', [{ key: 're.unit.read', scope: 'company' }]);
    expect((await assign(admin, world.salesId, id, world.companyId)).body).toEqual({
      warnings: [],
    });
    const roleList = await admin.get(`/admin/users/${world.salesId}/roles`);
    expect(roleList.body).toMatchObject({
      items: [
        {
          roleKey: 'units_viewer',
          companyId: world.companyId,
          companyName: 'Demo Developers Ltd.',
        },
      ],
    });
    const gone = await admin.delete(
      `/admin/users/${world.salesId}/roles?roleId=${id}&companyId=${world.companyId}`,
    );
    expect(gone.status).toBe(204);
  });

  it('effective viewer: each key with its role, the allow override reason, and denied keys', async () => {
    const { admin } = await browsers();
    const id = await role(admin, 'sales_exec', [
      { key: 're.unit.read', scope: 'company' },
      { key: 're.unit.block', scope: 'company' },
    ]);
    await assign(admin, world.salesId, id, null);
    await admin.put(`/admin/users/${world.salesId}/overrides/re.unit.block`, {
      effect: 'deny',
      reason: 'Audit in progress',
    });
    await admin.put(`/admin/users/${world.salesId}/overrides/re.sale.read`, {
      effect: 'allow',
      scope: 'own',
      reason: 'Covering for Karim',
    });
    const eff = EffectivePermissionsResponseSchema.parse(
      (await admin.get(`/admin/users/${world.salesId}/effective?companyId=${world.companyId}`))
        .body,
    );
    expect(eff.granted.map((g) => g.key)).toEqual(['re.sale.read', 're.unit.read']);
    expect(eff.granted[1]?.grants[0]).toMatchObject({
      scope: 'company',
      source: { kind: 'role', roleName: { en: 'sales_exec' } },
    });
    expect(eff.granted[0]?.grants[0]).toMatchObject({
      scope: 'own',
      source: { kind: 'override', reason: 'Covering for Karim' },
    });
    expect(eff.denied).toMatchObject([{ key: 're.unit.block', reason: 'Audit in progress' }]);

    const overrides = await admin.get(`/admin/users/${world.salesId}/overrides`);
    expect((overrides.body as { items: unknown[] }).items).toHaveLength(2);
    expect(
      (await admin.delete(`/admin/users/${world.salesId}/overrides/re.unit.block`)).status,
    ).toBe(204);
    expect(
      (await admin.delete(`/admin/users/${world.salesId}/overrides/re.sale.read`)).status,
    ).toBe(204);
    expectError(
      await admin.put(`/admin/users/${world.adminId}/overrides/re.unit.read`, {
        effect: 'deny',
        reason: 'x',
      }),
      409,
      'INVALID_STATE',
    );
    const sa = EffectivePermissionsResponseSchema.parse(
      (await admin.get(`/admin/users/${world.adminId}/effective`)).body,
    );
    expect(sa.isSuperAdmin).toBe(true);
    expect(sa.granted[0]?.grants[0]?.source).toEqual({ kind: 'super_admin' });
  });
});

describe('segregation of duties', () => {
  it('block: a role holding both permissions can’t be saved; 422 BUSINESS_RULE sod_conflict', async () => {
    const { admin } = await browsers();
    const rule = await admin.post('/admin/sod-rules', {
      name: { en: 'Create users vs assign roles' },
      permissionA: 'core.user.create',
      permissionB: 'core.role.assign',
      mode: 'block',
    });
    expect(rule.status).toBe(201);
    // Stored sorted; the reversed pair is the same rule.
    expectError(
      await admin.post('/admin/sod-rules', {
        name: { en: 'Same' },
        permissionA: 'core.role.assign',
        permissionB: 'core.user.create',
        mode: 'warn',
      }),
      409,
      'DUPLICATE',
    );
    const created = await admin.post('/admin/roles', { key: 'too_much', name: { en: 'Too much' } });
    const id = (created.body as { id: string }).id;
    const res = await admin.put(`/admin/roles/${id}/permissions`, {
      grants: [
        { key: 'core.user.create', scope: 'company' },
        { key: 'core.role.assign', scope: 'company' },
      ],
    });
    const error = expectError(res, 422, 'BUSINESS_RULE');
    expect(error.rule).toBe('sod_conflict');
    expect(error.details?.[0]?.message).toContain('core.role.assign + core.user.create');
    expect(RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body).grants).toEqual([]);
  });

  it('block also applies across roles when assigning; warn mode saves and reports', async () => {
    const { admin } = await browsers();
    await admin.post('/admin/sod-rules', {
      name: { en: 'Create vs cancel collections' },
      permissionA: 're.collection.create',
      permissionB: 're.collection.cancel',
      mode: 'block',
    });
    const a = await role(admin, 'collect', [{ key: 're.collection.create', scope: 'company' }]);
    const b = await role(admin, 'cancel', [{ key: 're.collection.cancel', scope: 'company' }]);
    expect((await assign(admin, world.salesId, a, null)).status).toBe(200);
    const blocked = await assign(admin, world.salesId, b, null);
    expect(expectError(blocked, 422, 'BUSINESS_RULE').rule).toBe('sod_conflict');

    const rules = await admin.get('/admin/sod-rules');
    const rule = (rules.body as { items: { id: string }[] }).items[0]!;
    expect((await admin.patch(`/admin/sod-rules/${rule.id}`, { mode: 'warn' })).status).toBe(204);
    const warned = await assign(admin, world.salesId, b, null);
    expect(warned.status).toBe(200);
    expect(warned.body).toMatchObject({
      warnings: [{ permissionA: 're.collection.cancel', permissionB: 're.collection.create' }],
    });
    expect((await admin.patch(`/admin/sod-rules/${rule.id}`, { active: false })).status).toBe(204);
    expect((await admin.delete(`/admin/sod-rules/${rule.id}`)).status).toBe(204);
  });
});

describe('companies', () => {
  it('lists the companies for the selectors', async () => {
    const { admin } = await browsers();
    const res = await admin.get('/admin/companies');
    const [branch] = await world.owner.db.select().from(branches);
    expect(res.body).toEqual({
      items: [
        {
          id: world.companyId,
          code: 'DEMO',
          name: 'Demo Developers Ltd.',
          branches: [{ id: branch!.id, code: branch!.code, name: branch!.name }],
        },
      ],
    });
  });
});
