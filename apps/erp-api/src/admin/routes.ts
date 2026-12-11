// Access Control & user administration API (docs/07 §4.6, 09 §2.6–2.7, P1-04b/c). Every route
// is guarded by a permission key (never a role, AGENTS rule 12); responses go through their
// contract schemas so nothing internal leaks.
import {
  AdminCatalogResponseSchema,
  AdminCompaniesResponseSchema,
  AdminUserDetailSchema,
  AppError,
  ApproveChangeRequestSchema,
  AssignmentKindsResponseSchema,
  AssignmentTargetsQuerySchema,
  AssignmentTargetsResponseSchema,
  AssignRoleRequestSchema,
  AuditEntrySchema,
  AuditLogQuerySchema,
  AuditLogResponseSchema,
  CloneRoleRequestSchema,
  CreateDelegationRequestSchema,
  CreateRoleRequestSchema,
  CreateSodRuleRequestSchema,
  CreateUserRequestSchema,
  DATA_ASSIGNMENT_KIND_VALUES,
  DelegationsResponseSchema,
  EffectivePermissionsResponseSchema,
  HistoryResponseSchema,
  ImportPreviewResponseSchema,
  ImportRoleRequestSchema,
  JobRunsResponseSchema,
  JobsResponseSchema,
  OverridesResponseSchema,
  RbacChangesQuerySchema,
  RbacChangesResponseSchema,
  RbacSettingsSchema,
  RbacWriteResponseSchema,
  RejectChangeRequestSchema,
  RoleDetailSchema,
  RoleExportQuerySchema,
  RoleListResponseSchema,
  RunJobResponseSchema,
  SetDataAssignmentsRequestSchema,
  SetFieldAccessRequestSchema,
  SetJobModeRequestSchema,
  SetOverrideRequestSchema,
  SetRolePermissionsRequestSchema,
  SetUserCompaniesRequestSchema,
  SodRulesResponseSchema,
  UpdateRbacSettingsRequestSchema,
  UpdateRoleRequestSchema,
  UpdateSodRuleRequestSchema,
  UpdateUserRequestSchema,
  UserDataAssignmentsResponseSchema,
  UserRolesResponseSchema,
  UsersListQuerySchema,
  UsersListResponseSchema,
} from '@nexus/contracts';
import express, { type Request, type Response, Router } from 'express';
import { z } from 'zod';

import { requestMeta } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import type { RbacAdminService, WriteResult } from '../rbac/admin-service.js';
import { AssignmentTargetRegistry } from '../rbac/assignment-targets.js';
import { requirePermission } from '../rbac/http.js';
import type { AuditQueries } from './audit.js';
import type { JobsAdmin } from './jobs.js';
import type { AdminQueries } from './queries.js';
import {
  previewImport,
  readXlsxUpload,
  ROLE_FILE_LIMIT_BYTES,
  roleToExport,
  roleToXlsx,
  validateRoleFile,
  XLSX_MIME,
} from './role-transfer.js';
import type { AdminActor, UserAdminService } from './user-admin-service.js';

const IdParams = z.object({ id: z.uuid() });
const UserKeyParams = z.object({ id: z.uuid(), key: z.string().min(3).max(200) });
const CompanyQuery = z.object({ companyId: z.uuid().optional() });
const UnassignQuery = z.object({
  roleId: z.uuid(),
  companyId: z.union([z.uuid(), z.literal('all')]).default('all'),
});

/** Entities whose audit rows make up a role's / a user's change history. */
const ROLE_HISTORY = [
  'role',
  'role_permissions',
  'role_field_access',
  'role_import',
  'role_export',
];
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
  /** Audit log viewer (P1-06). */
  audit: AuditQueries;
  /** Scheduled jobs: Auto / Manual and "Run now" (P1-07); routes only when given. */
  jobs?: JobsAdmin;
  /** Project/warehouse/department lookups registered by modules (none until they exist). */
  targets?: AssignmentTargetRegistry;
  now?: () => Date;
}

/** 200 with the result, or 202 when the change waits for a second administrator. */
function sendWrite(res: Response, result: WriteResult, status = 200): void {
  res.status(result.pending ? 202 : status).json(
    RbacWriteResponseSchema.parse({
      warnings: result.warnings,
      ...(result.id ? { id: result.id } : {}),
      ...(result.pending ? { pending: result.pending } : {}),
    }),
  );
}

const ChangeParams = z.object({ id: z.uuid() });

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

