// Workflow engine (P2-12 AC): multi-step approval by amount (director only above 500,000), the
// reject path, history; plus own-request protection, permissions, state checks, effects and
// SLA escalation.
import { hashPassword } from '@nexus/core-auth';
import { escalateOverdue } from '@nexus/core-workflow';
import { userCompanyAccess, users } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';
import { install, PURCHASE, purchaseOps, testPackage } from '../support/metadata.js';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
let manager: Browser;
let director: Browser;
const effects = vi.fn(() => Promise.resolve());

async function addUser(username: string, fullName: string) {
  const [u] = await world.owner.db
    .insert(users)
    .values({
      tenantId: world.tenantId,
      username,
      fullName,
      passwordHash: await hashPassword('User-pass-123'),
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

async function grant(userId: string, keys: string[]) {
  const role = await admin.post('/admin/roles', {
    key: `r_${keys.length}_${Math.random().toString(36).slice(2, 8)}`,
    name: { en: 'R' },
  });
  const id = (role.body as { id: string }).id;
  const res = await admin.put(`/admin/roles/${id}/permissions`, {
    grants: keys.map((key) => ({ key, scope: 'all' })),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(
    (await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null })).status,
  ).toBe(200);
}

async function login(username: string, password: string, ip: string) {
  const b = new Browser(built.app);
  b.ip = ip;
  expect((await b.login(username, password)).status).toBe(200);
  return b;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  await install(world, testPackage(1, purchaseOps));
  built = await buildAuthApp(world, { effects });
  admin = await login(ADMIN.username, ADMIN.password, '203.0.113.20');
  const managerId = await addUser('rahim', 'Rahim Manager');
  const directorId = await addUser('karim', 'Karim Director');
  const read = ['x.purchase_request.read'];
  await grant(world.salesId, [
    ...read,
    'x.purchase_request.create',
    'wf.pr.approval.submit',
    'wf.pr.approval.approve',
    'wf.pr.approval.reject',
  ]);
  await grant(managerId, [...read, 'x.pr.approve_manager']);
  await grant(directorId, [...read, 'x.pr.approve_director']);
  salma = await login(SALES.username, SALES.password, '203.0.113.21');
  manager = await login('rahim', 'User-pass-123', '203.0.113.22');
  director = await login('karim', 'User-pass-123', '203.0.113.23');
});

afterAll(async () => {
  await world?.close();
});

async function newRequest(amount: string) {
  const res = await salma.post(`/e/${PURCHASE}`, { item: `Cement ${amount}`, amount });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = (res.body as { data: { id: string } }).data.id;
  expect(
    (await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'submit' })).status,
  ).toBe(200);
  return id;
}

const stateOf = async (id: string) =>
  ((await salma.get(`/e/${PURCHASE}/${id}/workflow`)).body as { state: string }).state;

describe('approval by amount', () => {
  it('above 500,000: manager then director; the requester can’t approve; effects run', async () => {
    const id = await newRequest('750000.00');
    const flow = await salma.get(`/e/${PURCHASE}/${id}/workflow`);
    expect(flow.body).toMatchObject({
      state: 'submitted',
      transitions: [
        { key: 'approve', needsApproval: true },
        { key: 'reject', requireComment: true },
      ],
    });

    const asked = await salma.post(`/e/${PURCHASE}/${id}/transition`, {
      transition: 'approve',
      comment: 'Urgent',
    });
    expect(asked.status).toBe(202);
    const request = (asked.body as { request: { id: string; steps: unknown[] } }).request;
    expect(request.steps).toHaveLength(2);
    expect(await stateOf(id)).toBe('submitted');
    // One pending request per record.
    expectError(
      await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' }),
      409,
      'INVALID_STATE',
    );

    expectError(await salma.post(`/approvals/${request.id}/approve`, {}), 403, 'FORBIDDEN');
    expectError(await director.post(`/approvals/${request.id}/approve`, {}), 403, 'FORBIDDEN'); // not step 1
    const directorInbox = await director.get('/approvals?status=pending');
    expect((directorInbox.body as { items: unknown[] }).items).toEqual([]);

    const managerInbox = await manager.get('/approvals');
    expect((managerInbox.body as { items: { id: string; canDecide: boolean }[] }).items).toEqual([
      expect.objectContaining({ id: request.id, canDecide: true }),
    ]);
    const step1 = await manager.post(`/approvals/${request.id}/approve`, { comment: 'OK' });
    expect(step1.body).toMatchObject({ request: { status: 'pending', stepIndex: 1 } });
    expect(await stateOf(id)).toBe('submitted');

    expect(((await director.get('/approvals')).body as { items: unknown[] }).items).toHaveLength(1);
    const step2 = await director.post(`/approvals/${request.id}/approve`, {});
    expect(step2.body).toMatchObject({ request: { status: 'approved' } });
    expect(await stateOf(id)).toBe('approved');
    expect(effects).toHaveBeenCalledWith(
      expect.objectContaining({
        recordId: id,
        actions: [expect.objectContaining({ type: 'set_field' })],
      }),
    );

    const history = (
      (await salma.get(`/e/${PURCHASE}/${id}/workflow`)).body as {
        history: { action: string; userName: string | null }[];
      }
    ).history;
    expect(history.map((h) => `${h.action}:${h.userName}`)).toEqual([
      'transition:Karim Director',
      'approved:Karim Director',
      'approved:Rahim Manager',
      'submitted:Salma Begum',
      'transition:Salma Begum',
    ]);
  });

  it('up to 500,000: the manager alone approves', async () => {
    const id = await newRequest('100000.00');
    const asked = await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' });
    const requestId = (asked.body as { request: { id: string; steps: unknown[] } }).request.id;
    expect((asked.body as { request: { steps: unknown[] } }).request.steps).toHaveLength(1);
    const done = await manager.post(`/approvals/${requestId}/approve`, {});
    expect(done.body).toMatchObject({ request: { status: 'approved' } });
    expect(await stateOf(id)).toBe('approved');
  });
});

