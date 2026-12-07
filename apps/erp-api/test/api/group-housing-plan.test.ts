// Group housing P5b-07..09 (08-MODULES/group-housing.md §6–§8, §18):
//   - planning: AC budget = BOQ + contingency to submit/approve; an approved revision keeps
//     history with its diff; AC the installment plan of a 5,00,00,000 budget over 36 months sums
//     exactly; AC a revision changes future months only;
//   - funding: deposits post in the joint account and pay the oldest months; AC reconciliation
//     detects a deposit without a voucher and a voucher without a deposit;
//   - execution: AC a task above the available balance can't be funded (after deposits it can),
//     an unfunded task can't start, two tasks can't use the same money; AC each overrun policy
//     posts correctly and `block` prevents the expense.
import { todayIn } from '@nexus/contracts';
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

interface Plan {
  id: string;
  version: number;
  versionNo: number;
  status: string;
  budgetTotal: string | null;
  boqTotal: string;
  contingencyTotal: string;
  computedTotal: string;
  reconciled: boolean;
  difference: string | null;
  items: { id: string; version: number; code: string; amount: string; change: string | null }[];
  budget: { category: string; contingency: string; total: string }[];
  diff: { lines: { code: string; kind: string }[]; delta: string } | null;
}
interface Task {
  task: {
    id: string;
    version: number;
    status: string;
    spent: string;
    covered: string;
    short: string | null;
  };
  covers: { id: string; version: number; status: string; policy: string; result: string | null }[];
  checks: { ok: boolean; available: string }[];
}

let world: AuthWorld;
let admin: Browser;
let projectId: string;
let bookId: string;
const roster: string[] = [];
const TODAY = todayIn();
const THIS_MONTH = TODAY.slice(0, 7);
const nextMonth = () => {
  const [y, m] = THIS_MONTH.split('-').map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;
const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const planOf = (res: { status: number; body: unknown }, status = 200) =>
  ok<{ plan: Plan }>(res, status).plan;

async function fundBalance(code: string, companyId = bookId) {
  const rows = await world.owner.db.execute<{ b: string }>(
    sql`select coalesce(sum(e.debit - e.credit), 0)::numeric(18,2)::text as b
        from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
        where e.company_id = ${companyId} and a.code = ${code}`,
  );
  return rows.rows[0]?.b ?? '0.00';
}
async function installmentsTotal() {
  const rows = await world.owner.db.execute<{ t: string }>(
    sql`select coalesce(sum(amount), 0)::numeric(18,2)::text as t from gh_member_installments
        where project_id = ${projectId} and kind = 'plan' and deleted_at is null`,
  );
  return rows.rows[0]!.t;
}
async function item(planId: string, body: Record<string, unknown>) {
  return planOf(await admin.post(`/group-housing/plan-versions/${planId}/items`, body));
}
async function deposit(rosterId: string, amount: string) {
  const options = ok<{ accounts: { id: string; code: string }[] }>(
    await admin.get(`/group-housing/projects/${projectId}/deposits/options`),
  );
  const bank = options.accounts.find((a) => a.code === '1111')!;
  return ok<{
    deposit: {
      id: string;
      docNo: string;
      allocations: { month: string; amount: string }[];
      unallocated: string;
    };
  }>(
    await admin.post(`/group-housing/projects/${projectId}/deposits`, {
      rosterId,
      date: TODAY,
      amount,
      mode: 'bank_transfer',
      accountId: bank.id,
    }),
    201,
  ).deposit;
}
async function bankOfBook() {
  const options = ok<{ accounts: { id: string; code: string }[] }>(
    await admin.get(`/group-housing/projects/${projectId}/deposits/options`),
  );
  return options.accounts.find((a) => a.code === '1111')!.id;
}
async function newTask(name: string, category: string, cost: string) {
  return ok<Task>(
    await admin.post(`/group-housing/projects/${projectId}/tasks`, {
      name,
      category,
      plannedStart: TODAY,
      plannedEnd: TODAY,
      plannedCost: cost,
    }),
    201,
  );
}
async function setPolicy(policy: string) {
  const existing = await world.owner.db.execute<{ id: string; version: number }>(
    sql`select id, version from gh_project_requirements where project_id = ${projectId} and deleted_at is null`,
  );
  const row = existing.rows[0];
  const res = row
    ? await admin.patch(`/e/group_housing.project_requirement/${row.id}`, {
        version: row.version,
        overrun_policy: policy,
      })
    : await admin.post('/e/group_housing.project_requirement', {
        project_id: projectId,
        overrun_policy: policy,
      });
  expect([200, 201], JSON.stringify(res.body)).toContain(res.status);
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.170';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, format] of [
    ['mem', 'gh.member', '{PREFIX}-{#####}'],
    ['dp', 'gh.deposit', 'DP-{#####}'],
  ] as const)
    ok(
      await admin.post('/admin/number-series', {
        key,
        name: key,
        docType,
        format,
        resetPolicy: 'never',
      }),
      201,
    );
  const project = ok<{ project: { id: string; fundBook: { id: string } } }>(
    await admin.post('/group-housing/projects', {
      code: 'LVT',
      name: 'Lake View Tower',
      landIds: [],
    }),
    201,
  );
  projectId = project.project.id;
  bookId = project.project.fundBook.id;
  // A fresh session sees the new joint account among the user's books.
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  for (const [i, units] of [2, 1, 1].entries()) {
    const m = ok<{ member: { id: string; memberNo: string } }>(
      await admin.post('/group-housing/members', {
        name: `Member ${i + 1}`,
        phone: `01711-50000${i}`,
      }),
      201,
    ).member;
    const id = newId();
    await world.owner.db.execute(sql`
      insert into gh_roster (id, tenant_id, company_id, project_id, member_id, units_count, joined_on, status, display_name)
      values (${id}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${m.id}, ${units}, ${TODAY}, 'active', ${m.memberNo})`);
    roster.push(id);
  }
});

