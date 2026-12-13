// Agents & commissions (P5-13) and construction (P5-14) on a real database.
// P5-13: a rule's stages add up to 100%; a booking with an agent makes the commission when it is
// confirmed; stages are earned (accrued Dr commission expense / Cr agent payable) on confirm and
// when collections reach the threshold; an earned stage is paid by a payment voucher; a
// cancellation reverses what was earned and not paid.
// P5-14 AC "milestone triggers dues": progress that meets a milestone's trigger in every building
// reaches it and dates its waiting dues; the budget shows actuals by the project's cost centre.
import type {
  AddProgressResponse,
  CommissionDetail,
  ConstructionOverview,
  SaleDetail,
} from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import type { AccountingService } from '@nexus/module-accounting';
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
let accounting: AccountingService;
let projectId: string;
let planId: string;
let cashId: string;
let agentId: string;
const unitIds = new Map<string, string>();
const buildingIds: string[] = [];
const TODAY = todayIn('Asia/Dhaka');
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  const res = await admin.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}

async function balance(code: string, partyId?: string) {
  const r = await world.owner.db.execute<{ b: string }>(
    sql`select coalesce(sum(l.debit - l.credit), 0)::text as b
        from acc_voucher_lines l join acc_vouchers v on v.id = l.voucher_id
        join acc_accounts a on a.id = l.account_id
        where a.code = ${code} and v.posted_at is not null
        ${partyId ? sql`and l.party_id = ${partyId}` : sql``}`,
  );
  return new Decimal(r.rows[0]!.b).toFixed(2);
}

/** A confirmed booking for `code` with an agent; dues moved into the past. */
async function agentBooking(code: string, phone: string, agent: string | null) {
  const start = await salma.post('/real-estate/bookings', { unitId: unitIds.get(code) });
  const bookingId = (start.body as { id: string }).id;
  const party = await salma.post('/real-estate/applicants', { name: `Buyer ${code}`, phone });
  const v = async () =>
    ((await salma.get(`/real-estate/bookings/${bookingId}`)).body as { version: number }).version;
  const p = await salma.patch(`/real-estate/bookings/${bookingId}`, {
    version: await v(),
    applicants: [{ partyId: (party.body as { id: string }).id, role: 'primary' }],
    planId,
    agentId: agent,
  });
  expect(p.status, JSON.stringify(p.body)).toBe(200);
  await salma.post(`/real-estate/bookings/${bookingId}/ready`, { version: await v() });
  const c = await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
    transition: 'confirm',
  });
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return bookingId;
}

