// Access Control & user administration API (docs/07 §4.6, 09 §2.6–2.7, P1-04b). Every route
// is guarded by a permission key (never a role, AGENTS rule 12); responses go through their
// contract schemas so nothing internal leaks.
import {
  AdminCatalogResponseSchema,
  AdminCompaniesResponseSchema,
  AdminUserDetailSchema,
  AppError,
  AssignRoleRequestSchema,
  CloneRoleRequestSchema,
  CreateRoleRequestSchema,
  CreateSodRuleRequestSchema,
  CreateUserRequestSchema,
  EffectivePermissionsResponseSchema,
  HistoryResponseSchema,
  OverridesResponseSchema,
  RbacWriteResponseSchema,
  RoleDetailSchema,
  RoleListResponseSchema,
  SetFieldAccessRequestSchema,
  SetOverrideRequestSchema,
  SetRolePermissionsRequestSchema,
  SetUserCompaniesRequestSchema,
  SodRulesResponseSchema,
  UpdateRoleRequestSchema,
  UpdateSodRuleRequestSchema,
  UpdateUserRequestSchema,
  UserRolesResponseSchema,
  UsersListQuerySchema,
  UsersListResponseSchema,
} from '@nexus/contracts';
import { type Request, Router } from 'express';
import { z } from 'zod';

import { requestMeta } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import type { RbacAdminService } from '../rbac/admin-service.js';
import { requirePermission } from '../rbac/http.js';
import type { AdminQueries } from './queries.js';
import type { AdminActor, UserAdminService } from './user-admin-service.js';

const IdParams = z.object({ id: z.uuid() });
const UserKeyParams = z.object({ id: z.uuid(), key: z.string().min(3).max(200) });
const CompanyQuery = z.object({ companyId: z.uuid().optional() });
const UnassignQuery = z.object({
  roleId: z.uuid(),
  companyId: z.union([z.uuid(), z.literal('all')]).default('all'),
});

/** Entities whose audit rows make up a role's / a user's change history. */
const ROLE_HISTORY = ['role', 'role_permissions', 'role_field_access'];
const USER_HISTORY = [
  'user',
  'user_roles',
  'user_permission_overrides',
  'user_data_assignments',
  'delegation',
];

export interface AdminRouteDeps {
  queries: AdminQueries;
  rbac: RbacAdminService;
  users: UserAdminService;
}

async function actorOf(req: Request): Promise<AdminActor> {
  const access = await req.ctx.access();
  if (!access || !req.ctx.tenantId || !req.ctx.user || !req.ctx.sessionId) {
    throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  }
  return {
    tenantId: req.ctx.tenantId,
    userId: req.ctx.user.id,
    sessionId: req.ctx.sessionId,
    access,
    meta: requestMeta(req),
  };
}

const rbacActor = (a: AdminActor) => ({ tenantId: a.tenantId, userId: a.userId, meta: a.meta });

