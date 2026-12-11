// Inventory P6-01, P6-02 (08-MODULES/purchase-inventory.md "Inventory"):
//   - units, categories, items with unit conversions (not to the base unit, listed once),
//     warehouses and project sites (a site has its project's cost centre);
//   - opening stock posts through its workflow: base-unit moves, the balance, one voucher
//     Dr 1141 / Cr 3104 on the warehouse's cost centre; posted stock isn't edited;
//   - the stock ledger values issues at the weighted average, never goes below zero, refuses
//     back-dated moves, is immutable, keeps the balance under concurrent issues, and reverses
//     at the moves' own values (cancelling opening stock, refused once the stock is used);
//   - an item whose stock moved keeps its base unit and type; the stock card and the stock
//     balance / ledger reports.
import { todayIn } from '@nexus/contracts';
import { type RepoContext } from '@nexus/db';
import { type MoveInput, StockService } from '@nexus/module-inventory';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

type Row = Record<string, unknown> & { id: string; version: number };

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
const TODAY = todayIn();

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;
const detailCode = (res: { body: unknown }) =>
  (res.body as { error: { details?: { path: string; code: string }[] } }).error.details?.[0];
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  return ok<{ data: Row }>(await admin.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await admin.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, transition: string, comment?: string) =>
  admin.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

const stock = new StockService();
/** Runs service code as a system transaction of the test company. */
const asSystem = <T>(fn: (repo: RepoContext) => Promise<T>) =>
  world.owner.db.transaction((tx) =>
    fn({
      tx,
      tenantId: world.tenantId,
      companyId: world.companyId,
      companyIds: [world.companyId],
      userId: null,
    }),
  );
async function balanceOf(warehouseId: string, itemId: string) {
  const r = await world.owner.db.execute<{ qty: string; value: string }>(
    sql`select qty::text, value::text from inv_stock_balances where warehouse_id = ${warehouseId} and item_id = ${itemId}`,
  );
  return r.rows[0] ?? null;
}
async function accountTotals(voucherId: string) {
  const r = await world.owner.db.execute<{
    code: string;
    debit: string;
    credit: string;
    cc: string | null;
  }>(
    sql`select a.code, e.debit::text, e.credit::text, e.cost_center_id::text as cc
          from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
         where e.voucher_id = ${voucherId} order by a.code`,
  );
  return r.rows;
}

let kg: Row, bag: Row, pcs: Row;
let cement: Row, rod: Row, labour: Row;
let store: Row, site: Row;
let costCenterId: string;
let storeCc: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.191';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  ok(
    await admin.post('/admin/number-series', {
      key: 'os',
      name: 'os',
      docType: 'inv.opening',
      format: 'OS-{#####}',
      resetPolicy: 'never',
    }),
    201,
  );
  costCenterId = (
    await create('core_admin.cost_center', { code: 'P-GULSHAN', name: 'Gulshan Tower' })
  ).id;
  storeCc = (
    await create('core_admin.cost_center', {
      code: 'HO-STORE',
      name: 'Central store',
      cc_type: 'department',
    })
  ).id;
});

afterAll(async () => {
  await world?.close();
});

