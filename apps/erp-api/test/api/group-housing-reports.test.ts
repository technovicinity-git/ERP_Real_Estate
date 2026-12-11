// Group housing P5b-13 (08-MODULES/group-housing.md §12, §16):
//   - the report index lists every group-housing report with what it covers; the reports run from
//     their views with the figures of the joint account (collections, member statement,
//     defaulters & aging, collection status, fund statement with a running balance, pipeline,
//     needs attention); required parameters are enforced;
//   - the company dashboard `gh.company_home` shows its widgets;
//   - the deposit register is read-only and its money receipt prints EN/BN;
//   - the default automations' events: a new defaulter (once), a reconciliation difference
//     (once while it stays), a task funded, and the funding look-ahead for a task soon due that
//     the joint account can't fund (once).
import { todayIn } from '@nexus/contracts';
import type { EventEnvelope } from '@nexus/core-events';
import { NumberingService } from '@nexus/core-numbering';
import { newId, outboxEvents, type RepoContext } from '@nexus/db';
import { ActionRunner, AutomationContextRegistry, AutomationEngine } from '@nexus/engine';
import { AccountingService, FundBookService } from '@nexus/module-accounting';
import { coreAdminPublic } from '@nexus/module-core-admin';
import {
  ExecutionService,
  GroupHousingNoticeService,
  GroupHousingService,
  PlanningService,
  ProjectFunds,
} from '@nexus/module-group-housing';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
const TODAY = todayIn();
const THIS_MONTH = TODAY.slice(0, 7);
const month = (offset: number) => {
  const [y, m] = THIS_MONTH.split('-').map(Number) as [number, number];
  const k = y * 12 + (m - 1) + offset;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}-01`;
};

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;
const run = async (key: string, params: Record<string, unknown> = {}) =>
  ok<{ rows: Record<string, unknown>[] }>(
    await admin.post(`/reports/${key}/run`, { format: 'json', params }),
  ).rows;
async function events(type: string, aggregateId?: string) {
  const res = await world.owner.db.execute<{ payload: Record<string, unknown> }>(sql`
    select payload from outbox_events where event_type = ${type}
      ${aggregateId ? sql`and aggregate_id = ${aggregateId}` : sql``}
     order by created_at`);
  return res.rows.map((r) => r.payload);
}

let projectId: string;
let rahim: { id: string; memberNo: string; roster: string };
let karim: { id: string; memberNo: string; roster: string };
let depositId: string;
let depositNo: string;

let phone = 700000;
async function member(name: string) {
  phone += 1;
  return ok<{ member: { id: string; memberNo: string } }>(
    await admin.post('/group-housing/members', { name, phone: `01711-${phone}` }),
    201,
  ).member;
}
async function onRoster(memberId: string, units: number) {
  const id = newId();
  await world.owner.db.execute(sql`
    insert into gh_roster (id, tenant_id, company_id, project_id, member_id, units_count, joined_on, status, display_name)
    values (${id}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${memberId}, ${units}, ${TODAY}, 'active', ${`R-${id.slice(0, 4)}`})`);
  return id;
}
async function installments(rosterId: string, months: number[], amount: string) {
  for (const m of months)
    await world.owner.db.execute(sql`
      insert into gh_member_installments (id, tenant_id, company_id, project_id, roster_id, kind, month, amount)
      values (${newId()}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${rosterId}, 'plan', ${month(m)}, ${amount})`);
}
async function bank() {
  const o = ok<{ accounts: { id: string; code: string }[] }>(
    await admin.get(`/group-housing/projects/${projectId}/deposits/options`),
  );
  return o.accounts.find((a) => a.code === '1111')!.id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.181';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  // The admin also holds the keys the notices go to through an ordinary role (super-admins
  // get no notices).
  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'gh_office', name: { en: 'Office' } }),
    201,
  );
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: ['gh.replacement.approve', 'gh.reconcile.run', 'gh.task.fund'].map((key) => ({
        key,
        scope: 'company',
      })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.adminId}/roles`, { roleId: role.id, companyId: null }));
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
  const p = ok<{ project: { id: string } }>(
    await admin.post('/group-housing/projects', {
      code: 'RPT',
      name: 'Report project',
      landIds: [],
    }),
    201,
  );
  projectId = p.project.id;
  // A fresh session sees the new joint account among the user's books.
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const r = await member('Rahim Uddin');
  const k = await member('Karim Mia');
  rahim = { ...r, roster: await onRoster(r.id, 2) };
  karim = { ...k, roster: await onRoster(k.id, 1) };
  for (const roster of [rahim.roster, karim.roster])
    await installments(roster, [-2, -1, 0, 1], '10000');
  const dep = ok<{ deposit: { id: string; docNo: string } }>(
    await admin.post(`/group-housing/projects/${projectId}/deposits`, {
      rosterId: karim.roster,
      date: TODAY,
      amount: '30000',
      mode: 'bank_transfer',
      accountId: await bank(),
    }),
    201,
  ).deposit;
  depositId = dep.id;
  depositNo = dep.docNo;
});

