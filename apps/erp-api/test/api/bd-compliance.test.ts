// BD compliance P8-01, P8-03 (08-MODULES/reports-bd-payments.md B) on a real database:
//   - the standard rates load once (missing codes only); one default VDS per kind and use; a
//     supplier profile takes rates of the right kind;
//   - supplier bills take VDS / TDS from the supplier's profile (a payee without a TIN at the
//     higher TDS rate) or the defaults; posting records what was withheld in the register;
//   - a challan fills itself with the open deductions of its kind and period, needs the challan
//     number, posts Dr 2123 per supplier / Cr bank, and a deposited deduction can't be cancelled
//     with its bill nor put on another challan; cancelling the challan reverses it;
//   - a certificate to a supplier takes their deductions; once issued the bill can't be
//     cancelled until the certificate is; then the bill's deductions leave the register;
//   - property VAT: a 1,500 sft flat carries 4.5 % on top of the price — one VAT due per price
//     due, following a reschedule; a receipt pays the VAT due after its price due and posts
//     Dr customer advance / Cr 2121; with the setting at `none` a new booking carries none.
import type { BdOverview, BookingDetail, CollectionDetail } from '@nexus/contracts';
import { todayIn } from '@nexus/contracts';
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

type Row = Record<string, unknown> & { id: string; version: number };
type Lines = (Record<string, unknown> & { id: string })[];

let world: AuthWorld;
let admin: Browser;
/** Orders and bills; admin approves (no self-approval). */
let buyer: Browser;
const TODAY = todayIn('Asia/Dhaka');
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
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
const fieldCode = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(400);
  return (res.body as { error: { details?: { code: string }[] } }).error.details?.[0]?.code;
};
async function create(entity: string, body: Record<string, unknown>, as = admin): Promise<Row> {
  return ok<{ data: Row }>(await as.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await admin.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, transition: string, comment?: string, as = admin) =>
  as.post(`/e/${entity}/${id}/transition`, { transition, ...(comment ? { comment } : {}) });

async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  ok(await admin.post(`/approvals/${req!.id}/approve`, {}));
}

