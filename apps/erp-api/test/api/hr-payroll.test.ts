// HR P7-05 (08-MODULES/hr-payroll.md "Payroll", docs/wireframes/hr-payroll-run.md):
//   - a staff loan (numbered LN) approved by someone else is paid out (Dr staff advances for the
//     employee / Cr bank) and recovered by the payroll;
//   - a run per company, month and type; computing gives each employee a payslip — known values:
//     gross 150,000 with PF and income tax from the year's projection, a joiner pro-rated, an
//     employee without a salary listed as an error while the others are computed;
//   - errors, negative nets and anything changed after computing (an adjustment, a new salary)
//     block submitting until recomputed; leaving an employee out;
//   - approved by someone else and locked; the posting preview and the posted journal balance
//     (salaries by cost centre, company's PF, tax, PF payable, the loan installment); the bank
//     advice per bank and the cash sheet; paying posts the payment from bank and cash;
//   - the next month: recurring adjustments carried over, tax with the year so far; a festival
//     bonus run with its tax; the reports' views.
import {
  AttendanceService,
  LeaveService,
  PayrollService,
  SalaryService,
} from '@nexus/module-hr-payroll';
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
type Slip = {
  employeeId: string;
  code: string;
  status: string;
  error: string | null;
  payMethod: string;
  earnings: string;
  deductions: string;
  tax: string;
  net: string;
  attention: string[];
};
type RunDetail = {
  run: Record<string, unknown> & { id: string; status: string; version: number };
  totals: Record<string, unknown>;
  payslips: Slip[];
};

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
/** Payroll officer: runs payroll and raises loans; admin approves, posts and pays. */
let officer: Browser;
let karim: Row, rahima: Row, babul: Row;
let ho: string, site: string;
let bank: string, cash: string;
let std: string;
let novRun: string;
const payroll = () =>
  new PayrollService({
    attendance: new AttendanceService({ leave: new LeaveService() }),
    salaries: new SalaryService(),
  });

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
async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const reqs = inbox.items.filter((r) => r.recordId === recordId);
  expect(reqs.length, `no approval for ${recordId}`).toBeGreaterThan(0);
  for (const r of reqs) ok(await admin.post(`/approvals/${r.id}/approve`, {}));
}
async function salary(employeeId: string, gross: string, from: string) {
  const s = await create(
    'hr_payroll.employee_salary',
    { employee_id: employeeId, structure_id: std, gross, effective_from: from },
    officer,
  );
  expect(
    (
      await officer.post(`/e/hr_payroll.employee_salary/${s.id}/transition`, {
        transition: 'submit',
      })
    ).status,
  ).toBe(202);
  await approve(s.id);
}
/** What the worker does when asked to compute. */
async function compute(runId: string) {
  await payroll().compute(world.app.db, world.tenantId, runId, world.companyId, world.salesId);
}
const detail = async (id: string) => ok<RunDetail>(await officer.get(`/hr/payroll/runs/${id}`));
const slipOf = (d: RunDetail, e: Row) => d.payslips.find((s) => s.employeeId === e.id);
async function transition(id: string, t: string, as = admin, comment?: string) {
  return as.post(`/e/hr_payroll.payroll_run/${id}/transition`, {
    transition: t,
    ...(comment ? { comment } : {}),
  });
}
async function postingOf(sourceId: string) {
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
    where v.source_id = ${sourceId} and v.status = 'posted' and v.reversal_of is null
    order by v.posting_date, l.line_no`);
  return r.rows.map((x) => [x.code, x.debit, x.credit, x.party_id, x.cost_center_id]);
}
async function accountId(code: string) {
  const r = await world.owner.db.execute<{ id: string }>(
    sql`select id from acc_accounts where code = ${code} and deleted_at is null`,
  );
  return r.rows[0]!.id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.221';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['emp', 'hr.employee', 'EMP'],
    ['sal', 'hr.salary', 'SAL'],
    ['ln', 'hr.loan', 'LN'],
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
  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'payroll_officer', name: { en: 'Payroll officer' } }),
    201,
  );
  const grants = [
    ...['employee', 'salary', 'payroll_run', 'loan', 'tax_slab'].flatMap((e) =>
      ['read', 'create', 'update'].map((a) => `hr.${e}.${a}`),
    ),
    'hr.payslip.read',
    'hr.salary_structure.read',
    'hr.salary_structure.create',
    'wf.hr_employee_salary.submit',
    'wf.hr_payroll_run.submit',
    'wf.hr_payroll_run.cancel',
    'wf.hr_loan.submit',
    'core.cost_center.read',
    'acc.account.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  officer = new Browser(built.app);
  officer.ip = '203.0.113.222';
  expect((await officer.login(SALES.username, SALES.password)).status).toBe(200);

  bank = await accountId('1111');
  cash = await accountId('1101');
  ho = (await create('core_admin.cost_center', { code: 'HO', name: 'Head office' })).id;
  site = (await create('core_admin.cost_center', { code: 'SITE', name: 'Gulshan site' })).id;
  std = ok<{ structureId: string }>(
    await officer.post('/hr/payroll/salary/standard', {}),
  ).structureId;
  karim = await create('hr_payroll.employee', {
    code: 'E-1',
    full_name: 'Karim Uddin',
    joining_date: '2024-01-01',
    gender: 'male',
    pf_member: true,
    cost_center_id: ho,
    email: 'karim@example.com',
    bank_name: 'Dutch-Bangla Bank',
    bank_account_no: '1011100012345',
    bank_routing_no: '090261234',
  });
  rahima = await create('hr_payroll.employee', {
    code: 'E-2',
    full_name: 'Rahima Akter',
    joining_date: '2026-11-16',
    gender: 'female',
    cost_center_id: site,
  });
  babul = await create('hr_payroll.employee', {
    code: 'E-3',
    full_name: 'Babul Mia',
    joining_date: '2025-06-01',
    cost_center_id: site,
  });
  await salary(karim.id, '150000', '2024-01-01');
  await salary(rahima.id, '31000', '2026-11-16');
});

afterAll(async () => {
  await world?.close();
});

describe('staff loans', () => {
  it('a loan approved by someone else is paid out and numbered', async () => {
    const draft = (await officer.post('/e/hr_payroll.loan', {
      employee_id: karim.id,
      kind: 'advance',
      amount: '12000',
      installment: '2000',
      disbursed_on: '2026-11-05',
      start_period: '2026-11',
      pay_from_account_id: bank,
    })) as { status: number; body: unknown };
    expect(draft.status).toBe(400); // an advance is recovered at once
    const loan = await create(
      'hr_payroll.loan',
      {
        employee_id: karim.id,
        kind: 'loan',
        amount: '12000',
        installment: '2000',
        disbursed_on: '2026-11-05',
        start_period: '2026-11',
        pay_from_account_id: bank,
        reason: 'Medical',
      },
      officer,
    );
    expect(loan['doc_no']).toBe('LN-00001');
    expect(
      (await officer.post(`/e/hr_payroll.loan/${loan.id}/transition`, { transition: 'submit' }))
        .status,
    ).toBe(202);
    await approve(loan.id);
    const after = await get('hr_payroll.loan', loan.id);
    expect(after).toMatchObject({ status: 'approved', approved_on: expect.any(String) as string });
    expect(await postingOf(loan.id)).toEqual([
      ['1134', '12000.00', '0.00', karim['party_id'], null],
      ['1111', '0.00', '12000.00', null, null],
    ]);
  });
});

describe('a salary run', () => {
  it('prepares, creates one run per month and type', async () => {
    const prep = ok<Record<string, unknown>>(
      await officer.get('/hr/payroll/prepare?period=2026-11&runType=salary'),
    );
    expect(prep).toMatchObject({
      activeEmployees: 3,
      withoutSalary: [{ code: 'E-3' }],
      existingRunId: null,
      postingDate: '2026-11-30',
      incomeYear: '2026-27',
      taxSlabsMissing: true,
    });
    expect(
      ok<{ added: number }>(
        await officer.post('/hr/payroll/tax-slabs/standard', { incomeYear: '2026-27' }),
      ).added,
    ).toBe(24);
    novRun = ok<{ id: string }>(
      await officer.post('/hr/payroll/runs', { period: '2026-11', runType: 'salary' }),
      201,
    ).id;
    expect(
      ruleOf(await officer.post('/hr/payroll/runs', { period: '2026-11', runType: 'salary' })),
    ).toBe('run_exists');
    const queued = await detail(novRun);
    expect(queued.run).toMatchObject({ status: 'draft', computeStatus: 'queued' });
    expect(ruleOf(await officer.post(`/hr/payroll/runs/${novRun}/compute`, {}))).toBe(
      'compute_running',
    );
  });

  it('computes every payslip; known values; errors listed', async () => {
    await compute(novRun);
    const d = await detail(novRun);
    expect(d.run).toMatchObject({ computeStatus: 'done', errorCount: 1, employeeCount: 2 });
    // Karim: basic 90,000, house 45,000, medical 9,000, conveyance 6,000; PF 9,000; loan 2,000.
    // Tax: 150,000 × 8 months = 1,200,000; exempt 400,000 → 800,000 → 48,750; rebate
    // min(24,000, 72,000 × 15% = 10,800) → 37,950 ÷ 8 = 4,743.75 → 4,744.
    expect(slipOf(d, karim)).toMatchObject({
      status: 'ok',
      payMethod: 'bank',
      earnings: '150000.00',
      tax: '4744.00',
      deductions: '15744.00',
      net: '134256.00',
      attention: [],
    });
    // Rahima joined on the 16th: 15 of 30 days; no bank account.
    expect(slipOf(d, rahima)).toMatchObject({
      payMethod: 'cash',
      earnings: '15500.00',
      tax: '0.00',
      net: '15500.00',
      attention: ['prorated', 'no_bank'],
    });
    expect(slipOf(d, babul)).toMatchObject({
      status: 'error',
      error: 'No approved salary on 2026-11-30',
    });
    const k = ok<{
      payslip: { lines: { code: string; amount: string }[]; projection: Record<string, unknown> };
    }>(await officer.get(`/hr/payroll/runs/${novRun}/payslips/${karim.id}`));
    expect(k.payslip.lines.map((l) => [l.code, l.amount])).toEqual([
      ['BASIC', '90000.00'],
      ['HOUSE_RENT', '45000.00'],
      ['MEDICAL', '9000.00'],
      ['CONVEYANCE', '6000.00'],
      ['PF', '9000.00'],
      ['TAX', '4744.00'],
      ['LOAN', '2000.00'],
    ]);
    expect(k.payslip.projection).toMatchObject({
      incomeYear: '2026-27',
      monthsLeft: 8,
      projectedIncome: '1200000.00',
      annual: { exempt: '400000.00', grossTax: '48750.00', rebate: '10800.00', tax: '37950.00' },
    });
  });

  it('errors and changes block submitting until fixed and recomputed', async () => {
    expect((await transition(novRun, 'submit', officer)).status).toBe(409);
    ok(
      await officer.post(`/hr/payroll/runs/${novRun}/exclude`, {
        employeeId: babul.id,
        excluded: true,
      }),
    );
    let d = await detail(novRun);
    expect(d.run).toMatchObject({ errorCount: 0, needsRecompute: false });
    expect(d.run['excluded']).toEqual([{ id: babul.id, code: 'E-3', name: 'Babul Mia' }]);

    ok(
      await officer.post(`/hr/payroll/runs/${novRun}/adjustments`, {
        employeeId: rahima.id,
        kind: 'earning',
        name: 'Mobile allowance',
        amount: '1000',
        reason: 'Site phone',
        recurring: true,
      }),
      201,
    );
    d = await detail(novRun);
    expect(d.run['needsRecompute']).toBe(true);
    expect((await transition(novRun, 'submit', officer)).status).toBe(409);
    ok(await officer.post(`/hr/payroll/runs/${novRun}/compute`, {}), 202);
    await compute(novRun);
    d = await detail(novRun);
    expect(slipOf(d, rahima)).toMatchObject({ earnings: '16500.00', net: '16500.00' });

    // A salary approved after computing: recompute needed again.
    await salary(rahima.id, '33000', '2026-12-01');
    expect((await detail(novRun)).run['needsRecompute']).toBe(true);
    expect((await transition(novRun, 'submit', officer)).status).toBe(409);
    ok(await officer.post(`/hr/payroll/runs/${novRun}/compute`, {}), 202);
    await compute(novRun);
    d = await detail(novRun);
    expect(d.run).toMatchObject({ needsRecompute: false, errorCount: 0, blockedCount: 0 });
    expect(slipOf(d, rahima)?.net).toBe('16500.00'); // December's salary doesn't touch November
    expect(d.totals).toMatchObject({ employees: 2, net: '150756.00', tax: '4744.00' });
  });

  it('is approved by someone else and then locked', async () => {
    expect((await transition(novRun, 'submit', officer)).status).toBe(202);
    await approve(novRun);
    const d = await detail(novRun);
    expect(d.run.status).toBe('approved');
    expect(
      ruleOf(
        await officer.post(`/hr/payroll/runs/${novRun}/adjustments`, {
          employeeId: karim.id,
          kind: 'earning',
          name: 'Late',
          amount: '10',
          reason: 'Too late',
        }),
      ),
    ).toBe('run_locked');
  });

  it('posts a balanced payroll journal and recovers the installment', async () => {
    const preview = ok<{ lines: unknown[]; debit: string; credit: string; balanced: boolean }>(
      await admin.get(`/hr/payroll/runs/${novRun}/posting-preview`),
    );
    expect(preview).toMatchObject({ debit: '175500.00', credit: '175500.00', balanced: true });
    expect((await transition(novRun, 'post')).status).toBe(200);
    expect(await postingOf(novRun)).toEqual([
      ['5201', '150000.00', '0.00', null, ho],
      ['5201', '16500.00', '0.00', null, site],
      ['5211', '9000.00', '0.00', null, ho],
      ['2131', '0.00', '150756.00', null, null],
      ['2122', '0.00', '4744.00', null, null],
      ['2133', '0.00', '18000.00', null, null],
      ['1134', '0.00', '2000.00', karim['party_id'], null],
    ]);
    const d = await detail(novRun);
    expect(d.run).toMatchObject({ status: 'posted', postedOn: '2026-11-30' });
    const loans = ok<{ data: Row[] }>(await admin.get('/e/hr_payroll.loan')).data;
    expect(loans[0]).toMatchObject({ recovered: '2000.00', status: 'approved' });
  });

  it('gives the bank advice and the cash sheet, then is paid', async () => {
    const advice = ok<{
      banks: { bank: string; count: number; total: string; rows: { bankAccountNo: string }[] }[];
      cash: { count: number; total: string };
    }>(await officer.get(`/hr/payroll/runs/${novRun}/bank-advice`));
    expect(advice.banks).toEqual([
      expect.objectContaining({ bank: 'Dutch-Bangla Bank', count: 1, total: '134256.00' }),
    ]);
    expect(advice.cash).toMatchObject({ count: 1, total: '16500.00' });
    const v = (await detail(novRun)).run.version;
    const missing = await admin.put(`/hr/payroll/runs/${novRun}/payment`, {
      payDate: '2026-12-05',
      bankAccountId: bank,
      cashAccountId: null,
      version: v,
    });
    expect(missing.status).toBe(400);
    ok(
      await admin.put(`/hr/payroll/runs/${novRun}/payment`, {
        payDate: '2026-12-05',
        bankAccountId: bank,
        cashAccountId: cash,
        emailPayslips: false,
        version: v,
      }),
    );
    expect((await transition(novRun, 'pay')).status).toBe(200);
    const d = await detail(novRun);
    expect(d.run).toMatchObject({ status: 'paid', paidOn: '2026-12-05' });
    const all = await postingOf(novRun);
    expect(all.slice(7)).toEqual([
      ['2131', '150756.00', '0.00', null, null],
      ['1111', '0.00', '134256.00', null, null],
      ['1101', '0.00', '16500.00', null, null],
    ]);
    const sheet = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from rpt_hr_salary_sheet where run_id = ${novRun}`,
    );
    expect(sheet.rows[0]!.n).toBe(2);
    const pf = await world.owner.db.execute<{ balance: string }>(
      sql`select balance::text from rpt_hr_pf_ledger where employee_id = ${karim.id}`,
    );
    expect(pf.rows[0]!.balance).toBe('18000.00');
  });
});

