// Sales and money receipts (P5-09, P5-10) on a real database.
// P5-09: a confirmed booking becomes a sale (unit sold, applicants copied, schedule linked); Sale
// 360° cards come from the server. P5-10 (real-estate.md §12): a partial collection allocates
// oldest-first and statuses follow; a bounced cheque reverses the allocations and the
// accounting; all postings balance and the GL drills down to the receipt; a retried save with the
// same Idempotency-Key makes exactly one receipt; over-payment is advance applied to later dues.
import type {
  AllocationPreview,
  BookingDetail,
  CollectionDetail,
  CollectionTarget,
  SaleDetail,
} from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import type { CollectionService } from '@nexus/module-real-estate';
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
let collections: CollectionService;
let projectId: string;
let planId: string;
let cashId: string;
let bookingId: string;
let saleId: string;
const unitIds = new Map<string, string>();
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

async function grant(userId: string, keys: string[]) {
  const role = await admin.post('/admin/roles', {
    key: 'collections',
    name: { en: 'Collections' },
  });
  const id = (role.body as { id: string }).id;
  const res = await admin.put(`/admin/roles/${id}/permissions`, {
    grants: keys.map((key) => ({ key, scope: 'company' })),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null });
}

async function series(key: string, docType: string) {
  const res = await admin.post('/admin/number-series', {
    key,
    name: key,
    docType,
    format: '{PREFIX}-{FY}-{#####}',
    resetPolicy: 'fiscal_yearly',
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

async function bookingDetail(id: string) {
  const res = await salma.get(`/real-estate/bookings/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as BookingDetail;
}

/** A confirmed booking of `code` for a new applicant, with dues moved into the past. */
async function confirmedBooking(code: string, phone: string): Promise<string> {
  const start = await salma.post('/real-estate/bookings', { unitId: unitIds.get(code) });
  expect([200, 201], JSON.stringify(start.body)).toContain(start.status);
  const id = (start.body as { id: string }).id;
  const party = await salma.post('/real-estate/applicants', { name: `Buyer ${code}`, phone });
  expect(party.status, JSON.stringify(party.body)).toBe(201);
  let d = await bookingDetail(id);
  const patch = await salma.patch(`/real-estate/bookings/${id}`, {
    version: d.version,
    applicants: [{ partyId: (party.body as { id: string }).id, role: 'primary' }],
    nominees: [{ name: 'Nadia', relation: 'Daughter', sharePercent: '100' }],
    planId,
  });
  expect(patch.status, JSON.stringify(patch.body)).toBe(200);
  d = await bookingDetail(id);
  expect(
    (await salma.post(`/real-estate/bookings/${id}/ready`, { version: d.version })).status,
  ).toBe(200);
  const ok = await salma.post(`/e/real_estate.booking/${id}/transition`, { transition: 'confirm' });
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
  // Dues in the past so money meets overdue dues: BM, DP, inst 1 overdue; inst 2 later.
  const rs = await salma.post(`/real-estate/bookings/${id}/reschedule`, {
    reason: 'Test dates',
    rows: [
      { dueType: 'booking_money', dueDate: day(-90), amount: '750000' },
      { dueType: 'down_payment', dueDate: day(-60), amount: '1500000' },
      { dueType: 'installment', dueDate: day(-30), amount: '2000000' },
      { dueType: 'installment', dueDate: day(30), amount: '2000000' },
      { dueType: 'milestone', dueDate: null, milestoneKey: 'handover', amount: '1250000' },
    ],
  });
  expect(rs.status, JSON.stringify(rs.body)).toBe(200);
  return id;
}

async function sale(id = saleId) {
  const res = await salma.get(`/real-estate/sales/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as SaleDetail;
}

const receipt = (body: Record<string, unknown>, key?: string, who = salma) =>
  who.post(
    '/real-estate/collections',
    { bookingId, receiptDate: TODAY, mode: 'cash', depositAccountId: cashId, ...body },
    key ? { 'Idempotency-Key': key } : {},
  );

const statusOf = (s: SaleDetail) => s.schedule.map((r) => `${r.seq}:${r.status}:${r.paidAmount}`);

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  collections = built.collections!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.130';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  await grant(world.salesId, [
    're.booking.read',
    're.booking.create',
    're.unit.read',
    're.project.read',
    'core.party.read',
    'core.party.create',
    'wf.booking.confirm',
    'wf.booking.cancel',
    'wf.booking.convert',
    're.schedule.reschedule',
    're.sale.read',
    're.sale.write',
    're.collection.read',
    're.collection.create',
    're.collection.cancel',
  ]);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.131';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  cashId = accounts.items.find((a) => a.code === '1101')!.id;
  await series('bk', 're.booking');
  await series('sa', 're.sale');
  await series('mr', 're.money_receipt');

  projectId = (await create('real_estate.project', { code: 'SV', name: 'Sky View' })).id;
  const building = await create('real_estate.building', {
    project_id: projectId,
    code: 'A',
    name: 'Tower A',
    floors_count: 4,
  });
  const gen = await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
    positions: ['A', 'B'],
    fromLevel: 1,
    toLevel: 3,
    unitType: 'flat',
    sizeSft: '1500',
  });
  expect(gen.status, JSON.stringify(gen.body)).toBe(201);
  const list = await create('real_estate.price_list', {
    project_id: projectId,
    name: 'Launch',
    effective_from: '2020-01-01',
    rates: [{ rate_per_sft: '5000' }],
  });
  expect((await admin.post(`/real-estate/price-lists/${list.id}/apply`, {})).status).toBe(200);
  const units = (await admin.get(`/real-estate/availability?projectId=${projectId}`)).body as {
    units: { id: string; code: string }[];
  };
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
          count: 12,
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
  bookingId = await confirmedBooking('A-1', '01711-555001');
});

