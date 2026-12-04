// Form layouts (docs/03 §6, P2-01): tabs → sections → items (a field, a registered coded
// component, a child table, a static note). Several forms per entity, chosen by permission
// (`form.<key>`) or by a record condition.
import { z } from 'zod';

import { FieldDefinitionObjectSchema } from './entity.js';
import { ExprSchema } from './expr.js';
import { I18nTextSchema } from './i18n-text.js';
import {
  CodeRefSchema,
  EntityKeySchema,
  FieldKeySchema,
  ObjectKeySchema,
  uniqueBy,
} from './keys.js';
import { PermissionKeySchema } from './permissions.js';

/** What a form may change about a field for this layout (not its type, key or storage). */
export const FieldOverridesSchema = FieldDefinitionObjectSchema.pick({
  label: true,
  help: true,
  required: true,
  readOnly: true,
  hidden: true,
  default: true,
  validation: true,
}).partial();

export const FormItemSchema = z.union([
  z.strictObject({
    field: FieldKeySchema,
    colSpan: z.number().int().min(1).max(4).optional(),
    overrides: FieldOverridesSchema.optional(),
  }),
  z.strictObject({
    /** A registered coded widget, e.g. `re.InstallmentScheduleGrid` (gets record, metadata, ctx). */
    component: CodeRefSchema,
    props: z.record(z.string(), z.unknown()).optional(),
    colSpan: z.number().int().min(1).max(4).optional(),
  }),
  z.strictObject({
    childTable: FieldKeySchema,
    columns: z.array(FieldKeySchema).min(1).max(30),
    editable: z.boolean(),
  }),
  z.strictObject({ html: I18nTextSchema }),
]);
export type FormItem = z.infer<typeof FormItemSchema>;

export const FormSectionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: I18nTextSchema.optional(),
  columns: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  collapsible: z.boolean().optional(),
  visibleIf: ExprSchema.optional(),
  items: z.array(FormItemSchema).min(1).max(200),
});

export const FormTabSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: I18nTextSchema,
  visibleIf: ExprSchema.optional(),
  sections: z.array(FormSectionSchema).min(1).max(50),
});

export const FormActionSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  label: I18nTextSchema,
  /** A workflow transition (`wf:confirm`) or a registered coded action. */
  action: z.string().min(1).max(120),
  permission: PermissionKeySchema.optional(),
  visibleIf: ExprSchema.optional(),
  confirm: I18nTextSchema.optional(),
});

export const FormDefinitionSchema = z
  .object({
    key: ObjectKeySchema,
    entity: EntityKeySchema,
    label: I18nTextSchema.optional(),
    mode: z.array(z.enum(['create', 'edit', 'view'])).min(1),
    /** Use this form for records matching the condition (e.g. unit_type = plot). */
    when: ExprSchema.optional(),
    layout: z.object({ tabs: z.array(FormTabSchema).min(1).max(20) }),
    actions: z.array(FormActionSchema).default([]),
    /** `form.<key>`: holders of it get this form instead of the default. */
    permission: PermissionKeySchema.optional(),
  })
  .superRefine((form, ctx) => {
    uniqueBy(form.layout.tabs, (t) => t.key, ctx, ['layout', 'tabs'], 'tab');
    const fields: string[] = [];
    form.layout.tabs.forEach((tab, ti) => {
      uniqueBy(tab.sections, (s) => s.key, ctx, ['layout', 'tabs', ti, 'sections'], 'section');
      tab.sections.forEach((section, si) => {
        section.items.forEach((item, ii) => {
          if ('field' in item) {
            if (fields.includes(item.field)) {
              ctx.addIssue({
                code: 'custom',
                path: ['layout', 'tabs', ti, 'sections', si, 'items', ii, 'field'],
                message: `Field "${item.field}" is placed twice`,
              });
            }
            fields.push(item.field);
            if (item.colSpan && item.colSpan > section.columns) {
              ctx.addIssue({
                code: 'custom',
                path: ['layout', 'tabs', ti, 'sections', si, 'items', ii, 'colSpan'],
                message: `colSpan ${item.colSpan} is wider than the section (${section.columns})`,
              });
            }
          }
        });
      });
    });
    uniqueBy(form.actions, (a) => a.key, ctx, ['actions'], 'action');
    if (form.permission && !form.permission.startsWith('form.')) {
      ctx.addIssue({
        code: 'custom',
        path: ['permission'],
        message: 'A form permission is "form.<key>"',
      });
    }
  });
export type FormDefinition = z.infer<typeof FormDefinitionSchema>;
export type FormDefinitionInput = z.input<typeof FormDefinitionSchema>;
