// Role templates (docs/03 §2, 09 §2.3, P2-01): named bundles of permission keys the vendor ships
// as starting points. The client uses, clones or edits them; package updates never overwrite a
// client-edited role. Never role names in metadata elsewhere — only these templates have keys.
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, FieldKeySchema, uniqueBy } from './keys.js';
import { PermissionGlobSchema } from './permissions.js';

export const DATA_SCOPES = ['own', 'team', 'branch', 'project', 'company', 'all'] as const;

export const RoleTemplateSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/),
    label: I18nTextSchema,
    description: I18nTextSchema.optional(),
    grants: z
      .array(
        z.object({
          /** An exact key or a glob (`re.unit.*`). */
          key: PermissionGlobSchema,
          scope: z.enum(DATA_SCOPES).default('company'),
          amountLimit: z
            .string()
            .regex(/^\d+(\.\d{1,2})?$/)
            .optional(),
        }),
      )
      .min(1)
      .max(1000),
    fieldAccess: z
      .array(
        z.object({
          entity: EntityKeySchema,
          field: FieldKeySchema,
          access: z.enum(['hidden', 'read', 'mask', 'edit']),
        }),
      )
      .default([]),
  })
  .superRefine((r, ctx) => {
    uniqueBy(r.grants, (g) => g.key, ctx, ['grants'], 'grant');
    uniqueBy(r.fieldAccess, (f) => `${f.entity}.${f.field}`, ctx, ['fieldAccess'], 'field access');
  });
export type RoleTemplate = z.infer<typeof RoleTemplateSchema>;
