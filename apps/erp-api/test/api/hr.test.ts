// HR P7-01, P7-02 (08-MODULES/hr-payroll.md "HR", "Leave"):
//   - org masters (departments as a tree, designations, grades, shifts); the employee numbered
//     from the EMP series with a linked party of type employee; job fields locked after
//     creation (changed by events only); a manager loop refused; sensitive fields hidden from a
//     role through field access;
//   - lifecycle events numbered HRE: submitted for approval, never approved by the requester,
//     applied on approval (promotion, increment, transfer, separation), the service record;
//     separation blocks further events;
//   - holidays from the fixed-date template, the standard leave types, accrual and balances,
//     manual adjustment with a reason; leave days skip Fridays and holidays; overlapping and
//     over-balance applications refused (pending days reserved); approval deducts, cancel
//     restores.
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

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
/** HR officer: raises events and applications; admin approves (no self-approval). */
let officer: Browser;
let actor: Browser;
const YEAR = 2026;

const ok = <T>(res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return res.body as T;
};
const ruleOf = (res: { status: number; body: unknown }) => {
  expect(res.status, JSON.stringify(res.body)).toBe(422);
  return (res.body as { error: { rule?: string } }).error.rule;
};
const detailOf = (res: { status: number; body: unknown }) =>
  (res.body as { error: { details?: { path: string; code: string }[] } }).error.details?.[0];
