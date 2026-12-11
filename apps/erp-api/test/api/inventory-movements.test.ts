// Inventory P6-05 (08-MODULES/purchase-inventory.md "Inventory"): issues to projects, transfers,
// adjustments and stock counts — each numbered when created, a draft shows estimates at the
// average cost, posting makes the stock moves and one voucher, cancelling reverses both:
//   - issue: Dr project WIP 1142 (the project's cost centre) / Cr inventory 1141 (the place's);
//     the project defaults to the site's; more than on hand is refused at the line;
//   - transfer: out and in at the same value; Dr / Cr 1141 between cost centres, no voucher on
//     the same one; refused to the same place; not cancelled once the stock was used there;
//   - adjustment (approved): out at the average, in at the rate or the average; netted against
//     5108 on the warehouse's cost centre, posted on the day it is approved;
//   - stock count (approved): load takes what the system holds, the snapshot can't be typed;
//     submitting needs every line counted; the differences go in and out like an adjustment.
import { todayIn } from '@nexus/contracts';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

type Row = Record<string, unknown> & { id: string; version: number };
type Lines = (Record<string, unknown> & { id: string })[];

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
/** Submits adjustments and counts; admin approves (no self-approval). */
let keeper: Browser;
const TODAY = todayIn();

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(422);
  return (res.body as { error: { rule?: string } }).error.rule;
};
const detail = (res: { body: unknown }) =>
  (res.body as { error: { details?: { path: string; code: string }[] } }).error.details?.[0];
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  return ok<{ data: Row }>(await admin.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await admin.get(`/e/${entity}/${id}`)).data;
}
const transition = (
  entity: string,
  id: string,
  transition: string,
  comment?: string,
  as: Browser = admin,
) => as.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  ok(await admin.post(`/approvals/${req!.id}/approve`, {}));
}