async function commissionOf(bookingId: string) {
  const r = await world.owner.db.execute<{ id: string }>(
    sql`select id from re_commissions where booking_id = ${bookingId}`,
  );
  const id = r.rows[0]?.id;
  if (!id) return null;
  const res = await salma.get(`/real-estate/commissions/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as CommissionDetail;
}

const receive = (bookingId: string, amount: string) =>
  salma.post('/real-estate/collections', {
    bookingId,
    receiptDate: TODAY,
    mode: 'cash',
    depositAccountId: cashId,
    amount,
  });

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  accounting = built.accounting!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.150';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const role = await admin.post('/admin/roles', { key: 'agents_sales', name: { en: 'Sales' } });
  const roleId = (role.body as { id: string }).id;
  const grants = [
    're.booking.read',
    're.booking.create',
    're.unit.read',
    're.project.read',
    'core.party.read',
    'core.party.create',
    'wf.booking.confirm',
    'wf.booking.convert',
    'wf.booking.cancel',
    're.schedule.reschedule',
    're.sale.read',
    're.collection.read',
    're.collection.create',
    're.collection.cancel',
    're.commission.read',
    're.commission.approve',
    're.construction.read',
    're.construction.create',
    're.construction.update',
  ];
  await admin.put(`/admin/roles/${roleId}/permissions`, {
    grants: grants.map((key) => ({ key, scope: 'company' })),
  });
  await admin.post(`/admin/users/${world.salesId}/roles`, { roleId, companyId: null });
  salma = new Browser(built.app);
  salma.ip = '203.0.113.151';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  cashId = accounts.items.find((a) => a.code === '1101')!.id;
  for (const [key, docType] of [
    ['bk', 're.booking'],
    ['sa', 're.sale'],
    ['mr', 're.money_receipt'],
  ] as const)
    await admin.post('/admin/number-series', {
      key,
      name: key,
      docType,
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
  agentId = (
    await create('core_admin.party', { code: 'AG-1', name: 'Prime Agents', party_type: 'agent' })
  ).id;
  projectId = (
    await create('real_estate.project', {
      code: 'CV',
      name: 'City View',
      project_type: 'apartment',
      milestones: [
        {
          key: 'roof_casting',
          name: 'Roof casting',
          work_package: 'roof_casting',
          trigger_percent: '100',
        },
      ],
    })
  ).id;
  for (const code of ['A', 'B']) {
    const b = await create('real_estate.building', {
      project_id: projectId,
      code,
      name: `Tower ${code}`,
      floors_count: 3,
    });
    buildingIds.push(b.id);
    await admin.post(`/real-estate/buildings/${b.id}/generate-units`, {
      positions: ['A', 'B'],
      fromLevel: 1,
      toLevel: 2,
      unitType: 'flat',
      sizeSft: '1000',
    });
  }
  const list = await create('real_estate.price_list', {
    project_id: projectId,
    name: 'Launch',
    effective_from: '2020-01-01',
    rates: [{ rate_per_sft: '10000' }],
  });
  await admin.post(`/real-estate/price-lists/${list.id}/apply`, {});
  const units = (await admin.get(`/real-estate/availability?projectId=${projectId}`)).body as {
    units: { id: string; code: string }[];
  };
  for (const u of units.units) unitIds.set(u.code, u.id);
  planId = (
    await create('real_estate.payment_plan', {
      code: 'P1',
      name: 'Plan',
      rounding: 'nearest_100',
      remainder_to: 'last',
      items: [
        { seq: 1, item_type: 'booking_money', basis: 'percent', value: '20' },
        { seq: 2, item_type: 'down_payment', basis: 'percent', value: '30', offset_days: 30 },
        {
          seq: 3,
          item_type: 'milestone',
          basis: 'percent',
          value: '50',
          milestone_key: 'roof_casting',
        },
      ],
    })
  ).id;
});

afterAll(async () => {
  await world?.close();
});

describe('commission rules and commissions (P5-13)', () => {
  it('a rule’s payout stages must add up to 100%', async () => {
    const bad = await admin.post('/e/real_estate.commission_rule', {
      name: 'Bad',
      basis: 'percent',
      value: '2',
      stages: [{ seq: 1, trigger: 'booking_confirmed', share_percent: '90' }],
    });
    expectError(bad, 400, 'VALIDATION_FAILED');
    await create('real_estate.commission_rule', {
      name: 'Agents 2%',
      project_id: projectId,
      basis: 'percent',
      value: '2',
      active: true,
      stages: [
        { seq: 1, trigger: 'booking_confirmed', share_percent: '50' },
        { seq: 2, trigger: 'collection_percent', threshold_percent: '30', share_percent: '50' },
      ],
    });
  });

  it('confirming earns the first stage; 30% collected earns the second; payout from cash', async () => {
    const bookingId = await agentBooking('A-1', '01711-700001', agentId);
    let c = (await commissionOf(bookingId))!;
    // 2% of 10,000,000 = 200,000 in two halves.
    expect(c).toMatchObject({
      total: '200000.00',
      earned: '100000.00',
      paid: '0.00',
      status: 'active',
    });
    expect(c.lines.map((l) => [l.trigger, l.amount, l.status])).toEqual([
      ['booking_confirmed', '100000.00', 'earned'],
      ['collection_percent', '100000.00', 'pending'],
    ]);
    expect(c.lines[0]!.accrualDocNo).toMatch(/^JV-/);
    expect(await balance('2104', agentId)).toBe('-100000.00');
    expect(await balance('5302')).toBe('100000.00');

    // Booking money (20%) does not reach 30%; another 10% does.
    expect((await receive(bookingId, '2000000')).status).toBe(201);
    expect((await commissionOf(bookingId))!.lines[1]!.status).toBe('pending');
    expect((await receive(bookingId, '1000000')).status).toBe(201);
    c = (await commissionOf(bookingId))!;
    expect(c).toMatchObject({ earned: '200000.00', collectedPercent: '30.00' });
    expect(await balance('2104', agentId)).toBe('-200000.00');

    const pay = await salma.post(`/real-estate/commissions/${c.id}/lines/${c.lines[0]!.id}/pay`, {
      date: TODAY,
      accountId: cashId,
      version: c.version,
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    expect(pay.body as CommissionDetail).toMatchObject({ paid: '100000.00' });
    expect(await balance('2104', agentId)).toBe('-100000.00');
    expectError(
      await salma.post(`/real-estate/commissions/${c.id}/lines/${c.lines[0]!.id}/pay`, {
        date: TODAY,
        accountId: cashId,
        version: (pay.body as CommissionDetail).version,
      }),
      409,
      'INVALID_STATE',
    );
  });

  it('a booking without an agent has no commission; cancelling reverses what was earned', async () => {
    const plain = await agentBooking('A-2', '01711-700002', null);
    expect(await commissionOf(plain)).toBeNull();

    const bookingId = await agentBooking('B-1', '01711-700003', agentId);
    expect((await commissionOf(bookingId))!.earned).toBe('100000.00');
    const before = await balance('2104', agentId);
    const cancel = await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
      transition: 'cancel',
      comment: 'Customer changed mind',
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    const c = (await commissionOf(bookingId))!;
    expect(c.status).toBe('cancelled');
    expect(c.lines.every((l) => l.status === 'cancelled')).toBe(true);
    expect(new Decimal(await balance('2104', agentId)).minus(before).toFixed(2)).toBe('100000.00');
  });
});

describe('construction (P5-14)', () => {
  let bookingId: string;
  let saleId: string;

  it('progress in every building reaches the milestone and dates its dues', async () => {
    bookingId = await agentBooking('B-2', '01711-700004', null);
    expect(
      (
        await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
          transition: 'convert',
        })
      ).status,
    ).toBe(200);
    saleId = (
      (await salma.get(`/real-estate/bookings/${bookingId}/sale`)).body as { sale: { id: string } }
    ).sale.id;
    const milestoneDue = () =>
      (salma.get(`/real-estate/sales/${saleId}`) as Promise<{ body: SaleDetail }>).then((r) =>
        r.body.schedule.find((d) => d.dueType === 'milestone'),
      );
    expect(await milestoneDue()).toMatchObject({ dueDate: null, status: 'awaiting_milestone' });

    const a = await salma.post(`/real-estate/projects/${projectId}/progress`, {
      buildingId: buildingIds[0],
      workPackage: 'roof_casting',
      percent: '100',
      date: day(-2),
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect((a.body as AddProgressResponse).reached).toEqual([]);
    expect((await milestoneDue())!.dueDate).toBeNull();

    const b = await salma.post(`/real-estate/projects/${projectId}/progress`, {
      buildingId: buildingIds[1],
      workPackage: 'roof_casting',
      percent: '100',
      date: day(-1),
      note: 'Tower B roof cast',
    });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const out = b.body as AddProgressResponse;
    // A-1, A-2 and B-2 are live; B-1 was cancelled.
    expect(out.reached).toEqual([{ key: 'roof_casting', name: 'Roof casting', dated: 3 }]);
    expect(out.overview.milestones[0]).toMatchObject({ key: 'roof_casting', reachedOn: day(-1) });
    expect(out.overview.packages[0]).toMatchObject({
      workPackage: 'roof_casting',
      average: '100.00',
    });
    expect(await milestoneDue()).toMatchObject({ dueDate: day(-1), status: 'overdue' });
    const revisions = ((await salma.get(`/real-estate/sales/${saleId}`)).body as SaleDetail)
      .revisions;
    expect(revisions[0]).toMatchObject({ kind: 'milestone' });

    expectError(
      await salma.post(`/real-estate/projects/${projectId}/progress`, {
        workPackage: 'lift',
        percent: '120',
        date: TODAY,
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('the budget by cost head shows actuals posted with the project’s cost centre', async () => {
    const accounts = (await admin.get('/accounting/accounts')).body as {
      items: { id: string; code: string }[];
    };
    const civil = accounts.items.find((a) => a.code === '5104')!.id;
    const set = await salma.put(`/real-estate/projects/${projectId}/budget`, {
      lines: [{ costHead: 'civil', accountId: civil, amount: '50000000' }],
    });
    expect(set.status, JSON.stringify(set.body)).toBe(200);
    const [cc] = (
      await world.owner.db.execute<{ id: string }>(
        sql`select cost_center_id as id from re_projects where id = ${projectId}`,
      )
    ).rows;
    await world.app.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${world.tenantId}, true)`);
      await accounting.post(
        {
          tx,
          tenantId: world.tenantId,
          companyId: world.companyId,
          companyIds: [world.companyId],
          userId: null,
        },
        {
          voucherType: 'payment',
          postingDate: TODAY,
          narration: 'Contractor bill',
          lines: [
            { accountId: civil, costCenterId: cc!.id, debit: '1250000' },
            { accountId: cashId, credit: '1250000' },
          ],
        },
      );
    });
    const o = (await salma.get(`/real-estate/projects/${projectId}/construction`))
      .body as ConstructionOverview;
    expect(o.budget.lines[0]).toMatchObject({
      costHead: 'civil',
      accountCode: '5104',
      budget: '50000000.00',
      actual: '1250000.00',
      variance: '48750000.00',
    });
    expect(o.budget.totals.actual).toBe('1250000.00');
    expectError(
      await salma.put(`/real-estate/projects/${projectId}/budget`, {
        lines: [
          { costHead: 'civil', accountId: civil, amount: '1' },
          { costHead: 'civil', accountId: civil, amount: '2' },
        ],
      }),
      400,
      'VALIDATION_FAILED',
    );
  });
});