async function create(entity: string, body: Record<string, unknown>, as = actor): Promise<Row> {
  return ok<{ data: Row }>(await as.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string, as = admin): Promise<Row> {
  return ok<{ data: Row }>(await as.get(`/e/${entity}/${id}`)).data;
}
const transition = (entity: string, id: string, name: string, comment?: string) =>
  actor.post(`/e/${entity}/${id}/transition`, {
    transition: name,
    ...(comment ? { comment } : {}),
  });
async function requestOf(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  return req!.id;
}
async function approve(recordId: string) {
  ok(await admin.post(`/approvals/${await requestOf(recordId)}/approve`, {}));
}

let eng: Row, seng: Row, gradeA: Row, gradeB: Row, finance: Row, it_: Row;
let ccHo: string, ccSite: string;
let karim: Row, rahima: Row;
let roleId: string;
let types: Record<string, string>;

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.201';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  actor = admin;
  for (const [key, docType, prefix] of [
    ['emp', 'hr.employee', 'EMP'],
    ['hre', 'hr.event', 'HRE'],
    ['lv', 'hr.leave', 'LV'],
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
  ccHo = (await create('core_admin.cost_center', { code: 'HO', name: 'Head office' })).id;
  ccSite = (await create('core_admin.cost_center', { code: 'P-UTTARA', name: 'Uttara Tower' })).id;

  const role = ok<{ id: string }>(
    await admin.post('/admin/roles', { key: 'hr_officer', name: { en: 'HR officer' } }),
    201,
  );
  roleId = role.id;
  const grants = [
    ...['employee', 'event', 'leave', 'department', 'designation', 'holiday', 'leave_type'].flatMap(
      (e) => ['read', 'create', 'update'].map((a) => `hr.${e}.${a}`),
    ),
    'hr.event.approve',
    'hr.leave.approve',
    'wf.hr_employee_event.submit',
    'wf.hr_employee_event.cancel',
    'wf.hr_leave.submit',
    'wf.hr_leave.cancel',
    'core.cost_center.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  officer = new Browser(built.app);
  officer.ip = '203.0.113.202';
  expect((await officer.login(SALES.username, SALES.password)).status).toBe(200);
});

afterAll(async () => {
  await world?.close();
});

describe('org structure (P7-01)', () => {
  it('departments form a tree without loops', async () => {
    finance = await create('hr_payroll.department', { code: 'FIN', name: 'Finance' });
    it_ = await create('hr_payroll.department', {
      code: 'IT',
      name: 'IT',
      name_bn: 'আইটি',
      parent_id: finance.id,
    });
    const loop = await admin.patch(`/e/hr_payroll.department/${finance.id}`, {
      version: finance.version,
      parent_id: it_.id,
    });
    expect(loop.status).toBeGreaterThanOrEqual(400);
    expect(loop.status).toBeLessThan(500);
  });

  it('designations, grades and a shift', async () => {
    eng = await create('hr_payroll.designation', { code: 'ENG', name: 'Engineer' });
    seng = await create('hr_payroll.designation', { code: 'SENG', name: 'Senior engineer' });
    gradeA = await create('hr_payroll.grade', { code: 'G5', name: 'Grade 5', level: 5 });
    gradeB = await create('hr_payroll.grade', { code: 'G6', name: 'Grade 6', level: 6 });
    const shift = await create('hr_payroll.shift', {
      code: 'DAY',
      name: 'Day',
      start_time: '09:00',
      end_time: '18:00',
    });
    expect(shift['grace_minutes']).toBe(10);
  });
});

describe('employees (P7-01)', () => {
  it('numbered from the series, with a linked employee party', async () => {
    karim = await create('hr_payroll.employee', {
      full_name: 'Karim Uddin',
      gender: 'male',
      phone: '01711000001',
      email: 'karim@example.test',
      dob: '1990-05-01',
      nid: '1234567890',
      bank_account_no: '0011-2233',
      department_id: it_.id,
      designation_id: eng.id,
      grade_id: gradeA.id,
      cost_center_id: ccHo,
      employment_type: 'probation',
      joining_date: '2024-01-01',
      gross_salary: '50000',
    });
    expect(karim['code']).toBe('EMP-00001');
    expect(karim['party_id']).toEqual(expect.any(String));
    const party = await world.owner.db.execute<{ party_type: string; phone: string }>(
      sql`select party_type, phone from parties where id = ${karim['party_id'] as string}`,
    );
    expect(party.rows[0]).toMatchObject({ party_type: 'employee', phone: '01711000001' });
    rahima = await create('hr_payroll.employee', {
      code: 'E-0002',
      full_name: 'Rahima Akter',
      gender: 'female',
      department_id: finance.id,
      designation_id: eng.id,
      cost_center_id: ccSite,
      reporting_manager_id: karim.id,
      joining_date: '2025-02-01',
    });
    expect(rahima['code']).toBe('E-0002');
  });

  it('job fields change only through events; the manager chain has no loop', async () => {
    const e = await get('hr_payroll.employee', karim.id);
    const res = await admin.patch(`/e/hr_payroll.employee/${karim.id}`, {
      version: e.version,
      designation_id: seng.id,
    });
    expect(res.status).toBe(400);
    expect(detailOf(res)).toMatchObject({ path: 'designation_id', code: 'read_only' });
    const loop = await admin.patch(`/e/hr_payroll.employee/${karim.id}`, {
      version: e.version,
      reporting_manager_id: rahima.id,
    });
    expect(loop.status).toBeGreaterThanOrEqual(400);
    expect(loop.status).toBeLessThan(500);
    // Contact details sync to the party.
    ok(
      await admin.patch(`/e/hr_payroll.employee/${karim.id}`, {
        version: e.version,
        phone: '01711000009',
      }),
    );
    const party = await world.owner.db.execute<{ phone: string }>(
      sql`select phone from parties where id = ${karim['party_id'] as string}`,
    );
    expect(party.rows[0]?.phone).toBe('01711000009');
  });

  it('sensitive fields are hidden from a role by field access', async () => {
    ok(
      await admin.put(`/admin/roles/${roleId}/field-access`, {
        rules: ['dob', 'nid', 'bank_account_no', 'gross_salary'].map((field) => ({
          // Field rules are keyed by the entity's permission key.
          entity: 'hr.employee',
          field,
          access: 'hidden',
        })),
      }),
      204,
    );
    const seen = await get('hr_payroll.employee', karim.id, officer);
    expect(seen['full_name']).toBe('Karim Uddin');
    for (const f of ['dob', 'nid', 'bank_account_no', 'gross_salary'])
      expect(seen[f], f).toBeUndefined();
    const full = await get('hr_payroll.employee', karim.id);
    expect(full['nid']).toBe('1234567890');
  });
});

describe('lifecycle events (P7-01)', () => {
  let promotion: Row;

  it('a promotion is approved by someone else and applied', async () => {
    actor = officer;
    promotion = await create('hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'promotion',
      effective_date: `${YEAR}-07-01`,
      to_designation_id: seng.id,
      to_grade_id: gradeB.id,
      reason: 'Yearly review',
    });
    expect(promotion['doc_no']).toBe('HRE-00001');
    expect((await transition('hr_payroll.employee_event', promotion.id, 'submit')).status).toBe(
      202,
    );
    // The requester can't approve their own request, even with the approval permission.
    const self = await officer.post(`/approvals/${await requestOf(promotion.id)}/approve`, {});
    expect(self.status).toBe(403);
    expect((await get('hr_payroll.employee', karim.id))['designation_id']).toBe(eng.id);
    await approve(promotion.id);
    const after = await get('hr_payroll.employee', karim.id);
    expect(after['designation_id']).toBe(seng.id);
    expect(after['grade_id']).toBe(gradeB.id);
    const ev = await get('hr_payroll.employee_event', promotion.id);
    expect(ev['status']).toBe('approved');
    expect(ev['from_designation_id']).toBe(eng.id);
  });

  it('an increment must raise the salary; confirmation makes probation permanent', async () => {
    const low = await officer.post('/e/hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'increment',
      effective_date: `${YEAR}-07-01`,
      new_gross: '40000',
    });
    expect(low.status).toBeGreaterThanOrEqual(400);
    expect(low.status).toBeLessThan(500);
    const inc = await create('hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'increment',
      effective_date: `${YEAR}-07-01`,
      new_gross: '55000',
    });
    expect((await transition('hr_payroll.employee_event', inc.id, 'submit')).status).toBe(202);
    await approve(inc.id);
    expect((await get('hr_payroll.employee', karim.id))['gross_salary']).toBe('55000.00');
    const conf = await create('hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'confirmation',
      effective_date: '2024-07-01',
    });
    expect((await transition('hr_payroll.employee_event', conf.id, 'submit')).status).toBe(202);
    await approve(conf.id);
    const e = await get('hr_payroll.employee', karim.id);
    expect(e['employment_type']).toBe('permanent');
    expect(e['confirmation_date']).toBe('2024-07-01');
  });

  it('a draft is cancelled with a reason; an approved event is not', async () => {
    const tr = await create('hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'transfer',
      effective_date: `${YEAR}-08-01`,
      to_cost_center_id: ccSite,
    });
    expect((await transition('hr_payroll.employee_event', tr.id, 'cancel')).status).toBe(400);
    ok(await transition('hr_payroll.employee_event', tr.id, 'cancel', 'Not needed'));
    expect((await get('hr_payroll.employee_event', tr.id))['status']).toBe('cancelled');
    expect(
      (await transition('hr_payroll.employee_event', promotion.id, 'cancel', 'x')).status,
    ).toBe(409);
  });

  it('the service record lists joining and the events with their changes', async () => {
    const h = ok<{
      entries: {
        type: string;
        status: string;
        changes: { field: string; from: string; to: string }[];
      }[];
    }>(await officer.get(`/hr/employees/${karim.id}/history`));
    expect(h.entries.map((e) => e.type)).toEqual(
      expect.arrayContaining(['joined', 'promotion', 'increment', 'confirmation']),
    );
    // A cancelled draft is not part of the record.
    expect(h.entries.map((e) => e.type)).not.toContain('transfer');
    const promo = h.entries.find((e) => e.type === 'promotion')!;
    expect(promo.changes).toEqual(
      expect.arrayContaining([
        { field: 'designation', from: 'Engineer', to: 'Senior engineer' },
        { field: 'grade', from: 'Grade 5', to: 'Grade 6' },
      ]),
    );
  });

  it('separation ends employment and blocks further events', async () => {
    const sep = await create('hr_payroll.employee_event', {
      employee_id: rahima.id,
      event_type: 'separation',
      effective_date: `${YEAR}-12-31`,
      separation_kind: 'resigned',
      last_working_day: `${YEAR}-12-31`,
      reason: 'Moving abroad',
    });
    expect((await transition('hr_payroll.employee_event', sep.id, 'submit')).status).toBe(202);
    await approve(sep.id);
    const r = await get('hr_payroll.employee', rahima.id);
    expect(r['status']).toBe('resigned');
    expect(r['last_working_day']).toBe(`${YEAR}-12-31`);
    const more = await officer.post('/e/hr_payroll.employee_event', {
      employee_id: rahima.id,
      event_type: 'transfer',
      effective_date: `${YEAR}-12-01`,
      to_cost_center_id: ccHo,
    });
    expect(ruleOf(more)).toBe('employee_separated');
  });
});

