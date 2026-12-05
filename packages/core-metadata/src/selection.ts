// Feature selection before delivery (docs/04 §3.3, P3-02b): the 4-level tree (module → feature →
// sub-feature → items) from the module manifests, dependency-aware select / deselect, the "what
// will be removed" summary, price totals and validation through `resolveModules`. Pure and
// isomorphic: the control plane's API validates with it, its console runs it live in the browser.
import { sumMoney, toMoneyString } from '@nexus/contracts';

import type { I18nText } from './i18n-text.js';
import { type ModuleIssue, ModuleResolutionError, resolveModules } from './loader.js';
import type { ModuleManifest } from './module-manifest.js';
import type { EnabledFeatures, FeatureManifest } from './permissions.js';

/** What the vendor saves on a subscription; it becomes the license's selection (05 §3.1). */
export interface FeatureSelection {
  modules: string[];
  features: string[];
  /** `<owns kind>:<key>` trimmed single items, e.g. `reports:hr.pf_ledger`. */
  disabledItems: string[];
  /** Deselected-with-data handling per module/feature key (04 §3.3 "Disable later"). */
  disabledFeatureData: Record<string, 'readonly' | 'hidden'>;
}

export interface FeatureItem {
  /** `<owns kind>:<key>` — the disabledItems format. */
  id: string;
  kind: string;
  key: string;
}

export interface FeatureNode {
  key: string;
  kind: 'module' | 'feature';
  label: I18nText;
  description?: I18nText;
  module: string;
  /** Parent module or feature key (null for modules). */
  parent: string | null;
  alwaysOn: boolean;
  /** Hard requirements declared by this node (not transitive). */
  dependsOn: string[];
  optionalDeps: string[];
  conflictsWith: string[];
  /** Default monthly price from the manifest (features only); the catalog may override. */
  priceMonthly: number | null;
  /** Single items this node owns that can be trimmed (04 §3.3 "Items"). */
  items: FeatureItem[];
  children: FeatureNode[];
}

/** `owns` kinds offered for fine trimming (screens, reports, prints, widgets, field groups). */
const TRIMMABLE = [
  'menus',
  'reports',
  'printTemplates',
  'dashboardWidgets',
  'fieldGroups',
] as const;

function featureItems(feature: FeatureManifest): FeatureItem[] {
  const out: FeatureItem[] = [];
  for (const kind of TRIMMABLE) {
    const owned = (feature.owns as Record<string, unknown>)[kind];
    if (Array.isArray(owned))
      for (const key of owned as string[]) out.push({ id: `${kind}:${key}`, kind, key });
    else if (owned && typeof owned === 'object') {
      for (const [entity, groups] of Object.entries(owned as Record<string, string[]>)) {
        for (const g of groups)
          out.push({ id: `${kind}:${entity}:${g}`, kind, key: `${entity}:${g}` });
      }
    }
  }
  return out;
}

/** The selection tree, modules in manifest order; sub-features nest under their parent. */
export function featureTree(manifests: readonly ModuleManifest[]): FeatureNode[] {
  return manifests.map((m) => {
    const nodes = new Map<string, FeatureNode>();
    const moduleNode: FeatureNode = {
      key: m.key,
      kind: 'module',
      label: m.label,
      module: m.key,
      parent: null,
      alwaysOn: m.alwaysOn,
      dependsOn: [...m.dependsOn],
      optionalDeps: [...m.optionalDeps],
      conflictsWith: [],
      priceMonthly: null,
      items: [],
      children: [],
    };
    // Shorter keys first, so a parent exists before its sub-features.
    for (const f of [...m.features].sort(
      (a, b) => a.key.split('.').length - b.key.split('.').length,
    )) {
      const parentKey = f.key.split('.').slice(0, -1).join('.');
      const parent = nodes.get(parentKey) ?? moduleNode;
      const node: FeatureNode = {
        key: f.key,
        kind: 'feature',
        label: f.label,
        ...(f.description ? { description: f.description } : {}),
        module: m.key,
        parent: parent.key,
        alwaysOn: false,
        dependsOn: [...f.dependsOn],
        optionalDeps: [],
        conflictsWith: [...f.conflictsWith],
        priceMonthly: f.pricing?.monthly ?? null,
        items: featureItems(f),
        children: [],
      };
      parent.children.push(node);
      nodes.set(f.key, node);
    }
    return moduleNode;
  });
}