async function postingOf(sourceId: string, reversal = false) {
  const r = await world.owner.db.execute<{
    code: string;
    debit: string;
    credit: string;
    party_id: string | null;
  }>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit, l.party_id
    from acc_vouchers v
    join acc_voucher_lines l on l.voucher_id = v.id
    join acc_accounts a on a.id = l.account_id
    where v.source_id = ${sourceId} and v.status = 'posted'
      and (v.reversal_of is ${reversal ? sql`not null` : sql`null`})
    order by l.line_no`);
  return r.rows;
}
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
async function register() {
  const r = await world.owner.db.execute<{
    kind: string;
    party_id: string;
    source_doc_no: string;
    base_amount: string;
    amount: string;
    status: string;
  }>(sql`select kind, party_id, source_doc_no, base_amount::text, amount::text, status
         from bd_withholdings order by source_doc_no, kind`);
  return r.rows.map((w) => `${w.source_doc_no} ${w.kind} ${w.amount} ${w.status}`);
}

let job: Row, pcs: Row;
let consult: Row, paper: Row;
let site: Row;
let consultant: Row, stationer: Row;
let bank: string;
let bill1: string, bill2: string;
let deposit: Row;
let certificate: Row;

/** An approved order of one line and its posted bill (2-way: a service or non-stock item). */
async function postedBill(
  supplierId: string,
  itemId: string,
  qty: string,
  rate: string,
  vat: string,
  invoiceNo: string,
) {
  const order = await create(
    'purchase.order',
    {
      order_date: TODAY,
      supplier_id: supplierId,
      warehouse_id: site.id,
      lines: [{ item_id: itemId, qty, rate, vat_pct: vat }],
    },
    buyer,
  );
  ok(await transition('purchase.order', order.id, 'submit', undefined, buyer), 202);
  await approve(order.id);
  const made = ok<{ id: string }>(
    await buyer.post(`/purchase/orders/${order.id}/bills`, { supplierInvoiceNo: invoiceNo }),
    201,
  );
  return made.id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.211';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['po', 'pur.order', 'PO'],
    ['pb', 'pur.bill', 'PB'],
    ['tch', 'bd.tax_deposit', 'TCH'],
    ['whc', 'bd.certificate', 'WHC'],
    ['bk', 're.booking', 'BK'],
    ['mr', 're.money_receipt', 'MR'],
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
  const cc = await create('core_admin.cost_center', { code: 'P-GUL', name: 'Gulshan Tower' });
  job = await create('inventory.uom', { code: 'job', name: 'Job', whole_only: true });
  pcs = await create('inventory.uom', { code: 'pcs', name: 'Piece', whole_only: true });
  consult = await create('inventory.item', {
    code: 'SRV-DESIGN',
    name: 'Structural design',
    item_type: 'service',
    base_uom_id: job.id,
  });
  paper = await create('inventory.item', {
    code: 'PAPER',
    name: 'Office paper',
    item_type: 'non_stock',
    base_uom_id: pcs.id,
  });
  site = await create('inventory.warehouse', {
    code: 'GUL',
    name: 'Gulshan site',
    kind: 'site',
    cost_center_id: cc.id,
  });
  consultant = await create('core_admin.party', {
    code: 'SUP-CONS',
    name: 'Rahman Consultants',
    party_type: 'supplier',
  });
  stationer = await create('core_admin.party', {
    code: 'SUP-PAPER',
    name: 'Dhaka Stationers',
    party_type: 'supplier',
    tin: '123456789012',
  });

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'buyer', name: { en: 'Buyer' } }),
    201,
  );
  const grants = [
    ...['order', 'bill'].flatMap((e) =>
      ['read', 'create', 'update', 'delete'].map((a) => `pur.${e}.${a}`),
    ),
    'wf.pur_order.submit',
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
  buyer.ip = '203.0.113.212';
  expect((await buyer.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('rates and profiles', () => {
  it('the standard rates load once; the overview counts them', async () => {
    const empty = ok<BdOverview>(await admin.get('/bd/overview'));
    expect(empty).toMatchObject({
      vatRates: 0,
      propertyRates: 0,
      withholdingRates: 0,
      propertyVat: 'added',
    });
    const loaded = ok<{ vat: string[]; withholding: string[] }>(
      await admin.post('/bd/rates/load-standard', {}),
    );
    expect(loaded.vat).toContain('PVAT-APT-1600');
    expect(loaded.withholding).toEqual(
      expect.arrayContaining(['VDS S065.00', 'VDS S099.20', 'TDS ITA-89', 'TDS ITA-90']),
    );
    expect(ok(await admin.post('/bd/rates/load-standard', {}))).toEqual({
      vat: [],
      withholding: [],
    });
    const after = ok<BdOverview>(await admin.get('/bd/overview'));
    expect(after.vatRates).toBe(6);
    expect(after.propertyRates).toBe(5);
    expect(after.withholdingRates).toBe(11);
  });

  it('one default per kind and use; a profile takes rates of the right kind', async () => {
    expect(
      fieldCode(
        await admin.post('/e/bd_compliance.withholding_rate', {
          kind: 'vds',
          code: 'MY-GOODS',
          name: 'My goods default',
          applies_to: 'goods',
          is_default: true,
          rate: '5',
        }),
      ),
    ).toBe('default_taken');
    const rates = ok<{ data: Row[] }>(
      await admin.get('/e/bd_compliance.withholding_rate?pageSize=50'),
    ).data;
    const code = (c: string) => rates.find((r) => r['code'] === c)!.id;
    expect(
      fieldCode(
        await admin.post('/e/bd_compliance.tax_profile', {
          party_id: consultant.id,
          vds_rate_id: code('ITA-90'),
        }),
      ),
    ).toBe('wrong_rate_kind');
    await create('bd_compliance.tax_profile', {
      party_id: consultant.id,
      vds_rate_id: code('S099.20'),
      tds_rate_id: code('ITA-90'),
    });
    expect(
      fieldCode(await admin.post('/e/bd_compliance.tax_profile', { party_id: consultant.id })),
    ).toBe('profile_exists');
  });
});

describe('withholding on supplier bills', () => {
  it('bills take VDS / TDS from the profile (no TIN: the higher TDS) or the defaults', async () => {
    bill1 = await postedBill(consultant.id, consult.id, '1', '100000', '15', 'RC-1');
    const b1 = (await get('purchase.bill', bill1))['lines'] as Lines;
    expect(b1.map((l) => [l['vds_pct'], l['tds_pct']])).toEqual([['15.00', '15.00']]);
    bill2 = await postedBill(stationer.id, paper.id, '10', '1000', '7.5', 'DS-1');
    const b2 = (await get('purchase.bill', bill2))['lines'] as Lines;
    expect(b2.map((l) => [l['vds_pct'], l['tds_pct']])).toEqual([['7.50', '3.00']]);
  });

  it('posting a bill records what was withheld in the register', async () => {
    for (const id of [bill1, bill2]) {
      ok(await transition('purchase.bill', id, 'submit', undefined, buyer), 202);
      await approve(id);
      expect((await get('purchase.bill', id))['status']).toBe('posted');
    }
    expect(await register()).toEqual([
      'PB-00001 tds 15000.00 open',
      'PB-00001 vds 15000.00 open',
      'PB-00002 tds 300.00 open',
      'PB-00002 vds 750.00 open',
    ]);
    const o = ok<BdOverview>(await admin.get('/bd/overview'));
    expect(o.open.vds).toMatchObject({ count: 2, amount: '15750.00', oldest: TODAY });
    expect(o.open.tds).toMatchObject({ count: 2, amount: '15300.00' });
    // The register is the system's: there is no create permission for it.
    const write = await admin.post('/e/bd_compliance.withholding', {
      kind: 'vds',
      party_id: consultant.id,
    });
    expect(write.status, JSON.stringify(write.body)).toBe(403);
  });
});

describe('challans', () => {
  it('a new challan takes the open VDS of the period; posting needs the challan number', async () => {
    deposit = await create('bd_compliance.tax_deposit', {
      kind: 'vds',
      deposit_date: TODAY,
      period_from: day(-30),
      period_to: TODAY,
      account_id: bank,
    });
    const d = await get('bd_compliance.tax_deposit', deposit.id);
    expect(d).toMatchObject({ amount: '15750.00', line_count: 2, doc_no: 'TCH-00001' });
    expect(ruleOf(await transition('bd_compliance.tax_deposit', deposit.id, 'post'))).toBe(
      'challan_no_required',
    );
    ok(
      await admin.patch(`/e/bd_compliance.tax_deposit/${deposit.id}`, {
        version: d.version,
        challan_no: 'TR-2026-0815',
        challan_date: TODAY,
      }),
    );
    ok(await transition('bd_compliance.tax_deposit', deposit.id, 'post'));
    expect(lines(await postingOf(deposit.id))).toEqual(
      ['2123 Dr 15000', '2123 Dr 750', '1111 Cr 15750'].sort(),
    );
    expect(
      (await postingOf(deposit.id))
        .filter((l) => l.code === '2123')
        .map((l) => l.party_id)
        .sort(),
    ).toEqual([consultant.id, stationer.id].sort());
    expect(await register()).toEqual([
      'PB-00001 tds 15000.00 open',
      'PB-00001 vds 15000.00 deposited',
      'PB-00002 tds 300.00 open',
      'PB-00002 vds 750.00 deposited',
    ]);
  });

  it('a deposited deduction is not cancelled with its bill nor put on another challan', async () => {
    expect(ruleOf(await transition('purchase.bill', bill1, 'cancel', 'Wrong rate', buyer))).toBe(
      'withholding_deposited',
    );
    const ids = await world.owner.db.execute<{ id: string }>(
      sql`select id from bd_withholdings where kind = 'vds' order by source_doc_no`,
    );
    expect(
      fieldCode(
        await admin.post('/e/bd_compliance.tax_deposit', {
          kind: 'vds',
          deposit_date: TODAY,
          account_id: bank,
          lines: [{ withholding_id: ids.rows[0]!.id }],
        }),
      ),
    ).toBe('on_other_challan');
  });
});

describe('certificates', () => {
  it('a certificate takes the supplier’s deductions; issued, it holds the bill', async () => {
    certificate = await create('bd_compliance.certificate', {
      kind: 'vds',
      party_id: consultant.id,
      issue_date: TODAY,
      period_from: day(-30),
      period_to: TODAY,
    });
    expect(await get('bd_compliance.certificate', certificate.id)).toMatchObject({
      amount: '15000.00',
      base_amount: '100000.00',
      line_count: 1,
      doc_no: 'WHC-00001',
    });
    ok(await transition('bd_compliance.certificate', certificate.id, 'issue'));
    // Cancelling the challan reverses it; the certificate still holds the bill.
    ok(await transition('bd_compliance.tax_deposit', deposit.id, 'cancel', 'Wrong challan'));
    expect(lines(await postingOf(deposit.id, true))).toEqual(
      ['2123 Cr 15000', '2123 Cr 750', '1111 Dr 15750'].sort(),
    );
    expect(ruleOf(await transition('purchase.bill', bill1, 'cancel', 'Wrong rate', buyer))).toBe(
      'withholding_certified',
    );
    ok(await transition('bd_compliance.certificate', certificate.id, 'cancel', 'Bill cancelled'));
    ok(await transition('purchase.bill', bill1, 'cancel', 'Wrong rate', buyer));
    expect(await register()).toEqual([
      'PB-00001 tds 15000.00 cancelled',
      'PB-00001 vds 15000.00 cancelled',
      'PB-00002 tds 300.00 open',
      'PB-00002 vds 750.00 open',
    ]);
  });
});

describe('property VAT on bookings', () => {
  let projectId: string;
  let planId: string;
  let cashId: string;
  const unitIds = new Map<string, string>();

  async function bookingDetail(id: string) {
    return ok<BookingDetail>(await admin.get(`/real-estate/bookings/${id}`));
  }
  async function confirmed(code: string, phone: string) {
    const start = await admin.post('/real-estate/bookings', { unitId: unitIds.get(code) });
    expect([200, 201], JSON.stringify(start.body)).toContain(start.status);
    const id = (start.body as { id: string }).id;
    const party = ok<{ id: string }>(
      await admin.post('/real-estate/applicants', { name: `Buyer ${code}`, phone }),
      201,
    );
    let d = await bookingDetail(id);
    ok(
      await admin.patch(`/real-estate/bookings/${id}`, {
        version: d.version,
        applicants: [{ partyId: party.id, role: 'primary' }],
        nominees: [{ name: 'Nadia', relation: 'Daughter', sharePercent: '100' }],
        planId,
      }),
    );
    d = await bookingDetail(id);
    ok(await admin.post(`/real-estate/bookings/${id}/ready`, { version: d.version }));
    ok(await admin.post(`/e/real_estate.booking/${id}/transition`, { transition: 'confirm' }));
    return id;
  }

  beforeAll(async () => {
    cashId = await accountId('1101');
    projectId = (await create('real_estate.project', { code: 'SV', name: 'Sky View' })).id;
    const building = await create('real_estate.building', {
      project_id: projectId,
      code: 'A',
      name: 'Tower A',
      floors_count: 4,
    });
    ok(
      await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
        positions: ['A', 'B'],
        fromLevel: 1,
        toLevel: 2,
        unitType: 'flat',
        sizeSft: '1500',
      }),
      201,
    );
    const list = await create('real_estate.price_list', {
      project_id: projectId,
      name: 'Launch',
      effective_from: '2020-01-01',
      rates: [{ rate_per_sft: '5000' }],
    });
    ok(await admin.post(`/real-estate/price-lists/${list.id}/apply`, {}));
    const units = ok<{ units: { id: string; code: string }[] }>(
      await admin.get(`/real-estate/availability?projectId=${projectId}`),
    );
    for (const u of units.units) unitIds.set(u.code, u.id);
    planId = (
      await create('real_estate.payment_plan', {
        code: 'STD',
        name: 'Standard',
        rounding: 'nearest_100',
        remainder_to: 'last',
        items: [
          { seq: 1, item_type: 'booking_money', basis: 'percent', value: '10' },
          { seq: 2, item_type: 'down_payment', basis: 'percent', value: '20', offset_days: 30 },
          {
            seq: 3,
            item_type: 'installment',
            basis: 'percent',
            value: '60',
            count: 2,
            frequency: 'monthly',
            offset_days: 60,
          },
          {
            seq: 4,
            item_type: 'milestone',
            basis: 'percent',
            value: '10',
            milestone_key: 'handover',
          },
        ],
      })
    ).id;
  });

  it('a 1,500 sft flat: 4.5 % VAT on top, a VAT due per price due', async () => {
    const draft = await admin.post('/real-estate/bookings', { unitId: unitIds.get('A-1') });
    const draftId = (draft.body as { id: string }).id;
    // Shown while still a draft (today's rate).
    expect((await bookingDetail(draftId)).vat).toEqual({
      pct: '4.5',
      code: 'PVAT-APT-1600',
      amount: '337500.00',
    });
    ok(
      await admin.post(`/e/real_estate.booking/${draftId}/transition`, {
        transition: 'cancel',
        comment: 'Test',
      }),
    );
    const id = await confirmed('A-2', '01711-555101');
    const d = await bookingDetail(id);
    expect(d.vat).toEqual({ pct: '4.5', code: 'PVAT-APT-1600', amount: '337500.00' });
    const price = d.schedule.filter((r) => r.dueType !== 'vat');
    const vat = d.schedule.filter((r) => r.dueType === 'vat');
    expect(price.map((r) => r.amount)).toEqual([
      '750000.00',
      '1500000.00',
      '2250000.00',
      '2250000.00',
      '750000.00',
    ]);
    expect(vat.map((r) => [r.amount, r.partNo, r.partCount])).toEqual([
      ['33750.00', 1, 1],
      ['67500.00', 1, 1],
      ['101250.00', 1, 2],
      ['101250.00', 2, 2],
      ['33750.00', 1, 1],
    ]);
    // VAT dues come after the price dues and keep their dates (the milestone's waits).
    expect(vat.map((r) => r.dueDate)).toEqual(price.map((r) => r.dueDate));
    expect(Math.min(...vat.map((r) => r.seq))).toBeGreaterThan(
      Math.max(...price.map((r) => r.seq)),
    );
  });

  it('a reschedule moves the VAT with its dues; a receipt pays the VAT after its due', async () => {
    const id = await confirmed('B-1', '01711-555102');
    ok(
      await admin.post(`/real-estate/bookings/${id}/reschedule`, {
        reason: 'Test dates',
        rows: [
          { dueType: 'booking_money', dueDate: day(-90), amount: '1000000' },
          { dueType: 'down_payment', dueDate: day(-60), amount: '1250000' },
          { dueType: 'installment', dueDate: day(30), amount: '4500000' },
          { dueType: 'milestone', dueDate: null, milestoneKey: 'handover', amount: '750000' },
        ],
      }),
    );
    const d = await bookingDetail(id);
    const vat = d.schedule.filter((r) => r.dueType === 'vat');
    expect(vat.map((r) => [r.dueDate, r.amount])).toEqual([
      [day(-90), '45000.00'],
      [day(-60), '56250.00'],
      [day(30), '202500.00'],
      [null, '33750.00'],
    ]);
    // Booking money and its VAT: 1,000,000 + 45,000.
    const res = await admin.post('/real-estate/collections', {
      bookingId: id,
      receiptDate: TODAY,
      mode: 'cash',
      depositAccountId: cashId,
      amount: '1045000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = res.body as CollectionDetail;
    expect(r.allocations.map((a) => [a.dueType, a.amount])).toEqual([
      ['booking_money', '1000000.00'],
      ['vat', '45000.00'],
    ]);
    const posted = lines(await postingOf(r.id));
    expect(posted).toEqual(
      ['1101 Dr 1045000', '2112 Cr 1045000', '2112 Dr 45000', '2121 Cr 45000'].sort(),
    );
  });

  it('with property VAT set to none a new booking carries none', async () => {
    ok(await admin.put('/admin/settings/bd_compliance.property_vat', { value: 'none' }));
    const id = await confirmed('B-2', '01711-555103');
    const d = await bookingDetail(id);
    expect(d.vat).toBeNull();
    expect(d.schedule.some((r) => r.dueType === 'vat')).toBe(false);
  });
});

it('the register refuses a challan of another kind’s deductions', async () => {
  const tds = await world.owner.db.execute<{ id: string }>(
    sql`select id from bd_withholdings where kind = 'tds' and status = 'open' limit 1`,
  );
  const res = await admin.post('/e/bd_compliance.tax_deposit', {
    kind: 'vds',
    deposit_date: TODAY,
    account_id: bank,
    lines: [{ withholding_id: tds.rows[0]!.id }],
  });
  expect(expectError(res, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('wrong_kind');
});
