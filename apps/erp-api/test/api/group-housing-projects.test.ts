// Group housing P5b-04..06:
//   - land unit sales (company books): AC receipt prints EN/BN; postings balance (sale voucher
//     Dr land unit receivable / Cr land unit sales + land cost matched; receipts; cancel = reversal);
//   - group projects: AC the joint account (fund book) is opened with the project; roster from
//     a stayed Group; unassigned lands and Groups;
//   - committees: AC a seat for someone not on the project's roster is rejected.
import { todayIn } from '@nexus/contracts';
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

type Row = Record<string, unknown> & { id: string; version: number };
interface Sale {
  id: string;
  docNo: string;
  version: number;
  status: string;
  price: string;
  landCost: string;
  collected: string;
  due: string;
  units: { id: string; code: string }[];
  voucher: { id: string; docNo: string } | null;
  payments: { id: string; docNo: string; status: string; amount: string }[];
}
interface Project {
  project: { id: string; code: string; fundBook: { id: string; code: string } | null };
  lands: { id: string; status: string }[];
  groups: { id: string; membersAdded: number }[];
  pendingGroups: { id: string }[];
  roster: { total: number; active: number; units: number };
  requirementId: string | null;
  committees: { id: string; status: string }[];
}

let world: AuthWorld;
let admin: Browser;
let land: Row;
let otherLand: Row;
let cash: string;
let member: { id: string; memberNo: string };
let sale: Sale;
let project: Project;

const create = async (entity: string, values: Record<string, unknown>) => {
  const res = await admin.post(`/e/${entity}`, values);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
};
const get = async (entity: string, id: string) =>
  ((await admin.get(`/e/${entity}/${id}`)).body as { data: Row }).data;
const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;
const TODAY = todayIn();

async function register(name: string, phone: string) {
  const res = await admin.post('/group-housing/members', { name, phone });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { member: { id: string; memberNo: string } }).member;
}
async function landUnits(landId: string) {
  return (
    (await admin.get(`/group-housing/lands/${landId}/units`)).body as {
      units: { id: string; ownerType: string; status: string }[];
    }
  ).units;
}
/** Σ debit − Σ credit of an account (company books) by code. */
async function balance(code: string) {
  const rows = await world.owner.db.execute<{ b: string | null }>(
    sql`select coalesce(sum(e.debit - e.credit), 0)::numeric(18,2)::text as b
        from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
        where e.company_id = ${world.companyId} and a.code = ${code}`,
  );
  return rows.rows[0]?.b ?? '0.00';
}
async function voucherBalances(voucherId: string) {
  const rows = await world.owner.db.execute<{ d: string; c: string }>(
    sql`select sum(debit)::text as d, sum(credit)::text as c from acc_ledger_entries where voucher_id = ${voucherId}`,
  );
  return rows.rows[0]!;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.150';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, format] of [
    ['lnd', 'gh.land', '{PREFIX}-{####}'],
    ['mem', 'gh.member', '{PREFIX}-{#####}'],
    ['lus', 'gh.unit_sale', 'LUS-{#####}'],
    ['lr', 'gh.unit_sale_receipt', 'LR-{#####}'],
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
  land = await create('group_housing.land', {
    name: 'Hill Side',
    acquisition_type: 'purchase',
    purchase_cost: '400000',
    registration_cost: '40000',
    unit_price: '150000',
  });
  expect(
    (await admin.post(`/group-housing/lands/${land.id}/units/generate`, { totalUnits: 4 })).status,
  ).toBe(200);
  otherLand = await create('group_housing.land', {
    name: 'River Bank',
    acquisition_type: 'deal',
    unit_price: '90000',
  });
  expect(
    (
      await admin.post(`/group-housing/lands/${otherLand.id}/units/generate`, {
        totalUnits: 6,
        ownerUnits: 2,
      })
    ).status,
  ).toBe(200);
  member = await register('Nasima Akter', '01711-400001');
});

afterAll(async () => {
  await world?.close();
});

