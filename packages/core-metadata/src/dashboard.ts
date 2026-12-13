// Dashboards (docs/03 §2, 08 reports §A, P2-01): a 12-column grid of widgets whose data comes
// from report definitions (P2-16). Access: `dashboard.<key>`; each widget also needs its
// report's `report.<key>`.
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { ObjectKeySchema, uniqueBy } from './keys.js';
import { MenuPathSchema } from './menu.js';

const Col = z.number().int().min(0).max(11);
const Span = z.number().int().min(1).max(12);

export const DashboardWidgetSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]*$/),
    type: z.enum(['kpi', 'chart', 'list', 'table']),
    title: I18nTextSchema,
    /** Report supplying the data. */
    report: ObjectKeySchema,
    /** kpi: the column shown (and an optional comparison). */
    value: z
      .string()
      .regex(/^[a-z][a-z0-9_]*$/)
      .optional(),
    compareTo: z.enum(['previous_period', 'last_year']).optional(),
    /** Fixed report parameters (the dashboard date range is passed as `from`/`to`). */
    params: z.record(z.string(), z.unknown()).default({}),
    /** Clicking the widget opens this app route. */
    link: MenuPathSchema.optional(),
    layout: z.object({
      x: Col,
      y: z.number().int().min(0).max(100),
      w: Span,
      h: z.number().int().min(1).max(12),
    }),
  })
  .superRefine((w, ctx) => {
    if (w.type === 'kpi' && !w.value) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: 'A KPI widget names the value column',
      });
    }
    if (w.layout.x + w.layout.w > 12) {
      ctx.addIssue({
        code: 'custom',
        path: ['layout', 'w'],
        message: 'The widget goes past the 12-column grid',
      });
    }
  });

export const DashboardSchema = z
  .object({
    key: ObjectKeySchema,
    label: I18nTextSchema,
    /** Seconds; 0 = no auto refresh. */
    refreshSeconds: z.number().int().min(0).max(86_400).default(0),
    dateRange: z
      .enum(['today', 'this_week', 'this_month', 'this_quarter', 'this_year', 'last_30_days'])
      .default('this_month'),
    widgets: z.array(DashboardWidgetSchema).min(1).max(40),
  })
  .superRefine((d, ctx) => {
    uniqueBy(d.widgets, (w) => w.key, ctx, ['widgets'], 'widget');
  });
export type Dashboard = z.infer<typeof DashboardSchema>;
export type DashboardInput = z.input<typeof DashboardSchema>;
