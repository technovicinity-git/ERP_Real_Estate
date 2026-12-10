// Online payments P8-04, P8-05 (08-MODULES/reports-bd-payments.md C) on a real database, with a
// stand-in for SSLCommerz (sessions, the Order Validation API, the transaction query):
//   - set-up: the store password is write-only; the clearing account must be cash / bank type;
//     "Test connection" asks the gateway;
//   - a payment link for what is due now (sent by SMS) — only its hash kept; the public page shows
//     the dues; starting a payment opens a session with the ERP's IPN and return addresses;
//   - a forged IPN (the gateway doesn't confirm it) makes no receipt; the real IPN, confirmed by
//     the validation API, makes one money receipt (online, into gateway clearing) and the link is
//     paid; a repeated IPN and the browser's return make no second receipt; the return sends the
//     browser to the result page;
//   - a payment for another amount than asked waits for review; "Check with the gateway" settles
//     an attempt the IPN never reached;
//   - a settlement report matched to received payments posts Dr bank (net), Dr charges / Cr
//     clearing; rows not received or twice are skipped; cancelling it reverses it.
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import type { BookingDetail, PaymentGateway, PublicPayPage } from '@nexus/contracts';
import { todayIn } from '@nexus/contracts';
import { LocalStorageDriver, storageKey } from '@nexus/core-files';
import { files, newId } from '@nexus/db';
import type { FetchLike } from '@nexus/module-payments-sslcommerz';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

type Row = Record<string, unknown> & { id: string; version: number };

const storage = new LocalStorageDriver(path.join(tmpdir(), `nexus-pay-${Date.now()}`));
const TODAY = todayIn('Asia/Dhaka');
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const PUBLIC = 'https://erp.example.com';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let adminId: string;
let bookingId: string;
let clearing: string;
let charges: string;
let bank: string;

/** The stand-in gateway: what it was asked, and its answers by val_id / tran_id. */
const gateway = {
  calls: [] as { url: string; body: URLSearchParams | null }[],
  validations: new Map<string, Record<string, unknown>>(),
  queries: new Map<string, Record<string, unknown>[]>(),
  connected: true,
};
const fakeFetch: FetchLike = (url, init) => {
  const body = init?.body ? new URLSearchParams(init.body) : null;
  gateway.calls.push({ url, body });
  const u = new URL(url);
  let out: Record<string, unknown> = {};
  if (u.pathname === '/gwprocess/v4/api.php')
    out = {
      status: 'SUCCESS',
      sessionkey: `S-${body?.get('tran_id') ?? ''}`,
      GatewayPageURL: `https://sandbox.sslcommerz.com/EasyCheckOut/${body?.get('tran_id') ?? ''}`,
    };
  else if (u.pathname.endsWith('/validationserverAPI.php'))
    out = gateway.validations.get(u.searchParams.get('val_id') ?? '') ?? {
      status: 'INVALID_TRANSACTION',
    };
  else if (u.pathname.endsWith('/merchantTransIDvalidationAPI.php')) {
    const tran = u.searchParams.get('tran_id') ?? '';
    const found = gateway.queries.get(tran) ?? [];
    out = gateway.connected
      ? { APIConnect: 'DONE', no_of_trans_found: found.length, element: found }
      : { APIConnect: 'FAILED' };
  }
  return Promise.resolve({
    ok: true,
    status: 200,
    text: () => Promise.resolve(JSON.stringify(out)),
  });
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
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  return ok<{ data: Row }>(await admin.post(`/e/${entity}`, body), 201).data;
}
async function accountId(code: string) {
  const r = await world.owner.db.execute<{ id: string }>(
    sql`select id from acc_accounts where code = ${code} and deleted_at is null`,
  );
  return r.rows[0]!.id;
}
async function postingOf(sourceId: string, reversal = false) {
  const r = await world.owner.db.execute<{ code: string; debit: string; credit: string }>(sql`
    select a.code, l.debit::text as debit, l.credit::text as credit
    from acc_vouchers v
    join acc_voucher_lines l on l.voucher_id = v.id
    join acc_accounts a on a.id = l.account_id
    where v.source_id = ${sourceId} and v.status = 'posted'
      and (v.reversal_of is ${reversal ? sql`not null` : sql`null`})
    order by l.line_no`);
  return r.rows
    .map((l) =>
      Number(l.debit) > 0 ? `${l.code} Dr ${Number(l.debit)}` : `${l.code} Cr ${Number(l.credit)}`,
    )
    .sort();
}
async function txOf(tranId: string) {
  const r = await world.owner.db.execute<{
    id: string;
    status: string;
    collection_id: string | null;
    collection_no: string | null;
    ipn_count: number;
    error: string | null;
  }>(
    sql`select id, status, collection_id, collection_no, ipn_count, error from pay_transactions where tran_id = ${tranId}`,
  );
  return r.rows[0]!;
}
async function receiptsOf() {
  const r = await world.owner.db.execute<{ n: number }>(
    sql`select count(*)::int as n from re_collections where booking_id = ${bookingId} and mode = 'online'`,
  );
  return r.rows[0]!.n;
}
/** The public API, as the customer's browser or the gateway reach it (no session). */
const pub = () => request(built.app);
const tokenOf = (url: string) => url.slice(url.lastIndexOf('/') + 1);
const ipn = (fields: Record<string, string>) =>
  pub().post('/api/v1/public/payments/sslcommerz/ipn').type('form').send(fields);

