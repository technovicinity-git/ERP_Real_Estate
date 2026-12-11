// Purchase P6-06 (08-MODULES/purchase-inventory.md "Work orders"; AC: work orders and contractor
// running bills with retention and advance adjustment):
//   - a work order for a contractor (not a supplier) on a project cost centre with a BOQ;
//     retention + security money ≤ 100 %; billed quantities are the system's; approved by
//     `pur.work_order.approve`; nothing is billed or advanced before;
//   - an advance against it (no more than agreed) posts Dr 1132 advance to contractors /
//     Cr the bank account; it can't be cancelled once recovered;
//   - running bills: one open at a time, lines from the BOQ measured to date (no more than the
//     BOQ, no less than earlier bills), deductions from the work order and the withholding
//     settings, the advance recovered up to what is outstanding; approved and posted on the day:
//     Dr 1142 WIP (cost centre) / Cr 2105 retention, 2109 security, 1132 advance, 2123 VDS,
//     2122 TDS, 2102 contractor payable — line by line; only the latest bill is cancelled and
//     reversed, giving its quantities, recovery and retention back; RA numbers run on;
//   - completing the work closes billing; releasing posts Dr 2105 + 2109 / Cr 1132 (the advance
//     still outstanding) + 2102; every contractor account nets to what is owed.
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
/** Site engineer / accounts: makes work orders, advances and bills; admin approves. */
let site: Browser;
const TODAY = todayIn();

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(422);
  return (res.body as { error: { rule?: string } }).error.rule;
};
const pathOf = (res: { body: unknown }) =>
  (res.body as { error: { details?: { path: string }[] } }).error.details?.[0]?.path;
