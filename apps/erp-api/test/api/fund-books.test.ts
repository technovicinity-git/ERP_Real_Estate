// Fund books (P5b-01 AC: a voucher belongs to one book; a transfer creates both sides;
// consolidation excludes funds — the repository side is in packages/db repository.test.ts).
// A project's joint account is a fund book with the "Project Joint Account" chart; money moves
// between books only as an approved inter-book transfer = a payment voucher in the paying book
// and a receipt voucher in the receiving book; the database refuses a ledger row in another
// book and any posting to a closed book.
import { todayIn } from '@nexus/contracts';
import { newId, type RepoContext, withTenant } from '@nexus/db';
import type { AccountingService, BookRow, FundBookService } from '@nexus/module-accounting';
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
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
let salma: Browser;
let accounting: AccountingService;
let funds: FundBookService;
let fund: BookRow;
const TODAY = todayIn();
const PROJECT = newId();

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

const repoOf = (tx: RepoContext['tx'], companyId: string, userId: string | null): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId,
  companyIds: [world.companyId, ...(fund ? [fund.id] : [])],
  userId,
});
const inTx = <T>(
  fn: (repo: RepoContext) => Promise<T>,
  companyId = world.companyId,
  userId: string | null = null,
) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) =>
    fn(repoOf(tx, companyId, userId)),
  );

const dbError = (p: Promise<unknown>) =>
  p.then(
    () => '',
    (e: unknown) => `${(e as Error).message} ${(e as { cause?: Error }).cause?.message ?? ''}`,
  );

/** Accounts of a book by code. */
async function accounts(companyId: string) {
  const rows = await world.owner.db.execute<{ id: string; code: string }>(
    sql`select id, code from acc_accounts where company_id = ${companyId} and deleted_at is null`,
  );
  return new Map(rows.rows.map((r) => [r.code, r.id]));
}

async function balance(companyId: string, code: string) {
  const rows = await world.owner.db.execute<{ b: string | null }>(
    sql`select sum(e.debit - e.credit)::text as b from acc_ledger_entries e
        join acc_accounts a on a.id = e.account_id
        where e.company_id = ${companyId} and a.code = ${code}`,
  );
  return rows.rows[0]?.b ?? null;
}

const fundHeader = () => ({ 'X-Company-Id': fund.id });

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  accounting = built.accounting!;
  funds = built.fundBooks!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.70';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  await grant(world.salesId, [
    'acc.inter_book_transfer.read',
    'acc.inter_book_transfer.create',
    'acc.inter_book_transfer.cancel',
  ]);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.71';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('fund book (P5b-01)', () => {
  it('opens a project joint account: fund book with its own chart, year, mappings and series', async () => {
    fund = await inTx(
      (repo) =>
        funds.openFundBook(repo, {
          projectId: PROJECT,
          code: 'JA-LV',
          name: 'Lake View joint account',
        }),
      world.companyId,
      world.adminId,
    );
    expect(fund).toMatchObject({
      kind: 'fund',
      parentCompanyId: world.companyId,
      projectId: PROJECT,
    });
    const chart = await accounts(fund.id);
    expect(chart.get('2201')).toBeTruthy(); // member deposits = the member ledger
    expect(chart.get('1209')).toBeTruthy(); // construction WIP
    const mapped = await world.owner.db.execute<{ key: string }>(
      sql`select mapping_key as key from acc_account_mappings where company_id = ${fund.id}`,
    );
    expect(mapped.rows.map((r) => r.key)).toEqual(
      expect.arrayContaining(['acc.bank', 'acc.interbook_clearing']),
    );
    // Idempotent per project.
    const again = await inTx((repo) =>
      funds.openFundBook(repo, { projectId: PROJECT, code: 'JA-2', name: 'Again' }),
    );
    expect(again.id).toBe(fund.id);
    // The creator works in it; the session lists it as a fund book.
    const me = (await admin.get('/auth/me')).body as { companies: { id: string; kind?: string }[] };
    expect(me.companies.find((c) => c.id === fund.id)?.kind).toBe('fund');
  });

  it('lists books and a book’s postable accounts with the transfer defaults', async () => {
    const books = (await admin.get('/accounting/books')).body as { items: BookRow[] };
    expect(books.items.map((b) => b.kind).sort()).toEqual(['company', 'fund']);
    const res = await admin.get(`/accounting/books/${fund.id}/accounts`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const body = res.body as { defaults: { accountId: string; counterAccountId: string } };
    const chart = await accounts(fund.id);
    expect(body.defaults).toEqual({
      accountId: chart.get('1111'),
      counterAccountId: chart.get('3101'),
    });
    // Salma doesn't work in the fund book.
    expectError(await salma.get(`/accounting/books/${fund.id}/accounts`), 403, 'FORBIDDEN');
  });
});

