// Module manifests (docs/02 §2, 04 §3.3): what a module ships — permissions, features with what
// each owns, document types, message templates and its base metadata (entities, forms, views,
// workflows, automations, print templates, reports, dashboards, menus, settings, role
// templates, translations). Data only (isomorphic): coded parts — routes, hooks, jobs, the
// migrations folder — are registered by the module's runtime entry, not here.
import { z } from 'zod';

import { AutomationSchema } from './automation.js';
import { DashboardSchema } from './dashboard.js';
import { EntityDefinitionSchema } from './entity.js';
import { FormDefinitionSchema } from './form.js';
import { I18nTextSchema } from './i18n-text.js';
import { CodeRefSchema, EntityKeySchema } from './keys.js';
import { MenuGroupSchema } from './menu.js';
import {
  DocumentTypeSchema,
  EntityDeclarationSchema,
  FeatureManifestSchema,
  matchesGlob,
  MessageTemplateDeclarationSchema,
  PermissionDefinitionSchema,
  RESOURCE_PERMISSION_KINDS,
  VENDOR_LOCKED_PREFIX,
} from './permissions.js';
import { PrintTemplateSchema } from './print-template.js';
import { ReportDefinitionSchema } from './report.js';
import { RoleTemplateSchema } from './role-template.js';
import { FeatureFlagSchema, SettingDefinitionSchema, TranslationSchema } from './settings.js';
import { ViewDefinitionSchema } from './view.js';
import { WorkflowDefinitionSchema } from './workflow.js';

const SEGMENT = '[a-z][a-z0-9_]*';

/** A coded component or hook a module registers, declared so Studio can list it. */
export const CodeRefDeclarationSchema = z.object({
  key: CodeRefSchema,
  label: I18nTextSchema,
  /** Only for this entity (a booking hook); absent = any. */
  entity: EntityKeySchema.optional(),
});
export type CodeRefDeclaration = z.infer<typeof CodeRefDeclarationSchema>;

/**
 * A posting account a module needs (P4-06), e.g. `re.customer_advance`: the client maps it to
 * one of their ledger accounts per company; posting with an unmapped key fails with a clear 422.
 */
export const AccountMappingDeclarationSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'Use <prefix>.<name>'),
  label: I18nTextSchema,
  /**
   * The account type the mapped account must have; absent = any type (a key whose account
   * differs by book, e.g. `acc.interbook_clearing`: an expense in company books, equity in a
   * fund book).
   */
  accountType: z.enum(['asset', 'liability', 'equity', 'income', 'expense']).optional(),
});
export type AccountMappingDeclaration = z.infer<typeof AccountMappingDeclarationSchema>;

/** The module's base metadata (03 §1): the vendor's defaults, merged with the client overlay. */
export const ModuleMetadataSchema = z.object({
  entities: z.array(EntityDefinitionSchema).default([]),
  forms: z.array(FormDefinitionSchema).default([]),
  views: z.array(ViewDefinitionSchema).default([]),
  workflows: z.array(WorkflowDefinitionSchema).default([]),
  automations: z.array(AutomationSchema).default([]),
  printTemplates: z.array(PrintTemplateSchema).default([]),
  reports: z.array(ReportDefinitionSchema).default([]),
  dashboards: z.array(DashboardSchema).default([]),
  /** Groups this module adds to the main menu (merged by group key). */
  menus: z.array(MenuGroupSchema).default([]),
  settings: z.array(SettingDefinitionSchema).default([]),
  featureFlags: z.array(FeatureFlagSchema).default([]),
  roleTemplates: z.array(RoleTemplateSchema).default([]),
  translations: z.array(TranslationSchema).default([]),
});
export type ModuleMetadata = z.infer<typeof ModuleMetadataSchema>;
export type ModuleMetadataInput = z.input<typeof ModuleMetadataSchema>;

