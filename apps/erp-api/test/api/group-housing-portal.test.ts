// Member portal P5b-12 (08-MODULES/group-housing.md §13, 09 §1.1, §18):
//   - the office invites a member: a user of kind `member` with only the portal role (scope
//     `self`), a single-use invitation link that sets the first password;
//   - AC: a member can't reach any other member's data — not their receipt by direct id, not
//     office routes (the generic entity API included);
//   - the member edits only their own contact details (audited); disabling ends access.
import { todayIn } from '@nexus/contracts';
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;
let admin: Browser;
let memberBrowser: Browser;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let projectId: string;
const TODAY = todayIn();
const PASSWORD = 'Portal-pass-2026';
const people: { id: string; memberNo: string; roster: string; deposit: string }[] = [];
let token = '';
let username = '';

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.172';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, format] of [
    ['mem', 'gh.member', '{PREFIX}-{#####}'],
    ['dp', 'gh.deposit', 'DP-{#####}'],
  ] as const)
    ok(
      await admin.post('/admin/number-series', {
        key,
        name: key,
        docType,
        format,
        resetPolicy: 'never',
      }),
      201,
    );
  const p = ok<{ project: { id: string } }>(
    await admin.post('/group-housing/projects', { code: 'PTL', name: 'Portal Tower', landIds: [] }),
    201,
  );
  projectId = p.project.id;
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const options = async () =>
    ok<{ accounts: { id: string; code: string }[] }>(
      await admin.get(`/group-housing/projects/${projectId}/deposits/options`),
    );
  for (const [i, name] of ['Rahim Uddin', 'Karim Mia'].entries()) {
    const m = ok<{ member: { id: string; memberNo: string } }>(
      await admin.post('/group-housing/members', { name, phone: `01711-70000${i}` }),
      201,
    ).member;
    const roster = newId();
    await world.owner.db.execute(sql`
      insert into gh_roster (id, tenant_id, company_id, project_id, member_id, units_count, entitlement, joined_on, status, display_name)
      values (${roster}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${m.id}, 1, '3B', ${TODAY}, 'active', ${m.memberNo})`);
    await world.owner.db.execute(sql`
      insert into gh_member_installments (id, tenant_id, company_id, project_id, roster_id, kind, month, amount)
      values (${newId()}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${roster}, 'plan', ${`${TODAY.slice(0, 7)}-01`}, 35000)`);
    const bank = (await options()).accounts.find((a) => a.code === '1111')!.id;
    const d = ok<{ deposit: { id: string } }>(
      await admin.post(`/group-housing/projects/${projectId}/deposits`, {
        rosterId: roster,
        date: TODAY,
        amount: i === 0 ? '35000' : '20000',
        mode: 'cash',
        accountId: bank,
      }),
      201,
    ).deposit;
    people.push({ id: m.id, memberNo: m.memberNo, roster, deposit: d.id });
  }
});

afterAll(async () => {
  await world?.close();
});

describe('portal access from the office', () => {
  it('invites a member: member user, portal role (scope self), single-use link', async () => {
    const before = ok<{ user: null }>(
      await admin.get(`/group-housing/members/${people[0]!.id}/portal`),
    );
    expect(before.user).toBeNull();
    const inv = ok<{
      link: string;
      access: { user: { username: string; status: string } };
      sentTo: string | null;
    }>(await admin.post(`/group-housing/members/${people[0]!.id}/portal/invite`, {}));
    expect(inv.link).toMatch(/\/portal\/invite\?token=/);
    expect(inv.access.user.status).toBe('active');
    expect(inv.sentTo).toBe('01711-700000');
    token = decodeURIComponent(inv.link.split('token=')[1]!);
    username = inv.access.user.username;
    const u = await world.owner.db.execute<{
      kind: string;
      party_id: string;
      scope: string;
      keys: number;
    }>(sql`
      select u.kind, u.party_id, rp.scope, count(*) over ()::int as keys
      from users u join user_roles ur on ur.user_id = u.id join role_permissions rp on rp.role_id = ur.role_id
      where u.username = ${username}`);
    expect(u.rows.every((r) => r.kind === 'member' && r.scope === 'self')).toBe(true);
    expect(u.rows[0]!.keys).toBe(6);
  });

  it('the link sets the password once; then the member signs in', async () => {
    memberBrowser = new Browser(built.app);
    memberBrowser.ip = '203.0.113.173';
    await memberBrowser.get('/auth/csrf');
    const accepted = ok<{ username: string }>(
      await memberBrowser.post('/auth/invitation/accept', { token, password: PASSWORD }),
    );
    expect(accepted.username).toBe(username);
    const again = await memberBrowser.post('/auth/invitation/accept', {
      token,
      password: PASSWORD,
    });
    expect(again.status).toBe(400);
    expect((await memberBrowser.login(username, PASSWORD)).status).toBe(200);
    const me = ok<{ user: { kind: string }; permissions: string[] }>(
      await memberBrowser.get('/auth/me'),
    );
    expect(me.user.kind).toBe('member');
    expect(me.permissions.every((k) => k.startsWith('gh.portal.'))).toBe(true);
  });
});

