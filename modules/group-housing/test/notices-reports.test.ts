// Reminder facts and the metadata of the reports, dashboard and default automations (§12, §16).
import { describe, expect, it } from 'vitest';

import { manifest } from '../src/manifest.js';
import { FEATURE_AUTOMATIONS, noticeMessageTemplates } from '../src/metadata-notices.js';
import { companyDashboard, FEATURE_REPORTS, ghReports } from '../src/metadata-reports.js';
import { dueFacts, lastDayOf } from '../src/notice-service.js';

describe('lastDayOf', () => {
  it('knows month lengths and leap years', () => {
    expect(lastDayOf('2026-12')).toBe('2026-12-31');
    expect(lastDayOf('2026-02')).toBe('2026-02-28');
    expect(lastDayOf('2028-02')).toBe('2028-02-29');
    expect(lastDayOf('2026-04')).toBe('2026-04-30');
  });
});

describe('dueFacts', () => {
  const rows = [
    { month: '2026-10-01', open: '10000.00' },
    { month: '2026-11-01', open: '2500.50' },
    { month: '2026-12-01', open: '10000.00' },
    { month: '2027-01-01', open: '10000.00' },
  ];

  it('overdue = months before this one; next due = this month, due on its last day', () => {
    expect(dueFacts(rows, '2026-12-08')).toEqual({
      overdueAmount: '12500.50',
      overdueMonths: 2,
      nextDueMonth: '2026-12',
      nextDueDate: '2026-12-31',
      nextDueAmount: '10000.00',
      daysToNextDue: 23,
    });
  });

  it('adds every open row of the next month (extra calls too), in any order', () => {
    const f = dueFacts(
      [
        { month: '2027-01-01', open: '10000.00' },
        { month: '2026-12-01', open: '400.00' },
        { month: '2026-12-01', open: '10000.00' },
      ],
      '2026-12-31',
    );
    expect(f).toMatchObject({ nextDueAmount: '10400.00', daysToNextDue: 0, overdueMonths: 0 });
  });

  it('nothing open: nothing due', () => {
    expect(dueFacts([], '2026-12-08')).toEqual({
      overdueAmount: '0.00',
      overdueMonths: 0,
      nextDueMonth: null,
      nextDueDate: null,
      nextDueAmount: null,
      daysToNextDue: null,
    });
  });
});

describe('reports and the company dashboard', () => {
  it('every report reads a gh view, is scoped by project and says what it covers', () => {
    for (const r of ghReports) {
      expect(r.key.startsWith('gh.')).toBe(true);
      expect('sqlView' in r.source && r.source.sqlView.startsWith('rpt_gh_')).toBe(true);
      expect('sqlView' in r.source && r.source.scope).toEqual({
        permission: 'gh.report.read',
        project: 'project_id',
      });
      expect(r.description?.bn).toMatch(/[ঀ-৿]/);
    }
  });

  it('the land sales report states its earnings method', () => {
    const sales = ghReports.find((r) => r.key === 'gh.land_sales')!;
    expect(sales.description?.en).toContain('Earnings method: on sale');
    expect(sales.label.en).toContain('earned on sale');
  });

  it('dashboard widgets read declared reports; KPI tiles name a report column', () => {
    const keys = new Map(ghReports.map((r) => [r.key, r]));
    for (const w of companyDashboard.widgets) {
      const r = keys.get(w.report);
      expect(r, w.key).toBeDefined();
      if (w.type === 'kpi') expect(r!.columns.map((c) => c.key)).toContain(w.value);
    }
  });

  it('features own the reports, widgets and automations that go with them', () => {
    const owned = (kind: 'reports' | 'dashboardWidgets' | 'automations') =>
      manifest.features.flatMap((f) => f.owns[kind]);
    expect(owned('reports').sort()).toEqual(Object.values(FEATURE_REPORTS).flat().sort());
    expect(owned('automations').sort()).toEqual(Object.values(FEATURE_AUTOMATIONS).flat().sort());
    // The funding widgets go with the funding feature.
    const funding = manifest.features.find((f) => f.key === 'group_housing.funding')!;
    expect(funding.owns.dashboardWidgets).toContain('gh.company_home.received');
    // Pipeline and needs attention stay with the module.
    expect(owned('reports')).not.toContain('gh.pipeline');
    expect(owned('reports')).not.toContain('gh.needs_attention');
  });

  it('message templates of the notices have EN and BN defaults', () => {
    for (const m of noticeMessageTemplates) {
      for (const channel of Object.values(m.defaults ?? {})) {
        expect(channel?.en?.body.length).toBeGreaterThan(10);
        expect(channel?.bn?.body).toMatch(/[ঀ-৿]/);
      }
    }
    expect(manifest.metadata.automations.map((a) => a.key)).toEqual(
      expect.arrayContaining(['gh.installment_reminder_sms', 'gh.overdue_reminder']),
    );
  });
});