/** Voucher lines of a document's posting: [code, debit, credit, cost centre]. */
async function postingOf(sourceId: string, reversal = false) {
  const r = await world.owner.db.execute<{
    code: string;
    debit: string;
    credit: string;
    cost_center_id: string | null;
  }>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit, l.cost_center_id
    from acc_vouchers v
    join acc_voucher_lines l on l.voucher_id = v.id
    join acc_accounts a on a.id = l.account_id
    where v.source_id = ${sourceId} and v.status = 'posted'
      and (v.reversal_of is ${reversal ? sql`not null` : sql`null`})
    order by l.line_no`);
  return r.rows.map((l) => [l.code, l.debit, l.credit, l.cost_center_id]);
}
async function stockOf(warehouseId: string, itemId: string) {
  const r = await world.owner.db.execute<{ qty: string; value: string }>(sql`
    select qty::text as qty, value::text as value from inv_stock_balances
    where warehouse_id = ${warehouseId} and item_id = ${itemId}`);
  return r.rows[0] ?? { qty: '0.0000', value: '0.00' };
}

let kg: Row, bag: Row, job: Row;
let cement: Row, rod: Row, labour: Row;
let store: Row, store2: Row, gul: Row, ban: Row;
let ccStore: string, ccGul: string, ccBan: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.196';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['os', 'inv.opening', 'OS'],
    ['si', 'inv.issue', 'SI'],
    ['st', 'inv.transfer', 'ST'],
    ['adj', 'inv.adjustment', 'ADJ'],
    ['sc', 'inv.count', 'SC'],
  ] as const)
    ok(
      await admin.post('/admin/number-series', {
        key,
        name: key,
        docType,
        format: `${prefix}-{#####}`,
        resetPolicy: 'never',
      }),
      201,
    );
  ccStore = (
    await create('core_admin.cost_center', {
      code: 'HO-STORE',
      name: 'Central store',
      cc_type: 'department',
    })
  ).id;
  ccGul = (await create('core_admin.cost_center', { code: 'P-GUL', name: 'Gulshan Tower' })).id;
  ccBan = (await create('core_admin.cost_center', { code: 'P-BAN', name: 'Banani Heights' })).id;
  kg = await create('inventory.uom', { code: 'kg', name: 'Kilogram' });
  bag = await create('inventory.uom', { code: 'bag', name: 'Bag', whole_only: true });
  job = await create('inventory.uom', { code: 'job', name: 'Job', whole_only: true });
  cement = await create('inventory.item', {
    code: 'CEM-OPC',
    name: 'Cement (OPC)',
    base_uom_id: kg.id,
    conversions: [{ uom_id: bag.id, factor: '50' }],
  });
  rod = await create('inventory.item', { code: 'MS-ROD', name: 'MS rod', base_uom_id: kg.id });
  labour = await create('inventory.item', {
    code: 'LAB',
    name: 'Labour',
    item_type: 'service',
    base_uom_id: job.id,
  });
  store = await create('inventory.warehouse', {
    code: 'CS',
    name: 'Central store',
    cost_center_id: ccStore,
  });
  store2 = await create('inventory.warehouse', {
    code: 'CS2',
    name: 'Central store annex',
    cost_center_id: ccStore,
  });
  gul = await create('inventory.warehouse', {
    code: 'GUL',
    name: 'Gulshan site',
    kind: 'site',
    cost_center_id: ccGul,
  });
  ban = await create('inventory.warehouse', {
    code: 'BAN',
    name: 'Banani site',
    kind: 'site',
    cost_center_id: ccBan,
  });
  // The store holds 100 bags of cement at 550 (5,000 kg at 11) and 2,000 kg of rod at 95.50.
  const opening = await create('inventory.stock_opening', {
    opening_date: TODAY,
    warehouse_id: store.id,
    lines: [
      { item_id: cement.id, uom_id: bag.id, qty: '100', rate: '550' },
      { item_id: rod.id, qty: '2000', rate: '95.5' },
    ],
  });
  ok(await transition('inventory.stock_opening', opening.id, 'post'));

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'keeper', name: { en: 'Store keeper' } }),
    201,
  );
  const grants = [
    'inv.adjustment.read',
    'inv.adjustment.update',
    'inv.count.read',
    'inv.count.update',
    'wf.stock_adjustment.submit',
    'wf.stock_count.submit',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  keeper = new Browser(built.app);
  keeper.ip = '203.0.113.197';
  expect((await keeper.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('issues to projects', () => {
  it('a service is not issued from stock', async () => {
    const res = await admin.post('/e/inventory.stock_issue', {
      issue_date: TODAY,
      warehouse_id: store.id,
      cost_center_id: ccGul,
      lines: [{ item_id: labour.id, qty: '1' }],
    });
    expect(res.status).toBe(400);
    expect(detail(res)).toMatchObject({ path: 'lines[0].item_id', code: 'not_stock_item' });
  });

  it('a draft shows the estimate; posting charges the project’s WIP from the store', async () => {
    const draft = await create('inventory.stock_issue', {
      issue_date: TODAY,
      warehouse_id: store.id,
      cost_center_id: ccGul,
      issued_to: 'Site engineer Karim',
      purpose: 'Level 3 slab',
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '10' }],
    });
    const saved = await get('inventory.stock_issue', draft.id);
    expect(saved).toMatchObject({
      doc_no: 'SI-00001',
      status: 'draft',
      line_count: 1,
      total_value: '5500.00',
    });
    expect((saved['lines'] as Lines)[0]).toMatchObject({ base_qty: '500.0000', value: '5500.00' });
    ok(await transition('inventory.stock_issue', draft.id, 'post'));
    expect(await get('inventory.stock_issue', draft.id)).toMatchObject({
      status: 'posted',
      total_value: '5500.00',
    });
    expect(await postingOf(draft.id)).toEqual([
      ['1142', '5500.00', '0.00', ccGul],
      ['1141', '0.00', '5500.00', ccStore],
    ]);
    expect(await stockOf(store.id, cement.id)).toEqual({ qty: '4500.0000', value: '49500.00' });
    // Posted: not edited.
    const posted = await get('inventory.stock_issue', draft.id);
    const edit = await admin.patch(`/e/inventory.stock_issue/${draft.id}`, {
      version: posted.version,
      note: 'changed',
    });
    expect(edit.status).toBeGreaterThanOrEqual(409);
  });

  it('more than is on hand is refused at the line, and the draft stays', async () => {
    const draft = await create('inventory.stock_issue', {
      issue_date: TODAY,
      warehouse_id: store.id,
      cost_center_id: ccGul,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '1000' }],
    });
    const res = await transition('inventory.stock_issue', draft.id, 'post');
    expect(ruleOf(res)).toBe('insufficient_stock');
    expect(detail(res)).toMatchObject({ path: 'lines[0].qty' });
    const still = await get('inventory.stock_issue', draft.id);
    expect(still['status']).toBe('draft');
    ok(await admin.delete(`/e/inventory.stock_issue/${draft.id}?version=${still.version}`), 204);
  });
});