afterAll(async () => {
  await world?.close();
});

describe('report index (P5b-13)', () => {
  it('lists every group-housing report with what its figures cover', async () => {
    const list = ok<{
      items: { key: string; category: string; description: { en: string } | null }[];
    }>(await admin.get('/reports'));
    const gh = list.items.filter((r) => r.category === 'group_housing');
    expect(gh.map((r) => r.key).sort()).toEqual(
      [
        'gh.allocation_register',
        'gh.budget_vs_actual',
        'gh.collection_status',
        'gh.collections',
        'gh.defaulters',
        'gh.fund_statement',
        'gh.land_sales',
        'gh.member_statement',
        'gh.needs_attention',
        'gh.pipeline',
        'gh.progress',
        'gh.reconciliation',
        'gh.settlement_register',
        'gh.unassigned',
      ].sort(),
    );
    expect(gh.every((r) => (r.description?.en.length ?? 0) > 20)).toBe(true);
    const sales = gh.find((r) => r.key === 'gh.land_sales')!;
    expect(sales.description!.en).toContain('Earnings method: on sale');
  });

  it('every report runs from its view', async () => {
    for (const key of [
      'gh.allocation_register',
      'gh.budget_vs_actual',
      'gh.collection_status',
      'gh.collections',
      'gh.defaulters',
      'gh.land_sales',
      'gh.needs_attention',
      'gh.pipeline',
      'gh.progress',
      'gh.reconciliation',
      'gh.settlement_register',
      'gh.unassigned',
    ])
      await run(key);
  });
});

describe('figures of the joint account (P5b-13)', () => {
  it('collections over time: the deposit in this month, in the joint-account column', async () => {
    const rows = await run('gh.collections', { from: month(-12), to: TODAY });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      entry_month: THIS_MONTH,
      joint_amount: '30000.00',
      company_amount: '0.00',
      amount: '30000.00',
    });
  });

  it('member statement: installments due and the deposit; the member is required', async () => {
    const rows = await run('gh.member_statement', { member: karim.memberNo });
    expect(rows.filter((r) => r['entry_kind'] === 'installment')).toHaveLength(4);
    expect(rows.find((r) => r['entry_kind'] === 'deposit')).toMatchObject({
      particulars: depositNo,
      credit: '30000.00',
    });
    const missing = await admin.post('/reports/gh.member_statement/run', {
      format: 'json',
      params: {},
    });
    expect(missing.status).toBe(400);
  });

  it('defaulters & aging: the unpaid member, by age', async () => {
    const rows = await run('gh.defaulters');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ member_no: rahim.memberNo, overdue: '20000.00' });
    const r = rows[0]!;
    const buckets = ['d0_30', 'd31_60', 'd61_90', 'd90_plus'].reduce((a, k) => a + Number(r[k]), 0);
    expect(buckets).toBe(20000);
  });

  it('collection status of this month: due, paid, still due and received', async () => {
    const rows = await run('gh.collection_status', { from: month(0), to: TODAY });
    expect(rows[0]).toMatchObject({
      project_name: 'Report project',
      due_amount: '20000.00',
      paid_amount: '10000.00',
      still_due: '10000.00',
      collected: '30000.00',
    });
  });

  it('joint account statement: the deposit and the running balance; the project is required', async () => {
    const rows = await run('gh.fund_statement', { project: projectId });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ money_in: '30000.00', balance: '30000.00' });
    const missing = await admin.post('/reports/gh.fund_statement/run', {
      format: 'json',
      params: {},
    });
    expect(missing.status).toBe(400);
  });
});