describe('reject path', () => {
  it('an approver rejects (with a reason); the requester then rejects the request itself', async () => {
    const id = await newRequest('20000.00');
    const asked = await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' });
    const requestId = (asked.body as { request: { id: string } }).request.id;
    expectError(await manager.post(`/approvals/${requestId}/reject`, {}), 400, 'VALIDATION_FAILED');
    const rejected = await manager.post(`/approvals/${requestId}/reject`, {
      comment: 'Over budget',
    });
    expect(rejected.body).toMatchObject({ request: { status: 'rejected' } });
    expect(await stateOf(id)).toBe('submitted');
    expectError(await manager.post(`/approvals/${requestId}/approve`, {}), 409, 'INVALID_STATE');

    expectError(
      await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'reject' }),
      400,
      'VALIDATION_FAILED',
    );
    const done = await salma.post(`/e/${PURCHASE}/${id}/transition`, {
      transition: 'reject',
      comment: 'Not needed',
    });
    expect(done.body).toMatchObject({ outcome: 'done', state: 'rejected' });
    const history = (await salma.get(`/e/${PURCHASE}/${id}/workflow`)).body as {
      history: { action: string; comment: string | null }[];
      transitions: unknown[];
    };
    expect(history.history.map((h) => h.action)).toEqual([
      'transition',
      'rejected',
      'submitted',
      'transition',
    ]);
    expect(history.history[1]!.comment).toBe('Over budget');
    expect(history.transitions).toEqual([]); // final state
  });
});

describe('rules', () => {
  it('needs the transition permission and the right state', async () => {
    const id = await newRequest('500.00');
    expectError(
      await manager.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'submit' }),
      409,
      'INVALID_STATE',
    );
    // An unknown transition has no permission key: 403.
    expectError(
      await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'nope' }),
      403,
      'FORBIDDEN',
    );
    // The requester may cancel a pending request.
    const asked = await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' });
    const requestId = (asked.body as { request: { id: string } }).request.id;
    expectError(await manager.post(`/approvals/${requestId}/cancel`, {}), 403, 'FORBIDDEN');
    expect((await salma.post(`/approvals/${requestId}/cancel`, {})).body).toMatchObject({
      request: { status: 'cancelled' },
    });
    expect(
      ((await salma.get('/approvals?status=mine')).body as { items: unknown[] }).items.length,
    ).toBeGreaterThan(0);
  });

  it('SLA: an overdue step escalates to its escalation approver', async () => {
    const id = await newRequest('900.00');
    const asked = await salma.post(`/e/${PURCHASE}/${id}/transition`, { transition: 'approve' });
    const requestId = (asked.body as { request: { id: string } }).request.id;
    expectError(await director.post(`/approvals/${requestId}/approve`, {}), 403, 'FORBIDDEN');
    expect(
      await escalateOverdue(
        world.app.db,
        world.tenantId,
        new Date(world.clock.now.getTime() + 25 * 3_600_000),
      ),
    ).toBe(1);
    const done = await director.post(`/approvals/${requestId}/approve`, {});
    expect(done.body).toMatchObject({ request: { status: 'approved' } });
  });
});
