// Overlay merge (docs/03 §13, P2-04): base metadata (enabled modules, from the loader) + the
// client's overlay package (Studio) = the EFFECTIVE metadata that drives the API and the UI.
//   1. the base comes from `resolveModules(...).baseMetadata()` — only licensed modules/features;
//   2. operations apply in array order (`put*` inserts or fully replaces by key);
//   3. operations touching something the license doesn't enable are skipped and reported
//      (warnings) — a package can never enable anything;
//   4. the result is validated: each object against its schema again, then the references
//      ACROSS definitions (fields, lookups, child tables, workflows, number series, templates,
//      reports, expression variables, menu targets);
//   5. `metadataHash()` gives the version (SHA-256 of canonical JSON) used for caches and ETags.
// Pure and isomorphic: Studio (control plane) validates a draft with exactly this code.
import type { z } from 'zod';

import { type Automation, AutomationSchema } from './automation.js';
import { DashboardSchema } from './dashboard.js';
import { type EntityDefinition, EntityDefinitionSchema, type FieldDefinition } from './entity.js';
import type { Expr } from './expr.js';
import { FormDefinitionSchema } from './form.js';
import type { ItemKind, MetadataBundle, ModuleSet } from './loader.js';
import { MenuSchema } from './menu.js';
import type { OverlayOperation, OverlayPackage } from './overlay.js';
import { PrintTemplateSchema } from './print-template.js';
import { ReportDefinitionSchema } from './report.js';
import type { SettingDefinition } from './settings.js';
import { ViewDefinitionSchema } from './view.js';
import { WorkflowDefinitionSchema } from './workflow.js';

export interface MergeIssue {
  level: 'error' | 'warning';
  /** Index of the overlay operation, when one caused it. */
  op?: number;
  /** Where: `entities.real_estate.unit.fields.facing`, `forms.unit.default.layout…`. */
  path: string;
  code:
    | 'unknown_entity'
    | 'unknown_field'
    | 'unknown_key'
    | 'duplicate_key'
    | 'not_allowed'
    | 'unlicensed'
    | 'invalid'
    | 'unknown_reference'
    | 'unresolved_variable';
  message: string;
}

export interface EffectiveMetadata extends Omit<MetadataBundle, 'owners'> {
  owners: MetadataBundle['owners'];
  /** Setting values set by the package (`setSetting`); the client's own values live at runtime. */
  settingValues: Record<string, unknown>;
  /** Fields archived by `archiveField`: gone from the UI/API, their data kept (03 §5.1). */
  archivedFields: Record<string, FieldDefinition[]>;
  /** The installed package version; null = base metadata only. */
  packageVersion: number | null;
}

export interface MergeResult {
  metadata: EffectiveMetadata;
  errors: MergeIssue[];
  warnings: MergeIssue[];
}

export interface MergeOptions {
  /** The license-resolved module set: tells "unlicensed" apart from "unknown" (step 3). */
  modules?: Pick<ModuleSet, 'itemMode'>;
  /** Permission keys that exist (catalog), to check role templates. */
  permissionExists?: (key: string) => boolean;
}

const clone = <T>(value: T): T => structuredClone(value);
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `patchField` deep merge: objects merge, everything else (arrays included) replaces. */
export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isObject(base) || !isObject(patch)) return clone(patch) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    out[k] = isObject(out[k]) && isObject(v) ? deepMerge(out[k], v) : clone(v);
  }
  return out as T;
}

/** Variables an expression reads at the top level — not the item-relative ones inside map etc. */
export function rootVars(expr: Expr): string[] {
  const out: string[] = [];
  const ITEM_SCOPED = new Set(['map', 'filter', 'all', 'some', 'none', 'reduce']);
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isObject(node)) return;
    for (const [op, arg] of Object.entries(node)) {
      if (op === 'var') {
        const name: unknown = Array.isArray(arg) ? arg[0] : arg;
        if (typeof name === 'string' && !out.includes(name)) out.push(name);
        if (Array.isArray(arg)) arg.slice(1).forEach(walk);
      } else if (ITEM_SCOPED.has(op) && Array.isArray(arg)) {
        walk(arg[0]); // the list; the body reads the item
        if (op === 'reduce') walk(arg[2]);
      } else walk(arg);
    }
  };
  walk(expr);
  return out;
}

