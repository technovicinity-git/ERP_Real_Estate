// Permission declarations and the permission catalog (docs/09 §2.1, 04 §3.3).
// Every module manifest declares its permissions; features own some of them (`owns.permissions`,
// globs like `re.lease.*`). The runtime builds the catalog at boot from ENABLED modules and
// features only — a deselected feature's permissions are absent everywhere, including the role
// editor. This is the minimal manifest shape RBAC needs (P1-04); P2-03 extends it (`owns`
// entities, menus, reports…, dependency resolution, per-module migrations).
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import type { ModuleManifest } from './module-manifest.js';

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

const OwnedKeys = z.array(z.string().min(1).max(120)).default([]);
/** `{ 'real_estate.unit': ['is_rentable', 'monthly_rent'] }` */
const OwnedByEntity = z.record(z.string(), z.array(z.string().min(1).max(63))).default({});

/**
 * What a feature brings (04 §3.3). When the feature is deselected all of it disappears from
 * every layer; in `readonly` data mode its data stays visible (read/export/print only).
 */
export const FeatureOwnsSchema = z.object({
  permissions: z.array(PermissionGlobSchema).default([]),
  /** Exact document type keys (numbered documents) this feature brings (P1-09). */
  documentTypes: OwnedKeys,
  /** Message template keys (e-mail/SMS/in-app texts) this feature brings (P1-10). */
  messageTemplates: OwnedKeys,
  entities: OwnedKeys,
  /** Fields of entities owned elsewhere (e.g. rental fields on the unit). */
  fields: OwnedByEntity,
  /** Field groups (`fieldGroup` on fields) of entities owned elsewhere. */
  fieldGroups: OwnedByEntity,
  forms: OwnedKeys,
  views: OwnedKeys,
  /** Menu item keys. */
  menus: OwnedKeys,
  reports: OwnedKeys,
  dashboards: OwnedKeys,
  dashboardWidgets: OwnedKeys,
  printTemplates: OwnedKeys,
  workflows: OwnedKeys,
  automations: OwnedKeys,
  /** Scheduled job / event handler keys. */
  jobs: OwnedKeys,
  /** API route globs under /api/v1, e.g. `/real-estate/leases*`. */
  routes: z.array(z.string().regex(/^\/[a-z0-9/_-]*\*?$/)).default([]),
  /** Setting keys or globs (`real_estate.rental.*`). */
  settings: OwnedKeys,
});
export type FeatureOwns = z.infer<typeof FeatureOwnsSchema>;