describe('the next month and a bonus', () => {
  it('carries recurring adjustments and taxes with the year so far', async () => {
    const id = ok<{ id: string }>(
      await officer.post('/hr/payroll/runs', { period: '2026-12', runType: 'salary' }),
      201,
    ).id;
    await compute(id);
    const d = await detail(id);
    // Year so far: 150,000 taxed 4,744; 150,000 + 150,000 × 7 = 1,200,000 → 37,950;
    // (37,950 − 4,744) ÷ 7 = 4,743.71 → 4,744.
    expect(slipOf(d, karim)).toMatchObject({ tax: '4744.00', net: '134256.00' });
    // Rahima's new salary 33,000 and the mobile allowance carried over.
    expect(slipOf(d, rahima)).toMatchObject({ earnings: '34000.00' });
    const r = ok<{ adjustments: { name: string; copied: boolean }[] }>(
      await officer.get(`/hr/payroll/runs/${id}/payslips/${rahima.id}`),
    );
    expect(r.adjustments).toEqual([
      expect.objectContaining({ name: 'Mobile allowance', copied: true }),
    ]);
    expect(slipOf(d, babul)?.status).toBe('error');
  });

  it('a festival bonus: basic after a year’s service, taxed as the difference it makes', async () => {
    expect(
      (
        await officer.post('/hr/payroll/runs', {
          period: '2026-12',
          runType: 'bonus',
        })
      ).status,
    ).toBe(400);
    const id = ok<{ id: string }>(
      await officer.post('/hr/payroll/runs', {
        period: '2026-12',
        runType: 'bonus',
        bonusName: 'Eid-ul-Fitr bonus',
        employeeIds: [karim.id, rahima.id],
      }),
      201,
    ).id;
    await compute(id);
    const d = await detail(id);
    // Without: 150,000 + 150,000 × 7 = 1,200,000 → 37,950; with 90,000 more: 1,290,000,
    // exempt 430,000 → 860,000 → 57,750 − 10,800 = 46,950; the bonus's tax 9,000.
    expect(slipOf(d, karim)).toMatchObject({
      earnings: '90000.00',
      tax: '9000.00',
      net: '81000.00',
    });
    expect(slipOf(d, rahima)).toMatchObject({ net: '0.00', attention: ['not_eligible'] });
    expect(d.payslips).toHaveLength(2);
  });
});
