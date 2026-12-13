// List views (docs/03 §7, P2-01): table, kanban, calendar, tree, grid-map. Users' personal
// views are runtime data, not metadata.
import { FilterSchema } from '@nexus/contracts';
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, FieldRefSchema, ObjectKeySchema, uniqueBy } from './keys.js';
import { PermissionKeySchema } from './permissions.js';

export const VIEW_TYPES = ['table', 'kanban', 'calendar', 'tree', 'grid-map'] as const;

export const ViewDefinitionSchema = z
  .object({
    key: ObjectKeySchema,
    entity: EntityKeySchema,
    label: I18nTextSchema.optional(),
    type: z.enum(VIEW_TYPES),
    columns: z
      .array(
        z.object({
          field: FieldRefSchema,
          width: z.number().int().min(40).max(800).optional(),
          aggregate: z.enum(['sum', 'count', 'avg']).optional(),
        }),
      )
      .min(1)
      .max(50),
    filters: FilterSchema.optional(),
    quickFilters: z.array(FieldRefSchema).max(10).default([]),
    sort: z
      .array(z.object({ field: FieldRefSchema, dir: z.enum(['asc', 'desc']) }))
      .max(5)
      .default([]),
    groupBy: FieldRefSchema.optional(),
    /** kanban: the select field whose options are the lanes. */
    kanbanField: FieldRefSchema.optional(),
    /** calendar: the date field. */
    dateField: FieldRefSchema.optional(),
    /** tree: the parent lookup. */
    parentField: FieldRefSchema.optional(),
    rowActions: z.array(z.string().min(1).max(120)).default([]),
    bulkActions: z.array(z.string().min(1).max(120)).default([]),
    pageSize: z.number().int().min(10).max(200).default(50),
    /** `view.<key>`; absent = everyone who may read the entity. */
    permission: PermissionKeySchema.optional(),
  })
  .superRefine((v, ctx) => {
    uniqueBy(v.columns, (c) => c.field, ctx, ['columns'], 'column');
    const need = (cond: boolean, path: string, message: string) => {
      if (!cond) ctx.addIssue({ code: 'custom', path: [path], message });
    };
    need(
      v.type !== 'kanban' || Boolean(v.kanbanField),
      'kanbanField',
      'A kanban view needs kanbanField',
    );
    need(
      v.type !== 'calendar' || Boolean(v.dateField),
      'dateField',
      'A calendar view needs dateField',
    );
    need(
      v.type !== 'tree' || Boolean(v.parentField),
      'parentField',
      'A tree view needs parentField',
    );
    need(
      !v.permission || v.permission.startsWith('view.'),
      'permission',
      'A view permission is "view.<key>"',
    );
  });
export type ViewDefinition = z.infer<typeof ViewDefinitionSchema>;
export type ViewDefinitionInput = z.input<typeof ViewDefinitionSchema>;
