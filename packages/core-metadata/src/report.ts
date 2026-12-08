// Report definitions (docs/03 §12, P2-01). Compiled to parameterised SQL by a whitelisted query
// builder (P2-15): columns and filters name entity fields; free SQL exists only as a
// vendor-shipped `sqlView` (a view name, never SQL text). Access: `report.<key>`.
import { z } from 'zod';

import { FieldTypeSchema } from './entity.js';
import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, FieldRefSchema, ObjectKeySchema, uniqueBy } from './keys.js';

const ParamKey = z.string().regex(/^[a-z][a-z0-9_]*$/);

/** A column expression: a field path, or an aggregate of one (`sum(amount)`, `count(*)`). */
const ColumnExpr = z
  .string()
  .max(130)
  .regex(
    /^((sum|count|avg|min|max)\(([a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2}|\*)\)|[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,2})$/,
    'Use a field path or sum/count/avg/min/max(field)',
  );

export const REPORT_FILTER_OPS = [
  'eq',
  'ne',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'between',
  'contains',
  'is_null',
  'not_null',
] as const;

export const ReportDefinitionSchema = z
  .object({
    key: ObjectKeySchema,
    label: I18nTextSchema,
    /** What the figures cover, shown in the report index (P5b-13). */
    description: I18nTextSchema.optional(),
    category: z.string().regex(/^[a-z][a-z0-9_]*$/),
    source: z.union([
      z.strictObject({
        entity: EntityKeySchema,
        joins: z
          .array(z.object({ path: FieldRefSchema, type: z.enum(['inner', 'left']) }))
          .max(10)
          .default([]),
      }),
      /** A vendor SQL view shipped with a module migration (`rpt_trial_balance`). */
      z.strictObject({
        sqlView: z.string().regex(/^[a-z][a-z0-9_]{1,62}$/),
        /**
         * Row scope of the view (P5-16): the permission whose grant scope limits the rows (e.g.
         * `re.sale.read` — project-scoped users see their projects) and the view's columns for
         * it. Without it a view is limited to the tenant and company only. Scope kinds the view
         * has no column for match nothing (fail closed).
         */
        scope: z
          .strictObject({
            permission: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/),
            project: z
              .string()
              .regex(/^[a-z][a-z0-9_]{0,62}$/)
              .optional(),
            owner: z
              .string()
              .regex(/^[a-z][a-z0-9_]{0,62}$/)
              .optional(),
          })
          .optional(),
      }),
    ]),
    columns: z
      .array(
        z.object({
          key: ParamKey,
          expr: ColumnExpr,
          label: I18nTextSchema,
          format: z.enum(['text', 'number', 'money', 'percent', 'date', 'datetime']).optional(),
          aggregate: z.enum(['sum', 'count', 'avg', 'min', 'max']).optional(),
        }),
      )
      .min(1)
      .max(60),
    filters: z
      .array(
        z.object({
          field: FieldRefSchema,
          op: z.enum(REPORT_FILTER_OPS),
          /** The parameter supplying the value; none = fixed (`is_null`) or always-on. */
          param: ParamKey.optional(),
          required: z.boolean().optional(),
        }),
      )
      .max(30)
      .default([]),
    params: z
      .array(
        z.object({
          key: ParamKey,
          type: FieldTypeSchema,
          label: I18nTextSchema,
          default: z.unknown().optional(),
          /** select params: their options' source. */
          lookupEntity: EntityKeySchema.optional(),
        }),
      )
      .max(20)
      .default([]),
    groupBy: z.array(FieldRefSchema).max(5).default([]),
    orderBy: z
      .array(z.object({ expr: ColumnExpr, dir: z.enum(['asc', 'desc']) }))
      .max(5)
      .default([]),
    chart: z
      .object({
        type: z.enum(['bar', 'line', 'pie']),
        /** Column keys. */
        x: ParamKey,
        y: z.array(ParamKey).min(1).max(6),
      })
      .optional(),
  })
  .superRefine((r, ctx) => {
    uniqueBy(r.columns, (c) => c.key, ctx, ['columns'], 'column');
    uniqueBy(r.params, (p) => p.key, ctx, ['params'], 'parameter');
    const params = new Set(r.params.map((p) => p.key));
    r.filters.forEach((f, i) => {
      if (f.param && !params.has(f.param)) {
        ctx.addIssue({
          code: 'custom',
          path: ['filters', i, 'param'],
          message: `No parameter "${f.param}"`,
        });
      }
    });
    if (r.chart) {
      const cols = new Set(r.columns.map((c) => c.key));
      [r.chart.x, ...r.chart.y].forEach((k, i) => {
        if (!cols.has(k)) {
          ctx.addIssue({
            code: 'custom',
            path: ['chart', i === 0 ? 'x' : 'y'],
            message: `No column "${k}"`,
          });
        }
      });
    }
  });
export type ReportDefinition = z.infer<typeof ReportDefinitionSchema>;
export type ReportDefinitionInput = z.input<typeof ReportDefinitionSchema>;
