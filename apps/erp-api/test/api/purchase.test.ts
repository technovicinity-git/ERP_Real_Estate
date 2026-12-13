// Purchase P6-03 (08-MODULES/purchase-inventory.md "Purchase"):
//   - a requisition from a project site: base quantities and the estimate, items once, whole
//     units; submitted for approval, approved through the inbox; drafts only are edited;
//   - suppliers' quotations against the approved requisition (lines filled from it, rates and
//     VAT entered, totals), suppliers and contractors only, once per supplier;
//   - the comparative statement: the matrix with the lowest landed offers, a reason for any other
//     choice, expired quotations refused, one open statement per requisition, approved through the
//     inbox, then the quotations stay; draft orders per chosen supplier, made once;
//   - purchase orders: totals with discount and VAT, approval by amount (purchase, then
//     management above the high-value setting, or none under the auto-approve amount), the
//     requisition's ordered quantities under a lock (never past what was asked), cancel and
//     short-close give quantities back; the order from a requisition without quotations; print.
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
/** Raises requisitions, quotations, statements and orders; admin approves (no self-approval). */
let buyer: Browser;
/** Who the helpers act as: admin while setting up, then the buyer. */
let actor: Browser;
const TODAY = todayIn();
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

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

/** Approves the open request on `recordId` from the approvals inbox. */
async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  ok(await admin.post(`/approvals/${req!.id}/approve`, {}));
}
async function orderedQty(requisitionLineId: string) {
  const r = await world.owner.db.execute<{ q: string }>(
    sql`select ordered_qty::text as q from pur_requisition_lines where id = ${requisitionLineId}`,
  );
  return r.rows[0]!.q;
}

let kg: Row, bag: Row;
let cement: Row, rod: Row;
let site: Row;
let supA: Row, supB: Row, customer: Row;
let requisition: Row;
let cementLine: string, rodLine: string;
let quoteA: Row, quoteB: Row;
let comparison: Row;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.192';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  actor = admin;
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['pr', 'pur.requisition', 'PR'],
    ['sq', 'pur.quotation', 'SQ'],
    ['cs', 'pur.comparison', 'CS'],
    ['po', 'pur.order', 'PO'],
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
  const cc = await create('core_admin.cost_center', { code: 'P-BANANI', name: 'Banani Heights' });
  kg = await create('inventory.uom', { code: 'kg', name: 'Kilogram' });
  bag = await create('inventory.uom', { code: 'bag', name: 'Bag', whole_only: true });
  cement = await create('inventory.item', {
    code: 'CEM-OPC',
    name: 'Cement (OPC)',
    base_uom_id: kg.id,
    conversions: [{ uom_id: bag.id, factor: '50' }],
  });
  rod = await create('inventory.item', {
    code: 'MS-ROD-16',
    name: 'MS rod 16 mm',
    base_uom_id: kg.id,
  });
  site = await create('inventory.warehouse', {
    code: 'BAN',
    name: 'Banani site',
    kind: 'site',
    cost_center_id: cc.id,
  });
  supA = await create('core_admin.party', {
    code: 'SUP-A',
    name: 'Akij Cement',
    party_type: 'supplier',
  });
  supB = await create('core_admin.party', {
    code: 'SUP-B',
    name: 'Bashundhara Steel',
    party_type: 'supplier',
  });
  customer = await create('core_admin.party', {
    code: 'CUS-X',
    name: 'Rahim',
    party_type: 'customer',
  });

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'buyer', name: { en: 'Buyer' } }),
    201,
  );
  const grants = [
    ...['requisition', 'quotation', 'comparison', 'order'].flatMap((e) =>
      ['read', 'create', 'update', 'delete'].map((a) => `pur.${e}.${a}`),
    ),
    'wf.pur_requisition.submit',
    'wf.pur_requisition.close',
    'wf.pur_requisition.cancel',
    'wf.pur_comparison.submit',
    'wf.pur_comparison.cancel',
    'wf.pur_order.submit',
    'wf.pur_order.close',
    'wf.pur_order.cancel',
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
  buyer.ip = '203.0.113.193';
  expect((await buyer.login(SALES.username, SALES.password)).status).toBe(200);
  actor = buyer;
});

