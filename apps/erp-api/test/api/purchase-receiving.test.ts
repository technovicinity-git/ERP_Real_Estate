// Purchase P6-04 (08-MODULES/purchase-inventory.md "Purchase"; AC: accounting entries correct):
//   - goods receipts from an approved order: lines filled with what is still to come, rejected
//     quantities need a reason, more than ordered is refused under the lock; posting puts the
//     accepted stock in at the order's net price (cumulative share, so the line adds up exactly)
//     and posts Dr inventory (site cost centre) / Cr GRN clearing (supplier);
//   - supplier bills from the order: receipt lines (3-way) and a service without a receipt
//     (2-way), VAT / VDS / TDS from the settings, a supplier invoice once; a price above the
//     order needs the variance approval too; posting clears GRN clearing to zero, books the price
//     difference, VAT input, VDS and TDS payable and the supplier's payable; the match card shows
//     the same journal;
//   - guards: a billed receipt is not cancelled, a stock item is billed only against a receipt,
//     posted documents are not edited; cancelling a bill reverses it and gives the quantities
//     back, then the receipt can be cancelled (stock and voucher reversed).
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
/** Orders, receives and bills; admin approves (no self-approval). */
let buyer: Browser;
let actor: Browser;
const TODAY = todayIn();

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(422);
  return (res.body as { error: { rule?: string } }).error.rule;
};
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  return ok<{ data: Row }>(await actor.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await actor.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, transition: string, comment?: string) =>
  actor.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

/** A saved bill line as sent back on an edit (child rows carry all their entered fields). */
const billRow = (l: Record<string, unknown> & { id: string }) => ({
  id: l.id,
  order_line_id: l['order_line_id'],
  grn_line_id: l['grn_line_id'],
  qty: l['qty'],
  rate: l['rate'],
  vat_pct: l['vat_pct'],
  vds_pct: l['vds_pct'],
  tds_pct: l['tds_pct'],
});

async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  ok(await admin.post(`/approvals/${req!.id}/approve`, {}));
}

