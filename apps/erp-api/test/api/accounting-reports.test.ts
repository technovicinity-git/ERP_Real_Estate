// Accounting reports, budgets, fixed assets and year-end close (P4-07, P4-08).
// P4-07 AC: totals reconcile on demo data — the demo books (`seedAccountingDemo`) give a known
// trial balance, P&L, balance sheet and cash flow; ledgers, aging and cost centres tie to them.
// P4-08: a block-mode budget refuses an over-budget voucher (warn mode answers the check);
// depreciation posts once per month and stops at salvage; disposal books the gain; the year
// closes into retained earnings (refused while vouchers are unposted) and reopens.
import type {
  AccountingReport,
  AccountingReportKey,
  FiscalYear,
  FixedAssetsResponse,
} from '@nexus/contracts';
import { type RepoContext, withTenant } from '@nexus/db';
import { type AccountingService, seedAccountingDemo } from '@nexus/module-accounting';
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
let accounting: AccountingService;
const acc = new Map<string, string>();
let customerId: string;
let contractorId: string;
let costCenterId: string;
let fy: { id: string; startDate: string; endDate: string };

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const repoOf = (tx: RepoContext['tx']): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId: world.companyId,
  companyIds: [world.companyId],
  userId: null,
});
const inTx = <T>(fn: (repo: RepoContext) => Promise<T>) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) => fn(repoOf(tx)));

type Json = Record<string, unknown>;
const report = async <K extends AccountingReportKey>(
  key: K,
  query: Record<string, string> = {},
): Promise<Extract<AccountingReport, { report: K }>> => {
  const res = await admin.get(
    `/accounting/reports/${key}?${new URLSearchParams(query).toString()}`,
  );
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as Extract<AccountingReport, { report: K }>;
};
const transition = (who: Browser, entity: string, id: string, key: string, comment?: string) =>
  who.post(`/e/${entity}/${id}/transition`, { transition: key, ...(comment ? { comment } : {}) });

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  accounting = built.accounting!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.80';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.81';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  for (const a of accounts.items) acc.set(a.code, a.id);
  const years = (await admin.get('/accounting/fiscal-years')).body as { items: (typeof fy)[] };
  fy = years.items[0]!;
  const party = async (code: string, name: string, type: string) =>
    (
      (await admin.post('/e/core_admin.party', { code, name, party_type: type })).body as {
        data: { id: string };
      }
    ).data.id;
  customerId = await party('C-1', 'Nasrin Akter', 'customer');
  contractorId = await party('K-1', 'Rahman Builders', 'contractor');
  const cc = await admin.post('/e/core_admin.cost_center', {
    code: 'LV',
    name: 'Lake View',
    cc_type: 'project',
  });
  costCenterId = (cc.body as { data: { id: string } }).data.id;
  await inTx((repo) =>
    seedAccountingDemo(accounting, repo, {
      start: fy.startDate,
      customerId,
      contractorId,
      costCenterId,
    }),
  );
});

afterAll(async () => {
  await world?.close();
});

