// Mock of the HR API for browser flows (P7-01, P7-02): the employee entity and its form (with the
// coded `hr.EmployeeHistory` and `hr.LeaveBalances` cards) come from the REAL
// @nexus/module-hr-payroll manifest merged with its dependencies, so the screens render the
// shipped metadata. The service record, balances and holidays are a sample: an engineer promoted
// this year, casual and sick leave with one adjustment, and the year's fixed-date holidays.
// erp-api's test/api/hr.test.ts covers the server (events, balances, approvals).
import { type EntityDefinition, mergeMetadata, resolveModules } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as hr } from '@nexus/module-hr-payroll';
import type { Route } from '@playwright/test';

const md = mergeMetadata(
  resolveModules([coreAdmin, accounting, hr], {
    modules: ['core_admin', 'accounting', 'hr_payroll'],
    features: ['hr_payroll.leave'],
  }).baseMetadata(),
  null,
).metadata;
const entity = (key: string) => md.entities.find((e) => e.key === key) as EntityDefinition;

export const EMPLOYEE_ID = '0190f5a2-0000-7000-8000-0000000f0001';
const DEPT = '0190f5a2-0000-7000-8000-0000000f0101';
const DESIG = '0190f5a2-0000-7000-8000-0000000f0201';
const CC = '0190f5a2-0000-7000-8000-0000000f0301';
const EVENT = '0190f5a2-0000-7000-8000-0000000f0401';
const CL = '0190f5a2-0000-7000-8000-0000000f0501';
const SL = '0190f5a2-0000-7000-8000-0000000f0502';
const UL = '0190f5a2-0000-7000-8000-0000000f0503';
const NOW = '2026-12-08T04:00:00.000Z';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });

type Row = Record<string, unknown> & { id: string; version: number };

const HOLIDAYS = [
  [
    '02-21',
    'Shaheed Day and International Mother Language Day',
    'শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস',
  ],
  ['03-26', 'Independence Day', 'স্বাধীনতা দিবস'],
  ['12-16', 'Victory Day', 'বিজয় দিবস'],
] as const;

interface Balance {
  leaveTypeId: string;
  code: string;
  name: string;
  nameBn: string | null;
  paid: boolean;
  allowNegative: boolean;
  carried: string;
  accrued: string;
  adjusted: string;
  used: string;
  pending: string;
  available: string;
}

export class MockHr {
  /** Holidays entered per year (the fixed-date ones are added by the action). */
  readonly holidays = new Map<number, Row[]>();
  readonly employees: Row[] = [
    {
      id: EMPLOYEE_ID,
      version: 3,
      code: 'EMP-00001',
      full_name: 'Karim Uddin',
      full_name_bn: 'করিম উদ্দিন',
      gender: 'male',
      phone: '01711000001',
      email: 'karim@example.test',
      department_id: DEPT,
      designation_id: DESIG,
      cost_center_id: CC,
      employment_type: 'permanent',
      joining_date: '2024-01-01',
      confirmation_date: '2024-07-01',
      status: 'active',
      created_at: NOW,
      updated_at: NOW,
    },
  ];
  readonly balances: Balance[] = [
    {
      leaveTypeId: CL,
      code: 'CL',
      name: 'Casual leave',
      nameBn: 'নৈমিত্তিক ছুটি',
      paid: true,
      allowNegative: false,
      carried: '0.0',
      accrued: '10.0',
      adjusted: '0.0',
      used: '4.0',
      pending: '1.0',
      available: '6.0',
    },
    {
      leaveTypeId: SL,
      code: 'SL',
      name: 'Sick leave',
      nameBn: 'অসুস্থতাজনিত ছুটি',
      paid: true,
      allowNegative: false,
      carried: '0.0',
      accrued: '14.0',
      adjusted: '0.0',
      used: '0.0',
      pending: '0.0',
      available: '14.0',
    },
    {
      leaveTypeId: UL,
      code: 'UL',
      name: 'Leave without pay',
      nameBn: 'বিনা বেতনে ছুটি',
      paid: false,
      allowNegative: true,
      carried: '0.0',
      accrued: '0.0',
      adjusted: '0.0',
      used: '0.0',
      pending: '0.0',
      available: '0.0',
    },
  ];
  typesLoaded = false;

  claims(path: string) {
    return (
      path.startsWith('/hr/') ||
      path.startsWith('/e/hr_payroll.') ||
      /^\/meta\/(entities|forms|views)\/hr_payroll\./.test(path)
    );
  }

  private history() {
    return {
      employee: { id: EMPLOYEE_ID, code: 'EMP-00001', name: 'Karim Uddin', status: 'active' },
      entries: [
        {
          id: EVENT,
          docNo: 'HRE-00001',
          type: 'promotion',
          status: 'approved',
          effectiveDate: '2026-07-01',
          reason: 'Yearly review',
          changes: [
            { field: 'designation', from: 'Engineer', to: 'Senior engineer' },
            { field: 'gross', from: '50000.00', to: '55000.00' },
          ],
        },
        {
          id: null,
          docNo: null,
          type: 'joined',
          status: 'approved',
          effectiveDate: '2024-01-01',
          reason: null,
          changes: [
            { field: 'designation', from: null, to: 'Engineer' },
            { field: 'department', from: null, to: 'IT' },
          ],
        },
      ],
    };
  }

