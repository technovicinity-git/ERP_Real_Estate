// Real estate inventory (P5-01, P5-02, P5-03, P5-06) on a real database.
// P5-01 AC: a unit's status changes only through the unit status service — the generic entity API
// refuses it and the database trigger refuses a raw UPDATE. P5-02 AC: landowner units are
// excluded from sale (not_for_sale, a hold is refused). P5-03 AC: the unit price is exact (rate
// row specificity, premiums, the stored total). P5-06 AC: of two simultaneous holds exactly one
// wins (the race test); holds expire through the job and release the unit.
import type { AvailabilityResponse, UnitPrice } from '@nexus/contracts';
import { type RepoContext, withTenant } from '@nexus/db';
import { coreAdminPublic } from '@nexus/module-core-admin';
import { RealEstateService } from '@nexus/module-real-estate';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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
let projectId: string;
let buildingId: string;
let partyId: string;
const unitIds = new Map<string, string>();

const repoOf = (tx: RepoContext['tx']): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId: world.companyId,
  companyIds: [world.companyId],
  userId: null,
});
const inTx = <T>(fn: (repo: RepoContext) => Promise<T>) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) => fn(repoOf(tx)));

/** The database's own message (drizzle wraps it as "Failed query: …" with the cause). */
const dbError = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: unknown) => `${(e as Error).message} ${(e as { cause?: Error }).cause?.message ?? ''}`,
  );

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>, who = admin): Promise<Row> {
  const res = await who.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}
const get = async (entity: string, id: string) =>
  ((await admin.get(`/e/${entity}/${id}`)).body as { data: Row }).data;
const unit = (code: string) => get('real_estate.unit', unitIds.get(code)!);