describe('pipeline, needs attention and the company dashboard (P5b-13)', () => {
  it('the new project is in planning; the overdue member needs attention', async () => {
    const [pipeline] = await run('gh.pipeline');
    expect(pipeline).toMatchObject({ projects: '1', construction: '0', closed: '0' });
    const attention = await run('gh.needs_attention');
    expect(attention.find((r) => r['project_name'] === 'Report project')).toMatchObject({
      overdue_members: '1',
      reconciliation_differences: '0',
    });
  });

  it('the dashboard shows pipeline, collection and attention tiles', async () => {
    const d = ok<{
      widgets: { key: string; value: string | null; error: unknown }[];
    }>(await admin.get('/dashboards/gh.company_home'));
    const by = new Map(d.widgets.map((w) => [w.key, w]));
    expect(d.widgets.every((w) => w.error === null)).toBe(true);
    expect(by.get('projects')?.value).toBe('1');
    expect(by.get('overdue_members')?.value).toBe('1');
    expect(Number(by.get('received')?.value)).toBe(30000);
    expect(by.has('top_overdue')).toBe(true);
  });
});

describe('the deposit register and receipt (P5b-13)', () => {
  it('is read-only: deposits are made on the joint account screen', async () => {
    ok(await admin.get(`/e/group_housing.deposit/${depositId}`));
    const created = await admin.post('/e/group_housing.deposit', {});
    expect(created.status).toBe(422);
    expect(ruleOf(created)).toBe('use_funding_screen');
  });

  it('prints the money receipt in Bangla with the amount in words', async () => {
    const res = await admin.get(
      `/print/gh_deposit_receipt/group_housing.deposit/${depositId}/preview?locale=bn`,
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const html = String(res.text ?? res.body);
    expect(html).toContain('কিস্তির মানি রিসিট');
    expect(html).toContain(depositNo);
  });
});

describe('events of the default automations (P5b-13)', () => {
  it('a new defaulter is announced once, to the replacement approvers', async () => {
    ok(await admin.get(`/group-housing/projects/${projectId}/defaulters`));
    ok(await admin.get(`/group-housing/projects/${projectId}/defaulters`));
    const flagged = await events('group_housing.defaulter.flagged', rahim.roster);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]).toMatchObject({
      memberNo: rahim.memberNo,
      memberName: 'Rahim Uddin',
      overdueAmount: '20000.00',
      overdueMonths: 2,
      projectName: 'Report project',
    });
    expect(Array.isArray(flagged[0]!['notifyUserIds'])).toBe(true);
  });

  it('a reconciliation difference is announced once while it stays', async () => {
    await world.owner.db.execute(sql`
      insert into gh_member_deposits (id, tenant_id, company_id, project_id, fund_book_id, roster_id, member_id, party_id, doc_no, deposit_date, amount, mode, account_id)
      select ${newId()}, d.tenant_id, d.company_id, d.project_id, d.fund_book_id, d.roster_id, d.member_id, d.party_id, 'DP-LOOSE', d.deposit_date, 500, 'cash', d.account_id
        from gh_member_deposits d where d.id = ${depositId}`);
    for (let i = 0; i < 2; i++) {
      const result = ok<{ status: string }>(
        await admin.post(`/group-housing/projects/${projectId}/reconcile`, {}),
        201,
      );
      expect(result.status).toBe('difference');
    }
    const diff = await events('group_housing.reconciliation.difference', projectId);
    expect(diff).toHaveLength(1);
    expect(diff[0]).toMatchObject({ projectName: 'Report project' });
    expect(Number(diff[0]!['items'])).toBeGreaterThan(0);
    const [latest] = await run('gh.reconciliation', { project: projectId });
    expect(latest).toMatchObject({ status: 'difference' });
    const attention = await run('gh.needs_attention');
    expect(attention.find((r) => r['project_name'] === 'Report project')).toMatchObject({
      reconciliation_differences: '1',
    });
  });

  it('a funded task is announced to the project manager', async () => {
    const task = ok<{ task: { id: string; version: number } }>(
      await admin.post(`/group-housing/projects/${projectId}/tasks`, {
        name: 'Soil test',
        category: 'piling',
        plannedStart: TODAY,
        plannedEnd: TODAY,
        plannedCost: '5000',
      }),
      201,
    ).task;
    ok(await admin.post(`/group-housing/tasks/${task.id}/fund`, { version: task.version }));
    const funded = (await events('group_housing.task.funded', projectId)).filter(
      (e) => e['taskId'] === task.id,
    );
    expect(funded).toHaveLength(1);
    expect(funded[0]).toMatchObject({ taskName: 'Soil test', amount: '5000.00' });
  });

  it('look-ahead: a task due within a week the joint account cannot fund is announced once', async () => {
    const task = ok<{ task: { id: string } }>(
      await admin.post(`/group-housing/projects/${projectId}/tasks`, {
        name: 'Piling, block A',
        category: 'piling',
        plannedStart: TODAY,
        plannedEnd: TODAY,
        plannedCost: '900000',
      }),
      201,
    ).task;
    const numbering = new NumberingService({ prefixOf: () => undefined });
    const accounting = new AccountingService({
      numbering,
      mappingKeys: () => [],
      documentTypes: () => [],
    });
    const gh = new GroupHousingService({ parties: coreAdminPublic, numbering });
    const funds = new ProjectFunds({
      accounting,
      fundBooks: new FundBookService(accounting, numbering),
    });
    const execution = new ExecutionService(gh, funds, new PlanningService(gh, funds));
    const lookAhead = () =>
      world.owner.db.transaction((tx) => {
        const repo: RepoContext = {
          tx,
          tenantId: world.tenantId,
          companyId: world.companyId,
          companyIds: [world.companyId],
          userId: null,
        };
        return execution.lookAheadAll(repo);
      });
    expect(await lookAhead()).toEqual([{ project: 'RPT', blocked: 1, told: 1 }]);
    expect(await lookAhead()).toEqual([{ project: 'RPT', blocked: 1, told: 0 }]);
    const blocked = (await events('group_housing.task.blocked', projectId)).filter(
      (e) => e['taskId'] === task.id,
    );
    expect(blocked).toHaveLength(1);
    expect(blocked[0]).toMatchObject({ taskName: 'Piling, block A', amount: '900000.00' });
    const attention = await run('gh.needs_attention');
    expect(attention.find((r) => r['project_name'] === 'Report project')).toMatchObject({
      tasks_blocked: '1',
    });
  });
});

