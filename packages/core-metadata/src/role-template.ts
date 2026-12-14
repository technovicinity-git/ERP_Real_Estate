// Role templates (docs/03 §2, 09 §2.3, P2-01): named bundles of permission keys the vendor ships
// as starting points. The client uses, clones or edits them; package updates never overwrite a
// client-edited role. Never role names in metadata elsewhere — only these templates have keys.
import { z } from 'zod';

import { I18nTextSchema } from './i18n-text.js';
import { EntityKeySchema, FieldKeySchema, uniqueBy } from './keys.js';
import type { MergeIssue } from './merge.js';
import { matchesGlob, type PermissionCatalog, PermissionGlobSchema } from './permissions.js';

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

/**
 * The exact permission keys a role template grants in one installation (P9-10): globs expanded
 * against the catalog, unknown keys and vendor-locked keys left out. Each key keeps the scope and
 * amount limit of the first grant that matches it.
 */
export function expandRoleTemplate(
  rt: RoleTemplate,
  catalog: Pick<PermissionCatalog, 'entries'>,
): { key: string; scope: (typeof DATA_SCOPES)[number]; amountLimit?: string }[] {
  const out = new Map<
    string,
    { key: string; scope: (typeof DATA_SCOPES)[number]; amountLimit?: string }
  >();
  for (const g of rt.grants) {
    for (const e of catalog.entries) {
      if (e.vendorLocked || out.has(e.key) || !matchesGlob(g.key, e.key)) continue;
      out.set(e.key, {
        key: e.key,
        scope: g.scope,
        ...(g.amountLimit !== undefined ? { amountLimit: g.amountLimit } : {}),
      });
    }
  }
  return [...out.values()];
}

/**
 * Grants that do nothing in this installation (P9-10): an exact key the catalog doesn't have, a
 * glob that matches no key (warnings — the feature may be bought later), and vendor-locked keys
 * (errors — never granted to a client role, 09 §2).
 */
export function roleTemplateIssues(
  roleTemplates: readonly RoleTemplate[],
  catalog: Pick<PermissionCatalog, 'entries'>,
): MergeIssue[] {
  const issues: MergeIssue[] = [];
  for (const rt of roleTemplates) {
    rt.grants.forEach((g, i) => {
      const path = `roleTemplates.${rt.key}.grants.${i}`;
      const hits = catalog.entries.filter((e) => matchesGlob(g.key, e.key));
      if (hits.some((e) => e.vendorLocked && !g.key.endsWith('*'))) {
        issues.push({
          level: 'error',
          path,
          code: 'not_allowed',
          message: `"${g.key}" is vendor-locked and can't be granted to a client role`,
        });
      } else if (!hits.length) {
        issues.push({
          level: 'warning',
          path,
          code: 'unknown_reference',
          message: g.key.endsWith('*')
            ? `"${g.key}" matches no permission in this installation`
            : `No permission "${g.key}" in this installation`,
        });
      }
    });
  }
  return issues;
}
