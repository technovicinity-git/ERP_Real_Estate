// Number series API shapes (docs/03 §10, 07 /admin/number-series, P1-09).
import { z } from 'zod';

import { LabelSchema } from './admin.js';

const Uuid = z.uuid();
const IsoDate = z.iso.date();
const IsoDateTime = z.iso.datetime({ offset: true });

export const RESET_POLICY_OPTIONS = ['never', 'yearly', 'fiscal_yearly', 'monthly'] as const;
export const ResetPolicySchema = z.enum(RESET_POLICY_OPTIONS);
export type ResetPolicyValue = z.infer<typeof ResetPolicySchema>;

/** `{FY}` styles: long 2026-27, full 2026-2027, compact 2627, fy_end FY27, start 2026. */
export const FISCAL_YEAR_LABEL_OPTIONS = ['long', 'full', 'compact', 'fy_end', 'start'] as const;
export const FiscalYearLabelSchema = z.enum(FISCAL_YEAR_LABEL_OPTIONS);
export type FiscalYearLabelValue = z.infer<typeof FiscalYearLabelSchema>;

export const SeriesKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_.-]{0,63}$/, 'key_format');
export const SeriesFormatSchema = z.string().trim().min(1).max(64);

/** Format problems (field `format`): codes match `validateFormat` in core-numbering. */
export const FormatProblemSchema = z.object({ code: z.string(), value: z.string().optional() });
export type FormatProblem = z.infer<typeof FormatProblemSchema>;

export const DocumentTypeViewSchema = z.object({
  key: z.string(),
  label: LabelSchema,
  module: z.string(),
  prefix: z.string(),
  defaultFormat: z.string(),
  defaultReset: ResetPolicySchema,
});
export type DocumentTypeView = z.infer<typeof DocumentTypeViewSchema>;

export const DocumentTypesResponseSchema = z.object({ items: z.array(DocumentTypeViewSchema) });
export type DocumentTypesResponse = z.infer<typeof DocumentTypesResponseSchema>;

export const NumberSeriesViewSchema = z.object({
  id: Uuid,
  version: z.number().int(),
  companyId: Uuid,
  key: z.string(),
  name: z.string(),
  docType: z.string(),
  /** False when the document type's module/feature is off: the series issues nothing. */
  docTypeEnabled: z.boolean(),
  format: z.string(),
  resetPolicy: ResetPolicySchema,
  branch: z.object({ id: Uuid, code: z.string(), name: z.string() }).nullable(),
  startValue: z.number().int().min(1),
  active: z.boolean(),
  /** Has issued numbers: format, reset, branch, type and start value are locked. */
  inUse: z.boolean(),
  /** Next number for today (null when the format needs a branch/project value). */
  nextNumber: z.string().nullable(),
  /** Last number issued in today's period (0 = none). */
  lastValue: z.number().int().min(0),
  periodKey: z.string(),
  updatedAt: IsoDateTime,
});
export type NumberSeriesView = z.infer<typeof NumberSeriesViewSchema>;

export const NumberSeriesListResponseSchema = z.object({
  items: z.array(NumberSeriesViewSchema),
  settings: z.object({
    companyId: Uuid,
    fiscalYearLabel: FiscalYearLabelSchema,
    /** Month the fiscal year starts (1–12). */
    fiscalYearStart: z.number().int().min(1).max(12),
  }),
  /** The company's branches, for branch-specific series. */
  branches: z.array(z.object({ id: Uuid, code: z.string(), name: z.string() })),
});
export type NumberSeriesListResponse = z.infer<typeof NumberSeriesListResponseSchema>;

export const NumberSeriesResponseSchema = z.object({ series: NumberSeriesViewSchema });
export type NumberSeriesResponse = z.infer<typeof NumberSeriesResponseSchema>;

/** Series belong to the request's company (X-Company-Id). */
export const CreateNumberSeriesRequestSchema = z.object({
  key: SeriesKeySchema,
  name: z.string().trim().min(1).max(120),
  docType: z.string().min(1),
  format: SeriesFormatSchema,
  resetPolicy: ResetPolicySchema,
  branchId: Uuid.nullable().default(null),
  startValue: z.number().int().min(1).max(999_999_999_999).default(1),
  active: z.boolean().default(true),
});
export type CreateNumberSeriesRequest = z.input<typeof CreateNumberSeriesRequestSchema>;

export const UpdateNumberSeriesRequestSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  active: z.boolean().optional(),
  // Numbering fields: refused once the series is in use (409 INVALID_STATE `series_in_use`).
  docType: z.string().min(1).optional(),
  format: SeriesFormatSchema.optional(),
  resetPolicy: ResetPolicySchema.optional(),
  branchId: Uuid.nullable().optional(),
  startValue: z.number().int().min(1).max(999_999_999_999).optional(),
});
export type UpdateNumberSeriesRequest = z.input<typeof UpdateNumberSeriesRequestSchema>;

export const PreviewNumberFormatRequestSchema = z.object({
  docType: z.string().min(1),
  format: z.string().max(200),
  resetPolicy: ResetPolicySchema,
  branchId: Uuid.nullable().default(null),
  startValue: z.number().int().min(1).max(999_999_999_999).default(1),
  date: IsoDate.optional(),
});
export type PreviewNumberFormatRequest = z.input<typeof PreviewNumberFormatRequestSchema>;

export const PreviewNumberFormatResponseSchema = z.object({
  /** The first number this format would print (null while the format has problems). */
  sample: z.string().nullable(),
  problems: z.array(FormatProblemSchema),
});
export type PreviewNumberFormatResponse = z.infer<typeof PreviewNumberFormatResponseSchema>;

export const NumberingSettingsRequestSchema = z.object({ fiscalYearLabel: FiscalYearLabelSchema });
export type NumberingSettingsRequest = z.infer<typeof NumberingSettingsRequestSchema>;

export const NumberingSettingsResponseSchema = z.object({
  companyId: Uuid,
  fiscalYearLabel: FiscalYearLabelSchema,
});
export type NumberingSettingsResponse = z.infer<typeof NumberingSettingsResponseSchema>;