describe('the default automations deliver (P5b-13)', () => {
  let engine: AutomationEngine;
  /** 10:00 in Dhaka on a date (04:00 UTC), when the reminder automations run. */
  const atTen = (date: string) => new Date(`${date}T04:00:00Z`);

  beforeAll(() => {
    // The worker's engine with the module's facts (as erp-worker wires it).
    const context = new AutomationContextRegistry();
    for (const [entity, provider] of Object.entries(
      new GroupHousingNoticeService().automationContext(),
    ))
      context.register(entity, (repo, id) => provider(repo, id));
    engine = new AutomationEngine({
      db: world.app.db,
      metadata: built.metadata,
      context,
      settings: (tenantId) => built.settings.values(tenantId),
      runner: new ActionRunner({
        messaging: built.messaging.messaging,
        notifications: built.messaging.notifications,
      }),
      now: () => atTen(TODAY),
    });
  });

  /** Delivers waiting outbox events of these types to the engine (as the worker does). */
  async function deliver(types: string[]) {
    const waiting = await world.owner.db
      .select()
      .from(outboxEvents)
      .where(and(inArray(outboxEvents.eventType, types), isNull(outboxEvents.publishedAt)))
      .orderBy(asc(outboxEvents.createdAt));
    for (const e of waiting) {
      await world.owner.db
        .update(outboxEvents)
        .set({ publishedAt: new Date() })
        .where(eq(outboxEvents.id, e.id));
      const envelope: EventEnvelope = {
        id: e.id,
        type: e.eventType,
        tenantId: e.tenantId,
        companyId: e.companyId,
        aggregate: e.aggregate,
        aggregateId: e.aggregateId,
        actorId: e.actorId,
        requestId: e.requestId,
        occurredAt: e.createdAt.toISOString(),
      };
      await engine.onEvent(e.eventType, e.payload, envelope);
    }
  }
  /** In-app notices made from a message template. */
  async function notices(kind: string) {
    const r = await world.owner.db.execute<{ user_id: string; title: { en: string } }>(
      sql`select user_id, title from notifications where kind = ${kind} order by created_at`,
    );
    return r.rows;
  }
  async function sms(template: string) {
    const r = await world.owner.db.execute<{ to_addr: string; body: string }>(
      sql`select to_addr, body from message_log where template_key = ${template} order by created_at`,
    );
    return r.rows;
  }

  it('office notices go in-app to the holders of the key, with the event’s own values', async () => {
    await deliver([
      'group_housing.defaulter.flagged',
      'group_housing.reconciliation.difference',
      'group_housing.task.funded',
      'group_housing.task.blocked',
    ]);
    const defaulter = await notices('gh.defaulter_flagged');
    expect(defaulter.map((n) => n.user_id)).toEqual([world.adminId]);
    expect(defaulter[0]!.title.en).toBe('Defaulter: Rahim Uddin (Report project)');
    expect((await notices('gh.reconciliation_difference'))[0]!.title.en).toBe(
      'Reconciliation difference: Report project',
    );
    expect((await notices('gh.task_funded'))[0]!.title.en).toBe(
      'Funded: Soil test (Report project)',
    );
    expect((await notices('gh.task_blocked'))[0]!.title.en).toBe(
      'Not enough funds: Piling, block A (Report project)',
    );
  });

  it('the weekly overdue SMS reaches the member who owes', async () => {
    // The next Saturday (the automation's day).
    const d = new Date(`${TODAY}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7));
    await engine.runScheduled(world.tenantId, atTen(d.toISOString().slice(0, 10)));
    const sent = await sms('gh.overdue_reminder');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toContain('Rahim Uddin');
    expect(sent[0]!.body).toContain('Report project');
  });

  it('the reminder goes N days before the installment is due (the client’s setting)', async () => {
    // Rahim's next installment is this month's, due on its last day.
    const [y, m] = THIS_MONTH.split('-').map(Number) as [number, number];
    const due = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    const days = Math.round((Date.parse(due) - Date.parse(TODAY)) / 86_400_000);
    if (days < 1 || days > 25) return; // the setting's range; nothing to check on these days
    ok(await admin.put('/admin/settings/group_housing.reminder_days_before', { value: days }));
    await engine.runScheduled(world.tenantId, atTen(TODAY));
    const sent = await sms('gh.installment_reminder');
    expect(sent.map((r) => r.body).some((b) => b.includes('Rahim Uddin'))).toBe(true);
  });
});
