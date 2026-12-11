// Module + feature loader (docs/02 §2, 04 §3.3, P2-03). From the shipped module manifests and
// what the license enables it works out, before anything else starts:
//   - the dependency order (hard deps first; cycles and missing deps are errors),
//   - the selection is valid (deps enabled, sub-features under their parent, no conflicts),
//   - the mode of every module, feature and owned item: `active`, `readonly` / `hidden`
//     (deselected after data existed — data kept, never dropped) or `off` (absent),
//   - which modules load code (routes, handlers) and which run migrations,
//   - the permission catalog, and the BASE metadata with everything deselected removed.
// Isomorphic and pure: the control plane uses the same function to preview "what will be removed".
import type { Automation } from './automation.js';
import type { Dashboard } from './dashboard.js';
import type { EntityDefinition, FieldDefinition } from './entity.js';
import type { FormDefinition, FormItem } from './form.js';
import type { Menu, MenuGroup } from './menu.js';
import type { CodeRefDeclaration, ModuleManifest } from './module-manifest.js';
import type { NotificationTemplate, NumberSeriesDefinition } from './overlay.js';
import {
  buildPermissionCatalog,
  type DerivedPermission,
  type EnabledFeatures,
  type FeatureManifest,
  type FeatureOwns,
  matchesGlob,
  type PermissionCatalog,
  selectionMode,
} from './permissions.js';
import type { PrintTemplate } from './print-template.js';
import type { ReportDefinition } from './report.js';
import type { RoleTemplate } from './role-template.js';
import type { FeatureFlag, SettingDefinition, Translation } from './settings.js';
import type { ViewDefinition } from './view.js';
import type { WorkflowDefinition } from './workflow.js';

export type Availability = 'active' | 'readonly' | 'hidden' | 'off';

/** Item kinds a feature can own (the `owns` keys that name whole objects). */
export type ItemKind = Exclude<
  keyof FeatureOwns,
  'permissions' | 'fields' | 'fieldGroups' | 'routes' | 'settings'
>;

export interface ModuleIssue {
  level: 'error' | 'warning';
  code:
    | 'duplicate_module'
    | 'dependency_cycle'
    | 'unknown_dependency'
    | 'missing_dependency'
    | 'feature_without_module'
    | 'parent_feature_off'
    | 'feature_conflict'
    | 'unknown_module'
    | 'unknown_feature';
  key: string;
  message: string;
}

export class ModuleResolutionError extends Error {
  constructor(readonly issues: ModuleIssue[]) {
    super(`Invalid module selection:\n${issues.map((i) => `- ${i.message}`).join('\n')}`);
    this.name = 'ModuleResolutionError';
  }
}

/** The base metadata of the enabled modules and features (input of the overlay merge, P2-04). */
export interface MetadataBundle {
  entities: EntityDefinition[];
  forms: FormDefinition[];
  views: ViewDefinition[];
  workflows: WorkflowDefinition[];
  automations: Automation[];
  printTemplates: PrintTemplate[];
  reports: ReportDefinition[];
  dashboards: Dashboard[];
  menu: Menu;
  settings: SettingDefinition[];
  featureFlags: FeatureFlag[];
  roleTemplates: RoleTemplate[];
  translations: Translation[];
  numberSeries: NumberSeriesDefinition[];
  notificationTemplates: NotificationTemplate[];
  /** `<kind>:<key>` of items kept READ-ONLY (deselected with data: view/report/export only). */
  readonly: string[];
  /** Owner of every object, `<kind>:<key>` → module and feature (null = the module itself). */
  owners: Record<string, { module: string; feature: string | null }>;
}

export interface ModuleSet {
  /** Every shipped module, dependencies first. */
  readonly manifests: readonly ModuleManifest[];
  readonly enabled: EnabledFeatures;
  /** Problems that don't stop the runtime (e.g. the license names a module we don't ship). */
  readonly warnings: readonly ModuleIssue[];
  moduleMode(key: string): Availability;
  featureMode(key: string): Availability;
  /** Mode of a module-declared item; objects no module declares (overlay-made) are `active`. */
  itemMode(kind: ItemKind, key: string): Availability;
  fieldMode(entity: string, field: FieldDefinition): Availability;
  /** Mode of the module/feature that owns an API path (`/real-estate/leases/1`); null = none. */
  routeMode(path: string): Availability | null;
  /** `license.hasModule()` semantics: fully on. */
  hasModule(key: string): boolean;
  hasFeature(key: string): boolean;
  /** Modules whose code loads (routes, services): active or read-only. */
  readonly loaded: readonly ModuleManifest[];
  /** Modules whose migrations run: every one that is or was enabled (tables keep their data). */
  readonly migrating: readonly ModuleManifest[];
  catalog(derived?: readonly DerivedPermission[]): PermissionCatalog;
  baseMetadata(): MetadataBundle;
  /** Components and hooks declared by the active modules (Studio pickers and checks). */
  codeRefs(): CodeRefs;
}

