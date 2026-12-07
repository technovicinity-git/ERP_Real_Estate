// Group housing lands, members and Groups (P5b-02 AC: concurrent sell of one unit → one wins;
// landowner units unsellable. P5b-03 AC: duplicate NID/phone blocked; a stay decision copies the
// Group's members into the project roster; a person exists once across Groups).
import { newId, type RepoContext, withTenant } from '@nexus/db';
import type { GroupHousingService } from '@nexus/module-group-housing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

type Row = Record<string, unknown> & { id: string; version: number };

let world: AuthWorld;
let admin: Browser;
let gh: GroupHousingService;
let dealLand: Row;
let purchaseLand: Row;
const members: Record<string, string> = {};

const create = async (entity: string, values: Record<string, unknown>) => {
  const res = await admin.post(`/e/${entity}`, values);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
};
const get = async (entity: string, id: string) =>
  ((await admin.get(`/e/${entity}/${id}`)).body as { data: Row }).data;
const units = async (landId: string) =>
  (await admin.get(`/group-housing/lands/${landId}/units`)).body as {
    land: Record<string, unknown>;
    units: { id: string; code: string; ownerType: string; status: string; member: unknown }[];
  };
const repoOf = (tx: RepoContext['tx'], userId: string | null = null): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId: world.companyId,
  companyIds: [world.companyId],
  userId,
});
const inTx = <T>(fn: (repo: RepoContext) => Promise<T>, userId: string | null = null) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) => fn(repoOf(tx, userId)));
const transition = (id: string, key: string) =>
  admin.post(`/e/group_housing.group_decision/${id}/transition`, { transition: key });

