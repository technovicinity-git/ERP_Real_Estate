// Defaults when metadata names no form or view (P2-08/P2-11): a custom entity made in Studio
// appears in the UI with no layout work — a form with every editable field in a 2-column
// section (child tables below) and a list of the title + first fields. Plus the rules that
// pick which form a user gets (03 §6): permission-specific forms first, then record
// conditions (`when`), then the plain default.
import type { EntityDefinition } from './entity.js';
import { evaluateCondition, type ExprValue } from './evaluator.js';
import type { FormDefinition, FormItem } from './form.js';
import type { ViewDefinition } from './view.js';

const LISTABLE = new Set(['table', 'richtext', 'json', 'files', 'signature', 'geo', 'textarea']);

export function defaultForm(entity: EntityDefinition): FormDefinition {
  const fields = entity.fields.filter(
    (f) => f.type !== 'table' && f.type !== 'rollup' && f.hidden !== true,
  );
  const tables = entity.fields.filter((f) => f.type === 'table' && f.table);
  const items: FormItem[] = fields.map((f) =>
    f.type === 'textarea' || f.type === 'richtext'
      ? { field: f.key, colSpan: 2 }
      : { field: f.key },
  );
  const sections = [
    { key: 'main', columns: 2 as const, items: items.length ? items : [{ html: entity.label }] },
    ...tables.map((t) => ({
      key: `t_${t.key}`,
      label: t.label,
      columns: 1 as const,
      items: [{ childTable: t.key, columns: [], editable: true }] as FormItem[],
    })),
  ];
  return {
    key: `${entity.key.replace(/\./g, '_')}.auto`,
    entity: entity.key,
    mode: ['create', 'edit', 'view'],
    layout: { tabs: [{ key: 'main', label: entity.label, sections }] },
    actions: [],
  };
}

export function defaultView(entity: EntityDefinition): ViewDefinition {
  const picked = [
    entity.titleField,
    ...entity.fields
      .filter((f) => f.key !== entity.titleField && f.hidden !== true && !LISTABLE.has(f.type))
      .map((f) => f.key),
  ].slice(0, 6);
  return {
    key: `${entity.key.replace(/\./g, '_')}.auto`,
    entity: entity.key,
    type: 'table',
    columns: picked.map((field) => ({ field })),
    quickFilters: entity.fields
      .filter((f) => f.type === 'select' && f.hidden !== true)
      .slice(0, 3)
      .map((f) => f.key),
    sort: [{ field: 'created_at', dir: 'desc' }],
    rowActions: [],
    bulkActions: [],
    pageSize: 50,
  };
}

/**
 * The form a user gets for `mode` (03 §6): among the entity's forms for that mode, those with a
 * permission the user holds come first, then those whose `when` matches the record, then a form
 * with neither; none → the generated default.
 */
export function pickForm(
  forms: readonly FormDefinition[],
  entity: EntityDefinition,
  mode: 'create' | 'edit' | 'view',
  can: (permission: string) => boolean,
  record: Record<string, unknown> | null = null,
): FormDefinition {
  const candidates = forms.filter((f) => f.entity === entity.key && f.mode.includes(mode));
  const matches = (f: FormDefinition) => {
    if (!f.when) return true;
    if (!record) return false;
    try {
      return evaluateCondition(f.when, record as ExprValue, { trusted: true });
    } catch {
      return false;
    }
  };
  const allowed = candidates.filter((f) => !f.permission || can(f.permission));
  return (
    allowed.find((f) => f.permission && matches(f)) ??
    allowed.find((f) => f.when && matches(f)) ??
    allowed.find((f) => !f.permission && !f.when) ??
    defaultForm(entity)
  );
}

/** Views of an entity the user may use (permission-less ones are open to entity readers). */
export function visibleViews(
  views: readonly ViewDefinition[],
  entity: EntityDefinition,
  can: (permission: string) => boolean,
): ViewDefinition[] {
  const own = views.filter((v) => v.entity === entity.key && (!v.permission || can(v.permission)));
  return own.length ? own : [defaultView(entity)];
}