afterAll(async () => {
  await world?.close();
});

describe('planning (P5b-07)', () => {
  let v1: Plan;
  let v2: Plan;

  it('BOQ amounts come from the server; budget ≠ BOQ + contingency can’t be submitted', async () => {
    v1 = planOf(await admin.post(`/group-housing/projects/${projectId}/plan-versions`, {}), 201);
    expect(v1).toMatchObject({ versionNo: 1, status: 'draft', basedOn: null });
    v1 = await item(v1.id, {
      category: 'structure',
      code: 'ST-01',
      description: 'RCC column M25',
      unit: 'cum',
      quantity: '412.5',
      rate: '9800',
    });
    expect(v1.items[0]!.amount).toBe('4042500.00');
    v1 = await item(v1.id, {
      id: v1.items[0]!.id,
      version: v1.items[0]!.version,
      category: 'structure',
      code: 'ST-01',
      description: 'RCC frame',
      unit: 'ls',
      quantity: '1',
      rate: '40000000',
    });
    v1 = await item(v1.id, {
      category: 'lift',
      code: 'LF-01',
      description: '8-person lift',
      unit: 'nos',
      quantity: '2',
      rate: '1400000',
    });
    const dup = await admin.post(`/group-housing/plan-versions/${v1.id}/items`, {
      category: 'lift',
      code: 'LF-01',
      description: 'again',
      unit: 'nos',
      quantity: '1',
      rate: '1',
    });
    expect(ruleOf(dup)).toBe('duplicate_code');
    // A stale line version is a conflict (row-level autosave).
    const stale = await admin.post(`/group-housing/plan-versions/${v1.id}/items`, {
      id: v1.items.find((i) => i.code === 'ST-01')!.id,
      version: 1,
      category: 'structure',
      code: 'ST-01',
      description: 'x',
      unit: 'ls',
      quantity: '1',
      rate: '1',
    });
    expect(stale.status).toBe(409);
    v1 = planOf(
      await admin.post(`/group-housing/plan-versions/${v1.id}/budget`, {
        version: v1.version,
        lines: [
          { category: 'structure', contingencyPct: '10' },
          { category: 'lift', contingencyPct: '0' },
        ],
      }),
    );
    expect(v1).toMatchObject({
      boqTotal: '42800000.00',
      contingencyTotal: '4000000.00',
      computedTotal: '46800000.00',
      reconciled: false,
      budgetTotal: null,
    });
    v1 = planOf(
      await admin.patch(`/group-housing/plan-versions/${v1.id}`, {
        version: v1.version,
        budgetTotal: '47000000',
      }),
    );
    expect(v1).toMatchObject({ reconciled: false, difference: '200000.00' });
    const refused = await admin.post(`/group-housing/plan-versions/${v1.id}/submit`, {
      version: v1.version,
    });
    expect(refused.status).toBe(422);
    expect(ruleOf(refused)).toBe('not_reconciled');
    v1 = planOf(
      await admin.patch(`/group-housing/plan-versions/${v1.id}`, {
        version: v1.version,
        budgetTotal: v1.computedTotal,
      }),
    );
    expect(v1.reconciled).toBe(true);
  });

  it('submit → approve; approving needs the budget still reconciled', async () => {
    v1 = planOf(
      await admin.post(`/group-housing/plan-versions/${v1.id}/submit`, { version: v1.version }),
    );
    expect(v1.status).toBe('submitted');
    const locked = await admin.post(`/group-housing/plan-versions/${v1.id}/items`, {
      category: 'lift',
      code: 'LF-02',
      description: 'x',
      unit: 'nos',
      quantity: '1',
      rate: '1',
    });
    expect(ruleOf(locked)).toBe('plan_locked');
    v1 = planOf(
      await admin.post(`/group-housing/plan-versions/${v1.id}/approve`, { version: v1.version }),
    );
    expect(v1).toMatchObject({ status: 'approved', approvedOn: TODAY });
  });

  it('a revision is a copy with a visible diff; approving it supersedes v1 (history kept)', async () => {
    v2 = planOf(
      await admin.post(`/group-housing/projects/${projectId}/plan-versions`, {
        changeReason: 'Lift upgrade',
      }),
      201,
    );
    expect(v2).toMatchObject({
      versionNo: 2,
      basedOn: { id: v1.id, versionNo: 1 },
      budgetTotal: '46800000.00',
    });
    expect(v2.items).toHaveLength(2);
    const second = await admin.post(`/group-housing/projects/${projectId}/plan-versions`, {});
    expect(ruleOf(second)).toBe('plan_open');
    const lift = v2.items.find((i) => i.code === 'LF-01')!;
    v2 = await item(v2.id, {
      id: lift.id,
      version: lift.version,
      category: 'lift',
      code: 'LF-01',
      description: '13-person lift',
      unit: 'nos',
      quantity: '2',
      rate: '2100000',
    });
    v2 = await item(v2.id, {
      category: 'finishing',
      code: 'FN-01',
      description: 'Tiles',
      unit: 'ls',
      quantity: '1',
      rate: '1000000',
    });
    v2 = planOf(
      await admin.post(`/group-housing/plan-versions/${v2.id}/budget`, {
        version: v2.version,
        lines: [{ category: 'structure', contingencyPct: '12' }],
      }),
    );
    expect(v2.computedTotal).toBe('50000000.00');
    expect(v2.diff?.lines.map((l) => `${l.code}:${l.kind}`).sort()).toEqual([
      'FN-01:added',
      'LF-01:changed',
    ]);
    expect(v2.items.find((i) => i.code === 'LF-01')!.change).toBe('changed');
    v2 = planOf(
      await admin.patch(`/group-housing/plan-versions/${v2.id}`, {
        version: v2.version,
        budgetTotal: '50000000.00',
      }),
    );
    v2 = planOf(
      await admin.post(`/group-housing/plan-versions/${v2.id}/submit`, { version: v2.version }),
    );
    v2 = planOf(
      await admin.post(`/group-housing/plan-versions/${v2.id}/approve`, { version: v2.version }),
    );
    expect(v2.status).toBe('approved');
    const old = planOf(await admin.get(`/group-housing/plan-versions/${v1.id}`));
    expect(old).toMatchObject({ status: 'superseded', computedTotal: '46800000.00' });
    const overview = ok<{ approved: { id: string }; versions: unknown[] }>(
      await admin.get(`/group-housing/projects/${projectId}/planning`),
    );
    expect(overview.approved.id).toBe(v2.id);
    expect(overview.versions).toHaveLength(2);
  });

  it('a rejected version needs a comment and frees the project for a new one', async () => {
    let v3 = planOf(
      await admin.post(`/group-housing/projects/${projectId}/plan-versions`, {
        changeReason: 'Try',
      }),
      201,
    );
    v3 = planOf(
      await admin.post(`/group-housing/plan-versions/${v3.id}/submit`, { version: v3.version }),
    );
    const noComment = await admin.post(`/group-housing/plan-versions/${v3.id}/reject`, {
      version: v3.version,
    });
    expect(noComment.status).toBe(400);
    v3 = planOf(
      await admin.post(`/group-housing/plan-versions/${v3.id}/reject`, {
        version: v3.version,
        comment: 'Not now',
      }),
    );
    expect(v3.status).toBe('rejected');
  });

  it('AC: 5,00,00,000 over 36 months by units sums exactly (nearest 100, remainder last)', async () => {
    const body = {
      startMonth: THIS_MONTH,
      tenureMonths: 36,
      method: 'equal_per_unit',
      fundsHeld: '0',
    };
    const pv = ok<{
      fundingTotal: string;
      sum: string;
      members: { share: string; monthly: string; last: string }[];
      months: unknown[];
    }>(await admin.post(`/group-housing/projects/${projectId}/installment-plan/preview`, body));
    expect(pv.fundingTotal).toBe('50000000.00');
    expect(pv.sum).toBe('50000000.00');
    expect(pv.months).toHaveLength(36);
    expect(pv.members[0]).toMatchObject({
      share: '25000000.00',
      monthly: '694400.00',
      last: '696000.00',
    });
    ok(await admin.post(`/group-housing/projects/${projectId}/installment-plan`, body), 201);
    expect(await installmentsTotal()).toBe('50000000.00');
  });

  it('AC: a revision changes future months only (paid months never change)', async () => {
    const paid = await deposit(roster[0]!, '694400');
    expect(paid.allocations).toEqual([{ month: THIS_MONTH, amount: '694400.00' }]);
    const same = await admin.post(`/group-housing/projects/${projectId}/installment-plan`, {
      startMonth: THIS_MONTH,
      tenureMonths: 36,
      method: 'equal_per_unit',
      fundsHeld: '0',
    });
    expect(ruleOf(same)).toBe('paid_months_in_range');
    const before = await world.owner.db.execute<{ id: string; amount: string; paid: string }>(
      sql`select id, amount::text, paid::text from gh_member_installments where project_id = ${projectId} and month = ${`${THIS_MONTH}-01`} and deleted_at is null order by id`,
    );
    const overview = ok<{ installmentPlan: { fundingTotal: string; startMonth: string } }>(
      await admin.post(`/group-housing/projects/${projectId}/installment-plan`, {
        startMonth: nextMonth(),
        tenureMonths: 35,
        method: 'equal_per_unit',
        fundsHeld: '0',
      }),
      201,
    );
    expect(overview.installmentPlan.startMonth).toBe(nextMonth());
    expect(overview.installmentPlan.fundingTotal).toBe('48611200.00');
    const after = await world.owner.db.execute<{ id: string; amount: string; paid: string }>(
      sql`select id, amount::text, paid::text from gh_member_installments where project_id = ${projectId} and month = ${`${THIS_MONTH}-01`} and deleted_at is null order by id`,
    );
    expect(after.rows).toEqual(before.rows);
    expect(await installmentsTotal()).toBe('50000000.00');
  });
});

