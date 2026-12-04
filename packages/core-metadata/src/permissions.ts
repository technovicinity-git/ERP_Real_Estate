// Permission declarations and the permission catalog (docs/09 §2.1, 04 §3.3).
// Every module manifest declares its permissions; features own some of them (`owns.permissions`,
// globs like `re.lease.*`). The runtime builds the catalog at boot from ENABLED modules and
// features only — a deselected feature's permissions are absent everywhere, including the role
// editor. This is the minimal manifest shape RBAC needs (P1-04); P2-03 extends it (`owns`
// entities, menus, reports…, dependency resolution, per-module migrations).
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';

const SEGMENT = '[a-z][a-z0-9_]*';

/** Dotted snake case with at least three segments, e.g. `re.collection.create`, `menu.re.units`. */
export const PermissionKeySchema = z
  .string()
  .regex(
    new RegExp(`^${SEGMENT}(\\.${SEGMENT}){2,}$`),
    'Use <prefix>.<entity>.<action> in snake_case, e.g. "re.collection.create"',
  );

/** Non-entity resources (09 §2.1): the key starts with the resource kind, not a module prefix. */
export const RESOURCE_PERMISSION_KINDS = [
  'menu',
  'form',
  'view',
  'report',
  'dashboard',
  'print',
  'setting',
  'wf',
] as const;
export type ResourcePermissionKind = (typeof RESOURCE_PERMISSION_KINDS)[number];

/** Platform keys only the vendor can hold (09 §2.2); never grantable by a client. */
export const VENDOR_LOCKED_PREFIX = 'system';

/** Actions kept when a feature's data is `readonly` after deselection (04 §3.3). */
export const READONLY_ACTIONS = ['read', 'export', 'print'] as const;

export const PermissionRiskSchema = z.enum(['low', 'medium', 'high']);
export type PermissionRisk = z.infer<typeof PermissionRiskSchema>;

export const PermissionDefinitionSchema = z.object({
  key: PermissionKeySchema,
  label: I18nTextSchema,
  description: I18nTextSchema.optional(),
  /** high = highlighted in the role editor (delete, post, cancel, period lock…). */
  risk: PermissionRiskSchema.default('low'),
  /** A data scope (own/team/branch/project/company/all) can be set for this grant. */
  supportsScope: z.boolean().default(true),
  /** An amount limit can be set (approve discount up to…, post voucher up to…). */
  supportsLimit: z.boolean().default(false),
  /** Member-portal permission (09 §1.1): the only kind a member user may hold; scope `self`. */
  portal: z.boolean().default(false),
  /** Label of the entity (row in the role editor's matrix), e.g. { en: 'units' }. */
  entityLabel: I18nTextSchema.optional(),
});
export type PermissionDefinition = z.infer<typeof PermissionDefinitionSchema>;
export type PermissionDefinitionInput = z.input<typeof PermissionDefinitionSchema>;

/** `re.lease.*` (everything under `re.lease.`) or an exact key. */
export const PermissionGlobSchema = z
  .string()
  .regex(
    new RegExp(`^${SEGMENT}(\\.${SEGMENT})*(\\.\\*|(\\.${SEGMENT}))$`),
    'Use an exact key or a prefix ending in ".*"',
  );

export const FeatureManifestSchema = z.object({
  key: z.string().regex(new RegExp(`^${SEGMENT}(\\.${SEGMENT})+$`)),
  label: I18nTextSchema,
  dependsOn: z.array(z.string()).default([]),
  owns: z
    .object({
      permissions: z.array(PermissionGlobSchema).default([]),
      /** Exact document type keys (numbered documents) this feature brings (P1-09). */
      documentTypes: z.array(z.string()).default([]),
      /** Message template keys (e-mail/SMS/in-app texts) this feature brings (P1-10). */
      messageTemplates: z.array(z.string()).default([]),
    })
    .default({ permissions: [], documentTypes: [], messageTemplates: [] }),
});
export type FeatureManifest = z.infer<typeof FeatureManifestSchema>;

