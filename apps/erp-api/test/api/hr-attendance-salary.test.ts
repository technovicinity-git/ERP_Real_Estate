// HR P7-03, P7-04 (08-MODULES/hr-payroll.md "Attendance", "Payroll"):
//   - attendance imported from a daily sheet (CSV) and from a punch log (XLSX): status by
//     shift (late after the grace, half day, overtime past the shift end, one punch only),
//     weekly off and holidays; employees without rows marked absent; rows that can't be read
//     reported with their row number; a re-import rewrites the days;
//   - a day entered by hand is worked out from its times; an imported day is changed only by a
//     correction (numbered ATA, approved by someone else), which the next import keeps;
//   - the month and the payroll summary (late days counting as absence, payable days, overtime);
//   - earned leave counts the days worked from attendance;
//   - the standard salary structure, its preview, a structure that doesn't balance refused;
//     an employee's salary (numbered SAL) broken down on save, approved by someone else, sets
//     the gross; the gross isn't then edited by hand; an approved increment makes the next
//     salary.
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';

import { LocalStorageDriver, storageKey } from '@nexus/core-files';
import { files, newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import ExcelJS from 'exceljs';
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
type Day = { date: string; status: string; lateMinutes: number; overtimeMinutes: number };

const CSV = 'text/csv';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const storage = new LocalStorageDriver(path.join(tmpdir(), `nexus-hr-att-${Date.now()}`));

let world: AuthWorld;
let built: Awaited<ReturnType<typeof buildAuthApp>>;
let admin: Browser;
/** HR officer: imports, raises corrections and salaries; admin approves (no self-approval). */
let officer: Browser;
let officerId: string;
let karim: Row, rahima: Row;
let std: string;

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
async function create(entity: string, body: Record<string, unknown>, as = officer): Promise<Row> {
  return ok<{ data: Row }>(await as.post(`/e/${entity}`, body), 201).data;
}
async function get(entity: string, id: string): Promise<Row> {
  return ok<{ data: Row }>(await admin.get(`/e/${entity}/${id}`)).data;
}
async function approve(recordId: string) {
  const inbox = (await admin.get('/approvals')).body as {
    items: { id: string; recordId: string }[];
  };
  const req = inbox.items.find((r) => r.recordId === recordId);
  expect(req, `no approval for ${recordId}`).toBeDefined();
  ok(await admin.post(`/approvals/${req!.id}/approve`, {}));
}
async function submitAndApprove(entity: string, id: string) {
  expect(
    (await officer.post(`/e/${entity}/${id}/transition`, { transition: 'submit' })).status,
  ).toBe(202);
  await approve(id);
}

/** Stores a file as uploaded by the officer (what POST /files does). */
async function stored(name: string, mime: string, body: Buffer): Promise<string> {
  const id = newId();
  const at = new Date();
  const key = storageKey(world.tenantId, id, at);
  const put = await storage.put(key, Readable.from([body]), 10 * 1024 * 1024);
  await world.owner.db.insert(files).values({
    id,
    tenantId: world.tenantId,
    storage: 'local',
    storageKey: key,
    originalName: name,
    mime,
    size: put.size,
    sha256: put.sha256 ?? createHash('sha256').update(body).digest('hex'),
    scanStatus: 'clean',
    uploadedBy: officerId,
    createdAt: at,
  });
  return id;
}
async function month(employeeId: string, m: string) {
  return ok<{ days: Day[]; summary: Record<string, unknown> }>(
    await officer.get(`/hr/attendance/employees/${employeeId}/month?month=${m}`),
  );
}
const dayOf = (days: Day[], date: string) => days.find((d) => d.date === date);

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  built = await buildAuthApp(world, { storage });
  admin = new Browser(built.app);
  admin.ip = '203.0.113.211';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  for (const [key, docType, prefix] of [
    ['emp', 'hr.employee', 'EMP'],
    ['hre', 'hr.event', 'HRE'],
    ['ata', 'hr.attendance_adjustment', 'ATA'],
    ['sal', 'hr.salary', 'SAL'],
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
    await admin.post('/admin/roles', { key: 'hr_officer', name: { en: 'HR officer' } }),
    201,
  );
  const grants = [
    ...['employee', 'event', 'attendance', 'attendance_adjustment', 'salary', 'holiday'].flatMap(
      (e) => ['read', 'create', 'update'].map((a) => `hr.${e}.${a}`),
    ),
    'hr.attendance.import',
    'hr.salary_component.read',
    'hr.salary_structure.read',
    'hr.salary_structure.create',
    'hr.salary_structure.update',
    'hr.leave.read',
    'hr.leave_type.read',
    'hr.leave_type.create',
    'wf.hr_attendance_adjustment.submit',
    'wf.hr_attendance_adjustment.cancel',
    'wf.hr_employee_salary.submit',
    'wf.hr_employee_salary.cancel',
    'wf.hr_employee_event.submit',
    'core.cost_center.read',
  ];
  ok(
    await admin.put(`/admin/roles/${role.id}/permissions`, {
      grants: grants.map((key) => ({ key, scope: 'company' })),
    }),
  );
  ok(await admin.post(`/admin/users/${world.salesId}/roles`, { roleId: role.id, companyId: null }));
  officer = new Browser(built.app);
  officer.ip = '203.0.113.212';
  expect((await officer.login(SALES.username, SALES.password)).status).toBe(200);
  officerId = world.salesId;

  const cc = (await create('core_admin.cost_center', { code: 'HO', name: 'Head office' }, admin))
    .id;
  const dept = await create('hr_payroll.department', { code: 'ENG', name: 'Engineering' }, admin);
  const desig = await create('hr_payroll.designation', { code: 'ENG', name: 'Engineer' }, admin);
  const shift = await create(
    'hr_payroll.shift',
    { code: 'DAY', name: 'Day', start_time: '09:00', end_time: '18:00' },
    admin,
  );
  const base = {
    department_id: dept.id,
    designation_id: desig.id,
    cost_center_id: cc,
    shift_id: shift.id,
  };
  karim = await create(
    'hr_payroll.employee',
    {
      ...base,
      code: 'E-1',
      full_name: 'Karim Uddin',
      joining_date: '2024-01-01',
      pf_member: true,
    },
    admin,
  );
  rahima = await create(
    'hr_payroll.employee',
    { ...base, code: 'E-2', full_name: 'Rahima Akter', joining_date: '2025-01-01' },
    admin,
  );
  await create('hr_payroll.holiday', { holiday_date: '2026-11-04', name: 'Company day' }, admin);
});