describe('funding (P5b-08)', () => {
  it('deposits post in the joint account: Dr bank / Cr member deposits on the member', async () => {
    expect(await fundBalance('1111')).toBe('694400.00');
    expect(await fundBalance('2201')).toBe('-694400.00');
    const dash = ok<{
      balance: string;
      available: string;
      month: { paid: string; membersPaid: number };
      hasPlan: boolean;
      movements: { kind: string }[];
    }>(await admin.get(`/group-housing/projects/${projectId}/funding`));
    expect(dash).toMatchObject({ balance: '694400.00', available: '694400.00', hasPlan: true });
    expect(dash.month.membersPaid).toBe(1);
    expect(dash.movements[0]!.kind).toBe('deposit');
    const ledger = ok<{
      agrees: boolean;
      entries: { credit: string }[];
      summary: { paid: string };
    }>(await admin.get(`/group-housing/projects/${projectId}/ledger/${roster[0]}`));
    expect(ledger).toMatchObject({ agrees: true, summary: { paid: '694400.00' } });
    expect(ledger.entries).toHaveLength(1);
    const grid = ok<{ rows: { cells: { month: string; state: string }[] }[] }>(
      await admin.get(
        `/group-housing/projects/${projectId}/collection?year=${THIS_MONTH.slice(0, 4)}`,
      ),
    );
    const cell = (r: number) => grid.rows[r]!.cells.find((c) => c.month === THIS_MONTH)!.state;
    expect([cell(0), cell(1)]).toEqual(['paid', 'due']);
  });

  it('a cancelled deposit reverses its voucher and unpays its months', async () => {
    const d = await deposit(roster[1]!, '1000');
    const res = ok<{ deposit: { status: string; allocations: unknown[] } }>(
      await admin.post(`/group-housing/deposits/${d.id}/cancel`, { reason: 'Wrong member' }),
    );
    expect(res.deposit.status).toBe('cancelled');
    expect(await fundBalance('1111')).toBe('694400.00');
    const paid = await world.owner.db.execute<{ p: string }>(
      sql`select coalesce(sum(paid), 0)::text as p from gh_member_installments where roster_id = ${roster[1]} and deleted_at is null`,
    );
    expect(paid.rows[0]!.p).toBe('0.00');
  });

  it('reconciliation balances on clean books', async () => {
    const run = ok<{ status: string; checks: { key: string; ok: boolean }[] }>(
      await admin.post(`/group-housing/projects/${projectId}/reconcile`, {}),
      201,
    );
    expect(run.status).toBe('balanced');
  });
});