afterAll(async () => {
  await world?.close();
});

describe('sale from a booking (P5-09)', () => {
  it('convert makes the sale: unit sold, applicants and nominees copied, schedule linked', async () => {
    const res = await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
      transition: 'convert',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const link = (await salma.get(`/real-estate/bookings/${bookingId}/sale`)).body as {
      sale: { id: string; docNo: string };
    };
    saleId = link.sale.id;
    expect(link.sale.docNo).toMatch(/^SA-/);
    const s = await sale();
    expect(s).toMatchObject({
      status: 'active',
      unit: { code: 'A-1' },
      registrationStatus: 'not_started',
      handoverStatus: 'not_started',
      agreementDate: TODAY,
    });
    expect(s.applicants.map((a) => [a.name, a.role])).toEqual([['Buyer A-1', 'primary']]);
    expect(s.nominees).toEqual([
      expect.objectContaining({ name: 'Nadia', relation: 'Daughter', sharePercent: '100' }),
    ]);
    expect(s.summary).toMatchObject({
      total: '7500000.00',
      paid: '0.00',
      outstanding: '7500000.00',
      overdue: '4250000.00',
      overdueCount: 3,
      nextDue: { amount: '2000000.00', date: day(30) },
    });
    const unit = (await admin.get(`/e/real_estate.unit/${unitIds.get('A-1')}`)).body as {
      data: Row;
    };
    expect(unit.data['status']).toBe('sold');
    expect((await admin.get(`/e/real_estate.booking/${bookingId}`)).body).toMatchObject({
      data: { status: 'converted' },
    });
    // Only once; and the generic API can't write a sale.
    expect(
      (
        await salma.post(`/e/real_estate.booking/${bookingId}/transition`, {
          transition: 'convert',
        })
      ).status,
    ).toBe(409);
    const generic = await admin.patch(`/e/real_estate.sale/${saleId}`, {
      note: 'x',
      version: s.version,
    });
    expect([400, 422]).toContain(generic.status);
  });

  it('agreement details are edited with a version check', async () => {
    const s = await sale();
    expectError(
      await salma.patch(`/real-estate/sales/${saleId}`, {
        version: s.version + 5,
        agreementNo: 'X',
      }),
      409,
      'VERSION_CONFLICT',
    );
    const res = await salma.patch(`/real-estate/sales/${saleId}`, {
      version: s.version,
      agreementNo: 'AGR-77',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as SaleDetail).agreementNo).toBe('AGR-77');
  });
});

