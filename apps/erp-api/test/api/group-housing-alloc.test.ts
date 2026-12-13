// Group housing P5b-10 / P5b-11 (08-MODULES/group-housing.md §9, §10, §18):
//   - defaults: a member with overdue months at the project's rule is a defaulter;
//   - replacement: AC future installments move to the incoming member (paid months stay);
//     refund and forfeiture post in the fund book; direct payment nets the refund; the
//     reconciliation still balances; the checklist completes the replacement;
//   - lottery: AC entitlement mismatch blocks the commit; same seed → same result; the
//     committed hash matches the revealed seed and a tampered seed fails; re-draw keeps the
//     earlier result; allocations both ways;
//   - closure: AC blocked with a balance or an open handover, then closes the project and book.
import { createHash } from 'node:crypto';

import { todayIn } from '@nexus/contracts';
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

let world: AuthWorld;
let admin: Browser;
const TODAY = todayIn();
const THIS_MONTH = TODAY.slice(0, 7);
const month = (offset: number) => {
  const [y, m] = THIS_MONTH.split('-').map(Number) as [number, number];
  const k = y * 12 + (m - 1) + offset;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}-01`;
};

const ruleOf = (res: { body: unknown }) => (res.body as { error: { rule?: string } }).error.rule;
const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};

interface Project {
  id: string;
  bookId: string;
}
async function newProject(code: string): Promise<Project> {
  const p = ok<{ project: { id: string; fundBook: { id: string } } }>(
    await admin.post('/group-housing/projects', { code, name: `${code} project`, landIds: [] }),
    201,
  );
  // A fresh session sees the new joint account among the user's books.
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  return { id: p.project.id, bookId: p.project.fundBook.id };
}
let phone = 600000;
async function member(name: string) {
  phone += 1;
  return ok<{ member: { id: string; memberNo: string } }>(
    await admin.post('/group-housing/members', { name, phone: `01711-${phone}` }),
    201,
  ).member;
}
async function onRoster(
  projectId: string,
  memberId: string,
  units: number,
  entitlement: string | null,
) {
  const id = newId();
  await world.owner.db.execute(sql`
    insert into gh_roster (id, tenant_id, company_id, project_id, member_id, units_count, entitlement, joined_on, status, display_name)
    values (${id}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${memberId}, ${units}, ${entitlement}, ${TODAY}, 'active', ${`R-${units}`})`);
  return id;
}
async function installments(projectId: string, rosterId: string, months: number[], amount: string) {
  for (const m of months)
    await world.owner.db.execute(sql`
      insert into gh_member_installments (id, tenant_id, company_id, project_id, roster_id, kind, month, amount)
      values (${newId()}, ${world.tenantId}, ${world.companyId}, ${projectId}, ${rosterId}, 'plan', ${month(m)}, ${amount})`);
}
async function bank(projectId: string) {
  const o = ok<{ accounts: { id: string; code: string }[] }>(
    await admin.get(`/group-housing/projects/${projectId}/deposits/options`),
  );
  return o.accounts.find((a) => a.code === '1111')!.id;
}
async function deposit(projectId: string, rosterId: string, amount: string) {
  return ok<{ deposit: { id: string } }>(
    await admin.post(`/group-housing/projects/${projectId}/deposits`, {
      rosterId,
      date: TODAY,
      amount,
      mode: 'bank_transfer',
      accountId: await bank(projectId),
    }),
    201,
  ).deposit;
}
async function balance(companyId: string, code: string) {
  const rows = await world.owner.db.execute<{ b: string }>(
    sql`select coalesce(sum(e.debit - e.credit), 0)::numeric(18,2)::text as b
        from acc_ledger_entries e join acc_accounts a on a.id = e.account_id
        where e.company_id = ${companyId} and a.code = ${code}`,
  );
  return rows.rows[0]!.b;
}
async function requirement(projectId: string, extra: Record<string, unknown>) {
  ok(
    await admin.post('/e/group_housing.project_requirement', { project_id: projectId, ...extra }),
    201,
  );
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.171';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  expect((await admin.post('/accounting/setup', { template: 'real_estate_bd' })).status).toBe(200);
  for (const [key, docType, format] of [
    ['mem', 'gh.member', '{PREFIX}-{#####}'],
    ['dp', 'gh.deposit', 'DP-{#####}'],
    ['rp', 'gh.replacement', 'RP-{#####}'],
    ['ld', 'gh.lottery', 'LD-{####}'],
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
});

afterAll(async () => {
  await world?.close();
});

interface Replacement {
  id: string;
  version: number;
  status: string;
  figures: Record<string, unknown> & { refunds: { amount: string }[] };
  settlement: { status: string; refunds: { id: string; paidOn: string | null }[] } | null;
  checklist: { item: string; doneOn: string | null }[];
}

describe('defaults and replacement (P5b-10)', () => {
  let p: Project;
  let rahim: string;
  let karim: string;
  let shirin: { id: string; memberNo: string };
  let rep: Replacement;

  it('a member two months overdue is a defaulter (project rule)', async () => {
    p = await newProject('RPL');
    await requirement(p.id, { admin_fee: '500' });
    const r = await member('Rahim Uddin');
    const k = await member('Karim Mia');
    shirin = await member('Shirin Sultana');
    rahim = await onRoster(p.id, r.id, 2, '3B');
    karim = await onRoster(p.id, k.id, 1, '3B');
    for (const roster of [rahim, karim])
      await installments(p.id, roster, [-3, -2, -1, 0, 1, 2], '10000');
    await deposit(p.id, rahim, '10000');
    await deposit(p.id, karim, '30000');
    const board = ok<{
      defaulters: {
        rosterId: string;
        status: string;
        overdueMonths: number;
        overdueAmount: string;
      }[];
    }>(await admin.get(`/group-housing/projects/${p.id}/defaulters`));
    expect(board.defaulters.find((d) => d.rosterId === rahim)).toMatchObject({
      status: 'defaulter',
      overdueMonths: 2,
      overdueAmount: '20000.00',
    });
    expect(board.defaulters.find((d) => d.rosterId === karim)).toBeUndefined();
  });

  it('the settlement preview: forfeiture 10% + admin fee, dues and future months move', async () => {
    const pv = ok<{ figures: Record<string, unknown> }>(
      await admin.post(`/group-housing/projects/${p.id}/replacements/preview`, {
        outgoingRosterId: rahim,
        incomingMemberId: shirin.id,
        effectiveOn: TODAY,
      }),
    );
    expect(pv.figures).toMatchObject({
      paidIn: '10000.00',
      forfeiture: '1000.00',
      adminFee: '500.00',
      refundOwed: '8500.00',
      directPayment: '0.00',
      duesTransferred: '20000.00',
      futureAmount: '30000.00',
      futureMonths: 3,
      incomingPays: '30000.00',
    });
    // Not before the last month the outgoing member paid.
    const early = await admin.post(`/group-housing/projects/${p.id}/replacements/preview`, {
      outgoingRosterId: rahim,
      incomingMemberId: shirin.id,
      effectiveOn: month(-4),
    });
    expect(early.status).toBe(400);
  });

  it('AC: approval posts the settlement and moves future installments to the incoming member', async () => {
    rep = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/projects/${p.id}/replacements`, {
        outgoingRosterId: rahim,
        incomingMemberId: shirin.id,
        effectiveOn: TODAY,
        refundCount: 2,
      }),
      201,
    ).replacement;
    expect(rep.status).toBe('draft');
    const again = await admin.post(`/group-housing/projects/${p.id}/replacements`, {
      outgoingRosterId: rahim,
      incomingMemberId: shirin.id,
      effectiveOn: TODAY,
    });
    expect(ruleOf(again)).toBe('replacement_open');
    rep = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/replacements/${rep.id}/submit`, { version: rep.version }),
    ).replacement;
    rep = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/replacements/${rep.id}/approve`, { version: rep.version }),
    ).replacement;
    expect(rep.status).toBe('approved');
    // Paid month stays with Rahim; everything open moved to Shirin, plus the takeover.
    const rows = await world.owner.db.execute<{
      who: string;
      month: string;
      amount: string;
      paid: string;
      kind: string;
    }>(sql`
      select case when r.member_id = ${shirin.id} then 'in' else 'out' end as who, to_char(i.month, 'YYYY-MM') as month,
        i.amount::text, i.paid::text, i.kind
      from gh_member_installments i join gh_roster r on r.id = i.roster_id
      where i.project_id = ${p.id} and r.id in (${rahim}, (select id from gh_roster where member_id = ${shirin.id} and project_id = ${p.id}))
        and i.deleted_at is null order by who, i.month, i.kind`);
    const out = rows.rows.filter((r) => r.who === 'out');
    const incoming = rows.rows.filter((r) => r.who === 'in');
    expect(out.filter((r) => Number(r.amount) > 0)).toEqual([
      {
        who: 'out',
        month: month(-3).slice(0, 7),
        amount: '10000.00',
        paid: '10000.00',
        kind: 'plan',
      },
    ]);
    expect(incoming.filter((r) => r.kind === 'plan').map((r) => r.month)).toEqual(
      [-2, -1, 0, 1, 2].map((m) => month(m).slice(0, 7)),
    );
    expect(incoming.find((r) => r.kind === 'takeover')).toMatchObject({
      amount: '10000.00',
      paid: '0.00',
    });
    // Fund book: Dr member deposits 10,000 / Cr refund payable 8,500 / Cr forfeiture 1,500.
    expect(await balance(p.bookId, '2102')).toBe('-8500.00');
    expect(await balance(p.bookId, '4101')).toBe('-1500.00');
    const roster = await world.owner.db.execute<{ status: string; units: number }>(
      sql`select status, units_count as units from gh_roster where id = ${rahim}`,
    );
    expect(roster.rows[0]).toEqual({ status: 'replaced', units: 0 });
    expect(rep.settlement?.refunds).toHaveLength(2);
  });

  it('refunds are paid from the joint account; the reconciliation still balances', async () => {
    const accountId = await bank(p.id);
    for (const r of rep.settlement!.refunds)
      rep = ok<{ replacement: Replacement }>(
        await admin.post(`/group-housing/replacements/${rep.id}/refunds`, {
          refundId: r.id,
          date: TODAY,
          accountId,
        }),
      ).replacement;
    expect(rep.settlement?.status).toBe('settled');
    expect(await balance(p.bookId, '2102')).toBe('0.00');
    expect(await balance(p.bookId, '1111')).toBe('31500.00');
    const run = ok<{ status: string; checks: { key: string; ok: boolean; difference: string }[] }>(
      await admin.post(`/group-housing/projects/${p.id}/reconcile`, {}),
      201,
    );
    expect(run.status, JSON.stringify(run.checks)).toBe('balanced');
  });

  it('every checklist item ticked → the replacement is settled', async () => {
    for (const item of rep.checklist.map((c) => c.item))
      rep = ok<{ replacement: Replacement }>(
        await admin.post(`/group-housing/replacements/${rep.id}/checklist`, { item, done: true }),
      ).replacement;
    expect(rep.status).toBe('settled');
  });

  it('paid directly to the outgoing member: no refund owed, credited to the incoming member', async () => {
    const naz = await member('Nazma Begum');
    const d = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/projects/${p.id}/replacements`, {
        outgoingRosterId: karim,
        incomingMemberId: naz.id,
        effectiveOn: TODAY,
        payMode: 'direct',
      }),
      201,
    ).replacement;
    expect(d.figures).toMatchObject({
      paidIn: '30000.00',
      refundOwed: '0.00',
      directPayment: '26500.00',
    });
    let r = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/replacements/${d.id}/submit`, { version: d.version }),
    ).replacement;
    r = ok<{ replacement: Replacement }>(
      await admin.post(`/group-housing/replacements/${d.id}/approve`, { version: r.version }),
    ).replacement;
    expect(r.settlement?.status).toBe('settled');
    const run = ok<{ status: string; checks: unknown[] }>(
      await admin.post(`/group-housing/projects/${p.id}/reconcile`, {}),
      201,
    );
    expect(run.status, JSON.stringify(run.checks)).toBe('balanced');
  });
});