afterAll(async () => {
  await world?.close();
});

describe('requisitions', () => {
  it('a requisition from a site: base quantities, estimate, items once, whole units', async () => {
    const twice = await buyer.post('/e/purchase.requisition', {
      requisition_date: TODAY,
      warehouse_id: site.id,
      purpose: 'Level 4 slab casting',
      lines: [
        { item_id: cement.id, uom_id: bag.id, qty: '10' },
        { item_id: cement.id, qty: '5' },
      ],
    });
    expect(ruleOf(twice)).toBe('duplicate_item');
    const half = await buyer.post('/e/purchase.requisition', {
      requisition_date: TODAY,
      warehouse_id: site.id,
      purpose: 'Level 4 slab casting',
      lines: [{ item_id: cement.id, uom_id: bag.id, qty: '10.5' }],
    });
    expect(ruleOf(half)).toBe('whole_units');

    requisition = await create('purchase.requisition', {
      requisition_date: TODAY,
      warehouse_id: site.id,
      required_by: addDays(TODAY, 10),
      priority: 'urgent',
      purpose: 'Level 4 slab casting',
      lines: [
        { item_id: cement.id, uom_id: bag.id, qty: '200', est_rate: '520' },
        { item_id: rod.id, qty: '12000', est_rate: '95' },
      ],
    });
    requisition = await get('purchase.requisition', requisition.id);
    expect(requisition).toMatchObject({
      doc_no: 'PR-00001',
      status: 'draft',
      order_status: 'none',
      line_count: 2,
      estimated_total: '1244000.00',
    });
    const lines = requisition['lines'] as Lines;
    cementLine = lines.find((l) => l['item_id'] === cement.id)!.id;
    rodLine = lines.find((l) => l['item_id'] === rod.id)!.id;
    expect(lines.find((l) => l.id === cementLine)).toMatchObject({
      base_qty: '10000.0000',
      est_amount: '104000.00',
    });
    // The system's quantities can't be set by a client.
    const forged = await buyer.post('/e/purchase.requisition', {
      requisition_date: TODAY,
      warehouse_id: site.id,
      purpose: 'x',
      lines: [{ item_id: rod.id, qty: '1', ordered_qty: '1' }],
    });
    expect(forged.status).toBe(400);
  });

  it('nothing is quoted before approval; submit → waiting → approved; then not edited', async () => {
    const early = await buyer.post('/e/purchase.quotation', {
      requisition_id: requisition.id,
      supplier_id: supA.id,
      quotation_date: TODAY,
    });
    expect(ruleOf(early)).toBe('requisition_not_open');
    const sent = await transition('purchase.requisition', requisition.id, 'submit');
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    expect((await get('purchase.requisition', requisition.id))['status']).toBe('pending_approval');
    await approve(requisition.id);
    requisition = await get('purchase.requisition', requisition.id);
    expect(requisition).toMatchObject({ status: 'approved', approved_on: TODAY });
    const edit = await buyer.patch(`/e/purchase.requisition/${requisition.id}`, {
      version: requisition.version,
      purpose: 'changed',
    });
    expect(ruleOf(edit)).toBe('requisition_not_draft');
  });
});

