// Metadata API contracts (docs/07 §4.2, P2-08) and the client's settings screen. Metadata
// objects themselves are validated by @nexus/core-metadata; here they travel as JSON objects.
import { z } from 'zod';

import { FieldPath, FilterSchema } from './filter.js';

const I18n = z.object({ en: z.string(), bn: z.string().optional() });
const Json = z.record(z.string(), z.unknown());

export const MetaMenuSchema = z.object({
  key: z.string(),
  groups: z.array(
    z.object({
      key: z.string(),
      label: I18n,
      items: z.array(
        z.object({ key: z.string(), label: I18n, icon: z.string().optional(), path: z.string() }),
      ),
    }),
  ),
});
export type MetaMenu = z.infer<typeof MetaMenuSchema>;

export const MetaEntitySummarySchema = z.object({
  key: z.string(),
  label: I18n,
  labelPlural: I18n,
  isCustom: z.boolean(),
  /** Deselected with its data kept: view/report/export only. */
  readonly: z.boolean(),
  can: z.object({
    create: z.boolean(),
    update: z.boolean(),
    delete: z.boolean(),
    export: z.boolean(),
    import: z.boolean(),
  }),
});
export type MetaEntitySummary = z.infer<typeof MetaEntitySummarySchema>;

export const MetaBootstrapResponseSchema = z.object({
  /** Effective metadata version (hash); changes with every package. */
  version: z.string(),
  packageVersion: z.number().int().nullable(),
  menu: MetaMenuSchema,
  entities: z.array(MetaEntitySummarySchema),
  featureFlags: z.record(z.string(), z.boolean()),
  modules: z.array(
    z.object({ key: z.string(), label: I18n, mode: z.enum(['active', 'readonly', 'hidden']) }),
  ),
  /** Translation overrides for the request's locale (`menu.re.units` → text). */
  translations: z.record(z.string(), z.string()),
});
export type MetaBootstrapResponse = z.infer<typeof MetaBootstrapResponseSchema>;

export const FieldAccessLevelOutSchema = z.enum(['read', 'mask', 'edit']);

export const MetaEntityResponseSchema = z.object({
  /** The effective EntityDefinition, hidden fields removed. */
  entity: Json,
  /** Per field key (cf fields by key too): what the user may do. */
  fieldAccess: z.record(z.string(), FieldAccessLevelOutSchema),
  readonly: z.boolean(),
  can: MetaEntitySummarySchema.shape.can.extend({ read: z.boolean() }),
  /** Child entities of table fields (definitions, filtered the same way). */
  children: z.record(z.string(), Json),
  /** The entity's workflow (states/transitions) when it has one. */
  workflow: Json.nullable(),
});
export type MetaEntityResponse = z.infer<typeof MetaEntityResponseSchema>;

export const MetaFormQuerySchema = z.object({
  mode: z.enum(['create', 'edit', 'view']).default('edit'),
  recordId: z.uuid().optional(),
});
export const MetaFormResponseSchema = z.object({ form: Json, generated: z.boolean() });
export type MetaFormResponse = z.infer<typeof MetaFormResponseSchema>;

/** A personal list view: what the user changed on top of a view. */
export const SavedViewDefinitionSchema = z.object({
  baseView: z.string().max(120).optional(),
  columns: z.array(FieldPath).max(50).optional(),
  filters: FilterSchema.optional(),
  quickFilters: z.record(z.string(), z.unknown()).optional(),
  sort: z
    .array(z.object({ field: FieldPath, dir: z.enum(['asc', 'desc']) }))
    .max(5)
    .optional(),
  pageSize: z.number().int().min(10).max(200).optional(),
  search: z.string().max(200).optional(),
});
export type SavedViewDefinition = z.infer<typeof SavedViewDefinitionSchema>;

export const SavedViewSchema = z.object({
  id: z.uuid(),
  entity: z.string(),
  name: z.string(),
  definition: SavedViewDefinitionSchema,
  isDefault: z.boolean(),
  version: z.number().int(),
});
export type SavedView = z.infer<typeof SavedViewSchema>;

export const MetaViewsResponseSchema = z.object({
  views: z.array(Json),
  saved: z.array(SavedViewSchema),
});
export type MetaViewsResponse = z.infer<typeof MetaViewsResponseSchema>;

export const CreateSavedViewRequestSchema = z.object({
  entity: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
  name: z.string().trim().min(1).max(80),
  definition: SavedViewDefinitionSchema,
  isDefault: z.boolean().default(false),
});
export const UpdateSavedViewRequestSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().trim().min(1).max(80).optional(),
  definition: SavedViewDefinitionSchema.optional(),
  isDefault: z.boolean().optional(),
});
export const SavedViewResponseSchema = z.object({ view: SavedViewSchema });

export const MetaTranslationsResponseSchema = z.object({
  locale: z.enum(['en', 'bn']),
  translations: z.record(z.string(), z.string()),
});

// ------------------------------------------------------------------ settings screen

export const SETTING_SOURCES = ['default', 'package', 'client'] as const;

export const SettingItemSchema = z.object({
  key: z.string(),
  type: z.enum(['boolean', 'int', 'decimal', 'money', 'percent', 'text', 'select', 'date', 'json']),
  label: I18n,
  help: I18n.optional(),
  group: z.string().nullable(),
  options: z.array(z.object({ value: z.string(), label: I18n })).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  default: z.unknown(),
  /** The value in force. */
  value: z.unknown(),
  /** Where it comes from: the module default, the vendor's package, or the client. */
  source: z.enum(SETTING_SOURCES),
  /** Only the vendor (Studio) may change it. */
  vendorLocked: z.boolean(),
  /** Its feature was deselected with data kept. */
  readonly: z.boolean(),
  editable: z.boolean(),
  /** Lock version of the client's value (null = never set). */
  version: z.number().int().nullable(),
});
export type SettingItem = z.infer<typeof SettingItemSchema>;

export const FeatureFlagItemSchema = z.object({
  key: z.string(),
  label: I18n,
  description: I18n.optional(),
  default: z.boolean(),
  value: z.boolean(),
  source: z.enum(SETTING_SOURCES),
  editable: z.boolean(),
  version: z.number().int().nullable(),
});
export type FeatureFlagItem = z.infer<typeof FeatureFlagItemSchema>;

export const SettingsResponseSchema = z.object({
  modules: z.array(
    z.object({
      key: z.string(),
      label: I18n,
      settings: z.array(SettingItemSchema),
      flags: z.array(FeatureFlagItemSchema),
    }),
  ),
});
export type SettingsResponse = z.infer<typeof SettingsResponseSchema>;

export const UpdateSettingRequestSchema = z.object({
  value: z.unknown(),
  /** Required when the client already set a value (lock). */
  version: z.number().int().min(1).optional(),
});