/** Context roots every expression may read (03 §4.1). */
const CONTEXT_ROOTS = new Set(['parent', 'user', 'company', 'settings', 'today', '']);

type Collection =
  | 'forms'
  | 'views'
  | 'workflows'
  | 'automations'
  | 'reports'
  | 'dashboards'
  | 'printTemplates'
  | 'notificationTemplates'
  | 'roleTemplates'
  | 'numberSeries';

const PUT: Record<string, { collection: Collection; prop: string; kind?: ItemKind }> = {
  putForm: { collection: 'forms', prop: 'form', kind: 'forms' },
  putView: { collection: 'views', prop: 'view', kind: 'views' },
  putWorkflow: { collection: 'workflows', prop: 'workflow', kind: 'workflows' },
  putAutomation: { collection: 'automations', prop: 'automation', kind: 'automations' },
  putReport: { collection: 'reports', prop: 'report', kind: 'reports' },
  putDashboard: { collection: 'dashboards', prop: 'dashboard', kind: 'dashboards' },
  putPrintTemplate: { collection: 'printTemplates', prop: 'template', kind: 'printTemplates' },
  putNumberSeries: { collection: 'numberSeries', prop: 'numberSeries', kind: 'documentTypes' },
  putNotificationTemplate: {
    collection: 'notificationTemplates',
    prop: 'template',
    kind: 'messageTemplates',
  },
  putRoleTemplate: { collection: 'roleTemplates', prop: 'roleTemplate' },
};
const HIDE: Record<string, { collection: Collection; kind?: ItemKind }> = {
  hideForm: { collection: 'forms', kind: 'forms' },
  hideView: { collection: 'views', kind: 'views' },
  hideWorkflow: { collection: 'workflows', kind: 'workflows' },
  hideAutomation: { collection: 'automations', kind: 'automations' },
  hideReport: { collection: 'reports', kind: 'reports' },
  hideDashboard: { collection: 'dashboards', kind: 'dashboards' },
  hidePrintTemplate: { collection: 'printTemplates', kind: 'printTemplates' },
  hideNotificationTemplate: { collection: 'notificationTemplates', kind: 'messageTemplates' },
  hideRoleTemplate: { collection: 'roleTemplates' },
};

/** Entity a put object belongs to (to tell "unlicensed entity" from "unknown"). */
function entityOf(obj: unknown): string | null {
  if (!isObject(obj)) return null;
  if (typeof obj['entity'] === 'string') return obj['entity'];
  const trigger = obj['trigger'];
  if (isObject(trigger) && typeof trigger['entity'] === 'string') return trigger['entity'];
  const source = obj['source'];
  if (isObject(source) && typeof source['entity'] === 'string') return source['entity'];
  return null;
}

