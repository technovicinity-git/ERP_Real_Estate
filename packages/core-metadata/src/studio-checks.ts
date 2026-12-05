// Studio-only checks (docs/04 §3.2, P3-09..P3-11). They run in the control plane AFTER the runtime
// merge (`mergeMetadata`), on the effective metadata of a draft, and add what a designer must not
// publish but the runtime itself doesn't need to refuse at load time:
//   - registered code: form components, workflow service hooks and `run_hook` actions must be
//     declared by an active module (`ModuleManifest.components` / `.hooks`);
//   - a create-mode form places every required field (or the record can't be saved);
//   - approvers and escalation targets are permission keys, never role (template) names;
//   - report columns name fields that exist; sum/avg only on numeric fields;
//   - missing Bangla labels on objects the draft changes (warnings).
// Pure and isomorphic: the console runs it too for instant feedback.
import type { Automation } from './automation.js';
import type { EntityDefinition, FieldDefinition } from './entity.js';
import type { CodeRefs } from './loader.js';
import type { EffectiveMetadata, MergeIssue } from './merge.js';

export interface StudioCheckOptions {
  /** Declared components and hooks; absent = not checked. */
  codeRefs?: Pick<CodeRefs, 'components' | 'hooks'>;
  /** `<collection>:<key>` of objects the draft puts (missing-BN warnings only for those). */
  touched?: ReadonlySet<string>;
}

const NUMERIC = new Set(['int', 'decimal', 'money', 'percent', 'formula', 'rollup']);
const SYSTEM_FIELDS = new Set(['id', 'created_at', 'updated_at', 'created_by', 'updated_by']);

/** Objects an overlay puts, as `<collection>:<key>` (for `touched`). */
export function touchedObjects(operations: readonly Record<string, unknown>[]): Set<string> {
  const PROPS: Record<string, [string, string]> = {
    putForm: ['forms', 'form'],
    putView: ['views', 'view'],
    putWorkflow: ['workflows', 'workflow'],
    putAutomation: ['automations', 'automation'],
    putReport: ['reports', 'report'],
    putDashboard: ['dashboards', 'dashboard'],
    putPrintTemplate: ['printTemplates', 'template'],
    putNumberSeries: ['numberSeries', 'numberSeries'],
    putRoleTemplate: ['roleTemplates', 'roleTemplate'],
    putMenu: ['menu', 'menu'],
    addEntity: ['entities', 'entity'],
  };
  const out = new Set<string>();
  for (const op of operations) {
    const hit = PROPS[String(op['op'])];
    if (!hit) {
      if (op['op'] === 'addField') {
        const f = op['field'] as { key?: string } | undefined;
        out.add(`fields:${String(op['entity'])}.${f?.key ?? ''}`);
      }
      continue;
    }
    const obj = op[hit[1]] as { key?: string } | undefined;
    if (obj?.key) out.add(`${hit[0]}:${obj.key}`);
  }
  return out;
}

/** Is the field required in every case (a plain `true`, no default, user-entered)? */
function alwaysRequired(f: FieldDefinition): boolean {
  return (
    f.required === true &&
    f.default === undefined &&
    f.hidden !== true &&
    f.readOnly !== true &&
    !['formula', 'rollup', 'table'].includes(f.type)
  );
}