/** Every node by key. */
export function indexTree(tree: readonly FeatureNode[]): Map<string, FeatureNode> {
  const map = new Map<string, FeatureNode>();
  const walk = (n: FeatureNode) => {
    map.set(n.key, n);
    n.children.forEach(walk);
  };
  tree.forEach(walk);
  return map;
}

/** Direct hard requirements of a node: its parent, its `dependsOn`. */
function directRequirements(node: FeatureNode): string[] {
  return [...(node.parent ? [node.parent] : []), ...node.dependsOn];
}

/** Everything `key` needs, transitively (excluding itself). */
export function requirementsOf(tree: readonly FeatureNode[], key: string): string[] {
  const index = indexTree(tree);
  const out = new Set<string>();
  const visit = (k: string) => {
    const node = index.get(k);
    if (!node) return;
    for (const r of directRequirements(node)) {
      if (!out.has(r)) {
        out.add(r);
        visit(r);
      }
    }
  };
  visit(key);
  out.delete(key);
  return [...out];
}

const selectedKeys = (s: FeatureSelection) => new Set([...s.modules, ...s.features]);

/** Selected keys that need `key`, transitively (children and declared dependents). */
export function dependentsOf(
  tree: readonly FeatureNode[],
  selection: FeatureSelection,
  key: string,
): string[] {
  const index = indexTree(tree);
  const selected = selectedKeys(selection);
  return [...selected].filter(
    (k) => k !== key && index.has(k) && requirementsOf(tree, k).includes(key),
  );
}

function withKeys(
  tree: readonly FeatureNode[],
  selection: FeatureSelection,
  keys: Set<string>,
): FeatureSelection {
  const index = indexTree(tree);
  const modules = tree.filter((m) => keys.has(m.key) || m.alwaysOn).map((m) => m.key);
  const features = [...index.values()]
    .filter((n) => n.kind === 'feature' && keys.has(n.key))
    .map((n) => n.key);
  const inside = (id: string) => {
    // An item stays trimmed only while its owner is selected.
    const owner = [...index.values()].find((n) => n.items.some((i) => i.id === id));
    return owner ? keys.has(owner.key) : false;
  };
  return {
    modules,
    features,
    disabledItems: selection.disabledItems.filter(inside),
    disabledFeatureData: Object.fromEntries(
      Object.entries(selection.disabledFeatureData).filter(([k]) => !keys.has(k)),
    ),
  };
}

/** Selects `key` and everything it needs. `added` lists the extra keys pulled in (shown to the user). */
export function selectFeature(
  tree: readonly FeatureNode[],
  selection: FeatureSelection,
  key: string,
): { selection: FeatureSelection; added: string[] } {
  const keys = selectedKeys(selection);
  const before = new Set(keys);
  for (const k of [key, ...requirementsOf(tree, key)]) keys.add(k);
  const next = withKeys(tree, selection, keys);
  const added = [...selectedKeys(next)].filter((k) => !before.has(k) && k !== key);
  return { selection: next, added };
}

export type DeselectResult =
  | { ok: true; selection: FeatureSelection; removed: string[] }
  /** Others depend on it: ask, then call again with `cascade`. Always-on modules can't go. */
  | { ok: false; reason: 'has_dependents' | 'always_on'; dependents: string[] };

export function deselectFeature(
  tree: readonly FeatureNode[],
  selection: FeatureSelection,
  key: string,
  options: { cascade?: boolean } = {},
): DeselectResult {
  const node = indexTree(tree).get(key);
  if (node?.alwaysOn) return { ok: false, reason: 'always_on', dependents: [] };
  const dependents = dependentsOf(tree, selection, key);
  if (dependents.length && !options.cascade)
    return { ok: false, reason: 'has_dependents', dependents };
  const keys = selectedKeys(selection);
  for (const k of [key, ...dependents]) keys.delete(k);
  return { ok: true, selection: withKeys(tree, selection, keys), removed: [key, ...dependents] };
}

/** Trims or restores one item (`<kind>:<key>`) of a selected feature. */
export function toggleItem(
  selection: FeatureSelection,
  itemId: string,
  enabled: boolean,
): FeatureSelection {
  const items = new Set(selection.disabledItems);
  if (enabled) items.delete(itemId);
  else items.add(itemId);
  return { ...selection, disabledItems: [...items].sort() };
}