describe('transfers', () => {
  let toGul: string;
  let siteIssue: string;

  it('not to the same place', async () => {
    const res = await admin.post('/e/inventory.stock_transfer', {
      transfer_date: TODAY,
      from_warehouse_id: store.id,
      to_warehouse_id: store.id,
      lines: [{ item_id: rod.id, qty: '1' }],
    });
    expect(ruleOf(res)).toBe('same_place');
  });

  it('out of the store and into the site at the same value, between cost centres', async () => {
    toGul = (
      await create('inventory.stock_transfer', {
        transfer_date: TODAY,
        from_warehouse_id: store.id,
        to_warehouse_id: gul.id,
        lines: [{ item_id: rod.id, qty: '500' }],
      })
    ).id;
    ok(await transition('inventory.stock_transfer', toGul, 'post'));
    expect(await get('inventory.stock_transfer', toGul)).toMatchObject({
      doc_no: 'ST-00001',
      status: 'posted',
      total_value: '47750.00',
    });
    expect(await postingOf(toGul)).toEqual([
      ['1141', '47750.00', '0.00', ccGul],
      ['1141', '0.00', '47750.00', ccStore],
    ]);
    expect(await stockOf(store.id, rod.id)).toEqual({ qty: '1500.0000', value: '143250.00' });
    expect(await stockOf(gul.id, rod.id)).toEqual({ qty: '500.0000', value: '47750.00' });
  });

  it('no voucher between two places on the same cost centre', async () => {
    const t = await create('inventory.stock_transfer', {
      transfer_date: TODAY,
      from_warehouse_id: store.id,
      to_warehouse_id: store2.id,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '20' }],
    });
    ok(await transition('inventory.stock_transfer', t.id, 'post'));
    expect(await get('inventory.stock_transfer', t.id)).toMatchObject({
      total_value: '11000.00',
      voucher_id: null,
    });
    expect(await stockOf(store2.id, cement.id)).toEqual({ qty: '1000.0000', value: '11000.00' });
  });

  it('an issue from a site goes to its own project when none is chosen', async () => {
    siteIssue = (
      await create('inventory.stock_issue', {
        issue_date: TODAY,
        warehouse_id: gul.id,
        lines: [{ item_id: rod.id, qty: '100' }],
      })
    ).id;
    expect((await get('inventory.stock_issue', siteIssue))['cost_center_id']).toBe(ccGul);
    ok(await transition('inventory.stock_issue', siteIssue, 'post'));
    expect(await postingOf(siteIssue)).toEqual([
      ['1142', '9550.00', '0.00', ccGul],
      ['1141', '0.00', '9550.00', ccGul],
    ]);
  });

  it('a transfer whose stock was used is not cancelled; cancelling the issue first allows it', async () => {
    expect(
      ruleOf(await transition('inventory.stock_transfer', toGul, 'cancel', 'Wrong site')),
    ).toBe('stock_used');
    ok(await transition('inventory.stock_issue', siteIssue, 'cancel', 'Not used'));
    expect(await stockOf(gul.id, rod.id)).toEqual({ qty: '500.0000', value: '47750.00' });
    expect(await postingOf(siteIssue, true)).toEqual([
      ['1142', '0.00', '9550.00', ccGul],
      ['1141', '9550.00', '0.00', ccGul],
    ]);
    ok(await transition('inventory.stock_transfer', toGul, 'cancel', 'Wrong site'));
    expect(await stockOf(gul.id, rod.id)).toEqual({ qty: '0.0000', value: '0.00' });
    expect(await stockOf(store.id, rod.id)).toEqual({ qty: '2000.0000', value: '191000.00' });
    expect(await get('inventory.stock_transfer', toGul)).toMatchObject({
      status: 'cancelled',
      cancel_reason: 'Wrong site',
    });
  });
});

