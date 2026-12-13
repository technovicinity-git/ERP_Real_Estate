// After the sale (P5-11, P5-12) on a real database.
// P5-11: late fees are charged once a month from the allocation history (grace, rate, cap), once;
// a paid late fee is income; a waiver needs approval; a bounced cheque adds its charge.
// P5-12 AC "accounting reversals correct": cancellation reverses the customer's advance into
// forfeiture income and refund payable, frees the unit and cancels open dues; refunds are paid
// out of refund payable; a transfer moves the advance to the new customer; handover with dues
// open needs approval and recognises revenue (advance + receivable → sales); registration and
// handover complete the sale.
import type {
  CancellationDetail,
  CancellationPreview,
  CollectionDetail,
  Handover,
  Registration,
  SaleDetail,
} from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import type { AfterSaleService } from '@nexus/module-real-estate';
import { endOfPreviousMonth } from '@nexus/module-real-estate';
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
let after: AfterSaleService;
let projectId: string;
let planId: string;
let cashId: string;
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

async function setting(key: string, value: unknown) {
  const res = await admin.put(`/admin/settings/${key}`, { value });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

/** A sale on `code` with dues moved into the past (BM, DP, inst 1 overdue; inst 2 next). */
async function sale(code: string, phone: string) {
  const start = await salma.post('/real-estate/bookings', { unitId: unitIds.get(code) });
  const bookingId = (start.body as { id: string }).id;
  const party = await salma.post('/real-estate/applicants', { name: `Buyer ${code}`, phone });
  const detail = async () =>
    (await salma.get(`/real-estate/bookings/${bookingId}`)).body as { version: number };
  await salma.patch(`/real-estate/bookings/${bookingId}`, {
    version: (await detail()).version,
    applicants: [{ partyId: (party.body as { id: string }).id, role: 'primary' }],
    planId,
  });
  await salma.post(`/real-estate/bookings/${bookingId}/ready`, {
    version: (await detail()).version,
  });
  expect(
    (await salma.post(`/e/real_estate.booking/${bookingId}/transition`, { transition: 'confirm' }))
      .status,
  ).toBe(200);
  const rs = await salma.post(`/real-estate/bookings/${bookingId}/reschedule`, {
    reason: 'Test dates',
    rows: [
      { dueType: 'booking_money', dueDate: day(-120), amount: '750000' },
      { dueType: 'down_payment', dueDate: day(-90), amount: '1500000' },
      { dueType: 'installment', dueDate: day(-60), amount: '2000000' },
      { dueType: 'installment', dueDate: day(40), amount: '2000000' },
      { dueType: 'milestone', dueDate: null, milestoneKey: 'handover', amount: '1250000' },
    ],
  });
  expect(rs.status, JSON.stringify(rs.body)).toBe(200);
  expect(
    (await salma.post(`/e/real_estate.booking/${bookingId}/transition`, { transition: 'convert' }))
      .status,
  ).toBe(200);
  const s = (await salma.get(`/real-estate/bookings/${bookingId}/sale`)).body as {
    sale: { id: string };
  };
  return { bookingId, saleId: s.sale.id, partyId: (party.body as { id: string }).id };
}

const receive = (bookingId: string, amount: string, extra: Record<string, unknown> = {}) =>
  salma.post('/real-estate/collections', {
    bookingId,
    receiptDate: TODAY,
    mode: 'cash',
    depositAccountId: cashId,
    amount,
    ...extra,
  });

async function getSale(id: string) {
  const res = await salma.get(`/real-estate/sales/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as SaleDetail;
}

/** Approves the open request on `recordId` from the approvals inbox. */
async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  const ok = await admin.post(`/approvals/${req!.id}/approve`, {});
  expect(ok.status, JSON.stringify(ok.body)).toBe(200);
}

/** Sum of debit − credit on an account code for a party (or all parties). */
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

async function inTx<T>(
  fn: (repo: Parameters<AfterSaleService['chargeLateFees']>[0]) => Promise<T>,
) {
  return world.app.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${world.tenantId}, true)`);
    return fn({
      tx,
      tenantId: world.tenantId,
      companyId: world.companyId,
      companyIds: [world.companyId],
      userId: null,
    });
  });
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  after = built.afterSale!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.140';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const role = await admin.post('/admin/roles', { key: 'after_sale', name: { en: 'After sale' } });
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
    're.schedule.reschedule',
    're.sale.read',
    're.sale.write',
    're.collection.read',
    're.collection.create',
    're.waiver.create',
    'wf.waiver.apply',
    're.cancellation.read',
    're.cancellation.create',
    're.cancellation.refund',
    'wf.cancellation.approve',
    're.transfer.create',
    'wf.transfer.approve',
    're.registration.create',
    're.registration.update',
    're.handover.create',
    're.handover.update',
    'wf.handover.complete',
  ];
  expect(
    (
      await admin.put(`/admin/roles/${roleId}/permissions`, {
        grants: grants.map((key) => ({ key, scope: 'company' })),
      })
    ).status,
  ).toBe(200);
  await admin.post(`/admin/users/${world.salesId}/roles`, { roleId, companyId: null });
  salma = new Browser(built.app);
  salma.ip = '203.0.113.141';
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
  ] as const) {
    const res = await admin.post('/admin/number-series', {
      key,
      name: key,
      docType,
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  }
  projectId = (await create('real_estate.project', { code: 'RV', name: 'River View' })).id;
  const building = await create('real_estate.building', {
    project_id: projectId,
    code: 'A',
    name: 'Tower A',
    floors_count: 4,
  });
  await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
    positions: ['A', 'B'],
    fromLevel: 1,
    toLevel: 3,
    unitType: 'flat',
    sizeSft: '1500',
  });
  const list = await create('real_estate.price_list', {
    project_id: projectId,
    name: 'Launch',
    effective_from: '2020-01-01',
    rates: [{ rate_per_sft: '5000' }],
  });
  await admin.post(`/real-estate/price-lists/${list.id}/apply`, {});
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
  await setting('real_estate.late_fee_method', 'percent_per_month');
  await setting('real_estate.late_fee_rate', '2');
  await setting('real_estate.late_fee_grace_days', 7);
  await setting('real_estate.late_fee_cap_percent', '10');
  await setting('real_estate.cheque_bounce_charge', '500');
});