describe('inter-book transfer', () => {
  let transferId: string;
  let version: number;

  it('drafts in the paying book (defaults from the receiving book’s mappings)', async () => {
    const company = await accounts(world.companyId);
    const res = await admin.post('/accounting/inter-book-transfers', {
      toCompanyId: fund.id,
      transferDate: TODAY,
      amount: '2500000.00',
      purpose: 'Company covers the piling overrun',
      fromAccountId: company.get('1111'),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const t = (res.body as { transfer: Record<string, unknown> & { id: string; version: number } })
      .transfer;
    expect(t).toMatchObject({ status: 'draft', amount: '2500000.00', fromVoucher: null });
    expect((t['docNo'] as string).startsWith('IBT-')).toBe(true);
    expect((t['toAccount'] as { code: string }).code).toBe('1111');
    expect((t['fromCounterAccount'] as { code: string }).code).toBe('5403');
    transferId = t.id;
    version = t.version;
  });

  it('refuses unrelated or invalid books and accounts', async () => {
    const company = await accounts(world.companyId);
    expectError(
      await admin.post('/accounting/inter-book-transfers', {
        toCompanyId: world.companyId,
        transferDate: TODAY,
        amount: '10.00',
        purpose: 'Same book',
        fromAccountId: company.get('1111'),
      }),
      422,
      'BUSINESS_RULE',
    );
    // The paying account must be a cash/bank account of the paying book.
    expectError(
      await admin.post('/accounting/inter-book-transfers', {
        toCompanyId: fund.id,
        transferDate: TODAY,
        amount: '10.00',
        purpose: 'Wrong account',
        fromAccountId: company.get('5201'),
      }),
      400,
      'VALIDATION_FAILED',
    );
    const fundChart = await accounts(fund.id);
    expectError(
      await admin.post('/accounting/inter-book-transfers', {
        toCompanyId: fund.id,
        transferDate: TODAY,
        amount: '10.00',
        purpose: 'Other book account',
        fromAccountId: fundChart.get('1111'),
      }),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('the person who drafted it can’t approve it', async () => {
    expectError(
      await admin.post(`/accounting/inter-book-transfers/${transferId}/approve`, { version }),
      422,
      'BUSINESS_RULE',
    );
  });

  it('approval posts one voucher in each book (both sides) and the books stay separate', async () => {
    // Drafted by Salma (she works in the company only); approved by the admin.
    const company = await accounts(world.companyId);
    await world.owner.db.execute(
      sql`insert into user_company_access (id, tenant_id, user_id, company_id)
          values (${newId()}, ${world.tenantId}, ${world.salesId}, ${fund.id})`,
    );
    const drafted = await salma.post('/accounting/inter-book-transfers', {
      toCompanyId: fund.id,
      transferDate: TODAY,
      amount: '1500000.00',
      purpose: 'Company covers the lift overrun',
      fromAccountId: company.get('1111'),
    });
    expect(drafted.status, JSON.stringify(drafted.body)).toBe(201);
    const t = (drafted.body as { transfer: { id: string; version: number } }).transfer;
    expectError(
      await salma.post(`/accounting/inter-book-transfers/${t.id}/approve`, { version: t.version }),
      403,
      'FORBIDDEN',
    );
    const res = await admin.post(`/accounting/inter-book-transfers/${t.id}/approve`, {
      version: t.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const posted = (
      res.body as {
        transfer: {
          status: string;
          fromVoucher: { id: string; docNo: string };
          toVoucher: { id: string; docNo: string };
        };
      }
    ).transfer;
    expect(posted.status).toBe('posted');
    expect(posted.fromVoucher.docNo.startsWith('PV-')).toBe(true);
    expect(posted.toVoucher.docNo.startsWith('RV-')).toBe(true);
    const vouchers = await world.owner.db.execute<{ id: string; company_id: string }>(
      sql`select id, company_id from acc_vouchers where id in (${posted.fromVoucher.id}, ${posted.toVoucher.id})`,
    );
    const bookOf = new Map(vouchers.rows.map((v) => [v.id, v.company_id]));
    expect(bookOf.get(posted.fromVoucher.id)).toBe(world.companyId);
    expect(bookOf.get(posted.toVoucher.id)).toBe(fund.id);
    // Company: Dr project support, Cr bank. Fund: Dr joint account bank, Cr contribution.
    expect(await balance(world.companyId, '5403')).toBe('1500000.00');
    expect(await balance(world.companyId, '1111')).toBe('-1500000.00');
    expect(await balance(fund.id, '1111')).toBe('1500000.00');
    expect(await balance(fund.id, '3101')).toBe('-1500000.00');
    // Listed from the receiving book too.
    const list = (await admin.get('/accounting/inter-book-transfers', fundHeader())).body as {
      items: { id: string }[];
    };
    expect(list.items.map((i) => i.id)).toContain(t.id);
  });

  it('cancels a draft; a posted transfer can’t be cancelled', async () => {
    const res = await admin.post(`/accounting/inter-book-transfers/${transferId}/cancel`, {
      version,
      reason: 'Covered from contingency instead',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { transfer: { status: string } }).transfer.status).toBe('cancelled');
    expectError(
      await admin.post(`/accounting/inter-book-transfers/${transferId}/approve`, {
        version: version + 1,
      }),
      422,
      'BUSINESS_RULE',
    );
  });

  it('a module-approved transfer (overrun cover) posts in one step', async () => {
    const company = await accounts(world.companyId);
    const t = await inTx(
      (repo) =>
        funds.transfer(repo, {
          toCompanyId: fund.id,
          transferDate: TODAY,
          amount: '100000.00',
          purpose: 'Approved overrun cover',
          fromAccountId: company.get('1101')!,
          sourceEntity: 'group_housing.overrun',
          sourceId: newId(),
        }),
      world.companyId,
      world.adminId,
    );
    expect(t.status).toBe('posted');
    expect(t.fromVoucher && t.toVoucher).toBeTruthy();
  });
});

describe('one book per voucher (database guards)', () => {
  it('a voucher line can’t use another book’s account, even bypassing the service', async () => {
    const fundChart = await accounts(fund.id);
    const company = await accounts(world.companyId);
    const msg = await dbError(
      inTx((repo) =>
        accounting.post(repo, {
          voucherType: 'journal',
          postingDate: TODAY,
          narration: 'Cross-book',
          lines: [
            { accountId: company.get('5201')!, debit: '10.00', credit: '0' },
            { accountId: fundChart.get('1111')!, debit: '0', credit: '10.00' },
          ],
        }),
      ),
    );
    expect(msg).toMatch(/own book|another book|Unknown account|account/i);
  });

  it('a closed fund book takes no new postings', async () => {
    const other = await inTx(
      (repo) =>
        funds.openFundBook(repo, { projectId: newId(), code: 'JA-OLD', name: 'Closed project' }),
      world.companyId,
      world.adminId,
    );
    await inTx((repo) => funds.closeFundBook(repo, other.id));
    const chart = await accounts(other.id);
    const msg = await dbError(
      inTx(
        (repo) =>
          accounting.post(repo, {
            voucherType: 'journal',
            postingDate: TODAY,
            narration: 'After closure',
            lines: [
              { accountId: chart.get('1111')!, debit: '10.00', credit: '0' },
              { accountId: chart.get('3104')!, debit: '0', credit: '10.00' },
            ],
          }),
        other.id,
      ),
    );
    expect(msg).toMatch(/closed/i);
  });
});