export interface CodeRefs {
  components: (CodeRefDeclaration & { module: string })[];
  hooks: (CodeRefDeclaration & { module: string })[];
}

const RANK: Record<Availability, number> = { off: 0, hidden: 1, readonly: 2, active: 3 };
const lowest = (...modes: Availability[]): Availability =>
  modes.reduce((a, b) => (RANK[a] <= RANK[b] ? a : b), 'active');
export const isVisible = (mode: Availability) => mode === 'active' || mode === 'readonly';

/** A catalog item without its `module`/`feature` bookkeeping. */
function omitOwner<T extends { module: string; feature: string | null }>(
  item: T,
): Omit<T, 'module' | 'feature'> {
  const copy: Partial<T> = { ...item };
  delete copy.module;
  delete copy.feature;
  return copy as Omit<T, 'module' | 'feature'>;
}

/** Dependencies first; alwaysOn modules lead. Throws on duplicates, unknown deps and cycles. */
function dependencyOrder(manifests: readonly ModuleManifest[], issues: ModuleIssue[]) {
  const byKey = new Map<string, ModuleManifest>();
  for (const m of manifests) {
    if (byKey.has(m.key)) {
      issues.push({
        level: 'error',
        code: 'duplicate_module',
        key: m.key,
        message: `Module "${m.key}" is shipped twice`,
      });
    }
    byKey.set(m.key, m);
  }
  const order: ModuleManifest[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (m: ModuleManifest, path: string[]) => {
    if (state.get(m.key) === 'done') return;
    if (state.get(m.key) === 'visiting') {
      issues.push({
        level: 'error',
        code: 'dependency_cycle',
        key: m.key,
        message: `Dependency cycle: ${[...path, m.key].join(' → ')}`,
      });
      return;
    }
    state.set(m.key, 'visiting');
    for (const dep of m.dependsOn) {
      const target = byKey.get(dep);
      if (!target) {
        issues.push({
          level: 'error',
          code: 'unknown_dependency',
          key: m.key,
          message: `Module "${m.key}" depends on "${dep}", which is not shipped`,
        });
      } else visit(target, [...path, m.key]);
    }
    state.set(m.key, 'done');
    order.push(m);
  };
  const sorted = [...byKey.values()].sort(
    (a, b) => Number(b.alwaysOn) - Number(a.alwaysOn) || a.key.localeCompare(b.key),
  );
  for (const m of sorted) visit(m, []);
  return order;
}

export function resolveModules(
  manifests: readonly ModuleManifest[],
  enabled: EnabledFeatures,
): ModuleSet {
  const issues: ModuleIssue[] = [];
  const order = dependencyOrder(manifests, issues);
  const moduleByKey = new Map(order.map((m) => [m.key, m]));
  const featureByKey = new Map<string, { feature: FeatureManifest; module: ModuleManifest }>();
  for (const m of order)
    for (const f of m.features) featureByKey.set(f.key, { feature: f, module: m });
  const disabled = new Set(enabled.disabledItems ?? []);

  const moduleMode = (key: string): Availability => {
    const m = moduleByKey.get(key);
    return m ? selectionMode(m, null, enabled) : 'off';
  };
  const featureMode = (key: string): Availability => {
    const hit = featureByKey.get(key);
    return hit ? selectionMode(hit.module, key, enabled) : 'off';
  };

  // ---------------------------------------------------------------- selection checks
  for (const key of enabled.modules) {
    if (!moduleByKey.has(key)) {
      issues.push({
        level: 'warning',
        code: 'unknown_module',
        key,
        message: `The license enables module "${key}", which this runtime does not ship`,
      });
    }
  }
  for (const key of enabled.features) {
    if (!featureByKey.has(key)) {
      issues.push({
        level: 'warning',
        code: 'unknown_feature',
        key,
        message: `The license enables feature "${key}", which this runtime does not ship`,
      });
    }
  }
  const isOn = (key: string) =>
    moduleByKey.has(key) ? moduleMode(key) !== 'off' : featureMode(key) !== 'off';
  for (const m of order) {
    if (moduleMode(m.key) === 'off') continue;
    for (const dep of m.dependsOn) {
      if (moduleByKey.has(dep) && moduleMode(dep) === 'off') {
        issues.push({
          level: 'error',
          code: 'missing_dependency',
          key: m.key,
          message: `Module "${m.key}" needs module "${dep}", which is not enabled`,
        });
      }
    }
  }
  for (const key of enabled.features) {
    const hit = featureByKey.get(key);
    if (!hit) continue;
    const { feature, module } = hit;
    if (moduleMode(module.key) === 'off') {
      issues.push({
        level: 'error',
        code: 'feature_without_module',
        key,
        message: `Feature "${key}" is enabled but its module "${module.key}" is not`,
      });
    }
    const parts = key.split('.');
    const parent = parts.slice(0, -1).join('.');
    if (parts.length > 2 && featureByKey.has(parent) && !enabled.features.includes(parent)) {
      issues.push({
        level: 'error',
        code: 'parent_feature_off',
        key,
        message: `Feature "${key}" needs its parent feature "${parent}"`,
      });
    }
    for (const dep of feature.dependsOn) {
      if (!isOn(dep)) {
        issues.push({
          level: 'error',
          code: 'missing_dependency',
          key,
          message: `Feature "${key}" needs "${dep}", which is not enabled`,
        });
      }
    }
    for (const other of feature.conflictsWith) {
      if (enabled.features.includes(other)) {
        issues.push({
          level: 'error',
          code: 'feature_conflict',
          key,
          message: `Features "${key}" and "${other}" can't be enabled together`,
        });
      }
    }
  }
  const errors = issues.filter((i) => i.level === 'error');
  if (errors.length) throw new ModuleResolutionError(errors);

  // ---------------------------------------------------------------- ownership
  /** `<kind>:<key>` → most specific owning feature. */
  const itemOwner = new Map<string, { module: ModuleManifest; feature: string | null }>();
  for (const m of order) {
    const md = m.metadata;
    const declare = (kind: ItemKind, keys: string[]) => {
      for (const key of keys) itemOwner.set(`${kind}:${key}`, { module: m, feature: null });
    };
    declare('entities', [...md.entities.map((e) => e.key), ...m.entities.map((e) => e.key)]);
    declare(
      'forms',
      md.forms.map((f) => f.key),
    );
    declare(
      'views',
      md.views.map((v) => v.key),
    );
    declare(
      'workflows',
      md.workflows.map((w) => w.key),
    );
    declare(
      'automations',
      md.automations.map((a) => a.key),
    );
    declare(
      'printTemplates',
      md.printTemplates.map((p) => p.key),
    );
    declare(
      'reports',
      md.reports.map((r) => r.key),
    );
    declare(
      'dashboards',
      md.dashboards.map((d) => d.key),
    );
    declare(
      'dashboardWidgets',
      md.dashboards.flatMap((d) => d.widgets.map((w) => `${d.key}.${w.key}`)),
    );
    declare(
      'menus',
      md.menus.flatMap((g) => g.items.map((i) => i.key)),
    );
    declare(
      'documentTypes',
      m.documentTypes.map((d) => d.key),
    );
    declare(
      'messageTemplates',
      m.messageTemplates.map((t) => t.key),
    );
    // Features in key order, so a sub-feature (longer key) overrides its parent.
    for (const f of [...m.features].sort((a, b) => a.key.length - b.key.length)) {
      for (const kind of Object.keys(f.owns) as (keyof FeatureOwns)[]) {
        const owned = f.owns[kind];
        if (!Array.isArray(owned) || kind === 'permissions' || kind === 'routes') continue;
        if (kind === 'settings') continue;
        for (const key of owned) itemOwner.set(`${kind}:${key}`, { module: m, feature: f.key });
      }
    }
  }

  const ownerMode = (owner: { module: ModuleManifest; feature: string | null }) =>
    owner.feature ? featureMode(owner.feature) : moduleMode(owner.module.key);

  const itemMode = (kind: ItemKind, key: string): Availability => {
    if (disabled.has(`${kind}:${key}`)) return 'off';
    const owner = itemOwner.get(`${kind}:${key}`);
    // Not declared by any module: the client's own (overlay) object — nothing to license.
    if (!owner) return 'active';
    return ownerMode(owner);
  };

  const fieldMode = (entity: string, field: FieldDefinition): Availability => {
    const modes: Availability[] = [itemMode('entities', entity)];
    if (disabled.has(`fields:${entity}.${field.key}`)) return 'off';
    if (field.fieldGroup && disabled.has(`fieldGroups:${entity}:${field.fieldGroup}`)) return 'off';
    for (const m of order) {
      for (const f of m.features) {
        const ownsField = f.owns.fields[entity]?.includes(field.key);
        const ownsGroup =
          field.fieldGroup && f.owns.fieldGroups[entity]?.includes(field.fieldGroup);
        if (ownsField || ownsGroup || field.feature === f.key) modes.push(featureMode(f.key));
      }
    }
    return lowest(...modes);
  };

  const settingMode = (key: string): Availability => {
    for (const m of order) {
      if (!m.metadata.settings.some((s) => s.key === key)) continue;
      let best: FeatureManifest | undefined;
      for (const f of m.features) {
        if (
          f.owns.settings.some((g) => matchesGlob(g, key)) &&
          (!best || f.key.length > best.key.length)
        ) {
          best = f;
        }
      }
      return best ? featureMode(best.key) : moduleMode(m.key);
    }
    return 'off';
  };

  const routeMode = (path: string): Availability | null => {
    let best: { len: number; mode: Availability } | null = null;
    for (const m of order) {
      const prefix = m.routePrefix;
      if (!prefix || !(path === prefix || path.startsWith(`${prefix}/`))) continue;
      if (!best || prefix.length > best.len) best = { len: prefix.length, mode: moduleMode(m.key) };
      for (const f of m.features) {
        for (const glob of f.owns.routes) {
          const base = glob.endsWith('*') ? glob.slice(0, -1) : glob;
          const hit = glob.endsWith('*') ? path.startsWith(base) : path === base;
          if (hit && base.length >= best.len) best = { len: base.length, mode: featureMode(f.key) };
        }
      }
    }
    return best?.mode ?? null;
  };

  // ---------------------------------------------------------------- base metadata
  const baseMetadata = (): MetadataBundle => {
    const readonly: string[] = [];
    const owners: MetadataBundle['owners'] = {};
    const keep = (kind: ItemKind, key: string): boolean => {
      const mode = itemMode(kind, key);
      const owner = itemOwner.get(`${kind}:${key}`);
      if (owner) owners[`${kind}:${key}`] = { module: owner.module.key, feature: owner.feature };
      if (mode === 'readonly') readonly.push(`${kind}:${key}`);
      return isVisible(mode);
    };
    const active = order.filter((m) => isVisible(moduleMode(m.key)));
    const md = active.map((m) => m.metadata);

    const entities = md
      .flatMap((x) => x.entities)
      .filter((e) => keep('entities', e.key))
      .map((e) => ({ ...e, fields: e.fields.filter((f) => isVisible(fieldMode(e.key, f))) }));
    const entityByKey = new Map(entities.map((e) => [e.key, e]));
    const hasField = (entity: string, field: string) =>
      entityByKey.get(entity)?.fields.some((f) => f.key === field) ?? false;

    const pruneItem = (entity: string) => (item: FormItem) => {
      if ('field' in item) return hasField(entity, item.field);
      if ('childTable' in item) {
        const field = entityByKey.get(entity)?.fields.find((f) => f.key === item.childTable);
        return Boolean(field);
      }
      return true;
    };
    const forms = md
      .flatMap((x) => x.forms)
      .filter((f) => entityByKey.has(f.entity) && keep('forms', f.key))
      .map((f) => ({
        ...f,
        layout: {
          ...f.layout,
          // Sections whose every item belonged to a deselected feature go, then empty tabs.
          tabs: f.layout.tabs
            .map((tab) => ({
              ...tab,
              sections: tab.sections
                .map((s) => ({ ...s, items: s.items.filter(pruneItem(f.entity)) }))
                .filter((s) => s.items.length > 0),
            }))
            .filter((tab) => tab.sections.length > 0),
        },
      }));
    const views = md
      .flatMap((x) => x.views)
      .filter((v) => entityByKey.has(v.entity) && keep('views', v.key))
      .filter((v) => !v.kanbanField || hasField(v.entity, v.kanbanField))
      .map((v) => ({
        ...v,
        columns: v.columns.filter((c) => c.field.includes('.') || hasField(v.entity, c.field)),
        quickFilters: v.quickFilters.filter((q) => q.includes('.') || hasField(v.entity, q)),
        sort: v.sort.filter((s) => s.field.includes('.') || hasField(v.entity, s.field)),
      }));
    const workflows = md
      .flatMap((x) => x.workflows)
      .filter((w) => entityByKey.has(w.entity) && keep('workflows', w.key));
    // Automations act: only where their owner is fully on.
    const automations = md
      .flatMap((x) => x.automations)
      .filter((a) => {
        if (itemMode('automations', a.key) !== 'active') return false;
        keep('automations', a.key);
        const entity = 'entity' in a.trigger ? a.trigger.entity : null;
        return !entity || itemMode('entities', entity) === 'active';
      });
    const printTemplates = md
      .flatMap((x) => x.printTemplates)
      .filter((p) => entityByKey.has(p.entity) && keep('printTemplates', p.key));
    const reports = md
      .flatMap((x) => x.reports)
      .filter((r) => keep('reports', r.key))
      .filter((r) => !('entity' in r.source) || entityByKey.has(r.source.entity));
    const reportKeys = new Set(reports.map((r) => r.key));
    const dashboards = md
      .flatMap((x) => x.dashboards)
      .filter((d) => keep('dashboards', d.key))
      .map((d) => ({
        ...d,
        widgets: d.widgets.filter(
          (w) => keep('dashboardWidgets', `${d.key}.${w.key}`) && reportKeys.has(w.report),
        ),
      }));
    const groups = new Map<string, MenuGroup>();
    for (const g of md.flatMap((x) => x.menus)) {
      const items = g.items.filter((i) => keep('menus', i.key));
      if (!items.length) continue;
      const existing = groups.get(g.key);
      if (existing) existing.items.push(...items);
      else groups.set(g.key, { ...g, items: [...items] });
    }
    const settings: SettingDefinition[] = [];
    for (const s of md.flatMap((x) => x.settings)) {
      const mode = settingMode(s.key);
      if (!isVisible(mode)) continue;
      if (mode === 'readonly') readonly.push(`settings:${s.key}`);
      settings.push(s);
    }
    const catalog = buildPermissionCatalog(order, enabled);
    return {
      entities,
      forms,
      views,
      workflows,
      automations,
      printTemplates,
      reports,
      dashboards,
      menu: {
        key: 'main',
        // Stable sort: by `order` (default 500), then module load order.
        groups: [...groups.values()].sort((a, b) => (a.order ?? 500) - (b.order ?? 500)),
      },
      settings,
      featureFlags: md.flatMap((x) => x.featureFlags),
      roleTemplates: md.flatMap((x) => x.roleTemplates),
      translations: md.flatMap((x) => x.translations),
      numberSeries: catalog.documentTypes.map((d) => omitOwner(d)),
      notificationTemplates: catalog.messageTemplates.map((t) => omitOwner(t)),
      readonly,
      owners,
    };
  };

  return {
    manifests: order,
    enabled,
    warnings: issues.filter((i) => i.level === 'warning'),
    moduleMode,
    featureMode,
    itemMode,
    fieldMode,
    routeMode,
    hasModule: (key) => moduleMode(key) === 'active',
    hasFeature: (key) => featureMode(key) === 'active',
    loaded: order.filter((m) => isVisible(moduleMode(m.key))),
    migrating: order.filter((m) => moduleMode(m.key) !== 'off'),
    catalog: (derived = []) => buildPermissionCatalog(order, enabled, derived),
    baseMetadata,
    codeRefs: () => {
      const active = order.filter((m) => moduleMode(m.key) === 'active');
      return {
        components: active.flatMap((m) => m.components.map((c) => ({ ...c, module: m.key }))),
        hooks: active.flatMap((m) => m.hooks.map((h) => ({ ...h, module: m.key }))),
      };
    },
  };
}
