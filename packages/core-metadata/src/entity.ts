// Entity and field definitions (docs/03 §3–5, P2-01). Checks inside one definition only — unique
// field keys, a select has options, a formula has its expression, custom entities live in
// `x_` tables with `cf`/typed columns. Whether a lookup's entity exists is checked when metadata
// is merged (P2-04).
import { FilterSchema } from '@nexus/contracts';
import { z } from 'zod';

import { BoolOrExprSchema, ExprSchema } from './expr.js';
import { I18nTextSchema } from './i18n-text.js';
import {
  CodeRefSchema,
  ColorSchema,
  CUSTOM_TABLE_PREFIX,
  EntityKeySchema,
  FieldKeySchema,
  ObjectKeySchema,
  TableNameSchema,
  uniqueBy,
} from './keys.js';

export const FIELD_TYPES = [
  'text',
  'textarea',
  'richtext',
  'email',
  'phone',
  'url',
  'int',
  'decimal',
  'money',
  'percent',
  'date',
  'datetime',
  'time',
  'boolean',
  'select',
  'multiselect',
  'lookup',
  'multilookup',
  'file',
  'image',
  'files',
  'formula',
  'rollup',
  'table',
  'json',
  'geo',
  'nid',
  'signature',
] as const;
export const FieldTypeSchema = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof FieldTypeSchema>;

const NUMERIC: readonly FieldType[] = ['int', 'decimal', 'money', 'percent'];
const TEXTUAL: readonly FieldType[] = [
  'text',
  'textarea',
  'richtext',
  'email',
  'phone',
  'url',
  'nid',
];

export const FieldOptionSchema = z.object({
  value: z.string().min(1).max(100),
  label: I18nTextSchema,
  color: ColorSchema.optional(),
});

export const FieldValidationSchema = z
  .object({
    min: z.number().optional(),
    max: z.number().optional(),
    minLength: z.number().int().min(0).optional(),
    maxLength: z.number().int().min(1).optional(),
    /** Regex source; checked to compile. */
    pattern: z
      .string()
      .max(500)
      .refine((p) => {
        try {
          // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- only compiles the pattern to validate it; patterns come from vendor-signed metadata
          new RegExp(p);
          return true;
        } catch {
          return false;
        }
      }, 'Not a valid regular expression')
      .optional(),
    custom: ExprSchema.optional(),
    message: I18nTextSchema.optional(),
  })
  .refine((v) => v.min === undefined || v.max === undefined || v.min <= v.max, {
    path: ['max'],
    message: 'max is below min',
  })
  .refine(
    (v) => v.minLength === undefined || v.maxLength === undefined || v.minLength <= v.maxLength,
    { path: ['maxLength'], message: 'maxLength is below minLength' },
  );

/** The plain shape (no cross-property rules) — also used for `patchField` and form overrides. */
export const FieldDefinitionObjectSchema = z.object({
  key: FieldKeySchema,
  type: FieldTypeSchema,
  label: I18nTextSchema,
  help: I18nTextSchema.optional(),
  /** Base fields are columns; custom fields on base entities live in `cf` (jsonb). */
  storage: z.enum(['column', 'cf']),
  /** Used by code: can be hidden by an overlay but never removed. */
  system: z.boolean().optional(),
  required: BoolOrExprSchema.optional(),
  readOnly: BoolOrExprSchema.optional(),
  hidden: BoolOrExprSchema.optional(),
  /** A fixed value or an expression (`{ "var": "today" }`). */
  default: z.unknown().optional(),
  unique: z.boolean().optional(),
  indexed: z.boolean().optional(),
  options: z.array(FieldOptionSchema).max(500).optional(),
  optionsSource: z
    .object({
      entity: EntityKeySchema,
      filter: FilterSchema.optional(),
      valueField: FieldKeySchema.optional(),
    })
    .optional(),
  lookup: z
    .object({
      entity: EntityKeySchema,
      filter: FilterSchema.optional(),
      displayField: FieldKeySchema.optional(),
    })
    .optional(),
  validation: FieldValidationSchema.optional(),
  formula: ExprSchema.optional(),
  rollup: z
    .object({
      /** Child table field key of this entity. */
      child: FieldKeySchema,
      field: FieldKeySchema,
      op: z.enum(['sum', 'count', 'min', 'max', 'avg']),
    })
    .optional(),
  /** Child table: the child entity (kind `child`). */
  table: z.object({ entity: EntityKeySchema, parentField: FieldKeySchema }).optional(),
  /** Decimal places (decimal/percent; money defaults to the currency scale). */
  precision: z.number().int().min(0).max(10).optional(),
  currencyField: FieldKeySchema.optional(),
  /** Default for NEW roles; real per-role access is set by the client admin (09 §2.4). */
  defaultAccess: z.enum(['hidden', 'read', 'edit']).optional(),
  /** PII → masking offered in the role editor. */
  sensitive: z.boolean().optional(),
  /** Owning feature; the field disappears when it is deselected (04 §3.3). */
  feature: ObjectKeySchema.optional(),
  fieldGroup: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional(),
  /** Shown in the change history. */
  tracking: z.boolean().optional(),
});