/** Stores a file as uploaded by the admin (what POST /files does). */
async function stored(name: string, body: string): Promise<string> {
  const id = newId();
  const at = new Date();
  const key = storageKey(world.tenantId, id, at);
  const buf = Buffer.from(body, 'utf8');
  const put = await storage.put(key, Readable.from([buf]), 1024 * 1024);
  await world.owner.db.insert(files).values({
    id,
    tenantId: world.tenantId,
    storage: 'local',
    storageKey: key,
    originalName: name,
    mime: 'text/csv',
    size: put.size,
    sha256: put.sha256 ?? createHash('sha256').update(buf).digest('hex'),
    scanStatus: 'clean',
    uploadedBy: adminId,
    createdAt: at,
  });
  return id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world, { storage, paymentFetch: fakeFetch });
  admin = new Browser(built.app);
  admin.ip = '203.0.113.221';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  adminId = (
    await world.owner.db.execute<{ id: string }>(
      sql`select id from users where username = ${ADMIN.username}`,
    )
  ).rows[0]!.id;
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType] of [
    ['bk', 're.booking'],
    ['mr', 're.money_receipt'],
    ['gs', 'pay.settlement'],
  ] as const)
    ok(
      await admin.post('/admin/number-series', {
        key,
        name: key,
        docType,
        format: '{PREFIX}-{#####}',
        resetPolicy: 'never',
      }),
      201,
    );
  clearing = await accountId('1113');
  charges = await accountId('5401');
  bank = await accountId('1111');

  // A 100 sft unit at 5,000: price 500,000.
  const projectId = (await create('real_estate.project', { code: 'SV', name: 'Sky View' })).id;
  const building = await create('real_estate.building', {
    project_id: projectId,
    code: 'A',
    name: 'Tower A',
    floors_count: 2,
  });
  ok(
    await admin.post(`/real-estate/buildings/${building.id}/generate-units`, {
      positions: ['A'],
      fromLevel: 1,
      toLevel: 1,
      unitType: 'flat',
      sizeSft: '100',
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
  const planId = (
    await create('real_estate.payment_plan', {
      code: 'STD',
      name: 'Standard',
      rounding: 'nearest_100',
      remainder_to: 'last',
      items: [
        { seq: 1, item_type: 'booking_money', basis: 'percent', value: '10' },
        {
          seq: 2,
          item_type: 'installment',
          basis: 'percent',
          value: '90',
          count: 1,
          frequency: 'monthly',
          offset_days: 30,
        },
      ],
    })
  ).id;
  const start = await admin.post('/real-estate/bookings', { unitId: units.units[0]!.id });
  bookingId = (start.body as { id: string }).id;
  const party = ok<{ id: string }>(
    await admin.post('/real-estate/applicants', { name: 'Rahim Uddin', phone: '01711-555201' }),
    201,
  );
  let d = ok<BookingDetail>(await admin.get(`/real-estate/bookings/${bookingId}`));
  ok(
    await admin.patch(`/real-estate/bookings/${bookingId}`, {
      version: d.version,
      applicants: [{ partyId: party.id, role: 'primary' }],
      nominees: [{ name: 'Nadia', relation: 'Daughter', sharePercent: '100' }],
      planId,
    }),
  );
  d = ok<BookingDetail>(await admin.get(`/real-estate/bookings/${bookingId}`));
  ok(await admin.post(`/real-estate/bookings/${bookingId}/ready`, { version: d.version }));
  ok(await admin.post(`/e/real_estate.booking/${bookingId}/transition`, { transition: 'confirm' }));
  // Due now: booking money 50,000 and a first part 100,000; 350,000 later.
  ok(
    await admin.post(`/real-estate/bookings/${bookingId}/reschedule`, {
      reason: 'Test dates',
      rows: [
        { dueType: 'booking_money', dueDate: day(-30), amount: '50000' },
        { dueType: 'installment', dueDate: day(-5), amount: '100000' },
        { dueType: 'installment', dueDate: day(30), amount: '350000' },
      ],
    }),
  );
});

afterAll(async () => {
  await world?.close();
});

let link1: { id: string; url: string; amountNow: string | null; sentTo: string | null };
let tran1: string;

describe('gateway set-up', () => {
  it('suggests the chart’s accounts; the password is write-only; the clearing account must be cash / bank', async () => {
    const empty = ok<PaymentGateway>(await admin.get('/payments/gateway'));
    expect(empty).toMatchObject({
      configured: false,
      clearingAccountId: clearing,
      chargesAccountId: charges,
      hasPassword: false,
    });
    const body = {
      mode: 'sandbox',
      storeId: 'nexus0test',
      storePassword: 'secret@ssl',
      publicUrl: `${PUBLIC}/`,
      clearingAccountId: charges,
      chargesAccountId: charges,
      linkValidDays: 7,
      active: true,
    };
    expect(fieldCode(await admin.put('/payments/gateway', body))).toBe('not_cash_bank');
    // Links need the gateway on.
    expect(ruleOf(await admin.post('/payments/links', { bookingId, amountKind: 'due_now' }))).toBe(
      'gateway_not_ready',
    );
    const saved = ok<PaymentGateway>(
      await admin.put('/payments/gateway', { ...body, clearingAccountId: clearing }),
    );
    expect(saved).toMatchObject({
      configured: true,
      hasPassword: true,
      publicUrl: PUBLIC,
      active: true,
    });
    expect(saved.ipnUrl).toBe(`${PUBLIC}/api/v1/public/payments/sslcommerz/ipn`);
    expect(JSON.stringify(saved)).not.toContain('secret@ssl');
    const sealed = await world.owner.db.execute<{ s: string }>(
      sql`select secrets_enc as s from pay_gateways`,
    );
    expect(sealed.rows[0]!.s).not.toContain('secret@ssl');
    // Saving again without the password keeps it.
    const kept = ok<PaymentGateway>(
      await admin.put('/payments/gateway', {
        ...body,
        storePassword: undefined,
        clearingAccountId: clearing,
      }),
    );
    expect(kept.hasPassword).toBe(true);
  });

  it('Test connection asks the gateway with the saved credentials', async () => {
    gateway.connected = false;
    expect(ok<{ ok: boolean }>(await admin.post('/payments/gateway/test', {})).ok).toBe(false);
    gateway.connected = true;
    expect(ok(await admin.post('/payments/gateway/test', {}))).toMatchObject({ ok: true });
    const call = gateway.calls.at(-1)!;
    expect(call.url).toMatch(
      /^https:\/\/sandbox\.sslcommerz\.com\/validator\/api\/merchantTransIDvalidationAPI\.php\?/,
    );
    expect(new URL(call.url).searchParams.get('store_passwd')).toBe('secret@ssl');
  });
});

describe('payment links and the pay page', () => {
  it('a link for what is due now, sent by SMS; only its hash is kept', async () => {
    expect(
      fieldCode(
        await admin.post('/payments/links', { bookingId, amountKind: 'fixed', amount: '600000' }),
      ),
    ).toBe('over_outstanding');
    link1 = ok(
      await admin.post('/payments/links', { bookingId, amountKind: 'due_now', send: true }),
      201,
    );
    expect(link1.url).toMatch(new RegExp(`^${PUBLIC}/pay/[A-Za-z0-9_-]{43}$`));
    expect(link1).toMatchObject({ amountNow: '150000.00', sentTo: '01711-555201' });
    const stored = await world.owner.db.execute<{ token_hash: string }>(
      sql`select token_hash from pay_links where id = ${link1.id}`,
    );
    expect(stored.rows[0]!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0]!.token_hash).not.toBe(tokenOf(link1.url));
    const sms = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from message_log where template_key = 'pay.link'`,
    );
    expect(sms.rows[0]!.n).toBe(1);
  });

  it('the public page shows the dues and what is paid now; a wrong token is not found', async () => {
    const res = await pub().get(`/api/v1/public/payments/links/${tokenOf(link1.url)}`);
    const page = ok<PublicPayPage>(res);
    expect(page).toMatchObject({
      state: 'active',
      customer: { name: 'Rahim Uddin' },
      unitCode: 'A-1',
      dueNow: '150000.00',
      amount: '150000.00',
      capped: false,
      gatewayReady: true,
      sandbox: true,
    });
    expect(page.dues.map((d) => [d.dueType, d.left])).toEqual([
      ['booking_money', '50000.00'],
      ['installment', '100000.00'],
    ]);
    expect((await pub().get(`/api/v1/public/payments/links/${'x'.repeat(43)}`)).status).toBe(404);
  });

  it('starting a payment opens a gateway session with the ERP’s addresses', async () => {
    const res = await pub()
      .post(`/api/v1/public/payments/links/${tokenOf(link1.url)}/start`)
      .send({});
    const out = ok<{ redirectUrl: string }>(res);
    const call = gateway.calls.at(-1)!;
    expect(call.url).toBe('https://sandbox.sslcommerz.com/gwprocess/v4/api.php');
    tran1 = call.body!.get('tran_id')!;
    expect(out.redirectUrl).toBe(`https://sandbox.sslcommerz.com/EasyCheckOut/${tran1}`);
    expect(Object.fromEntries(call.body!)).toMatchObject({
      total_amount: '150000.00',
      currency: 'BDT',
      ipn_url: `${PUBLIC}/api/v1/public/payments/sslcommerz/ipn`,
      success_url: `${PUBLIC}/api/v1/public/payments/sslcommerz/return/success`,
      cus_name: 'Rahim Uddin',
    });
    expect((await txOf(tran1)).status).toBe('initiated');
  });
});

