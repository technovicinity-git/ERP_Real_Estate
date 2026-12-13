// Rental (P5-15) and the real-estate reports (P5-16) on a real database.
// P5-15: a draft lease is edited in the generic form; activating numbers it, takes the unit off
// sale, invoices the deposit and bills the months due (rent + service charge, posted); billing
// again raises nothing (idempotent); a rent receipt pays the oldest invoices first and can't pay
// more than is owed; cancelling it re-opens the invoices; an active lease keeps its terms;
// ending it stops the billing. Postings balance (rent receivable = what is owed).
// P5-16: the reports run from the `rpt_re_*` views with the caller's company and project scope;
// the management dashboard shows its widgets.
import type { LeaseDetail } from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import { duePeriods } from '@nexus/module-real-estate';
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
let cashId: string;
let projectId: string;
let otherProjectId: string;
let tenantId: string;
const unitIds = new Map<string, string>();
const TODAY = todayIn('Asia/Dhaka');
const day = (n: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const START = day(-70);
const END = day(300);

type Row = Record<string, unknown> & { id: string; version: number };
async function create(entity: string, body: Record<string, unknown>): Promise<Row> {
  const res = await admin.post(`/e/${entity}`, body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return (res.body as { data: Row }).data;
}

async function balance(code: string, partyId?: string) {
  const r = await world.owner.db.execute<{ b: string }>(
    sql`select coalesce(sum(l.debit - l.credit), 0)::text as b
        from acc_voucher_lines l join acc_vouchers v on v.id = l.voucher_id
        join acc_accounts a on a.id = l.account_id
        where a.code = ${code} and v.posted_at is not null
        ${partyId ? sql`and l.party_id = ${partyId}` : sql``}`,
  );
  return new Decimal(r.rows[0]!.b).toFixed(2);
}

const lease = async (id: string) => {
  const res = await salma.get(`/real-estate/leases/${id}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as LeaseDetail;
};

const run = async (who: Browser, key: string, params: Record<string, unknown> = {}) => {
  const res = await who.post(`/reports/${key}/run`, { format: 'json', params });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { rows: Record<string, unknown>[] };
};

async function project(code: string, name: string) {
  const id = (await create('real_estate.project', { code, name, project_type: 'commercial' })).id;
  const b = await create('real_estate.building', {
    project_id: id,
    code: 'A',
    name: 'Tower A',
    floors_count: 2,
  });
  await admin.post(`/real-estate/buildings/${b.id}/generate-units`, {
    positions: ['A', 'B'],
    fromLevel: 1,
    toLevel: 1,
    unitType: 'shop',
    sizeSft: '500',
  });
  const units = (await admin.get(`/real-estate/availability?projectId=${id}`)).body as {
    units: { id: string; code: string }[];
  };
  for (const u of units.units) unitIds.set(`${code}:${u.code}`, u.id);
  return id;
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  admin = new Browser(built.app);
  admin.ip = '203.0.113.160';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  const role = await admin.post('/admin/roles', { key: 'rental', name: { en: 'Rental' } });
  const roleId = (role.body as { id: string }).id;
  const grants = [
    're.lease.read',
    're.lease.create',
    're.lease.update',
    're.lease.delete',
    're.lease.collect',
    're.lease.cancel',
    're.project.read',
    're.unit.read',
    'core.party.read',
    'report.re.rent_roll',
    'report.re.rent_arrears',
    'report.re.unit_availability',
  ];
  await admin.put(`/admin/roles/${roleId}/permissions`, {
    grants: grants.map((key) => ({ key, scope: key.startsWith('re.') ? 'project' : 'company' })),
  });
  await admin.post(`/admin/users/${world.salesId}/roles`, { roleId, companyId: null });
  salma = new Browser(built.app);
  salma.ip = '203.0.113.161';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  cashId = accounts.items.find((a) => a.code === '1101')!.id;
  for (const [key, docType] of [
    ['ls', 're.lease'],
    ['ri', 're.rent_invoice'],
    ['mr', 're.money_receipt'],
  ] as const)
    await admin.post('/admin/number-series', {
      key,
      name: key,
      docType,
      format: '{PREFIX}-{FY}-{#####}',
      resetPolicy: 'fiscal_yearly',
    });
  projectId = await project('RM', 'River Mall');
  otherProjectId = await project('NP', 'North Plaza');
  const assign = await admin.put(`/admin/users/${world.salesId}/data-assignments`, {
    kind: 'project',
    refIds: [projectId],
  });
  expect(assign.status, JSON.stringify(assign.body)).toBe(204);
  tenantId = (
    await create('core_admin.party', {
      code: 'TN-1',
      name: 'Karim Traders',
      party_type: 'customer',
      phone: '01711000111',
    })
  ).id;
});

afterAll(async () => {
  await world?.close();
});

describe('rental (P5-15)', () => {
  let leaseId: string;

  it('drafts a lease in the generic form, checking the unit and the dates', async () => {
    const wrong = await admin.post('/e/real_estate.lease', {
      project_id: projectId,
      unit_id: unitIds.get('NP:A-1'),
      tenant_party_id: tenantId,
      start_date: START,
      end_date: END,
      rent: '25000',
      billing_day: 1,
    });
    expect(expectError(wrong, 400, 'VALIDATION_FAILED').details?.[0]?.path).toBe('unit_id');
    const backwards = await admin.post('/e/real_estate.lease', {
      project_id: projectId,
      unit_id: unitIds.get('RM:A-1'),
      tenant_party_id: tenantId,
      start_date: START,
      end_date: START,
      rent: '25000',
      billing_day: 1,
    });
    expect(backwards.status).toBeGreaterThanOrEqual(400);
    const forced = await admin.post('/e/real_estate.lease', {
      project_id: projectId,
      unit_id: unitIds.get('RM:A-1'),
      tenant_party_id: tenantId,
      start_date: START,
      end_date: END,
      rent: '25000',
      billing_day: 1,
      doc_no: 'LS-FAKE',
    });
    expect(forced.status).toBeGreaterThanOrEqual(400);
    const row = await create('real_estate.lease', {
      project_id: projectId,
      unit_id: unitIds.get('RM:A-1'),
      tenant_party_id: tenantId,
      start_date: START,
      end_date: END,
      rent: '25000',
      service_charge: '2000',
      security_deposit: '50000',
      escalation_percent: '5',
      billing_day: 1,
    });
    leaseId = row.id;
    const l = await lease(leaseId);
    expect(l).toMatchObject({
      status: 'draft',
      docNo: null,
      invoices: [],
      currentRent: '25000.00',
    });
  });

  it('activates: numbered, unit off sale, deposit invoiced, due months billed and posted', async () => {
    const before = await lease(leaseId);
    const res = await salma.post(`/real-estate/leases/${leaseId}/activate`, {
      version: before.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const l = res.body as LeaseDetail;
    expect(l.status).toBe('active');
    expect(l.docNo).toMatch(/^LS-/);
    const months = duePeriods({ startDate: START, lastDate: END, billingDay: 1 }, null, TODAY);
    const rent = l.invoices.filter((i) => i.kind === 'rent');
    expect(rent.map((i) => i.period).sort()).toEqual(months.map((m) => m.period));
    expect(rent.every((i) => i.total === '27000.00' && i.docNo.startsWith('RI-'))).toBe(true);
    const deposit = l.invoices.find((i) => i.kind === 'deposit')!;
    expect(deposit.total).toBe('50000.00');
    const owed = new Decimal(27000).times(months.length).plus(50000).toFixed(2);
    expect(l.summary.invoiced).toBe(owed);
    expect(l.invoicedThrough).toBe(months[months.length - 1]!.period);
    const unit = await world.owner.db.execute<{ status: string }>(
      sql`select status from re_units where id = ${unitIds.get('RM:A-1')!}`,
    );
    expect(unit.rows[0]!.status).toBe('not_for_sale');
    expect(await balance('1124', tenantId)).toBe(owed);
    expect(await balance('4201')).toBe(new Decimal(-25000).times(months.length).toFixed(2));
    expect(await balance('4208')).toBe(new Decimal(-2000).times(months.length).toFixed(2));
    expect(await balance('2107')).toBe('-50000.00');
    // billing again raises nothing
    const again = await salma.post(`/real-estate/leases/${leaseId}/bill`, { version: l.version });
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect((again.body as { raised: number }).raised).toBe(0);
  });

  it('a second lease on a let unit is refused', async () => {
    const row = await create('real_estate.lease', {
      project_id: projectId,
      unit_id: unitIds.get('RM:A-1'),
      tenant_party_id: tenantId,
      start_date: TODAY,
      end_date: END,
      rent: '1000',
      billing_day: 5,
    });
    const res = await salma.post(`/real-estate/leases/${row.id}/activate`, {
      version: row.version,
    });
    expect(expectError(res, 422, 'BUSINESS_RULE').rule).toBe('unit_let');
    expect(
      (await admin.delete(`/e/real_estate.lease/${row.id}?version=${row.version}`)).status,
    ).toBe(204);
  });

  it('an active lease keeps its terms and is not deleted', async () => {
    const l = await lease(leaseId);
    const edit = await admin.patch(`/e/real_estate.lease/${leaseId}`, {
      version: l.version,
      rent: '1',
    });
    expect(expectError(edit, 422, 'BUSINESS_RULE').rule).toBe('lease_terms_locked');
    const del = await admin.delete(`/e/real_estate.lease/${leaseId}?version=${l.version}`);
    expect(expectError(del, 422, 'BUSINESS_RULE').rule).toBe('lease_not_draft');
  });

  it('a receipt pays the oldest invoices first; more than owed is refused', async () => {
    const l = await lease(leaseId);
    const over = await salma.post(`/real-estate/leases/${leaseId}/receipts`, {
      date: TODAY,
      amount: new Decimal(l.summary.outstanding).plus(1).toFixed(2),
      mode: 'cash',
      accountId: cashId,
      version: l.version,
    });
    expect(expectError(over, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('more_than_owed');
    const res = await salma.post(`/real-estate/leases/${leaseId}/receipts`, {
      date: TODAY,
      amount: '60000',
      mode: 'cheque',
      chequeNo: '123456',
      accountId: cashId,
      version: l.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const after = res.body as LeaseDetail;
    const receipt = after.receipts[0]!;
    expect(receipt.docNo).toMatch(/^MR-/);
    const oldest = [...after.invoices].sort((a, b) =>
      a.dueDate === b.dueDate ? a.docNo.localeCompare(b.docNo) : a.dueDate < b.dueDate ? -1 : 1,
    );
    const paidInFull = oldest.filter((i) => i.status === 'paid');
    const part = oldest.find((i) => i.status === 'partial');
    expect(paidInFull.length).toBeGreaterThanOrEqual(1);
    expect(oldest.indexOf(paidInFull[paidInFull.length - 1]!)).toBeLessThan(
      part ? oldest.indexOf(part) : Infinity,
    );
    expect(receipt.allocations.reduce((s, a) => s.plus(a.amount), new Decimal(0)).toFixed(2)).toBe(
      '60000.00',
    );
    expect(after.summary.paid).toBe('60000.00');
    expect(await balance('1124', tenantId)).toBe(after.summary.outstanding);
  });

  it('cancelling a receipt re-opens the invoices and reverses the posting', async () => {
    const l = await lease(leaseId);
    const res = await salma.post(
      `/real-estate/leases/${leaseId}/receipts/${l.receipts[0]!.id}/cancel`,
      { reason: 'Cheque bounced', version: l.version },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const after = res.body as LeaseDetail;
    expect(after.receipts[0]!.status).toBe('cancelled');
    expect(after.summary.paid).toBe('0.00');
    expect(after.invoices.every((i) => i.status === 'open')).toBe(true);
    expect(await balance('1124', tenantId)).toBe(after.summary.invoiced);
  });

  it('ending the lease stops billing; the lease is read in the rent roll', async () => {
    const l = await lease(leaseId);
    const future = await salma.post(`/real-estate/leases/${leaseId}/end`, {
      date: day(1),
      version: l.version,
    });
    expect(expectError(future, 400, 'VALIDATION_FAILED').details?.[0]?.code).toBe('future');
    const res = await salma.post(`/real-estate/leases/${leaseId}/end`, {
      date: TODAY,
      reason: 'Tenant moved out',
      version: l.version,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const ended = res.body as LeaseDetail;
    expect(ended).toMatchObject({ status: 'ended', endedOn: TODAY, endReason: 'Tenant moved out' });
    const rows = (await run(salma, 're.rent_roll', { status: 'ended' })).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ doc_no: ended.docNo, tenant_name: 'Karim Traders' });
    expect(new Decimal(rows[0]!['outstanding'] as string).toFixed(2)).toBe(
      ended.summary.outstanding,
    );
    const arrears = (await run(salma, 're.rent_arrears')).rows;
    expect(arrears.every((r) => r['lease_no'] === ended.docNo)).toBe(true);
  });
});

describe('real-estate reports (P5-16)', () => {
  it('the reports are listed and run from their views', async () => {
    const list = (await admin.get('/reports')).body as { items: { key: string }[] };
    const keys = list.items.map((i) => i.key);
    for (const k of [
      're.unit_availability',
      're.sales_register',
      're.booking_register',
      're.collection_register',
      're.dues_aging',
      're.collection_forecast',
      're.customer_statement',
      're.project_sales_collection',
      're.cancellation_register',
      're.commission_payable',
      're.landowner_allocation',
      're.budget_vs_actual',
      're.registration_handover',
      're.cheque_register',
      're.rent_roll',
      're.rent_arrears',
    ])
      expect(keys).toContain(k);
    for (const k of keys.filter((x) => x.startsWith('re.') && x !== 're.customer_statement'))
      await run(admin, k, {});
    const statement = await admin.post('/reports/re.customer_statement/run', {
      format: 'json',
      params: {},
    });
    expect(statement.status).toBe(400);
  });

  it('unit availability counts by project', async () => {
    const rows = (await run(admin, 're.unit_availability')).rows;
    const rm = rows.find((r) => r['project_name'] === 'River Mall')!;
    expect(rm).toBeDefined();
    expect(Number(rm['units'])).toBe(2);
    expect(Number(rm['not_on_offer'])).toBe(1);
    expect(Number(rm['available'])).toBe(1);
  });

  it('a project-scoped user sees only the projects assigned to them', async () => {
    const rows = (await run(salma, 're.unit_availability')).rows;
    expect(rows.map((r) => r['project_name'])).toEqual(['River Mall']);
    expect(
      (await run(admin, 're.unit_availability')).rows.map((r) => r['project_name']).sort(),
    ).toEqual(['North Plaza', 'River Mall']);
    expect(otherProjectId).toBeTruthy();
  });

  it('a report needs its own permission', async () => {
    const res = await salma.post('/reports/re.sales_register/run', { format: 'json', params: {} });
    expectError(res, 403, 'FORBIDDEN');
  });

  it('the management dashboard shows its widgets', async () => {
    const res = await admin.get('/dashboards/re.management');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const widgets = (res.body as { widgets: { key: string; error: unknown }[] }).widgets;
    expect(widgets.map((w) => w.key)).toContain('available');
    expect(widgets.every((w) => w.error === null)).toBe(true);
  });
});
