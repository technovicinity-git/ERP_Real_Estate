// Dashboards API contracts (docs/07 §4.5 `GET /dashboards/:key`, P2-16).
import { z } from 'zod';

const I18n = z.object({ en: z.string(), bn: z.string().optional() });

export const DashboardListResponseSchema = z.object({
  items: z.array(z.object({ key: z.string(), label: I18n })),
});

export const DashboardQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export const DashboardWidgetDataSchema = z.object({
  key: z.string(),
  type: z.enum(['kpi', 'chart', 'list', 'table']),
  title: I18n,
  layout: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  link: z.string().nullable(),
  report: z.string(),
  columns: z.array(z.object({ key: z.string(), label: I18n, format: z.string().nullable() })),
  rows: z.array(z.record(z.string(), z.unknown())),
  chart: z
    .object({ type: z.enum(['bar', 'line', 'pie']), x: z.string(), y: z.array(z.string()) })
    .nullable(),
  /** KPI: the value column's total, and the comparison period's. */
  value: z.string().nullable(),
  previous: z.string().nullable(),
  format: z.string().nullable(),
  /** The widget couldn't run (shown in its tile; the others still load). */
  error: z.string().nullable(),
});
export type DashboardWidgetData = z.infer<typeof DashboardWidgetDataSchema>;

export const DashboardDataResponseSchema = z.object({
  key: z.string(),
  label: I18n,
  refreshSeconds: z.number().int(),
  range: z.object({ from: z.string(), to: z.string(), preset: z.string() }),
  widgets: z.array(DashboardWidgetDataSchema),
});
export type DashboardDataResponse = z.infer<typeof DashboardDataResponseSchema>;