async function register(name: string, phone: string, nid?: string) {
  const res = await admin.post('/group-housing/members', { name, phone, ...(nid ? { nid } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { member: { id: string; memberNo: string } }).member;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  gh = built.groupHousing!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.140';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  for (const [key, docType, format] of [
    ['lnd', 'gh.land', '{PREFIX}-{####}'],
    ['mem', 'gh.member', '{PREFIX}-{#####}'],
  ] as const) {
    const res = await admin.post('/admin/number-series', {
      key,
      name: key,
      docType,
      format,
      resetPolicy: 'never',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
});

afterAll(async () => {
  await world?.close();
});

describe('group lands and land units (P5b-02)', () => {
  it('a land gets its code from the series; units are generated with the landowner’s share', async () => {
    dealLand = await create('group_housing.land', {
      name: 'Lake View land',
      acquisition_type: 'deal',
      district: 'Dhaka',
      unit_price: '850000',
    });
    expect(String(dealLand['doc_no'])).toMatch(/^LND-\d{4}$/);
    const res = await admin.post(`/group-housing/lands/${dealLand.id}/units/generate`, {
      totalUnits: 10,
      ownerUnits: 2,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = res.body as {
      land: Record<string, unknown>;
      units: { ownerType: string; code: string }[];
    };
    expect(out.land).toMatchObject({
      totalUnits: 10,
      companyUnits: 8,
      ownerUnits: 2,
      status: 'selling',
    });
    expect(out.units.map((u) => u.ownerType).slice(-3)).toEqual([
      'company',
      'landowner',
      'landowner',
    ]);
    expect(out.units[0]!.code).toBe(`${String(dealLand['doc_no'])}/U-01`);
  });

  it('a purchased land has no landowner units', async () => {
    purchaseLand = await create('group_housing.land', {
      name: 'Hill Side',
      acquisition_type: 'purchase',
    });
    expectError(
      await admin.post(`/group-housing/lands/${purchaseLand.id}/units/generate`, {
        totalUnits: 5,
        ownerUnits: 1,
      }),
      422,
      'BUSINESS_RULE',
    );
    expect(
      (
        await admin.post(`/group-housing/lands/${purchaseLand.id}/units/generate`, {
          totalUnits: 4,
        })
      ).status,
    ).toBe(200);
  });

  it('landowner units can’t be reserved or sold — not even bypassing the service', async () => {
    const { units: list } = await units(dealLand.id);
    const owner = list.find((u) => u.ownerType === 'landowner')!;
    expectError(
      await admin.post('/group-housing/land-units/reserve', { unitIds: [owner.id] }),
      422,
      'BUSINESS_RULE',
    );
    const m = await register('Karim Mia', '01711-300001');
    members['karim'] = m.id;
    await expect(
      world.owner.db.execute(
        sql`update gh_land_units set status = 'sold', member_id = ${m.id} where id = ${owner.id}`,
      ),
    ).rejects.toThrow();
  });

  it('reserve and release; reserved units count on the land', async () => {
    const { units: list } = await units(dealLand.id);
    const ids = list.slice(0, 2).map((u) => u.id);
    const res = await admin.post('/group-housing/land-units/reserve', { unitIds: ids, hours: 24 });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((await units(dealLand.id)).land['unitsReserved']).toBe(2);
    // Reserving one of them again: already reserved.
    expectError(
      await admin.post('/group-housing/land-units/reserve', { unitIds: [ids[0]] }),
      422,
      'BUSINESS_RULE',
    );
    expect((await admin.post('/group-housing/land-units/release', { unitIds: ids })).status).toBe(
      200,
    );
    expect((await units(dealLand.id)).land['unitsReserved']).toBe(0);
  });

  it('two people selling the same unit at once: exactly one succeeds', async () => {
    const { units: list } = await units(dealLand.id);
    const unit = list.find((u) => u.ownerType === 'company' && u.status === 'available')!;
    const other = await register('Rahim Uddin', '01711-300002');
    members['rahim'] = other.id;
    const results = await Promise.allSettled([
      inTx((repo) => gh.sell(repo, { unitIds: [unit.id], memberId: members['karim']! })),
      inTx((repo) => gh.sell(repo, { unitIds: [unit.id], memberId: members['rahim']! })),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((failed.reason as { rule?: string }).rule).toBe('unit_unavailable');
    const after = (await units(dealLand.id)).units.find((u) => u.id === unit.id)!;
    expect(after.status).toBe('sold');
    expect((await units(dealLand.id)).land['unitsSold']).toBe(1);
  });
});

describe('members (P5b-03): a person is registered once', () => {
  it('numbers members and blocks a duplicate phone or NID', async () => {
    const m = await register('Salma Khatun', '01711-300003', '1990123456789');
    members['salma'] = m.id;
    expect(m.memberNo).toMatch(/^MEM-\d{5}$/);
    const byPhone = await admin.post('/group-housing/members', {
      name: 'Salma K.',
      phone: '+880 1711-300003',
    });
    expectError(byPhone, 422, 'BUSINESS_RULE');
    expect((byPhone.body as { error: { rule: string } }).error.rule).toBe('duplicate_member');
    const byNid = await admin.post('/group-housing/members', {
      name: 'Someone else',
      phone: '01811-999999',
      nid: '1990123456789',
    });
    expect((byNid.body as { error: { rule: string } }).error.rule).toBe('duplicate_member');
  });

  it('an existing person (a customer) is registered by choosing them, not twice', async () => {
    const party = await create('core_admin.party', {
      code: 'CUS-GH1',
      name: 'Jamal Hossain',
      phone: '01711-300004',
      party_type: 'customer',
    });
    const dup = await admin.post('/group-housing/members', { name: 'Jamal', phone: '01711300004' });
    expect((dup.body as { error: { rule: string } }).error.rule).toBe('duplicate_person');
    const res = await admin.post('/group-housing/members', { partyId: party.id });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    members['jamal'] = (res.body as { member: { id: string } }).member.id;
    const again = await admin.post('/group-housing/members', { partyId: party.id });
    expect((again.body as { error: { rule: string } }).error.rule).toBe('duplicate_member');
  });

  it('members aren’t created through the generic form', async () => {
    expectError(await admin.post('/e/group_housing.member', { notes: 'x' }), 422, 'BUSINESS_RULE');
  });
});

describe('Groups and decisions (P5b-03)', () => {
  let groupA: Row;
  let groupB: Row;

  it('the Group builder lists unit holders of the land; only they can join', async () => {
    const { units: list } = await units(dealLand.id);
    const free = list.filter((u) => u.ownerType === 'company' && u.status === 'available');
    await inTx((repo) =>
      gh.sell(repo, { unitIds: [free[0]!.id, free[1]!.id], memberId: members['salma']! }),
    );
    await inTx((repo) => gh.sell(repo, { unitIds: [free[2]!.id], memberId: members['rahim']! }));
    groupA = await create('group_housing.group', {
      code: 'LV-G1',
      name: 'Lake View Group 1',
      land_id: dealLand.id,
    });
    const preview = (await admin.get(`/group-housing/groups/${groupA.id}/preview`)).body as {
      candidates: { memberId: string; units: unknown[] }[];
      totals: Record<string, number>;
    };
    const salma = preview.candidates.find((c) => c.memberId === members['salma'])!;
    expect(salma.units).toHaveLength(2);
    expect(preview.totals).toMatchObject({ members: 0, landCompanyUnits: 8, landSold: 4 });
    // Jamal holds no units on this land.
    expectError(
      await admin.post(`/group-housing/groups/${groupA.id}/members`, {
        memberId: members['jamal'],
      }),
      422,
      'BUSINESS_RULE',
    );
    for (const k of ['salma', 'rahim', 'karim']) {
      const res = await admin.post(`/group-housing/groups/${groupA.id}/members`, {
        memberId: members[k],
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
    }
    const g = await get('group_housing.group', groupA.id);
    expect(g).toMatchObject({ status: 'assigned', members_count: 3, units_count: 4 });
  });

  it('a member is in one Group per land', async () => {
    groupB = await create('group_housing.group', {
      code: 'LV-G2',
      name: 'Lake View Group 2',
      land_id: dealLand.id,
    });
    const res = await admin.post(`/group-housing/groups/${groupB.id}/members`, {
      memberId: members['salma'],
    });
    expectError(res, 422, 'BUSINESS_RULE');
    expect((res.body as { error: { rule: string } }).error.rule).toBe('already_in_group');
    // Karim leaves Group 1 and joins Group 2; the history stays on Group 1.
    expect(
      (
        await admin.post(`/group-housing/groups/${groupA.id}/members/${members['karim']}/remove`, {
          reason: 'Moved to Group 2',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await admin.post(`/group-housing/groups/${groupB.id}/members`, {
          memberId: members['karim'],
        })
      ).status,
    ).toBe(200);
    const preview = (await admin.get(`/group-housing/groups/${groupA.id}/preview`)).body as {
      history: { memberId: string }[];
    };
    expect(preview.history.map((h) => h.memberId)).toEqual([members['karim']]);
  });

  it('stay needs a group project; approving copies the members into the roster', async () => {
    const decision = await create('group_housing.group_decision', {
      group_id: groupA.id,
      trigger: 'Lake View land moves into a project',
      decision: 'stay',
      decided_on: '2026-12-01',
    });
    // One open decision per Group.
    expectError(
      await admin.post('/e/group_housing.group_decision', {
        group_id: groupA.id,
        trigger: 'Again',
        decision: 'exit',
        decided_on: '2026-12-01',
      }),
      422,
      'BUSINESS_RULE',
    );
    expect((await transition(decision.id, 'record')).status).toBe(200);
    expect((await get('group_housing.group', groupA.id))['status']).toBe('decision_pending');
    // No project yet.
    expectError(await transition(decision.id, 'approve'), 422, 'BUSINESS_RULE');
    const project = await create('real_estate.project', {
      code: 'LVG',
      name: 'Lake View Group Project',
      delivery_model: 'group',
    });
    await world.owner.db.execute(
      sql`update gh_lands set project_id = ${project.id} where id = ${dealLand.id}`,
    );
    const res = await transition(decision.id, 'approve');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const roster = await world.owner.db.execute<{ member_id: string; units_count: number }>(
      sql`select member_id, units_count from gh_roster where project_id = ${project.id} order by units_count desc`,
    );
    expect(roster.rows).toEqual([
      { member_id: members['salma'], units_count: 2 },
      { member_id: members['rahim'], units_count: 1 },
    ]);
    expect(await get('group_housing.group', groupA.id)).toMatchObject({
      status: 'stayed',
      project_id: project.id,
    });
    expect((await get('group_housing.member', members['salma']!))['status']).toBe('active');
    expect((await get('group_housing.group_decision', decision.id))['members_copied']).toBe(2);
    // The Group is locked: membership now changes through the roster.
    expectError(
      await admin.post(`/group-housing/groups/${groupA.id}/members/${members['salma']}/remove`, {
        reason: 'Too late',
      }),
      422,
      'BUSINESS_RULE',
    );
  });

  it('exit ends the Group’s membership', async () => {
    const decision = await create('group_housing.group_decision', {
      group_id: groupB.id,
      trigger: 'Lake View land moves into a project',
      decision: 'exit',
      decided_on: '2026-12-02',
    });
    expect((await transition(decision.id, 'record')).status).toBe(200);
    expect((await transition(decision.id, 'approve')).status).toBe(200);
    expect(await get('group_housing.group', groupB.id)).toMatchObject({
      status: 'exited',
      members_count: 0,
    });
    const left = await world.owner.db.execute<{ left_on: string | null }>(
      sql`select left_on::text from gh_group_members where group_id = ${groupB.id}`,
    );
    expect(left.rows.every((r) => r.left_on === '2026-12-02')).toBe(true);
    void newId;
  });
});