export function mergeMetadata(
  base: MetadataBundle,
  overlay: OverlayPackage | null,
  options: MergeOptions = {},
): MergeResult {
  const md: EffectiveMetadata = {
    ...clone(base),
    settingValues: {},
    archivedFields: {},
    packageVersion: overlay?.packageVersion ?? null,
  };
  const errors: MergeIssue[] = [];
  const warnings: MergeIssue[] = [];
  const issue = (i: MergeIssue) => (i.level === 'error' ? errors : warnings).push(i);
  const mode = (kind: ItemKind, key: string) => options.modules?.itemMode(kind, key) ?? 'active';
  /** Owned by a module/feature the license leaves out (it exists, just not here). */
  const unlicensed = (kind: ItemKind, key: string) => {
    const m = mode(kind, key);
    return m === 'off' || m === 'hidden';
  };
  const entity = (key: string) => md.entities.find((e) => e.key === key);

  /** The entity an op targets, or a reported problem (unlicensed → warning, else error). */
  const target = (op: number, key: string): EntityDefinition | null => {
    const e = entity(key);
    if (e) return e;
    if (options.modules && unlicensed('entities', key)) {
      issue({
        level: 'warning',
        op,
        path: `entities.${key}`,
        code: 'unlicensed',
        message: `Skipped: entity "${key}" is not licensed`,
      });
    } else {
      issue({
        level: 'error',
        op,
        path: `entities.${key}`,
        code: 'unknown_entity',
        message: `No entity "${key}"`,
      });
    }
    return null;
  };
  const fieldIndex = (op: number, e: EntityDefinition, key: string): number => {
    const i = e.fields.findIndex((f) => f.key === key);
    if (i < 0) {
      issue({
        level: 'error',
        op,
        path: `entities.${e.key}.fields.${key}`,
        code: 'unknown_field',
        message: `No field "${key}" on ${e.key}`,
      });
    }
    return i;
  };

  // ------------------------------------------------------------------ 2. apply operations
  (overlay?.operations ?? []).forEach((operation: OverlayOperation, op) => {
    switch (operation.op) {
      case 'addField': {
        const e = target(op, operation.entity);
        if (!e) return;
        const f = operation.field;
        if (e.fields.some((x) => x.key === f.key)) {
          issue({
            level: 'error',
            op,
            path: `entities.${e.key}.fields.${f.key}`,
            code: 'duplicate_key',
            message: `${e.key} already has a field "${f.key}"`,
          });
          return;
        }
        if (!e.isCustom && f.storage !== 'cf') {
          issue({
            level: 'error',
            op,
            path: `entities.${e.key}.fields.${f.key}.storage`,
            code: 'not_allowed',
            message: 'Custom fields on a base entity are stored in cf (storage: "cf")',
          });
          return;
        }
        e.fields.push(clone(f));
        return;
      }
      case 'patchField': {
        const e = target(op, operation.entity);
        if (!e) return;
        const i = fieldIndex(op, e, operation.field);
        if (i < 0) return;
        e.fields[i] = deepMerge(e.fields[i]!, operation.patch);
        return;
      }
      case 'hideField': {
        const e = target(op, operation.entity);
        if (!e) return;
        const i = fieldIndex(op, e, operation.field);
        if (i >= 0) e.fields[i] = { ...e.fields[i]!, hidden: true };
        return;
      }
      case 'reorderFields': {
        const e = target(op, operation.entity);
        if (!e) return;
        const unknown = operation.order.filter((k) => !e.fields.some((f) => f.key === k));
        for (const k of unknown) fieldIndex(op, e, k);
        if (unknown.length) return;
        const rank = new Map(operation.order.map((k, i) => [k, i]));
        const listed = e.fields.filter((f) => rank.has(f.key));
        listed.sort((a, b) => rank.get(a.key)! - rank.get(b.key)!);
        e.fields = [...listed, ...e.fields.filter((f) => !rank.has(f.key))];
        return;
      }
      case 'archiveField': {
        const e = target(op, operation.entity);
        if (!e) return;
        const i = fieldIndex(op, e, operation.field);
        if (i < 0) return;
        const f = e.fields[i]!;
        if (f.system || (!e.isCustom && f.storage === 'column')) {
          issue({
            level: 'error',
            op,
            path: `entities.${e.key}.fields.${f.key}`,
            code: 'not_allowed',
            message: 'Base fields can only be hidden, not archived',
          });
          return;
        }
        e.fields.splice(i, 1);
        (md.archivedFields[e.key] ??= []).push(f);
        return;
      }
      case 'addEntity': {
        const e = operation.entity;
        if (entity(e.key)) {
          issue({
            level: 'error',
            op,
            path: `entities.${e.key}`,
            code: 'duplicate_key',
            message: `Entity "${e.key}" already exists`,
          });
          return;
        }
        if (!e.isCustom) {
          issue({
            level: 'error',
            op,
            path: `entities.${e.key}`,
            code: 'not_allowed',
            message: 'Only custom entities (x_ tables) can be added by a package',
          });
          return;
        }
        md.entities.push(clone(e));
        return;
      }
      case 'patchEntity': {
        const e = target(op, operation.entity);
        if (!e) return;
        Object.assign(e, clone(operation.patch));
        return;
      }
      case 'putMenu': {
        md.menu = clone(operation.menu);
        return;
      }
      case 'hideMenuItem': {
        let found = false;
        md.menu = {
          ...md.menu,
          groups: md.menu.groups
            .map((g) => ({
              ...g,
              items: g.items.filter((i) => {
                if (i.key === operation.key) found = true;
                return i.key !== operation.key;
              }),
            }))
            .filter((g) => g.items.length > 0),
        };
        if (!found) notFound(op, 'menus', operation.key);
        return;
      }
      case 'setSetting': {
        const def = md.settings.find((s) => s.key === operation.key);
        if (!def) return notFound(op, 'settings', operation.key);
        const problem = settingValueProblem(def, operation.value);
        if (problem) {
          issue({
            level: 'error',
            op,
            path: `settings.${operation.key}`,
            code: 'invalid',
            message: problem,
          });
          return;
        }
        md.settingValues[operation.key] = clone(operation.value);
        return;
      }
      case 'putTranslation': {
        const t = operation.translation;
        md.translations = [
          ...md.translations.filter((x) => !(x.locale === t.locale && x.key === t.key)),
          clone(t),
        ];
        return;
      }
      default: {
        const put = PUT[operation.op];
        if (put) {
          const obj = (operation as unknown as Record<string, { key: string }>)[put.prop]!;
          const owner = entityOf(obj);
          if (owner && !entity(owner)) {
            target(op, owner);
            return;
          }
          if (put.kind && isOwnedByOff(put.kind, obj.key)) {
            issue({
              level: 'warning',
              op,
              path: `${put.collection}.${obj.key}`,
              code: 'unlicensed',
              message: `Skipped: "${obj.key}" belongs to a feature that is not licensed`,
            });
            return;
          }
          const list = md[put.collection] as { key: string }[];
          const i = list.findIndex((x) => x.key === obj.key);
          if (i >= 0) list[i] = clone(obj);
          else list.push(clone(obj));
          return;
        }
        const hide = HIDE[operation.op];
        if (hide) {
          const key = (operation as { key: string }).key;
          const list = md[hide.collection] as { key: string }[];
          const i = list.findIndex((x) => x.key === key);
          if (i < 0) return notFound(op, hide.kind ?? hide.collection, key);
          list.splice(i, 1);
        }
      }
    }
  });

  /** Was this key declared by a module/feature that the license leaves out? */
  function isOwnedByOff(kind: ItemKind, key: string): boolean {
    const m = options.modules?.itemMode(kind, key);
    return m === 'off' || m === 'hidden';
  }

  function notFound(op: number, kind: string, key: string): void {
    if (options.modules && isOwnedByOffAny(kind, key)) {
      issue({
        level: 'warning',
        op,
        path: `${kind}.${key}`,
        code: 'unlicensed',
        message: `Skipped: "${key}" belongs to a feature that is not licensed`,
      });
      return;
    }
    issue({
      level: 'error',
      op,
      path: `${kind}.${key}`,
      code: 'unknown_key',
      message: `No ${kind} "${key}"`,
    });
  }
  function isOwnedByOffAny(kind: string, key: string): boolean {
    if (kind === 'settings') return false;
    return isOwnedByOff(kind as ItemKind, key);
  }

  // ------------------------------------------------------------------ 4. validate
  validate(md, issue, options);
  return { metadata: md, errors, warnings };
}

