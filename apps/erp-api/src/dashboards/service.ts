// Dashboards (03 §2, 04 §3.1 Studio "Dashboards", P2-16). Per-role = by permission: a user sees
// the dashboards they hold `dashboard.<key>` for, and in each only the widgets whose report they
// may run (`report.<key>`) — with their own row scope and field access (the report engine).
// The date range (the dashboard's preset, or from/to) goes to every widget as `from`/`to`;
// KPIs total their value column and compare with the previous period or the same period last
// year — exactly (Decimal).
import { addDays, AppError, Decimal, todayIn } from '@nexus/contracts';
import type { Dashboard } from '@nexus/core-metadata';
import { dateRange } from '@nexus/db';
import type { Request } from 'express';

import type { EntityService } from '../entities/service.js';
import type { ReportService } from '../reports/service.js';

function shiftYears(date: string, years: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return `${y + years}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

const days = (from: string, to: string) =>
  Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function total(rows: Record<string, unknown>[], column: string): string | null {
  let sum = new Decimal(0);
  let any = false;
  for (const r of rows) {
    const v = r[column];
    if (v === null || v === undefined || v === '') continue;
    try {
      sum = sum.plus(new Decimal(v as string | number));
      any = true;
    } catch {
      // not numeric
    }
  }
  return any ? sum.toString() : null;
}

export class DashboardService {
  constructor(
    private readonly entities: EntityService,
    private readonly reports: ReportService,
  ) {}

  async list(req: Request) {
    const models = await this.entities.models(req.ctx.tenantId!);
    const items = [];
    for (const d of models.metadata.dashboards) {
      if (await req.ctx.can(`dashboard.${d.key}`)) items.push({ key: d.key, label: d.label });
    }
    return { items };
  }

  async data(
    req: Request,
    key: string,
    range: { from?: string | undefined; to?: string | undefined },
  ) {
    const models = await this.entities.models(req.ctx.tenantId!);
    const dashboard: Dashboard | undefined = models.metadata.dashboards.find((d) => d.key === key);
    if (!dashboard) throw new AppError('NOT_FOUND', `No dashboard "${key}"`);
    if (!(await req.ctx.can(`dashboard.${key}`)))
      throw new AppError('FORBIDDEN', 'You don’t have permission to see this dashboard');
    const today = todayIn();
    const [presetFrom, presetEnd] = dateRange(dashboard.dateRange, today);
    const from = range.from ?? presetFrom;
    const to = range.to ?? addDays(presetEnd, -1);
    if (from > to)
      throw new AppError('VALIDATION_FAILED', 'The start is after the end', {
        details: [{ path: 'query.from', code: 'invalid', message: 'From must be on or before to' }],
      });

    const widgets = [];
    for (const w of dashboard.widgets) {
      if (!(await req.ctx.can(`report.${w.report}`))) continue; // not for this user: absent, not empty
      const report = models.metadata.reports.find((r) => r.key === w.report);
      const base = {
        key: w.key,
        type: w.type,
        title: w.title,
        layout: w.layout,
        link: w.link ?? null,
        report: w.report,
        chart: report?.chart ?? null,
      };
      try {
        const params = { ...w.params, from, to };
        const result = await this.reports.run(
          req,
          w.report,
          params,
          w.type === 'chart' ? 50 : w.type === 'kpi' ? 1000 : 10,
        );
        const columns = result.columns.map((c) => ({
          key: c.key,
          label: c.label,
          format: c.format ?? null,
        }));
        let value: string | null = null;
        let previous: string | null = null;
        let format: string | null = null;
        if (w.type === 'kpi' && w.value) {
          value = total(result.rows, w.value);
          format = columns.find((c) => c.key === w.value)?.format ?? null;
          if (w.compareTo) {
            const span = days(from, to) + 1;
            const [pf, pt] =
              w.compareTo === 'last_year'
                ? [shiftYears(from, -1), shiftYears(to, -1)]
                : [addDays(from, -span), addDays(from, -1)];
            previous = total(
              (await this.reports.run(req, w.report, { ...w.params, from: pf, to: pt }, 1000)).rows,
              w.value,
            );
          }
        }
        widgets.push({
          ...base,
          columns,
          rows: w.type === 'kpi' ? [] : result.rows,
          value,
          previous,
          format,
          error: null,
        });
      } catch (error) {
        widgets.push({
          ...base,
          columns: [],
          rows: [],
          value: null,
          previous: null,
          format: null,
          error: error instanceof AppError ? error.message : 'This widget could not load',
        });
      }
    }
    return {
      key,
      label: dashboard.label,
      refreshSeconds: dashboard.refreshSeconds,
      range: { from, to, preset: dashboard.dateRange },
      widgets,
    };
  }
}
