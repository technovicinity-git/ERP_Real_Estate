// Accounting core (P4-01 AC: Real Estate BD chart of accounts seeded; P4-02 AC: unbalanced
// rejected, posted immutable, reversal works; P4-06 AC: missing mapping → clear 422) plus the
// voucher workflow behind the entry screen (P4-03): draft → submit (approval above the limit,
// by another user) → post (number on post) → reverse; period lock; ledger/party rules; the
// database refuses changes to the ledger and to posted vouchers even if the service is bypassed.
import { ERROR_HTTP_STATUS, isAppError, todayIn } from '@nexus/contracts';
import { type RepoContext, withTenant } from '@nexus/db';
import type { AccountingService } from '@nexus/module-accounting';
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

const VOUCHER = 'accounting.voucher';
let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
let service: AccountingService;
const acc = new Map<string, { id: string; isGroup: boolean }>();
let partyId: string;
let costCenterId: string;
const TODAY = todayIn();

async function grant(userId: string, keys: string[]) {
  const role = await admin.post('/admin/roles', {
    key: `r_${Math.random().toString(36).slice(2, 8)}`,
    name: { en: 'R' },
  });
  const id = (role.body as { id: string }).id;
  const res = await admin.put(`/admin/roles/${id}/permissions`, {
    grants: keys.map((key) => ({ key, scope: 'all' })),
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(
    (await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null })).status,
  ).toBe(200);
}

const repoOf = (tx: RepoContext['tx']): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId: world.companyId,
  companyIds: [world.companyId],
  userId: null,
});
const inTx = <T>(fn: (repo: RepoContext) => Promise<T>) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) => fn(repoOf(tx)));

/** The database's own message (drizzle wraps it as "Failed query: …" with the cause). */
const dbError = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: unknown) => `${(e as Error).message} ${(e as { cause?: Error }).cause?.message ?? ''}`,
  );

const line = (
  code: string,
  side: 'debit' | 'credit',
  amount: string,
  extra: Record<string, unknown> = {},
) => ({
  account_id: acc.get(code)!.id,
  [side]: amount,
  ...extra,
});

async function draft(lines: Record<string, unknown>[], type = 'journal', who = salma) {
  const res = await who.post(`/e/${VOUCHER}`, {
    voucher_type: type,
    posting_date: TODAY,
    narration: 'Site office electricity bill',
    lines,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: { id: string; version: number } }).data;
}

const get = async (id: string) =>
  (await admin.get(`/e/${VOUCHER}/${id}`)).body as {
    data: Record<string, unknown> & { version: number };
  };
const transition = (who: Browser, id: string, key: string, comment?: string) =>
  who.post(`/e/${VOUCHER}/${id}/transition`, { transition: key, ...(comment ? { comment } : {}) });

