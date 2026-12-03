// Access Control & user administration API shapes (docs/07 §4.6, 09 §2.6–2.7, P1-04b).
import { z } from 'zod';

import { MoneyString } from './money.js';
import { PageQuery, paginated } from './pagination.js';
import { DataScopeSchema, FieldAccessLevelSchema } from './rbac.js';

export const LabelSchema = z.object({ en: z.string().min(1), bn: z.string().optional() });
export type Label = z.infer<typeof LabelSchema>;

const Uuid = z.uuid();
const IsoDateTime = z.iso.datetime({ offset: true });

// ------------------------------------------------------------------ catalog

export const CatalogPermissionSchema = z.object({
  key: z.string(),
  /** Last segment: `read`, `approve`, `block`… */
  action: z.string(),
  label: LabelSchema,
  risk: z.enum(['low', 'medium', 'high']),
  supportsScope: z.boolean(),
  supportsLimit: z.boolean(),
  portal: z.boolean(),
});
export type CatalogPermission = z.infer<typeof CatalogPermissionSchema>;

/** One row of the permission matrix: an entity (`re.unit`) and its actions. */
export const CatalogEntityGroupSchema = z.object({
  key: z.string(),
  label: LabelSchema,
  permissions: z.array(CatalogPermissionSchema),
});
export type CatalogEntityGroup = z.infer<typeof CatalogEntityGroupSchema>;

export const CatalogModuleSchema = z.object({
  key: z.string(),
  label: LabelSchema,
  entities: z.array(CatalogEntityGroupSchema),
  /** Non-entity resources: menu.*, report.*, dashboard.*, print.*, wf.* (09 §2.1). */
  resources: z.array(CatalogPermissionSchema),
});
export type CatalogModule = z.infer<typeof CatalogModuleSchema>;

export const CatalogFieldEntitySchema = z.object({
  key: z.string(),
  label: LabelSchema,
  fields: z.array(z.object({ name: z.string(), label: LabelSchema, sensitive: z.boolean() })),
});
export type CatalogFieldEntity = z.infer<typeof CatalogFieldEntitySchema>;

export const AdminCatalogResponseSchema = z.object({
  modules: z.array(CatalogModuleSchema),
  fieldEntities: z.array(CatalogFieldEntitySchema),
});
export type AdminCatalogResponse = z.infer<typeof AdminCatalogResponseSchema>;

// -------------------------------------------------------------------- roles

export const RoleKeySchema = z
  .string()
  .trim()
  .regex(/^[a-z][a-z0-9_]{1,63}$/, 'Use lower-case letters, digits and _ (2–64)');

export const RoleSummarySchema = z.object({
  id: Uuid,
  key: z.string(),
  name: LabelSchema,
  description: z.string().nullable(),
  isSystem: z.boolean(),
  isSuperAdmin: z.boolean(),
  active: z.boolean(),
  usersCount: z.number().int().min(0),
  updatedAt: IsoDateTime,
});
export type RoleSummary = z.infer<typeof RoleSummarySchema>;

export const RoleListResponseSchema = z.object({ items: z.array(RoleSummarySchema) });
export type RoleListResponse = z.infer<typeof RoleListResponseSchema>;

export const CreateRoleRequestSchema = z.object({
  key: RoleKeySchema,
  name: LabelSchema,
  description: z.string().trim().max(500).optional(),
});
export type CreateRoleRequest = z.infer<typeof CreateRoleRequestSchema>;

export const CloneRoleRequestSchema = z.object({ key: RoleKeySchema, name: LabelSchema });
export type CloneRoleRequest = z.infer<typeof CloneRoleRequestSchema>;

export const UpdateRoleRequestSchema = z.object({
  name: LabelSchema.optional(),
  description: z.string().trim().max(500).nullable().optional(),
  active: z.boolean().optional(),
});
export type UpdateRoleRequest = z.infer<typeof UpdateRoleRequestSchema>;

export const RoleGrantSchema = z.object({
  key: z.string().min(3),
  scope: DataScopeSchema,
  amountLimit: MoneyString.nullable().optional(),
  /** Conditions / time windows are edited in P1-04c; kept as-is when present. */
  conditions: z.unknown().optional(),
  timeWindow: z.unknown().optional(),
});
export type RoleGrant = z.infer<typeof RoleGrantSchema>;

export const FieldRuleSchema = z.object({
  entity: z.string(),
  field: z.string(),
  access: FieldAccessLevelSchema,
});
export type FieldRule = z.infer<typeof FieldRuleSchema>;

export const RoleHolderSchema = z.object({
  userId: Uuid,
  username: z.string(),
  fullName: z.string(),
  companyId: Uuid.nullable(),
  companyName: z.string().nullable(),
});

export const RoleDetailSchema = RoleSummarySchema.extend({
  grants: z.array(RoleGrantSchema),
  fieldAccess: z.array(FieldRuleSchema),
  holders: z.array(RoleHolderSchema),
});
export type RoleDetail = z.infer<typeof RoleDetailSchema>;