describe('items, units and warehouses (P6-01)', () => {
  it('units, a category and items with conversions', async () => {
    kg = await create('inventory.uom', { code: 'kg', name: 'Kilogram', name_bn: 'কেজি' });
    bag = await create('inventory.uom', { code: 'bag', name: 'Bag', whole_only: true });
    pcs = await create('inventory.uom', { code: 'pcs', name: 'Pieces', whole_only: true });
    const civil = await create('inventory.item_category', {
      code: 'CIVIL',
      name: 'Civil materials',
    });
    cement = await create('inventory.item', {
      code: 'CEM-OPC',
      name: 'Cement (OPC)',
      category_id: civil.id,
      base_uom_id: kg.id,
      reorder_level: '1000',
      conversions: [{ uom_id: bag.id, factor: '50' }],
    });
    rod = await create('inventory.item', {
      code: 'MS-ROD-12',
      name: 'MS rod 12 mm',
      category_id: civil.id,
      base_uom_id: kg.id,
    });
    labour = await create('inventory.item', {
      code: 'LAB',
      name: 'Labour',
      item_type: 'service',
      base_uom_id: pcs.id,
    });
    expect(cement['code']).toBe('CEM-OPC');
    // The base unit is not a conversion; a unit is listed once.
    const same = await admin.post('/e/inventory.item', {
      code: 'SAND',
      name: 'Sand',
      base_uom_id: kg.id,
      conversions: [{ uom_id: kg.id, factor: '1' }],
    });
    expect(same.status).toBe(400);
    expect(detailCode(same)).toMatchObject({ path: 'conversions[0].uom_id', code: 'same_as_base' });
    const twice = await admin.post('/e/inventory.item', {
      code: 'SAND',
      name: 'Sand',
      base_uom_id: kg.id,
      conversions: [
        { uom_id: bag.id, factor: '40' },
        { uom_id: bag.id, factor: '45' },
      ],
    });
    expect(detailCode(twice)).toMatchObject({ code: 'duplicate' });
    // Codes are unique in the catalogue.
    expect(
      (await admin.post('/e/inventory.item', { code: 'CEM-OPC', name: 'x', base_uom_id: kg.id }))
        .status,
    ).toBe(409);
  });

  it('a warehouse and a project site, each on its cost centre', async () => {
    store = await create('inventory.warehouse', {
      code: 'CS',
      name: 'Central store',
      cost_center_id: storeCc,
    });
    const noCc = await admin.post('/e/inventory.warehouse', {
      code: 'GUL',
      name: 'Gulshan site',
      kind: 'site',
    });
    expect(noCc.status).toBe(400);
    site = await create('inventory.warehouse', {
      code: 'GUL',
      name: 'Gulshan site',
      kind: 'site',
      cost_center_id: costCenterId,
    });
    expect(site['kind']).toBe('site');
  });
});