async function create(entity: string, body: Record<string, unknown>, as = site): Promise<Row> {
  return ok<{ data: Row }>(await as.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await site.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, transition: string, comment?: string) =>
  site.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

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
    posting_date: string;
  }>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit, l.party_id,
           l.cost_center_id, v.posting_date::text as posting_date
    from acc_vouchers v
    join acc_voucher_lines l on l.voucher_id = v.id
    join acc_accounts a on a.id = l.account_id
    where v.source_id = ${sourceId} and v.status = 'posted'
      and (v.reversal_of is ${reversal ? sql`not null` : sql`null`})
    order by l.line_no`);
  return r.rows;
}
const brief = (rows: Awaited<ReturnType<typeof postingOf>>) =>
  rows.map((r) => [r.code, r.debit, r.credit, r.party_id, r.cost_center_id]);
async function accountBalance(code: string) {
  const r = await world.owner.db.execute<{ b: string }>(sql`
    select coalesce(sum(e.debit - e.credit), 0)::numeric(18,2)::text as b
    from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
    where a.code = ${code}`);
  return r.rows[0]!.b;
}
async function accountId(code: string) {
  const r = await world.owner.db.execute<{ id: string }>(
    sql`select id from acc_accounts where code = ${code} and deleted_at is null`,
  );
  return r.rows[0]!.id;
}

/** The lines of a running bill with the quantities measured to date, as an edit sends them. */
async function measure(billId: string, cumulative: Record<string, string>) {
  const b = await get('purchase.running_bill', billId);
  const lines = b['lines'] as Lines;
  return site.patch(`/e/purchase.running_bill/${billId}`, {
    version: b.version,
    lines: lines.map((l) => ({
      id: l.id,
      work_order_line_id: l['work_order_line_id'],
      cumulative_qty: cumulative[l['work_order_line_id'] as string] ?? l['cumulative_qty'],
    })),
  });
}

let cum: Row, sqm: Row, cc: Row;
let rahim: Row, supplier: Row;
let wo: Row;
let rcc: string, brick: string;
let bank: string;
let advance: string;
let rb1: string, rb2: string, rb3: string;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.201';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['wo', 'pur.work_order', 'WO'],
    ['ca', 'pur.contractor_advance', 'CA'],
    ['rb', 'pur.running_bill', 'RB'],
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
    ['purchase.vds_services_pct', '7.5'],
    ['purchase.tds_services_pct', '5'],
  ] as const)
    ok(await admin.put(`/admin/settings/${key}`, { value }));
  bank = await accountId('1111');
  cc = await create('core_admin.cost_center', { code: 'P-GUL', name: 'Gulshan Tower' }, admin);
  cum = await create('inventory.uom', { code: 'cum', name: 'Cubic metre' }, admin);
  sqm = await create('inventory.uom', { code: 'sqm', name: 'Square metre' }, admin);
  rahim = await create(
    'core_admin.party',
    { code: 'CON-R', name: 'Rahim Construction', party_type: 'contractor' },
    admin,
  );
  supplier = await create(
    'core_admin.party',
    { code: 'SUP-A', name: 'Akij Cement', party_type: 'supplier' },
    admin,
  );

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'site_works', name: { en: 'Site works' } }),
    201,
  );
  const grants = [
    ...['work_order', 'contractor_advance', 'running_bill'].flatMap((e) =>
      ['read', 'create', 'update', 'delete'].map((a) => `pur.${e}.${a}`),
    ),
    'wf.pur_work_order.submit',
    'wf.pur_work_order.complete',
    'wf.pur_work_order.release',
    'wf.pur_work_order.cancel',
    'wf.pur_contractor_advance.post',
    'wf.pur_contractor_advance.cancel',
    'wf.pur_running_bill.submit',
    'wf.pur_running_bill.cancel',
    'inv.uom.read',
    'core.party.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  site = new Browser(built.app);
  site.ip = '203.0.113.202';
  expect((await site.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('work orders', () => {
  it('a contractor’s work order with a BOQ; checks on save', async () => {
    const base = {
      wo_date: TODAY,
      cost_center_id: cc.id,
      title: 'RCC and brick work, levels 3 to 6',
      retention_pct: '5',
      security_pct: '2.5',
      advance_recovery_pct: '10',
      advance_agreed: '200000',
      lines: [
        {
          boq_code: '3.1',
          description: 'RCC slab casting',
          uom_id: cum.id,
          qty: '100',
          rate: '8500',
        },
        {
          boq_code: '4.2',
          description: '10" brick work',
          uom_id: sqm.id,
          qty: '400',
          rate: '1200',
        },
      ],
    };
    const notContractor = await site.post('/e/purchase.work_order', {
      ...base,
      contractor_id: supplier.id,
    });
    expect(ruleOf(notContractor)).toBe('not_contractor');
    expect(
      ruleOf(
        await site.post('/e/purchase.work_order', {
          ...base,
          contractor_id: rahim.id,
          retention_pct: '60',
          security_pct: '50',
        }),
      ),
    ).toBe('deductions_over_100');
    const sneaky = await site.post('/e/purchase.work_order', {
      ...base,
      contractor_id: rahim.id,
      lines: [{ ...base.lines[0], billed_qty: '50' }],
    });
    expect(sneaky.status).toBe(400);
    expect(pathOf(sneaky)).toBe('lines[0].billed_qty');

    wo = await create('purchase.work_order', { ...base, contractor_id: rahim.id });
    expect(wo['doc_no']).toBe('WO-00001');
    const w = await get('purchase.work_order', wo.id);
    expect(w['total']).toBe('1330000.00');
    expect(w['line_count']).toBe(2);
    const lines = w['lines'] as Lines;
    rcc = lines.find((l) => l['boq_code'] === '3.1')!.id;
    brick = lines.find((l) => l['boq_code'] === '4.2')!.id;
    expect(lines.find((l) => l.id === rcc)!['amount']).toBe('850000.00');
  });

  it('nothing is billed or advanced before approval; approval opens it', async () => {
    expect(ruleOf(await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}))).toBe(
      'work_order_not_open',
    );
    expect(
      ruleOf(
        await site.post(`/purchase/work-orders/${wo.id}/advances`, {
          amount: '1000',
          payFromAccountId: bank,
        }),
      ),
    ).toBe('work_order_not_open');
    ok(await transition('purchase.work_order', wo.id, 'submit'), 202);
    // The maker can't approve: no pur.work_order.approve.
    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === wo.id)!;
    expect((await site.post(`/approvals/${req.id}/approve`, {})).status).toBe(403);
    await approve(wo.id);
    const w = await get('purchase.work_order', wo.id);
    expect(w['status']).toBe('approved');
    expect(w['approved_on']).toBe(TODAY);
    // Approved work orders are not edited.
    expect(
      ruleOf(
        await site.patch(`/e/purchase.work_order/${wo.id}`, { version: w.version, title: 'x' }),
      ),
    ).toBe('work_order_not_draft');
  });
});

describe('contractor advances', () => {
  it('no more than agreed, from a cash or bank account; posts Dr 1132 / Cr bank', async () => {
    expect(
      ruleOf(
        await site.post(`/purchase/work-orders/${wo.id}/advances`, {
          amount: '250000',
          payFromAccountId: bank,
        }),
      ),
    ).toBe('advance_over_agreed');
    expect(
      ruleOf(
        await site.post(`/purchase/work-orders/${wo.id}/advances`, {
          amount: '1000',
          payFromAccountId: await accountId('1132'),
        }),
      ),
    ).toBe('not_cash_bank');
    const made = ok<{ id: string; docNo: string }>(
      await site.post(`/purchase/work-orders/${wo.id}/advances`, {
        amount: '200000',
        payFromAccountId: bank,
        referenceNo: 'CHQ-5521',
      }),
      201,
    );
    expect(made.docNo).toBe('CA-00001');
    advance = made.id;
    const a = await get('purchase.contractor_advance', advance);
    expect(a['contractor_id']).toBe(rahim.id);
    expect(a['cost_center_id']).toBe(cc.id);
    ok(await transition('purchase.contractor_advance', advance, 'post'));
    expect(brief(await postingOf(advance))).toEqual([
      ['1132', '200000.00', '0.00', rahim.id, null],
      ['1111', '0.00', '200000.00', null, null],
    ]);
    const w = await get('purchase.work_order', wo.id);
    expect(w['advance_paid']).toBe('200000.00');
    // A work order with an advance is not cancelled.
    expect(
      ruleOf(await transition('purchase.work_order', wo.id, 'cancel', 'Contractor withdrew')),
    ).toBe('work_order_in_use');
  });
});

describe('running bills', () => {
  it('RA-1 from the BOQ: one open at a time, measured within the BOQ', async () => {
    const made = ok<{ id: string; docNo: string }>(
      await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}),
      201,
    );
    expect(made.docNo).toBe('RB-00001');
    rb1 = made.id;
    expect(ruleOf(await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}))).toBe(
      'running_bill_open',
    );
    let b = await get('purchase.running_bill', rb1);
    expect(b['bill_no']).toBe(1);
    expect(b['contractor_id']).toBe(rahim.id);
    const lines = b['lines'] as Lines;
    expect(
      lines.map((l) => [l['work_order_line_id'], l['previous_qty'], l['cumulative_qty']]),
    ).toEqual([
      [rcc, '0.0000', '0.0000'],
      [brick, '0.0000', '0.0000'],
    ]);
    const over = await measure(rb1, { [rcc]: '101' });
    expect(ruleOf(over)).toBe('over_boq');
    expect(pathOf(over)).toBe('lines[0].cumulative_qty');
    ok(await measure(rb1, { [rcc]: '40', [brick]: '100' }));
    b = await get('purchase.running_bill', rb1);
    // 40 × 8,500 + 100 × 1,200 = 460,000; retention 5 %, security 2.5 %, advance 10 % (of
    // 200,000 outstanding), VDS 7.5 %, TDS 5 %.
    expect(
      ['gross', 'retention', 'security', 'advance_recovery', 'vds', 'tds', 'net_payable'].map(
        (k) => b[k],
      ),
    ).toEqual([
      '460000.00',
      '23000.00',
      '11500.00',
      '46000.00',
      '34500.00',
      '23000.00',
      '322000.00',
    ]);
  });

  it('the measurement card shows the deductions and the journal it will post', async () => {
    const m = ok<{
      bill: { billNo: number };
      lines: { thisQty: string; amount: string; limit: string }[];
      totals: { cumulativeGross: string; advanceOutstanding: string; netPayable: string };
      journal: { code: string; debit: string; credit: string }[];
      journalProblem: string | null;
    }>(await site.get(`/purchase/running-bills/${rb1}/measurement`));
    expect(m.bill.billNo).toBe(1);
    expect(m.lines.map((l) => [l.thisQty, l.amount, l.limit])).toEqual([
      ['40.0000', '340000.00', '100.0000'],
      ['100.0000', '120000.00', '400.0000'],
    ]);
    expect(m.totals.advanceOutstanding).toBe('200000.00');
    expect(m.journalProblem).toBeNull();
    expect(m.journal.map((j) => [j.code, j.debit, j.credit])).toEqual([
      ['1142', '460000.00', '0.00'],
      ['2105', '0.00', '23000.00'],
      ['2109', '0.00', '11500.00'],
      ['1132', '0.00', '46000.00'],
      ['2123', '0.00', '34500.00'],
      ['2122', '0.00', '23000.00'],
      ['2102', '0.00', '322000.00'],
    ]);
  });

  it('approved: posted on the day, the work order takes quantities and what it holds', async () => {
    ok(await transition('purchase.running_bill', rb1, 'submit'), 202);
    expect((await get('purchase.running_bill', rb1))['status']).toBe('pending_approval');
    await approve(rb1);
    const b = await get('purchase.running_bill', rb1);
    expect(b['status']).toBe('posted');
    expect(b['posted_on']).toBe(TODAY);
    const posted = await postingOf(rb1);
    expect(posted.every((r) => r.posting_date === TODAY)).toBe(true);
    expect(brief(posted)).toEqual([
      ['1142', '460000.00', '0.00', null, cc.id],
      ['2105', '0.00', '23000.00', rahim.id, null],
      ['2109', '0.00', '11500.00', rahim.id, null],
      ['1132', '0.00', '46000.00', rahim.id, null],
      ['2123', '0.00', '34500.00', rahim.id, null],
      ['2122', '0.00', '23000.00', rahim.id, null],
      ['2102', '0.00', '322000.00', rahim.id, null],
    ]);
    const w = await get('purchase.work_order', wo.id);
    expect(
      ['billed_total', 'bill_count', 'advance_recovered', 'retention_held', 'security_held'].map(
        (k) => w[k],
      ),
    ).toEqual(['460000.00', 1, '46000.00', '23000.00', '11500.00']);
    expect((w['lines'] as Lines).map((l) => [l.id, l['billed_qty'], l['billed_value']])).toEqual([
      [rcc, '40.0000', '340000.00'],
      [brick, '100.0000', '120000.00'],
    ]);
  });

  it('RA-2 measures on from RA-1, never below it; only the latest bill is cancelled', async () => {
    rb2 = ok<{ id: string }>(
      await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}),
      201,
    ).id;
    const b = await get('purchase.running_bill', rb2);
    expect(b['bill_no']).toBe(2);
    expect((b['lines'] as Lines).map((l) => [l['previous_qty'], l['cumulative_qty']])).toEqual([
      ['40.0000', '40.0000'],
      ['100.0000', '100.0000'],
    ]);
    const below = await measure(rb2, { [rcc]: '30' });
    expect(ruleOf(below)).toBe('below_previous');
    ok(await measure(rb2, { [rcc]: '100', [brick]: '400' }));
    ok(await transition('purchase.running_bill', rb2, 'submit'), 202);
    await approve(rb2);
    // 60 × 8,500 + 300 × 1,200 = 870,000; advance 10 % = 87,000 (154,000 still outstanding).
    expect(brief(await postingOf(rb2))).toEqual([
      ['1142', '870000.00', '0.00', null, cc.id],
      ['2105', '0.00', '43500.00', rahim.id, null],
      ['2109', '0.00', '21750.00', rahim.id, null],
      ['1132', '0.00', '87000.00', rahim.id, null],
      ['2123', '0.00', '65250.00', rahim.id, null],
      ['2122', '0.00', '43500.00', rahim.id, null],
      ['2102', '0.00', '609000.00', rahim.id, null],
    ]);
    expect(
      ruleOf(await transition('purchase.running_bill', rb1, 'cancel', 'Measured wrongly')),
    ).toBe('not_latest_bill');
    ok(await transition('purchase.running_bill', rb2, 'cancel', 'Brick work re-measured'));
    expect(brief(await postingOf(rb2, true))).toEqual([
      ['1142', '0.00', '870000.00', null, cc.id],
      ['2105', '43500.00', '0.00', rahim.id, null],
      ['2109', '21750.00', '0.00', rahim.id, null],
      ['1132', '87000.00', '0.00', rahim.id, null],
      ['2123', '65250.00', '0.00', rahim.id, null],
      ['2122', '43500.00', '0.00', rahim.id, null],
      ['2102', '609000.00', '0.00', rahim.id, null],
    ]);
    const w = await get('purchase.work_order', wo.id);
    expect(
      ['billed_total', 'bill_count', 'advance_recovered', 'retention_held', 'security_held'].map(
        (k) => w[k],
      ),
    ).toEqual(['460000.00', 1, '46000.00', '23000.00', '11500.00']);
    expect((w['lines'] as Lines).map((l) => l['billed_qty'])).toEqual(['40.0000', '100.0000']);
  });

  it('RA-3 takes the rest; a recovered advance is not cancelled', async () => {
    rb3 = ok<{ id: string }>(
      await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}),
      201,
    ).id;
    expect((await get('purchase.running_bill', rb3))['bill_no']).toBe(3);
    ok(await measure(rb3, { [rcc]: '100', [brick]: '400' }));
    ok(await transition('purchase.running_bill', rb3, 'submit'), 202);
    await approve(rb3);
    expect((await get('purchase.running_bill', rb3))['net_payable']).toBe('609000.00');
    expect(
      ruleOf(await transition('purchase.contractor_advance', advance, 'cancel', 'Wrong cheque')),
    ).toBe('advance_recovered');
    const w = await get('purchase.work_order', wo.id);
    expect(
      ['billed_total', 'bill_count', 'advance_recovered', 'retention_held', 'security_held'].map(
        (k) => w[k],
      ),
    ).toEqual(['1330000.00', 2, '133000.00', '66500.00', '33250.00']);
  });

  it('prints the running bill in English and Bangla', async () => {
    const en = await admin.get(
      `/print/pur_running_bill/purchase.running_bill/${rb3}/preview?locale=en`,
    );
    expect(en.status, en.text).toBe(200);
    expect(en.text).toContain('Running bill');
    expect(en.text).toContain('RA-3');
    expect(en.text).toContain('Rahim Construction');
    expect(en.text).toContain('RCC slab casting');
    expect(en.text).toContain('Gulshan Tower');
    const bn = await admin.get(
      `/print/pur_running_bill/purchase.running_bill/${rb3}/preview?locale=bn`,
    );
    expect(bn.status).toBe(200);
    expect(bn.text).toContain('চলতি বিল');
  });
});

describe('completion and release', () => {
  it('completed work takes no more bills, and its bills stay', async () => {
    ok(await transition('purchase.work_order', wo.id, 'complete'));
    const w = await get('purchase.work_order', wo.id);
    expect(w['status']).toBe('completed');
    expect(w['completed_on']).toBe(TODAY);
    expect(ruleOf(await site.post(`/purchase/work-orders/${wo.id}/running-bills`, {}))).toBe(
      'work_order_not_open',
    );
    expect(ruleOf(await transition('purchase.running_bill', rb3, 'cancel', 'Too late'))).toBe(
      'work_order_not_open',
    );
  });

  it('release: retention and security to the payable, the outstanding advance first', async () => {
    ok(await transition('purchase.work_order', wo.id, 'release'));
    // Held 66,500 + 33,250 = 99,750; advance outstanding 200,000 − 133,000 = 67,000.
    expect(brief(await postingOf(wo.id))).toEqual([
      ['2105', '66500.00', '0.00', rahim.id, null],
      ['2109', '33250.00', '0.00', rahim.id, null],
      ['1132', '0.00', '67000.00', rahim.id, null],
      ['2102', '0.00', '32750.00', rahim.id, null],
    ]);
    const w = await get('purchase.work_order', wo.id);
    expect(w['status']).toBe('closed');
    expect(
      ['retention_held', 'security_held', 'advance_recovered', 'advance_paid'].map((k) => w[k]),
    ).toEqual(['0.00', '0.00', '200000.00', '200000.00']);
    expect(await accountBalance('2105')).toBe('0.00');
    expect(await accountBalance('2109')).toBe('0.00');
    expect(await accountBalance('1132')).toBe('0.00');
    expect(await accountBalance('1142')).toBe('1330000.00');
    // Owed to the contractor: 322,000 + 609,000 + 32,750 (VDS / TDS go to the government).
    expect(await accountBalance('2102')).toBe('-963750.00');
  });

  it('the card shows the closed work order', async () => {
    const p = ok<{
      workOrder: { status: string; billedTotal: string; advanceOutstanding: string };
      lines: { donePct: string }[];
      bills: { billNo: number; status: string }[];
      advances: { status: string }[];
      canBill: boolean;
      canAdvance: boolean;
      payFrom: unknown[];
    }>(await site.get(`/purchase/work-orders/${wo.id}/progress`));
    expect(p.workOrder.status).toBe('closed');
    expect(p.workOrder.billedTotal).toBe('1330000.00');
    expect(p.workOrder.advanceOutstanding).toBe('0.00');
    expect(p.lines.map((l) => l.donePct)).toEqual(['100.00', '100.00']);
    expect(p.bills.map((b) => [b.billNo, b.status])).toEqual([
      [1, 'posted'],
      [2, 'cancelled'],
      [3, 'posted'],
    ]);
    expect(p.advances.map((a) => a.status)).toEqual(['posted']);
    expect(p.canBill).toBe(false);
    expect(p.canAdvance).toBe(false);
    expect(p.payFrom).toEqual([]);
  });

  it('reading the card needs pur.work_order.read', async () => {
    const stranger = new Browser(built.app);
    stranger.ip = '203.0.113.203';
    expect((await stranger.get(`/purchase/work-orders/${wo.id}/progress`)).status).toBe(401);
  });
});

describe('contractor bill summary (P6-07)', () => {
  it('the closed work order: contract, billed, deductions taken and released, the advance', async () => {
    const rows = ok<{ rows: Record<string, unknown>[] }>(
      await admin.post('/reports/pur.contractor_bills/run', {
        format: 'json',
        params: { contractor: rahim.id },
      }),
    ).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      doc_no: wo['doc_no'],
      status: 'closed',
      contract_value: '1330000.00',
      billed_total: '1330000.00',
      billed_pct: '100.00',
      // RA-1 + RA-3 (RA-2 was cancelled).
      retention_deducted: '66500.00',
      retention_held: '0.00',
      security_deducted: '33250.00',
      security_held: '0.00',
      advance_paid: '200000.00',
      advance_recovered: '200000.00',
      advance_outstanding: '0.00',
      tax_withheld: '166250.00',
      net_payable: '931000.00',
    });
  });

  it('a project filter that matches nothing is empty; the site user is refused', async () => {
    const other = await create('core_admin.cost_center', { code: 'P-OTHER', name: 'Other' }, admin);
    const res = await admin.post('/reports/pur.contractor_bills/run', {
      format: 'json',
      params: { project: other.id },
    });
    expect(ok<{ rows: unknown[] }>(res).rows).toEqual([]);
    expect(
      (await site.post('/reports/pur.contractor_bills/run', { format: 'json', params: {} })).status,
    ).toBe(403);
  });
});
