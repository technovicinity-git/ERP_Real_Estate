// Studio (docs/04 §3, §3.4, §4; P3-07/P3-08/P3-12): an instance's draft overlay, validation
// against the base metadata of its runtime version and license selection, publishing signed
// packages, rollback, starter templates and copying between instances.
import { z } from 'zod';

import { ClientSchema, FeatureSelectionSchema, InstanceSchema } from './records.js';

const Json = z.record(z.string(), z.unknown());

export const StudioIssueSchema = z.object({
  level: z.enum(['error', 'warning']),
  /** Index of the operation that caused it, when one did. */
  op: z.number().int().optional(),
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type StudioIssue = z.infer<typeof StudioIssueSchema>;

export const PackageRecordSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  hash: z.string(),
  kid: z.string(),
  requiresRuntime: z.string(),
  notes: z.string().nullable(),
  status: z.enum(['published', 'applied', 'failed']),
  rollbackOf: z.number().int().nullable(),
  operations: z.number().int(),
  report: Json.nullable(),
  publishedAt: z.string(),
  appliedAt: z.string().nullable(),
});
export type PackageRecord = z.infer<typeof PackageRecordSchema>;

const CodeRefSchema = z.object({
  key: z.string(),
  label: z.object({ en: z.string(), bn: z.string().optional() }),
  entity: z.string().optional(),
  module: z.string(),
});

export const StudioContextSchema = z.object({
  instance: InstanceSchema,
  client: ClientSchema,
  /** Runtime version the base metadata belongs to; packages require `>=` it. */
  runtimeVersion: z.string(),
  requiresRuntime: z.string(),
  /** Where the module selection comes from: the instance's live license, else the active subscription. */
  selectionSource: z.enum(['license', 'subscription']),
  selection: FeatureSelectionSchema,
  /** Entity definitions of the licensed base (before the draft). */
  baseEntities: z.array(Json),
  /** Entity definitions after the draft (what the client will get), even with errors. */
  effectiveEntities: z.array(Json),
  /**
   * The licensed base metadata (`MetadataBundle`: entities, forms, views, workflows, automations,
   * reports, dashboards, menu, print templates, number series, role templates, settings,
   * translations…). Designers merge the draft over it locally for instant feedback.
   */
  base: Json,
  /** Components and hooks declared by the active modules (designer pickers). */
  codeRefs: z.object({
    components: z.array(CodeRefSchema),
    hooks: z.array(CodeRefSchema),
  }),
  /** Permission keys of this installation (role template editor). */
  permissions: z.array(
    z.object({
      key: z.string(),
      label: z.object({ en: z.string(), bn: z.string().optional() }),
      module: z.string(),
    }),
  ),
  draft: z.object({
    operations: z.array(Json),
    version: z.number().int(),
    updatedAt: z.string().nullable(),
  }),
  issues: z.array(StudioIssueSchema),
  published: PackageRecordSchema.nullable(),
});
export type StudioContext = z.infer<typeof StudioContextSchema>;

export const SaveDraftRequestSchema = z.object({
  /** The draft version read (optimistic lock); 0 for a first save. */
  version: z.number().int().min(0),
  operations: z.array(Json).max(10_000),
});

export const ValidateRequestSchema = z.object({ operations: z.array(Json).max(10_000).optional() });
export const ValidateResponseSchema = z.object({
  ok: z.boolean(),
  errors: z.array(StudioIssueSchema),
  warnings: z.array(StudioIssueSchema),
  hash: z.string().nullable(),
});
export type ValidateResponse = z.infer<typeof ValidateResponseSchema>;

export const PublishRequestSchema = z.object({ notes: z.string().trim().max(2000).optional() });
export const PackageListResponseSchema = z.object({ data: z.array(PackageRecordSchema) });
export const PackageResponseSchema = z.object({ package: PackageRecordSchema });

export const DiffLineSchema = z.object({
  kind: z.enum(['added', 'removed']),
  op: z.string(),
  target: z.string(),
});
export const DiffResponseSchema = z.object({
  publishedVersion: z.number().int().nullable(),
  added: z.number().int(),
  removed: z.number().int(),
  lines: z.array(DiffLineSchema),
});
export type DiffResponse = z.infer<typeof DiffResponseSchema>;

export const StarterTemplateSchema = z.object({
  /** Null for the built-in templates shipped with the control plane (P9-10). */
  id: z.uuid().nullable(),
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  /** Bangla name/description of a built-in template; saved templates have one language. */
  nameBn: z.string().nullable().default(null),
  descriptionBn: z.string().nullable().default(null),
  builtIn: z.boolean().default(false),
  /** The selection preset a built-in template configures (`PRESET_DEFINITIONS`). */
  preset: z.string().nullable().default(null),
  operations: z.number().int(),
  updatedAt: z.string(),
});
export type StarterTemplate = z.infer<typeof StarterTemplateSchema>;
export const StarterTemplateListResponseSchema = z.object({ data: z.array(StarterTemplateSchema) });
export const SaveTemplateRequestSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,59}$/, 'Use lowercase letters, digits and _'),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).optional(),
  /** Save this instance's draft as the template. */
  fromInstanceId: z.uuid(),
});
export const ApplyTemplateRequestSchema = z.object({
  key: z.string(),
  version: z.number().int().min(0),
});
export const CopyConfigRequestSchema = z.object({
  fromInstanceId: z.uuid(),
  source: z.enum(['draft', 'published']),
  version: z.number().int().min(0),
});

// ------------------------------------------------------------------ previews (P3-11)

export const PrintPreviewRequestSchema = z.object({
  /** The template being edited (validated as a PrintTemplate). */
  template: Json,
  locale: z.enum(['en', 'bn']),
  /** Which sample record (0–4). */
  sample: z.number().int().min(0).max(4).default(0),
  /** The draft to resolve the entity against; default = the saved draft. */
  operations: z.array(Json).max(10_000).optional(),
});
export const TemplateIssueSchema = z.object({
  level: z.enum(['error', 'warning']),
  part: z.enum(['html', 'header', 'footer']),
  line: z.number().int(),
  column: z.number().int(),
  code: z.string(),
  message: z.string(),
});
export type TemplateIssue = z.infer<typeof TemplateIssueSchema>;
export const PrintPreviewResponseSchema = z.object({
  /** Rendered document (scripts blocked by CSP; shown in a sandboxed frame). Null on errors. */
  html: z.string().nullable(),
  issues: z.array(TemplateIssueSchema),
  /** Paper in mm after orientation. */
  paper: z.object({ widthMm: z.number(), heightMm: z.number() }),
  /** Names the template may use (variable explorer). */
  variables: z.array(z.object({ path: z.string(), type: z.string(), sample: z.string() })),
});
export type PrintPreviewResponse = z.infer<typeof PrintPreviewResponseSchema>;

export const ReportPreviewRequestSchema = z.object({
  report: Json,
  params: z.record(z.string(), z.unknown()).default({}),
  operations: z.array(Json).max(10_000).optional(),
});
export const ReportPreviewResponseSchema = z.object({
  columns: z.array(
    z.object({
      key: z.string(),
      label: z.object({ en: z.string(), bn: z.string().optional() }),
      format: z.string().nullable(),
    }),
  ),
  rows: z.array(z.record(z.string(), z.unknown())),
  totals: z.record(z.string(), z.string()),
  truncated: z.boolean(),
  /** Compiled parameterised SQL (read-only; only for `studio.advanced.view`). */
  sql: z.string().nullable(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })),
});
export type ReportPreviewResponse = z.infer<typeof ReportPreviewResponseSchema>;