describe('quotations', () => {
  it('lines come from the requisition; rates and VAT make the total', async () => {
    expect(
      ruleOf(
        await buyer.post('/e/purchase.quotation', {
          requisition_id: requisition.id,
          supplier_id: customer.id,
          quotation_date: TODAY,
        }),
      ),
    ).toBe('not_supplier');
    quoteA = await create('purchase.quotation', {
      requisition_id: requisition.id,
      supplier_id: supA.id,
      quotation_date: TODAY,
      valid_until: addDays(TODAY, 15),
      delivery_days: 3,
      payment_terms: '30 days after delivery',
    });
    quoteA = await get('purchase.quotation', quoteA.id);
    const linesA = quoteA['lines'] as Lines;
    expect(linesA).toHaveLength(2);
    expect(linesA.find((l) => l['requisition_line_id'] === cementLine)).toMatchObject({
      item_id: cement.id,
      uom_id: bag.id,
      qty: '200.0000',
      rate: null,
    });
    // A: cement 510/bag + 7.5% VAT; rod 98/kg.
    quoteA = ok<{ data: Row }>(
      await buyer.patch(`/e/purchase.quotation/${quoteA.id}`, {
        version: quoteA.version,
        lines: linesA.map((l) => ({
          id: l.id,
          requisition_line_id: l['requisition_line_id'],
          qty: l['qty'],
          rate: l['requisition_line_id'] === cementLine ? '510' : '98',
          vat_pct: l['requisition_line_id'] === cementLine ? '7.5' : '0',
        })),
      }),
    ).data;
    // 200 × 510 = 102000 + 7650 VAT = 109650; 12000 × 98 = 1176000.
    expect(quoteA['total']).toBe('1285650.00');

    quoteB = await create('purchase.quotation', {
      requisition_id: requisition.id,
      supplier_id: supB.id,
      quotation_date: TODAY,
      valid_until: addDays(TODAY, 15),
      lines: [
        { requisition_line_id: cementLine, qty: '200', rate: '530' },
        { requisition_line_id: rodLine, qty: '12000', rate: '94.5' },
      ],
    });
    quoteB = await get('purchase.quotation', quoteB.id);
    expect(quoteB['total']).toBe('1240000.00');
    expect(
      ruleOf(
        await buyer.post('/e/purchase.quotation', {
          requisition_id: requisition.id,
          supplier_id: supA.id,
          quotation_date: TODAY,
        }),
      ),
    ).toBe('duplicate_quotation');
    expect(
      ruleOf(
        await buyer.patch(`/e/purchase.quotation/${quoteB.id}`, {
          version: quoteB.version,
          supplier_id: supA.id,
        }),
      ),
    ).toBe('quotation_fixed');
  });
});

