import { describe, expect, it } from 'vitest';

import { manifest } from '../src/manifest.js';
import { lease } from '../src/metadata-rental.js';
import { FEATURE_REPORTS, managementDashboard, reReports } from '../src/metadata-reports.js';
import { allocateRent, duePeriods, leasePeriods, rentOn } from '../src/rules.js';

describe('lease periods', () => {
  it('bills the start month on the start date when the billing day has passed', () => {
    const p = leasePeriods('2026-01-15', '2026-04-14', 5);
    expect(p).toEqual([
      { period: '2026-01', invoiceDate: '2026-01-15' },
      { period: '2026-02', invoiceDate: '2026-02-05' },
      { period: '2026-03', invoiceDate: '2026-03-05' },
      { period: '2026-04', invoiceDate: '2026-04-05' },
    ]);
  });

  it('bills on the billing day when it comes after the start, across the year end', () => {
    const p = leasePeriods('2026-11-01', '2027-01-31', 10);
    expect(p.map((x) => x.invoiceDate)).toEqual(['2026-11-10', '2026-12-10', '2027-01-10']);
    expect(leasePeriods('2026-05-01', '2026-04-30', 1)).toEqual([]);
  });

  it('only months whose billing day came, after the last one invoiced (idempotent)', () => {
    const lease = { startDate: '2026-01-15', lastDate: '2026-12-31', billingDay: 5 };
    expect(duePeriods(lease, null, '2026-03-04').map((p) => p.period)).toEqual([
      '2026-01',
      '2026-02',
    ]);
    expect(duePeriods(lease, '2026-02', '2026-03-05').map((p) => p.period)).toEqual(['2026-03']);
    expect(duePeriods(lease, '2026-03', '2026-03-31')).toEqual([]);
    // ended early: nothing after the month of the last day
    expect(
      duePeriods({ ...lease, lastDate: '2026-02-20' }, null, '2026-06-30').map((p) => p.period),
    ).toEqual(['2026-01', '2026-02']);
  });
});

describe('rent escalation', () => {
  it('raises the rent on every full lease year, compounded, to the paisa', () => {
    expect(rentOn('25000', '5', '2026-03-10', '2027-03-09')).toBe('25000.00');
    expect(rentOn('25000', '5', '2026-03-10', '2027-03-10')).toBe('26250.00');
    expect(rentOn('25000', '5', '2026-03-10', '2028-03-10')).toBe('27562.50');
    expect(rentOn('33333.33', '7.5', '2026-01-01', '2027-01-01')).toBe('35833.33');
    expect(rentOn('25000', '0', '2026-03-10', '2036-03-10')).toBe('25000.00');
  });
});

describe('rent receipts', () => {
  const invoices = [
    { id: 'b', dueDate: '2026-02-05', docNo: 'RI-2', total: '30000.00', paid: '0.00' },
    { id: 'a', dueDate: '2026-01-15', docNo: 'RI-1', total: '30000.00', paid: '10000.00' },
    { id: 'd', dueDate: '2026-01-15', docNo: 'RI-0', total: '50000.00', paid: '50000.00' },
  ];

  it('pays the oldest invoices first, part-paying the last one', () => {
    expect(allocateRent('35000', invoices)).toEqual({
      lines: [
        { invoiceId: 'a', amount: '20000.00', full: true },
        { invoiceId: 'b', amount: '15000.00', full: false },
      ],
      over: '0.00',
    });
  });

  it('reports what is more than the tenant owes', () => {
    expect(allocateRent('50000.50', invoices).over).toBe('0.50');
  });
});

describe('rental and report metadata', () => {
  it('declares the lease, its feature and the reports', () => {
    expect(lease.fields.find((f) => f.key === 'billing_day')?.validation).toEqual({
      min: 1,
      max: 28,
    });
    const rental = manifest.features.find((f) => f.key === 'real_estate.rental')!;
    expect(rental.owns.entities).toContain('real_estate.lease');
    expect(rental.owns.reports).toEqual([...FEATURE_REPORTS.rental]);
    const keys = new Set(manifest.metadata.reports.map((r) => r.key));
    for (const owned of Object.values(FEATURE_REPORTS)) {
      for (const k of owned) expect(keys.has(k)).toBe(true);
    }
    expect(reReports.length).toBeGreaterThanOrEqual(18);
  });

  it('scopes every report view by project with a read permission', () => {
    for (const r of manifest.metadata.reports) {
      expect('sqlView' in r.source).toBe(true);
      const src = r.source as { sqlView: string; scope?: { permission: string; project?: string } };
      expect(src.sqlView).toMatch(/^rpt_re_/);
      expect(src.scope?.project).toBe('project_id');
      expect(src.scope?.permission).toMatch(/^re\.[a-z_]+\.read$/);
    }
  });

  it('dashboard widgets use the module reports', () => {
    const keys = new Set(reReports.map((r) => r.key));
    for (const w of managementDashboard.widgets) expect(keys.has(w.report)).toBe(true);
    expect(manifest.metadata.dashboards.map((d) => d.key)).toEqual(['re.management']);
  });
});