export const FeatureManifestSchema = z.object({
  /** `module.feature` or `module.feature.sub_feature` (04 §3.3 feature tree). */
  key: z.string().regex(new RegExp(`^${SEGMENT}(\\.${SEGMENT})+$`)),
  label: I18nTextSchema,
  description: I18nTextSchema.optional(),
  /** Modules or features that must be enabled too. A sub-feature implies its parent. */
  dependsOn: z.array(z.string()).default([]),
  /** Features that can't be enabled together with this one. */
  conflictsWith: z.array(z.string()).default([]),
  owns: FeatureOwnsSchema.default(FeatureOwnsSchema.parse({})),
  /** Optional price for the subscription calculation in the control plane. */
  pricing: z.object({ monthly: z.number().nonnegative() }).optional(),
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

export function matchesGlob(glob: string, key: string): boolean {
  return glob.endsWith('.*') ? key.startsWith(glob.slice(0, -1)) : glob === key;
}

/** What the license enables (04 §3.3): explicit lists, no implicit defaults. */
export interface EnabledFeatures {
  modules: readonly string[];
  features: readonly string[];
  /** Deselected-with-data mode per module or feature key; `active` when absent. */
  dataModes?: Readonly<Record<string, 'active' | 'readonly' | 'hidden'>>;
  /**
   * Single items trimmed off (04 §3.3 "Items"), as `<kind>:<key>` — e.g. `report:hr.pf_ledger`,
   * `printTemplates:hr.payslip_bn`, `menus:re.leases`, `fieldGroups:real_estate.unit:rental`.
   * Kinds are the `owns` keys.
   */
  disabledItems?: readonly string[];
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
 * A permission derived from metadata rather than declared by hand (P2-03/P2-04): `report.<key>`,
 * `dashboard.<key>`, `form.<key>`, `view.<key>`, `wf.<workflow>.<transition>`, and the CRUD keys
 * of custom entities. Its owner decides when it disappears.
 */
export interface DerivedPermission {
  permission: PermissionDefinitionInput;
  module: string;
  feature: string | null;
}

/** Does `feature` own permission `key`? Globs, plus the resources of what it owns. */
export function featureOwnsPermission(
  feature: FeatureManifest,
  key: string,
  entityPermissionKeys: ReadonlyMap<string, string> = new Map(),
): boolean {
  const o = feature.owns;
  if (o.permissions.some((glob) => matchesGlob(glob, key))) return true;
  const [kind, ...rest] = key.split('.');
  const target = rest.join('.');
  switch (kind) {
    case 'menu':
      return o.menus.includes(target);
    case 'report':
      return o.reports.includes(target);
    case 'dashboard':
      return o.dashboards.includes(target);
    case 'form':
      return o.forms.includes(target);
    case 'view':
      return o.views.includes(target);
    case 'print':
      return o.printTemplates.includes(target);
    case 'wf':
      return o.workflows.some((w) => target.startsWith(`${w}.`));
    default:
      // `re.lease.read` belongs to whoever owns the entity whose permissionsKey is `re.lease`.
      return o.entities.some((entity) => {
        const prefix = entityPermissionKeys.get(entity);
        return prefix !== undefined && key.startsWith(`${prefix}.`);
      });
  }
}

/** The most specific feature (longest key) of `manifest` that owns `key`. */
function ownerOf(
  manifest: ModuleManifest,
  key: string,
  entityPermissionKeys: ReadonlyMap<string, string>,
): FeatureManifest | undefined {
  let best: FeatureManifest | undefined;
  for (const f of manifest.features) {
    if (featureOwnsPermission(f, key, entityPermissionKeys)) {
      if (!best || f.key.length > best.key.length) best = f;
    }
  }
  return best;
}

const MODE_RANK = { off: 0, hidden: 1, readonly: 2, active: 3 } as const;
type ModeOrOff = keyof typeof MODE_RANK;
const lower = (a: ModeOrOff, b: ModeOrOff): ModeOrOff => (MODE_RANK[a] <= MODE_RANK[b] ? a : b);

/**
 * Mode of a module / feature under `enabled` (04 §3.3): its data mode when it has one, else
 * `active` when enabled and `off` when not; a feature never exceeds its module or its parent
 * feature (`hr_payroll.payroll.pf` ≤ `hr_payroll.payroll`).
 */
export function selectionMode(
  manifest: ModuleManifest,
  featureKey: string | null,
  enabled: EnabledFeatures,
): ModeOrOff {
  const own = (key: string, on: boolean): ModeOrOff =>
    enabled.dataModes?.[key] ?? (on ? 'active' : 'off');
  const moduleOn = manifest.alwaysOn || enabled.modules.includes(manifest.key);
  let mode = own(manifest.key, moduleOn);
  if (!featureKey) return mode;
  // A whole module deselected with data: its features keep the module's mode (unless they
  // have their own data mode) — their data existed under the module.
  if (!moduleOn) {
    const featureOwn = enabled.dataModes?.[featureKey];
    return featureOwn ? lower(mode, featureOwn) : mode;
  }
  const parts = featureKey.split('.');
  for (let i = 2; i <= parts.length; i++) {
    const key = parts.slice(0, i).join('.');
    if (!manifest.features.some((f) => f.key === key)) continue;
    mode = lower(mode, own(key, enabled.features.includes(key)));
  }
  return mode;
}

/**
 * The catalog for this installation: permissions of enabled modules, minus those owned by
 * disabled features. A module or feature whose data mode is `readonly` keeps only
 * read/export/print; `hidden` (or deselected) keeps nothing. `derived` adds metadata-made keys.
 */
export function buildPermissionCatalog(
  manifests: readonly ModuleManifest[],
  enabled: EnabledFeatures,
  derived: readonly DerivedPermission[] = [],
): PermissionCatalog {
  const disabled = new Set(enabled.disabledItems ?? []);
  const entries: CatalogEntry[] = [];
  const entities: CatalogEntity[] = [];
  const documentTypes: CatalogDocumentType[] = [];
  const messageTemplates: CatalogMessageTemplate[] = [];
  const byKey = new Map<string, CatalogEntry>();

  const add = (
    manifest: ModuleManifest,
    permission: PermissionDefinition,
    owner: FeatureManifest | undefined,
    forcedFeature?: string | null,
  ) => {
    const featureKey = forcedFeature !== undefined ? forcedFeature : (owner?.key ?? null);
    const mode = selectionMode(manifest, featureKey, enabled);
    if (mode === 'off' || mode === 'hidden') return;
    const [kind, ...rest] = permission.key.split('.');
    // Read-only data stays reachable: read/export/print, and the menus, views, forms (view
    // mode), reports, dashboards and prints that show it. Workflow transitions go.
    if (
      mode === 'readonly' &&
      !(READONLY_ACTIONS as readonly string[]).includes(actionOf(permission.key)) &&
      !READONLY_RESOURCE_KINDS.has(kind ?? '')
    ) {
      return;
    }
    const itemKind = ITEM_KIND_BY_PERMISSION[kind ?? ''];
    if (itemKind && disabled.has(`${itemKind}:${rest.join('.')}`)) return;
    if (byKey.has(permission.key)) {
      throw new Error(`Permission "${permission.key}" is declared by two modules`);
    }
    const entry: CatalogEntry = {
      ...permission,
      module: manifest.key,
      feature: featureKey,
      vendorLocked: permission.key.startsWith(`${VENDOR_LOCKED_PREFIX}.`),
    };
    entries.push(entry);
    byKey.set(entry.key, entry);
  };

  for (const manifest of manifests) {
    const moduleMode = selectionMode(manifest, null, enabled);
    if (moduleMode === 'off' || moduleMode === 'hidden') continue;
    const entityPermissionKeys = new Map(
      manifest.metadata.entities.map((e) => [e.key, e.permissionsKey]),
    );
    entities.push(...manifest.entities.map((e) => ({ ...e, module: manifest.key })));
    for (const entity of manifest.metadata.entities) {
      const owner = manifest.features.find((f) => f.owns.entities.includes(entity.key));
      const mode = selectionMode(manifest, owner?.key ?? null, enabled);
      if (mode === 'off' || mode === 'hidden') continue;
      entities.push({
        key: entity.permissionsKey,
        label: entity.label,
        module: manifest.key,
        fields: entity.fields
          .filter((f) => f.type !== 'table')
          .map((f) => ({
            name: f.storage === 'cf' ? `cf.${f.key}` : f.key,
            label: f.label,
            sensitive: f.sensitive ?? false,
          })),
      });
    }
    // New numbered documents and messages only where the module/feature is fully on.
    for (const docType of manifest.documentTypes) {
      const owner = manifest.features.find((f) => f.owns.documentTypes.includes(docType.key));
      if (selectionMode(manifest, owner?.key ?? null, enabled) !== 'active') continue;
      if (disabled.has(`documentTypes:${docType.key}`)) continue;
      documentTypes.push({ ...docType, module: manifest.key, feature: owner?.key ?? null });
    }
    for (const template of manifest.messageTemplates) {
      const owner = manifest.features.find((f) => f.owns.messageTemplates.includes(template.key));
      if (selectionMode(manifest, owner?.key ?? null, enabled) !== 'active') continue;
      if (disabled.has(`messageTemplates:${template.key}`)) continue;
      messageTemplates.push({ ...template, module: manifest.key, feature: owner?.key ?? null });
    }
    for (const permission of manifest.permissions) {
      add(manifest, permission, ownerOf(manifest, permission.key, entityPermissionKeys));
    }
  }
  for (const d of derived) {
    const manifest = manifests.find((m) => m.key === d.module);
    if (!manifest || byKey.has(d.permission.key)) continue;
    // Not schema-parsed: metadata keys may have two segments (`report.collections`).
    const p = d.permission;
    const permission: PermissionDefinition = {
      key: p.key,
      label: p.label,
      ...(p.description ? { description: p.description } : {}),
      ...(p.entityLabel ? { entityLabel: p.entityLabel } : {}),
      risk: p.risk ?? 'low',
      supportsScope: p.supportsScope ?? false,
      supportsLimit: p.supportsLimit ?? false,
      portal: p.portal ?? false,
    };
    add(manifest, permission, undefined, d.feature);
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

const READONLY_RESOURCE_KINDS = new Set(['menu', 'view', 'form', 'report', 'dashboard', 'print']);

/** Resource permission kind → `owns` kind, for `disabledItems`. */
const ITEM_KIND_BY_PERMISSION: Record<string, string> = {
  menu: 'menus',
  report: 'reports',
  dashboard: 'dashboards',
  form: 'forms',
  view: 'views',
  print: 'printTemplates',
};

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