export const ModuleManifestSchema = z.object({
  /** `real_estate` */
  key: z.string().regex(new RegExp(`^${SEGMENT}$`)),
  /** `re` — every entity permission of the module starts with it (09 §2.1). */
  permissionPrefix: z.string().regex(new RegExp(`^${SEGMENT}$`)),
  label: I18nTextSchema,
  /** core_admin and reports can't be deselected (04 §3.3). */
  alwaysOn: z.boolean().default(false),
  /** Semver of the module code (shipped with the runtime). */
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+$/)
    .default('1.0.0'),
  /** Hard dependencies: must be enabled whenever this module is (04 §3.3 table). */
  dependsOn: z.array(z.string()).default([]),
  /** Soft references only — integration code checks `hasModule()` first. */
  optionalDeps: z.array(z.string()).default([]),
  /** API route prefix of the module's own endpoints (`/real-estate`): 402 when not licensed. */
  routePrefix: z
    .string()
    .regex(/^\/[a-z0-9-]+$/)
    .optional(),
  features: z.array(FeatureManifestSchema).default([]),
  permissions: z.array(PermissionDefinitionSchema).default([]),
  entities: z.array(EntityDeclarationSchema).default([]),
  documentTypes: z.array(DocumentTypeSchema).default([]),
  messageTemplates: z.array(MessageTemplateDeclarationSchema).default([]),
  metadata: ModuleMetadataSchema.default(ModuleMetadataSchema.parse({})),
  /**
   * Coded parts metadata may NAME (P3-09/P3-10): form components (`re.InstallmentScheduleGrid`)
   * and service hooks (`real_estate.booking.confirm`). The code itself registers at runtime; these
   * declarations let Studio offer pickers and reject unknown names before publishing.
   */
  components: z.array(CodeRefDeclarationSchema).default([]),
  hooks: z.array(CodeRefDeclarationSchema).default([]),
  /** Posting accounts the module needs mapped per company (P4-06). */
  accountMappings: z.array(AccountMappingDeclarationSchema).default([]),
});
export type ModuleManifest = z.infer<typeof ModuleManifestSchema>;
export type ModuleManifestInput = z.input<typeof ModuleManifestSchema>;

/** Validates a manifest and its keys: prefixes, duplicates, `owns` globs that match nothing. */
export function defineModule(input: ModuleManifestInput): ModuleManifest {
  const manifest = ModuleManifestSchema.parse(input);
  const keys = new Set<string>();
  for (const p of manifest.permissions) {
    const first = p.key.split('.')[0]!;
    const resource = (RESOURCE_PERMISSION_KINDS as readonly string[]).includes(first);
    if (!resource && first !== manifest.permissionPrefix && first !== VENDOR_LOCKED_PREFIX) {
      throw new Error(
        `${manifest.key}: permission "${p.key}" must start with "${manifest.permissionPrefix}." or a resource kind (${RESOURCE_PERMISSION_KINDS.join(', ')})`,
      );
    }
    if (keys.has(p.key)) throw new Error(`${manifest.key}: duplicate permission "${p.key}"`);
    keys.add(p.key);
  }
  const docTypes = new Set<string>();
  for (const d of manifest.documentTypes) {
    if (!d.key.startsWith(`${manifest.permissionPrefix}.`)) {
      throw new Error(
        `${manifest.key}: document type "${d.key}" must start with "${manifest.permissionPrefix}."`,
      );
    }
    if (docTypes.has(d.key)) throw new Error(`${manifest.key}: duplicate document type "${d.key}"`);
    docTypes.add(d.key);
  }
  const templateKeys = new Set<string>();
  for (const m of manifest.messageTemplates) {
    if (!m.key.startsWith(`${manifest.permissionPrefix}.`)) {
      throw new Error(
        `${manifest.key}: message template "${m.key}" must start with "${manifest.permissionPrefix}."`,
      );
    }
    if (templateKeys.has(m.key))
      throw new Error(`${manifest.key}: duplicate message template "${m.key}"`);
    templateKeys.add(m.key);
  }
  for (const feature of manifest.features) {
    if (!feature.key.startsWith(`${manifest.key}.`)) {
      throw new Error(
        `${manifest.key}: feature "${feature.key}" must start with "${manifest.key}."`,
      );
    }
    for (const key of feature.owns.messageTemplates) {
      if (!manifest.messageTemplates.some((m) => m.key === key)) {
        throw new Error(
          `${feature.key}: owns message template "${key}", which ${manifest.key} does not declare`,
        );
      }
    }
    for (const docType of feature.owns.documentTypes) {
      if (!manifest.documentTypes.some((d) => d.key === docType)) {
        throw new Error(
          `${feature.key}: owns document type "${docType}", which ${manifest.key} does not declare`,
        );
      }
    }
    for (const glob of feature.owns.permissions) {
      if (![...keys].some((k) => matchesGlob(glob, k))) {
        throw new Error(
          `${feature.key}: owns "${glob}", which matches no permission of ${manifest.key}`,
        );
      }
    }
  }
  checkOwnership(manifest);
  return manifest;
}

