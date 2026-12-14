// Role templates → roles (docs/09 §2.2, P9-10). When a tenant's effective metadata changes (a
// config package is installed, or the license brings other features), every role template
// becomes a role the client admin can assign, clone or edit:
// - no role with the template's key yet → created (grants = the template's globs expanded against
//   this installation's catalog; vendor-locked and unknown keys left out);
// - a role from the template the client never edited, whose expansion changed → replaced;
// - a role the client edited (`client_modified`), or one with the same key the client made
//   themselves → left alone. Templates are never deleted from roles; hiding a template leaves its
//   role in place.
// Each change is one transaction under a per-tenant advisory lock (API instances race on start),
// audited as `rbac_change` by the system (no user), and the permission cache is invalidated.
import { createHash } from 'node:crypto';

import type { DataScope, FieldAccessLevel } from '@nexus/contracts';
import {
  canonicalJson,
  expandRoleTemplate,
  type PermissionCatalog,
  type RoleTemplate,
} from '@nexus/core-metadata';
import {
  auditLog,
  type Database,
  roleFieldAccess,
  rolePermissions,
  roles,
  withTenant,
} from '@nexus/db';
import { and, eq, isNull, sql } from 'drizzle-orm';

interface Desired {
  template: RoleTemplate;
  grants: { key: string; scope: DataScope; amountLimit?: string }[];
  fieldAccess: { entity: string; field: string; access: FieldAccessLevel }[];
  version: string;
}

/** What the template gives in this installation, and a hash of it (`roles.template_version`). */
export function desiredRole(
  template: RoleTemplate,
  catalog: Pick<PermissionCatalog, 'entries' | 'entities'>,
): Desired {
  const grants = expandRoleTemplate(template, catalog).sort((a, b) => a.key.localeCompare(b.key));
  const entities = new Map(catalog.entities.map((e) => [e.key, e]));
  // Field rules only for entities and fields this installation has (role_field_access keys).
  const fieldAccess = template.fieldAccess.filter((f) =>
    entities.get(f.entity)?.fields.some((x) => x.name === f.field),
  );
  const version = createHash('sha256')
    .update(
      canonicalJson({
        label: template.label,
        description: template.description ?? null,
        grants,
        fieldAccess,
      }),
    )
    .digest('hex')
    .slice(0, 32);
  return { template, grants, fieldAccess, version };
}

export interface RoleTemplateSyncResult {
  created: string[];
  updated: string[];
  /** Keys kept as they are because the client edited the role or made one with that key. */
  kept: string[];
}

export async function syncRoleTemplates(deps: {
  db: Database;
  tenantId: string;
  templates: readonly RoleTemplate[];
  catalog: Pick<PermissionCatalog, 'entries' | 'entities'>;
  now?: () => Date;
}): Promise<RoleTemplateSyncResult> {
  const result: RoleTemplateSyncResult = { created: [], updated: [], kept: [] };
  if (!deps.templates.length) return result;
  const now = deps.now ?? (() => new Date());
  const desired = deps.templates.map((t) => desiredRole(t, deps.catalog));
  await withTenant({ db: deps.db, tenantId: deps.tenantId }, async (tx) => {
    // Cheap check first: nothing to do (the usual case on every metadata load).
    const all = await tx.select().from(roles);
    const byKey = new Map(all.filter((r) => !r.deletedAt).map((r) => [r.key, r]));
    // A template role the client deleted stays deleted.
    const deleted = new Set(
      all.filter((r) => r.deletedAt && r.templateKey).map((r) => r.templateKey),
    );
    const todo: Desired[] = [];
    for (const d of desired) {
      const key = d.template.key;
      const row = byKey.get(key);
      if (!row ? deleted.has(key) : row.templateKey !== key || row.clientModified)
        result.kept.push(key);
      else if (!row || row.templateVersion !== d.version) todo.push(d);
    }
    if (!todo.length) return;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext('role_templates'), hashtext(${deps.tenantId}))`,
    );
    for (const d of todo) {
      const key = d.template.key;
      // Re-read under the lock: another instance may have done it.
      const [row] = await tx
        .select()
        .from(roles)
        .where(and(eq(roles.key, key), isNull(roles.deletedAt)))
        .for('update');
      if (
        row &&
        (row.templateKey !== key || row.clientModified || row.templateVersion === d.version)
      )
        continue;
      const name = {
        en: d.template.label.en,
        ...(d.template.label.bn ? { bn: d.template.label.bn } : {}),
      };
      let roleId: string;
      if (!row) {
        const [created] = await tx
          .insert(roles)
          .values({
            tenantId: deps.tenantId,
            key,
            name,
            description: d.template.description?.en ?? null,
            templateKey: key,
            templateVersion: d.version,
          })
          .returning({ id: roles.id });
        roleId = created!.id;
        result.created.push(key);
      } else {
        roleId = row.id;
        await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
        await tx.delete(roleFieldAccess).where(eq(roleFieldAccess.roleId, roleId));
        await tx
          .update(roles)
          .set({
            name,
            description: d.template.description?.en ?? null,
            templateVersion: d.version,
            updatedAt: now(),
            version: sql`${roles.version} + 1`,
          })
          .where(eq(roles.id, roleId));
        result.updated.push(key);
      }
      if (d.grants.length) {
        await tx.insert(rolePermissions).values(
          d.grants.map((g) => ({
            tenantId: deps.tenantId,
            roleId,
            permissionKey: g.key,
            scope: g.scope,
            amountLimit: g.amountLimit ?? null,
          })),
        );
      }
      if (d.fieldAccess.length) {
        await tx
          .insert(roleFieldAccess)
          .values(d.fieldAccess.map((f) => ({ tenantId: deps.tenantId, roleId, ...f })));
      }
      await tx.insert(auditLog).values({
        tenantId: deps.tenantId,
        userId: null,
        action: 'rbac_change',
        entity: 'role',
        recordId: roleId,
        before: row ? { templateVersion: row.templateVersion } : null,
        after: {
          fromTemplate: key,
          templateVersion: d.version,
          permissions: d.grants.length,
          fieldRules: d.fieldAccess.length,
        },
        at: now(),
      });
    }
  });
  return result;
}
