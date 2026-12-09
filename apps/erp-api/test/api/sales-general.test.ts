// Sales — general P7-06 (08-MODULES/sales-general.md; AC: invoice → receipt → statement correct):
//   - price lists: a line with no rate takes the default list's price, VAT from the list or the
//     default setting (15 %); two default lists in force on the same day are refused;
//   - an invoice of a stock item (discounted) and a service: totals, due date by the payment
//     terms; posting issues the stock at the average cost and posts Dr 1121 / Cr 4106, Cr 2121,
//     Dr 5109 / Cr 1141; a posted invoice is not edited; stock lines need a warehouse;
//   - a credit note taking a chair back (approved by another user): Dr 4106, Dr 2121 / Cr 1121,
//     Dr 1141 / Cr 5109 at the cost it left at, applied to its invoice;
//   - receipts: allocations within what is received; VDS / AIT deducted post to 1137 / 1136;
//     with no allocation the oldest invoices are settled first and the rest stays on account,
//     allocated later to a new invoice; an invoice with receipts applied is not cancelled; a
//     cancelled receipt reopens its invoice;
//   - the customer statement's running balance and aging equal what the invoices still owe;
//   - an accepted quotation becomes a draft invoice.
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
/** Makes credit notes; admin approves them (no self-approval). */
let clerk: Browser;
const TODAY = todayIn();
const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(422);
  return (res.body as { error: { rule?: string } }).error.rule;
};
async function create(entity: string, body: Record<string, unknown>, as = admin): Promise<Row> {
  return ok<{ data: Row }>(await as.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await admin.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, transition: string, comment?: string, as = admin) =>
  as.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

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
/** Posting lines as `code Dr|Cr amount`, sorted (the order lines are written in doesn't matter). */
const lines = (rows: Awaited<ReturnType<typeof postingOf>>) =>
  rows
    .map((r) =>
      Number(r.debit) > 0 ? `${r.code} Dr ${Number(r.debit)}` : `${r.code} Cr ${Number(r.credit)}`,
    )
    .sort();
async function accountId(code: string) {
  const r = await world.owner.db.execute<{ id: string }>(
    sql`select id from acc_accounts where code = ${code} and deleted_at is null`,
  );
  return r.rows[0]!.id;
}
async function stockOf(warehouseId: string, itemId: string) {
  const r = await world.owner.db.execute<{ qty: string; value: string }>(sql`
    select qty::text as qty, value::text as value from inv_stock_balances
    where warehouse_id = ${warehouseId} and item_id = ${itemId}`);
  return r.rows[0] ?? null;
}

let pcs: Row, hour: Row;
let chair: Row, consult: Row;
let store: Row, cc: Row;
let acme: Row;
let bank: string;
let inv1: Row, inv2: Row;
let chairLine: string;
let receipt1: Row, receipt2: Row;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.201';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['os', 'inv.opening', 'OS'],
    ['qt', 'sal.quotation', 'QT'],
    ['inv', 'sal.invoice', 'INV'],
    ['scn', 'sal.credit_note', 'SCN'],
    ['sr', 'sal.receipt', 'SR'],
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
  bank = await accountId('1111');
  cc = await create('core_admin.cost_center', { code: 'HO', name: 'Head office' });
  pcs = await create('inventory.uom', { code: 'pcs', name: 'Piece', whole_only: true });
  hour = await create('inventory.uom', { code: 'hr', name: 'Hour' });
  chair = await create('inventory.item', {
    code: 'CHAIR',
    name: 'Office chair',
    base_uom_id: pcs.id,
  });
  consult = await create('inventory.item', {
    code: 'SRV-DESIGN',
    name: 'Interior design',
    item_type: 'service',
    base_uom_id: hour.id,
  });
  store = await create('inventory.warehouse', {
    code: 'STORE',
    name: 'Central store',
    kind: 'warehouse',
    cost_center_id: cc.id,
  });
  // 10 chairs in stock at 2,000 each.
  const opening = await create('inventory.stock_opening', {
    opening_date: TODAY,
    warehouse_id: store.id,
    lines: [{ item_id: chair.id, qty: '10', rate: '2000' }],
  });
  ok(await transition('inventory.stock_opening', opening.id, 'post'));
  acme = await create('core_admin.party', {
    code: 'CUS-ACME',
    name: 'Acme Ltd',
    party_type: 'customer',
  });

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'sales_clerk', name: { en: 'Sales clerk' } }),
    201,
  );
  const grants = [
    ...['read', 'create', 'update', 'delete'].map((a) => `sal.credit_note.${a}`),
    'sal.invoice.read',
    'wf.sal_credit_note.submit',
    'wf.sal_credit_note.cancel',
    'inv.item.read',
    'core.party.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  clerk = new Browser(built.app);
  clerk.ip = '203.0.113.202';
  expect((await clerk.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('price lists', () => {
  it('a default list prices items; a second default list in force the same days is refused', async () => {
    const list = await create('sales.price_list', {
      code: 'STD',
      name: 'Standard prices',
      is_default: true,
      items: [
        { item_id: chair.id, rate: '3000', vat_pct: '15' },
        { item_id: consult.id, rate: '5000' },
      ],
    });
    expect((await get('sales.price_list', list.id))['item_count']).toBe(2);
    expect(
      ruleOf(
        await admin.post('/e/sales.price_list', {
          code: 'STD2',
          name: 'Another default',
          is_default: true,
        }),
      ),
    ).toBe('price_list_overlap');
  });
});

describe('invoices', () => {
  it('fills rates and VAT from the list, adds up and sets the due date', async () => {
    inv1 = await create('sales.invoice', {
      invoice_date: TODAY,
      customer_id: acme.id,
      warehouse_id: store.id,
      lines: [
        { item_id: chair.id, qty: '4', discount_pct: '10' },
        { item_id: consult.id, qty: '2' },
      ],
    });
    const saved = await get('sales.invoice', inv1.id);
    expect(saved).toMatchObject({
      discount_total: '1200.00',
      taxable_total: '20800.00',
      vat_total: '3120.00',
      total: '23920.00',
      outstanding: '23920.00',
      payment_status: 'unpaid',
      due_date: addDays(TODAY, 30),
    });
    const ls = saved['lines'] as Lines;
    const c = ls.find((l) => l['item_id'] === chair.id)!;
    chairLine = c.id;
    expect(c).toMatchObject({ rate: '3000.0000', vat_pct: '15.00', taxable: '10800.00' });
    expect(ls.find((l) => l['item_id'] === consult.id)).toMatchObject({
      rate: '5000.0000',
      vat_pct: '15.00',
      vat: '1500.00',
    });
  });

  it('stock lines need a warehouse to post', async () => {
    const noWh = await create('sales.invoice', {
      invoice_date: TODAY,
      customer_id: acme.id,
      lines: [{ item_id: chair.id, qty: '1' }],
    });
    expect(ruleOf(await transition('sales.invoice', noWh.id, 'post'))).toBe('warehouse_required');
    ok(await transition('sales.invoice', noWh.id, 'cancel', 'Entered by mistake'));
  });

  it('posting issues stock at the average cost and posts the sale', async () => {
    ok(await transition('sales.invoice', inv1.id, 'post'));
    const posted = await get('sales.invoice', inv1.id);
    expect(posted).toMatchObject({ status: 'posted', cost_total: '8000.00' });
    expect(lines(await postingOf(inv1.id))).toEqual(
      ['1121 Dr 23920', '4106 Cr 20800', '2121 Cr 3120', '5109 Dr 8000', '1141 Cr 8000'].sort(),
    );
    const receivable = (await postingOf(inv1.id)).find((r) => r.code === '1121')!;
    expect(receivable.party_id).toBe(acme.id);
    expect((await postingOf(inv1.id)).find((r) => r.code === '5109')!.cost_center_id).toBe(cc.id);
    expect(await stockOf(store.id, chair.id)).toEqual({ qty: '6.0000', value: '12000.00' });
    expect(
      ruleOf(
        await admin.patch(`/e/sales.invoice/${inv1.id}`, {
          version: posted.version,
          note: 'late edit',
        }),
      ),
    ).toBe('invoice_not_draft');
  });
});

describe('credit notes', () => {
  it('takes a chair back at the invoice’s net rate and its cost, once approved', async () => {
    const other = await create('sales.invoice', {
      invoice_date: TODAY,
      customer_id: acme.id,
      lines: [{ description: 'Delivery charge', qty: '1', rate: '500' }],
    });
    const otherLine = ((await get('sales.invoice', other.id))['lines'] as Lines)[0]!.id;
    expect(
      ruleOf(
        await clerk.post('/e/sales.credit_note', {
          credit_date: TODAY,
          invoice_id: inv1.id,
          reason: 'Wrong line',
          lines: [{ invoice_line_id: otherLine, qty: '1' }],
        }),
      ),
    ).toBe('line_not_on_invoice');
    ok(await transition('sales.invoice', other.id, 'cancel', 'Not needed'));
    const note = await create(
      'sales.credit_note',
      {
        credit_date: TODAY,
        invoice_id: inv1.id,
        reason: 'One chair damaged in delivery',
        return_to_stock: true,
        lines: [{ invoice_line_id: chairLine, qty: '1' }],
      },
      clerk,
    );
    expect(await get('sales.credit_note', note.id)).toMatchObject({
      customer_id: acme.id,
      taxable_total: '2700.00',
      vat_total: '405.00',
      total: '3105.00',
      cost_total: '2000.00',
    });
    ok(await transition('sales.credit_note', note.id, 'submit', undefined, clerk), 202);
    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === note.id)!;
    ok(await admin.post(`/approvals/${req.id}/approve`, {}));
    expect(await get('sales.credit_note', note.id)).toMatchObject({
      status: 'posted',
      applied: '3105.00',
      unapplied: '0.00',
    });
    expect(lines(await postingOf(note.id))).toEqual(
      ['4106 Dr 2700', '2121 Dr 405', '1121 Cr 3105', '1141 Dr 2000', '5109 Cr 2000'].sort(),
    );
    expect(await get('sales.invoice', inv1.id)).toMatchObject({
      credited: '3105.00',
      outstanding: '20815.00',
      payment_status: 'partial',
    });
    expect(await stockOf(store.id, chair.id)).toEqual({ qty: '7.0000', value: '14000.00' });
  });
});

describe('receipts', () => {
  it('allocations stay within what is received; VDS and AIT post to their accounts', async () => {
    expect(
      ruleOf(
        await admin.post('/e/sales.receipt', {
          receipt_date: TODAY,
          customer_id: acme.id,
          method: 'bank_transfer',
          deposit_account_id: bank,
          amount: '9000',
          allocations: [{ invoice_id: inv1.id, amount: '30000' }],
        }),
      ),
    ).toBe('over_allocated');
    expect(
      ruleOf(
        await admin.post('/e/sales.receipt', {
          receipt_date: TODAY,
          customer_id: acme.id,
          deposit_account_id: await accountId('1121'),
          amount: '9000',
        }),
      ),
    ).toBe('not_cash_bank');
    receipt1 = await create('sales.receipt', {
      receipt_date: TODAY,
      customer_id: acme.id,
      method: 'bank_transfer',
      deposit_account_id: bank,
      reference_no: 'TRX-881',
      amount: '9000',
      vds_amount: '500',
      ait_amount: '500',
      allocations: [{ invoice_id: inv1.id, amount: '10000' }],
    });
    expect(await get('sales.receipt', receipt1.id)).toMatchObject({
      settled: '10000.00',
      allocated: '10000.00',
      unallocated: '0.00',
    });
    ok(await transition('sales.receipt', receipt1.id, 'post'));
    expect(lines(await postingOf(receipt1.id))).toEqual(
      ['1111 Dr 9000', '1137 Dr 500', '1136 Dr 500', '1121 Cr 10000'].sort(),
    );
    expect(await get('sales.invoice', inv1.id)).toMatchObject({
      received: '10000.00',
      outstanding: '10815.00',
      payment_status: 'partial',
    });
  });

  it('with no allocation it settles the oldest first; the rest is allocated later', async () => {
    receipt2 = await create('sales.receipt', {
      receipt_date: TODAY,
      customer_id: acme.id,
      method: 'cash',
      deposit_account_id: await accountId('1101'),
      amount: '15000',
    });
    ok(await transition('sales.receipt', receipt2.id, 'post'));
    expect(await get('sales.receipt', receipt2.id)).toMatchObject({
      allocated: '10815.00',
      unallocated: '4185.00',
    });
    expect(await get('sales.invoice', inv1.id)).toMatchObject({
      outstanding: '0.00',
      payment_status: 'paid',
    });

    inv2 = await create('sales.invoice', {
      invoice_date: TODAY,
      customer_id: acme.id,
      lines: [{ item_id: consult.id, qty: '1' }],
    });
    ok(await transition('sales.invoice', inv2.id, 'post'));
    expect((await get('sales.invoice', inv2.id))['total']).toBe('5750.00');

    expect(
      ruleOf(
        await admin.post(`/sales/receipts/${receipt2.id}/allocate`, {
          allocations: [{ invoiceId: inv2.id, amount: '6000' }],
        }),
      ),
    ).toBe('over_allocated');
    const card = ok<{
      document: { unallocated: string };
      allocations: { docNo: string; amount: string }[];
      journal: unknown[];
    }>(await admin.post(`/sales/receipts/${receipt2.id}/allocate`, {}));
    expect(card.document.unallocated).toBe('0.00');
    expect(card.allocations.map((a) => a.amount)).toEqual(['10815.00', '4185.00']);
    expect(card.journal.length).toBeGreaterThan(0);
    expect(await get('sales.invoice', inv2.id)).toMatchObject({
      received: '4185.00',
      outstanding: '1565.00',
    });
    expect(ruleOf(await admin.post(`/sales/receipts/${receipt2.id}/allocate`, {}))).toBe(
      'nothing_left',
    );
  });

  it('an invoice with receipts applied is not cancelled; a cancelled receipt reopens it', async () => {
    expect(ruleOf(await transition('sales.invoice', inv1.id, 'cancel', 'Duplicate'))).toBe(
      'invoice_settled',
    );
    ok(await transition('sales.receipt', receipt1.id, 'cancel', 'Bounced transfer'));
    expect(lines(await postingOf(receipt1.id, true))).toEqual(
      ['1111 Cr 9000', '1137 Cr 500', '1136 Cr 500', '1121 Dr 10000'].sort(),
    );
    expect(await get('sales.invoice', inv1.id)).toMatchObject({
      received: '10815.00',
      outstanding: '10000.00',
      payment_status: 'partial',
    });
  });

  it('the settlement card shows what settles the invoice and its journal', async () => {
    const card = ok<{
      invoice: { outstanding: string; credited: string; margin: string };
      receipts: { docNo: string; status: string }[];
      creditNotes: { applied: string }[];
      journal: { code: string }[];
    }>(await admin.get(`/sales/invoices/${inv1.id}/settlement`));
    expect(card.invoice).toMatchObject({
      outstanding: '10000.00',
      credited: '3105.00',
      margin: '12800.00',
    });
    expect(card.receipts.map((r) => r.status).sort()).toEqual(['cancelled', 'posted']);
    expect(card.creditNotes.map((n) => n.applied)).toEqual(['3105.00']);
    expect(card.journal.map((j) => j.code).sort()).toEqual(
      ['1121', '1141', '2121', '4106', '5109'].sort(),
    );
  });
});

describe('customer statement', () => {
  it('runs the balance to what the invoices still owe, with aging', async () => {
    const s = ok<{
      opening: string;
      closing: string;
      onAccount: string;
      rows: { kind: string; balance: string }[];
      aging: Record<string, string>;
      openInvoices: { outstanding: string }[];
    }>(await admin.get(`/sales/customers/${acme.id}/statement?from=${TODAY}&to=${TODAY}`));
    expect(s.opening).toBe('0.00');
    // 23,920 + 5,750 − 3,105 − 15,000 (the cancelled receipt is left out).
    expect(s.closing).toBe('11565.00');
    expect(s.rows.map((r) => r.kind).sort()).toEqual(
      ['credit_note', 'invoice', 'invoice', 'receipt'].sort(),
    );
    expect(s.aging).toMatchObject({ current: '11565.00', total: '11565.00' });
    expect(s.openInvoices.map((i) => i.outstanding).sort()).toEqual(['10000.00', '1565.00']);
    expect(s.onAccount).toBe('0.00');
    expect(
      (await admin.get(`/sales/customers/${acme.id}/statement?from=${TODAY}&to=2000-01-01`)).status,
    ).toBe(400);
  });

  it('the clerk without the statement permission is refused', async () => {
    expect(
      (await clerk.get(`/sales/customers/${acme.id}/statement?from=${TODAY}&to=${TODAY}`)).status,
    ).toBe(403);
  });
});

describe('quotations', () => {
  it('an accepted quotation becomes a draft invoice', async () => {
    const q = await create('sales.quotation', {
      quotation_date: TODAY,
      customer_id: acme.id,
      lines: [{ item_id: consult.id, qty: '3' }],
    });
    expect((await get('sales.quotation', q.id))['total']).toBe('17250.00');
    ok(await transition('sales.quotation', q.id, 'send'));
    ok(await transition('sales.quotation', q.id, 'accept'));
    ok(await transition('sales.quotation', q.id, 'invoice'));
    const done = await get('sales.quotation', q.id);
    expect(done['status']).toBe('invoiced');
    const invoice = await get('sales.invoice', done['invoice_id'] as string);
    expect(invoice).toMatchObject({
      status: 'draft',
      quotation_id: q.id,
      total: '17250.00',
      customer_id: acme.id,
    });
    expect(String(invoice['doc_no'])).toMatch(/^INV-/);
  });
});
