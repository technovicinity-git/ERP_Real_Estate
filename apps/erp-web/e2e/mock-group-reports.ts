// Group housing overview and report index (P5b-13) for e2e: the module's real company dashboard
// and report definitions (labels, descriptions, columns, layout) with figures of a sample company.
import { companyDashboard, ghReports } from '@nexus/module-group-housing';
import type { Route } from '@playwright/test';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

/** KPI values of the sample company (pipeline, this month's collection, attention). */
const VALUES: Record<string, string> = {
  acquiring: '2',
  selling: '3',
  groups: '4',
  decisions: '1',
  projects: '1',
  construction: '2',
  allocation: '1',
  closed: '0',
  due: '2450000.00',
  paid: '1980000.00',
  still_due: '470000.00',
  received: '2215000.00',
  overdue_members: '3',
  tasks_blocked: '1',
  plan_approvals: '1',
  replacement_approvals: '0',
  overrun_approvals: '0',
  decisions_due: '1',
  reconciliation: '0',
};

const ROWS: Record<string, Record<string, unknown>[]> = {
  'gh.collection_status': [
    {
      project_name: 'Green Valley',
      due_amount: '1450000.00',
      paid_amount: '1210000.00',
      still_due: '240000.00',
      collected: '1355000.00',
    },
    {
      project_name: 'Lake Side',
      due_amount: '1000000.00',
      paid_amount: '770000.00',
      still_due: '230000.00',
      collected: '860000.00',
    },
  ],
  'gh.defaulters': [
    { member_name: 'Rahim Uddin', project_name: 'Green Valley', overdue: '140000.00' },
    { member_name: 'Karim Mia', project_name: 'Lake Side', overdue: '70000.00' },
    { member_name: 'Shirin Sultana', project_name: 'Green Valley', overdue: '35000.00' },
  ],
};

const summary = (r: (typeof ghReports)[number]) => ({
  key: r.key,
  label: r.label,
  description: r.description ?? null,
  category: r.category,
  params: (r.params ?? []).map((p) => ({ ...p, required: false })),
  columns: r.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
  chart: r.chart ?? null,
});

export class MockGroupReports {
  /** Serve the group-housing reports in `/reports` (off: other specs keep their own). */
  on = false;

  claims(path: string) {
    return path === '/dashboards/gh.company_home' || (this.on && path === '/reports');
  }

  handle(route: Route, path: string) {
    if (path === '/reports') return json(route, 200, { items: ghReports.map(summary) });
    const reports = new Map(ghReports.map((r) => [r.key, summary(r)]));
    return json(route, 200, {
      key: companyDashboard.key,
      label: companyDashboard.label,
      refreshSeconds: companyDashboard.refreshSeconds,
      range: { from: '2026-12-01', to: '2026-12-31', preset: 'this_month' },
      widgets: companyDashboard.widgets.map((w) => {
        const r = reports.get(w.report)!;
        const kpi = w.type === 'kpi';
        return {
          key: w.key,
          type: w.type,
          title: w.title,
          layout: w.layout,
          link: w.link ?? null,
          report: w.report,
          columns: kpi ? [] : r.columns,
          rows: kpi ? [] : (ROWS[w.report] ?? []),
          chart: kpi ? null : r.chart,
          value: kpi ? (VALUES[w.key] ?? '0') : null,
          previous: null,
          format: kpi ? (r.columns.find((c) => c.key === w.value)?.format ?? null) : null,
          error: null,
        };
      }),
    });
  }
}
