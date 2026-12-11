// Reports API contracts (docs/07 §4.5, 03 §12, P2-15).
import { z } from 'zod';

const I18n = z.object({ en: z.string(), bn: z.string().optional() });
const ColumnFormat = z.enum(['text', 'number', 'money', 'percent', 'date', 'datetime']).nullable();

export const ReportSummarySchema = z.object({
  key: z.string(),
  label: I18n,
  /** What the figures cover (report index). */
  description: I18n.nullable().default(null),
  category: z.string(),
  params: z.array(
    z.object({
      key: z.string(),
      type: z.string(),
      label: I18n,
      default: z.unknown().optional(),
      lookupEntity: z.string().optional(),
      required: z.boolean(),
    }),
  ),
  columns: z.array(z.object({ key: z.string(), label: I18n, format: ColumnFormat })),
  chart: z
    .object({ type: z.enum(['bar', 'line', 'pie']), x: z.string(), y: z.array(z.string()) })
    .nullable(),
});
export type ReportSummary = z.infer<typeof ReportSummarySchema>;
export const ReportListResponseSchema = z.object({ items: z.array(ReportSummarySchema) });

export const REPORT_RUN_FORMATS = ['json', 'csv', 'xlsx', 'pdf'] as const;
export const RunReportRequestSchema = z.object({
  params: z.record(z.string(), z.unknown()).default({}),
  format: z.enum(REPORT_RUN_FORMATS).default('json'),
});
export type RunReportRequest = z.input<typeof RunReportRequestSchema>;

export const ReportDataSchema = z.object({
  columns: z.array(
    z.object({
      key: z.string(),
      label: I18n,
      format: ColumnFormat,
      aggregate: z.string().nullable(),
    }),
  ),
  rows: z.array(z.record(z.string(), z.unknown())),
  truncated: z.boolean(),
});
export type ReportData = z.infer<typeof ReportDataSchema>;

/** PDF (and very large) exports run in the worker. */
export const ReportJobResponseSchema = z.object({ jobId: z.uuid() });

export const ReportScheduleSchema = z.object({
  id: z.uuid(),
  reportKey: z.string(),
  name: z.string(),
  cron: z.string(),
  params: z.record(z.string(), z.unknown()),
  format: z.enum(['xlsx', 'csv', 'pdf']),
  recipients: z.array(z.email()),
  active: z.boolean(),
  lastRunAt: z.string().nullable(),
  lastStatus: z.string().nullable(),
  version: z.number().int(),
});
export type ReportSchedule = z.infer<typeof ReportScheduleSchema>;
export const ReportSchedulesResponseSchema = z.object({ items: z.array(ReportScheduleSchema) });
export const CreateReportScheduleRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  cron: z.string().trim().max(100),
  params: z.record(z.string(), z.unknown()).default({}),
  format: z.enum(['xlsx', 'csv', 'pdf']).default('xlsx'),
  recipients: z.array(z.email()).min(1).max(20),
  active: z.boolean().default(true),
});
export const UpdateReportScheduleRequestSchema = CreateReportScheduleRequestSchema.partial().extend(
  {
    version: z.number().int().min(1),
  },
);

export const EntityExportQuerySchema = z.object({
  format: z.enum(['csv', 'xlsx']).default('xlsx'),
  filter: z.string().max(10_000).optional(),
  sort: z.string().max(500).optional(),
  q: z.string().trim().max(200).optional(),
});
