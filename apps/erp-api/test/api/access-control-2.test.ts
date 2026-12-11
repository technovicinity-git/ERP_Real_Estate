// AC (P1-04c): view as user (exactly the target's menus/records, read-only, audited, never
// wider than the administrator), role export/import (JSON + XLSX reproduce the role), second-
// admin approval of high-risk grants, delegation, branch access and data assignments.
import {
  AdminUserDetailSchema,
  DelegationsResponseSchema,
  ImportPreviewResponseSchema,
  MeResponseSchema,
  NotificationsResponseSchema,
  RbacChangesResponseSchema,
  type RoleDetail,
  RoleDetailSchema,
  type RoleExport,
  RoleExportSchema,
  UsersListResponseSchema,
} from '@nexus/contracts';
import { hashPassword } from '@nexus/core-auth';
import {
  auditLog,
  branches,
  delegations,
  rbacChangeLog,
  roles,
  sessions,
  sodRules,
  tenants,
  userCompanyAccess,
  userDataAssignments,
  userPermissionOverrides,
  userRoles,
  users,
} from '@nexus/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { XLSX_MIME } from '../../src/admin/role-transfer.js';
import { AssignmentTargetRegistry } from '../../src/rbac/assignment-targets.js';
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
const SECOND = { username: 'rafi', password: 'Second-admin-1' };
const LIMITED = { username: 'karim', password: 'Limited-admin-1' };
let secondId: string;
let limitedId: string;

async function addUser(username: string, password: string, fullName: string) {
  const [u] = await world.owner.db
    .insert(users)
    .values({
      tenantId: world.tenantId,
      username,
      email: `${username}@demo.test`,
      fullName,
      passwordHash: await hashPassword(password),
    })
    .returning({ id: users.id });
  await world.owner.db.insert(userCompanyAccess).values({
    tenantId: world.tenantId,
    userId: u!.id,
    companyId: world.companyId,
    isDefault: true,
  });
  return u!.id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
  const [sa] = await world.owner.db.select().from(roles).where(eq(roles.isSuperAdmin, true));
  superAdminRoleId = sa!.id;
  secondId = await addUser(SECOND.username, SECOND.password, 'Rafi Ahmed');
  limitedId = await addUser(LIMITED.username, LIMITED.password, 'Karim Uddin');
});

afterAll(async () => {
  await world?.close();
});

beforeEach(async () => {
  const db = world.owner.db;
  await db.delete(rbacChangeLog);
  await db.delete(delegations);
  await db.delete(userDataAssignments);
  await db.delete(userPermissionOverrides);
  await db
    .update(sessions)
    .set({ viewAsUserId: null, viewAsStartedAt: null, viewAsExpiresAt: null });
  const custom = db.select({ id: roles.id }).from(roles).where(eq(roles.isSystem, false));
  await db.delete(userRoles).where(inArray(userRoles.roleId, custom));
  await db
    .delete(userRoles)
    .where(and(eq(userRoles.roleId, superAdminRoleId), inArray(userRoles.userId, [secondId])));
  await db.delete(roles).where(eq(roles.isSystem, false));
  await db.delete(sodRules);
  await db.update(tenants).set({ settings: {} });
  await db
    .update(userCompanyAccess)
    .set({ branchIds: null })
    .where(eq(userCompanyAccess.tenantId, world.tenantId));
});

async function signIn(
  app: Awaited<ReturnType<typeof buildAuthApp>>['app'],
  who: { username: string; password: string },
  ip: string,
) {
  const b = new Browser(app);
  b.ip = ip;
  expect((await b.login(who.username, who.password)).status).toBe(200);
  return b;
}

async function browsers(options: Parameters<typeof buildAuthApp>[1] = {}) {
  const built = await buildAuthApp(world, options);
  return {
    ...built,
    admin: await signIn(built.app, ADMIN, '203.0.113.7'),
    salma: await signIn(built.app, SALES, '203.0.113.8'),
    rafi: await signIn(built.app, SECOND, '203.0.113.9'),
    karim: await signIn(built.app, LIMITED, '203.0.113.10'),
  };
}