describe('opening stock (P6-02)', () => {
  let openingId: string;

  it('a service is not opening stock', async () => {
    const res = await admin.post('/e/inventory.stock_opening', {
      opening_date: TODAY,
      warehouse_id: site.id,
      lines: [{ item_id: labour.id, qty: '1', rate: '100' }],
    });
    expect(res.status).toBe(400);
    expect(detailCode(res)).toMatchObject({ path: 'lines[0].item_id', code: 'not_stock_item' });
  });

  it('posting makes base-unit moves, the balance and one voucher on the site’s cost centre', async () => {
    const draft = await create('inventory.stock_opening', {
      opening_date: TODAY,
      warehouse_id: site.id,
      note: 'Go-live count',
      lines: [
        { item_id: cement.id, uom_id: bag.id, qty: '10', rate: '550' }, // 500 kg for 5,500
        { item_id: rod.id, qty: '2000', rate: '95.5' }, // 2,000 kg for 1,91,000
      ],
    });
    openingId = draft.id;
    expect(draft['doc_no']).toBeNull();
    expect(draft['status']).toBe('draft');
    ok(await transition('inventory.stock_opening', openingId, 'post'));
    const posted = await get('inventory.stock_opening', openingId);
    expect(posted).toMatchObject({
      status: 'posted',
      doc_no: 'OS-00001',
      total_value: '196500.00',
    });
    expect(await balanceOf(site.id, cement.id)).toEqual({ qty: '500.0000', value: '5500.00' });
    expect(await balanceOf(site.id, rod.id)).toEqual({ qty: '2000.0000', value: '191000.00' });
    const lines = await accountTotals(posted['voucher_id'] as string);
    expect(lines).toEqual([
      { code: '1141', debit: '196500.00', credit: '0.00', cc: costCenterId },
      { code: '3104', debit: '0.00', credit: '196500.00', cc: null },
    ]);
    // Posted stock is not edited or deleted.
    const edit = await admin.patch(`/e/inventory.stock_opening/${openingId}`, {
      version: posted.version,
      note: 'changed',
    });
    expect(edit.status).toBeGreaterThanOrEqual(409);
    const del = await admin.delete(
      `/e/inventory.stock_opening/${openingId}?version=${posted.version}`,
    );
    expect(del.status).toBeGreaterThanOrEqual(409);
  });

  it('whole units stay whole', async () => {
    const draft = await create('inventory.stock_opening', {
      opening_date: TODAY,
      warehouse_id: store.id,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '2.5', rate: '550' }],
    });
    const res = await transition('inventory.stock_opening', draft.id, 'post');
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe('whole_units');
    // The draft is still a draft (the transition rolled back).
    expect((await get('inventory.stock_opening', draft.id))['status']).toBe('draft');
  });

  it('the stock card shows each warehouse at its average cost', async () => {
    const card = ok<{
      item: { uom: string; stocked: boolean };
      warehouses: { code: string; qty: string; avgCost: string; value: string }[];
      total: { qty: string; belowReorder: boolean };
      moves: { kind: string; sourceNo: string | null }[];
    }>(await admin.get(`/inventory/items/${cement.id}/stock`));
    expect(card.item).toMatchObject({ uom: 'kg', stocked: true });
    expect(card.warehouses).toEqual([
      expect.objectContaining({
        code: 'GUL',
        qty: '500.0000',
        value: '5500.00',
        avgCost: '11.000000',
      }),
    ]);
    expect(card.total).toMatchObject({ qty: '500.0000', belowReorder: true });
    expect(card.moves[0]).toMatchObject({ kind: 'opening', sourceNo: 'OS-00001' });
  });

  it('an item whose stock moved keeps its base unit and type', async () => {
    const it0 = await get('inventory.item', cement.id);
    const res = await admin.patch(`/e/inventory.item/${cement.id}`, {
      version: it0.version,
      base_uom_id: bag.id,
    });
    expect(res.status).toBe(422);
    expect(ruleOf(res)).toBe('item_in_use');
    const del = await admin.delete(`/e/inventory.item/${cement.id}?version=${it0.version}`);
    expect(ruleOf(del)).toBe('item_in_use');
    // The name may change.
    ok(
      await admin.patch(`/e/inventory.item/${cement.id}`, {
        version: it0.version,
        name: 'Cement OPC 50kg',
      }),
    );
  });

  describe('the ledger', () => {
    const issue = (qty: string, date = TODAY): MoveInput => ({
      date,
      kind: 'issue',
      warehouseId: site.id,
      itemId: rod.id,
      qty,
      costCenterId,
      source: { entity: 'test.issue', id: crypto.randomUUID(), no: 'ISS-T' },
    });

    it('issues at the weighted average; receipts move it', async () => {
      const [out] = await asSystem((repo) => stock.post(repo, [issue('500')]));
      expect(out).toMatchObject({ qty: '-500.0000', value: '-47750.00', qtyAfter: '1500.0000' });
      await asSystem((repo) =>
        stock.post(repo, [
          {
            date: TODAY,
            kind: 'receipt',
            warehouseId: site.id,
            itemId: rod.id,
            qty: '500',
            value: '50000',
            source: { entity: 'test.grn', id: crypto.randomUUID() },
          },
        ]),
      );
      // 1,500 for 1,43,250 + 500 for 50,000 → 2,000 for 1,93,250 → 96.625
      expect(await balanceOf(site.id, rod.id)).toEqual({ qty: '2000.0000', value: '193250.00' });
      const [o2] = await asSystem((repo) => stock.post(repo, [issue('3')]));
      expect(o2!.value).toBe('-289.88');
    });

    it('never below zero, never back-dated', async () => {
      await expect(asSystem((repo) => stock.post(repo, [issue('5000')]))).rejects.toMatchObject({
        rule: 'insufficient_stock',
      });
      await expect(
        asSystem((repo) => stock.post(repo, [issue('1', '2020-01-01')])),
      ).rejects.toMatchObject({ rule: 'backdated_move' });
    });

    it('is immutable', async () => {
      await expect(
        world.owner.db.execute(sql`update inv_stock_moves set qty = 1 where item_id = ${rod.id}`),
      ).rejects.toSatisfy((e: Error) =>
        /immutable/.test(String((e.cause as Error | undefined)?.message ?? e.message)),
      );
      await expect(
        world.owner.db.execute(sql`delete from inv_stock_moves where item_id = ${rod.id}`),
      ).rejects.toSatisfy((e: Error) =>
        /immutable/.test(String((e.cause as Error | undefined)?.message ?? e.message)),
      );
    });

    it('keeps the balance under concurrent issues', async () => {
      const before = await balanceOf(site.id, rod.id);
      const onHand = Number(before!.qty);
      const take = String(Math.floor(onHand / 2) + 100); // two of these can't both succeed
      const results = await Promise.allSettled([
        asSystem((repo) => stock.post(repo, [issue(take)])),
        asSystem((repo) => stock.post(repo, [issue(take)])),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(failed.reason).toMatchObject({ rule: 'insufficient_stock' });
      const after = await balanceOf(site.id, rod.id);
      expect(Number(after!.qty)).toBeCloseTo(onHand - Number(take), 4);
      // The ledger's last balance equals the balance row.
      const last = await world.owner.db.execute<{ qty_after: string; value_after: string }>(
        sql`select qty_after::text, value_after::text from inv_stock_moves
             where warehouse_id = ${site.id} and item_id = ${rod.id} order by seq desc limit 1`,
      );
      expect(last.rows[0]).toEqual({ qty_after: after!.qty, value_after: after!.value });
    });
  });

  it('cancelling reverses the moves and the voucher; refused once the stock is used', async () => {
    // The rod of OS-00001 was partly issued: its opening can't be undone.
    const used = await transition('inventory.stock_opening', openingId, 'cancel', 'Counted twice');
    expect(used.status).toBe(422);
    expect(ruleOf(used)).toBe('stock_used');
    // A fresh opening in the central store is cancelled cleanly.
    const draft = await create('inventory.stock_opening', {
      opening_date: TODAY,
      warehouse_id: store.id,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '4', rate: '560' }],
    });
    ok(await transition('inventory.stock_opening', draft.id, 'post'));
    expect(await balanceOf(store.id, cement.id)).toEqual({ qty: '200.0000', value: '2240.00' });
    expect((await transition('inventory.stock_opening', draft.id, 'cancel')).status).toBe(400);
    ok(await transition('inventory.stock_opening', draft.id, 'cancel', 'Wrong store'));
    const cancelled = await get('inventory.stock_opening', draft.id);
    expect(cancelled).toMatchObject({ status: 'cancelled', cancel_reason: 'Wrong store' });
    expect(await balanceOf(store.id, cement.id)).toEqual({ qty: '0.0000', value: '0.00' });
    const reversal = await world.owner.db.execute<{ n: string }>(
      sql`select count(*)::text as n from acc_vouchers where reversal_of = ${cancelled['voucher_id'] as string}`,
    );
    expect(reversal.rows[0]!.n).toBe('1');
    const moves = await world.owner.db.execute<{ n: string }>(
      sql`select count(*)::text as n from inv_stock_moves where source_id = ${draft.id} and reverses_id is not null`,
    );
    expect(moves.rows[0]!.n).toBe('1');
  });
});