afterAll(async () => {
  await world?.close();
});

describe('attendance import (P7-03)', () => {
  it('a daily sheet: status by shift, weekly off, holiday; absent without rows', async () => {
    const csv = [
      'Employee ID,Date,In,Out',
      'E-1,2026-11-01,08:55,18:05',
      'e-1,02/11/2026,9:25 AM,6:00 PM',
      'E-1,2026-11-03,09:00,',
      'E-1,2026-11-05,09:00,12:00',
      'E-1,2026-11-06,10:00,14:00',
      'E-1,2026-11-07,09:00,20:00',
      'X-9,2026-11-01,09:00,18:00',
      'E-1,2026-13-01,09:00,18:00',
    ].join('\n');
    const fileId = await stored('device.csv', CSV, Buffer.from(csv));
    const preview = ok<{ headers: string[]; rowCount: number; suggested: unknown }>(
      await officer.post('/hr/attendance/import/preview', { fileId }),
    );
    expect(preview).toMatchObject({
      headers: ['Employee ID', 'Date', 'In', 'Out'],
      rowCount: 8,
      suggested: { employee: 'Employee ID', date: 'Date', in: 'In', out: 'Out' },
    });
    const out = ok<{
      format: string;
      from: string;
      to: string;
      totalRows: number;
      failedRows: number;
      employees: number;
      daysWritten: number;
      errors: { row: number; message: string }[];
    }>(
      await officer.post('/hr/attendance/import', {
        fileId,
        mapping: { employee: 'Employee ID', date: 'Date', in: 'In', out: 'Out' },
      }),
    );
    expect(out).toMatchObject({
      format: 'daily',
      from: '2026-11-01',
      to: '2026-11-07',
      totalRows: 8,
      failedRows: 2,
      employees: 2,
      daysWritten: 14,
    });
    expect(out.errors).toHaveLength(2);
    expect(out.errors[0]).toEqual({ row: 8, message: 'No employee X-9' });
    expect(out.errors[1]?.row).toBe(9);
    expect(out.errors[1]?.message).toContain('2026-13-01');

    const k = await month(karim.id, '2026-11');
    expect(dayOf(k.days, '2026-11-01')).toMatchObject({ status: 'present', lateMinutes: 0 });
    expect(dayOf(k.days, '2026-11-02')).toMatchObject({ status: 'late', lateMinutes: 25 });
    expect(dayOf(k.days, '2026-11-03')).toMatchObject({ status: 'present', incomplete: true });
    expect(dayOf(k.days, '2026-11-04')?.status).toBe('holiday');
    expect(dayOf(k.days, '2026-11-05')?.status).toBe('half_day');
    // Friday (weekly off) worked: all of it is overtime.
    expect(dayOf(k.days, '2026-11-06')).toMatchObject({ status: 'present', overtimeMinutes: 240 });
    expect(dayOf(k.days, '2026-11-07')).toMatchObject({ status: 'present', overtimeMinutes: 120 });
    expect(k.summary).toMatchObject({ days: 7, late: 1, halfDay: 1, overtimeHours: '6.00' });

    const r = await month(rahima.id, '2026-11');
    expect(r.days.map((d) => d.status)).toEqual([
      'absent',
      'absent',
      'absent',
      'holiday',
      'absent',
      'weekly_off',
      'absent',
    ]);
    const list = ok<{ items: { fileName: string; daysWritten: number }[] }>(
      await officer.get('/hr/attendance/imports'),
    );
    expect(list.items[0]).toMatchObject({ fileName: 'device.csv', daysWritten: 14 });
  });

  it('a punch log from Excel: first and last punch of the day', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Log');
    ws.addRow(['Card', 'Punch time']);
    ws.addRow(['E-2', new Date(Date.UTC(2026, 10, 8, 9, 2))]);
    ws.addRow(['E-2', new Date(Date.UTC(2026, 10, 8, 13, 0))]);
    ws.addRow(['E-2', new Date(Date.UTC(2026, 10, 8, 18, 10))]);
    ws.addRow(['E-2', '2026-11-09 09:40']);
    const fileId = await stored('log.xlsx', XLSX, Buffer.from(await wb.xlsx.writeBuffer()));
    const out = ok<{ format: string; failedRows: number; daysWritten: number }>(
      await officer.post('/hr/attendance/import', {
        fileId,
        mapping: { employee: 'Card', punch: 'Punch time' },
        from: '2026-11-08',
        to: '2026-11-09',
        markAbsent: false,
      }),
    );
    expect(out).toMatchObject({ format: 'punches', failedRows: 0, daysWritten: 2 });
    const r = await month(rahima.id, '2026-11');
    expect(dayOf(r.days, '2026-11-08')).toMatchObject({
      status: 'present',
      inTime: '09:02',
      outTime: '18:10',
    });
    expect(dayOf(r.days, '2026-11-09')).toMatchObject({ status: 'late', incomplete: true });
  });

  it('refuses a missing column, a long period and a user without the import key', async () => {
    const fileId = await stored(
      'x.csv',
      CSV,
      Buffer.from('Employee ID,Date,In\nE-1,2026-10-01,09:00'),
    );
    const bad = await officer.post('/hr/attendance/import', {
      fileId,
      mapping: { employee: 'Employee ID', date: 'Day', in: 'In' },
    });
    expect(bad.status).toBe(400);
    expect(detailOf(bad)).toMatchObject({ path: 'mapping.date', code: 'unknown_column' });
    expect(
      ruleOf(
        await officer.post('/hr/attendance/import', {
          fileId,
          mapping: { employee: 'Employee ID', date: 'Date', in: 'In' },
          from: '2026-08-01',
          to: '2026-10-31',
        }),
      ),
    ).toBe('period_too_long');
    const own = await admin.post('/hr/attendance/import', {
      fileId,
      mapping: { employee: 'Employee ID', date: 'Date', in: 'In' },
    });
    expect(own.status).toBe(404); // the officer's upload, not the admin's
  });
});