export function studioChecks(
  md: EffectiveMetadata,
  options: StudioCheckOptions = {},
): MergeIssue[] {
  const issues: MergeIssue[] = [];
  const error = (path: string, code: MergeIssue['code'], message: string) =>
    issues.push({ level: 'error', path, code, message });
  const warn = (path: string, message: string) =>
    issues.push({ level: 'warning', path, code: 'invalid', message });
  const entities = new Map(md.entities.map((e) => [e.key, e]));
  const roleKeys = new Set(md.roleTemplates.map((r) => r.key));
  const components = options.codeRefs
    ? new Map(options.codeRefs.components.map((c) => [c.key, c]))
    : null;
  const hooks = options.codeRefs ? new Map(options.codeRefs.hooks.map((h) => [h.key, h])) : null;

  const checkHook = (hook: string, entity: string | null, path: string) => {
    if (!hooks) return;
    const decl = hooks.get(hook);
    if (!decl) error(path, 'unknown_reference', `No registered hook "${hook}"`);
    else if (decl.entity && entity && decl.entity !== entity) {
      error(path, 'unknown_reference', `Hook "${hook}" is for ${decl.entity}, not ${entity}`);
    }
  };
  const checkActions = (actions: Automation['actions'], entity: string | null, path: string) =>
    actions.forEach((a, i) => {
      if (a.type === 'run_hook') checkHook(a.hook, entity, `${path}.${i}.hook`);
    });

  // ---------------------------------------------------------------- forms
  for (const form of md.forms) {
    const at = `forms.${form.key}`;
    const entity = entities.get(form.entity);
    if (!entity) continue;
    const placed = new Set<string>();
    for (const tab of form.layout.tabs) {
      for (const section of tab.sections) {
        section.items.forEach((item, i) => {
          const ip = `${at}.tabs.${tab.key}.${section.key}.items.${i}`;
          if ('field' in item) placed.add(item.field);
          if ('childTable' in item) placed.add(item.childTable);
          if ('component' in item && components) {
            const decl = components.get(item.component);
            if (!decl)
              error(ip, 'unknown_reference', `No registered component "${item.component}"`);
            else if (decl.entity && decl.entity !== form.entity) {
              error(ip, 'unknown_reference', `"${item.component}" is for ${decl.entity}`);
            }
          }
        });
      }
    }
    if (form.mode.includes('create')) {
      for (const f of entity.fields) {
        if (alwaysRequired(f) && !placed.has(f.key)) {
          error(
            `${at}.fields.${f.key}`,
            'invalid',
            `Required field "${f.key}" is not on this create form: records couldn't be saved`,
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------- workflows
  for (const wf of md.workflows) {
    const at = `workflows.${wf.key}`;
    for (const t of wf.transitions) {
      const tp = `${at}.transitions.${t.key}`;
      if (t.serviceHook) checkHook(t.serviceHook, wf.entity, `${tp}.serviceHook`);
      checkActions(t.effects ?? [], wf.entity, `${tp}.effects`);
      t.approval?.steps.forEach((s, i) => {
        const targets = [...s.approvers, ...(s.escalateTo ? [s.escalateTo] : [])];
        for (const a of targets) {
          // A bare role name (`sales_manager`) already fails the permission-key shape; a role
          // template key used as a key's action part (`re.booking.sales_manager`) is caught here.
          if (a.type === 'permission' && roleKeys.has(a.value.split('.').pop() ?? '')) {
            error(
              `${tp}.approval.steps.${i}`,
              'not_allowed',
              `"${a.value}" names a role: approvers are permission keys, never roles`,
            );
          }
        }
      });
    }
  }
  for (const a of md.automations) {
    checkActions(
      a.actions,
      'entity' in a.trigger ? a.trigger.entity : null,
      `automations.${a.key}.actions`,
    );
  }

  // ---------------------------------------------------------------- reports
  const fieldAt = (entityKey: string, path: string): FieldDefinition | 'system' | null => {
    const [first, ...rest] = path.split('.');
    const e = entities.get(entityKey);
    if (!e || !first) return null;
    if (first === 'cf' && rest.length === 1) {
      const f = e.fields.find((x) => x.key === rest[0]);
      return f?.storage === 'cf' ? f : null;
    }
    const f = e.fields.find((x) => x.key === first);
    if (!f) return SYSTEM_FIELDS.has(first) && rest.length === 0 ? 'system' : null;
    if (!rest.length) return f;
    return f.lookup ? fieldAt(f.lookup.entity, rest.join('.')) : null;
  };
  for (const r of md.reports) {
    if (!('entity' in r.source)) continue;
    const source = r.source.entity;
    r.columns.forEach((c, i) => {
      const cp = `reports.${r.key}.columns.${i}`;
      const m = /^(sum|count|avg|min|max)\((.+)\)$/.exec(c.expr);
      const fn = m?.[1] ?? c.aggregate;
      const path = m ? m[2]! : c.expr;
      if (path === '*') {
        if (fn !== 'count') error(cp, 'invalid', `Only count(*) may use "*"`);
        return;
      }
      const f = fieldAt(source, path);
      if (!f) {
        error(cp, 'unknown_field', `${source} has no field "${path}"`);
        return;
      }
      if ((fn === 'sum' || fn === 'avg') && (f === 'system' || !NUMERIC.has(f.type))) {
        error(cp, 'invalid', `Can't ${fn} "${path}": it is not a number`);
      }
    });
    r.groupBy.forEach((g, i) => {
      if (!fieldAt(source, g))
        error(`reports.${r.key}.groupBy.${i}`, 'unknown_field', `${source} has no field "${g}"`);
    });
  }

  // ---------------------------------------------------------------- missing Bangla (warnings)
  if (options.touched) {
    const missing = (label: { bn?: string | undefined } | undefined) => !!label && !label.bn;
    const t = options.touched;
    const named: [
      string,
      { key: string; label?: { en: string; bn?: string | undefined } | undefined }[],
    ][] = [
      ['forms', md.forms],
      ['views', md.views],
      ['reports', md.reports],
      ['dashboards', md.dashboards],
      ['printTemplates', md.printTemplates],
      ['roleTemplates', md.roleTemplates],
      ['entities', md.entities],
    ];
    for (const [collection, list] of named) {
      for (const obj of list) {
        if (t.has(`${collection}:${obj.key}`) && missing(obj.label)) {
          warn(`${collection}.${obj.key}.label`, 'No Bangla label');
        }
      }
    }
    for (const wf of md.workflows) {
      if (!t.has(`workflows:${wf.key}`)) continue;
      for (const s of wf.states)
        if (missing(s.label)) warn(`workflows.${wf.key}.states.${s.key}`, 'No Bangla label');
      for (const tr of wf.transitions)
        if (missing(tr.label)) warn(`workflows.${wf.key}.transitions.${tr.key}`, 'No Bangla label');
    }
    for (const r of md.reports) {
      if (!t.has(`reports:${r.key}`)) continue;
      r.columns.forEach((c, i) => {
        if (missing(c.label)) warn(`reports.${r.key}.columns.${i}`, 'No Bangla label');
      });
    }
    for (const e of md.entities) {
      for (const f of e.fields) {
        if (t.has(`fields:${e.key}.${f.key}`) && missing(f.label)) {
          warn(`entities.${e.key}.fields.${f.key}.label`, 'No Bangla label');
        }
      }
    }
  }
  return issues;
}

/** Fields of an entity a report can name, by path, through lookups up to `depth` levels. */
export function fieldPaths(
  entities: readonly EntityDefinition[],
  entityKey: string,
  depth = 2,
): { path: string; field: FieldDefinition; entity: string }[] {
  const byKey = new Map(entities.map((e) => [e.key, e]));
  const out: { path: string; field: FieldDefinition; entity: string }[] = [];
  const walk = (key: string, prefix: string, level: number) => {
    const e = byKey.get(key);
    if (!e) return;
    for (const f of e.fields) {
      if (f.type === 'table') continue;
      const path = prefix + (f.storage === 'cf' && !e.isCustom ? `cf.${f.key}` : f.key);
      out.push({ path, field: f, entity: e.key });
      if (f.lookup && level < depth && f.storage !== 'cf')
        walk(f.lookup.entity, `${path}.`, level + 1);
    }
  };
  walk(entityKey, '', 0);
  return out;
}