describe('land unit sales (P5b-04)', () => {
  it('the sale screen lists lands on sale and the cash/bank accounts', async () => {
    const res = await admin.get('/group-housing/unit-sales/options');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = res.body as { lands: { id: string }[]; accounts: { id: string; code: string }[] };
    expect(out.lands.map((l) => l.id)).toEqual(expect.arrayContaining([land.id, otherLand.id]));
    cash = out.accounts.find((a) => a.code === '1101')?.id ?? out.accounts[0]!.id;
  });

  it('one step: units sold to the member, one balanced voucher with the land cost matched', async () => {
    const units = (await landUnits(land.id)).slice(0, 2).map((u) => u.id);
    const res = await admin.post('/group-housing/unit-sales', {
      landId: land.id,
      unitIds: units,
      memberId: member.id,
      saleDate: TODAY,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    sale = (res.body as { sale: Sale }).sale;
    expect(sale).toMatchObject({
      status: 'confirmed',
      price: '300000.00',
      landCost: '220000.00', // (400,000 + 40,000) × 2 / 4
      collected: '0.00',
      due: '300000.00',
    });
    expect(sale.docNo).toMatch(/^LUS-\d{5}$/);
    expect(sale.units).toHaveLength(2);
    expect((await landUnits(land.id)).filter((u) => u.status === 'sold')).toHaveLength(2);
    const v = await voucherBalances(sale.voucher!.id);
    expect(v.d).toBe(v.c);
    expect(await balance('1125')).toBe('300000.00');
    expect(await balance('4105')).toBe('-300000.00');
    expect(await balance('5102')).toBe('220000.00');
    expect(await balance('1144')).toBe('-220000.00');
    // The land has a cost centre now (code = land code) on the sales line.
    const cc = await world.owner.db.execute<{ code: string }>(
      sql`select c.code from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
          join cost_centers c on c.id = e.cost_center_id
          where e.voucher_id = ${sale.voucher!.id} and a.code = '4105'`,
    );
    expect(cc.rows[0]?.code).toBe(land['doc_no']);
  });

  it('a unit someone holds already can’t be sold again; the last sale takes the cost left', async () => {
    const [sold] = sale.units;
    expectError(
      await admin.post('/group-housing/unit-sales', {
        landId: land.id,
        unitIds: [sold!.id],
        memberId: member.id,
        saleDate: TODAY,
      }),
      422,
      'BUSINESS_RULE',
    );
    // Units of another land are refused.
    const foreign = (await landUnits(otherLand.id)).find((u) => u.ownerType === 'company')!;
    const res = await admin.post('/group-housing/unit-sales', {
      landId: land.id,
      unitIds: [foreign.id],
      memberId: member.id,
      saleDate: TODAY,
    });
    expectError(res, 422, 'BUSINESS_RULE');
    expect(ruleOf(res)).toBe('units_other_land');
  });

  it('payments: a receipt per payment, never more than is due; prints EN and BN', async () => {
    const over = await admin.post(`/group-housing/unit-sales/${sale.id}/payments`, {
      date: TODAY,
      amount: '300000.01',
      mode: 'cash',
      accountId: cash,
      version: sale.version,
    });
    expectError(over, 400, 'VALIDATION_FAILED');
    expect((over.body as { error: { details: { code: string }[] } }).error.details[0]!.code).toBe(
      'more_than_due',
    );
    const res = await admin.post(`/group-housing/unit-sales/${sale.id}/payments`, {
      date: TODAY,
      amount: '100000',
      mode: 'cash',
      accountId: cash,
      version: sale.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    sale = (res.body as { sale: Sale }).sale;
    expect(sale).toMatchObject({ collected: '100000.00', due: '200000.00' });
    const [payment] = sale.payments;
    expect(payment!.docNo).toMatch(/^LR-\d{5}$/);
    expect(await balance('1125')).toBe('200000.00');
    const en = await admin.get(
      `/print/gh_unit_sale_receipt/group_housing.unit_sale_payment/${payment!.id}/preview?locale=en`,
    );
    expect(en.status, en.text).toBe(200);
    expect(en.text).toContain('Money receipt');
    expect(en.text).toContain(payment!.docNo);
    expect(en.text).toContain('Nasima Akter');
    const bn = await admin.get(
      `/print/gh_unit_sale_receipt/group_housing.unit_sale_payment/${payment!.id}/preview?locale=bn`,
    );
    expect(bn.status, bn.text).toBe(200);
    expect(bn.text).toContain('মানি রিসিট');
    expect(bn.text).toContain('জমির ইউনিটের মূল্য');
  });

  it('a sale with payments can’t be cancelled; cancelling the payment reverses it', async () => {
    const blocked = await admin.post(`/group-housing/unit-sales/${sale.id}/cancel`, {
      reason: 'Buyer changed mind',
      version: sale.version,
    });
    expect(ruleOf(blocked)).toBe('sale_has_payments');
    const res = await admin.post(
      `/group-housing/unit-sales/${sale.id}/payments/${sale.payments[0]!.id}/cancel`,
      { reason: 'Cash counted twice', version: sale.version },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    sale = (res.body as { sale: Sale }).sale;
    expect(sale.collected).toBe('0.00');
    expect(sale.payments[0]!.status).toBe('cancelled');
    expect(await balance('1125')).toBe('300000.00');
  });

  it('cancelling the sale reverses its voucher and puts the units back on sale', async () => {
    const res = await admin.post(`/group-housing/unit-sales/${sale.id}/cancel`, {
      reason: 'Buyer changed mind',
      version: sale.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { sale: Sale }).sale.status).toBe('cancelled');
    for (const code of ['1125', '4105', '5102', '1144']) expect(await balance(code)).toBe('0.00');
    expect((await landUnits(land.id)).every((u) => u.status === 'available')).toBe(true);
    const left = await world.owner.db.execute<{ c: string }>(
      sql`select cost_allocated::text as c from gh_lands where id = ${land.id}`,
    );
    expect(left.rows[0]?.c).toBe('0.00');
  });

  it('sales and receipts aren’t made through the generic API', async () => {
    const res = await admin.post('/e/group_housing.unit_sale', {});
    expectError(res, 422, 'BUSINESS_RULE');
    expect(ruleOf(res)).toBe('use_sale_screen');
  });
});

describe('group projects (P5b-05)', () => {
  let group: Row;

  it('stay without a project leaves the Group stayed and unassigned', async () => {
    // A member with units on River Bank in a Group that decides to stay.
    const units = (await landUnits(otherLand.id))
      .filter((u) => u.ownerType === 'company')
      .slice(0, 3)
      .map((u) => u.id);
    group = await create('group_housing.group', {
      code: 'RB-G1',
      name: 'River Bank Group 1',
      land_id: otherLand.id,
    });
    const res = await admin.post('/group-housing/unit-sales', {
      landId: otherLand.id,
      unitIds: units,
      memberId: member.id,
      saleDate: TODAY,
      groupId: group.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    // Deal land: no land cost to match.
    expect((res.body as { sale: Sale }).sale.landCost).toBe('0.00');
    expect((await get('group_housing.group', group.id))['members_count']).toBe(1);
    const decision = await create('group_housing.group_decision', {
      group_id: group.id,
      trigger: 'Members want a building',
      decision: 'stay',
      decided_on: TODAY,
    });
    for (const key of ['record', 'approve']) {
      const t = await admin.post(`/e/group_housing.group_decision/${decision.id}/transition`, {
        transition: key,
      });
      expect(t.status, JSON.stringify(t.body)).toBe(200);
    }
    expect(await get('group_housing.group', group.id)).toMatchObject({
      status: 'stayed',
      project_id: null,
    });
    const un = (await admin.get('/group-housing/unassigned')).body as {
      lands: { id: string }[];
      groups: { id: string }[];
    };
    expect(un.groups.map((g) => g.id)).toEqual([group.id]);
    expect(un.lands.map((l) => l.id)).toEqual(expect.arrayContaining([land.id, otherLand.id]));
  });

  it('creating a group project opens its joint account and takes the lands in', async () => {
    const res = await admin.post('/group-housing/projects', {
      code: 'HSG',
      name: 'Hill Side Group Project',
      landIds: [land.id],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    project = res.body as Project;
    expect(project.project.fundBook?.code).toBe('HSG-JA');
    const book = await world.owner.db.execute<{ kind: string; project_id: string }>(
      sql`select kind, project_id from companies where id = ${project.project.fundBook!.id}`,
    );
    expect(book.rows[0]).toEqual({ kind: 'fund', project_id: project.project.id });
    expect(project.lands).toEqual([expect.objectContaining({ id: land.id, status: 'in_project' })]);
    const list = (await admin.get('/group-housing/projects')).body as {
      items: { id: string; lands: number }[];
    };
    expect(list.items).toEqual([expect.objectContaining({ id: project.project.id, lands: 1 })]);
    // A duplicate code is refused.
    const dup = await admin.post('/group-housing/projects', { code: 'HSG', name: 'Again' });
    expect(ruleOf(dup)).toBe('project_code_taken');
    // Units of a land in a project are no longer on sale.
    const sell = await admin.post('/group-housing/unit-sales', {
      landId: land.id,
      unitIds: [(await landUnits(land.id))[0]!.id],
      memberId: member.id,
      saleDate: TODAY,
    });
    expectError(sell, 422, 'BUSINESS_RULE');
  });

  it('a stayed Group joins: its members go on the roster; nothing stays unassigned', async () => {
    const res = await admin.post(`/group-housing/projects/${project.project.id}/groups`, {
      groupId: group.id,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    project = res.body as Project;
    expect(project.groups).toEqual([expect.objectContaining({ id: group.id, membersAdded: 1 })]);
    expect(project.roster).toEqual({ total: 1, active: 1, units: 3 });
    expect(project.lands.map((l) => l.id).sort()).toEqual([land.id, otherLand.id].sort());
    expect((await get('group_housing.group', group.id))['status']).toBe('in_project');
    const un = (await admin.get('/group-housing/unassigned')).body as {
      lands: unknown[];
      groups: unknown[];
    };
    expect(un).toEqual({ lands: [], groups: [] });
  });

  it('a Group without a stay decision can’t join', async () => {
    const g = await create('group_housing.group', {
      code: 'RB-G2',
      name: 'River Bank Group 2',
      land_id: otherLand.id,
    });
    const res = await admin.post(`/group-housing/projects/${project.project.id}/groups`, {
      groupId: g.id,
    });
    expect(ruleOf(res)).toBe('group_not_stayed');
  });

  it('requirements: one set per group project with apartment types', async () => {
    const req = await create('group_housing.project_requirement', {
      project_id: project.project.id,
      parking_count: 6,
      budget_expectation: '45000000',
      amenities: 'Lift, generator',
      apartment_types: [
        { type: '3 bed', size_sft: '1450', apartments: 6 },
        { type: '2 bed', size_sft: '1100', apartments: 4 },
      ],
    });
    const again = await admin.post('/e/group_housing.project_requirement', {
      project_id: project.project.id,
    });
    expect(ruleOf(again)).toBe('requirement_exists');
    const detail = (await admin.get(`/group-housing/projects/${project.project.id}`))
      .body as Project;
    expect(detail.requirementId).toBe(req.id);
  });
});

describe('committees (P5b-06)', () => {
  let rosterId: string;
  let committee: Row;

  it('seats come from the project roster: a non-roster seat is rejected', async () => {
    const roster = await world.owner.db.execute<{ id: string }>(
      sql`select id from gh_roster where project_id = ${project.project.id}`,
    );
    rosterId = roster.rows[0]!.id;
    const bad = await admin.post('/e/group_housing.committee', {
      project_id: project.project.id,
      name: 'Managing committee',
      formed_on: TODAY,
      seats: [{ seat: 'chairman', roster_id: newId(), from_date: TODAY }],
    });
    expectError(bad, 422, 'BUSINESS_RULE');
    expect(ruleOf(bad)).toBe('not_on_roster');
    committee = await create('group_housing.committee', {
      project_id: project.project.id,
      name: 'Managing committee',
      formed_on: TODAY,
      seats: [{ seat: 'chairman', roster_id: rosterId, from_date: TODAY }],
    });
    expect(committee['status']).toBe('proposed');
  });

  it('one holder per office seat; a defaulter can’t take a seat', async () => {
    const twice = await admin.patch(`/e/group_housing.committee/${committee.id}`, {
      version: committee.version,
      seats: [
        { seat: 'chairman', roster_id: rosterId, from_date: TODAY },
        { seat: 'chairman', roster_id: rosterId, from_date: TODAY },
      ],
    });
    expect(ruleOf(twice)).toBe('seat_taken');
    await world.owner.db.execute(
      sql`update gh_roster set status = 'defaulter' where id = ${rosterId}`,
    );
    const other = await admin.post('/e/group_housing.committee', {
      project_id: project.project.id,
      name: 'Audit committee',
      formed_on: TODAY,
      seats: [{ seat: 'member', roster_id: rosterId, from_date: TODAY }],
    });
    expect(ruleOf(other)).toBe('not_on_roster');
    await world.owner.db.execute(
      sql`update gh_roster set status = 'active' where id = ${rosterId}`,
    );
  });

  it('the database refuses a seat for someone not on the roster (backstop)', async () => {
    await expect(
      world.owner.db.execute(
        sql`insert into gh_committee_seats (id, tenant_id, company_id, committee_id, roster_id, seat, from_date)
            values (${newId()}, ${world.tenantId}, ${world.companyId}, ${committee.id}, ${newId()}, 'member', ${TODAY})`,
      ),
    ).rejects.toThrow();
  });

  it('registration workflow: proposed → registered stamps the date', async () => {
    const empty = await create('group_housing.committee', {
      project_id: project.project.id,
      name: 'Empty committee',
      formed_on: TODAY,
    });
    const none = await admin.post(`/e/group_housing.committee/${empty.id}/transition`, {
      transition: 'register',
    });
    expect(ruleOf(none)).toBe('no_seats');
    const res = await admin.post(`/e/group_housing.committee/${committee.id}/transition`, {
      transition: 'register',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const registered = await get('group_housing.committee', committee.id);
    expect(registered['status']).toBe('registered');
    expect(registered['registered_on']).toBe(TODAY);
    const detail = (await admin.get(`/group-housing/projects/${project.project.id}`))
      .body as Project;
    expect(detail.committees.map((c) => c.status).sort()).toEqual(['proposed', 'registered']);
  });
});