describe('stock reports (P6-02)', () => {
  const run = async (key: string, params: Record<string, unknown> = {}) =>
    admin.post(`/reports/${key}/run`, { format: 'json', params });

  it('the stock balance by warehouse, with the reorder flag', async () => {
    const rows = ok<{ rows: Record<string, unknown>[] }>(await run('inv.stock_balance')).rows;
    const cem = rows.find((r) => r['item_code'] === 'CEM-OPC' && r['warehouse_code'] === 'GUL');
    expect(cem).toMatchObject({ qty: '500.0000', value: '5500.00', below_reorder: 1 });
    // Emptied balances are not listed.
    expect(rows.some((r) => r['warehouse_code'] === 'CS')).toBe(false);
  });

  it('the stock ledger needs an item and lists its moves in order', async () => {
    expect((await run('inv.stock_ledger')).status).toBe(400);
    const rows = ok<{ rows: Record<string, unknown>[] }>(
      await run('inv.stock_ledger', { item: rod.id }),
    ).rows;
    expect(rows[0]).toMatchObject({ kind: 'opening', qty_in: '2000.0000', value_in: '191000.00' });
    expect(rows[1]).toMatchObject({ kind: 'issue', qty_out: '500.0000', value_out: '47750.00' });
  });

  it('the report index lists the inventory reports with their descriptions', async () => {
    const list = ok<{ items: { key: string; category: string; description: unknown }[] }>(
      await admin.get('/reports'),
    ).items.filter((r) => r.category === 'inventory');
    // P6-07 adds consumption, reorder and valuation; purchase files its "received straight to
    // projects" under the stock reports too.
    expect(list.map((r) => r.key).sort()).toEqual([
      'inv.project_consumption',
      'inv.reorder',
      'inv.stock_balance',
      'inv.stock_ledger',
      'inv.valuation',
      'pur.site_receipts',
    ]);
    expect(list.every((r) => r.description)).toBe(true);
  });
});