describe('adjustments (approved)', () => {
  it('stock out is at the average: a rate is refused there', async () => {
    const res = await admin.post('/e/inventory.stock_adjustment', {
      adjustment_date: TODAY,
      warehouse_id: store.id,
      reason: 'damage',
      lines: [{ item_id: cement.id, direction: 'out', qty: '1', rate: '10' }],
    });
    expect(ruleOf(res)).toBe('rate_not_for_out');
    expect(detail(res)).toMatchObject({ path: 'lines[0].rate' });
  });

  it('approved, it moves stock and nets against the adjustment account', async () => {
    const draft = await create('inventory.stock_adjustment', {
      adjustment_date: TODAY,
      warehouse_id: store.id,
      reason: 'correction',
      note: 'Bags torn; rod off-cuts found',
      lines: [
        { item_id: cement.id, direction: 'out', uom_id: bag.id, qty: '2' },
        { item_id: rod.id, direction: 'in', qty: '10' },
      ],
    });
    expect(await get('inventory.stock_adjustment', draft.id)).toMatchObject({
      doc_no: 'ADJ-00001',
      value_in: '955.00',
      value_out: '1100.00',
    });
    // The keeper submits; the approver (not the submitter) approves.
    expect(
      (await transition('inventory.stock_adjustment', draft.id, 'submit', undefined, keeper))
        .status,
    ).toBe(202);
    expect((await get('inventory.stock_adjustment', draft.id))['status']).toBe('pending_approval');
    await approve(draft.id);
    expect(await get('inventory.stock_adjustment', draft.id)).toMatchObject({
      status: 'posted',
      posted_on: TODAY,
      value_in: '955.00',
      value_out: '1100.00',
    });
    expect(await postingOf(draft.id)).toEqual([
      ['5108', '145.00', '0.00', ccStore],
      ['1141', '0.00', '145.00', ccStore],
    ]);
    expect(await stockOf(store.id, cement.id)).toEqual({ qty: '3400.0000', value: '37400.00' });
    expect(await stockOf(store.id, rod.id)).toEqual({ qty: '2010.0000', value: '191955.00' });
  });
});

describe('stock counts (approved)', () => {
  let countId: string;

  it('load takes what the warehouse holds; not submitted until all is counted', async () => {
    countId = (
      await create('inventory.stock_count', { count_date: TODAY, warehouse_id: store2.id })
    ).id;
    expect(
      ok<{ added: number; lines: number }>(
        await admin.post(`/inventory/counts/${countId}/load`, {}),
      ),
    ).toEqual({
      added: 1,
      lines: 1,
    });
    const loaded = await get('inventory.stock_count', countId);
    expect(loaded).toMatchObject({ doc_no: 'SC-00001', uncounted_count: 1, line_count: 1 });
    expect(loaded['loaded_at']).toBeTruthy();
    expect((loaded['lines'] as Lines)[0]).toMatchObject({
      item_id: cement.id,
      system_qty: '1000.0000',
      counted_qty: null,
    });
    const early = await transition('inventory.stock_count', countId, 'submit', undefined, keeper);
    expect(early.status).toBeGreaterThanOrEqual(400);
    expect((await get('inventory.stock_count', countId))['status']).toBe('draft');
  });

  it('what the system held is not typed in', async () => {
    const c = await get('inventory.stock_count', countId);
    const line = (c['lines'] as Lines)[0]!;
    const res = await admin.patch(`/e/inventory.stock_count/${countId}`, {
      version: c.version,
      lines: [{ id: line.id, item_id: cement.id, system_qty: '980', counted_qty: '980' }],
    });
    expect(res.status).toBe(400);
    expect(detail(res)).toMatchObject({ path: 'lines[0].system_qty', code: 'read_only' });
  });

  it('counted short and over: estimates, then the differences post on approval', async () => {
    const c = await get('inventory.stock_count', countId);
    const line = (c['lines'] as Lines)[0]!;
    ok(
      await admin.patch(`/e/inventory.stock_count/${countId}`, {
        version: c.version,
        lines: [
          { id: line.id, item_id: cement.id, counted_qty: '980' },
          { item_id: rod.id, counted_qty: '5', rate: '100' },
        ],
      }),
    );
    const saved = await get('inventory.stock_count', countId);
    expect(saved).toMatchObject({
      uncounted_count: 0,
      difference_count: 2,
      shortage_value: '220.00',
      excess_value: '500.00',
    });
    const lines = saved['lines'] as Lines;
    expect(lines.find((l) => l['item_id'] === rod.id)).toMatchObject({
      system_qty: '0.0000',
      difference_qty: '5.0000',
    });
    expect(
      (await transition('inventory.stock_count', countId, 'submit', undefined, keeper)).status,
    ).toBe(202);
    await approve(countId);
    expect(await get('inventory.stock_count', countId)).toMatchObject({
      status: 'posted',
      shortage_value: '220.00',
      excess_value: '500.00',
    });
    expect(await postingOf(countId)).toEqual([
      ['1141', '280.00', '0.00', ccStore],
      ['5108', '0.00', '280.00', ccStore],
    ]);
    expect(await stockOf(store2.id, cement.id)).toEqual({ qty: '980.0000', value: '10780.00' });
    expect(await stockOf(store2.id, rod.id)).toEqual({ qty: '5.0000', value: '500.00' });
    // A posted count is not loaded again.
    expect(ruleOf(await admin.post(`/inventory/counts/${countId}/load`, {}))).toBe(
      'count_not_draft',
    );
  });

  it('an excess with nothing on hand needs a rate', async () => {
    const count = await create('inventory.stock_count', {
      count_date: TODAY,
      warehouse_id: ban.id,
      lines: [{ item_id: cement.id, counted_qty: '50' }],
    });
    expect(await get('inventory.stock_count', count.id)).toMatchObject({
      difference_count: 1,
      excess_value: '0.00',
    });
    expect(
      (await transition('inventory.stock_count', count.id, 'submit', undefined, keeper)).status,
    ).toBe(202);
    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === count.id)!;
    const res = await admin.post(`/approvals/${req.id}/approve`, {});
    expect(ruleOf(res)).toBe('rate_required');
    expect(detail(res)).toMatchObject({ path: 'lines[0].rate' });
  });
});