async function availability(who = admin, id = projectId) {
  const res = await who.get(`/real-estate/availability?projectId=${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as AvailabilityResponse;
}

async function grant(userId: string, grants: { key: string; scope: string }[]) {
  const role = await admin.post('/admin/roles', {
    key: `r_${Math.random().toString(36).slice(2, 8)}`,
    name: { en: 'R' },
  });
  const id = (role.body as { id: string }).id;
  const res = await admin.put(`/admin/roles/${id}/permissions`, { grants });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(
    (await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null })).status,
  ).toBe(200);
}

const hold = (who: Browser, code: string, extra: Record<string, unknown> = {}) =>
  who.post('/real-estate/holds', {
    unitId: unitIds.get(code),
    customerName: 'Karim Ahmed',
    phone: '01711000000',
    ...extra,
  });

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.90';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.91';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
  partyId = (
    await create('core_admin.party', {
      code: 'L-001',
      name: 'Abdul Malek',
      party_type: 'landowner',
    })
  ).id;
});

afterAll(async () => {
  await world?.close();
});

describe('projects, buildings, floors and units (P5-01)', () => {
  it('a project gets its cost centre; a building gets its floors', async () => {
    const p = await create('real_estate.project', {
      code: 'LV',
      name: 'Lake View Residency',
      project_type: 'apartment',
    });
    projectId = p.id;
    expect((await get('real_estate.project', p.id))['cost_center_id']).toEqual(expect.any(String));

    const b = await create('real_estate.building', {
      project_id: projectId,
      code: 'A',
      name: 'Tower A',
      floors_count: 6,
      basements: 1,
    });
    buildingId = b.id;
    const floors = (await availability()).buildings[0]!.floors;
    expect(floors.map((f) => f.label)).toEqual(['B1', 'G', '1', '2', '3', '4', '5']);
  });

  it('generates units floor by floor; existing codes are skipped', async () => {
    const res = await admin.post(`/real-estate/buildings/${buildingId}/generate-units`, {
      positions: ['A', 'B'],
      fromLevel: 1,
      toLevel: 5,
      unitType: 'flat',
      sizeSft: '1450',
      bedrooms: 3,
      facingByPosition: { A: 'south', B: 'north' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toEqual({ created: 10, skipped: 0 });
    const again = await admin.post(`/real-estate/buildings/${buildingId}/generate-units`, {
      positions: ['A'],
      fromLevel: 5,
      toLevel: 5,
      unitType: 'flat',
    });
    expect(again.body).toEqual({ created: 0, skipped: 1 });

    const grid = await availability();
    expect(grid.units).toHaveLength(10);
    for (const u of grid.units) unitIds.set(u.code, u.id);
    expect(grid.units.every((u) => u.status === 'available')).toBe(true);
    expect((await get('real_estate.project', projectId))['total_units']).toBe(10);
  });

  it('the status is not editable through the entity API', async () => {
    const u = await unit('A-1');
    const res = await admin.patch(`/e/real_estate.unit/${u.id}`, {
      status: 'sold',
      version: u.version,
    });
    // The field is read-only in metadata; the unit hook would refuse it too (`via_service`).
    const detail = expectError(res, 400, 'VALIDATION_FAILED').details?.[0];
    expect(detail?.path).toBe('status');
    expect(['read_only', 'via_service']).toContain(detail?.code);
    const created = await admin.post('/e/real_estate.unit', {
      project_id: projectId,
      building_id: buildingId,
      code: 'X-1',
      unit_type: 'shop',
      status: 'sold',
    });
    expect(['read_only', 'via_service']).toContain(
      expectError(created, 400, 'VALIDATION_FAILED').details?.[0]?.code,
    );
  });

  it('the database refuses a raw status update outside the service', async () => {
    const id = unitIds.get('A-1')!;
    expect(
      await dbError(
        inTx(({ tx }) => tx.execute(sql`update re_units set status = 'sold' where id = ${id}`)),
      ),
    ).toContain('only through the unit status service');
    expect((await unit('A-1'))['status']).toBe('available');
  });

  it('block and unblock need re.unit.block and a reason; history records them', async () => {
    const id = unitIds.get('B-5')!;
    expectError(
      await salma.post(`/real-estate/units/${id}/block`, { reason: 'Site office' }),
      403,
      'FORBIDDEN',
    );
    expectError(
      await admin.post(`/real-estate/units/${id}/block`, { reason: '' }),
      400,
      'VALIDATION_FAILED',
    );
    const blocked = await admin.post(`/real-estate/units/${id}/block`, { reason: 'Site office' });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
    expect(blocked.body).toMatchObject({ status: 'blocked' });
    expect((await unit('B-5'))['block_reason']).toBe('Site office');
    expectError(await hold(admin, 'B-5'), 409, 'UNIT_NOT_AVAILABLE');
    const back = await admin.post(`/real-estate/units/${id}/unblock`, {});
    expect(back.body).toMatchObject({ status: 'available' });
    const history = await inTx(({ tx }) =>
      tx.execute<{ from_status: string; to_status: string }>(
        sql`select from_status, to_status from re_unit_status_history where unit_id = ${id} order by changed_at, id`,
      ),
    );
    expect(history.rows.map((r) => `${r.from_status}>${r.to_status}`)).toEqual([
      'available>blocked',
      'blocked>available',
    ]);
    // The history is insert-only.
    expect(
      await dbError(
        inTx(({ tx }) => tx.execute(sql`delete from re_unit_status_history where unit_id = ${id}`)),
      ),
    ).toContain('insert-only');
  });
});

describe('price lists (P5-03)', () => {
  it('applying a list stores exact prices; the breakdown explains them', async () => {
    const list = await create('real_estate.price_list', {
      project_id: projectId,
      name: 'Launch 2026',
      effective_from: '2026-01-01',
      active: true,
      rates: [
        { rate_per_sft: '5000.00' },
        { building_id: buildingId, floor_from: 3, floor_to: 5, rate_per_sft: '5500.00' },
      ],
      rules: [
        { rule_type: 'floor', label: 'Floor 4+', floor_from: 4, basis: 'per_sft', value: '100' },
        {
          rule_type: 'facing',
          label: 'South facing',
          facing: 'south',
          basis: 'fixed',
          value: '100000',
        },
      ],
    });
    const applied = await admin.post(`/real-estate/price-lists/${list.id}/apply`, {});
    expect(applied.status, JSON.stringify(applied.body)).toBe(200);
    expect(applied.body).toEqual({ updated: 10, skipped: 0 });

    // A-5: 1450 × 5500 = 7,975,000 + floor 145,000 + south 100,000 = 8,220,000.00
    expect((await unit('A-5'))['total_price']).toBe('8220000.00');
    // B-1: 1450 × 5000 = 7,250,000.00, no premium
    expect((await unit('B-1'))['total_price']).toBe('7250000.00');

    const res = await admin.get(`/real-estate/units/${unitIds.get('A-5')}/price`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const price = res.body as UnitPrice;
    expect(price).toMatchObject({
      rateSource: 'price_list',
      ratePerSft: '5500.00',
      base: '7975000.00',
      premiumTotal: '245000.00',
      total: '8220000.00',
    });
    expect(price.premiums.map((p) => [p.label, p.amount])).toEqual([
      ['Floor 4+', '145000.00'],
      ['South facing', '100000.00'],
    ]);
    expect((await availability()).units.find((u) => u.code === 'A-5')!.total).toBe('8220000.00');
  });

  it('a rate row must name a building of the same project', async () => {
    const other = await create('real_estate.project', { code: 'GV', name: 'Green Valley' });
    const res = await admin.post('/e/real_estate.price_list', {
      project_id: other.id,
      name: 'Wrong',
      effective_from: '2026-01-01',
      rates: [{ building_id: buildingId, rate_per_sft: '1.00' }],
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });
});

describe('holds (P5-06)', () => {
  beforeAll(async () => {
    await grant(world.salesId, [
      { key: 're.unit.read', scope: 'all' },
      { key: 're.project.read', scope: 'all' },
      { key: 're.hold.create', scope: 'all' },
      { key: 're.hold.release', scope: 'all' },
    ]);
  });

  it('race: two simultaneous holds on one unit — exactly one wins', async () => {
    const results = await Promise.all([hold(admin, 'A-3'), hold(salma, 'A-3')]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409]);
    const loser = results.find((r) => r.status === 409)!;
    expect((loser.body as { error: { code: string } }).error.code).toBe('UNIT_NOT_AVAILABLE');
    const active = await inTx(({ tx }) =>
      tx.execute<{ n: number }>(
        sql`select count(*)::int as n from re_holds where unit_id = ${unitIds.get('A-3')!} and status = 'active'`,
      ),
    );
    expect(active.rows[0]!.n).toBe(1);
    expect((await unit('A-3'))['status']).toBe('held');
  });

  it('many simultaneous holds on many units: one hold per unit', async () => {
    const codes = ['A-1', 'A-2', 'B-2', 'B-3'];
    const results = await Promise.all(
      codes.flatMap((c) => [hold(admin, c), hold(salma, c), hold(admin, c)]),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(codes.length);
    expect(results.filter((r) => r.status === 409)).toHaveLength(codes.length * 2);
  });

  it('a hold names a customer, respects the maximum and needs the unit version', async () => {
    expectError(
      await salma.post('/real-estate/holds', { unitId: unitIds.get('B-4') }),
      400,
      'VALIDATION_FAILED',
    );
    const tooLong = await hold(salma, 'B-4', { hours: 500 });
    expect(expectError(tooLong, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('hours');
    expectError(await hold(salma, 'B-4', { version: 999 }), 409, 'VERSION_CONFLICT');

    const ok = await hold(salma, 'B-4', { hours: 24, holdMoney: '50000.00' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const body = ok.body as { hold: { expiresAt: string; heldAt: string }; unitVersion: number };
    expect(Date.parse(body.hold.expiresAt) - Date.parse(body.hold.heldAt)).toBe(24 * 3_600_000);
  });

  it('holder names show only with re.sale.read', async () => {
    const forSalma = (await availability(salma)).units.find((u) => u.code === 'B-4')!;
    expect(forSalma.status).toBe('held');
    expect(forSalma.hold).toMatchObject({ holderName: null });
    const forAdmin = (await availability()).units.find((u) => u.code === 'B-4')!;
    expect(forAdmin.hold?.holderName).toBe('Karim Ahmed');
  });

  it('a hold is not edited through the entity API; release makes the unit available', async () => {
    const holdId = (await availability()).units.find((u) => u.code === 'B-4')!.hold!.id;
    const h = await get('real_estate.hold', holdId);
    const edit = await admin.patch(`/e/real_estate.hold/${holdId}`, {
      status: 'released',
      version: h.version,
    });
    expect(edit.status).toBeGreaterThanOrEqual(400);
    const released = await salma.post(`/real-estate/holds/${holdId}/release`, {
      reason: 'Customer changed mind',
    });
    expect(released.status, JSON.stringify(released.body)).toBe(200);
    expect(released.body).toMatchObject({ status: 'released', unitStatus: 'available' });
    expectError(await salma.post(`/real-estate/holds/${holdId}/release`, {}), 409, 'INVALID_STATE');
    expect((await unit('B-4'))['status']).toBe('available');
  });

  it('the expiry job ends overdue holds and frees their units', async () => {
    const before = await availability();
    const held = before.units.filter((u) => u.status === 'held');
    expect(held.length).toBeGreaterThan(0);
    const later = new RealEstateService({
      coreAdmin: coreAdminPublic,
      now: () => new Date(Date.now() + 49 * 3_600_000),
    });
    const out = await inTx((repo) => later.expireHolds(repo));
    expect(out.expired).toBe(held.length);
    const after = await availability();
    for (const u of held) {
      const now = after.units.find((x) => x.id === u.id)!;
      expect(now.status).toBe('available');
      expect(now.hold).toBeNull();
    }
    expect(await inTx((repo) => later.expireHolds(repo))).toEqual({ expired: 0 });
  });
});

describe('landowner units (P5-02)', () => {
  let agreementId: string;

  it('allocated units are the landowner’s, not for sale, and can’t be held', async () => {
    const a = await create('real_estate.landowner_agreement', {
      project_id: projectId,
      agreement_no: 'LOA-01',
      agreement_date: '2026-03-01',
      ratio_developer: '60',
      ratio_landowner: '40',
      status: 'signed',
      parties: [{ party_id: partyId, share_percent: '100' }],
      allocations: [
        { unit_id: unitIds.get('B-1'), party_id: partyId },
        { unit_id: unitIds.get('B-2'), party_id: partyId },
      ],
    });
    agreementId = a.id;
    for (const code of ['B-1', 'B-2']) {
      const u = await unit(code);
      expect(u).toMatchObject({ status: 'not_for_sale', ownership: 'landowner' });
    }
    expectError(await hold(admin, 'B-1'), 409, 'UNIT_NOT_AVAILABLE');
    const grid = await availability();
    expect(grid.units.find((u) => u.code === 'B-1')).toMatchObject({
      status: 'not_for_sale',
      ownership: 'landowner',
    });
  });

  it('shares must add up to 100', async () => {
    const res = await admin.post('/e/real_estate.landowner_agreement', {
      project_id: projectId,
      agreement_no: 'LOA-02',
      agreement_date: '2026-03-01',
      ratio_developer: '60',
      ratio_landowner: '30',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
  });

  it('a held unit can’t be allocated', async () => {
    expect((await hold(admin, 'A-4')).status).toBe(201);
    const a = await get('real_estate.landowner_agreement', agreementId);
    const res = await admin.patch(`/e/real_estate.landowner_agreement/${agreementId}`, {
      version: a.version,
      allocations: [
        { unit_id: unitIds.get('B-1'), party_id: partyId },
        { unit_id: unitIds.get('B-2'), party_id: partyId },
        { unit_id: unitIds.get('A-4'), party_id: partyId },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect((res.body as { error: { rule?: string } }).error.rule).toBe('unit_not_available');
    expect((await unit('B-1'))['status']).toBe('not_for_sale');
  });

  it('terminating the agreement puts its units back on offer', async () => {
    const a = await get('real_estate.landowner_agreement', agreementId);
    const res = await admin.patch(`/e/real_estate.landowner_agreement/${agreementId}`, {
      version: a.version,
      status: 'terminated',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    for (const code of ['B-1', 'B-2']) {
      expect(await unit(code)).toMatchObject({ status: 'available', ownership: 'developer' });
    }
  });
});

describe('projects as data-assignment targets', () => {
  it('the admin finds projects by name and assigns a user to them', async () => {
    await create('real_estate.project', { code: 'RS', name: 'River Side', status: 'closed' });
    const targets = await admin.get('/admin/data-assignments/targets?kind=project&q=lake');
    expect(targets.status, JSON.stringify(targets.body)).toBe(200);
    expect(targets.body).toEqual({
      items: [{ id: projectId, code: 'LV', name: 'Lake View Residency' }],
    });
    // Closed projects aren't offered.
    const all = (await admin.get('/admin/data-assignments/targets?kind=project')).body as {
      items: { code: string }[];
    };
    expect(all.items.map((t) => t.code)).toEqual(['GV', 'LV']);
    const put = await admin.put(`/admin/users/${world.salesId}/data-assignments`, {
      kind: 'project',
      refIds: [projectId],
    });
    expect(put.status, JSON.stringify(put.body)).toBeLessThan(300);
    const list = (await admin.get(`/admin/users/${world.salesId}/data-assignments`)).body as {
      items: { refId: string; target: { name: string } | null }[];
    };
    expect(list.items.map((i) => [i.refId, i.target?.name])).toEqual([
      [projectId, 'Lake View Residency'],
    ]);
  });
});