describe('comparative statement', () => {
  type Statement = {
    comparison: { version: number; editable: boolean; selectedTotal: string; status: string };
    suppliers: { quotationId: string; supplier: string; expired: boolean }[];
    lines: {
      requisitionLineId: string;
      offers: { quotationId: string; quotationLineId: string; lowest: boolean }[];
      selected: { quotationLineId: string } | null;
    }[];
  };
  let statement: Statement;
  const offer = (line: string, quotationId: string) =>
    statement.lines
      .find((l) => l.requisitionLineId === line)!
      .offers.find((o) => o.quotationId === quotationId)!;

  it('the matrix flags the lowest landed offer per line', async () => {
    comparison = await create('purchase.comparison', {
      requisition_id: requisition.id,
      cs_date: TODAY,
    });
    expect(comparison['doc_no']).toBe('CS-00001');
    expect(
      ruleOf(
        await buyer.post('/e/purchase.comparison', {
          requisition_id: requisition.id,
          cs_date: TODAY,
        }),
      ),
    ).toBe('comparison_exists');
    statement = ok<Statement>(await buyer.get(`/purchase/comparisons/${comparison.id}/statement`));
    expect(statement.suppliers.map((s) => s.supplier).sort()).toEqual([
      'Akij Cement',
      'Bashundhara Steel',
    ]);
    // Cement: A 510 + 7.5% = 548.25 vs B 530 → B lowest. Rod: B 94.5 vs A 98 → B lowest.
    expect(offer(cementLine, quoteB.id).lowest).toBe(true);
    expect(offer(cementLine, quoteA.id).lowest).toBe(false);
    expect(offer(rodLine, quoteB.id).lowest).toBe(true);
  });

  it('another offer than the lowest needs a reason; the selection is saved', async () => {
    const noReason = await buyer.put(`/purchase/comparisons/${comparison.id}/selection`, {
      version: statement.comparison.version,
      lines: [
        {
          requisitionLineId: cementLine,
          quotationLineId: offer(cementLine, quoteA.id).quotationLineId,
        },
      ],
    });
    expect(ruleOf(noReason)).toBe('reason_required');
    statement = ok<Statement>(
      await buyer.put(`/purchase/comparisons/${comparison.id}/selection`, {
        version: statement.comparison.version,
        lines: [
          {
            requisitionLineId: cementLine,
            quotationLineId: offer(cementLine, quoteA.id).quotationLineId,
            reason: 'Akij delivers in 3 days; slab casting date is fixed',
          },
          {
            requisitionLineId: rodLine,
            quotationLineId: offer(rodLine, quoteB.id).quotationLineId,
          },
        ],
      }),
    );
    // 109650 (A cement with VAT) + 1134000 (B rod).
    expect(statement.comparison.selectedTotal).toBe('1243650.00');
    expect(statement.lines.every((l) => l.selected)).toBe(true);
    // A stale version is refused.
    const stale = await buyer.put(`/purchase/comparisons/${comparison.id}/selection`, {
      version: 1,
      lines: [],
    });
    expect(stale.status).toBe(409);
  });

  it('an expired quotation can’t be chosen', async () => {
    const fresh = await get('purchase.quotation', quoteB.id);
    ok(
      await buyer.patch(`/e/purchase.quotation/${quoteB.id}`, {
        version: fresh.version,
        quotation_date: addDays(TODAY, -20),
        valid_until: addDays(TODAY, -1),
      }),
    );
    statement = ok<Statement>(await buyer.get(`/purchase/comparisons/${comparison.id}/statement`));
    expect(statement.suppliers.find((s) => s.quotationId === quoteB.id)!.expired).toBe(true);
    const res = await buyer.put(`/purchase/comparisons/${comparison.id}/selection`, {
      version: statement.comparison.version,
      lines: [
        { requisitionLineId: rodLine, quotationLineId: offer(rodLine, quoteB.id).quotationLineId },
      ],
    });
    expect(ruleOf(res)).toBe('quotation_expired');
    const again = await get('purchase.quotation', quoteB.id);
    ok(
      await buyer.patch(`/e/purchase.quotation/${quoteB.id}`, {
        version: again.version,
        quotation_date: TODAY,
        valid_until: addDays(TODAY, 15),
      }),
    );
  });

  it('approved through the inbox; then its quotations stay and orders are made once', async () => {
    expect((await transition('purchase.comparison', comparison.id, 'submit')).status).toBe(202);
    await approve(comparison.id);
    comparison = await get('purchase.comparison', comparison.id);
    expect(comparison).toMatchObject({ status: 'approved', selected_total: '1243650.00' });
    const locked = await get('purchase.quotation', quoteA.id);
    expect(
      ruleOf(
        await buyer.patch(`/e/purchase.quotation/${quoteA.id}`, {
          version: locked.version,
          note: 'x',
        }),
      ),
    ).toBe('quotation_locked');

    const made = ok<{ orders: { id: string; docNo: string; supplier: string; total: string }[] }>(
      await buyer.post(`/purchase/comparisons/${comparison.id}/orders`, {}),
      201,
    );
    expect(made.orders.map((o) => [o.supplier, o.total]).sort()).toEqual([
      ['Akij Cement', '109650.00'],
      ['Bashundhara Steel', '1134000.00'],
    ]);
    expect(ruleOf(await buyer.post(`/purchase/comparisons/${comparison.id}/orders`, {}))).toBe(
      'orders_exist',
    );
    const poA = await get(
      'purchase.order',
      made.orders.find((o) => o.supplier === 'Akij Cement')!.id,
    );
    expect(poA).toMatchObject({
      status: 'draft',
      warehouse_id: site.id,
      comparison_id: comparison.id,
      payment_terms: '30 days after delivery',
      expected_date: addDays(TODAY, 3),
      subtotal: '102000.00',
      vat_total: '7650.00',
      total: '109650.00',
    });
  });
});