describe('IPN and validation', () => {
  it('a forged IPN the gateway doesn’t confirm makes no receipt', async () => {
    const res = await ipn({
      tran_id: tran1,
      val_id: 'FORGED',
      status: 'VALID',
      amount: '150000.00',
    });
    expect(res.status).toBe(200);
    expect(await txOf(tran1)).toMatchObject({ status: 'failed', collection_id: null });
    expect(await receiptsOf()).toBe(0);
  });

  it('the real IPN, confirmed by the validation API, makes one receipt; the link is paid', async () => {
    gateway.validations.set('V1', {
      status: 'VALID',
      tran_id: tran1,
      val_id: 'V1',
      amount: '150000.00',
      currency_type: 'BDT',
      bank_tran_id: 'BKASH-77',
      card_type: 'BKASH-BKash',
      store_amount: '146625.00',
      risk_level: '0',
    });
    ok(await ipn({ tran_id: tran1, val_id: 'V1', status: 'VALID', amount: '150000.00' }));
    const t = await txOf(tran1);
    expect(t).toMatchObject({ status: 'valid' });
    expect(t.collection_no).toMatch(/^MR-/);
    expect(await receiptsOf()).toBe(1);
    expect(await postingOf(t.collection_id!)).toEqual(['1113 Dr 150000', '2112 Cr 150000'].sort());
    const page = ok<PublicPayPage>(
      await pub().get(`/api/v1/public/payments/links/${tokenOf(link1.url)}`),
    );
    expect(page.state).toBe('paid');
    expect(page.amount).toBeNull();
    // Paid: the link can't be used again.
    expect(
      ruleOf(
        await pub()
          .post(`/api/v1/public/payments/links/${tokenOf(link1.url)}/start`)
          .send({}),
      ),
    ).toBe('link_paid');
  });

  it('a repeated IPN and the browser’s return make no second receipt; the return goes to the result page', async () => {
    ok(await ipn({ tran_id: tran1, val_id: 'V1', status: 'VALID', amount: '150000.00' }));
    const back = await pub()
      .post('/api/v1/public/payments/sslcommerz/return/success')
      .type('form')
      .send({ tran_id: tran1, val_id: 'V1', status: 'VALID' });
    expect(back.status).toBe(303);
    expect(back.headers['location']).toBe(`${PUBLIC}/pay/result?t=${tran1}`);
    expect(await receiptsOf()).toBe(1);
    expect((await txOf(tran1)).ipn_count).toBe(3);
    const result = ok(await pub().get(`/api/v1/public/payments/result/${tran1}`));
    expect(result).toMatchObject({ status: 'valid', amount: '150000.00', tranId: tran1 });
  });

  it('another amount than asked waits for review; Check with the gateway settles a lost IPN', async () => {
    const fixed = ok<{ url: string }>(
      await admin.post('/payments/links', { bookingId, amountKind: 'fixed', amount: '20000' }),
      201,
    );
    ok(
      await pub()
        .post(`/api/v1/public/payments/links/${tokenOf(fixed.url)}/start`)
        .send({}),
    );
    const tran2 = gateway.calls.at(-1)!.body!.get('tran_id')!;
    gateway.validations.set('V2', {
      status: 'VALID',
      tran_id: tran2,
      val_id: 'V2',
      amount: '2000.00',
      currency_type: 'BDT',
      risk_level: '0',
    });
    ok(await ipn({ tran_id: tran2, val_id: 'V2', status: 'VALID' }));
    const t2 = await txOf(tran2);
    expect(t2.status).toBe('review');
    expect(t2.error).toMatch(/Paid 2000.00, 20000.00 was asked/);
    expect(await receiptsOf()).toBe(1);

    // A third attempt whose IPN never came: the gateway knows it.
    const third = ok<{ url: string }>(
      await admin.post('/payments/links', { bookingId, amountKind: 'fixed', amount: '25000' }),
      201,
    );
    ok(
      await pub()
        .post(`/api/v1/public/payments/links/${tokenOf(third.url)}/start`)
        .send({}),
    );
    const tran3 = gateway.calls.at(-1)!.body!.get('tran_id')!;
    gateway.queries.set(tran3, [{ status: 'VALID', tran_id: tran3, val_id: 'V3' }]);
    gateway.validations.set('V3', {
      status: 'VALIDATED',
      tran_id: tran3,
      val_id: 'V3',
      amount: '25000.00',
      currency_type: 'BDT',
      risk_level: '0',
    });
    const checked = ok<{ status: string; collectionNo: string | null }>(
      await admin.post(`/payments/transactions/${(await txOf(tran3)).id}/check`, {}),
    );
    expect(checked.status).toBe('valid');
    expect(checked.collectionNo).toMatch(/^MR-/);
    expect(await receiptsOf()).toBe(2);
  });
});