async function approveAll(id: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === id)!;
  const res = await admin.post(`/approvals/${req.id}/approve`, {});
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  service = built.accounting!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.60';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  await grant(world.salesId, [
    'acc.voucher.read',
    'acc.voucher.create',
    'acc.voucher.update',
    'acc.voucher.delete',
    'acc.account.read',
    'core.party.read',
    'core.cost_center.read',
    'wf.voucher.submit',
    'wf.voucher.post',
  ]);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.61';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('setup (P4-01)', () => {
  it('seeds the Real Estate BD chart of accounts, the fiscal year, mappings and number series', async () => {
    const res = await admin.post('/accounting/setup', { template: 'real_estate_bd' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = res.body as {
      accountsCreated: number;
      fiscalYear: { name: string } | null;
      mappingsCreated: number;
      numberSeriesCreated: number;
    };
    expect(out.accountsCreated).toBeGreaterThan(90);
    expect(out.fiscalYear).not.toBeNull();
    expect(out.mappingsCreated).toBeGreaterThanOrEqual(19);
    // Seven voucher types + inter-book transfers (P5b-01).
    expect(out.numberSeriesCreated).toBe(8);
    // Idempotent.
    const again = (await admin.post('/accounting/setup', {})).body as typeof out;
    expect(again).toMatchObject({
      accountsCreated: 0,
      fiscalYear: null,
      mappingsCreated: 0,
      numberSeriesCreated: 0,
    });
    // A chart set up before an account joined the template gets it (and its mapping) on re-run.
    await world.owner.db.execute(
      sql`delete from acc_account_mappings where company_id = ${world.companyId} and mapping_key = 'gh.land_receivable'`,
    );
    await world.owner.db.execute(
      sql`delete from acc_accounts where company_id = ${world.companyId} and code = '1125'`,
    );
    const upgraded = (await admin.post('/accounting/setup', {})).body as typeof out;
    expect(upgraded).toMatchObject({ accountsCreated: 1, mappingsCreated: 1 });

    const accounts = (await salma.get('/accounting/accounts')).body as {
      items: {
        id: string;
        code: string;
        name: string;
        nameBn: string;
        isGroup: boolean;
        control: string;
        cashBank: string;
      }[];
    };
    for (const a of accounts.items) acc.set(a.code, { id: a.id, isGroup: a.isGroup });
    expect(accounts.items.find((a) => a.code === '1101')).toMatchObject({
      name: 'Cash in hand',
      nameBn: 'হাতে নগদ',
      cashBank: 'cash',
      isGroup: false,
    });
    expect(accounts.items.find((a) => a.code === '1000')).toMatchObject({ isGroup: true });
    expect(accounts.items.find((a) => a.code === '2111')).toMatchObject({ control: 'advance' });

    const years = (await admin.get('/accounting/fiscal-years')).body as {
      items: { periods: { startDate: string; endDate: string }[]; startDate: string }[];
    };
    expect(years.items).toHaveLength(1);
    expect(years.items[0]!.periods).toHaveLength(12);
    expect(years.items[0]!.startDate.slice(5)).toBe('07-01'); // BD default: July–June
    expect(years.items[0]!.periods.some((p) => p.startDate <= TODAY && p.endDate >= TODAY)).toBe(
      true,
    );

    const mappings = (await admin.get('/accounting/mappings')).body as {
      items: { key: string; accountId: string | null }[];
    };
    expect(mappings.items.find((m) => m.key === 're.customer_advance')?.accountId).toBe(
      acc.get('2112')!.id,
    );

    // Masters for the lines.
    const p = await admin.post('/e/core_admin.party', {
      code: 'C-001',
      name: 'Rahim Uddin',
      party_type: 'customer',
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    partyId = (p.body as { data: { id: string } }).data.id;
    const cc = await admin.post('/e/core_admin.cost_center', {
      code: 'LV',
      name: 'Lake View',
      cc_type: 'project',
    });
    expect(cc.status, JSON.stringify(cc.body)).toBe(201);
    costCenterId = (cc.body as { data: { id: string } }).data.id;
  });
});

describe('vouchers (P4-02, P4-03)', () => {
  let posted: string;

  it('a draft may be unbalanced; submit is refused until it balances', async () => {
    const v = await draft([
      line('5203', 'debit', '45000.00', { cost_center_id: costCenterId }),
      line('1111', 'credit', '40000.00'),
    ]);
    const row = await get(v.id);
    expect(row.data).toMatchObject({
      status: 'draft',
      doc_no: null,
      total_debit: '45000.00',
      total_credit: '40000.00',
    });
    const refused = await transition(salma, v.id, 'submit');
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    // Fix and submit: above the auto-approve limit (0) it waits for an approver.
    const fixed = await salma.patch(`/e/${VOUCHER}/${v.id}`, {
      version: row.data.version,
      ...{
        lines: [
          line('5203', 'debit', '45000.00', { cost_center_id: costCenterId }),
          line('5203', 'debit', '12500.00', { cost_center_id: costCenterId }),
          line('1111', 'credit', '57500.00'),
        ],
      },
    });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(200);
    const sub = await transition(salma, v.id, 'submit');
    expect(sub.status, JSON.stringify(sub.body)).toBe(202);
    expect((sub.body as { outcome: string }).outcome).toBe('pending');
    // Approved by another user; then posting needs acc.voucher.post as well as the transition.
    await approveAll(v.id);
    expect((await get(v.id)).data['status']).toBe('approved');
    expectError(await transition(salma, v.id, 'post'), 403, 'FORBIDDEN');
    const post = await transition(admin, v.id, 'post');
    expect(post.status, JSON.stringify(post.body)).toBe(200);
    const after = (await get(v.id)).data;
    expect(after).toMatchObject({ status: 'posted', amount: '57500.00' });
    expect(String(after['doc_no'])).toMatch(/^JV-\d{4}-\d{2}-00001$/);
    posted = v.id;
    const ledger = await world.owner.db.execute<{ d: string; c: string; n: number }>(
      sql`select sum(debit)::text d, sum(credit)::text c, count(*)::int n from acc_ledger_entries where voucher_id = ${v.id}::uuid`,
    );
    expect(ledger.rows[0]).toEqual({ d: '57500.00', c: '57500.00', n: 3 });
  });

  it('posted vouchers are immutable — through the API and in the database', async () => {
    const row = await get(posted);
    const res = await admin.patch(`/e/${VOUCHER}/${posted}`, {
      version: row.data.version,
      narration: 'changed',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(
      await dbError(
        withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
          tx.execute(sql`update acc_vouchers set narration = 'x' where id = ${posted}::uuid`),
        ),
      ),
    ).toMatch(/immutable/);
    expect(
      await dbError(
        withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
          tx.execute(
            sql`update acc_ledger_entries set debit = debit + 1 where voucher_id = ${posted}::uuid`,
          ),
        ),
      ),
    ).toMatch(/immutable/);
    expect(
      await dbError(
        withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
          tx.execute(sql`delete from acc_ledger_entries where voucher_id = ${posted}::uuid`),
        ),
      ),
    ).toMatch(/immutable/);
  });

  it('reversal posts a linked voucher with swapped lines; the original becomes reversed', async () => {
    expectError(await transition(admin, posted, 'reverse'), 400, 'VALIDATION_FAILED'); // comment required
    const res = await transition(admin, posted, 'reverse', 'Wrong cost centre');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const original = (await get(posted)).data;
    expect(original['status']).toBe('reversed');
    const reversal = (await get(String(original['reversed_by']))).data;
    expect(reversal).toMatchObject({ status: 'posted', reversal_of: posted, amount: '57500.00' });
    expect(String(reversal['narration'])).toContain('Wrong cost centre');
    const net = await world.owner.db.execute<{ net: string }>(
      sql`select sum(debit - credit)::text net from acc_ledger_entries where account_id = ${acc.get('1111')!.id}::uuid`,
    );
    expect(net.rows[0]!.net).toBe('0.00');
    expectError(
      await transition(admin, String(original['reversed_by']), 'reverse', 'again'),
      422,
      'BUSINESS_RULE',
    );
  });

  it('refuses group accounts, control accounts without a party and missing cost centres', async () => {
    const group = await salma.post(`/e/${VOUCHER}`, {
      voucher_type: 'journal',
      posting_date: TODAY,
      lines: [line('1100', 'debit', '10.00'), line('1101', 'credit', '10.00')],
    });
    const details = expectError(group, 400, 'VALIDATION_FAILED').details ?? [];
    expect(details.map((d) => d.code)).toContain('group_account');
    const party = await salma.post(`/e/${VOUCHER}`, {
      voucher_type: 'receipt',
      posting_date: TODAY,
      lines: [
        line('1101', 'debit', '10.00'),
        line('2111', 'credit', '10.00'),
        line('5203', 'debit', '0.00'),
      ],
    });
    const codes = (expectError(party, 400, 'VALIDATION_FAILED').details ?? []).map((d) => d.code);
    expect(codes).toEqual(
      expect.arrayContaining(['party_required', 'one_side', 'cost_center_required']),
    );
  });

  it('a locked period refuses posting; unlocking allows it', async () => {
    const years = (await admin.get('/accounting/fiscal-years')).body as {
      items: { periods: { id: string; startDate: string; endDate: string }[] }[];
    };
    const period = years.items[0]!.periods.find((p) => p.startDate <= TODAY && p.endDate >= TODAY)!;
    expect(
      (await admin.post(`/accounting/periods/${period.id}/lock`, { locked: true })).status,
    ).toBe(200);
    try {
      await expect(
        inTx((repo) =>
          service.post(repo, {
            voucherType: 'receipt',
            postingDate: TODAY,
            lines: [
              { accountId: acc.get('1101')!.id, debit: '1000.00' },
              { accountId: acc.get('2111')!.id, credit: '1000.00', partyId },
            ],
          }),
        ),
      ).rejects.toMatchObject({ code: 'BUSINESS_RULE', details: [{ code: 'period_locked' }] });
      // Even a raw insert is refused by the database.
      expect(
        await dbError(
          withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
            tx.execute(
              sql`insert into acc_ledger_entries (id, tenant_id, company_id, voucher_id, line_no, doc_no, voucher_type, posting_date, account_id, currency, debit)
              select gen_random_uuid(), tenant_id, company_id, id, 9, 'X', 'journal', ${TODAY}::date, ${acc.get('1101')!.id}::uuid, 'BDT', 1 from acc_vouchers limit 1`,
            ),
          ),
        ),
      ).toMatch(/locked/);
    } finally {
      expect(
        (await admin.post(`/accounting/periods/${period.id}/lock`, { locked: false })).status,
      ).toBe(200);
    }
  });
});