describe('money receipts (P5-10)', () => {
  it('finds the sale by unit code and by phone, with what is due now', async () => {
    const byUnit = (await salma.get('/real-estate/collections/search?q=A-1')).body as {
      items: CollectionTarget[];
    };
    expect(byUnit.items[0]).toMatchObject({
      bookingId,
      saleId,
      unitCode: 'A-1',
      canReceive: true,
      dueNow: '4250000.00',
    });
    const byPhone = (await salma.get('/real-estate/collections/search?q=555001')).body as {
      items: CollectionTarget[];
    };
    expect(byPhone.items.map((i) => i.bookingId)).toContain(bookingId);
  });

  it('previews oldest-first on the server; over-payment shows as advance', async () => {
    const res = await salma.post('/real-estate/collections/preview', {
      bookingId,
      amount: '1000000',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const p = res.body as AllocationPreview;
    expect(p.lines.map((l) => [l.dueType, l.amount, l.full])).toEqual([
      ['booking_money', '750000.00', true],
      ['down_payment', '250000.00', false],
    ]);
    expect(p).toMatchObject({ allocated: '1000000.00', advance: '0.00' });
    expect(p.amountInWords.en).toMatch(/ten lakh/i);
    const over = (
      await salma.post('/real-estate/collections/preview', { bookingId, amount: '4300000' })
    ).body as AllocationPreview;
    expect(over).toMatchObject({ allocated: '4250000.00', advance: '50000.00' });
  });

  it('a partial cash receipt allocates oldest-first; statuses follow; postings balance and drill down', async () => {
    const res = await receipt({ amount: '1000000' }, 'key-partial-0001');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const r = res.body as CollectionDetail;
    expect(r.docNo).toMatch(/^MR-/);
    expect(r).toMatchObject({ status: 'received', allocated: '1000000.00', advance: '0.00' });
    expect(r.allocations.map((a) => [a.dueType, a.amount])).toEqual([
      ['booking_money', '750000.00'],
      ['down_payment', '250000.00'],
    ]);
    const s = await sale();
    expect(statusOf(s).slice(0, 3)).toEqual([
      '1:paid:750000.00',
      '2:overdue:250000.00',
      '3:overdue:0.00',
    ]);
    expect(s.summary).toMatchObject({
      paid: '1000000.00',
      outstanding: '6500000.00',
      overdue: '3250000.00',
      paidPercent: '13',
    });
    // Dr cash / Cr customer advance (with the customer), balanced, pointing at the receipt.
    const v = await world.owner.db.execute<{
      source_entity: string;
      source_id: string;
      dr: string;
      cr: string;
      party: string | null;
    }>(sql`select v.source_entity, v.source_id, sum(l.debit)::text as dr, sum(l.credit)::text as cr,
             max(l.party_id::text) as party
           from acc_vouchers v join acc_voucher_lines l on l.voucher_id = v.id
           where v.source_id = ${r.id} group by v.source_entity, v.source_id`);
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({ source_entity: 'real_estate.collection', source_id: r.id });
    expect(new Decimal(v.rows[0]!.dr).eq(v.rows[0]!.cr)).toBe(true);
    expect(new Decimal(v.rows[0]!.dr).eq('1000000')).toBe(true);
    expect(v.rows[0]!.party).toBe(r.payerId);
    // The voucher is reversed from the receipt, not from the voucher workflow.
    const [vid] = (
      await world.owner.db.execute<{ id: string }>(
        sql`select id from acc_vouchers where source_id = ${r.id}`,
      )
    ).rows;
    expectError(
      await admin.post(`/e/accounting.voucher/${vid!.id}/transition`, {
        transition: 'reverse',
        comment: 'no',
      }),
      422,
      'BUSINESS_RULE',
    );
  });

  it('a retried save with the same Idempotency-Key makes exactly one receipt', async () => {
    const body = { amount: '100000', remarks: 'retry' };
    const [a, b] = await Promise.all([
      receipt(body, 'key-retry-000001'),
      receipt(body, 'key-retry-000001'),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const first = a.body as CollectionDetail;
    expect((b.body as CollectionDetail).id).toBe(first.id);
    const again = await receipt(body, 'key-retry-000001');
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    const n = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from re_collections where idempotency_key = 'key-retry-000001'`,
    );
    expect(n.rows[0]!.n).toBe(1);
    // The same key for a different payment is refused.
    expectError(await receipt({ amount: '999' }, 'key-retry-000001'), 409, 'DUPLICATE');
  });

  it('refuses future and (by default) back-dated receipts, zero amounts and a missing account', async () => {
    expectError(await receipt({ amount: '10', receiptDate: day(1) }), 400, 'VALIDATION_FAILED');
    const back = expectError(
      await receipt({ amount: '10', receiptDate: day(-1) }),
      400,
      'VALIDATION_FAILED',
    );
    expect(back.details?.[0]?.code).toBe('backdate_off');
    expectError(await receipt({ amount: '0' }), 400, 'VALIDATION_FAILED');
    expectError(await receipt({ amount: '10', depositAccountId: null }), 400, 'VALIDATION_FAILED');
  });

  it('manual allocation needs re.collection.allocate and stays within each due', async () => {
    const s = await sale();
    const inst = s.schedule.find((r) => r.seq === 4)!;
    expectError(
      await receipt({ amount: '100', allocations: [{ scheduleId: inst.id, amount: '100' }] }),
      403,
      'FORBIDDEN',
    );
    const tooMuch = await receipt(
      { amount: '5000000', allocations: [{ scheduleId: inst.id, amount: '3000000' }] },
      undefined,
      admin,
    );
    expectError(tooMuch, 400, 'VALIDATION_FAILED');
    const ok = await receipt(
      { amount: '20000', allocations: [{ scheduleId: inst.id, amount: '20000' }] },
      undefined,
      admin,
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((ok.body as CollectionDetail).manual).toBe(true);
    expect((await sale()).schedule.find((r) => r.seq === 4)).toMatchObject({
      paidAmount: '20000.00',
      status: 'partial',
    });
  });

  it('a cheque is received through the cheque register; bounce reverses allocations and accounting', async () => {
    const before = await sale();
    const res = await receipt({
      amount: '500000',
      mode: 'cheque',
      depositAccountId: null,
      chequeNo: '004512',
      chequeDate: TODAY,
      bankName: 'Sonali Bank',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = res.body as CollectionDetail;
    expect(c).toMatchObject({ status: 'received', chequeNo: '004512', pdc: false });
    const mid = await sale();
    expect(mid.summary.pendingClearance).toBe('500000.00');
    expect(new Decimal(mid.summary.paid).minus(before.summary.paid).toFixed(2)).toBe('500000.00');
    const cheques = (await admin.get('/accounting/cheques?direction=received')).body as {
      items: { id: string; chequeNo: string; version: number; status: string }[];
    };
    const ch = cheques.items.find((x) => x.chequeNo === '004512')!;
    expect(ch.status).toBe('pending');
    const bounce = await admin.post(`/accounting/cheques/${ch.id}/bounce`, {
      date: TODAY,
      reason: 'Insufficient funds',
      version: ch.version,
    });
    expect(bounce.status, JSON.stringify(bounce.body)).toBe(200);
    const after = await sale();
    expect(after.collections.find((x) => x.id === c.id)?.status).toBe('bounced');
    expect(after.bounced).toEqual({ chequeNo: '004512', date: TODAY });
    expect(statusOf(after)).toEqual(statusOf(before));
    expect(after.summary.paid).toBe(before.summary.paid);
    const detail = (await salma.get(`/real-estate/collections/${c.id}`)).body as CollectionDetail;
    expect(detail.allocations.every((a) => a.reversed)).toBe(true);
    // Accounting: the receipt and its reversal net to zero on the advance account.
    const net = await world.owner.db.execute<{ n: string; vouchers: number }>(
      sql`select coalesce(sum(l.credit - l.debit), 0)::text as n, count(distinct v.id)::int as vouchers
          from acc_voucher_lines l join acc_vouchers v on v.id = l.voucher_id
          join acc_accounts a on a.id = l.account_id
          join re_collections c on c.id = ${c.id}
          where a.code = '2112' and (v.id = c.voucher_id or v.reversal_of = c.voucher_id)`,
    );
    expect(net.rows[0]!.vouchers).toBe(2);
    expect(new Decimal(net.rows[0]!.n).isZero()).toBe(true);
  });

  it('a cleared cheque clears its receipt', async () => {
    const res = await receipt({
      amount: '30000',
      mode: 'pay_order',
      depositAccountId: null,
      chequeNo: 'PO-77',
      chequeDate: TODAY,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = res.body as CollectionDetail;
    const banks = await admin.post('/e/accounting.bank_account', {
      bank_name: 'Dutch-Bangla Bank',
      account_id: (
        (await admin.get('/accounting/accounts')).body as { items: { id: string; code: string }[] }
      ).items.find((a) => a.code === '1111')!.id,
    });
    expect(banks.status, JSON.stringify(banks.body)).toBe(201);
    const cheques = (await admin.get('/accounting/cheques?direction=received')).body as {
      items: { id: string; chequeNo: string; version: number }[];
    };
    const ch = cheques.items.find((x) => x.chequeNo === 'PO-77')!;
    const clear = await admin.post(`/accounting/cheques/${ch.id}/clear`, {
      date: TODAY,
      version: ch.version,
      bankAccountId: (banks.body as { data: { id: string } }).data.id,
    });
    expect(clear.status, JSON.stringify(clear.body)).toBe(200);
    expect(
      ((await salma.get(`/real-estate/collections/${c.id}`)).body as CollectionDetail).status,
    ).toBe('cleared');
  });

  it('cancelling a cash receipt reverses its voucher and re-opens its dues', async () => {
    const before = await sale();
    const res = await receipt({ amount: '40000' });
    const c = res.body as CollectionDetail;
    expectError(
      await salma.post(`/real-estate/collections/${c.id}/cancel`, {
        reason: '',
        version: c.version,
      }),
      400,
      'VALIDATION_FAILED',
    );
    const cancel = await salma.post(`/real-estate/collections/${c.id}/cancel`, {
      reason: 'Wrong unit',
      version: c.version,
    });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    expect((cancel.body as CollectionDetail).status).toBe('cancelled');
    expect(statusOf(await sale())).toEqual(statusOf(before));
    const reversed = await world.owner.db.execute<{ status: string }>(
      sql`select status from acc_vouchers where source_id = ${c.id} and reversal_of is null`,
    );
    expect(reversed.rows[0]!.status).toBe('reversed');
    expectError(
      await salma.post(`/real-estate/collections/${c.id}/cancel`, {
        reason: 'again',
        version: (cancel.body as CollectionDetail).version,
      }),
      409,
      'INVALID_STATE',
    );
  });

  it('over-payment is held as advance and applied when the next dues fall due', async () => {
    const s = await sale();
    const overdue = new Decimal(s.summary.overdue);
    const res = await receipt({ amount: overdue.plus(50000).toFixed(2) });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = res.body as CollectionDetail;
    expect(c.advance).toBe('50000.00');
    expect(c.overdueAfter).toBe('0.00');
    // The next installment falls due: the advance goes to it.
    await world.owner.db.execute(
      sql`update re_schedules set due_date = ${TODAY} where booking_id = ${bookingId} and seq = 4 and deleted_at is null`,
    );
    const applied = await world.app.db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${world.tenantId}, true)`);
      return collections.applyAdvance(
        {
          tx,
          tenantId: world.tenantId,
          companyId: world.companyId,
          companyIds: [world.companyId],
          userId: null,
        },
        bookingId,
      );
    });
    expect(applied).toBe('50000.00');
    const d = (await salma.get(`/real-estate/collections/${c.id}`)).body as CollectionDetail;
    expect(d.advance).toBe('0.00');
    expect(d.allocations.find((a) => a.source === 'advance')).toMatchObject({ amount: '50000.00' });
  });

  it('the timeline lists the booking, the sale and its receipts', async () => {
    const res = await salma.get(`/real-estate/sales/${saleId}/timeline`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const items = (res.body as { items: { entity: string; action: string }[] }).items;
    expect(items.some((i) => i.entity === 'real_estate.collection' && i.action === 'create')).toBe(
      true,
    );
    expect(items.some((i) => i.entity === 'real_estate.sale')).toBe(true);
    expect(items.some((i) => i.entity === 'real_estate.booking')).toBe(true);
  });

  it('a booking with money received can’t simply be cancelled', async () => {
    const other = await confirmedBooking('A-2', '01711-555002');
    const save = await salma.post(
      '/real-estate/collections',
      {
        bookingId: other,
        receiptDate: TODAY,
        mode: 'cash',
        depositAccountId: cashId,
        amount: '750000',
      },
      {},
    );
    expect(save.status, JSON.stringify(save.body)).toBe(201);
    const res = await salma.post(`/e/real_estate.booking/${other}/transition`, {
      transition: 'cancel',
      comment: 'Customer changed mind',
    });
    expectError(res, 422, 'BUSINESS_RULE');
  });

  it('the money receipt prints (EN and BN) with words and what it paid', async () => {
    const list = (await salma.get(`/real-estate/sales/${saleId}`)).body as SaleDetail;
    const first = list.collections.at(-1)!;
    const en = await admin.get(
      `/print/money_receipt/real_estate.collection/${first.id}/preview?locale=en`,
    );
    expect(en.status, String(en.text ?? JSON.stringify(en.body))).toBe(200);
    const html = String(en.text);
    expect(html).toContain(first.docNo);
    expect(html).toMatch(/Ten Lakh/i);
    expect(html).toContain('Booking money');
    expect(html).toContain('Office copy');
    expect(html).not.toContain('Held as advance');
    const bn = await admin.get(
      `/print/money_receipt/real_estate.collection/${first.id}/preview?locale=bn`,
    );
    expect(String(bn.text)).toContain('মানি রিসিট');
  });
});