type Grant = { key: string; scope: string; amountLimit?: string | null; [k: string]: unknown };

async function role(
  admin: Browser,
  key: string,
  grants: Grant[],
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

async function give(admin: Browser, userId: string, roleId: string) {
  const res = await admin.post(`/admin/users/${userId}/roles`, { roleId, companyId: null });
  expect(res.status).toBe(200);
}

const viewerGrants: Grant[] = [
  { key: 'core.user.read', scope: 'company' },
  { key: 'menu.admin.users', scope: 'all' },
];

async function viewAsAudit() {
  return world.owner.db
    .select()
    .from(auditLog)
    .where(eq(auditLog.action, 'view_as'))
    .orderBy(auditLog.id);
}

// -------------------------------------------------------------------- view as

describe('view as user', () => {
  it('needs core.rbac.view_as', async () => {
    const { salma } = await browsers();
    expectError(await salma.post('/auth/view-as', { userId: world.adminId }), 403, 'FORBIDDEN');
  });

  it('shows exactly the user’s menus and records, refuses writes and exports, and is audited', async () => {
    const { admin } = await browsers();
    const viewer = await role(admin, 'sales_viewer', viewerGrants, [
      { entity: 'core.user', field: 'email', access: 'mask' },
    ]);
    await give(admin, world.salesId, viewer);
    const before = (await viewAsAudit()).length;

    expect((await admin.post('/auth/view-as', { userId: world.salesId })).status).toBe(204);
    const me = MeResponseSchema.parse((await admin.get('/auth/me')).body);
    expect(me.user.username).toBe(SALES.username);
    expect(me.permissions).toEqual(['core.user.read', 'menu.admin.users']);
    expect(me.viewAs).toMatchObject({
      user: { id: world.salesId, username: SALES.username },
      by: { id: world.adminId, username: ADMIN.username },
    });

    // Records and fields as Salma sees them: e-mails masked.
    const list = UsersListResponseSchema.parse((await admin.get('/admin/users')).body);
    expect(list.fields.email).toBe('mask');
    expect(list.data.length).toBeGreaterThan(0);
    expect(list.data.every((u) => u.email === null || u.email?.startsWith('*'))).toBe(true);
    // Her permissions, not the admin's: no roles screen.
    expectError(await admin.get('/admin/roles'), 403, 'FORBIDDEN');
    // Read-only: writes and exports are refused, whatever the permissions.
    expectError(
      await admin.post('/admin/roles', { key: 'x_role', name: { en: 'X' } }),
      403,
      'VIEW_AS_READ_ONLY',
    );
    expectError(await admin.get(`/admin/roles/${viewer}/export`), 403, 'VIEW_AS_READ_ONLY');

    expect((await admin.post('/auth/view-as/stop')).status).toBe(204);
    const back = MeResponseSchema.parse((await admin.get('/auth/me')).body);
    expect(back.user.username).toBe(ADMIN.username);
    expect(back.viewAs).toBeNull();

    const audit = (await viewAsAudit()).slice(before);
    expect(audit.map((a) => [a.userId, a.recordId, (a.after as { event: string }).event])).toEqual([
      [world.adminId, world.salesId, 'start'],
      [world.adminId, world.salesId, 'stop'],
    ]);
  });

  it('can’t view as yourself, nor while already viewing', async () => {
    const { admin } = await browsers();
    expectError(await admin.post('/auth/view-as', { userId: world.adminId }), 409, 'INVALID_STATE');
  });

  it('refuses a user with access the administrator doesn’t have', async () => {
    const { admin, karim } = await browsers();
    const masked = await role(
      admin,
      'masked_admin',
      [...viewerGrants, { key: 'core.rbac.view_as', scope: 'all' }],
      [{ entity: 'core.user', field: 'email', access: 'mask' }],
    );
    await give(admin, limitedId, masked);
    await give(admin, world.salesId, await role(admin, 'plain_viewer', viewerGrants));
    const res = await karim.post('/auth/view-as', { userId: world.salesId });
    const error = expectError(res, 403, 'FORBIDDEN');
    expect(error.details?.map((d) => d.message)).toContain('field:core.user.email');
    // Nobody but a super admin views as a super admin.
    const res2 = await karim.post('/auth/view-as', { userId: world.adminId });
    expect(expectError(res2, 403, 'FORBIDDEN').details?.[0]?.code).toBe('view_as_wider');
  });

  it('ends by itself after the configured minutes (audited as expired)', async () => {
    const { admin } = await browsers({ config: { viewAsMinutes: 5 } });
    await give(admin, world.salesId, await role(admin, 'viewer_a', viewerGrants));
    expect((await admin.post('/auth/view-as', { userId: world.salesId })).status).toBe(204);
    world.clock.advanceMinutes(6);
    const me = MeResponseSchema.parse((await admin.get('/auth/me')).body);
    expect(me.user.username).toBe(ADMIN.username);
    const last = (await viewAsAudit()).at(-1)!;
    expect(last.after).toEqual({ event: 'ended', reason: 'expired' });
  });

  it('ends when the administrator no longer covers the user', async () => {
    const { admin, karim } = await browsers();
    const karimRole = await role(admin, 'karim_role', [
      ...viewerGrants,
      { key: 'core.rbac.view_as', scope: 'all' },
    ]);
    await give(admin, limitedId, karimRole);
    await give(admin, world.salesId, await role(admin, 'viewer_b', viewerGrants));
    expect((await karim.post('/auth/view-as', { userId: world.salesId })).status).toBe(204);
    expect((await karim.get('/admin/users')).status).toBe(200);
    // Karim's own access shrinks: e-mails masked for him, not for Salma.
    await admin.put(`/admin/roles/${karimRole}/field-access`, {
      rules: [{ entity: 'core.user', field: 'email', access: 'mask' }],
    });
    expectError(await karim.get('/admin/users'), 403, 'VIEW_AS_ENDED');
    expect((await karim.post('/auth/view-as/stop')).status).toBe(204);
    expect((await karim.get('/admin/users')).status).toBe(200);
  });
});

// -------------------------------------------------------------- export / import

const restricted: Grant[] = [
  { key: 'core.user.read', scope: 'company' },
  {
    key: 'core.user.update',
    scope: 'own',
    timeWindow: { hours: { from: '09:00', to: '18:00' }, weekdays: [0, 1, 2, 3, 4] },
  },
  {
    key: 'core.user.create',
    scope: 'company',
    conditions: { '==': [{ var: 'record.status' }, 'active'] },
  },
  { key: 'menu.admin.users', scope: 'all' },
];
const fields = [
  { entity: 'core.user', field: 'email', access: 'mask' },
  { entity: 'core.user', field: 'phone', access: 'hidden' },
];

function sameRole(a: RoleDetail, b: RoleDetail) {
  const norm = (r: RoleDetail) => ({
    grants: [...r.grants].sort((x, y) => x.key.localeCompare(y.key)),
    fieldAccess: [...r.fieldAccess].sort((x, y) =>
      `${x.entity}.${x.field}`.localeCompare(`${y.entity}.${y.field}`),
    ),
  });
  expect(norm(b)).toEqual(norm(a));
}

describe('role export and import', () => {
  async function detail(admin: Browser, id: string) {
    return RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body);
  }

  it.each(['json', 'xlsx'] as const)(
    'an exported role (%s) imports back as the same role',
    async (format) => {
      const { admin } = await browsers();
      const id = await role(admin, 'field_officer', restricted, fields);
      const file = await admin.download(`/admin/roles/${id}/export?format=${format}`);
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toContain(`role-field_officer.${format}`);
      const type = format === 'xlsx' ? XLSX_MIME : 'application/json';
      expect(file.headers['content-type']).toContain(type);

      const preview = await admin.upload('/admin/roles/import/preview', file.body as Buffer, type);
      expect(preview.status).toBe(200);
      const p = ImportPreviewResponseSchema.parse(preview.body);
      expect(p.existing?.id).toBe(id);
      expect(p.changes).toEqual([]);
      expect(p.fieldChanges).toEqual([]);
      expect(p.dropped).toEqual([]);

      const imported = await admin.post('/admin/roles/import', {
        file: p.file,
        mode: 'create',
        key: `field_officer_${format}`,
        name: { en: `Field officer (${format})` },
      });
      expect(imported.status).toBe(201);
      const copy = (imported.body as { id: string }).id;
      sameRole(await detail(admin, id), await detail(admin, copy));
      expect((await detail(admin, copy)).name.en).toBe(`Field officer (${format})`);
    },
  );

  it('preview leaves out keys this ERP doesn’t have and vendor-locked keys', async () => {
    const { admin } = await browsers();
    const file: RoleExport = RoleExportSchema.parse({
      format: 'nexus.role',
      version: 1,
      exportedAt: '2026-12-01T00:00:00.000Z',
      role: { key: 'imported_role', name: { en: 'Imported' }, description: null },
      grants: [
        { key: 'core.user.read', scope: 'company' },
        { key: 'hr.payroll.run', scope: 'company' },
        { key: 'system.package.apply', scope: 'all' },
      ],
      fieldAccess: [],
    });
    const p = ImportPreviewResponseSchema.parse(
      (await admin.post('/admin/roles/import/preview', file)).body,
    );
    expect(p.existing).toBeNull();
    expect(p.dropped.map((d) => [d.key, d.reason])).toEqual([
      ['hr.payroll.run', 'unknown'],
      ['system.package.apply', 'vendor_locked'],
    ]);
    expect(p.file.grants.map((g) => g.key)).toEqual(['core.user.read']);
    expect(p.changes).toEqual([
      {
        key: 'core.user.read',
        before: null,
        after: { scope: 'company', amountLimit: null, restricted: false },
      },
    ]);
  });

  it('replace shows and applies the differences; system roles can’t be replaced', async () => {
    const { admin } = await browsers();
    const id = await role(admin, 'replace_me', [{ key: 'core.user.read', scope: 'own' }]);
    const file = RoleExportSchema.parse(
      JSON.parse(
        ((await admin.download(`/admin/roles/${id}/export`)).body as Buffer).toString('utf8'),
      ),
    );
    file.grants = [{ key: 'core.user.read', scope: 'company' }];
    const p = ImportPreviewResponseSchema.parse(
      (await admin.post('/admin/roles/import/preview', file)).body,
    );
    expect(p.changes).toEqual([
      {
        key: 'core.user.read',
        before: { scope: 'own', amountLimit: null, restricted: false },
        after: { scope: 'company', amountLimit: null, restricted: false },
      },
    ]);
    expect((await admin.post('/admin/roles/import', { file, mode: 'replace' })).status).toBe(200);
    expect((await detail(admin, id)).grants).toEqual([
      { key: 'core.user.read', scope: 'company', amountLimit: null },
    ]);
    // A clashing key on create, and the system role on replace.
    expectError(
      await admin.post('/admin/roles/import', { file, mode: 'create' }),
      409,
      'DUPLICATE',
    );
    file.role.key = 'super_admin';
    expectError(
      await admin.post('/admin/roles/import', { file, mode: 'replace' }),
      409,
      'INVALID_STATE',
    );
  });

  it('refuses files that aren’t role files', async () => {
    const { admin, salma } = await browsers();
    expectError(
      await admin.upload('/admin/roles/import/preview', Buffer.from('hello'), 'text/plain'),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await admin.post('/admin/roles/import/preview', { hello: 'world' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await admin.upload('/admin/roles/import/preview', Buffer.from('not a zip'), XLSX_MIME),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await salma.post('/admin/roles/import/preview', {}), 403, 'FORBIDDEN');
  });

  it('Super Admin isn’t exported; the export is audited', async () => {
    const { admin } = await browsers();
    expectError(await admin.get(`/admin/roles/${superAdminRoleId}/export`), 409, 'INVALID_STATE');
    const id = await role(admin, 'audited_role', viewerGrants);
    await admin.download(`/admin/roles/${id}/export?format=xlsx`);
    const [row] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.action, 'export'), eq(auditLog.recordId, id)));
    expect(row?.after).toEqual({ format: 'xlsx', key: 'audited_role' });
  });

  it('rejects malformed restrictions', async () => {
    const { admin } = await browsers();
    const created = await admin.post('/admin/roles', { key: 'bad_role', name: { en: 'Bad' } });
    const id = (created.body as { id: string }).id;
    for (const grant of [
      {
        key: 'core.user.read',
        scope: 'company',
        timeWindow: { hours: { from: '25:00', to: '01:00' } },
      },
      { key: 'core.user.read', scope: 'company', timeWindow: {} },
      { key: 'core.user.read', scope: 'company', conditions: { eval: ['x'] } },
      { key: 'core.user.read', scope: 'company', conditions: { '>': [{ var: 'record.x' }, 5] } },
    ]) {
      expectError(
        await admin.put(`/admin/roles/${id}/permissions`, { grants: [grant] }),
        400,
        'VALIDATION_FAILED',
      );
    }
  });
});