/** Why a setting value doesn't fit its definition, or null. */
export function settingValueProblem(def: SettingDefinition, value: unknown): string | null {
  switch (def.type) {
    case 'boolean':
      return typeof value === 'boolean' ? null : 'Must be true or false';
    case 'int':
      if (!Number.isInteger(value)) return 'Must be a whole number';
      break;
    case 'decimal':
    case 'money':
      if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) {
        return 'Must be a decimal string, e.g. "500.00"';
      }
      break;
    case 'percent':
      if (
        typeof value !== 'number' &&
        !(typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value))
      ) {
        return 'Must be a number';
      }
      break;
    case 'text':
      return typeof value === 'string' && value.length <= 2000 ? null : 'Must be text';
    case 'select':
      return def.options?.some((o) => o.value === value) ? null : 'Not one of the options';
    case 'date':
      return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? null
        : 'Must be a date (YYYY-MM-DD)';
    case 'json':
      return null;
  }
  const n = Number(value);
  if (def.min !== undefined && n < def.min) return `Must be at least ${def.min}`;
  if (def.max !== undefined && n > def.max) return `Must be at most ${def.max}`;
  return null;
}

// ------------------------------------------------------------------ validation (step 4)

const schemaIssues = (
  schema: z.ZodType,
  value: unknown,
  path: string,
  issue: (i: MergeIssue) => void,
) => {
  const r = schema.safeParse(value);
  if (r.success) return;
  for (const e of r.error.issues) {
    issue({
      level: 'error',
      path: [path, ...e.path.map(String)].join('.'),
      code: 'invalid',
      message: e.message,
    });
  }
};