export const SetRolePermissionsRequestSchema = z.object({ grants: z.array(RoleGrantSchema) });
export type SetRolePermissionsRequest = z.infer<typeof SetRolePermissionsRequestSchema>;

export const SetFieldAccessRequestSchema = z.object({ rules: z.array(FieldRuleSchema) });
export type SetFieldAccessRequest = z.infer<typeof SetFieldAccessRequestSchema>;

/** A segregation-of-duties rule in `warn` mode that the change triggered (09 §2.7). */
export const SodWarningSchema = z.object({
  ruleId: Uuid,
  name: LabelSchema,
  permissionA: z.string(),
  permissionB: z.string(),
});
export type SodWarning = z.infer<typeof SodWarningSchema>;

/** Answer of RBAC writes: the change is saved; `warnings` lists SoD rules in warn mode. */
export const RbacWriteResponseSchema = z.object({
  id: Uuid.optional(),
  warnings: z.array(SodWarningSchema),
});
export type RbacWriteResponse = z.infer<typeof RbacWriteResponseSchema>;

// ------------------------------------------------------------------ history

export const HistoryEntrySchema = z.object({
  id: z.number().int(),
  at: IsoDateTime,
  action: z.string(),
  entity: z.string().nullable(),
  actor: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  before: z.unknown(),
  after: z.unknown(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

export const HistoryResponseSchema = z.object({ items: z.array(HistoryEntrySchema) });
export type HistoryResponse = z.infer<typeof HistoryResponseSchema>;

// -------------------------------------------------------------------- users

export const USER_STATUS_VALUES = ['active', 'inactive', 'locked'] as const;

/**
 * A user as listed for an administrator. Personal fields are optional: field access may hide
 * them, or mask them (`*****1234`) — 09 §2.4.
 */
export const AdminUserRowSchema = z.object({
  id: Uuid,
  username: z.string().optional(),
  fullName: z.string().optional(),
  email: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  status: z.enum(USER_STATUS_VALUES).optional(),
  lastLoginAt: IsoDateTime.nullable().optional(),
  mfaEnabled: z.boolean().optional(),
  locked: z.boolean(),
  roles: z.array(z.object({ key: z.string(), name: LabelSchema })),
});
export type AdminUserRow = z.infer<typeof AdminUserRowSchema>;

export const UsersListQuerySchema = PageQuery.extend({
  q: z.string().trim().max(100).optional(),
  status: z.enum(USER_STATUS_VALUES).optional(),
});
export type UsersListQuery = z.infer<typeof UsersListQuerySchema>;

export const UsersListResponseSchema = paginated(AdminUserRowSchema).extend({
  /** Access the caller has to each user field (hidden columns aren't shown). */
  fields: z.record(z.string(), FieldAccessLevelSchema),
});
export type UsersListResponse = z.infer<typeof UsersListResponseSchema>;

export const CreateUserRequestSchema = z
  .object({
    username: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9._-]{3,64}$/, 'Use 3–64 letters, digits and . _ -'),
    fullName: z.string().trim().min(1).max(200),
    email: z.string().trim().toLowerCase().pipe(z.email()).optional(),
    phone: z.string().trim().max(32).optional(),
    /** Temporary password; the user must change it at first sign-in. */
    password: z.string().min(1).max(1024),
    companyIds: z.array(Uuid).min(1),
    defaultCompanyId: Uuid,
    locale: z.enum(['en', 'bn']).default('en'),
  })
  .refine((v) => v.companyIds.includes(v.defaultCompanyId), {
    path: ['defaultCompanyId'],
    message: 'The default company must be one of the companies',
  });
export type CreateUserRequest = z.infer<typeof CreateUserRequestSchema>;

export const AdminUserDetailSchema = AdminUserRowSchema.extend({
  mustChangePassword: z.boolean(),
  lockedUntil: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
  companies: z.array(z.object({ companyId: Uuid, isDefault: z.boolean() })),
  /** The administrator is looking at themselves (self-protection rules apply). */
  isSelf: z.boolean(),
  /** Access the caller has to each user field: what they may see and edit. */
  fields: z.record(z.string(), FieldAccessLevelSchema),
  version: z.number().int(),
});
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;

export const UpdateUserRequestSchema = z.object({
  fullName: z.string().trim().min(1).max(200).optional(),
  email: z.string().trim().toLowerCase().pipe(z.email()).nullable().optional(),
  phone: z.string().trim().max(32).nullable().optional(),
  status: z.enum(['active', 'inactive']).optional(),
});
export type UpdateUserRequest = z.infer<typeof UpdateUserRequestSchema>;

export const SetUserCompaniesRequestSchema = z
  .object({
    companies: z.array(z.object({ companyId: Uuid, isDefault: z.boolean() })).min(1),
  })
  .refine((v) => v.companies.filter((c) => c.isDefault).length === 1, {
    path: ['companies'],
    message: 'Choose exactly one default company',
  });
export type SetUserCompaniesRequest = z.infer<typeof SetUserCompaniesRequestSchema>;

export const UserRoleAssignmentSchema = z.object({
  roleId: Uuid,
  roleKey: z.string(),
  roleName: LabelSchema,
  isSuperAdmin: z.boolean(),
  /** null = in every company the user can access. */
  companyId: Uuid.nullable(),
  companyName: z.string().nullable(),
});
export type UserRoleAssignment = z.infer<typeof UserRoleAssignmentSchema>;

export const UserRolesResponseSchema = z.object({ items: z.array(UserRoleAssignmentSchema) });
export type UserRolesResponse = z.infer<typeof UserRolesResponseSchema>;

export const AssignRoleRequestSchema = z.object({ roleId: Uuid, companyId: Uuid.nullable() });
export type AssignRoleRequest = z.infer<typeof AssignRoleRequestSchema>;

export const OverrideSchema = z.object({
  key: z.string(),
  effect: z.enum(['allow', 'deny']),
  scope: DataScopeSchema.nullable(),
  amountLimit: MoneyString.nullable(),
  reason: z.string(),
  expiresAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type Override = z.infer<typeof OverrideSchema>;

export const OverridesResponseSchema = z.object({ items: z.array(OverrideSchema) });
export type OverridesResponse = z.infer<typeof OverridesResponseSchema>;

export const SetOverrideRequestSchema = z.object({
  effect: z.enum(['allow', 'deny']),
  scope: DataScopeSchema.optional(),
  amountLimit: MoneyString.nullable().optional(),
  reason: z.string().trim().min(1).max(500),
  expiresAt: IsoDateTime.nullable().optional(),
});
export type SetOverrideRequest = z.infer<typeof SetOverrideRequestSchema>;

/** Where a grant comes from — the "why" of the effective-permissions viewer (09 §2.6 #7). */
export const GrantSourceViewSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('super_admin') }),
  z.object({ kind: z.literal('role'), roleId: Uuid, roleName: LabelSchema }),
  z.object({ kind: z.literal('override'), reason: z.string() }),
  z.object({
    kind: z.literal('delegation'),
    fromUser: z.string(),
    roleName: LabelSchema,
  }),
]);
export type GrantSourceView = z.infer<typeof GrantSourceViewSchema>;