describe('settlements (P8-05)', () => {
  let settlementId: string;

  it('the report is matched to received payments and posted; the rest is skipped', async () => {
    const tran3 = (
      await world.owner.db.execute<{ tran_id: string }>(
        sql`select tran_id from pay_transactions where status = 'valid' and amount = 25000`,
      )
    ).rows[0]!.tran_id;
    const csv = [
      'Tran ID,Amount,Store Amount,Bank Charge',
      `${tran1},"150,000.00",146625.00,3375.00`,
      `${tran3},25000,24437.50,562.50`,
      `${tran1},150000,146625,3375`,
      'NX-UNKNOWN,100,98,2',
    ].join('\n');
    const fileId = await stored('sslcommerz-settlement.csv', csv);
    const preview = ok<{
      suggested: Record<string, number>;
      matched: number;
      gross: string;
      fee: string;
      net: string;
      rows: { problem: string | null }[];
    }>(await admin.post('/payments/settlements/preview', { fileId }));
    expect(preview.suggested).toEqual({ tranId: 0, gross: 1, net: 2, fee: 3 });
    expect(preview).toMatchObject({
      matched: 2,
      gross: '175000.00',
      fee: '3937.50',
      net: '171062.50',
    });
    expect(preview.rows.map((r) => r.problem)).toEqual([
      null,
      null,
      'This transaction is on the file twice',
      'No such transaction',
    ]);
    const made = ok<{ id: string; docNo: string; lines: number; skipped: number }>(
      await admin.post('/payments/settlements', {
        fileId,
        mapping: { tranId: 0, gross: 1, fee: 3, net: 2 },
        settlementDate: TODAY,
        bankAccountId: bank,
        reference: 'SSL-STL-0815',
      }),
      201,
    );
    expect(made).toMatchObject({ lines: 2, skipped: 2, docNo: 'GS-00001' });
    settlementId = made.id;
    expect(await postingOf(made.id)).toEqual(
      ['1111 Dr 171062.5', '5401 Dr 3937.5', '1113 Cr 175000'].sort(),
    );
    // Settled payments are not settled twice.
    expect(
      ruleOf(
        await admin.post('/payments/settlements', {
          fileId,
          mapping: { tranId: 0, gross: 1, fee: 3 },
          settlementDate: TODAY,
          bankAccountId: bank,
        }),
      ),
    ).toBe('nothing_matched');
  });

  it('cancelling a settlement reverses it; its payments can be settled again', async () => {
    ok(
      await admin.post(`/e/payments_sslcommerz.settlement/${settlementId}/transition`, {
        transition: 'cancel',
        comment: 'Wrong bank account',
      }),
    );
    expect(await postingOf(settlementId, true)).toEqual(
      ['1111 Cr 171062.5', '5401 Cr 3937.5', '1113 Dr 175000'].sort(),
    );
    const free = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from pay_transactions where settlement_id is not null`,
    );
    expect(free.rows[0]!.n).toBe(0);
  });
});