interface Draw {
  id: string;
  version: number;
  status: string;
  seedHash: string | null;
  seed: string | null;
  verified: boolean | null;
  result: { rosterId: string; unitId: string; ticket: number }[];
}

describe('lottery, allocation and closure (P5b-11)', () => {
  let p: Project;
  const roster: string[] = [];
  let draw: Draw;
  let seats: string[];

  it('AC: an entitlement mismatch blocks the commitment', async () => {
    p = await newProject('LTY');
    const ms = [await member('A One'), await member('B Two'), await member('C Three')];
    roster.push(await onRoster(p.id, ms[0]!.id, 2, '3B'));
    roster.push(await onRoster(p.id, ms[1]!.id, 1, '3B'));
    roster.push(await onRoster(p.id, ms[2]!.id, 1, null));
    await requirement(p.id, { apartment_types: [{ type: '3B', size_sft: '1250', apartments: 4 }] });
    for (const [code, owner] of [
      ['B-1', 'developer'],
      ['B-2', 'developer'],
      ['B-3', 'developer'],
      ['B-4', 'developer'],
      ['L-1', 'landowner'],
    ] as const)
      await world.owner.db.execute(sql`
        insert into re_units (id, tenant_id, company_id, project_id, code, size_sft, ownership)
        values (${newId()}, ${world.tenantId}, ${world.companyId}, ${p.id}, ${code}, 1250, ${owner})`);
    const committee = ok<{ data: { id: string } }>(
      await admin.post('/e/group_housing.committee', {
        project_id: p.id,
        name: 'Allotment committee',
        formed_on: TODAY,
        seats: [
          { seat: 'chairman', roster_id: roster[0], from_date: TODAY },
          { seat: 'secretary', roster_id: roster[1], from_date: TODAY },
        ],
      }),
      201,
    ).data;
    ok(
      await admin.post(`/e/group_housing.committee/${committee.id}/transition`, {
        transition: 'register',
      }),
    );
    const inv = ok<{
      ready: boolean;
      rows: { type: string; apartments: number; landowner: number; entitled: number }[];
      missingEntitlement: unknown[];
      seats: { id: string }[];
    }>(await admin.get(`/group-housing/projects/${p.id}/inventory`));
    expect(inv.ready).toBe(false);
    expect(inv.rows[0]).toMatchObject({ type: '3B', apartments: 4, landowner: 1, entitled: 3 });
    expect(inv.missingEntitlement).toHaveLength(1);
    seats = inv.seats.map((s) => s.id);
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/projects/${p.id}/draws`, {}),
      201,
    ).draw;
    const blocked = await admin.post(`/group-housing/draws/${draw.id}/commit`, {
      version: draw.version,
      witnessSeatIds: seats,
    });
    expect(ruleOf(blocked)).toBe('entitlement_mismatch');
  });

  it('commit needs the witnesses; only the hash is published', async () => {
    await world.owner.db.execute(
      sql`update gh_roster set entitlement = '3B' where id = ${roster[2]}`,
    );
    const few = await admin.post(`/group-housing/draws/${draw.id}/commit`, {
      version: draw.version,
      witnessSeatIds: [seats[0]],
    });
    expect(ruleOf(few)).toBe('too_few_witnesses');
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/commit`, {
        version: draw.version,
        witnessSeatIds: seats,
      }),
    ).draw;
    expect(draw.status).toBe('committed');
    expect(draw.seedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(draw.seed).toBeNull();
    const early = await admin.post(`/group-housing/draws/${draw.id}/verify`, {});
    expect(ruleOf(early)).toBe('draw_not_revealed');
  });

  it('the draw allocates every apartment once, both ways, by entitlement', async () => {
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/run`, {
        version: draw.version,
        pool: '3B',
      }),
    ).draw;
    expect(draw.status).toBe('drawn');
    expect(draw.result).toHaveLength(4);
    expect(new Set(draw.result.map((r) => r.unitId)).size).toBe(4);
    const per = (id: string) => draw.result.filter((r) => r.rosterId === id).length;
    expect([per(roster[0]!), per(roster[1]!), per(roster[2]!)]).toEqual([2, 1, 1]);
  });

  it('AC: the revealed seed matches the hash and re-runs to the same result; a tampered seed fails', async () => {
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/reveal`, { version: draw.version }),
    ).draw;
    expect(draw.status).toBe('revealed');
    expect(draw.verified).toBe(true);
    expect(createHash('sha256').update(draw.seed!).digest('hex')).toBe(draw.seedHash);
    // The result is published (§16): one event per apartment; owing nothing → handover ready.
    const events = await world.owner.db.execute<{ event_type: string; n: number }>(sql`
      select event_type, count(*)::int as n from outbox_events
       where aggregate = 'group_housing.allocation'
         and aggregate_id in (select id::text from gh_allocations where draw_id = ${draw.id})
       group by event_type`);
    const count = (type: string) => events.rows.find((r) => r.event_type === type)?.n ?? 0;
    expect(count('group_housing.lottery.published')).toBe(4);
    expect(count('group_housing.handover.ready')).toBeGreaterThan(0);
    const v = ok<{ hashMatches: boolean; rerunMatches: boolean; allocations: number }>(
      await admin.post(`/group-housing/draws/${draw.id}/verify`, {}),
    );
    expect(v).toMatchObject({ hashMatches: true, rerunMatches: true, allocations: 4 });
    const tampered = ok<{ hashMatches: boolean; rerunMatches: boolean }>(
      await admin.post(`/group-housing/draws/${draw.id}/verify`, {
        // Always a different last character (a seed ending in 0 stayed the same 1 time in 16).
        seed: `${draw.seed!.slice(0, -1)}${draw.seed!.endsWith('0') ? '1' : '0'}`,
      }),
    );
    expect(tampered.hashMatches).toBe(false);
  });

  it('a re-draw supersedes the draw with a reason and keeps its result', async () => {
    const before = draw;
    const next = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/redraw`, {
        version: draw.version,
        reason: 'Witness absent at the reveal',
      }),
      201,
    ).draw;
    expect(next.status).toBe('prepared');
    const old = ok<{ draw: Draw & { supersededReason: string } }>(
      await admin.get(`/group-housing/draws/${before.id}`),
    ).draw;
    expect(old.status).toBe('superseded');
    expect(old.result).toHaveLength(4);
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${next.id}/commit`, {
        version: next.version,
        witnessSeatIds: seats,
      }),
    ).draw;
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/run`, { version: draw.version }),
    ).draw;
    draw = ok<{ draw: Draw }>(
      await admin.post(`/group-housing/draws/${draw.id}/reveal`, { version: draw.version }),
    ).draw;
    expect(draw.verified).toBe(true);
    const reg = ok<{ allocations: { unitCode: string; rosterId: string }[] }>(
      await admin.get(`/group-housing/projects/${p.id}/allocation`),
    );
    expect(reg.allocations).toHaveLength(4);
  });

  it('AC: closure is blocked with a balance or an open handover; then it closes', async () => {
    await installments(p.id, roster[0]!, [0], '1000');
    const dep = await deposit(p.id, roster[0]!, '1000');
    ok(
      await admin.post(`/group-housing/projects/${p.id}/closure/sign-off`, {
        note: 'Committee agrees',
      }),
    );
    let state = ok<{ canClose: boolean; checks: { key: string; ok: boolean }[] }>(
      await admin.get(`/group-housing/projects/${p.id}/closure`),
    );
    expect(
      state.checks
        .filter((c) => !c.ok)
        .map((c) => c.key)
        .sort(),
    ).toEqual(['fund_balance', 'handovers']);
    const blocked = await admin.post(`/group-housing/projects/${p.id}/closure/close`, {
      confirm: true,
    });
    expect(ruleOf(blocked)).toBe('closure_blocked');
    // The deposit cancelled (balance 0) and every apartment handed over.
    ok(
      await admin.post(`/group-housing/deposits/${dep.id}/cancel`, { reason: 'Refunded in cash' }),
    );
    const reg = ok<{ allocations: { id: string; rosterId: string; memberDue: string }[] }>(
      await admin.get(`/group-housing/projects/${p.id}/allocation`),
    );
    const owing = reg.allocations.find((a) => a.rosterId === roster[0]);
    expect(owing?.memberDue).toBe('1000.00');
    const refused = await admin.post(`/group-housing/allocations/${owing!.id}/handover`, {
      date: TODAY,
    });
    expect(ruleOf(refused)).toBe('dues_open');
    for (const a of reg.allocations)
      ok(
        await admin.post(`/group-housing/allocations/${a.id}/handover`, {
          date: TODAY,
          checklist: ['keys'],
          ...(a.rosterId === roster[0]
            ? { exception: 'Committee approved: pays with the service charge' }
            : {}),
        }),
      );
    state = ok(await admin.get(`/group-housing/projects/${p.id}/closure`));
    expect(state.canClose).toBe(true);
    const closed = ok<{ project: { status: string }; closedOn: string }>(
      await admin.post(`/group-housing/projects/${p.id}/closure/close`, { confirm: true }),
    );
    expect(closed.project.status).toBe('closed');
    const book = await world.owner.db.execute<{ closed: boolean }>(
      sql`select closed_at is not null as closed from companies where id = ${p.bookId}`,
    );
    expect(book.rows[0]!.closed).toBe(true);
  });
});