/** Voucher lines of a source document's posting (account code, debit, credit, party, cc). */
async function postingOf(sourceId: string, reversal = false) {
  const r = await world.owner.db.execute<{
    code: string;
    debit: string;
    credit: string;
    party_id: string | null;
    cost_center_id: string | null;
  }>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit, l.party_id, l.cost_center_id
    from acc_vouchers v
    join acc_voucher_lines l on l.voucher_id = v.id
    join acc_accounts a on a.id = l.account_id
    where v.source_id = ${sourceId} and v.status = 'posted'
      and (v.reversal_of is ${reversal ? sql`not null` : sql`null`})
    order by l.line_no`);
  return r.rows;
}
async function accountBalance(code: string) {
  const r = await world.owner.db.execute<{ b: string }>(sql`
    select coalesce(sum(e.debit - e.credit), 0)::numeric(18,2)::text as b
    from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
    where a.code = ${code}`);
  return r.rows[0]!.b;
}
async function stockOf(warehouseId: string, itemId: string) {
  const r = await world.owner.db.execute<{ qty: string; value: string }>(sql`
    select qty::text as qty, value::text as value from inv_stock_balances
    where warehouse_id = ${warehouseId} and item_id = ${itemId}`);
  return r.rows[0] ?? null;
}

let kg: Row, bag: Row, job: Row;
let cement: Row, soil: Row;
let site: Row, cc: Row;
let supA: Row;
let order: Row;
let cementLine: string, soilLine: string;
let grn1: string, grn2: string;
let bill: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.194';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  actor = admin;
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['po', 'pur.order', 'PO'],
    ['grn', 'pur.grn', 'GRN'],
    ['pb', 'pur.bill', 'PB'],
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
  for (const [key, value] of [
    ['purchase.tds_goods_pct', '5'],
    ['purchase.vds_services_pct', '15'],
    ['purchase.tds_services_pct', '10'],
  ] as const)
    ok(await admin.put(`/admin/settings/${key}`, { value }));
  cc = await create('core_admin.cost_center', { code: 'P-GUL', name: 'Gulshan Tower' });
  kg = await create('inventory.uom', { code: 'kg', name: 'Kilogram' });
  bag = await create('inventory.uom', { code: 'bag', name: 'Bag', whole_only: true });
  job = await create('inventory.uom', { code: 'job', name: 'Job', whole_only: true });
  cement = await create('inventory.item', {
    code: 'CEM-OPC',
    name: 'Cement (OPC)',
    base_uom_id: kg.id,
    conversions: [{ uom_id: bag.id, factor: '50' }],
  });
  soil = await create('inventory.item', {
    code: 'SRV-SOIL',
    name: 'Soil test',
    item_type: 'service',
    base_uom_id: job.id,
  });
  site = await create('inventory.warehouse', {
    code: 'GUL',
    name: 'Gulshan site',
    kind: 'site',
    cost_center_id: cc.id,
  });
  supA = await create('core_admin.party', {
    code: 'SUP-A',
    name: 'Akij Cement',
    party_type: 'supplier',
  });

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'store', name: { en: 'Store and accounts' } }),
    201,
  );
  const grants = [
    ...['order', 'grn', 'bill'].flatMap((e) =>
      ['read', 'create', 'update', 'delete'].map((a) => `pur.${e}.${a}`),
    ),
    'wf.pur_order.submit',
    'wf.pur_order.close',
    'wf.pur_grn.post',
    'wf.pur_grn.cancel',
    'wf.pur_bill.submit',
    'wf.pur_bill.cancel',
    'inv.item.read',
    'inv.warehouse.read',
    'core.party.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  buyer = new Browser(built.app);
  buyer.ip = '203.0.113.195';
  expect((await buyer.login(SALES.username, SALES.password)).status).toBe(200);
  actor = buyer;

  // 100 bags of cement at 480 less 5 % (net 456), VAT 7.5 %; one soil test at 10,000, VAT 15 %.
  order = await create('purchase.order', {
    order_date: TODAY,
    supplier_id: supA.id,
    warehouse_id: site.id,
    lines: [
      {
        item_id: cement.id,
        uom_id: bag.id,
        qty: '100',
        rate: '480',
        discount_pct: '5',
        vat_pct: '7.5',
      },
      { item_id: soil.id, qty: '1', rate: '10000', vat_pct: '15' },
    ],
  });
  const lines = (await get('purchase.order', order.id))['lines'] as Lines;
  cementLine = lines.find((l) => l['item_id'] === cement.id)!.id;
  soilLine = lines.find((l) => l['item_id'] === soil.id)!.id;
});

afterAll(async () => {
  await world?.close();
});

describe('goods receipts', () => {
  it('only an approved order is received on', async () => {
    expect(ruleOf(await buyer.post(`/purchase/orders/${order.id}/receipts`, {}))).toBe(
      'order_not_open',
    );
    ok(await transition('purchase.order', order.id, 'submit'), 202);
    await approve(order.id);
    expect((await get('purchase.order', order.id))['status']).toBe('approved');
  });

  it('a receipt of what is still to come; rejects need a reason; posting values the stock', async () => {
    const made = ok<{ id: string; docNo: string }>(
      await buyer.post(`/purchase/orders/${order.id}/receipts`, {}),
      201,
    );
    expect(made.docNo).toBe('GRN-00001');
    grn1 = made.id;
    let g = await get('purchase.grn', grn1);
    expect(g['supplier_id']).toBe(supA.id);
    expect(g['warehouse_id']).toBe(site.id);
    const lines = g['lines'] as Lines;
    expect(lines.map((l) => [l['order_line_id'], l['received_qty']])).toEqual([
      [cementLine, '100.0000'],
      [soilLine, '1.0000'],
    ]);
    const cementRow = lines.find((l) => l['order_line_id'] === cementLine)!;
    // 60 bags arrived, 2 torn: a reason is needed; the soil test is billed without a receipt.
    const noReason = await buyer.patch(`/e/purchase.grn/${grn1}`, {
      version: g.version,
      challan_no: 'CH-7781',
      lines: [
        { id: cementRow.id, order_line_id: cementLine, received_qty: '60', accepted_qty: '58' },
      ],
    });
    expect(ruleOf(noReason)).toBe('rejection_reason_required');
    ok(
      await buyer.patch(`/e/purchase.grn/${grn1}`, {
        version: g.version,
        challan_no: 'CH-7781',
        lines: [
          {
            id: cementRow.id,
            order_line_id: cementLine,
            received_qty: '60',
            accepted_qty: '58',
            rejection_reason: 'Torn bags',
          },
        ],
      }),
    );
    g = await get('purchase.grn', grn1);
    expect(
      (g['lines'] as Lines).map((l) => [l['rejected_qty'], l['base_qty'], l['value']]),
    ).toEqual([['2.0000', '2900.0000', '26448.00']]);

    ok(await transition('purchase.grn', grn1, 'post'));
    expect(await stockOf(site.id, cement.id)).toEqual({ qty: '2900.0000', value: '26448.00' });
    expect(await postingOf(grn1)).toEqual([
      { code: '1141', debit: '26448.00', credit: '0.00', party_id: null, cost_center_id: cc.id },
      { code: '2108', debit: '0.00', credit: '26448.00', party_id: supA.id, cost_center_id: null },
    ]);
    const o = await get('purchase.order', order.id);
    expect([o['receipt_status'], o['bill_status']]).toEqual(['partial', 'none']);
    const patched = await buyer.patch(`/e/purchase.grn/${grn1}`, {
      version: (await get('purchase.grn', grn1)).version,
      note: 'late',
    });
    expect(ruleOf(patched)).toBe('receipt_not_draft');
  });

  it('more than ordered is refused; the last receipt takes the rest of the line’s value', async () => {
    const made = ok<{ id: string }>(
      await buyer.post(`/purchase/orders/${order.id}/receipts`, {}),
      201,
    );
    grn2 = made.id;
    const g = await get('purchase.grn', grn2);
    const row = (g['lines'] as Lines).find((l) => l['order_line_id'] === cementLine)!;
    expect(row['received_qty']).toBe('42.0000');
    ok(
      await buyer.patch(`/e/purchase.grn/${grn2}`, {
        version: g.version,
        lines: [{ id: row.id, order_line_id: cementLine, received_qty: '43', accepted_qty: '43' }],
      }),
    );
    expect(ruleOf(await transition('purchase.grn', grn2, 'post'))).toBe('over_receipt');
    const again = await get('purchase.grn', grn2);
    ok(
      await buyer.patch(`/e/purchase.grn/${grn2}`, {
        version: again.version,
        lines: [{ id: row.id, order_line_id: cementLine, received_qty: '42', accepted_qty: '42' }],
      }),
    );
    ok(await transition('purchase.grn', grn2, 'post'));
    // 45,600.00 − 26,448.00: the order line's receipts add up to its net amount exactly.
    expect(await postingOf(grn2)).toEqual([
      { code: '1141', debit: '19152.00', credit: '0.00', party_id: null, cost_center_id: cc.id },
      { code: '2108', debit: '0.00', credit: '19152.00', party_id: supA.id, cost_center_id: null },
    ]);
    expect(await stockOf(site.id, cement.id)).toEqual({ qty: '5000.0000', value: '45600.00' });
    expect(await accountBalance('2108')).toBe('-45600.00');
  });
});

describe('supplier bills', () => {
  it('a bill of the receipts (3-way) and the service (2-way); invoice once', async () => {
    const made = ok<{ id: string; docNo: string }>(
      await buyer.post(`/purchase/orders/${order.id}/bills`, {
        supplierInvoiceNo: 'AK-1001',
        supplierInvoiceDate: TODAY,
      }),
      201,
    );
    expect(made.docNo).toBe('PB-00001');
    bill = made.id;
    const dup = await buyer.post(`/purchase/orders/${order.id}/bills`, {
      supplierInvoiceNo: 'ak-1001',
    });
    expect(ruleOf(dup)).toBe('duplicate_invoice');
    const b = await get('purchase.bill', bill);
    const lines = b['lines'] as Lines;
    expect(
      lines.map((l) => [
        l['order_line_id'] === cementLine ? 'cement' : 'soil',
        l['grn_line_id'] ? 'receipt' : 'order',
        l['qty'],
        l['rate'],
        l['vds_pct'],
        l['tds_pct'],
        l['match_status'],
      ]),
    ).toEqual([
      ['cement', 'receipt', '58.0000', '456.0000', '0.00', '5.00', 'matched'],
      ['cement', 'receipt', '42.0000', '456.0000', '0.00', '5.00', 'matched'],
      ['soil', 'order', '1.0000', '10000.0000', '15.00', '10.00', 'matched'],
    ]);
  });

  it('stock items are billed only against a receipt; VDS within VAT', async () => {
    const b = await get('purchase.bill', bill);
    const lines = b['lines'] as Lines;
    const keep = lines.map(billRow);
    const noReceipt = await buyer.patch(`/e/purchase.bill/${bill}`, {
      version: b.version,
      lines: [...keep, { order_line_id: cementLine, qty: '1', rate: '456' }],
    });
    expect(ruleOf(noReceipt)).toBe('receipt_required');
    const overVat = await buyer.patch(`/e/purchase.bill/${bill}`, {
      version: b.version,
      lines: keep.map((l) => (l.order_line_id === soilLine ? { ...l, vds_pct: '20' } : l)),
    });
    expect(ruleOf(overVat)).toBe('vds_over_vat');
  });

  it('a price above the order is a mismatch: the match card and the variance approval', async () => {
    const b = await get('purchase.bill', bill);
    const second = (b['lines'] as Lines).filter((l) => l['order_line_id'] === cementLine)[1]!;
    ok(
      await buyer.patch(`/e/purchase.bill/${bill}`, {
        version: b.version,
        lines: (b['lines'] as Lines).map((l) =>
          l.id === second.id ? { ...billRow(l), rate: '470' } : billRow(l),
        ),
      }),
    );
    const after = await get('purchase.bill', bill);
    expect([
      after['mismatch_count'],
      after['taxable_total'],
      after['vat_total'],
      after['vds_total'],
      after['tds_total'],
      after['total'],
      after['payable'],
    ]).toEqual([1, '56188.00', '4964.10', '1500.00', '3309.40', '61152.10', '56342.70']);

    const match = ok<{
      lines: { matchStatus: string; variancePct: string | null; way: string }[];
      journal: { code: string; debit: string; credit: string }[];
      journalProblem: string | null;
    }>(await buyer.get(`/purchase/bills/${bill}/match`));
    expect(match.lines.map((l) => [l.way, l.matchStatus, l.variancePct])).toEqual([
      ['three_way', 'matched', '0.00'],
      ['three_way', 'mismatch', '3.07'],
      ['two_way', 'matched', '0.00'],
    ]);
    expect(match.journalProblem).toBeNull();
    expect(match.journal.map((j) => [j.code, j.debit, j.credit])).toEqual([
      ['2108', '45600.00', '0.00'],
      ['5107', '588.00', '0.00'],
      ['5103', '10000.00', '0.00'],
      ['1137', '4964.10', '0.00'],
      ['2123', '0.00', '1500.00'],
      ['2122', '0.00', '3309.40'],
      ['2101', '0.00', '56342.70'],
    ]);

    ok(await transition('purchase.bill', bill, 'submit'), 202);
    expect((await get('purchase.bill', bill))['status']).toBe('pending_approval');
    await approve(bill);
    // Still waiting: the price difference needs pur.bill.approve_variance too.
    expect((await get('purchase.bill', bill))['status']).toBe('pending_approval');
    await approve(bill);
    expect((await get('purchase.bill', bill))['status']).toBe('posted');
  });

  it('posting clears GRN clearing to zero and books VAT, VDS, TDS and the payable', async () => {
    expect(await postingOf(bill)).toEqual([
      { code: '2108', debit: '45600.00', credit: '0.00', party_id: supA.id, cost_center_id: null },
      { code: '5107', debit: '588.00', credit: '0.00', party_id: null, cost_center_id: cc.id },
      { code: '5103', debit: '10000.00', credit: '0.00', party_id: null, cost_center_id: cc.id },
      { code: '1137', debit: '4964.10', credit: '0.00', party_id: null, cost_center_id: null },
      { code: '2123', debit: '0.00', credit: '1500.00', party_id: supA.id, cost_center_id: null },
      { code: '2122', debit: '0.00', credit: '3309.40', party_id: supA.id, cost_center_id: null },
      { code: '2101', debit: '0.00', credit: '56342.70', party_id: supA.id, cost_center_id: null },
    ]);
    expect(await accountBalance('2108')).toBe('0.00');
    expect(await accountBalance('2101')).toBe('-56342.70');
    const o = await get('purchase.order', order.id);
    expect([o['receipt_status'], o['bill_status']]).toEqual(['received', 'billed']);
    const events = await world.owner.db.execute<{ n: string }>(
      sql`select count(*)::text as n from outbox_events where event_type = 'purchase.bill.posted'`,
    );
    expect(events.rows[0]!.n).toBe('1');
    expect(
      ruleOf(
        await buyer.post(`/purchase/orders/${order.id}/bills`, { supplierInvoiceNo: 'AK-1002' }),
      ),
    ).toBe('nothing_to_bill');
  });

  it('a billed receipt is not cancelled; cancelling the bill reverses it and frees the receipt', async () => {
    expect(ruleOf(await transition('purchase.grn', grn2, 'cancel', 'Wrong challan'))).toBe(
      'receipt_billed',
    );
    ok(await transition('purchase.bill', bill, 'cancel', 'Supplier sent a corrected invoice'));
    expect((await postingOf(bill, true)).map((l) => [l.code, l.debit, l.credit])).toEqual([
      ['2108', '0.00', '45600.00'],
      ['5107', '0.00', '588.00'],
      ['5103', '0.00', '10000.00'],
      ['1137', '0.00', '4964.10'],
      ['2123', '1500.00', '0.00'],
      ['2122', '3309.40', '0.00'],
      ['2101', '56342.70', '0.00'],
    ]);
    expect(await accountBalance('2108')).toBe('-45600.00');
    let o = await get('purchase.order', order.id);
    expect(o['bill_status']).toBe('none');

    ok(await transition('purchase.grn', grn2, 'cancel', 'Wrong challan'));
    expect(await stockOf(site.id, cement.id)).toEqual({ qty: '2900.0000', value: '26448.00' });
    expect(await accountBalance('2108')).toBe('-26448.00');
    o = await get('purchase.order', order.id);
    expect(o['receipt_status']).toBe('partial');
    // The invoice number is free again once its bill is cancelled.
    const re = ok<{ id: string }>(
      await buyer.post(`/purchase/orders/${order.id}/bills`, { supplierInvoiceNo: 'AK-1001' }),
      201,
    );
    const lines = (await get('purchase.bill', re.id))['lines'] as Lines;
    expect(lines.map((l) => l['qty'])).toEqual(['58.0000', '1.0000']);
  });
});

describe('receiving straight into a site’s work (P6-05)', () => {
  it('with the setting on, a site’s stock items go to project WIP, not into stock', async () => {
    ok(await admin.put('/admin/settings/purchase.site_receipts_to_wip', { value: true }));
    const before = await stockOf(site.id, cement.id);
    const wip = await create('purchase.order', {
      order_date: TODAY,
      supplier_id: supA.id,
      warehouse_id: site.id,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '10', rate: '500' }],
    });
    const submitted = await transition('purchase.order', wip.id, 'submit');
    if (submitted.status === 202) await approve(wip.id);
    const made = ok<{ id: string }>(
      await buyer.post(`/purchase/orders/${wip.id}/receipts`, {}),
      201,
    );
    ok(await transition('purchase.grn', made.id, 'post'));
    expect(
      (await postingOf(made.id)).map((l) => [l.code, l.debit, l.credit, l.cost_center_id]),
    ).toEqual([
      ['1142', '5000.00', '0.00', cc.id],
      ['2108', '0.00', '5000.00', null],
    ]);
    expect(await stockOf(site.id, cement.id)).toEqual(before);
    ok(
      await admin.put('/admin/settings/purchase.site_receipts_to_wip', {
        value: false,
        version: 1,
      }),
    );
  });
});

describe('purchase reports (P6-07)', () => {
  const run = (key: string, params: Record<string, unknown> = {}, as: Browser = admin) =>
    as.post(`/reports/${key}/run`, { format: 'json', params });
  const rowsOf = async (key: string, params: Record<string, unknown> = {}) =>
    ok<{ rows: Record<string, unknown>[] }>(await run(key, params)).rows;
  const yesterday = (() => {
    const d = new Date(`${TODAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    return d.toISOString().slice(0, 10);
  })();

  it('received straight to projects: the site receipt charged to WIP, by project and item', async () => {
    expect(await rowsOf('pur.site_receipts', { project: cc.id })).toEqual([
      expect.objectContaining({
        cost_center_code: 'P-GUL',
        item_code: 'CEM-OPC',
        uom: 'kg',
        qty: '500.0000',
        value: '5000.00',
      }),
    ]);
  });

  it('pending deliveries: an approved order not yet received, overdue by its date', async () => {
    const late = await create('purchase.order', {
      order_date: yesterday,
      expected_date: yesterday,
      supplier_id: supA.id,
      warehouse_id: site.id,
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '20', rate: '500' }],
    });
    const submitted = await transition('purchase.order', late.id, 'submit');
    if (submitted.status === 202) await approve(late.id);
    const rows = await rowsOf('pur.pending_deliveries', { supplier: supA.id });
    const line = rows.find((r) => r['doc_no'] === (late['doc_no'] as string));
    expect(line).toMatchObject({
      item_code: 'CEM-OPC',
      ordered_qty: '1000.0000',
      received_qty: '0.0000',
      pending_qty: '1000.0000',
      overdue: 1,
      due_date: yesterday,
    });
    expect(Number(line?.['days_overdue'])).toBeGreaterThanOrEqual(1);
    // Services and fully received lines are not pending.
    expect(rows.some((r) => r['item_code'] === 'SRV-SOIL')).toBe(false);
    expect(rows.every((r) => Number(r['pending_qty']) > 0)).toBe(true);
  });

  it('the order register: amounts, received and billed per order', async () => {
    const rows = await rowsOf('pur.order_register', { from: yesterday, to: TODAY });
    const db = await world.owner.db.execute<{ id: string; received: string; billed: string }>(sql`
      select o.id,
             (select coalesce(sum(received_value), 0) from pur_order_lines where order_id = o.id)::text as received,
             (select coalesce(sum(total), 0) from pur_bills where order_id = o.id and status = 'posted')::text as billed
        from pur_orders o where o.status <> 'draft'`);
    // Every order but drafts, once.
    expect(rows).toHaveLength(db.rows.length);
    const first = rows.find((r) => r['doc_no'] === (order['doc_no'] as string));
    const o = db.rows.find((d) => d.id === order.id)!;
    expect(Number(first?.['received_value'])).toBe(Number(o.received));
    expect(Number(first?.['billed_total'])).toBe(Number(o.billed));
    expect(first).toMatchObject({ supplier_name: 'Akij Cement', warehouse_code: 'GUL' });
  });

  it('price history: order and bill rates per base unit, net of discount; the summary agrees', async () => {
    const history = await rowsOf('pur.price_history', { item: cement.id });
    const orders = history.filter((r) => r['source'] === 'order').map((r) => r['rate']);
    // 480 a bag less 5 % = 456 / 50 kg; 500 a bag = 10 a kg.
    expect(orders).toEqual(expect.arrayContaining(['9.1200', '10.0000']));
    // Posted bills only (the bill cancelled above is gone).
    const billed = await world.owner.db.execute<{ n: string }>(sql`
      select count(*)::text as n from pur_bill_lines l join pur_bills b on b.id = l.bill_id
       where b.status = 'posted' and l.item_id = ${cement.id}`);
    expect(history.filter((r) => r['source'] === 'bill')).toHaveLength(Number(billed.rows[0]!.n));
    const summary = await rowsOf('pur.price_summary', { item: cement.id });
    expect(summary).toHaveLength(1);
    const rates = history.map((r) => Number(r['rate']));
    expect(Number(summary[0]!['lowest'])).toBe(Math.min(...rates));
    expect(Number(summary[0]!['highest'])).toBe(Math.max(...rates));
    expect(Number(summary[0]!['times'])).toBe(history.length);
  });

  it('without the report grant the purchase reports are refused', async () => {
    expect((await run('pur.order_register', {}, buyer)).status).toBe(403);
    expect((await run('pur.site_receipts', {}, buyer)).status).toBe(403);
  });
});