/** A field of an entity, for the role editor's field-access grid (09 §2.4). */
export const EntityFieldSchema = z.object({
  name: z.string().regex(/^(cf\.)?[a-z][a-z0-9_]*$/),
  label: I18nTextSchema,
  /** PII (NID, phone…): new roles default to `mask` (09 §2.4). */
  sensitive: z.boolean().default(false),
});
export type EntityField = z.infer<typeof EntityFieldSchema>;

/**
 * Minimal entity declaration (key, label, fields) — enough for field access until the full
 * EntityDefinition metadata (P2-01) replaces it.
 */
export const EntityDeclarationSchema = z.object({
  key: z.string().regex(new RegExp(`^${SEGMENT}\\.${SEGMENT}$`)),
  label: I18nTextSchema,
  fields: z.array(EntityFieldSchema).min(1),
});
export type EntityDeclaration = z.infer<typeof EntityDeclarationSchema>;

export const RESET_POLICY_VALUES = ['never', 'yearly', 'fiscal_yearly', 'monthly'] as const;

/**
 * A numbered document type (03 §10, P1-09): number series are set up per company for these.
 * `prefix` fills `{PREFIX}`; `defaultFormat`/`defaultReset` prefill a new series.
 */
export const DocumentTypeSchema = z.object({
  key: z.string().regex(new RegExp(`^${SEGMENT}\\.${SEGMENT}$`)),
  label: I18nTextSchema,
  prefix: z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/),
  defaultFormat: z.string().min(1).max(64),
  defaultReset: z.enum(RESET_POLICY_VALUES),
});
export type DocumentType = z.infer<typeof DocumentTypeSchema>;

export const MESSAGE_TEMPLATE_CHANNELS = ['email', 'sms', 'in_app'] as const;
export type MessageTemplateChannel = (typeof MESSAGE_TEMPLATE_CHANNELS)[number];

const TemplateText = z.object({
  /** E-mail subject / in-app title; not used for SMS. */
  subject: z.string().max(200).optional(),
  body: z.string().min(1).max(5000),
});

/**
 * A message the module sends (P1-10): its variables and the default wording per channel and
 * language. The client may change the wording in platform settings; variables stay fixed here.
 */
export const MessageTemplateDeclarationSchema = z.object({
  key: z.string().regex(new RegExp(`^${SEGMENT}\\.${SEGMENT}$`)),
  label: I18nTextSchema,
  variables: z
    .array(
      z.object({
        name: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/),
        label: I18nTextSchema,
        /** Sample value for previews. */
        example: z.string(),
      }),
    )
    .default([]),
  defaults: z
    .partialRecord(
      z.enum(MESSAGE_TEMPLATE_CHANNELS),
      z.object({ en: TemplateText, bn: TemplateText }),
    )
    .refine((d) => Object.keys(d).length > 0, 'At least one channel'),
});
export type MessageTemplateDeclaration = z.infer<typeof MessageTemplateDeclarationSchema>;