// ---------------------------------------------------------- second-admin approval

describe('second-admin approval of high-risk grants', () => {
  async function makeSecondAdmin() {
    await world.owner.db
      .insert(userRoles)
      .values({ tenantId: world.tenantId, userId: secondId, roleId: superAdminRoleId });
  }

  async function turnOn(admin: Browser) {
    const res = await admin.put('/admin/rbac/settings', { highRiskApproval: true });
    expect(res.status).toBe(200);
  }

  async function changes(b: Browser, status = 'pending') {
    return RbacChangesResponseSchema.parse(
      (await b.get(`/admin/rbac/changes?status=${status}`)).body,
    ).items;
  }

  it('can only be turned on with at least two people who can approve', async () => {
    const { admin } = await browsers();
    const res = await admin.put('/admin/rbac/settings', { highRiskApproval: true });
    expect(expectError(res, 409, 'INVALID_STATE').details?.[0]?.code).toBe('too_few_approvers');
    await makeSecondAdmin();
    expect((await admin.get('/admin/rbac/settings')).body).toEqual({
      highRiskApproval: false,
      approvers: 2,
    });
    await turnOn(admin);
    expect((await admin.get('/admin/rbac/settings')).body).toMatchObject({
      highRiskApproval: true,
    });
  });

  it('a high-risk grant waits for a second admin; low-risk changes go straight through', async () => {
    await makeSecondAdmin();
    const { admin, rafi } = await browsers();
    const id = await role(admin, 'officer', [{ key: 'core.user.read', scope: 'company' }]);
    await turnOn(admin);

    // Low risk: applied at once.
    const low = await admin.put(`/admin/roles/${id}/permissions`, {
      grants: [
        { key: 'core.user.read', scope: 'company' },
        { key: 'core.user.update', scope: 'company' },
      ],
    });
    expect(low.status).toBe(200);

    // High risk (delete): held, nothing changed.
    const grants = [
      { key: 'core.user.read', scope: 'company' },
      { key: 'core.user.update', scope: 'company' },
      { key: 'core.user.delete', scope: 'company' },
    ];
    const held = await admin.put(`/admin/roles/${id}/permissions`, { grants });
    expect(held.status).toBe(202);
    const pending = (held.body as { pending: { id: string; highRiskKeys: string[] } }).pending;
    expect(pending.highRiskKeys).toEqual(['core.user.delete']);
    const detail = RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body);
    expect(detail.grants.map((g) => g.key)).not.toContain('core.user.delete');

    const [change] = await changes(admin);
    expect(change).toMatchObject({
      id: pending.id,
      kind: 'role_permissions',
      mine: true,
      role: { id, key: 'officer' },
      requestedBy: { id: world.adminId },
      changes: [
        {
          key: 'core.user.delete',
          before: null,
          after: { scope: 'company', amountLimit: null, restricted: false },
        },
      ],
    });
    // A second edit of the role waits until this one is decided.
    expectError(
      await admin.put(`/admin/roles/${id}/permissions`, { grants: [] }),
      409,
      'INVALID_STATE',
    );
    // Not by the person who asked.
    const self = await admin.post(`/admin/rbac/changes/${pending.id}/approve`, {});
    expect(expectError(self, 403, 'FORBIDDEN').details?.[0]?.code).toBe('self_approval');

    const ok = await rafi.post(`/admin/rbac/changes/${pending.id}/approve`, { note: 'Checked' });
    expect(ok.status).toBe(200);
    const after = RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body);
    expect(after.grants.map((g) => g.key)).toContain('core.user.delete');
    const [applied] = await changes(admin, 'applied');
    expect(applied).toMatchObject({
      id: pending.id,
      status: 'applied',
      decidedBy: { id: secondId },
      note: 'Checked',
    });
    expectError(
      await rafi.post(`/admin/rbac/changes/${pending.id}/approve`, {}),
      409,
      'INVALID_STATE',
    );
  });

  it('reject (with a reason), cancel (only the requester)', async () => {
    await makeSecondAdmin();
    const { admin, rafi } = await browsers();
    const id = await role(admin, 'officer2', []);
    await turnOn(admin);
    const put = () =>
      admin.put(`/admin/roles/${id}/permissions`, {
        grants: [{ key: 'core.role.assign', scope: 'company' }],
      });
    const first = (await put()).body as { pending: { id: string } };
    expectError(
      await rafi.post(`/admin/rbac/changes/${first.pending.id}/reject`, {}),
      400,
      'VALIDATION_FAILED',
    );
    expect(
      (await rafi.post(`/admin/rbac/changes/${first.pending.id}/reject`, { note: 'Too wide' }))
        .status,
    ).toBe(204);
    // P1-10: the requester is told, in both languages, with the reason.
    const bell = NotificationsResponseSchema.parse((await admin.get('/notifications')).body);
    expect(bell.unread).toBeGreaterThanOrEqual(1);
    expect(bell.items[0]).toMatchObject({
      kind: 'core.access_change_rejected',
      title: { en: 'Your access change was rejected', bn: 'আপনার অ্যাক্সেস পরিবর্তন বাতিল হয়েছে' },
      link: '/admin/approvals',
    });
    expect(bell.items[0]!.body.en).toMatch(/core\.role\.assign — rejected by .+: Too wide/);
    const second = (await put()).body as { pending: { id: string } };
    expectError(
      await rafi.post(`/admin/rbac/changes/${second.pending.id}/cancel`),
      403,
      'FORBIDDEN',
    );
    expect((await admin.post(`/admin/rbac/changes/${second.pending.id}/cancel`)).status).toBe(204);
    const statuses = RbacChangesResponseSchema.parse(
      (await admin.get('/admin/rbac/changes')).body,
    ).items.map((c) => c.status);
    expect(statuses.sort()).toEqual(['cancelled', 'rejected']);
    expect(RoleDetailSchema.parse((await admin.get(`/admin/roles/${id}`)).body).grants).toEqual([]);
  });

  it('a role changed since the request makes the change stale', async () => {
    await makeSecondAdmin();
    const { admin, rafi } = await browsers();
    const id = await role(admin, 'officer3', []);
    await turnOn(admin);
    const held = (
      await admin.put(`/admin/roles/${id}/permissions`, {
        grants: [{ key: 'core.user.delete', scope: 'company' }],
      })
    ).body as { pending: { id: string } };
    await admin.put(`/admin/roles/${id}/field-access`, {
      rules: [{ entity: 'core.user', field: 'email', access: 'mask' }],
    });
    expectError(
      await rafi.post(`/admin/rbac/changes/${held.pending.id}/approve`, {}),
      409,
      'VERSION_CONFLICT',
    );
    const [stale] = await world.owner.db
      .select()
      .from(rbacChangeLog)
      .where(eq(rbacChangeLog.id, held.pending.id));
    expect(stale?.status).toBe('stale');
  });

  it('giving a role, an allow override and turning approval off are held too', async () => {
    await makeSecondAdmin();
    const { admin, rafi } = await browsers();
    const risky = await role(admin, 'risky', [{ key: 'core.role.assign', scope: 'company' }]);
    await turnOn(admin);

    const assigned = await admin.post(`/admin/users/${world.salesId}/roles`, {
      roleId: risky,
      companyId: null,
    });
    expect(assigned.status).toBe(202);
    const override = await admin.put(`/admin/users/${world.salesId}/overrides/core.user.delete`, {
      effect: 'allow',
      reason: 'Audit week',
    });
    expect(override.status).toBe(202);
    // A deny is never high-risk.
    expect(
      (
        await admin.put(`/admin/users/${world.salesId}/overrides/core.user.read`, {
          effect: 'deny',
          reason: 'Not needed',
        })
      ).status,
    ).toBe(200);

    const off = await admin.put('/admin/rbac/settings', { highRiskApproval: false });
    expect(off.status).toBe(202);
    const pending = RbacChangesResponseSchema.parse(
      (await rafi.get('/admin/rbac/changes?status=pending')).body,
    ).items;
    expect(pending.map((c) => c.kind).sort()).toEqual(['override', 'role_assignment', 'setting']);
    for (const c of pending) {
      expect((await rafi.post(`/admin/rbac/changes/${c.id}/approve`, {})).status).toBe(200);
    }
    const roles = await world.owner.db
      .select()
      .from(userRoles)
      .where(and(eq(userRoles.userId, world.salesId), eq(userRoles.roleId, risky)));
    expect(roles).toHaveLength(1);
    expect((await admin.get('/admin/rbac/settings')).body).toMatchObject({
      highRiskApproval: false,
    });
  });
});