function refineField(f: z.infer<typeof FieldDefinitionObjectSchema>, ctx: z.RefinementCtx) {
  const need = (cond: boolean, path: string, message: string) => {
    if (!cond) ctx.addIssue({ code: 'custom', path: [path], message });
  };
  const has = (v: unknown) => v !== undefined;
  if (f.type === 'select' || f.type === 'multiselect') {
    need(
      Boolean(f.options?.length) || has(f.optionsSource),
      'options',
      `A ${f.type} field needs options or optionsSource`,
    );
    if (f.options) {
      uniqueBy(f.options, (o) => o.value, ctx, ['options'], 'option value');
    }
  } else {
    need(!has(f.options) && !has(f.optionsSource), 'options', 'Only select fields have options');
  }
  need(
    (f.type === 'lookup' || f.type === 'multilookup') === has(f.lookup),
    'lookup',
    f.type === 'lookup' || f.type === 'multilookup'
      ? 'A lookup field needs lookup.entity'
      : 'Only lookup fields have lookup',
  );
  need(
    (f.type === 'formula') === has(f.formula),
    'formula',
    f.type === 'formula' ? 'A formula field needs formula' : 'Only formula fields have formula',
  );
  need(
    (f.type === 'rollup') === has(f.rollup),
    'rollup',
    f.type === 'rollup' ? 'A rollup field needs rollup' : 'Only rollup fields have rollup',
  );
  need(
    (f.type === 'table') === has(f.table),
    'table',
    f.type === 'table' ? 'A table field needs table.entity' : 'Only table fields have table',
  );
  if (f.type === 'formula' || f.type === 'rollup') {
    need(
      f.required === undefined && f.default === undefined,
      'required',
      'Computed fields cannot be required or have a default',
    );
  }
  if (f.type === 'table')
    need(f.storage === 'column', 'storage', 'A child table is stored in its own table, not in cf');
  need(
    !has(f.precision) || NUMERIC.includes(f.type),
    'precision',
    'Only numeric fields have precision',
  );
  need(
    !has(f.currencyField) || f.type === 'money',
    'currencyField',
    'Only money fields have a currency field',
  );
  const v = f.validation;
  if (v) {
    need(
      (v.min === undefined && v.max === undefined) || NUMERIC.includes(f.type) || f.type === 'date',
      'validation',
      'min/max apply to numbers and dates',
    );
    need(
      (v.minLength === undefined && v.maxLength === undefined && v.pattern === undefined) ||
        TEXTUAL.includes(f.type),
      'validation',
      'Length and pattern apply to text fields',
    );
  }
  need(
    !(f.unique || f.indexed) ||
      !['table', 'files', 'multilookup', 'multiselect', 'json', 'formula', 'rollup'].includes(
        f.type,
      ),
    'unique',
    'This field type cannot be unique or indexed',
  );
}

export const FieldDefinitionSchema = FieldDefinitionObjectSchema.superRefine(refineField);
export type FieldDefinition = z.infer<typeof FieldDefinitionSchema>;
export type FieldDefinitionInput = z.input<typeof FieldDefinitionSchema>;

export const ENTITY_KINDS = ['master', 'transaction', 'child', 'setting'] as const;