export interface RemovalImpact {
  entities: string[];
  menus: string[];
  reports: string[];
  printTemplates: string[];
  permissions: string[];
  dashboards: string[];
}

/** What disappears from the client's ERP when these modules/features are deselected (04 §3.3 panel). */
export function removalImpact(
  manifests: readonly ModuleManifest[],
  keys: readonly string[],
): RemovalImpact {
  const impact: Record<keyof RemovalImpact, Set<string>> = {
    entities: new Set(),
    menus: new Set(),
    reports: new Set(),
    printTemplates: new Set(),
    permissions: new Set(),
    dashboards: new Set(),
  };
  const addOwns = (f: FeatureManifest) => {
    f.owns.entities.forEach((k) => impact.entities.add(k));
    f.owns.menus.forEach((k) => impact.menus.add(k));
    f.owns.reports.forEach((k) => impact.reports.add(k));
    f.owns.printTemplates.forEach((k) => impact.printTemplates.add(k));
    f.owns.permissions.forEach((k) => impact.permissions.add(k));
    f.owns.dashboards.forEach((k) => impact.dashboards.add(k));
  };
  for (const key of keys) {
    const m = manifests.find((x) => x.key === key);
    if (m) {
      m.metadata.entities.forEach((e) => impact.entities.add(e.key));
      m.entities.forEach((e) => impact.entities.add(e.key));
      m.metadata.menus.forEach((g) => g.items.forEach((i) => impact.menus.add(i.key)));
      m.metadata.reports.forEach((r) => impact.reports.add(r.key));
      m.metadata.printTemplates.forEach((p) => impact.printTemplates.add(p.key));
      m.metadata.dashboards.forEach((d) => impact.dashboards.add(d.key));
      m.permissions.forEach((p) => impact.permissions.add(p.key));
      m.features.forEach(addOwns);
      continue;
    }
    for (const mod of manifests) {
      for (const f of mod.features) if (f.key === key || f.key.startsWith(`${key}.`)) addOwns(f);
    }
  }
  return Object.fromEntries(
    Object.entries(impact).map(([k, v]) => [k, [...v].sort()]),
  ) as unknown as RemovalImpact;
}

/** The license/runtime form of a selection. */
export function selectionToEnabled(selection: FeatureSelection): EnabledFeatures {
  return {
    modules: selection.modules,
    features: selection.features,
    disabledItems: selection.disabledItems,
    dataModes: selection.disabledFeatureData,
  };
}

/** Problems of a selection as the runtime would see them (unknown keys, missing deps, conflicts). */
export function validateSelection(
  manifests: readonly ModuleManifest[],
  selection: FeatureSelection,
): ModuleIssue[] {
  try {
    const set = resolveModules(manifests, selectionToEnabled(selection));
    return [...set.warnings];
  } catch (error) {
    if (error instanceof ModuleResolutionError) return error.issues;
    throw error;
  }
}

/** Monthly total as an exact money string: catalog prices (key → amount) over manifest defaults. */
export function selectionPrice(
  tree: readonly FeatureNode[],
  selection: FeatureSelection,
  prices: Readonly<Record<string, string>> = {},
): string {
  const index = indexTree(tree);
  const amounts: string[] = [];
  for (const key of selectedKeys(selection)) {
    const own = prices[key];
    const fallback = index.get(key)?.priceMonthly;
    amounts.push(own ?? (fallback !== null && fallback !== undefined ? String(fallback) : '0'));
  }
  return toMoneyString(sumMoney(amounts));
}

/** Everything on — the starting point of the Enterprise edition. */
export function fullSelection(tree: readonly FeatureNode[]): FeatureSelection {
  const index = indexTree(tree);
  return {
    modules: tree.map((m) => m.key),
    features: [...index.values()].filter((n) => n.kind === 'feature').map((n) => n.key),
    disabledItems: [],
    disabledFeatureData: {},
  };
}

/** A selection from wanted keys: requirements added, always-on modules included, unknown keys dropped. */
export function selectionFrom(
  tree: readonly FeatureNode[],
  keys: readonly string[],
): FeatureSelection {
  const index = indexTree(tree);
  let selection: FeatureSelection = {
    modules: tree.filter((m) => m.alwaysOn).map((m) => m.key),
    features: [],
    disabledItems: [],
    disabledFeatureData: {},
  };
  for (const k of keys) if (index.has(k)) selection = selectFeature(tree, selection, k).selection;
  return selection;
}