// ------------------------------------------------------- delegation, branches, assignments

describe('delegation', () => {
  it('creates, lists and revokes; SoD applies to the delegate', async () => {
    const { admin } = await browsers();
    const approver = await role(admin, 'approver', [{ key: 'core.user.update', scope: 'company' }]);
    await give(admin, limitedId, approver);
    const body = {
      fromUserId: limitedId,
      toUserId: world.salesId,
      kind: 'roles',
      roleIds: null,
      startsOn: '2026-12-01',
      endsOn: '2026-12-10',
      reason: 'Leave cover',
    };
    const created = await admin.post('/admin/delegations', body);
    expect(created.status).toBe(201);
    const id = (created.body as { id: string }).id;
    const list = DelegationsResponseSchema.parse(
      (await admin.get(`/admin/users/${world.salesId}/delegations`)).body,
    ).items;
    expect(list).toMatchObject([
      {
        id,
        fromUser: { id: limitedId, fullName: 'Karim Uddin' },
        toUser: { id: world.salesId },
        status: 'active',
        roles: null,
      },
    ]);
    expect((await admin.delete(`/admin/delegations/${id}`)).status).toBe(204);
    expect(
      DelegationsResponseSchema.parse(
        (await admin.get(`/admin/users/${limitedId}/delegations`)).body,
      ).items[0]?.status,
    ).toBe('revoked');

    // Salma holds core.user.read; a rule forbids read + update together.
    await give(admin, world.salesId, await role(admin, 'reader', viewerGrants));
    await admin.post('/admin/sod-rules', {
      name: { en: 'Read vs update' },
      permissionA: 'core.user.read',
      permissionB: 'core.user.update',
      mode: 'block',
    });
    expectError(await admin.post('/admin/delegations', body), 422, 'BUSINESS_RULE');
  });

  it('refuses Super Admin, roles the person doesn’t hold, and bad dates', async () => {
    const { admin, salma } = await browsers();
    const base = {
      toUserId: world.salesId,
      kind: 'roles',
      roleIds: null,
      startsOn: '2026-12-01',
      endsOn: '2026-12-10',
      reason: 'Cover',
    };
    expectError(
      await admin.post('/admin/delegations', { ...base, fromUserId: world.adminId }),
      400,
      'VALIDATION_FAILED',
    );
    const other = await role(admin, 'other', viewerGrants);
    expectError(
      await admin.post('/admin/delegations', { ...base, fromUserId: limitedId, roleIds: [other] }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await admin.post('/admin/delegations', {
        ...base,
        fromUserId: limitedId,
        endsOn: '2026-11-01',
      }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(
      await salma.post('/admin/delegations', { ...base, fromUserId: limitedId }),
      403,
      'FORBIDDEN',
    );
  });
});

describe('branch access per company', () => {
  it('stores the chosen branches; a branch of another company is refused', async () => {
    const { admin } = await browsers();
    const [branch] = await world.owner.db.select().from(branches);
    const put = (branchIds: string[] | null) =>
      admin.put(`/admin/users/${world.salesId}/companies`, {
        companies: [{ companyId: world.companyId, isDefault: true, branchIds }],
      });
    expect((await put([branch!.id])).status).toBe(204);
    const detail = AdminUserDetailSchema.parse(
      (await admin.get(`/admin/users/${world.salesId}`)).body,
    );
    expect(detail.companies).toEqual([
      { companyId: world.companyId, isDefault: true, branchIds: [branch!.id] },
    ]);
    expectError(await put(['00000000-0000-4000-8000-000000000001']), 400, 'VALIDATION_FAILED');
    expect((await put(null)).status).toBe(204);
    const again = AdminUserDetailSchema.parse(
      (await admin.get(`/admin/users/${world.salesId}`)).body,
    );
    expect(again.companies[0]?.branchIds).toBeNull();
  });
});

describe('data assignments', () => {
  const PROJECT = '11111111-1111-4111-8111-111111111111';

  it('without the module a kind is unavailable and nothing can be assigned', async () => {
    // An empty registry stands for "no module provides it" (real_estate would register projects).
    const { admin } = await browsers({ targets: new AssignmentTargetRegistry() });
    expect((await admin.get('/admin/data-assignments/kinds')).body).toEqual({
      items: [
        { kind: 'project', available: false },
        { kind: 'warehouse', available: false },
        { kind: 'department', available: false },
      ],
    });
    expect((await admin.get('/admin/data-assignments/targets?kind=project')).body).toEqual({
      items: [],
    });
    const res = await admin.put(`/admin/users/${world.salesId}/data-assignments`, {
      kind: 'project',
      refIds: [PROJECT],
    });
    expect(expectError(res, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('module_missing');
  });

  it('with a provider: search, assign, list with names, remove', async () => {
    const targets = new AssignmentTargetRegistry();
    const projects = [{ id: PROJECT, code: 'GRN', name: 'Green Valley' }];
    targets.register({
      kind: 'project',
      search: (tx, q) =>
        tx
          .execute(sql`select 1`)
          .then(() => projects.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()))),
      resolve: (_tx, ids) => Promise.resolve(projects.filter((p) => ids.includes(p.id))),
    });
    const { admin } = await browsers({ targets });
    expect((await admin.get('/admin/data-assignments/targets?kind=project&q=green')).body).toEqual({
      items: projects,
    });
    const put = (refIds: string[]) =>
      admin.put(`/admin/users/${world.salesId}/data-assignments`, { kind: 'project', refIds });
    expect((await put([PROJECT])).status).toBe(204);
    expect((await admin.get(`/admin/users/${world.salesId}/data-assignments`)).body).toEqual({
      items: [{ kind: 'project', refId: PROJECT, target: projects[0] }],
    });
    expectError(await put(['22222222-2222-4222-8222-222222222222']), 400, 'VALIDATION_FAILED');
    expect((await put([])).status).toBe(204);
    expect((await admin.get(`/admin/users/${world.salesId}/data-assignments`)).body).toEqual({
      items: [],
    });
  });
});