describe('purchase orders', () => {
  async function orderOf(supplier: Row) {
    const list = ok<{ data: Row[] }>(
      await buyer.get(
        `/e/purchase.order?filter=${encodeURIComponent(JSON.stringify({ field: 'supplier_id', op: 'eq', value: supplier.id }))}`,
      ),
    ).data;
    return get('purchase.order', list.find((o) => o['status'] !== 'cancelled')!.id);
  }

  it('approval by amount: purchase approval, then management above the high value', async () => {
    const poA = await orderOf(supA);
    expect((await transition('purchase.order', poA.id, 'submit')).status).toBe(202);
    await approve(poA.id);
    expect(await get('purchase.order', poA.id)).toMatchObject({
      status: 'approved',
      approved_on: TODAY,
    });
    expect(await orderedQty(cementLine)).toBe('10000.0000');
    expect((await get('purchase.requisition', requisition.id))['order_status']).toBe('partial');

    // 1,134,000 is above the high-value amount (1,000,000): two approvals.
    const poB = await orderOf(supB);
    expect((await transition('purchase.order', poB.id, 'submit')).status).toBe(202);
    await approve(poB.id);
    expect((await get('purchase.order', poB.id))['status']).toBe('pending_approval');
    await approve(poB.id);
    expect((await get('purchase.order', poB.id))['status']).toBe('approved');
    expect(await orderedQty(rodLine)).toBe('12000.0000');
    expect((await get('purchase.requisition', requisition.id))['order_status']).toBe('ordered');
  });

  it('nothing is ordered past the requisition, even on a hand-made order', async () => {
    expect(
      ruleOf(
        await buyer.post(`/purchase/requisitions/${requisition.id}/orders`, {
          supplierId: supA.id,
        }),
      ),
    ).toBe('nothing_to_order');
    const extra = await create('purchase.order', {
      order_date: TODAY,
      supplier_id: supA.id,
      warehouse_id: site.id,
      lines: [{ item_id: rod.id, qty: '10', rate: '98', requisition_line_id: rodLine }],
    });
    const fresh = await get('purchase.order', extra.id);
    expect(fresh['total']).toBe('980.00');
    // Under the auto-approve amount it applies at once — and is refused there.
    ok(await admin.put(`/admin/settings/purchase.order_auto_approve_limit`, { value: '5000.00' }));
    expect(ruleOf(await transition('purchase.order', extra.id, 'submit'))).toBe('over_requisition');
    expect((await get('purchase.order', extra.id))['status']).toBe('draft');
    // A line's item must be the requisition line's.
    expect(
      ruleOf(
        await buyer.patch(`/e/purchase.order/${extra.id}`, {
          version: fresh.version,
          lines: [{ item_id: cement.id, qty: '1', rate: '1', requisition_line_id: rodLine }],
        }),
      ),
    ).toBe('item_mismatch');
    ok(await buyer.delete(`/e/purchase.order/${extra.id}?version=${fresh.version}`), 204);
  });

  it('short-closing gives back what was not delivered; the rest can be ordered again', async () => {
    const poB = await orderOf(supB);
    expect(
      ruleOf(await transition('purchase.requisition', requisition.id, 'cancel', 'not needed')),
    ).toBe('requisition_in_comparison');
    expect((await transition('purchase.order', poB.id, 'close')).status).toBe(400);
    ok(await transition('purchase.order', poB.id, 'close', 'Supplier out of stock'));
    expect((await get('purchase.order', poB.id))['status']).toBe('closed');
    expect(await orderedQty(rodLine)).toBe('0.0000');
    expect((await get('purchase.requisition', requisition.id))['order_status']).toBe('partial');

    const made = ok<{ orders: { id: string; supplier: string; total: string }[] }>(
      await buyer.post(`/purchase/requisitions/${requisition.id}/orders`, { supplierId: supA.id }),
      201,
    );
    expect(made.orders).toHaveLength(1);
    const po = await get('purchase.order', made.orders[0]!.id);
    const lines = po['lines'] as Lines;
    // Only the rod is left: 12000 kg at the estimate (95).
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ item_id: rod.id, qty: '12000.0000', rate: '95.0000' });
    expect(po['total']).toBe('1140000.00');
  });

  it('cancelling an approved order gives its quantities back', async () => {
    const poA = await get(
      'purchase.order',
      ok<{ orders: { id: string; supplier: string; status: string }[] }>(
        await buyer.get(`/purchase/requisitions/${requisition.id}/progress`),
      ).orders.find((o) => o.supplier === 'Akij Cement' && o.status === 'approved')!.id,
    );
    ok(await transition('purchase.order', poA.id, 'cancel', 'Wrong cement grade'));
    expect(await orderedQty(cementLine)).toBe('0.0000');
    const progress = ok<{
      requisition: { orderStatus: string };
      lines: { id: string; remaining: string }[];
      quotations: unknown[];
      comparison: { status: string } | null;
    }>(await buyer.get(`/purchase/requisitions/${requisition.id}/progress`));
    expect(progress.requisition.orderStatus).toBe('none');
    expect(progress.lines.find((l) => l.id === cementLine)!.remaining).toBe('10000.0000');
    expect(progress.quotations).toHaveLength(2);
    expect(progress.comparison?.status).toBe('approved');
  });

  it('prints the purchase order in English and Bangla', async () => {
    const po = await orderOf(supA);
    const en = await admin.get(
      `/print/pur_purchase_order/purchase.order/${po.id}/preview?locale=en`,
    );
    expect(en.status, en.text).toBe(200);
    expect(en.text).toContain('Purchase order');
    expect(en.text).toContain(po['doc_no'] as string);
    expect(en.text).toContain('Akij Cement');
    expect(en.text).toContain('MS-ROD-16');
    expect(en.text).toContain('Banani site');
    const bn = await admin.get(
      `/print/pur_purchase_order/purchase.order/${po.id}/preview?locale=bn`,
    );
    expect(bn.status).toBe(200);
    expect(bn.text).toContain('ক্রয়াদেশ');
  });

  it('a draft order is deleted; with its orders cancelled or closed the statement is cancelled', async () => {
    const po = await orderOf(supA);
    expect(po['status']).toBe('draft');
    ok(await buyer.delete(`/e/purchase.order/${po.id}?version=${po.version}`), 204);
    ok(await transition('purchase.comparison', comparison.id, 'cancel', 'Re-tender'));
    expect((await get('purchase.comparison', comparison.id))['status']).toBe('cancelled');
  });
});