export const EntityDefinitionObjectSchema = z.object({
  key: EntityKeySchema,
  module: z.string().regex(/^[a-z][a-z0-9_]*$/),
  table: TableNameSchema,
  label: I18nTextSchema,
  labelPlural: I18nTextSchema,
  scope: z.enum(['tenant', 'company']),
  kind: z.enum(ENTITY_KINDS),
  titleField: FieldKeySchema,
  searchFields: z.array(FieldKeySchema).max(10).default([]),
  fields: z.array(FieldDefinitionSchema).min(1).max(500),
  children: z
    .array(z.object({ key: FieldKeySchema, entity: EntityKeySchema, parentField: FieldKeySchema }))
    .default([]),
  /** Created in Studio: an `x_` table. */
  isCustom: z.boolean().default(false),
  /** Cannot be hidden entirely. */
  system: z.boolean().optional(),
  /** Document type key of its number series (P1-09). */
  numberSeries: ObjectKeySchema.optional(),
  workflow: ObjectKeySchema.optional(),
  auditLevel: z.enum(['none', 'changes', 'full']).default('changes'),
  /** Permission prefix of this entity, e.g. `re.unit` → `re.unit.read` (09 §2.1). */
  permissionsKey: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
  hooks: z.array(CodeRefSchema).default([]),
  /**
   * Row-scope columns (09 §2.3): the field a `project` / `branch` data scope filters on (`id` for
   * the project entity itself). Without it those scopes can't reach the entity's rows.
   */
  scopeFields: z
    .object({ project: FieldKeySchema.optional(), branch: FieldKeySchema.optional() })
    .optional(),
});

export const EntityDefinitionSchema = EntityDefinitionObjectSchema.superRefine((e, ctx) => {
  uniqueBy(e.fields, (f) => f.key, ctx, ['fields'], 'field');
  const keys = new Set(e.fields.map((f) => f.key));
  if (!keys.has(e.titleField)) {
    ctx.addIssue({ code: 'custom', path: ['titleField'], message: `No field "${e.titleField}"` });
  }
  for (const [scope, field] of Object.entries(e.scopeFields ?? {})) {
    if (field && field !== 'id' && !keys.has(field))
      ctx.addIssue({
        code: 'custom',
        path: ['scopeFields', scope],
        message: `No field "${field}"`,
      });
  }
  e.searchFields.forEach((k, i) => {
    if (!keys.has(k))
      ctx.addIssue({ code: 'custom', path: ['searchFields', i], message: `No field "${k}"` });
  });
  const custom = e.table.startsWith(CUSTOM_TABLE_PREFIX);
  if (e.isCustom !== custom) {
    ctx.addIssue({
      code: 'custom',
      path: ['table'],
      message: e.isCustom
        ? 'A custom entity table must start with "x_"'
        : 'Only custom entities use "x_" tables',
    });
  }
  if (e.isCustom && !e.key.startsWith('x.')) {
    ctx.addIssue({
      code: 'custom',
      path: ['key'],
      message: 'A custom entity key starts with "x."',
    });
  }
  e.fields.forEach((f, i) => {
    // Custom entities get typed columns for their fields (03 §5); `cf` is for custom fields
    // added to BASE entities.
    if (e.isCustom && f.storage === 'cf') {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', i, 'storage'],
        message: 'Fields of a custom entity are columns',
      });
    }
    if (f.rollup && !e.fields.some((c) => c.key === f.rollup!.child && c.type === 'table')) {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', i, 'rollup', 'child'],
        message: `No child table field "${f.rollup.child}"`,
      });
    }
    if (f.currencyField && !keys.has(f.currencyField)) {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', i, 'currencyField'],
        message: `No field "${f.currencyField}"`,
      });
    }
  });
  uniqueBy(e.children, (c) => c.key, ctx, ['children'], 'child');
  if (e.kind === 'child' && e.children.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['children'],
      message: 'A child entity cannot have children (one level)',
    });
  }
  // A child table field and the entity's `children` list describe the same thing.
  e.fields.forEach((f, i) => {
    if (
      f.type === 'table' &&
      !e.children.some((c) => c.key === f.key && c.entity === f.table?.entity)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['fields', i, 'table'],
        message: `List "${f.key}" in children with the same entity`,
      });
    }
  });
});
export type EntityDefinition = z.infer<typeof EntityDefinitionSchema>;
export type EntityDefinitionInput = z.input<typeof EntityDefinitionSchema>;