describe('days by hand and corrections (P7-03)', () => {
  it('a day entered by hand is worked out from its times', async () => {
    const d = await create('hr_payroll.attendance', {
      employee_id: karim.id,
      work_date: '2026-10-15',
      in_time: '09:30',
      out_time: '18:00',
    });
    const saved = await get('hr_payroll.attendance', d.id);
    expect(saved).toMatchObject({ status: 'late', late_minutes: 30, source: 'manual' });
    const future = await officer.post('/e/hr_payroll.attendance', {
      employee_id: karim.id,
      work_date: '2027-01-04',
      status: 'present',
    });
    expect(future.status).toBe(400);
    expect(detailOf(future)).toMatchObject({ path: 'work_date', code: 'future' });
  });

  it('an imported day changes only through a correction, which the next import keeps', async () => {
    const [day] = (
      await world.owner.db.execute<{ id: string; version: number }>(
        sql`select id, version from hr_attendance where employee_id = ${rahima.id} and work_date = '2026-11-02'`,
      )
    ).rows;
    expect(
      ruleOf(
        await officer.patch(`/e/hr_payroll.attendance/${day!.id}`, {
          version: day!.version,
          status: 'present',
        }),
      ),
    ).toBe('attendance_locked');

    const adj = await create('hr_payroll.attendance_adjustment', {
      employee_id: rahima.id,
      work_date: '2026-11-02',
      in_time: '09:05',
      out_time: '18:00',
      reason: 'Device was down; signed the register',
    });
    expect(adj['doc_no']).toBe('ATA-00001');
    expect(
      ruleOf(
        await officer.post('/e/hr_payroll.attendance_adjustment', {
          employee_id: rahima.id,
          work_date: '2026-11-02',
          new_status: 'present',
          reason: 'again',
        }),
      ),
    ).toBe('open_adjustment');
    // The requester can't approve their own correction.
    expect(
      (
        await officer.post(`/e/hr_payroll.attendance_adjustment/${adj.id}/transition`, {
          transition: 'submit',
        })
      ).status,
    ).toBe(202);
    await approve(adj.id);
    let r = await month(rahima.id, '2026-11');
    expect(dayOf(r.days, '2026-11-02')).toMatchObject({ status: 'present', adjusted: true });

    // Re-importing the first sheet's week rewrites the days but keeps the corrected one.
    const fileId = await stored(
      'again.csv',
      CSV,
      Buffer.from('Employee ID,Date,In,Out\nE-1,2026-11-01,08:55,18:05'),
    );
    const again = ok<{ daysKept: number }>(
      await officer.post('/hr/attendance/import', {
        fileId,
        mapping: { employee: 'Employee ID', date: 'Date', in: 'In', out: 'Out' },
        from: '2026-11-01',
        to: '2026-11-07',
      }),
    );
    expect(again.daysKept).toBe(1);
    r = await month(rahima.id, '2026-11');
    expect(dayOf(r.days, '2026-11-02')).toMatchObject({ status: 'present', adjusted: true });
    expect(dayOf(r.days, '2026-11-03')?.status).toBe('absent');
  });

  it('the payroll summary counts late days as absence', async () => {
    const days = ['2026-10-20', '2026-10-21', '2026-10-22'];
    for (const work_date of days)
      await create('hr_payroll.attendance', {
        employee_id: rahima.id,
        work_date,
        in_time: '09:45',
        out_time: '18:00',
      });
    const s = ok<Record<string, unknown>>(
      await officer.get(
        `/hr/attendance/summary?employeeId=${rahima.id}&from=2026-10-01&to=2026-10-31`,
      ),
    );
    expect(s).toMatchObject({
      days: 3,
      late: 3,
      lateAbsentDays: 1,
      absentDays: '1.0',
      payableDays: '2.0',
    });
    const long = await officer.get(
      `/hr/attendance/summary?employeeId=${rahima.id}&from=2026-01-01&to=2026-10-31`,
    );
    expect(long.status).toBe(400);
  });

  it('earned leave counts the days worked from attendance', async () => {
    ok(await officer.post('/hr/leave/types/load-standard', {}));
    const bal = ok<{ items: { code: string; accrued: string }[] }>(
      await officer.get(`/hr/leave/balances/${rahima.id}?year=2026`),
    );
    // Calendar days from 1 January to the first recorded day (20 October: 292 days), then the
    // days worked (3 late in October; 2, 8 and 9 November) at one day per 18: 298 / 18 → 16,
    // not the 19 that calendar days to today would give.
    expect(bal.items.find((b) => b.code === 'EL')?.accrued).toBe('16.0');
  });
});