  private adjust(body: { leaveTypeId: string; days: string; reason: string }) {
    const b = this.balances.find((x) => x.leaveTypeId === body.leaveTypeId)!;
    const days = Number(body.days);
    const left = Number(b.available) + days;
    if (left < 0 && !b.allowNegative) return null;
    b.adjusted = (Number(b.adjusted) + days).toFixed(1);
    b.available = left.toFixed(1);
    return {
      balanceId: '0190f5a2-0000-7000-8000-0000000f0601',
      adjusted: b.adjusted,
      available: b.available,
    };
  }

  private holidaysOf(year: number) {
    return (this.holidays.get(year) ?? []).map((h) => ({
      id: h.id,
      date: h['holiday_date'],
      name: h['name'],
      nameBn: h['name_bn'],
      kind: h['kind'],
      note: null,
    }));
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    const year = Number(query.get('year') ?? '2026');
    if (path === `/hr/employees/${EMPLOYEE_ID}/history` && method === 'GET')
      return json(route, 200, this.history());
    if (path === `/hr/leave/balances/${EMPLOYEE_ID}` && method === 'GET')
      return json(route, 200, {
        employee: { id: EMPLOYEE_ID, code: 'EMP-00001', name: 'Karim Uddin' },
        year,
        items: this.balances,
      });
    if (path === '/hr/leave/balances/adjust' && method === 'POST') {
      const out = this.adjust(body as { leaveTypeId: string; days: string; reason: string });
      if (!out)
        return json(route, 422, {
          error: {
            code: 'BUSINESS_RULE',
            message: "That leaves a negative balance: the balance can't go below zero",
            rule: 'below_zero',
            requestId: 'req_e2e',
          },
        });
      return json(route, 200, out);
    }
    if (path === '/hr/leave/accrue' && method === 'POST')
      return json(route, 200, { year, employees: 1, balances: 3 });
    if (path === '/hr/leave/types/load-standard' && method === 'POST') {
      const added = this.typesLoaded ? [] : ['EL', 'ML'];
      this.typesLoaded = true;
      return json(route, 200, { added, skipped: 5 - added.length });
    }
    if (path === '/hr/holidays' && method === 'GET')
      return json(route, 200, { year, items: this.holidaysOf(year) });
    if (path === '/hr/holidays/load-fixed' && method === 'POST') {
      const y = (body as { year: number }).year;
      const had = this.holidays.get(y) ?? [];
      const rows = HOLIDAYS.map(([d, name, nameBn], i) => ({
        id: `0190f5a2-0000-7000-8000-0000000f07${String(i).padStart(2, '0')}`,
        version: 1,
        holiday_date: `${y}-${d}`,
        name,
        name_bn: nameBn,
        kind: 'national',
      }));
      this.holidays.set(y, rows);
      return json(route, 200, { year: y, added: rows.length - had.length, skipped: had.length });
    }
    const meta = /^\/meta\/(entities|forms|views)\/(hr_payroll\.[a-z_]+)$/.exec(path);
    if (meta) {
      const key = meta[2]!;
      const def = entity(key);
      if (!def) return error(route, 404, 'NOT_FOUND', 'Unknown entity');
      if (meta[1] === 'forms')
        return json(route, 200, {
          form: md.forms.find((f) => f.entity === key)!,
          generated: false,
        });
      if (meta[1] === 'views')
        return json(route, 200, { views: md.views.filter((v) => v.entity === key), saved: [] });
      return json(route, 200, {
        entity: def,
        fieldAccess: Object.fromEntries(def.fields.map((f) => [f.key, 'edit'])),
        readonly: false,
        can: { read: true, create: true, update: true, delete: false, export: true, import: false },
        children: {},
        workflow: null,
      });
    }
    const rec = /^\/e\/(hr_payroll\.[a-z_]+)(?:\/([0-9a-f-]{36}))?(\/[a-z]+)?$/.exec(path);
    if (rec) {
      if (path.endsWith('/lookup')) return json(route, 200, { data: [] });
      const rows = rec[1] === 'hr_payroll.employee' ? this.employees : [];
      if (!rec[2])
        return json(route, 200, {
          data: rows,
          meta: { page: 1, pageSize: 50, total: rows.length },
          titles: this.titles(),
        });
      const row = rows.find((i) => i.id === rec[2]);
      if (!row) return error(route, 404, 'NOT_FOUND', 'Record not found');
      if (rec[3] === '/history' || rec[3] === '/comments') return json(route, 200, { data: [] });
      if (rec[3] === '/attachments') return json(route, 200, { items: [] });
      if (method !== 'GET') return error(route, 405, 'NOT_ALLOWED', `Unexpected ${method} ${path}`);
      return json(route, 200, { data: row, titles: this.titles() });
    }
    return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }

  private titles() {
    return {
      department_id: { [DEPT]: 'IT' },
      designation_id: { [DESIG]: 'Senior engineer' },
      cost_center_id: { [CC]: 'HO · Head office' },
    };
  }
}