describe('the member portal (AC: own data only)', () => {
  it('home and installments show the member’s own figures', async () => {
    const home = ok<{ member: { memberNo: string }; paidSoFar: string; recent: { id: string }[] }>(
      await memberBrowser.get('/group-housing/portal/home'),
    );
    expect(home.member.memberNo).toBe(people[0]!.memberNo);
    expect(home.paidSoFar).toBe('35000.00');
    expect(home.recent.map((r) => r.id)).toEqual([people[0]!.deposit]);
    const inst = ok<{ summary: { paid: string }; ledger: { credit: string }[] }>(
      await memberBrowser.get('/group-housing/portal/installments'),
    );
    expect(inst.summary.paid).toBe('35000.00');
    expect(inst.ledger).toHaveLength(1);
  });

  it('AC: another member’s receipt by its id is not found; their own is', async () => {
    ok(await memberBrowser.get(`/group-housing/portal/receipts/${people[0]!.deposit}`));
    const other = await memberBrowser.get(`/group-housing/portal/receipts/${people[1]!.deposit}`);
    expect(other.status).toBe(404);
    const unknown = await memberBrowser.get(`/group-housing/portal/receipts/${newId()}`);
    expect(unknown.status).toBe(404);
  });

  it('AC: office routes and the entity API are closed to members, even for their own ids', async () => {
    for (const path of [
      '/group-housing/projects',
      `/group-housing/projects/${projectId}/ledger/${people[1]!.roster}`,
      `/e/group_housing.member/${people[1]!.id}`,
      `/e/group_housing.member/${people[0]!.id}`,
      `/group-housing/deposits/${people[1]!.deposit}`,
    ]) {
      const res = await memberBrowser.get(path);
      expect(res.status, path).toBe(403);
      expect(ruleOf(res)).toBe('portal_only');
    }
  });

  it('the member changes their own contact details (audited)', async () => {
    const acc = ok<{ phone: string; email: string }>(
      await memberBrowser.patch('/group-housing/portal/account', {
        phone: '01811-123456',
        email: 'rahim@example.com',
      }),
    );
    expect(acc).toMatchObject({ phone: '01811-123456', email: 'rahim@example.com' });
    const audit = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_log where entity = 'group_housing.member' and record_id = ${people[0]!.id} and after::text like '%rahim@example.com%'`,
    );
    expect(audit.rows[0]!.n).toBe(1);
  });

  it('disabling ends access; a new invitation turns it on again', async () => {
    ok(await admin.post(`/group-housing/members/${people[0]!.id}/portal/disable`, {}));
    expect((await memberBrowser.get('/group-housing/portal/home')).status).toBe(401);
    expect((await memberBrowser.login(username, PASSWORD)).status).not.toBe(200);
    const inv = ok<{ access: { user: { status: string } } }>(
      await admin.post(`/group-housing/members/${people[0]!.id}/portal/invite`, {}),
    );
    expect(inv.access.user.status).toBe('active');
    expect((await memberBrowser.login(username, PASSWORD)).status).toBe(200);
  });
});