describe('inventory reports (P6-07)', () => {
  const run = async (key: string, params: Record<string, unknown> = {}, as: Browser = admin) =>
    as.post(`/reports/${key}/run`, { format: 'json', params });
  const rowsOf = async (key: string, params: Record<string, unknown> = {}) =>
    ok<{ rows: Record<string, unknown>[] }>(await run(key, params)).rows;

  it('consumption by project: posted issues only — the cancelled site issue drops out', async () => {
    const rows = await rowsOf('inv.project_consumption', { project: ccGul });
    expect(rows).toEqual([
      expect.objectContaining({
        cost_center_code: 'P-GUL',
        item_code: 'CEM-OPC',
        uom: 'kg',
        qty: '500.0000',
        value: '5500.00',
      }),
    ]);
    // Every project's figures match the posted issue lines.
    const all = await rowsOf('inv.project_consumption', { from: TODAY, to: TODAY });
    const db = await world.owner.db.execute<{ n: string; v: string }>(sql`
      select coalesce(sum(l.base_qty), 0)::text as n, coalesce(sum(l.value), 0)::text as v
        from inv_stock_issue_lines l join inv_stock_issues s on s.id = l.issue_id
       where s.status = 'posted'`);
    const sum = (k: string) => all.reduce((a, r) => a + Number(r[k]), 0);
    expect(sum('qty').toFixed(4)).toBe(Number(db.rows[0]!.n).toFixed(4));
    expect(sum('value').toFixed(2)).toBe(Number(db.rows[0]!.v).toFixed(2));
    // A period before the issues is empty.
    expect(await rowsOf('inv.project_consumption', { to: '2000-01-01' })).toEqual([]);
  });

  it('valuation as of a date sums the ledger up to it', async () => {
    const rows = await rowsOf('inv.valuation', { as_of: TODAY });
    expect(
      rows.find((r) => r['warehouse_code'] === 'CS2' && r['item_code'] === 'CEM-OPC'),
    ).toMatchObject({ qty: '980.0000', value: '10780.00' });
    const db = await world.owner.db.execute<{ v: string }>(
      sql`select coalesce(sum(value), 0)::text as v from inv_stock_balances`,
    );
    const total = rows.reduce((a, r) => a + Number(r['value']), 0);
    expect(total.toFixed(2)).toBe(Number(db.rows[0]!.v).toFixed(2));
    // Before anything moved, nothing was held.
    expect(await rowsOf('inv.valuation', { as_of: '2000-01-01' })).toEqual([]);
  });

  it('reorder: the company’s total on hand at or below the item’s level, with the shortfall', async () => {
    const r = await get('inventory.item', rod.id);
    ok(
      await admin.patch(`/e/inventory.item/${rod.id}`, {
        version: r.version,
        reorder_level: '100000',
        reorder_qty: '5000',
      }),
    );
    const held = await world.owner.db.execute<{ q: string }>(
      sql`select coalesce(sum(qty), 0)::text as q from inv_stock_balances where item_id = ${rod.id}`,
    );
    const rows = await rowsOf('inv.reorder');
    const line = rows.find((x) => x['item_code'] === 'MS-ROD');
    expect(Number(line?.['on_hand'])).toBe(Number(held.rows[0]!.q));
    expect(line).toMatchObject({ reorder_level: '100000.0000', reorder_qty: '5000.0000' });
    expect(Number(line?.['shortfall'])).toBe(100000 - Number(held.rows[0]!.q));
    // No reorder level: not listed; the service item never is.
    expect(rows.some((x) => x['item_code'] === 'CEM-OPC' || x['item_code'] === 'LAB')).toBe(false);
  });

  it('without the report grant the reports are refused', async () => {
    expect((await run('inv.valuation', {}, keeper)).status).toBe(403);
    expect((await run('inv.project_consumption', {}, keeper)).status).toBe(403);
  });
});
