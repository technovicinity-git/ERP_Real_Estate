// Role templates → roles (09 §2.2, P9-10): a package's role templates become roles (globs
// expanded against this installation, vendor-locked keys left out) that a user can hold; a
// changed template updates the role while the client hasn't edited it; an edited role, a role the
// client made with the same key and a deleted template role are left alone.
import { MeResponseSchema } from '@nexus/contracts';
import type { OverlayPackageInput } from '@nexus/core-metadata';
import { auditLog, rolePermissions, roles, userRoles, withTenant } from '@nexus/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { RbacAdminService } from '../../src/rbac/admin-service.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';
import { install } from '../support/metadata.js';

let world: AuthWorld;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
});

afterAll(async () => {
  await world?.close();
});

const roleTemplate = (key: string, grants: { key: string; scope?: string }[], en = key) => ({
  op: 'putRoleTemplate' as const,
  roleTemplate: { key, label: { en, bn: `${en} (bn)` }, grants, fieldAccess: [] },
});

const pkg = (version: number, operations: unknown[]) =>
  ({
    packageVersion: version,
    requiresRuntime: '>=1.0.0 <2.0.0',
    operations,
  }) as unknown as OverlayPackageInput;

async function roleRows() {
  return withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
    tx.select().from(roles),
  );
}

async function keysOf(roleId: string) {
  const rows = await withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
    tx.select().from(rolePermissions).where(eq(rolePermissions.roleId, roleId)),
  );
  return rows.map((r) => `${r.permissionKey}:${r.scope}`).sort();
}

/** A fresh app (new metadata store) — loading the metadata runs the sync. */
async function load() {
  const built = await buildAuthApp(world);
  const admin = new Browser(built.app);
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.get('/meta/bootstrap')).status).toBe(200);
  return built;
}

describe('role templates become roles (P9-10)', () => {
  it('creates, updates, keeps edited/own/deleted roles, and grants work', async () => {
    // A role the client made themselves, with a key a template will use later.
    await withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
      tx.insert(roles).values({ tenantId: world.tenantId, key: 'auditor', name: { en: 'Mine' } }),
    );
    await install(
      world,
      pkg(1, [
        roleTemplate(
          'collection_officer',
          [
            { key: 'core.party.read' },
            { key: 'core.cost_center.*', scope: 'own' },
            { key: 'system.*' },
          ],
          'Collection officer',
        ),
        roleTemplate('viewer', [{ key: 'core.party.read', scope: 'all' }]),
        roleTemplate('auditor', [{ key: 'core.audit.read' }]),
      ]),
    );
    const built = await load();

    let rows = await roleRows();
    const officer = rows.find((r) => r.key === 'collection_officer')!;
    expect(officer).toMatchObject({
      templateKey: 'collection_officer',
      clientModified: false,
      name: { en: 'Collection officer', bn: 'Collection officer (bn)' },
    });
    expect(officer.templateVersion).toMatch(/^[0-9a-f]{32}$/);
    const officerKeys = await keysOf(officer.id);
    expect(officerKeys).toContain('core.party.read:company');
    expect(officerKeys).toContain('core.cost_center.read:own');
    expect(officerKeys.some((k) => k.startsWith('system.'))).toBe(false); // vendor-locked
    // The client's own "auditor" is untouched.
    const mine = rows.find((r) => r.key === 'auditor')!;
    expect(mine.templateKey).toBeNull();
    expect(await keysOf(mine.id)).toEqual([]);
    const [audit] = await world.owner.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.recordId, officer.id), eq(auditLog.action, 'rbac_change')));
    expect(audit?.userId).toBeNull();
    expect(audit?.after).toMatchObject({ fromTemplate: 'collection_officer' });

    // A user holding the role gets its permissions.
    await world.owner.db.insert(userRoles).values({
      tenantId: world.tenantId,
      userId: world.salesId,
      roleId: officer.id,
      companyId: null,
    });
    const salma = new Browser(built.app);
    expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
    const me = MeResponseSchema.parse((await salma.get('/auth/me')).body);
    expect(me.permissions).toContain('core.party.read');
    expect(me.permissions).toContain('core.cost_center.read');

    // Loading again with nothing changed writes nothing.
    await load();
    expect((await roleRows()).find((r) => r.key === 'collection_officer')?.version).toBe(
      officer.version,
    );

    // The client edits "viewer" (through the admin service) and deletes nothing yet.
    const adminService = new RbacAdminService(world.app.db, built.permissions);
    const viewer = rows.find((r) => r.key === 'viewer')!;
    await adminService.setRolePermissions(
      { tenantId: world.tenantId, userId: world.adminId },
      viewer.id,
      [{ key: 'core.party.read', scope: 'company' }],
    );

    // Package 2 changes all three templates and adds a fourth.
    await install(
      world,
      pkg(2, [
        roleTemplate('collection_officer', [{ key: 'core.party.*' }], 'Collections'),
        roleTemplate('viewer', [{ key: 'core.audit.read' }]),
        roleTemplate('auditor', [{ key: 'core.audit.*' }]),
        roleTemplate('approver', [{ key: 'core.rbac.approve' }]),
      ]),
    );
    await load();
    rows = await roleRows();
    const officer2 = rows.find((r) => r.key === 'collection_officer')!;
    expect(officer2.name).toMatchObject({ en: 'Collections' });
    expect(officer2.templateVersion).not.toBe(officer.templateVersion);
    expect(officer2.clientModified).toBe(false);
    expect(await keysOf(officer2.id)).toContain('core.party.update:company');
    expect(await keysOf(officer2.id)).not.toContain('core.cost_center.read:own');
    // Edited by the client: kept as the client left it.
    expect(await keysOf(viewer.id)).toEqual(['core.party.read:company']);
    expect(await keysOf(mine.id)).toEqual([]);
    const approver = rows.find((r) => r.key === 'approver')!;
    expect(await keysOf(approver.id)).toEqual(['core.rbac.approve:company']);

    // The client deletes the approver role: the next package doesn't bring it back.
    await adminService.deleteRole({ tenantId: world.tenantId, userId: world.adminId }, approver.id);
    await install(
      world,
      pkg(3, [
        roleTemplate('approver', [{ key: 'core.rbac.approve' }, { key: 'core.audit.read' }]),
      ]),
    );
    await load();
    rows = await roleRows();
    expect(rows.filter((r) => r.key === 'approver' && !r.deletedAt)).toEqual([]);
    // Roles from templates no longer in the package stay.
    expect(rows.find((r) => r.key === 'collection_officer' && !r.deletedAt)).toBeTruthy();
  });
});