function validate(
  md: EffectiveMetadata,
  issue: (i: MergeIssue) => void,
  options: MergeOptions,
): void {
  const ref = (path: string, message: string) =>
    issue({ level: 'error', path, code: 'unknown_reference', message });
  const entities = new Map<string, EntityDefinition>();
  for (const e of md.entities) {
    if (entities.has(e.key)) {
      issue({
        level: 'error',
        path: `entities.${e.key}`,
        code: 'duplicate_key',
        message: `Entity "${e.key}" twice`,
      });
    }
    entities.set(e.key, e);
  }
  const tables = new Map<string, string>();
  for (const e of md.entities) {
    const other = tables.get(e.table);
    if (other) ref(`entities.${e.key}.table`, `Table "${e.table}" is already used by ${other}`);
    tables.set(e.table, e.key);
  }
  const workflows = new Map(md.workflows.map((w) => [w.key, w]));
  const numberSeries = new Set(md.numberSeries.map((n) => n.key));
  const templates = new Set(md.notificationTemplates.map((n) => n.key));
  const reports = new Set(md.reports.map((r) => r.key));
  const fieldOf = (entityKey: string, key: string) =>
    entities.get(entityKey)?.fields.find((f) => f.key === key);

  /** `field`, `cf.field`, or `lookup_field.target_field` on an entity. */
  const pathExists = (entityKey: string, path: string): boolean => {
    const [first, second] = path.split('.');
    if (first === 'cf') return fieldOf(entityKey, second ?? '')?.storage === 'cf';
    const f = fieldOf(entityKey, first!);
    if (!f)
      return (
        ['id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'version'].includes(
          first!,
        ) && !second
      );
    if (!second) return true;
    const targetEntity = f.lookup?.entity;
    return targetEntity ? pathExists(targetEntity, second) : false;
  };

  const checkExpr = (
    entityKey: string,
    expr: unknown,
    path: string,
    extraRoots: readonly string[] = [],
  ) => {
    if (expr === undefined || typeof expr === 'boolean' || expr === null) return;
    for (const v of rootVars(expr as Expr)) {
      const root = v.split('.')[0]!;
      if (CONTEXT_ROOTS.has(root) || CONTEXT_ROOTS.has(v) || extraRoots.includes(root)) continue;
      if (fieldOf(entityKey, root) || ['id', 'version', 'created_at'].includes(root)) continue;
      issue({
        level: 'error',
        path,
        code: 'unresolved_variable',
        message: `Variable "${v}" is not a field of ${entityKey} (nor parent/user/company/settings/today)`,
      });
    }
  };

  // Entities: schema again (patches may have broken it), then references.
  for (const e of md.entities) {
    const at = `entities.${e.key}`;
    schemaIssues(EntityDefinitionSchema, e, at, issue);
    if (e.workflow && !workflows.has(e.workflow))
      ref(`${at}.workflow`, `No workflow "${e.workflow}"`);
    if (e.numberSeries && !numberSeries.has(e.numberSeries)) {
      ref(`${at}.numberSeries`, `No number series "${e.numberSeries}"`);
    }
    for (const c of e.children) {
      const child = entities.get(c.entity);
      if (!child) ref(`${at}.children.${c.key}`, `No entity "${c.entity}"`);
      else if (!child.fields.some((f) => f.key === c.parentField)) {
        ref(`${at}.children.${c.key}.parentField`, `${c.entity} has no field "${c.parentField}"`);
      }
    }
    for (const f of e.fields) {
      const fp = `${at}.fields.${f.key}`;
      if (f.lookup && !entities.has(f.lookup.entity))
        ref(`${fp}.lookup.entity`, `No entity "${f.lookup.entity}"`);
      if (
        f.lookup?.displayField &&
        entities.has(f.lookup.entity) &&
        !fieldOf(f.lookup.entity, f.lookup.displayField)
      ) {
        ref(
          `${fp}.lookup.displayField`,
          `${f.lookup.entity} has no field "${f.lookup.displayField}"`,
        );
      }
      if (f.optionsSource && !entities.has(f.optionsSource.entity)) {
        ref(`${fp}.optionsSource.entity`, `No entity "${f.optionsSource.entity}"`);
      }
      if (f.table) {
        const child = entities.get(f.table.entity);
        if (!child) ref(`${fp}.table.entity`, `No entity "${f.table.entity}"`);
        else {
          if (child.kind !== 'child')
            ref(`${fp}.table.entity`, `${child.key} is not a child entity`);
          if (!child.fields.some((x) => x.key === f.table!.parentField)) {
            ref(`${fp}.table.parentField`, `${child.key} has no field "${f.table.parentField}"`);
          }
        }
      }
      if (f.rollup) {
        const tableField = e.fields.find((x) => x.key === f.rollup!.child);
        const child = tableField?.table ? entities.get(tableField.table.entity) : undefined;
        if (
          child &&
          f.rollup.op !== 'count' &&
          !child.fields.some((x) => x.key === f.rollup!.field)
        ) {
          ref(`${fp}.rollup.field`, `${child.key} has no field "${f.rollup.field}"`);
        }
      }
      for (const prop of ['required', 'readOnly', 'hidden', 'default', 'formula'] as const) {
        const value = f[prop];
        if (prop === 'default' && (typeof value !== 'object' || value === null)) continue;
        checkExpr(e.key, value, `${fp}.${prop}`);
      }
      checkExpr(e.key, f.validation?.custom, `${fp}.validation.custom`);
    }
  }

  const checkEntity = (entityKey: string, path: string): boolean => {
    if (entities.has(entityKey)) return true;
    ref(path, `No entity "${entityKey}"`);
    return false;
  };

  for (const f of md.forms) {
    const at = `forms.${f.key}`;
    schemaIssues(FormDefinitionSchema, f, at, issue);
    if (!checkEntity(f.entity, `${at}.entity`)) continue;
    f.layout.tabs.forEach((tab) => {
      checkExpr(f.entity, tab.visibleIf, `${at}.tabs.${tab.key}.visibleIf`);
      tab.sections.forEach((s) => {
        checkExpr(f.entity, s.visibleIf, `${at}.tabs.${tab.key}.${s.key}.visibleIf`);
        s.items.forEach((item, i) => {
          const ip = `${at}.tabs.${tab.key}.${s.key}.items.${i}`;
          if ('field' in item && !fieldOf(f.entity, item.field)) {
            ref(ip, `${f.entity} has no field "${item.field}"`);
          }
          if ('childTable' in item) {
            const tf = fieldOf(f.entity, item.childTable);
            if (!tf?.table) ref(ip, `${f.entity} has no child table "${item.childTable}"`);
            else {
              for (const col of item.columns) {
                if (!fieldOf(tf.table.entity, col))
                  ref(ip, `${tf.table.entity} has no field "${col}"`);
              }
            }
          }
        });
      });
    });
  }

  for (const v of md.views) {
    const at = `views.${v.key}`;
    schemaIssues(ViewDefinitionSchema, v, at, issue);
    if (!checkEntity(v.entity, `${at}.entity`)) continue;
    const check = (path: string, field: string) => {
      if (!pathExists(v.entity, field)) ref(path, `${v.entity} has no field "${field}"`);
    };
    v.columns.forEach((c, i) => check(`${at}.columns.${i}`, c.field));
    v.quickFilters.forEach((q, i) => check(`${at}.quickFilters.${i}`, q));
    v.sort.forEach((s, i) => check(`${at}.sort.${i}`, s.field));
    if (v.groupBy) check(`${at}.groupBy`, v.groupBy);
    if (v.kanbanField) {
      const f = fieldOf(v.entity, v.kanbanField);
      if (f?.type !== 'select') ref(`${at}.kanbanField`, 'The kanban field must be a select field');
    }
  }

  for (const w of md.workflows) {
    const at = `workflows.${w.key}`;
    schemaIssues(WorkflowDefinitionSchema, w, at, issue);
    if (!checkEntity(w.entity, `${at}.entity`)) continue;
    const sf = fieldOf(w.entity, w.stateField);
    if (!sf) ref(`${at}.stateField`, `${w.entity} has no field "${w.stateField}"`);
    w.transitions.forEach((t) => {
      checkExpr(w.entity, t.condition, `${at}.transitions.${t.key}.condition`);
      t.approval?.steps.forEach((s, i) => {
        checkExpr(
          w.entity,
          s.condition,
          `${at}.transitions.${t.key}.approval.steps.${i}.condition`,
        );
        for (const a of s.approvers) {
          if (a.type === 'field' && !fieldOf(w.entity, a.value)) {
            ref(
              `${at}.transitions.${t.key}.approval.steps.${i}`,
              `${w.entity} has no field "${a.value}"`,
            );
          }
        }
      });
      checkActions(t.effects ?? [], w.entity, `${at}.transitions.${t.key}.effects`);
    });
  }

  function checkActions(actions: Automation['actions'], entityKey: string | null, path: string) {
    actions.forEach((a, i) => {
      const ap = `${path}.${i}`;
      if ((a.type === 'send_sms' || a.type === 'send_email') && !templates.has(a.template)) {
        ref(ap, `No notification template "${a.template}"`);
      }
      if (a.type === 'set_field' && entityKey && !fieldOf(entityKey, a.field)) {
        ref(ap, `${entityKey} has no field "${a.field}"`);
      }
      if (a.type === 'create_record') {
        if (checkEntity(a.entity, ap)) {
          for (const k of Object.keys(a.values)) {
            if (!fieldOf(a.entity, k)) ref(`${ap}.values.${k}`, `${a.entity} has no field "${k}"`);
          }
        }
      }
    });
  }

  for (const a of md.automations) {
    const at = `automations.${a.key}`;
    schemaIssues(AutomationSchema, a, at, issue);
    const entityKey = 'entity' in a.trigger ? a.trigger.entity : null;
    if (entityKey && !checkEntity(entityKey, `${at}.trigger.entity`)) continue;
    if (a.trigger.type === 'record' && a.trigger.on === 'transition' && a.trigger.transition) {
      const wfKey = entities.get(entityKey!)?.workflow;
      const wf = wfKey ? workflows.get(wfKey) : undefined;
      if (
        !wf?.transitions.some((t) => t.key === (a.trigger as { transition?: string }).transition)
      ) {
        ref(`${at}.trigger.transition`, `No transition "${a.trigger.transition}" on ${entityKey}`);
      }
    }
    // `facts.*`: values the entity's module adds to the run (customer phone, dues…; P5-17).
    if (entityKey) checkExpr(entityKey, a.condition, `${at}.condition`, ['facts']);
    checkActions(a.actions, entityKey, `${at}.actions`);
  }

  for (const p of md.printTemplates) {
    schemaIssues(PrintTemplateSchema, p, `printTemplates.${p.key}`, issue);
    checkEntity(p.entity, `printTemplates.${p.key}.entity`);
  }

  for (const r of md.reports) {
    const at = `reports.${r.key}`;
    schemaIssues(ReportDefinitionSchema, r, at, issue);
    if ('entity' in r.source && checkEntity(r.source.entity, `${at}.source.entity`)) {
      const source = r.source.entity;
      r.source.joins.forEach((j, i) => {
        const f = fieldOf(source, j.path.split('.')[0]!);
        if (!f?.lookup) ref(`${at}.source.joins.${i}`, `"${j.path}" is not a lookup of ${source}`);
      });
      r.filters.forEach((flt, i) => {
        if (!pathExists(source, flt.field))
          ref(`${at}.filters.${i}`, `${source} has no field "${flt.field}"`);
      });
    }
  }

  for (const d of md.dashboards) {
    const at = `dashboards.${d.key}`;
    schemaIssues(DashboardSchema, d, at, issue);
    d.widgets.forEach((w) => {
      if (!reports.has(w.report)) ref(`${at}.widgets.${w.key}.report`, `No report "${w.report}"`);
    });
  }

  schemaIssues(MenuSchema, md.menu, 'menu', issue);
  for (const g of md.menu.groups) {
    for (const item of g.items) {
      const m = /^\/e\/([a-z][a-z0-9_]*)\/([a-z][a-z0-9_]*)$/.exec(item.path);
      if (m && !entities.has(`${m[1]}.${m[2]}`)) {
        ref(`menu.${item.key}.path`, `No entity "${m[1]}.${m[2]}" for ${item.path}`);
      }
    }
  }

  if (options.permissionExists) {
    for (const rt of md.roleTemplates) {
      rt.grants.forEach((g, i) => {
        const key = g.key;
        if (!key.endsWith('*') && !options.permissionExists!(key)) {
          issue({
            level: 'warning',
            path: `roleTemplates.${rt.key}.grants.${i}`,
            code: 'unknown_reference',
            message: `No permission "${key}" in this installation`,
          });
        }
      });
    }
  }
}

// ------------------------------------------------------------------ 5. hash

/** JSON with object keys sorted, so equal metadata always has the same text (and hash). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** SHA-256 (hex) of the canonical JSON — `effective_metadata_version`. Web Crypto: isomorphic. */
export async function metadataHash(metadata: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(metadata));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