export function adminRoutes({
  queries,
  rbac,
  users,
  audit,
  jobs,
  targets = new AssignmentTargetRegistry(),
  now = () => new Date(),
}: AdminRouteDeps): Router {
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
        const result = await rbac.setRolePermissions(
          rbacActor(a),
          params.id,
          body.grants.map((g) => ({
            key: g.key,
            scope: g.scope,
            amountLimit: g.amountLimit ?? null,
            conditions: g.conditions ?? null,
            timeWindow: g.timeWindow ?? null,
          })),
        );
        sendWrite(res, result);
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
        sendWrite(res, await rbac.assignRole(rbacActor(a), params.id, body.roleId, body.companyId));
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
        const result = await rbac.setOverride(rbacActor(a), params.id, {
          key: params.key,
          effect: body.effect,
          ...(body.scope ? { scope: body.scope } : {}),
          amountLimit: body.amountLimit ?? null,
          reason: body.reason,
          expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
        });
        sendWrite(res, result);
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

  // ------------------------------------------------- export / import (P1-04c)
  r.get(
    '/admin/roles/:id/export',
    requirePermission('core.role.export'),
    validated(
      { params: IdParams, query: RoleExportQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        const a = await actorOf(req);
        const role = await queries.roleDetail(a.tenantId, params.id);
        if (role.isSuperAdmin) {
          throw new AppError('INVALID_STATE', 'Super Admin can’t be exported; it has everything');
        }
        const file = roleToExport(role, now());
        await users.auditExport(a, role.id, { format: query.format, key: role.key });
        const name = `role-${role.key}.${query.format}`;
        res.set('Content-Disposition', `attachment; filename="${name}"`);
        if (query.format === 'xlsx') {
          res.type(XLSX_MIME).send(await roleToXlsx(file));
        } else {
          res.type('application/json').send(JSON.stringify(file, null, 2));
        }
      },
    ),
  );

  r.post(
    '/admin/roles/import/preview',
    requirePermission('core.role.import'),
    express.raw({ type: XLSX_MIME, limit: ROLE_FILE_LIMIT_BYTES }),
    async (req, res) => {
      const a = await actorOf(req);
      let raw: unknown;
      if (req.is(XLSX_MIME)) raw = await readXlsxUpload(req.body);
      else if (req.is('application/json')) raw = req.body;
      else {
        throw new AppError('VALIDATION_FAILED', 'Upload a .json or .xlsx role file', {
          details: [{ path: 'file', code: 'invalid_file', message: 'Unsupported file type' }],
        });
      }
      const file = validateRoleFile(raw);
      const existingId = await queries.roleIdByKey(a.tenantId, file.role.key);
      const existing = existingId ? await queries.roleDetail(a.tenantId, existingId) : null;
      res.json(
        ImportPreviewResponseSchema.parse(previewImport(file, queries.permissionCatalog, existing)),
      );
    },
  );

  r.post(
    '/admin/roles/import',
    requirePermission('core.role.import'),
    validated({ body: ImportRoleRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      const result = await rbac.importRole(rbacActor(a), {
        file: body.file,
        mode: body.mode,
        ...(body.key ? { key: body.key } : {}),
        ...(body.name ? { name: body.name } : {}),
      });
      sendWrite(res, result, body.mode === 'create' ? 201 : 200);
    }),
  );

  // ------------------------------------------------ approvals (P1-04c)
  r.get(
    '/admin/rbac/changes',
    requirePermission('core.role.read'),
    validated({ query: RbacChangesQuerySchema }, async ({ query }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        RbacChangesResponseSchema.parse({
          items: await queries.changes(a.tenantId, a.userId, query.status),
        }),
      );
    }),
  );

  r.post(
    '/admin/rbac/changes/:id/approve',
    requirePermission('core.rbac.approve'),
    validated(
      { params: ChangeParams, body: ApproveChangeRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        sendWrite(res, await rbac.approveChange(rbacActor(a), params.id, body.note || null));
      },
    ),
  );

  r.post(
    '/admin/rbac/changes/:id/reject',
    requirePermission('core.rbac.approve'),
    validated(
      { params: ChangeParams, body: RejectChangeRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        await rbac.rejectChange(rbacActor(a), params.id, body.note);
        res.status(204).end();
      },
    ),
  );

  r.post(
    '/admin/rbac/changes/:id/cancel',
    requirePermission('core.role.read'),
    validated({ params: ChangeParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      await rbac.cancelChange(rbacActor(a), params.id);
      res.status(204).end();
    }),
  );

  r.get('/admin/rbac/settings', requirePermission('core.role.read'), async (req, res) => {
    const a = await actorOf(req);
    res.json(RbacSettingsSchema.parse(await rbac.approvalSettings(a.tenantId)));
  });

  r.put(
    '/admin/rbac/settings',
    requirePermission('core.settings.update'),
    validated({ body: UpdateRbacSettingsRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      sendWrite(res, await rbac.setHighRiskApproval(rbacActor(a), body.highRiskApproval));
    }),
  );

  // ------------------------------------------------ delegation (P1-04c)
  r.get(
    '/admin/users/:id/delegations',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        DelegationsResponseSchema.parse({
          items: await queries.delegations(a.tenantId, params.id),
        }),
      );
    }),
  );

  r.post(
    '/admin/delegations',
    requirePermission('core.rbac.delegate'),
    validated({ body: CreateDelegationRequestSchema }, async ({ body }, _ctx, req, res) => {
      const a = await actorOf(req);
      sendWrite(res, await rbac.createDelegation(rbacActor(a), body), 201);
    }),
  );

  r.delete(
    '/admin/delegations/:id',
    requirePermission('core.rbac.delegate'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      await rbac.revokeDelegation(rbacActor(a), params.id);
      res.status(204).end();
    }),
  );

  // ------------------------------------------------ data assignments (P1-04c)
  r.get('/admin/data-assignments/kinds', requirePermission('core.role.read'), (_req, res) => {
    res.json(
      AssignmentKindsResponseSchema.parse({
        items: DATA_ASSIGNMENT_KIND_VALUES.map((kind) => ({
          kind,
          available: targets.get(kind) !== undefined,
        })),
      }),
    );
  });

  r.get(
    '/admin/data-assignments/targets',
    requirePermission('core.role.assign'),
    validated({ query: AssignmentTargetsQuerySchema }, async ({ query }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        AssignmentTargetsResponseSchema.parse({
          items: await queries.assignmentTargets(a.tenantId, targets, query.kind, query.q),
        }),
      );
    }),
  );

  r.get(
    '/admin/users/:id/data-assignments',
    requirePermission('core.role.read'),
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        UserDataAssignmentsResponseSchema.parse({
          items: await queries.dataAssignments(a.tenantId, params.id, targets),
        }),
      );
    }),
  );

  r.put(
    '/admin/users/:id/data-assignments',
    requirePermission('core.role.assign'),
    validated(
      { params: IdParams, body: SetDataAssignmentsRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const a = await actorOf(req);
        // Every id must be a record the kind's module knows; without the module, the
        // assignments of that kind can only be removed.
        const current = (await queries.dataAssignments(a.tenantId, params.id, targets))
          .filter((x) => x.kind === body.kind)
          .map((x) => x.refId);
        const known = await queries.knownTargets(a.tenantId, targets, body.kind, body.refIds);
        const unknown = body.refIds.filter((id) =>
          known ? !known.has(id) && !current.includes(id) : !current.includes(id),
        );
        if (unknown.length) {
          throw new AppError('VALIDATION_FAILED', 'Unknown record to assign', {
            details: unknown.map((id) => ({
              path: 'refIds',
              code: known ? 'unknown' : 'module_missing',
              message: id,
            })),
          });
        }
        await rbac.setDataAssignments(rbacActor(a), params.id, body.kind, body.refIds);
        res.status(204).end();
      },
    ),
  );

  // ---------------------------------------------------- audit log (P1-06)
  r.get(
    '/admin/audit-log',
    requirePermission('core.audit.read'),
    validated({ query: AuditLogQuerySchema }, async ({ query }, ctx, req, res) => {
      const a = await actorOf(req);
      res.json(
        AuditLogResponseSchema.parse(await audit.list(a.tenantId, ctx.companyId!, a.access, query)),
      );
    }),
  );

  r.get(
    '/admin/audit-log/:id',
    requirePermission('core.audit.read'),
    validated(
      { params: z.object({ id: z.coerce.number().int().positive() }) },
      async ({ params }, ctx, req, res) => {
        const a = await actorOf(req);
        res.json(
          AuditEntrySchema.parse(await audit.get(a.tenantId, ctx.companyId!, a.access, params.id)),
        );
      },
    ),
  );

  // ------------------------------------------------- scheduled jobs (P1-07)
  if (jobs) {
    const JobParams = z.object({ key: z.string().min(3).max(100) });
    r.get('/admin/jobs', requirePermission('core.system.jobs'), async (req, res) => {
      const a = await actorOf(req);
      res.json(JobsResponseSchema.parse({ items: await jobs.list(a.tenantId) }));
    });

    r.put(
      '/admin/jobs/:key/mode',
      requirePermission('core.system.jobs'),
      validated(
        { params: JobParams, body: SetJobModeRequestSchema },
        async ({ params, body }, _ctx, req, res) => {
          const a = await actorOf(req);
          await jobs.setMode(a, params.key, body.mode);
          res.status(204).end();
        },
      ),
    );

    r.post(
      '/admin/jobs/:key/run',
      requirePermission('core.system.jobs'),
      validated({ params: JobParams }, async ({ params }, _ctx, req, res) => {
        const a = await actorOf(req);
        const { jobId } = await jobs.runNow(a, params.key);
        res.status(202).json(RunJobResponseSchema.parse({ queued: true, jobId }));
      }),
    );

    r.get(
      '/admin/jobs/:key/runs',
      requirePermission('core.system.jobs'),
      validated(
        {
          params: JobParams,
          query: z.object({ limit: z.coerce.number().int().min(1).max(200).default(20) }),
        },
        async ({ params, query }, _ctx, req, res) => {
          const a = await actorOf(req);
          res.json(
            JobRunsResponseSchema.parse({
              items: await jobs.runs(a.tenantId, params.key, query.limit),
            }),
          );
        },
      ),
    );
  }

  return r;
}