describe('requisition status report (P6-07)', () => {
  it('each submitted line: requested, ordered, still to order and received (base unit)', async () => {
    const res = await admin.post('/reports/pur.requisition_status/run', {
      format: 'json',
      params: {},
    });
    const rows = ok<{ rows: Record<string, unknown>[] }>(res).rows;
    const db = await world.owner.db.execute<{
      doc_no: string;
      code: string;
      base_qty: string;
      ordered_qty: string;
    }>(sql`
      select r.doc_no, i.code, l.base_qty::text as base_qty, l.ordered_qty::text as ordered_qty
        from pur_requisition_lines l
        join pur_requisitions r on r.id = l.requisition_id
        join inv_items i on i.id = l.item_id
       where r.status <> 'draft' and l.deleted_at is null`);
    expect(rows).toHaveLength(db.rows.length);
    expect(db.rows.length).toBeGreaterThan(0);
    for (const d of db.rows) {
      const r = rows.find((x) => x['doc_no'] === d.doc_no && x['item_code'] === d.code);
      const left = Math.max(Number(d.base_qty) - Number(d.ordered_qty), 0);
      expect(r).toMatchObject({ requested_qty: d.base_qty, ordered_qty: d.ordered_qty });
      expect(Number(r?.['to_order_qty'])).toBe(left);
      expect(Number(r?.['received_qty'])).toBe(0);
    }
    // The requisition of this suite: the site it is for.
    expect(rows.some((r) => r['doc_no'] === requisition['doc_no'] && r['warehouse_code'])).toBe(
      true,
    );
  });

  it('a buyer without the report grant is refused', async () => {
    expect(
      (await buyer.post('/reports/pur.requisition_status/run', { format: 'json', params: {} }))
        .status,
    ).toBe(403);
  });
});