describe('salary structures and employees’ salaries (P7-04)', () => {
  it('loads the standard structure once and previews a gross', async () => {
    const first = ok<{ componentsAdded: string[]; structureCreated: boolean; structureId: string }>(
      await officer.post('/hr/payroll/salary/standard', {}),
    );
    expect(first.componentsAdded).toContain('BASIC');
    expect(first.structureCreated).toBe(true);
    std = first.structureId;
    const again = ok<{ componentsAdded: string[]; structureCreated: boolean }>(
      await officer.post('/hr/payroll/salary/standard', {}),
    );
    expect(again).toMatchObject({ componentsAdded: [], structureCreated: false });
    const p = ok<{
      lines: { code: string; amount: string }[];
      earnings: string;
      deductions: string;
      net: string;
    }>(
      await officer.post('/hr/payroll/salary/preview', {
        structureId: std,
        gross: '30000',
        pfMember: true,
      }),
    );
    const amount = (code: string) => p.lines.find((l) => l.code === code)?.amount;
    expect(amount('BASIC')).toBe('18000.00');
    expect(amount('HOUSE_RENT')).toBe('9000.00');
    expect(amount('MEDICAL')).toBe('1800.00');
    expect(amount('CONVEYANCE')).toBe('1200.00');
    expect(amount('PF')).toBe('1800.00');
    expect(p).toMatchObject({ earnings: '30000.00', deductions: '1800.00', net: '28200.00' });
  });

  it('refuses a structure without a basic and a component in use changing its kind', async () => {
    const comps = ok<{ data: Row[] }>(
      await admin.get('/e/hr_payroll.salary_component?pageSize=50'),
    ).data;
    const medical = comps.find((c) => c['code'] === 'MEDICAL')!;
    expect(
      ruleOf(
        await officer.post('/e/hr_payroll.salary_structure', {
          code: 'NOB',
          name: 'No basic',
          lines: [{ component_id: medical.id }],
        }),
      ),
    ).toBe('basic_missing');
    expect(
      ruleOf(
        await admin.patch(`/e/hr_payroll.salary_component/${medical.id}`, {
          version: medical.version,
          kind: 'deduction',
        }),
      ),
    ).toBe('component_in_use');
  });

  it('an employee’s salary is broken down, approved by someone else and sets the gross', async () => {
    const s = await create('hr_payroll.employee_salary', {
      employee_id: karim.id,
      structure_id: std,
      gross: '30000',
      effective_from: '2026-01-01',
    });
    expect(s['doc_no']).toBe('SAL-00001');
    const saved = await get('hr_payroll.employee_salary', s.id);
    expect(saved).toMatchObject({ earnings: '30000.00', deductions: '1800.00', net: '28200.00' });
    await submitAndApprove('hr_payroll.employee_salary', s.id);
    expect((await get('hr_payroll.employee', karim.id))['gross_salary']).toBe('30000.00');
    const card = ok<{ current: { net: string; lines: unknown[] } | null; history: unknown[] }>(
      await officer.get(`/hr/payroll/employees/${karim.id}/salary`),
    );
    expect(card.current?.net).toBe('28200.00');
    expect(card.current?.lines.length).toBeGreaterThan(4);
    expect(card.history).toHaveLength(1);

    const e = await get('hr_payroll.employee', karim.id);
    const hand = await admin.patch(`/e/hr_payroll.employee/${karim.id}`, {
      version: e.version,
      gross_salary: '35000',
    });
    expect(hand.status).toBe(400);
    expect(detailOf(hand)).toMatchObject({ path: 'gross_salary', code: 'salary_by_assignment' });
  });

  it('an approved increment makes the next salary on the same structure', async () => {
    const inc = await create('hr_payroll.employee_event', {
      employee_id: karim.id,
      event_type: 'increment',
      effective_date: '2026-07-01',
      new_gross: '40000',
    });
    await submitAndApprove('hr_payroll.employee_event', inc.id);
    const card = ok<{
      current: { gross: string; net: string; effectiveFrom: string } | null;
      history: { source: string; current: boolean }[];
    }>(await officer.get(`/hr/payroll/employees/${karim.id}/salary`));
    expect(card.current).toMatchObject({
      gross: '40000.00',
      net: '37600.00',
      effectiveFrom: '2026-07-01',
    });
    expect(card.history[0]).toMatchObject({ source: 'increment', current: true });
    expect((await get('hr_payroll.employee', karim.id))['gross_salary']).toBe('40000.00');
    // A salary dated before the one in force is refused on approval.
    const old = await create('hr_payroll.employee_salary', {
      employee_id: karim.id,
      structure_id: std,
      gross: '45000',
      effective_from: '2026-03-01',
    });
    expect(
      (
        await officer.post(`/e/hr_payroll.employee_salary/${old.id}/transition`, {
          transition: 'submit',
        })
      ).status,
    ).toBe(202);
    const inbox = (await admin.get('/approvals')).body as {
      items: { id: string; recordId: string }[];
    };
    const req = inbox.items.find((r) => r.recordId === old.id)!;
    expect(ruleOf(await admin.post(`/approvals/${req.id}/approve`, {}))).toBe(
      'effective_before_current',
    );
  });

  it('salary needs its own permission', async () => {
    const res = await officer.get('/e/hr_payroll.salary_component');
    expect(res.status).toBe(200);
    const write = await officer.post('/e/hr_payroll.salary_component', {
      code: 'BONUS',
      name: 'Bonus',
    });
    expect(write.status).toBe(403);
  });
});