describe('execution (P5b-09)', () => {
  let big: Task;

  it('AC: a task above the available balance can’t be funded; after deposits it can', async () => {
    big = await newTask('3rd floor slab', 'structure', '1000000');
    const start = await admin.post(`/group-housing/tasks/${big.task.id}/start`, {
      version: big.task.version,
    });
    expect(ruleOf(start)).toBe('task_not_funded');
    const board = ok<{ tasks: { id: string; short: string | null }[] }>(
      await admin.get(`/group-housing/projects/${projectId}/board`),
    );
    expect(board.tasks.find((t) => t.id === big.task.id)!.short).toBe('305600.00');
    const refused = await admin.post(`/group-housing/tasks/${big.task.id}/fund`, {
      version: big.task.version,
    });
    expect(refused.status).toBe(422);
    expect(ruleOf(refused)).toBe('not_enough_funds');
    await deposit(roster[1]!, '600000');
    const funded = ok<{ detail: Task; check: { available: string; after: string } }>(
      await admin.post(`/group-housing/tasks/${big.task.id}/fund`, { version: big.task.version }),
    );
    expect(funded.check).toMatchObject({ available: '1294400.00', after: '294400.00' });
    expect(funded.detail.task.status).toBe('funded');
    expect(funded.detail.checks[0]).toMatchObject({ ok: true, available: '1294400.00' });
    big = funded.detail;
  });

  it('two tasks whose sum exceeds the available money: only one is funded', async () => {
    const a = await newTask('Pump A', 'amenities', '200000');
    const b = await newTask('Pump B', 'amenities', '200000');
    const [ra, rb] = await Promise.all([
      admin.post(`/group-housing/tasks/${a.task.id}/fund`, { version: a.task.version }),
      admin.post(`/group-housing/tasks/${b.task.id}/fund`, { version: b.task.version }),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 422]);
    // Free the money again (un-fund needs a reason, no expenses).
    const funded = ra.status === 200 ? a : b;
    const back = await admin.post(`/group-housing/tasks/${funded.task.id}/unfund`, {
      version: funded.task.version + 1,
      reason: 'Later',
    });
    expect(back.status, JSON.stringify(back.body)).toBe(200);
  });

  it('AC contingency_first: overrun needs approved cover from the category contingency', async () => {
    const bank = await bankOfBook();
    big = ok<Task>(
      await admin.post(`/group-housing/tasks/${big.task.id}/start`, { version: big.task.version }),
    );
    big = ok<Task>(
      await admin.post(`/group-housing/tasks/${big.task.id}/expenses`, {
        date: TODAY,
        amount: '1000000',
        description: 'Slab casting',
        accountId: bank,
      }),
      201,
    );
    expect(await fundBalance('1202')).toBe('1000000.00');
    const over = await admin.post(`/group-housing/tasks/${big.task.id}/expenses`, {
      date: TODAY,
      amount: '50000',
      description: 'Extra rod',
      accountId: bank,
    });
    expect(ruleOf(over)).toBe('overrun_needs_cover');
    big = ok<Task>(
      await admin.post(`/group-housing/tasks/${big.task.id}/overrun`, {
        amount: '50000',
        reason: 'Rod price',
      }),
      201,
    );
    const cover = big.covers[0]!;
    expect(cover).toMatchObject({ status: 'pending', policy: 'contingency_first' });
    big = ok<Task>(
      await admin.post(`/group-housing/overruns/${cover.id}/approve`, { version: cover.version }),
    );
    expect(big.task.covered).toBe('50000.00');
    expect(big.covers[0]!.result).toContain('contingency structure');
    big = ok<Task>(
      await admin.post(`/group-housing/tasks/${big.task.id}/expenses`, {
        date: TODAY,
        amount: '50000',
        description: 'Extra rod',
        accountId: bank,
      }),
      201,
    );
    expect(await fundBalance('1202')).toBe('1050000.00');
    const board = ok<{ spend: { category: string; contingencyUsed: string; actual: string }[] }>(
      await admin.get(`/group-housing/projects/${projectId}/board`),
    );
    expect(board.spend.find((s) => s.category === 'structure')).toMatchObject({
      contingencyUsed: '50000.00',
      actual: '1050000.00',
    });
  });

  let small: Task;
  async function overrun(amount: string) {
    small = ok<Task>(
      await admin.post(`/group-housing/tasks/${small.task.id}/overrun`, { amount, reason: 'More' }),
      201,
    );
    const cover = small.covers.find((c) => c.status === 'pending')!;
    small = ok<Task>(
      await admin.post(`/group-housing/overruns/${cover.id}/approve`, { version: cover.version }),
    );
    return small.covers.find((c) => c.id === cover.id)!;
  }

  it('AC member_call: an extra installment next month split by units', async () => {
    await setPolicy('member_call');
    small = await newTask('Lift pit', 'lift', '10000');
    small = ok<{ detail: Task }>(
      await admin.post(`/group-housing/tasks/${small.task.id}/fund`, {
        version: small.task.version,
      }),
    ).detail;
    const cover = await overrun('4000');
    expect(cover.policy).toBe('member_call');
    const calls = await world.owner.db.execute<{ amount: string; month: string }>(
      sql`select amount::text, to_char(month, 'YYYY-MM') as month from gh_member_installments where kind = 'overrun_call' and project_id = ${projectId} order by amount desc`,
    );
    expect(calls.rows.map((r) => r.amount)).toEqual(['2000.00', '1000.00', '1000.00']);
    expect(new Set(calls.rows.map((r) => r.month))).toEqual(new Set([nextMonth()]));
  });

  it('AC company_cover: an inter-book transfer from the company (5106 / bank ↔ bank / 3101)', async () => {
    await setPolicy('company_cover');
    const before = await fundBalance('1111');
    const cover = await overrun('3000');
    expect(cover.result).toContain('transfer');
    expect(await fundBalance('5106', world.companyId)).toBe('3000.00');
    expect(await fundBalance('3101')).toBe('-3000.00');
    expect(Number(await fundBalance('1111')) - Number(before)).toBe(3000);
    expect(small.task.covered).toBe('7000.00');
  });

  it('AC block: no cover, no spending above plan', async () => {
    await setPolicy('block');
    const refused = await admin.post(`/group-housing/tasks/${small.task.id}/overrun`, {
      amount: '100',
      reason: 'More',
    });
    expect(ruleOf(refused)).toBe('overrun_blocked');
    const bank = await bankOfBook();
    small = ok<Task>(
      await admin.post(`/group-housing/tasks/${small.task.id}/expenses`, {
        date: TODAY,
        amount: '17000',
        description: 'Pit',
        accountId: bank,
      }),
      201,
    );
    const over = await admin.post(`/group-housing/tasks/${small.task.id}/expenses`, {
      date: TODAY,
      amount: '1',
      description: 'More',
      accountId: bank,
    });
    expect(ruleOf(over)).toBe('overrun_blocked');
  });
});