export const EffectivePermissionsResponseSchema = z.object({
  companyId: Uuid,
  isSuperAdmin: z.boolean(),
  granted: z.array(
    z.object({
      key: z.string(),
      label: LabelSchema,
      module: z.string(),
      risk: z.enum(['low', 'medium', 'high']),
      grants: z.array(
        z.object({
          scope: DataScopeSchema,
          amountLimit: MoneyString.nullable(),
          conditional: z.boolean(),
          timeWindow: z.boolean(),
          source: GrantSourceViewSchema,
        }),
      ),
    }),
  ),
  denied: z.array(
    z.object({
      key: z.string(),
      label: LabelSchema,
      reason: z.string(),
      expiresAt: IsoDateTime.nullable(),
    }),
  ),
});
export type EffectivePermissionsResponse = z.infer<typeof EffectivePermissionsResponseSchema>;

// ---------------------------------------------------------------------- SoD

export const SodRuleSchema = z.object({
  id: Uuid,
  name: LabelSchema,
  permissionA: z.string(),
  permissionB: z.string(),
  mode: z.enum(['warn', 'block']),
  active: z.boolean(),
});
export type SodRule = z.infer<typeof SodRuleSchema>;

export const SodRulesResponseSchema = z.object({ items: z.array(SodRuleSchema) });
export type SodRulesResponse = z.infer<typeof SodRulesResponseSchema>;

export const CreateSodRuleRequestSchema = z
  .object({
    name: LabelSchema,
    permissionA: z.string().min(3),
    permissionB: z.string().min(3),
    mode: z.enum(['warn', 'block']),
  })
  .refine((v) => v.permissionA !== v.permissionB, {
    path: ['permissionB'],
    message: 'Choose two different permissions',
  });
export type CreateSodRuleRequest = z.infer<typeof CreateSodRuleRequestSchema>;

export const UpdateSodRuleRequestSchema = z.object({
  name: LabelSchema.optional(),
  mode: z.enum(['warn', 'block']).optional(),
  active: z.boolean().optional(),
});
export type UpdateSodRuleRequest = z.infer<typeof UpdateSodRuleRequestSchema>;

// ---------------------------------------------------------------- companies

export const AdminCompaniesResponseSchema = z.object({
  items: z.array(z.object({ id: Uuid, code: z.string(), name: z.string() })),
});
export type AdminCompaniesResponse = z.infer<typeof AdminCompaniesResponseSchema>;