describe('AccountingPublic for other modules (P4-02, P4-06)', () => {
  it('posts, keeps party balances, and refuses unbalanced drafts', async () => {
    const posted = await inTx((repo) =>
      service.post(repo, {
        voucherType: 'receipt',
        postingDate: TODAY,
        narration: 'Booking money — unit A-1',
        sourceEntity: 'real_estate.collection',
        sourceId: '00000000-0000-4000-8000-000000000123',
        lines: [
          { accountId: acc.get('1101')!.id, debit: '200000.00' },
          { accountId: acc.get('2111')!.id, credit: '200000.00', partyId },
        ],
      }),
    );
    expect(posted.docNo).toMatch(/^RV-/);
    expect(await inTx((repo) => service.partyBalance(repo, partyId))).toBe('-200000.00');
    await expect(
      inTx((repo) =>
        service.post(repo, {
          voucherType: 'journal',
          postingDate: TODAY,
          lines: [
            { accountId: acc.get('1101')!.id, debit: '100.00' },
            { accountId: acc.get('4206')!.id, credit: '99.99' },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: [{ code: 'unbalanced' }] });
    // The database checks the balance at commit even without the service.
    expect(
      await dbError(
        withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
          tx.execute(
            sql`insert into acc_ledger_entries (id, tenant_id, company_id, voucher_id, line_no, doc_no, voucher_type, posting_date, account_id, currency, debit)
              select gen_random_uuid(), tenant_id, company_id, id, 9, 'X', 'journal', ${TODAY}::date, ${acc.get('1101')!.id}::uuid, 'BDT', 5 from acc_vouchers where id = ${posted.voucherId}::uuid`,
          ),
        ),
      ),
    ).toMatch(/does not balance/);
  });

  it('a missing account mapping is a clear 422', async () => {
    expect(await inTx((repo) => service.mapping(repo, 're.customer_advance'))).toBe(
      acc.get('2112')!.id,
    );
    const list = (await admin.get('/e/accounting.account_mapping?pageSize=100')).body as {
      data: { id: string; mapping_key: string; version: number }[];
    };
    const row = list.data.find((m) => m.mapping_key === 're.late_fee_income')!;
    expect(
      (await admin.delete(`/e/accounting.account_mapping/${row.id}?version=${row.version}`)).status,
    ).toBe(204);
    const error = await inTx((repo) => service.mapping(repo, 're.late_fee_income')).catch(
      (e: unknown) => e,
    );
    expect(isAppError(error)).toBe(true);
    expect(error).toMatchObject({
      code: 'BUSINESS_RULE',
      details: [{ path: 're.late_fee_income', code: 'account_mapping_missing' }],
    });
    expect(ERROR_HTTP_STATUS[(error as { code: 'BUSINESS_RULE' }).code]).toBe(422);
    expect((error as Error).message).toContain('Late payment fees');
    // Mapping a group account or an undeclared key is refused.
    const bad = await admin.post('/e/accounting.account_mapping', {
      mapping_key: 're.late_fee_income',
      account_id: acc.get('4200')!.id,
    });
    expect(expectError(bad, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('group_account');
    const unknown = await admin.post('/e/accounting.account_mapping', {
      mapping_key: 're.nothing',
      account_id: acc.get('4202')!.id,
    });
    expect(expectError(unknown, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe(
      'unknown_mapping_key',
    );
  });
});