describe('reconciliation mismatches (P5b-08 AC)', () => {
  it('detects a deposit without a voucher and a voucher without a deposit', async () => {
    const extra = await deposit(roster[2]!, '5000');
    // The deposit record of a posted voucher disappears; a deposit appears without a voucher.
    await world.owner.db.execute(
      sql`update gh_member_deposits set deleted_at = now() where id = ${extra.id}`,
    );
    await world.owner.db.execute(sql`
      insert into gh_member_deposits (id, tenant_id, company_id, project_id, fund_book_id, roster_id, member_id, party_id, doc_no, deposit_date, amount, mode, account_id)
      select ${newId()}, tenant_id, company_id, project_id, fund_book_id, roster_id, member_id, party_id, 'DP-SEEDED', deposit_date, 35000, mode, account_id
      from gh_member_deposits where id = ${extra.id}`);
    const run = ok<{
      status: string;
      checks: {
        key: string;
        ok: boolean;
        items: { kind: string; ref: string; amount: string }[];
      }[];
    }>(await admin.post(`/group-housing/projects/${projectId}/reconcile`, {}), 201);
    expect(run.status).toBe('difference');
    const c = run.checks.find((x) => x.key === 'c')!;
    expect(c.ok).toBe(false);
    expect(c.items.map((i) => i.kind).sort()).toEqual([
      'deposit_without_voucher',
      'voucher_without_deposit',
    ]);
    expect(c.items.find((i) => i.kind === 'deposit_without_voucher')!.ref).toBe('DP-SEEDED');
    const dash = ok<{ reconciliation: { status: string } }>(
      await admin.get(`/group-housing/projects/${projectId}/funding`),
    );
    expect(dash.reconciliation.status).toBe('difference');
  });
});