describe('holidays and leave (P7-02)', () => {
  it('adds the fixed-date holidays once', async () => {
    const first = ok<{ added: number; skipped: number }>(
      await officer.post('/hr/holidays/load-fixed', { year: YEAR }),
    );
    expect(first.added).toBe(7);
    const again = ok<{ added: number; skipped: number }>(
      await officer.post('/hr/holidays/load-fixed', { year: YEAR }),
    );
    expect(again).toMatchObject({ added: 0, skipped: 7 });
    const list = ok<{ items: { date: string }[] }>(await officer.get(`/hr/holidays?year=${YEAR}`));
    expect(list.items.map((h) => h.date)).toContain(`${YEAR}-12-16`);
  });

  it('adds the standard leave types once', async () => {
    const out = ok<{ added: string[] }>(await officer.post('/hr/leave/types/load-standard', {}));
    expect(out.added).toEqual(['CL', 'SL', 'EL', 'ML', 'UL']);
    expect(
      ok<{ added: string[]; skipped: number }>(
        await officer.post('/hr/leave/types/load-standard', {}),
      ),
    ).toMatchObject({ added: [], skipped: 5 });
    const r = await world.owner.db.execute<{ code: string; id: string }>(
      sql`select code, id from hr_leave_types where deleted_at is null`,
    );
    types = Object.fromEntries(r.rows.map((x) => [x.code, x.id]));
  });

  it('accrual needs the adjust permission; balances follow the type', async () => {
    expect((await officer.post('/hr/leave/accrue', { year: YEAR })).status).toBe(403);
    const out = ok<{ employees: number; balances: number }>(
      await admin.post('/hr/leave/accrue', { year: YEAR }),
    );
    expect(out.employees).toBeGreaterThanOrEqual(1);
    const b = ok<{ items: { code: string; accrued: string; available: string }[] }>(
      await officer.get(`/hr/leave/balances/${karim.id}?year=${YEAR}`),
    );
    expect(b.items.find((i) => i.code === 'CL')).toMatchObject({
      accrued: '10.0',
      available: '10.0',
    });
    expect(b.items.find((i) => i.code === 'ML')?.accrued).toBe('0.0'); // not for him
  });

  it('a manual adjustment needs a reason, is audited and never goes below zero', async () => {
    const body = { employeeId: karim.id, leaveTypeId: types['SL'], year: YEAR };
    expect(
      (await officer.post('/hr/leave/balances/adjust', { ...body, days: '1', reason: 'x' })).status,
    ).toBe(403);
    expect(
      (await admin.post('/hr/leave/balances/adjust', { ...body, days: '1', reason: '' })).status,
    ).toBe(400);
    expect(
      ruleOf(
        await admin.post('/hr/leave/balances/adjust', { ...body, days: '-20', reason: 'Wrong' }),
      ),
    ).toBe('below_zero');
    const out = ok<{ adjusted: string; available: string }>(
      await admin.post('/hr/leave/balances/adjust', {
        ...body,
        days: '-1.5',
        reason: 'Taken before go-live',
      }),
    );
    expect(out).toMatchObject({ adjusted: '-1.5', available: '12.5' });
    const audit = await world.owner.db.execute<{ n: number }>(
      sql`select count(*)::int as n from audit_log where entity = 'hr_payroll.leave_balance'`,
    );
    expect(audit.rows[0]!.n).toBeGreaterThanOrEqual(1);
  });

  let leave: Row;

  it('days skip Fridays and holidays; overlap and over-balance are refused', async () => {
    // Sun 13 – Thu 17 Dec: 16 Dec is Victory Day → 4 days.
    leave = await create('hr_payroll.leave', {
      employee_id: karim.id,
      leave_type_id: types['CL'],
      from_date: `${YEAR}-12-13`,
      to_date: `${YEAR}-12-17`,
      reason: 'Family',
    });
    expect(leave['doc_no']).toBe('LV-00001');
    expect((await get('hr_payroll.leave', leave.id))['days']).toBe('4.0');
    const overlap = await officer.post('/e/hr_payroll.leave', {
      employee_id: karim.id,
      leave_type_id: types['SL'],
      from_date: `${YEAR}-12-17`,
      to_date: `${YEAR}-12-17`,
    });
    expect(ruleOf(overlap)).toBe('overlapping_leave');
    // Submitted: its days are reserved while it waits for approval.
    expect((await transition('hr_payroll.leave', leave.id, 'submit')).status).toBe(202);
    const pending = ok<{ items: { code: string; pending: string; available: string }[] }>(
      await officer.get(`/hr/leave/balances/${karim.id}?year=${YEAR}`),
    );
    expect(pending.items.find((i) => i.code === 'CL')).toMatchObject({
      pending: '4.0',
      available: '10.0',
    });
    // 20–27 Dec: 8 dates less Friday 25 Dec (also Christmas) = 7 > 10 − 4 pending.
    const over = await officer.post('/e/hr_payroll.leave', {
      employee_id: karim.id,
      leave_type_id: types['CL'],
      from_date: `${YEAR}-12-20`,
      to_date: `${YEAR}-12-27`,
    });
    expect(ruleOf(over)).toBe('insufficient_balance');
  });

  it('approval deducts the days; cancel gives them back', async () => {
    await approve(leave.id);
    const bal = async () =>
      ok<{ items: { code: string; used: string; available: string }[] }>(
        await officer.get(`/hr/leave/balances/${karim.id}?year=${YEAR}`),
      ).items.find((i) => i.code === 'CL');
    expect(await bal()).toMatchObject({ used: '4.0', available: '6.0' });
    expect((await transition('hr_payroll.leave', leave.id, 'cancel')).status).toBe(400);
    ok(await transition('hr_payroll.leave', leave.id, 'cancel', 'Trip postponed'));
    expect(await bal()).toMatchObject({ used: '0.0', available: '10.0' });
  });

  it('leave for an employee who left is refused', async () => {
    const res = await officer.post('/e/hr_payroll.leave', {
      employee_id: rahima.id,
      leave_type_id: types['UL'],
      from_date: `${YEAR}-12-01`,
      to_date: `${YEAR}-12-01`,
    });
    expect(ruleOf(res)).toBe('employee_separated');
  });
});