afterAll(async () => {
  await world?.close();
});

describe('late fees and waivers (P5-11)', () => {
  let s: { bookingId: string; saleId: string; partyId: string };

  it('charges last month once, from what stayed unpaid; paying it is income', async () => {
    s = await sale('A-1', '01711-600001');
    expect((await receive(s.bookingId, '750000')).status).toBe(201); // BM paid today, late
    const first = await inTx((repo) => after.chargeLateFees(repo, TODAY));
    expect(first.charged).toBe(1);
    const again = await inTx((repo) => after.chargeLateFees(repo, TODAY));
    expect(again.charged).toBe(0);
    const fee = (await getSale(s.saleId)).schedule.find((r) => r.chargeKey === 'late_fee')!;
    expect(fee).toMatchObject({ dueType: 'charge', dueDate: TODAY, status: 'due' });
    // Each overdue due earns 2%/30 per unpaid day from grace end to last month end, capped.
    const end = endOfPreviousMonth(TODAY);
    expect(new Decimal(fee.amount).gt(0)).toBe(true);
    const totals = await world.owner.db.execute<{ through: string | null; total: string }>(
      sql`select late_fee_through::text as through, late_fee_total::text as total
          from re_schedules where booking_id = ${s.bookingId} and deleted_at is null
          and charge_key is null and due_date < ${end} order by seq`,
    );
    expect(totals.rows.every((r) => r.through === end)).toBe(true);
    expect(totals.rows.reduce((x, r) => x.plus(r.total), new Decimal(0)).toFixed(2)).toBe(
      fee.amount,
    );

    // Pay exactly the late fee with a manual allocation (admin): income 4202, not advance.
    const income = await balance('4202');
    const pay = await admin.post('/real-estate/collections', {
      bookingId: s.bookingId,
      receiptDate: TODAY,
      mode: 'cash',
      depositAccountId: cashId,
      amount: fee.amount,
      allocations: [{ scheduleId: fee.id, amount: fee.amount }],
    });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(new Decimal(await balance('4202')).minus(income).toFixed(2)).toBe(
      new Decimal(fee.amount).negated().toFixed(2),
    );
    // Cancelling that receipt reverses the income too.
    const c = pay.body as CollectionDetail;
    await admin.post(`/real-estate/collections/${c.id}/cancel`, {
      reason: 'Wrong',
      version: c.version,
    });
    expect(await balance('4202')).toBe(income);
  });

  it('a waiver needs approval and settles the late fee', async () => {
    const fee = (await getSale(s.saleId)).schedule.find((r) => r.chargeKey === 'late_fee')!;
    expectError(
      await salma.post('/real-estate/waivers', {
        scheduleId: (await getSale(s.saleId)).schedule[2]!.id,
        amount: '10',
        reason: 'Not a charge',
      }),
      422,
      'BUSINESS_RULE',
    );
    const w = await salma.post('/real-estate/waivers', {
      scheduleId: fee.id,
      amount: fee.amount,
      reason: 'First delay, good customer',
    });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    const id = (w.body as { id: string }).id;
    const t = await salma.post(`/e/real_estate.waiver/${id}/transition`, { transition: 'apply' });
    expect(t.status, JSON.stringify(t.body)).toBe(202);
    await approve(id);
    const after2 = (await getSale(s.saleId)).schedule.find((r) => r.id === fee.id)!;
    expect(after2).toMatchObject({ status: 'waived', waivedAmount: fee.amount });
    expect((await getSale(s.saleId)).after.waivers[0]).toMatchObject({ status: 'approved' });
  });

  it('a bounced cheque adds the bounce charge', async () => {
    const res = await receive(s.bookingId, '100000', {
      mode: 'cheque',
      depositAccountId: null,
      chequeNo: 'B-1',
      chequeDate: TODAY,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const cheques = (await admin.get('/accounting/cheques?direction=received')).body as {
      items: { id: string; chequeNo: string; version: number }[];
    };
    const ch = cheques.items.find((x) => x.chequeNo === 'B-1')!;
    expect(
      (
        await admin.post(`/accounting/cheques/${ch.id}/bounce`, {
          date: TODAY,
          reason: 'No funds',
          version: ch.version,
        })
      ).status,
    ).toBe(200);
    expect((await getSale(s.saleId)).schedule.find((r) => r.chargeKey === 'bounce')).toMatchObject({
      amount: '500.00',
      dueDate: TODAY,
    });
  });
});

describe('transfer (P5-12)', () => {
  it('new applicants, a fee due, and the advance moves to the new customer', async () => {
    const s = await sale('A-2', '01711-600002');
    expect((await receive(s.bookingId, '2250000')).status).toBe(201);
    const buyer = await salma.post('/real-estate/applicants', {
      name: 'New Buyer',
      phone: '01811-700001',
    });
    const newParty = (buyer.body as { id: string }).id;
    const res = await salma.post('/real-estate/transfers', {
      saleId: s.saleId,
      applicants: [{ partyId: newParty, role: 'primary' }],
      fee: '25000',
      reason: 'Sold on to a relative',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = (res.body as { id: string }).id;
    expect(
      (await salma.post(`/e/real_estate.transfer/${id}/transition`, { transition: 'approve' }))
        .status,
    ).toBe(202);
    const oldBefore = await balance('2112', s.partyId);
    await approve(id);
    const d = await getSale(s.saleId);
    expect(d.applicants.map((a) => [a.name, a.role])).toEqual([['New Buyer', 'primary']]);
    expect(d.schedule.find((r) => r.chargeKey === 'transfer_fee')).toMatchObject({
      amount: '25000.00',
    });
    expect(d.summary.total).toBe('7500000.00'); // the fee is not part of the price
    expect(d.after.transfers[0]).toMatchObject({
      status: 'approved',
      fromNames: ['Buyer A-2'],
      toNames: ['New Buyer'],
    });
    // Advance: the old customer's credit is gone, the new customer has it.
    expect(oldBefore).toBe('-2250000.00');
    expect(await balance('2112', s.partyId)).toBe('0.00');
    expect(await balance('2112', newParty)).toBe('-2250000.00');
    // New receipts go to the new customer.
    expect((await receive(s.bookingId, '1000')).status).toBe(201);
    expect(await balance('2112', newParty)).toBe('-2251000.00');
  });
});

describe('cancellation and refund (P5-12)', () => {
  it('reverses the advance into forfeiture and refund payable, frees the unit, pays refunds', async () => {
    const s = await sale('B-1', '01711-600003');
    expect((await receive(s.bookingId, '1000000')).status).toBe(201);
    const preview = await salma.post('/real-estate/cancellations/preview', {
      bookingId: s.bookingId,
    });
    expect(preview.body as CancellationPreview).toMatchObject({
      paid: '1000000.00',
      forfeitureBasis: 'percent',
      forfeitureValue: '10',
      forfeiture: '100000.00',
      refundable: '900000.00',
      blockers: [],
    });
    expectError(
      await salma.post('/real-estate/cancellations', {
        bookingId: s.bookingId,
        reason: 'Customer moved abroad',
        forfeitureBasis: 'percent',
        forfeitureValue: '10',
        refunds: [{ dueDate: day(30), amount: '100' }],
      }),
      400,
      'VALIDATION_FAILED',
    );
    const res = await salma.post('/real-estate/cancellations', {
      bookingId: s.bookingId,
      reason: 'Customer moved abroad',
      forfeitureBasis: 'percent',
      forfeitureValue: '10',
      adminFee: '5000',
      refunds: [
        { dueDate: day(10), amount: '450000' },
        { dueDate: day(40), amount: '445000' },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const c = res.body as CancellationDetail;
    expect(c).toMatchObject({ refundable: '895000.00', adminFee: '5000.00', status: 'draft' });
    expect(
      (
        await salma.post(`/e/real_estate.cancellation/${c.id}/transition`, {
          transition: 'approve',
        })
      ).status,
    ).toBe(202);
    const income = await balance('4204');
    await approve(c.id);

    const sold = await getSale(s.saleId);
    expect(sold.status).toBe('cancelled');
    expect(sold.schedule.filter((r) => r.status !== 'paid' && r.status !== 'waived')).toEqual([]);
    const unit = (await admin.get(`/e/real_estate.unit/${unitIds.get('B-1')}`)).body as {
      data: Row;
    };
    expect(unit.data['status']).toBe('available');
    // Accounting: advance cleared; 105,000 income; 895,000 refund payable — balanced.
    expect(await balance('2112', s.partyId)).toBe('0.00');
    expect(new Decimal(await balance('4204')).minus(income).toFixed(2)).toBe('-105000.00');
    expect(await balance('2106', s.partyId)).toBe('-895000.00');
    const bal = await world.owner.db.execute<{ d: string; c: string }>(
      sql`select sum(l.debit)::text as d, sum(l.credit)::text as c from acc_voucher_lines l
          join acc_vouchers v on v.id = l.voucher_id where v.source_id = ${c.id}`,
    );
    expect(new Decimal(bal.rows[0]!.d).eq(bal.rows[0]!.c)).toBe(true);
    // No more receipts on it.
    expectError(await receive(s.bookingId, '10'), 422, 'BUSINESS_RULE');

    // Pay the first refund out of cash.
    const d = (await salma.get(`/real-estate/cancellations/${c.id}`)).body as CancellationDetail;
    const pay = await salma.post(
      `/real-estate/cancellations/${c.id}/refunds/${d.refunds[0]!.id}/pay`,
      { date: TODAY, accountId: cashId, version: d.version },
    );
    expect(pay.status, JSON.stringify(pay.body)).toBe(200);
    expect(pay.body as CancellationDetail).toMatchObject({ refunded: '450000.00' });
    expect(await balance('2106', s.partyId)).toBe('-445000.00');
    expectError(
      await salma.post(`/real-estate/cancellations/${c.id}/refunds/${d.refunds[0]!.id}/pay`, {
        date: TODAY,
        accountId: cashId,
        version: (pay.body as CancellationDetail).version,
      }),
      409,
      'INVALID_STATE',
    );
  });

  it('an uncleared cheque blocks a cancellation', async () => {
    const s = await sale('B-2', '01711-600004');
    expect(
      (
        await receive(s.bookingId, '50000', {
          mode: 'cheque',
          depositAccountId: null,
          chequeNo: 'X-9',
          chequeDate: day(5),
        })
      ).status,
    ).toBe(201);
    const p = (await salma.post('/real-estate/cancellations/preview', { bookingId: s.bookingId }))
      .body as CancellationPreview;
    expect(p.blockers[0]).toMatch(/X-9 is not cleared/);
  });
});

describe('registration and handover (P5-12)', () => {
  it('handover with dues open needs approval and recognises revenue; both complete the sale', async () => {
    const s = await sale('A-3', '01711-600005');
    expect((await receive(s.bookingId, '4250000')).status).toBe(201);
    const start = await salma.post(`/real-estate/sales/${s.saleId}/handover`, {});
    expect(start.status, JSON.stringify(start.body)).toBe(201);
    let h = start.body as Handover;
    expect(h).toMatchObject({ ready: false, outstanding: '3250000.00' });
    // Not ready: the transition's condition refuses.
    expect(
      (await salma.post(`/e/real_estate.handover/${h.id}/transition`, { transition: 'complete' }))
        .status,
    ).toBe(409);
    const ticked = await salma.patch(`/real-estate/handovers/${h.id}`, {
      version: h.version,
      handoverDate: TODAY,
      checklist: h.checklist.map((c) => ({ ...c, done: true })),
      exceptionReason: 'Customer pays the rest with the bank loan next month',
    });
    expect(ticked.status, JSON.stringify(ticked.body)).toBe(200);
    h = ticked.body as Handover;
    expect(h.ready).toBe(true);
    expect(
      (await salma.post(`/e/real_estate.handover/${h.id}/transition`, { transition: 'complete' }))
        .status,
    ).toBe(202);
    await approve(h.id);
    const d = await getSale(s.saleId);
    expect(d.handoverStatus).toBe('done');
    expect(d.after.revenueOn).toBe(TODAY);
    // Revenue: 4,250,000 from advance + 3,250,000 receivable = 7,500,000 sales.
    expect(await balance('2112', s.partyId)).toBe('0.00');
    expect(await balance('1122', s.partyId)).toBe('3250000.00');
    // After revenue, receipts reduce the receivable.
    expect((await receive(s.bookingId, '250000')).status).toBe(201);
    expect(await balance('1122', s.partyId)).toBe('3000000.00');

    const reg = await salma.post(`/real-estate/sales/${s.saleId}/registration`, {});
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    let r = reg.body as Registration;
    expectError(
      await salma.post(`/real-estate/registrations/${r.id}/complete`, { version: r.version }),
      400,
      'VALIDATION_FAILED',
    );
    r = (
      await salma.patch(`/real-estate/registrations/${r.id}`, {
        version: r.version,
        deedNo: '4521/2026',
        deedDate: TODAY,
        subRegistryOffice: 'Gulshan',
        registrationCost: '450000',
      })
    ).body as Registration;
    const done = await salma.post(`/real-estate/registrations/${r.id}/complete`, {
      version: r.version,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const final = await getSale(s.saleId);
    expect(final).toMatchObject({ status: 'completed', registrationStatus: 'done' });
    const unit = (await admin.get(`/e/real_estate.unit/${unitIds.get('A-3')}`)).body as {
      data: Row;
    };
    expect(unit.data['status']).toBe('registered');
    // A completed sale can't be transferred or cancelled.
    const p = (await salma.post('/real-estate/cancellations/preview', { bookingId: s.bookingId }))
      .body as CancellationPreview;
    expect(p.blockers.length).toBeGreaterThan(0);
  });
});