const fail = (manifest: ModuleManifest, message: string): never => {
  throw new Error(`${manifest.key}: ${message}`);
};

/** Every key a feature owns must be something this module declares. */
function checkOwnership(manifest: ModuleManifest) {
  const md = manifest.metadata;
  const entityKeys = new Set([
    ...md.entities.map((e) => e.key),
    ...manifest.entities.map((e) => e.key),
  ]);
  for (const entity of md.entities) {
    if (entity.module !== manifest.key) {
      fail(manifest, `entity "${entity.key}" says module "${entity.module}"`);
    }
    if (!entity.permissionsKey.startsWith(`${manifest.permissionPrefix}.`)) {
      fail(
        manifest,
        `entity "${entity.key}" permissionsKey must start with "${manifest.permissionPrefix}."`,
      );
    }
  }
  const sets: Record<string, Set<string>> = {
    entities: entityKeys,
    forms: new Set(md.forms.map((f) => f.key)),
    views: new Set(md.views.map((v) => v.key)),
    workflows: new Set(md.workflows.map((w) => w.key)),
    automations: new Set(md.automations.map((a) => a.key)),
    printTemplates: new Set(md.printTemplates.map((p) => p.key)),
    reports: new Set(md.reports.map((r) => r.key)),
    dashboards: new Set(md.dashboards.map((d) => d.key)),
    dashboardWidgets: new Set(
      md.dashboards.flatMap((d) => d.widgets.map((w) => `${d.key}.${w.key}`)),
    ),
    menus: new Set(md.menus.flatMap((g) => g.items.map((i) => i.key))),
  };
  const owners = new Map<string, string>();
  for (const feature of manifest.features) {
    for (const [kind, known] of Object.entries(sets)) {
      for (const key of feature.owns[kind as 'entities']) {
        if (!known.has(key)) fail(manifest, `${feature.key} owns ${kind} "${key}", not declared`);
        const id = `${kind}:${key}`;
        const other = owners.get(id);
        if (other && !feature.key.startsWith(`${other}.`) && !other.startsWith(`${feature.key}.`)) {
          fail(manifest, `${kind} "${key}" is owned by both ${other} and ${feature.key}`);
        }
        owners.set(id, feature.key);
      }
    }
    for (const [entityKey, fields] of Object.entries(feature.owns.fields)) {
      const entity = md.entities.find((e) => e.key === entityKey);
      if (!entity) fail(manifest, `${feature.key} owns fields of unknown entity "${entityKey}"`);
      for (const field of fields) {
        if (!entity!.fields.some((f) => f.key === field)) {
          fail(manifest, `${feature.key} owns field "${entityKey}.${field}", not declared`);
        }
      }
    }
    for (const [entityKey, groups] of Object.entries(feature.owns.fieldGroups)) {
      const entity = md.entities.find((e) => e.key === entityKey);
      if (!entity) fail(manifest, `${feature.key} owns field groups of unknown "${entityKey}"`);
      for (const group of groups) {
        if (!entity!.fields.some((f) => f.fieldGroup === group)) {
          fail(manifest, `${feature.key} owns field group "${entityKey}:${group}" with no fields`);
        }
      }
    }
    for (const glob of feature.owns.settings) {
      if (!md.settings.some((s) => matchesGlob(glob, s.key))) {
        fail(manifest, `${feature.key} owns setting "${glob}", which matches no setting`);
      }
    }
    if (feature.owns.routes.length && !manifest.routePrefix) {
      fail(manifest, `${feature.key} owns routes but the module has no routePrefix`);
    }
    for (const route of feature.owns.routes) {
      if (!route.startsWith(`${manifest.routePrefix}/`) && route !== `${manifest.routePrefix}*`) {
        fail(manifest, `${feature.key} route "${route}" is outside ${manifest.routePrefix ?? ''}`);
      }
    }
  }
}