export function adminRoutes({ queries, rbac, users }: AdminRouteDeps): Router {
  const r = Router();

  // ---------------------------------------------------------------- catalog
  r.get('/admin/permissions/catalog', requirePermission('core.role.read'), (_req, res) => {
    res.json(AdminCatalogResponseSchema.parse(queries.catalog()));
  });

  r.get('/admin/companies', requirePermission('core.user.read'), async (req, res) => {
    const a = await actorOf(req);
    res.json(
      AdminCompaniesResponseSchema.parse({ items: await queries.listCompanies(a.tenantId) }),
    );
  });

  // ------------------------------------------------------------------ roles
  r.get('/admin/roles', requirePermission('core.role.read'), async (req, res) => {
    const a = await actorOf(req);
    res.json(RoleListResponseSchema.parse({ items: await queries.listRoles(a.tenantId) }));
  });

  r.post(
    '/admin/roles',
    requirePermission('core.role.create'),
    validated({ body: CreateRoleRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      const id = await rbac.createRole(rbacActor(a), {
        key: body.key,
        name: body.name,
        ...(body.description ? { description: body.description } : {}),
      });
      res.status(201).json(RbacWriteResponseSchema.parse({ id, warnings: [] }));
    }),
  );

  r.post(
    '/admin/roles/:id/clone',
    requirePermission('core.role.create'),
    validated(
      { params: IdParams, body: CloneRoleRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        const id = await rbac.cloneRole(rbacActor(a), params.id, body);
        res.status(201).json(RbacWriteResponseSchema.parse({ id, warnings: [] }));
      },
    ),
  );

  r.get(
    '/admin/roles/:id',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(RoleDetailSchema.parse(await queries.roleDetail(a.tenantId, params.id)));
    }),
  );

  r.patch(
    '/admin/roles/:id',
    requirePermission('core.role.update'),
    validated(
      { params: IdParams, body: UpdateRoleRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        await rbac.updateRole(rbacActor(a), params.id, {
          ...(body.name ? { name: body.name } : {}),
          ...(body.description !== undefined ? { description: body.description } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        });
        res.status(204).end();
      },
    ),
  );

  r.delete(
    '/admin/roles/:id',
    requirePermission('core.role.delete'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      await rbac.deleteRole(rbacActor(a), params.id);
      res.status(204).end();
    }),
  );

  r.put(
    '/admin/roles/:id/permissions',
    requirePermission('core.role.update'),
    validated(
      { params: IdParams, body: SetRolePermissionsRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        const warnings = await rbac.setRolePermissions(
          rbacActor(a),
          params.id,
          body.grants.map((g) => ({
            key: g.key,
            scope: g.scope,
            amountLimit: g.amountLimit ?? null,
            ...(g.conditions !== undefined ? { conditions: g.conditions } : {}),
            ...(g.timeWindow !== undefined
              ? { timeWindow: g.timeWindow as Record<string, unknown> | null }
              : {}),
          })),
        );
        res.json(RbacWriteResponseSchema.parse({ warnings }));
      },
    ),
  );

  r.put(
    '/admin/roles/:id/field-access',
    requirePermission('core.role.update'),
    validated(
      { params: IdParams, body: SetFieldAccessRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        await rbac.setRoleFieldAccess(rbacActor(a), params.id, body.rules);
        res.status(204).end();
      },
    ),
  );

  r.get(
    '/admin/roles/:id/history',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        HistoryResponseSchema.parse({
          items: await queries.history(a.tenantId, params.id, ROLE_HISTORY),
        }),
      );
    }),
  );

  // ------------------------------------------------------------------ users
  r.get(
    '/admin/users',
    requirePermission('core.user.read'),
    validated({ query: UsersListQuerySchema }, async ({ query }, ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        UsersListResponseSchema.parse(
          await queries.listUsers(a.tenantId, ctx.companyId!, a.access, query),
        ),
      );
    }),
  );

  r.post(
    '/admin/users',
    requirePermission('core.user.create'),
    validated({ body: CreateUserRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      const id = await users.create(a, body);
      res.status(201).json(RbacWriteResponseSchema.parse({ id, warnings: [] }));
    }),
  );

  r.get(
    '/admin/users/:id',
    requirePermission('core.user.read'),
    validated({ params: IdParams }, async ({ params }, ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        AdminUserDetailSchema.parse(
          await queries.userDetail(a.tenantId, ctx.companyId!, a.access, params.id),
        ),
      );
    }),
  );

  r.patch(
    '/admin/users/:id',
    requirePermission('core.user.update'),
    validated(
      { params: IdParams, body: UpdateUserRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        await users.update(await actorOf(req), params.id, body);
        res.status(204).end();
      },
    ),
  );

  r.post(
    '/admin/users/:id/unlock',
    requirePermission('core.user.update'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      await users.unlock(await actorOf(req), params.id);
      res.status(204).end();
    }),
  );

  r.post(
    '/admin/users/:id/sessions/revoke',
    requirePermission('core.user.update'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const revoked = await users.revokeSessions(await actorOf(req), params.id);
      res.json({ revoked });
    }),
  );

  r.put(
    '/admin/users/:id/companies',
    requirePermission('core.user.update'),
    validated(
      { params: IdParams, body: SetUserCompaniesRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        await users.setCompanies(await actorOf(req), params.id, body);
        res.status(204).end();
      },
    ),
  );

  r.get(
    '/admin/users/:id/history',
    requirePermission('core.user.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        HistoryResponseSchema.parse({
          items: await queries.history(a.tenantId, params.id, USER_HISTORY),
        }),
      );
    }),
  );

  // ------------------------------------------------------- user roles
  r.get(
    '/admin/users/:id/roles',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        UserRolesResponseSchema.parse({ items: await queries.userRoles(a.tenantId, params.id) }),
      );
    }),
  );

  r.post(
    '/admin/users/:id/roles',
    requirePermission('core.role.assign'),
    validated(
      { params: IdParams, body: AssignRoleRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        const warnings = await rbac.assignRole(
          rbacActor(a),
          params.id,
          body.roleId,
          body.companyId,
        );
        res.json(RbacWriteResponseSchema.parse({ warnings }));
      },
    ),
  );

  r.delete(
    '/admin/users/:id/roles',
    requirePermission('core.role.assign'),
    validated(
      { params: IdParams, query: UnassignQuery },
      async ({ params, query }, _ctx, req, res) => {
        const a = await actorOf(req);
        await rbac.unassignRole(
          rbacActor(a),
          params.id,
          query.roleId,
          query.companyId === 'all' ? null : query.companyId,
        );
        res.status(204).end();
      },
    ),
  );

  // -------------------------------------------------------- overrides
  r.get(
    '/admin/users/:id/overrides',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        OverridesResponseSchema.parse({ items: await queries.overrides(a.tenantId, params.id) }),
      );
    }),
  );

  r.put(
    '/admin/users/:id/overrides/:key',
    requirePermission('core.rbac.override'),
    validated(
      { params: UserKeyParams, body: SetOverrideRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        const warnings = await rbac.setOverride(rbacActor(a), params.id, {
          key: params.key,
          effect: body.effect,
          ...(body.scope ? { scope: body.scope } : {}),
          amountLimit: body.amountLimit ?? null,
          reason: body.reason,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        });
        res.json(RbacWriteResponseSchema.parse({ warnings }));
      },
    ),
  );

  r.delete(
    '/admin/users/:id/overrides/:key',
    requirePermission('core.rbac.override'),
    validated({ params: UserKeyParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      await rbac.removeOverride(rbacActor(a), params.id, params.key);
      res.status(204).end();
    }),
  );

  // ------------------------------------------------------- effective
  r.get(
    '/admin/users/:id/effective',
    requirePermission('core.role.read'),
    validated(
      { params: IdParams, query: CompanyQuery },
      async ({ params, query }, ctx, req, res) => {
        const a = await actorOf(req);
        res.json(
          EffectivePermissionsResponseSchema.parse(
            await queries.effective(a.tenantId, params.id, query.companyId ?? ctx.companyId!),
          ),
        );
      },
    ),
  );

  // ------------------------------------------------------------- SoD
  r.get('/admin/sod-rules', requirePermission('core.rbac.sod'), async (req, res) => {
    const a = await actorOf(req);
    res.json(SodRulesResponseSchema.parse({ items: await queries.sodRules(a.tenantId) }));
  });

  r.post(
    '/admin/sod-rules',
    requirePermission('core.rbac.sod'),
    validated({ body: CreateSodRuleRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      const id = await rbac.createSodRule(rbacActor(a), body);
      res.status(201).json(RbacWriteResponseSchema.parse({ id, warnings: [] }));
    }),
  );

  r.patch(
    '/admin/sod-rules/:id',
    requirePermission('core.rbac.sod'),
    validated(
      { params: IdParams, body: UpdateSodRuleRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        await rbac.updateSodRule(rbacActor(a), params.id, {
          ...(body.name ? { name: body.name } : {}),
          ...(body.mode ? { mode: body.mode } : {}),
          ...(body.active !== undefined ? { active: body.active } : {}),
        });
        res.status(204).end();
      },
    ),
  );

  r.delete(
    '/admin/sod-rules/:id',
    requirePermission('core.rbac.sod'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      await rbac.deleteSodRule(rbacActor(a), params.id);
      res.status(204).end();
    }),
  );

  return r;
}
