// Draft editing (docs/03 §13, 04 §3.1 (2–3), P3-08): Studio edits become overlay operations.
// The draft is the WHOLE overlay of the instance (each publish replaces the previous one), so
// edits update operations in place instead of stacking duplicates:
//   base entity  — custom fields: `addField` (storage cf); base fields: one `patchField` per field
//                  (label/required), `hideField` while hidden;
//   custom entity — one `addEntity` whose `fields` list is edited directly.
// Pure functions: the server validates every result with @nexus/core-metadata.

export type Op = Record<string, unknown>;

export interface I18n {
  en: string;
  bn?: string;
}

/** What the field editor produces (03 §4, a subset of the field types). */
export interface FieldInput {
  key: string;
  type: string;
  label: I18n;
  required?: boolean;
  options?: { value: string; label: I18n }[];
  lookup?: { entity: string };
}

const fieldOf = (op: Op) => op['field'] as { key?: string } | string | undefined;
const fieldKey = (op: Op) => {
  const f = fieldOf(op);
  return typeof f === 'string' ? f : f?.key;
};

export const isAddField = (op: Op, entity: string, key?: string) =>
  op['op'] === 'addField' && op['entity'] === entity && (key === undefined || fieldKey(op) === key);

const entityOf = (op: Op) => op['entity'] as { key?: string; fields?: Op[] } | undefined;
export const isAddEntity = (op: Op, key?: string) =>
  op['op'] === 'addEntity' && (key === undefined || entityOf(op)?.key === key);

/** Keys of custom entities created in the draft. */
export function customEntityKeys(ops: readonly Op[]): string[] {
  return ops.filter((o) => isAddEntity(o)).map((o) => entityOf(o)!.key!);
}

function definition(field: FieldInput, storage: 'cf' | 'column'): Op {
  return {
    key: field.key,
    type: field.type,
    storage,
    label: field.label.bn ? field.label : { en: field.label.en },
    ...(field.required ? { required: true } : {}),
    ...(field.type === 'select' || field.type === 'multiselect'
      ? { options: field.options ?? [] }
      : {}),
    ...(field.type === 'lookup' && field.lookup ? { lookup: field.lookup } : {}),
  };
}

/** Adds or replaces a custom field (`addField` on base entities, the entity's list on custom ones). */
export function setCustomField(ops: readonly Op[], entity: string, field: FieldInput): Op[] {
  const custom = ops.find((o) => isAddEntity(o, entity));
  if (custom) {
    const def = entityOf(custom)!;
    const fields = [...(def.fields ?? [])];
    const i = fields.findIndex((f) => f['key'] === field.key);
    const next = definition(field, 'column');
    if (i >= 0) fields[i] = next;
    else fields.push(next);
    return ops.map((o) => (o === custom ? { ...o, entity: { ...def, fields } } : o));
  }
  const op: Op = { op: 'addField', entity, field: definition(field, 'cf') };
  const i = ops.findIndex((o) => isAddField(o, entity, field.key));
  return i >= 0 ? ops.map((o, j) => (j === i ? op : o)) : [...ops, op];
}

/** Removes a custom field (its data stays in the database; the runtime archives it). */
export function removeCustomField(ops: readonly Op[], entity: string, key: string): Op[] {
  const custom = ops.find((o) => isAddEntity(o, entity));
  if (custom) {
    const def = entityOf(custom)!;
    return ops.map((o) =>
      o === custom
        ? { ...o, entity: { ...def, fields: (def.fields ?? []).filter((f) => f['key'] !== key) } }
        : o,
    );
  }
  return ops.filter(
    (o) => !(isAddField(o, entity, key) || (o['entity'] === entity && fieldKey(o) === key)),
  );
}

const isPatch = (o: Op, entity: string, field: string) =>
  o['op'] === 'patchField' && o['entity'] === entity && o['field'] === field;
const isHide = (o: Op, entity: string, field: string) =>
  o['op'] === 'hideField' && o['entity'] === entity && o['field'] === field;

/** The current patch of a base field (label/required), or {}. */
export function basePatch(
  ops: readonly Op[],
  entity: string,
  field: string,
): { label?: I18n; required?: boolean } {
  return (
    (ops.find((o) => isPatch(o, entity, field))?.['patch'] as
      { label?: I18n; required?: boolean } | undefined) ?? {}
  );
}

export const isHidden = (ops: readonly Op[], entity: string, field: string) =>
  ops.some((o) => isHide(o, entity, field));

/** Sets a base field's overrides; an empty patch removes the operation. */
export function patchBaseField(
  ops: readonly Op[],
  entity: string,
  field: string,
  patch: { label?: I18n; required?: boolean },
): Op[] {
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const rest = ops.filter((o) => !isPatch(o, entity, field));
  if (!Object.keys(clean).length) return rest;
  const i = ops.findIndex((o) => isPatch(o, entity, field));
  const op: Op = { op: 'patchField', entity, field, patch: clean };
  if (i < 0) return [...rest, op];
  const out = [...ops];
  out[i] = op;
  return out;
}

export function setBaseFieldHidden(
  ops: readonly Op[],
  entity: string,
  field: string,
  hidden: boolean,
): Op[] {
  const rest = ops.filter((o) => !isHide(o, entity, field));
  return hidden ? [...rest, { op: 'hideField', entity, field }] : rest;
}

export interface CustomEntityInput {
  /** `site_visit` → entity `x.site_visit`, table `x_site_visit`. */
  name: string;
  label: I18n;
  labelPlural: I18n;
  titleLabel: I18n;
  scope: 'company' | 'tenant';
}

/** A new custom entity with its title field (03 §5.1: `x.` key, `x_` table). */
export function addCustomEntity(ops: readonly Op[], input: CustomEntityInput): Op[] {
  const key = `x.${input.name}`;
  if (ops.some((o) => isAddEntity(o, key))) return [...ops];
  return [
    ...ops,
    {
      op: 'addEntity',
      entity: {
        key,
        module: 'x',
        table: `x_${input.name}`,
        label: input.label,
        labelPlural: input.labelPlural,
        scope: input.scope,
        kind: 'master',
        titleField: 'name',
        searchFields: ['name'],
        isCustom: true,
        permissionsKey: key,
        fields: [
          { key: 'name', type: 'text', storage: 'column', required: true, label: input.titleLabel },
        ],
      },
    },
  ];
}

export function removeCustomEntity(ops: readonly Op[], key: string): Op[] {
  return ops.filter((o) => !isAddEntity(o, key) && o['entity'] !== key);
}

/** A short description of an operation for issue lists ("addField hr_payroll.employee.blood_donor"). */
export function describeOp(op: Op | undefined): string {
  if (!op) return '';
  const entity = typeof op['entity'] === 'string' ? op['entity'] : (entityOf(op)?.key ?? '');
  const field = fieldKey(op);
  return `${String(op['op'])} ${entity}${field ? `.${field}` : ''}`;
}