export const ModuleManifestSchema = z.object({
  /** `real_estate` */
  key: z.string().regex(new RegExp(`^${SEGMENT}$`)),
  /** `re` — every entity permission of the module starts with it (09 §2.1). */
  permissionPrefix: z.string().regex(new RegExp(`^${SEGMENT}$`)),
  label: I18nTextSchema,
  /** core_admin and reports can't be deselected (04 §3.3). */
  alwaysOn: z.boolean().default(false),
  dependsOn: z.array(z.string()).default([]),
  features: z.array(FeatureManifestSchema).default([]),
  permissions: z.array(PermissionDefinitionSchema).default([]),
  entities: z.array(EntityDeclarationSchema).default([]),
  documentTypes: z.array(DocumentTypeSchema).default([]),
  messageTemplates: z.array(MessageTemplateDeclarationSchema).default([]),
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
  return manifest;
}

export function matchesGlob(glob: string, key: string): boolean {
  return glob.endsWith('.*') ? key.startsWith(glob.slice(0, -1)) : glob === key;
}

/** What the license enables (04 §3.3): explicit lists, no implicit defaults. */
export interface EnabledFeatures {
  modules: readonly string[];
  features: readonly string[];
  /** Deselected-with-data mode per module or feature key; `active` when absent. */
  dataModes?: Readonly<Record<string, 'active' | 'readonly' | 'hidden'>>;
}

export interface CatalogEntry extends PermissionDefinition {
  module: string;
  /** Owning feature, or null when the module itself owns it. */
  feature: string | null;
  vendorLocked: boolean;
}

export interface CatalogEntity extends EntityDeclaration {
  module: string;
}

export interface CatalogDocumentType extends DocumentType {
  module: string;
  feature: string | null;
}

export interface CatalogMessageTemplate extends MessageTemplateDeclaration {
  module: string;
  feature: string | null;
}

export interface PermissionCatalog {
  readonly entries: readonly CatalogEntry[];
  /** Entities with declared fields, of enabled modules. */
  readonly entities: readonly CatalogEntity[];
  /** Numbered document types of enabled modules and features (read-only data modes excluded). */
  readonly documentTypes: readonly CatalogDocumentType[];
  /** Message templates of enabled modules and features (P1-10). */
  readonly messageTemplates: readonly CatalogMessageTemplate[];
  has(key: string): boolean;
  get(key: string): CatalogEntry | undefined;
}

const actionOf = (key: string) => key.slice(key.lastIndexOf('.') + 1);

/**
 * The catalog for this installation: permissions of enabled modules, minus those owned by
 * disabled features. A module or feature whose data mode is `readonly` keeps only
 * read/export/print; `hidden` keeps nothing.
 */
export function buildPermissionCatalog(
  manifests: readonly ModuleManifest[],
  enabled: EnabledFeatures,
): PermissionCatalog {
  const modules = new Set(enabled.modules);
  const features = new Set(enabled.features);
  const entries: CatalogEntry[] = [];
  const entities: CatalogEntity[] = [];
  const documentTypes: CatalogDocumentType[] = [];
  const messageTemplates: CatalogMessageTemplate[] = [];
  const byKey = new Map<string, CatalogEntry>();

  for (const manifest of manifests) {
    const moduleMode = enabled.dataModes?.[manifest.key];
    const moduleOn = manifest.alwaysOn || modules.has(manifest.key);
    if (!moduleOn && moduleMode !== 'readonly') continue;
    entities.push(...manifest.entities.map((e) => ({ ...e, module: manifest.key })));
    // New numbered documents only where the module/feature is fully on (not read-only).
    if (moduleOn && (moduleMode ?? 'active') === 'active') {
      for (const docType of manifest.documentTypes) {
        const owner = manifest.features.find((f) => f.owns.documentTypes.includes(docType.key));
        if (
          owner &&
          (!features.has(owner.key) || (enabled.dataModes?.[owner.key] ?? 'active') !== 'active')
        ) {
          continue;
        }
        documentTypes.push({ ...docType, module: manifest.key, feature: owner?.key ?? null });
      }
      for (const template of manifest.messageTemplates) {
        const owner = manifest.features.find((f) => f.owns.messageTemplates.includes(template.key));
        if (
          owner &&
          (!features.has(owner.key) || (enabled.dataModes?.[owner.key] ?? 'active') !== 'active')
        ) {
          continue;
        }
        messageTemplates.push({ ...template, module: manifest.key, feature: owner?.key ?? null });
      }
    }

    for (const permission of manifest.permissions) {
      const owner = manifest.features.find((f) =>
        f.owns.permissions.some((glob) => matchesGlob(glob, permission.key)),
      );
      const featureMode = owner ? enabled.dataModes?.[owner.key] : undefined;
      const featureOn = !owner || features.has(owner.key);
      const mode = !moduleOn
        ? moduleMode
        : !featureOn
          ? (featureMode ?? 'hidden')
          : (featureMode ?? 'active');
      if (mode === 'hidden') continue;
      if (
        mode === 'readonly' &&
        !(READONLY_ACTIONS as readonly string[]).includes(actionOf(permission.key))
      ) {
        continue;
      }
      if (byKey.has(permission.key)) {
        throw new Error(`Permission "${permission.key}" is declared by two modules`);
      }
      const entry: CatalogEntry = {
        ...permission,
        module: manifest.key,
        feature: owner?.key ?? null,
        vendorLocked: permission.key.startsWith(`${VENDOR_LOCKED_PREFIX}.`),
      };
      entries.push(entry);
      byKey.set(entry.key, entry);
    }
  }

  return {
    entries,
    entities,
    documentTypes,
    messageTemplates,
    has: (key) => byKey.has(key),
    get: (key) => byKey.get(key),
  };
}

/** Everything on: the development stand-in until the signed license exists (P3-05). */
export function allFeaturesEnabled(manifests: readonly ModuleManifest[]): EnabledFeatures {
  return {
    modules: manifests.map((m) => m.key),
    features: manifests.flatMap((m) => m.features.map((f) => f.key)),
  };
}

// ------------------------------------------------------------ declaration helpers

/** Standard actions (09 §2.1) with their EN/BN label patterns and defaults. */
const STANDARD_ACTIONS = {
  read: { en: 'View {e}', bn: '{e} দেখা', risk: 'low', limit: false },
  create: { en: 'Create {e}', bn: '{e} তৈরি', risk: 'low', limit: false },
  update: { en: 'Edit {e}', bn: '{e} সম্পাদনা', risk: 'low', limit: false },
  delete: { en: 'Delete {e}', bn: '{e} মুছে ফেলা', risk: 'high', limit: false },
  export: { en: 'Export {e}', bn: '{e} এক্সপোর্ট', risk: 'medium', limit: false },
  import: { en: 'Import {e}', bn: '{e} ইমপোর্ট', risk: 'medium', limit: false },
  print: { en: 'Print {e}', bn: '{e} প্রিন্ট', risk: 'low', limit: false },
  approve: { en: 'Approve {e}', bn: '{e} অনুমোদন', risk: 'medium', limit: true },
  post: { en: 'Post {e}', bn: '{e} পোস্ট', risk: 'high', limit: true },
  cancel: { en: 'Cancel {e}', bn: '{e} বাতিল', risk: 'high', limit: true },
  reopen: { en: 'Reopen {e}', bn: '{e} পুনরায় খোলা', risk: 'medium', limit: false },
} as const satisfies Record<
  string,
  { en: string; bn: string; risk: PermissionRisk; limit: boolean }
>;
export type StandardAction = keyof typeof STANDARD_ACTIONS;

/** The usual set for a business entity (`x.<entity>.*` in the docs). */
export const CRUD_ACTIONS: StandardAction[] = [
  'read',
  'create',
  'update',
  'delete',
  'export',
  'print',
];

export interface CustomAction {
  action: string;
  label: { en: string; bn: string };
  risk?: PermissionRisk;
  supportsLimit?: boolean;
  supportsScope?: boolean;
}

/**
 * Permission definitions for one entity: standard actions get their labels from the patterns
 * above ("View units" / "ইউনিট দেখা"), custom actions bring their own.
 */
export function entityPermissions(
  entity: string,
  label: { en: string; bn: string },
  actions: readonly (StandardAction | CustomAction)[],
  options: { portal?: boolean } = {},
): PermissionDefinitionInput[] {
  return actions.map((a) => {
    if (typeof a === 'string') {
      const std = STANDARD_ACTIONS[a];
      return {
        key: `${entity}.${a}`,
        entityLabel: label,
        label: { en: std.en.replace('{e}', label.en), bn: std.bn.replace('{e}', label.bn) },
        risk: std.risk,
        supportsLimit: std.limit,
        portal: options.portal ?? false,
      };
    }
    return {
      key: `${entity}.${a.action}`,
      entityLabel: label,
      label: a.label,
      risk: a.risk ?? 'low',
      supportsLimit: a.supportsLimit ?? false,
      supportsScope: a.supportsScope ?? true,
      portal: options.portal ?? false,
    };
  });
}

/** `menu.<item key>` permissions for menu items (09 §2.1); no data scope. */
export function menuPermissions(
  items: readonly { key: string; label: { en: string; bn: string } }[],
): PermissionDefinitionInput[] {
  return items.map((item) => ({
    key: `menu.${item.key}`,
    label: { en: `Menu: ${item.label.en}`, bn: `মেনু: ${item.label.bn}` },
    supportsScope: false,
  }));
}