describe('reports reconcile on the demo books (P4-07 AC)', () => {
  it('trial balance balances; P&L, balance sheet and cash flow tie together', async () => {
    const tb = await report('trial_balance', { fiscalYearId: fy.id });
    expect(tb.totals.debit).toBe(tb.totals.credit);
    expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
    expect(tb.totals.debit).toBe('10756150.00');
    const assets = tb.rows.find((r) => r.code === '1000');
    expect(assets).toMatchObject({ isGroup: true, depth: 0, closingDebit: '7653850.00' });

    const pl = await report('profit_loss', { fiscalYearId: fy.id });
    expect(pl).toMatchObject({ netProfit: '1753850.00' });
    expect(pl.income.total).toBe('2505000.00');
    expect(pl.expense.total).toBe('751150.00');

    const bs = await report('balance_sheet', { asOf: fy.endDate });
    expect(bs).toMatchObject({
      unclosedProfit: '1753850.00',
      totalEquity: '5753850.00',
      totalLiabilitiesAndEquity: '7653850.00',
      difference: '0.00',
    });
    expect(bs.assets.total).toBe('7653850.00');
    expect(bs.liabilities.total).toBe('1900000.00');

    // The whole year (opening balances inside it) and the year after the opening day.
    const year = await report('cash_flow', { fiscalYearId: fy.id });
    expect(year).toMatchObject({
      netProfit: '1753850.00',
      openingCash: '0.00',
      closingCash: '5648850.00',
      netChange: '5648850.00',
      difference: '0.00',
    });
    expect(year.operating.total).toBe('448850.00');
    expect(year.investing.total).toBe('-500000.00');
    expect(year.financing.total).toBe('5700000.00');
    const later = await report('cash_flow', { from: addDays(fy.startDate, 1), to: fy.endDate });
    expect(later).toMatchObject({
      openingCash: '5500000.00',
      netChange: '148850.00',
      difference: '0.00',
    });
    expect(later.investing.total).toBe('-200000.00');
    expect(later.financing.total).toBe('-100000.00');
  });

  it('ledgers, books, day book, aging and cost centres agree with the statements', async () => {
    const gl = await report('general_ledger', { accountId: acc.get('1111')!, fiscalYearId: fy.id });
    expect(gl).toMatchObject({ opening: '0.00', closing: '5298850.00', truncated: false });
    expect(gl.rows.at(-1)!.balance).toBe('5298850.00');
    expect(gl.rows.find((r) => r.debit === '1000000.00')!.particulars).toBe('Customer receivables');
    // A group ledger takes every account under it.
    const cashGroup = await report('general_ledger', {
      accountId: acc.get('1100')!,
      fiscalYearId: fy.id,
    });
    expect(cashGroup.closing).toBe('7153850.00'); // cash + bank + receivable

    const party = await report('party_ledger', { partyId: customerId, fiscalYearId: fy.id });
    expect(party).toMatchObject({ closing: '1505000.00', party: { name: 'Nasrin Akter' } });
    expect((await report('cash_book', { fiscalYearId: fy.id })).closing).toBe('350000.00');
    expect((await report('bank_book', { fiscalYearId: fy.id })).closing).toBe('5298850.00');

    const day = await report('day_book', {
      from: addDays(fy.startDate, 10),
      to: addDays(fy.startDate, 10),
    });
    expect(day.vouchers).toHaveLength(1);
    expect(day.vouchers[0]).toMatchObject({ total: '2500000.00', narration: 'Apartment A-5 sold' });

    const ar = await report('aging', { asOf: fy.endDate, nature: 'receivable' });
    expect(ar.rows).toEqual([
      expect.objectContaining({
        partyName: 'Nasrin Akter',
        total: '1505000.00',
        buckets: { '0_30': '0.00', '31_60': '0.00', '61_90': '0.00', '90_plus': '1505000.00' },
      }),
    ]);
    const ap = await report('aging', { asOf: addDays(fy.startDate, 60), nature: 'payable' });
    expect(ap.totals).toMatchObject({ total: '200000.00', buckets: { '31_60': '200000.00' } });

    const cc = await report('cost_center', { fiscalYearId: fy.id });
    expect(cc.rows).toEqual([
      expect.objectContaining({
        code: 'LV',
        income: '2500000.00',
        expense: '600000.00',
        net: '1900000.00',
      }),
      expect.objectContaining({ code: null, income: '5000.00', expense: '151150.00' }),
    ]);
    expect(cc.totals.net).toBe('1753850.00');
    const lv = await report('profit_loss', { fiscalYearId: fy.id, costCenterId });
    expect(lv.netProfit).toBe('1900000.00');
  });

  it('CSV export needs acc.report.export and is audited; options are checked', async () => {
    const csv = await admin.get(`/accounting/reports/trial_balance/csv?fiscalYearId=${fy.id}`);
    expect(csv.status).toBe(200);
    expect(String(csv.headers['content-type'])).toMatch(/text\/csv/);
    expect(csv.text.charCodeAt(0)).toBe(0xfeff);
    expect(csv.text).toContain(',Total,,0.00,0.00,10756150.00,10756150.00,');
    const audit = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int n from audit_log where action = 'export' and entity = 'acc.report' and record_id = 'trial_balance'`,
    );
    expect(audit.rows[0]!.n).toBe(1);

    expectError(await salma.get('/accounting/reports/trial_balance'), 403, 'FORBIDDEN');
    expectError(await admin.get('/accounting/reports/general_ledger'), 400, 'VALIDATION_FAILED');
    expectError(await admin.get('/accounting/reports/nonsense'), 404, 'NOT_FOUND');
    expectError(
      await admin.get(`/accounting/reports/profit_loss?from=${fy.endDate}&to=${fy.startDate}`),
      400,
      'VALIDATION_FAILED',
    );
  });

  it('report-builder reports read the ledger view with typed date filters', async () => {
    const res = await admin.post('/reports/acc.ledger_lines/run', {
      params: { from: fy.startDate, to: addDays(fy.startDate, 10), account: '4101' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect((res.body as { rows: Json[] }).rows).toEqual([
      expect.objectContaining({ account_code: '4101', credit: '2500000.00' }),
    ]);
  });
});

describe('budgets (P4-08)', () => {
  let budgetId: string;
  let draftVoucher: { id: string; version: number };

  it('lines are spread over the months and totalled; approval makes it the year’s budget', async () => {
    const res = await admin.post('/e/accounting.budget', {
      name: 'FY budget',
      fiscal_year_id: fy.id,
      check_mode: 'block',
      lines: [
        { account_id: acc.get('5201'), annual: '200000.00' },
        {
          account_id: acc.get('5104'),
          cost_center_id: costCenterId,
          m01: '400000.00',
          m02: '300000.00',
        },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    budgetId = (res.body as { data: { id: string } }).data.id;
    const row = (await admin.get(`/e/accounting.budget/${budgetId}`)).body as { data: Json };
    expect(row.data).toMatchObject({ status: 'draft', total: '900000.00' });
    const lines = row.data['lines'] as Json[];
    expect(lines[0]).toMatchObject({ line_no: 1, m01: '16666.66', m12: '16666.74' });
    expect(lines[1]).toMatchObject({ annual: '700000.00', m03: '0.00' });

    const dup = await admin.post('/e/accounting.budget', {
      name: 'Twice',
      fiscal_year_id: fy.id,
      lines: [
        { account_id: acc.get('5201'), annual: '1.00' },
        { account_id: acc.get('5201'), annual: '2.00' },
      ],
    });
    expect((expectError(dup, 400, 'VALIDATION_FAILED').details ?? [])[0]?.code).toBe('duplicate');

    const ok = await transition(admin, 'accounting.budget', budgetId, 'approve');
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    const approved = (await admin.get(`/e/accounting.budget/${budgetId}`)).body as { data: Json };
    expect(approved.data['status']).toBe('approved');
    const edit = await admin.patch(`/e/accounting.budget/${budgetId}`, {
      version: approved.data['version'],
      name: 'Changed',
    });
    expect(expectError(edit, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'budget_approved' });
  });

  it('the check reports the overrun; block mode refuses submitting the voucher', async () => {
    // Vouchers this size approve on submit (the submit hook runs when the transition completes).
    const limit = await admin.put('/admin/settings/accounting.voucher_auto_approve_limit', {
      value: '1000000.00',
    });
    expect(limit.status, JSON.stringify(limit.body)).toBe(200);
    const date = addDays(fy.startDate, 80);
    const check = await admin.post('/accounting/budget-check', {
      date,
      lines: [
        { accountId: acc.get('5201'), debit: '60000.00' },
        { accountId: acc.get('1101'), credit: '60000.00' },
      ],
    });
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body).toMatchObject({
      mode: 'block',
      exceeded: [
        expect.objectContaining({
          accountCode: '5201',
          budget: '200000.00',
          actual: '150000.00',
          voucher: '60000.00',
          over: '10000.00',
        }),
      ],
    });
    const within = await admin.post('/accounting/budget-check', {
      date,
      lines: [{ accountId: acc.get('5201'), debit: '50000.00' }],
    });
    expect((within.body as { exceeded: unknown[] }).exceeded).toEqual([]);

    const v = await admin.post('/e/accounting.voucher', {
      voucher_type: 'payment',
      posting_date: date,
      narration: 'Bonus',
      lines: [
        { account_id: acc.get('5201'), debit: '60000.00', credit: '0' },
        { account_id: acc.get('1101'), debit: '0', credit: '60000.00' },
      ],
    });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    draftVoucher = (v.body as { data: { id: string; version: number } }).data;
    const refused = await transition(admin, 'accounting.voucher', draftVoucher.id, 'submit');
    expect(expectError(refused, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'budget_exceeded' });
  });

  it('budget vs actual: budget to date, actual and variance', async () => {
    const out = await report('budget_vs_actual', {
      fiscalYearId: fy.id,
      to: addDays(fy.startDate, 70),
    });
    expect(out.budget).toMatchObject({ name: 'FY budget', checkMode: 'block' });
    // Three months into the year (Jul–Sep).
    expect(out.rows[0]).toMatchObject({
      code: '5201',
      annual: '200000.00',
      budget: '49999.98',
      actual: '150000.00',
      variance: '-100000.02',
    });
    expect(out.rows[1]).toMatchObject({
      code: '5104',
      costCenterName: 'Lake View',
      budget: '700000.00',
      actual: '600000.00',
      usedPercent: '85.7',
    });
  });

  it('only one approved budget per fiscal year', async () => {
    const second = await admin.post('/e/accounting.budget', {
      name: 'Revised',
      fiscal_year_id: fy.id,
      lines: [{ account_id: acc.get('5202'), annual: '12000.00' }],
    });
    const id = (second.body as { data: { id: string } }).data.id;
    const refused = await transition(admin, 'accounting.budget', id, 'approve');
    expect(expectError(refused, 422, 'BUSINESS_RULE')).toMatchObject({
      rule: 'budget_already_approved',
    });
    // Housekeeping for the year-end close below: the refused voucher is dropped.
    const del = await admin.delete(
      `/e/accounting.voucher/${draftVoucher.id}?version=${draftVoucher.version}`,
    );
    expect(del.status, JSON.stringify(del.body)).toBe(204);
  });
});

describe('fixed assets and depreciation (P4-08)', () => {
  let assetId: string;
  const month = () => fy.startDate.slice(0, 7);

  it('a monthly run posts one journal, once; cost and accounts are then fixed', async () => {
    const bad = await admin.post('/e/accounting.asset', {
      code: 'FA-0',
      name: 'Wrong',
      asset_account_id: acc.get('1214'),
      accum_account_id: acc.get('1219'),
      expense_account_id: acc.get('1219'),
      acquired_on: fy.startDate,
      cost: '1000.00',
      method: 'straight_line',
      useful_life_months: 12,
    });
    expect((expectError(bad, 400, 'VALIDATION_FAILED').details ?? [])[0]?.code).toBe(
      'account_type',
    );

    const res = await admin.post('/e/accounting.asset', {
      code: 'FA-1',
      name: 'Mixer machine',
      category: 'Construction equipment',
      asset_account_id: acc.get('1214'),
      accum_account_id: acc.get('1219'),
      expense_account_id: acc.get('5501'),
      acquired_on: addDays(fy.startDate, 20),
      cost: '200000.00',
      salvage_value: '20000.00',
      method: 'straight_line',
      useful_life_months: 18,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    assetId = (res.body as { data: { id: string } }).data.id;
    const created = (await admin.get(`/e/accounting.asset/${assetId}`)).body as { data: Json };
    expect(created.data).toMatchObject({
      status: 'active',
      depreciate_from: fy.startDate,
      accumulated_depreciation: '0.00',
    });

    const run = await admin.post('/accounting/depreciation/run', { month: month() });
    expect(run.status, JSON.stringify(run.body)).toBe(201);
    expect(run.body).toMatchObject({
      skipped: null,
      run: { assetCount: 1, total: '10000.00', trigger: 'manual' },
    });
    const again = await admin.post('/accounting/depreciation/run', { month: month() });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ skipped: 'already_run' });

    const list = (await admin.get('/accounting/assets')).body as FixedAssetsResponse;
    expect(list.items[0]).toMatchObject({
      code: 'FA-1',
      accumulatedDepreciation: '10000.00',
      bookValue: '190000.00',
      depreciatedTo: `${month()}-31`,
    });
    expect(list.runs).toHaveLength(1);
    expect(String(list.runs[0]!.docNo)).toMatch(/^JV-/);

    const row = (await admin.get(`/e/accounting.asset/${assetId}`)).body as { data: Json };
    const edit = await admin.patch(`/e/accounting.asset/${assetId}`, {
      version: row.data['version'],
      cost: '210000.00',
    });
    expect(expectError(edit, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'asset_depreciated' });
    const del = await admin.delete(
      `/e/accounting.asset/${assetId}?version=${Number(row.data['version'])}`,
    );
    expect(expectError(del, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'asset_depreciated' });
    expectError(
      await salma.post('/accounting/depreciation/run', { month: month() }),
      403,
      'FORBIDDEN',
    );
  });

  it('disposal removes cost and depreciation and books the gain', async () => {
    const row = (await admin.get(`/e/accounting.asset/${assetId}`)).body as { data: Json };
    const early = await admin.post(`/accounting/assets/${assetId}/dispose`, {
      date: addDays(fy.startDate, 25),
      proceeds: '195000.00',
      proceedsAccountId: acc.get('1111'),
      version: row.data['version'],
    });
    expect(expectError(early, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'depreciated_after' });
    const res = await admin.post(`/accounting/assets/${assetId}/dispose`, {
      date: addDays(fy.startDate, 45),
      proceeds: '195000.00',
      proceedsAccountId: acc.get('1111'),
      version: row.data['version'],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ gain: '5000.00', asset: { status: 'disposed' } });
    // Nothing left to depreciate next month.
    const next = await admin.post('/accounting/depreciation/run', {
      month: addDays(`${month()}-28`, 10).slice(0, 7),
    });
    expect(next.body).toMatchObject({ run: null, skipped: 'nothing_due' });
    const pl = await report('profit_loss', { fiscalYearId: fy.id });
    expect(pl.netProfit).toBe('1748850.00'); // demo − 10,000 depreciation + 5,000 gain
    expect((await report('balance_sheet', { asOf: fy.endDate })).difference).toBe('0.00');
  });
});

describe('year-end close (P4-08)', () => {
  it('closes into retained earnings, locks the year, opens the next; reopen reverses', async () => {
    // An unposted voucher in the year stops the close.
    const v = await admin.post('/e/accounting.voucher', {
      voucher_type: 'journal',
      posting_date: addDays(fy.startDate, 90),
      lines: [{ account_id: acc.get('5202'), debit: '100.00', credit: '0' }],
    });
    const draft = (v.body as { data: { id: string; version: number } }).data;
    const refused = await admin.post(`/accounting/fiscal-years/${fy.id}/close`, {});
    expect(expectError(refused, 422, 'BUSINESS_RULE')).toMatchObject({ rule: 'unposted_vouchers' });
    expect(
      (await admin.delete(`/e/accounting.voucher/${draft.id}?version=${draft.version}`)).status,
    ).toBe(204);

    const res = await admin.post(`/accounting/fiscal-years/${fy.id}/close`, {});
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const closed = res.body as Json;
    expect(closed).toMatchObject({ netProfit: '1748850.00' });
    expect(String(closed.docNo)).toMatch(/^JV-/);
    expect(closed.nextFiscalYear).toBeTruthy();

    // P&L of the year is unchanged (the closing journal is not income or expense) …
    expect((await report('profit_loss', { fiscalYearId: fy.id })).netProfit).toBe('1748850.00');
    // … the balance sheet has it in retained earnings now.
    const bs = await report('balance_sheet', { asOf: fy.endDate });
    expect(bs).toMatchObject({ unclosedProfit: '0.00', difference: '0.00' });
    expect(bs.equity.rows.find((r) => r.code === '3102')!.amount).toBe('1748850.00');
    const years = (await admin.get('/accounting/fiscal-years')).body as { items: FiscalYear[] };
    const year = years.items.find((y) => y.id === fy.id)!;
    expect(year).toMatchObject({ status: 'closed', closingVoucherId: closed.closingVoucherId });
    expect(year.periods.every((p) => p.locked)).toBe(true);
    expect(years.items).toHaveLength(2);
    // Nothing more posts into a closed year.
    await expect(
      inTx((repo) =>
        accounting.post(repo, {
          voucherType: 'journal',
          postingDate: addDays(fy.startDate, 5),
          lines: [
            { accountId: acc.get('1101')!, debit: '1.00', credit: '0' },
            { accountId: acc.get('1111')!, debit: '0', credit: '1.00' },
          ],
        }),
      ),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE', rule: 'period_locked' });
    expectError(
      await admin.post(`/accounting/fiscal-years/${fy.id}/close`, {}),
      409,
      'INVALID_STATE',
    );

    expectError(
      await admin.post(`/accounting/fiscal-years/${fy.id}/reopen`, {}),
      400,
      'VALIDATION_FAILED',
    );
    const reopen = await admin.post(`/accounting/fiscal-years/${fy.id}/reopen`, {
      reason: 'Audit adjustment',
    });
    expect(reopen.status, JSON.stringify(reopen.body)).toBe(200);
    const after = await report('balance_sheet', { asOf: fy.endDate });
    expect(after).toMatchObject({ unclosedProfit: '1748850.00', difference: '0.00' });
    const tb = await report('trial_balance', { fiscalYearId: fy.id });
    expect(tb.totals.closingDebit).toBe(tb.totals.closingCredit);
  });
});

describe('daily ledger totals (P9-09)', () => {
  it('equal the ledger per account, cost centre, day and year-end flag after every posting', async () => {
    // Everything above posted: demo books, budgets, depreciation, disposal, year-end close and
    // its reversal. The balance reports read these totals, so they must match the entries.
    const diff = await world.owner.db.execute(sql`
      with l as (
        select company_id, account_id, cost_center_id, posting_date,
               coalesce(source_entity = 'acc.year_end', false) as year_end,
               sum(base_debit) as d, sum(base_credit) as c, count(*)::int as n
          from acc_ledger_entries where tenant_id = ${world.tenantId}::uuid
         group by 1, 2, 3, 4, 5)
      select count(*)::int as bad, (select count(*)::int from l) as days
        from l full join (select * from acc_ledger_daily where tenant_id = ${world.tenantId}::uuid) s
          on s.company_id = l.company_id and s.account_id = l.account_id
         and s.cost_center_id is not distinct from l.cost_center_id
         and s.posting_date = l.posting_date and s.year_end = l.year_end
       where l.d is distinct from s.base_debit or l.c is distinct from s.base_credit
          or l.n is distinct from s.entries`);
    const row = diff.rows[0] as { bad: number; days: number };
    expect(row.days).toBeGreaterThan(20);
    expect(row.bad).toBe(0);
    const closing = await world.owner.db.execute(
      sql`select count(*)::int as n from acc_ledger_daily where tenant_id = ${world.tenantId}::uuid and year_end`,
    );
    expect((closing.rows[0] as { n: number }).n).toBeGreaterThan(0);
  });
});
