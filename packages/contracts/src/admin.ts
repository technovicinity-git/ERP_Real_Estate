// Access Control & user administration API shapes (docs/07 §4.6, 09 §2.6–2.7, P1-04b/c).
import { z } from 'zod';

import { MoneyString } from './money.js';
import { PageQuery, paginated } from './pagination.js';
import {
  DataScopeSchema,
  FieldAccessLevelSchema,
  GrantConditionSchema,
  TimeWindowSchema,
} from './rbac.js';

export const LabelSchema = z.object({ en: z.string().min(1), bn: z.string().optional() });
export type Label = z.infer<typeof LabelSchema>;

const Uuid = z.uuid();
const IsoDateTime = z.iso.datetime({ offset: true });
const IsoDate = z.iso.date();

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
  /** JSONLogic subset (09 §2.3); fails closed until the rules engine (P2-02) evaluates it. */
  conditions: GrantConditionSchema.nullable().optional(),
  timeWindow: TimeWindowSchema.nullable().optional(),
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

/** A change held for a second administrator's approval (09 §2.7), answered with HTTP 202. */
export const PendingChangeRefSchema = z.object({
  id: Uuid,
  /** The high-risk permissions the change would give. */
  highRiskKeys: z.array(z.string()),
});
export type PendingChangeRef = z.infer<typeof PendingChangeRefSchema>;

/**
 * Answer of RBAC writes: the change is saved (`warnings` lists SoD rules in warn mode), or —
 * with `pending` and HTTP 202 — it waits for a second administrator and nothing changed yet.
 */
export const RbacWriteResponseSchema = z.object({
  id: Uuid.optional(),
  warnings: z.array(SodWarningSchema),
  pending: PendingChangeRefSchema.optional(),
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
  companies: z.array(
    z.object({
      companyId: Uuid,
      isDefault: z.boolean(),
      /** Branches the user works in there; null = all branches. */
      branchIds: z.array(Uuid).nullable(),
    }),
  ),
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
    companies: z
      .array(
        z.object({
          companyId: Uuid,
          isDefault: z.boolean(),
          /** null or absent = all branches of the company. */
          branchIds: z.array(Uuid).min(1).max(500).nullable().optional(),
        }),
      )
      .min(1),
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

export const AdminBranchSchema = z.object({ id: Uuid, code: z.string(), name: z.string() });
export type AdminBranch = z.infer<typeof AdminBranchSchema>;

export const AdminCompaniesResponseSchema = z.object({
  items: z.array(
    z.object({
      id: Uuid,
      code: z.string(),
      name: z.string(),
      branches: z.array(AdminBranchSchema),
    }),
  ),
});
export type AdminCompaniesResponse = z.infer<typeof AdminCompaniesResponseSchema>;

// ---------------------------------------------------------------- view as

export const StartViewAsRequestSchema = z.object({ userId: Uuid });
export type StartViewAsRequest = z.infer<typeof StartViewAsRequestSchema>;

const PersonSchema = z.object({ id: Uuid, username: z.string(), fullName: z.string() });

/** "View as user" (09 §2.6 #8): a read-only simulation of another user's access, audited. */
export const ViewAsStateSchema = z.object({
  /** The user being viewed as — `/auth/me` and every answer are theirs. */
  user: PersonSchema,
  /** The administrator who is looking. */
  by: PersonSchema,
  startedAt: IsoDateTime,
  expiresAt: IsoDateTime,
});
export type ViewAsState = z.infer<typeof ViewAsStateSchema>;

// ------------------------------------------------------------ role compare / transfer

/** A grant in short: what the approval queue and the import preview show. */
export const GrantBriefSchema = z.object({
  scope: DataScopeSchema,
  amountLimit: MoneyString.nullable(),
  /** Has conditions or a time window. */
  restricted: z.boolean(),
});
export type GrantBrief = z.infer<typeof GrantBriefSchema>;

/** One permission that a change adds (before null), removes (after null) or alters. */
export const KeyChangeSchema = z.object({
  key: z.string(),
  before: GrantBriefSchema.nullable(),
  after: GrantBriefSchema.nullable(),
});
export type KeyChange = z.infer<typeof KeyChangeSchema>;

export const FieldChangeSchema = z.object({
  entity: z.string(),
  field: z.string(),
  before: FieldAccessLevelSchema.nullable(),
  after: FieldAccessLevelSchema.nullable(),
});
export type FieldChange = z.infer<typeof FieldChangeSchema>;

export const ROLE_EXPORT_FORMAT = 'nexus.role';

/** A role as exported to a file and imported back (09 §2.6 #9). */
export const RoleExportSchema = z.object({
  format: z.literal(ROLE_EXPORT_FORMAT),
  version: z.literal(1),
  exportedAt: IsoDateTime,
  role: z.object({
    key: RoleKeySchema,
    name: LabelSchema,
    description: z.string().max(500).nullable(),
  }),
  grants: z.array(RoleGrantSchema).max(5000),
  fieldAccess: z.array(FieldRuleSchema).max(5000),
});
export type RoleExport = z.infer<typeof RoleExportSchema>;

export const ROLE_EXPORT_FORMATS = ['json', 'xlsx'] as const;
export const RoleExportQuerySchema = z.object({
  format: z.enum(ROLE_EXPORT_FORMATS).default('json'),
});

/** Why an imported permission was left out. */
export const DroppedKeySchema = z.object({
  key: z.string(),
  reason: z.enum(['unknown', 'vendor_locked', 'invalid']),
  message: z.string(),
});
export type DroppedKey = z.infer<typeof DroppedKeySchema>;

export const ImportPreviewResponseSchema = z.object({
  /** The file as read (dropped keys removed), to send back with the import. */
  file: RoleExportSchema,
  /** The role with the same key, if there is one. */
  existing: z
    .object({ id: Uuid, key: z.string(), name: LabelSchema, isSystem: z.boolean() })
    .nullable(),
  /** Compared with `existing`; with no existing role, everything is added. */
  changes: z.array(KeyChangeSchema),
  fieldChanges: z.array(FieldChangeSchema),
  dropped: z.array(DroppedKeySchema),
});
export type ImportPreviewResponse = z.infer<typeof ImportPreviewResponseSchema>;

export const ImportRoleRequestSchema = z
  .object({
    file: RoleExportSchema,
    /** `create` a new role (under `key`/`name` if given), or `replace` the role with the file's key. */
    mode: z.enum(['create', 'replace']),
    key: RoleKeySchema.optional(),
    name: LabelSchema.optional(),
  })
  .refine((v) => v.mode === 'create' || (v.key === undefined && v.name === undefined), {
    path: ['key'],
    message: 'A replaced role keeps its key and name',
  });
export type ImportRoleRequest = z.infer<typeof ImportRoleRequestSchema>;

// ------------------------------------------------------- second-admin approval

export const RBAC_CHANGE_KINDS = [
  'role_permissions',
  'role_import',
  'role_assignment',
  'override',
  'delegation',
  'setting',
] as const;
export type RbacChangeKind = (typeof RBAC_CHANGE_KINDS)[number];

export const RBAC_CHANGE_STATUSES = [
  'pending',
  'applied',
  'rejected',
  'cancelled',
  'stale',
] as const;
export type RbacChangeStatus = (typeof RBAC_CHANGE_STATUSES)[number];

/** A high-risk access change and its approval (09 §2.7, `rbac_change_log`). */
export const RbacChangeSchema = z.object({
  id: Uuid,
  kind: z.enum(RBAC_CHANGE_KINDS),
  status: z.enum(RBAC_CHANGE_STATUSES),
  requestedBy: z.object({ id: Uuid, fullName: z.string() }),
  requestedAt: IsoDateTime,
  decidedBy: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  decidedAt: IsoDateTime.nullable(),
  note: z.string().nullable(),
  role: z.object({ id: Uuid, key: z.string(), name: LabelSchema }).nullable(),
  user: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  company: z.object({ id: Uuid, name: z.string() }).nullable(),
  highRiskKeys: z.array(z.string()),
  /** What the change does to permissions (empty for a setting change). */
  changes: z.array(KeyChangeSchema),
  /** For `setting`: the value asked for. */
  setting: z.object({ highRiskApproval: z.boolean() }).nullable(),
  /** The caller asked for it (they can cancel it, not decide it). */
  mine: z.boolean(),
});
export type RbacChange = z.infer<typeof RbacChangeSchema>;

export const RbacChangesQuerySchema = z.object({
  status: z.enum(RBAC_CHANGE_STATUSES).optional(),
});
export type RbacChangesQuery = z.infer<typeof RbacChangesQuerySchema>;

export const RbacChangesResponseSchema = z.object({ items: z.array(RbacChangeSchema) });
export type RbacChangesResponse = z.infer<typeof RbacChangesResponseSchema>;

export const ApproveChangeRequestSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveChangeRequest = z.infer<typeof ApproveChangeRequestSchema>;

export const RejectChangeRequestSchema = z.object({ note: z.string().trim().min(1).max(500) });
export type RejectChangeRequest = z.infer<typeof RejectChangeRequestSchema>;

export const RbacSettingsSchema = z.object({
  /** High-risk grants wait for a second administrator (09 §2.7). */
  highRiskApproval: z.boolean(),
  /** Active users who may approve (`core.rbac.approve`); at least 2 to turn approval on. */
  approvers: z.number().int().min(0),
});
export type RbacSettings = z.infer<typeof RbacSettingsSchema>;

export const UpdateRbacSettingsRequestSchema = z.object({ highRiskApproval: z.boolean() });
export type UpdateRbacSettingsRequest = z.infer<typeof UpdateRbacSettingsRequestSchema>;

// --------------------------------------------------------------- delegation

export const DELEGATION_KIND_VALUES = ['approvals', 'roles'] as const;
export const DELEGATION_STATUSES = ['upcoming', 'active', 'ended', 'revoked'] as const;

/** A user passes their approvals or roles to another for a date range (09 §2.5). */
export const DelegationSchema = z.object({
  id: Uuid,
  fromUser: z.object({ id: Uuid, fullName: z.string() }),
  toUser: z.object({ id: Uuid, fullName: z.string() }),
  kind: z.enum(DELEGATION_KIND_VALUES),
  /** Only these roles; null = all of the delegator's roles. */
  roles: z.array(z.object({ id: Uuid, key: z.string(), name: LabelSchema })).nullable(),
  startsOn: IsoDate,
  endsOn: IsoDate,
  reason: z.string(),
  status: z.enum(DELEGATION_STATUSES),
  revokedAt: IsoDateTime.nullable(),
});
export type Delegation = z.infer<typeof DelegationSchema>;

export const DelegationsResponseSchema = z.object({ items: z.array(DelegationSchema) });
export type DelegationsResponse = z.infer<typeof DelegationsResponseSchema>;

export const CreateDelegationRequestSchema = z
  .object({
    fromUserId: Uuid,
    toUserId: Uuid,
    kind: z.enum(DELEGATION_KIND_VALUES),
    roleIds: z.array(Uuid).min(1).max(100).nullable(),
    startsOn: IsoDate,
    endsOn: IsoDate,
    reason: z.string().trim().min(1).max(500),
  })
  .refine((v) => v.fromUserId !== v.toUserId, {
    path: ['toUserId'],
    message: 'Choose another person',
  })
  .refine((v) => v.endsOn >= v.startsOn, {
    path: ['endsOn'],
    message: 'The end is before the start',
  });
export type CreateDelegationRequest = z.infer<typeof CreateDelegationRequestSchema>;

// ---------------------------------------------------------- data assignments

export const DATA_ASSIGNMENT_KIND_VALUES = ['project', 'warehouse', 'department'] as const;
export const DataAssignmentKindSchema = z.enum(DATA_ASSIGNMENT_KIND_VALUES);
export type DataAssignmentKind = z.infer<typeof DataAssignmentKindSchema>;

/** Which kinds can be assigned: a kind needs the module that owns its records. */
export const AssignmentKindsResponseSchema = z.object({
  items: z.array(z.object({ kind: DataAssignmentKindSchema, available: z.boolean() })),
});
export type AssignmentKindsResponse = z.infer<typeof AssignmentKindsResponseSchema>;

export const AssignmentTargetsQuerySchema = z.object({
  kind: DataAssignmentKindSchema,
  q: z.string().trim().max(100).optional(),
});
export type AssignmentTargetsQuery = z.infer<typeof AssignmentTargetsQuerySchema>;

export const AssignmentTargetSchema = z.object({
  id: Uuid,
  code: z.string().nullable(),
  name: z.string(),
});
export type AssignmentTarget = z.infer<typeof AssignmentTargetSchema>;

export const AssignmentTargetsResponseSchema = z.object({ items: z.array(AssignmentTargetSchema) });
export type AssignmentTargetsResponse = z.infer<typeof AssignmentTargetsResponseSchema>;

export const UserDataAssignmentsResponseSchema = z.object({
  items: z.array(
    z.object({
      kind: DataAssignmentKindSchema,
      refId: Uuid,
      /** null when the record can't be looked up (module not installed, record gone). */
      target: AssignmentTargetSchema.nullable(),
    }),
  ),
});
export type UserDataAssignmentsResponse = z.infer<typeof UserDataAssignmentsResponseSchema>;

export const SetDataAssignmentsRequestSchema = z.object({
  kind: DataAssignmentKindSchema,
  refIds: z.array(Uuid).max(500),
});
export type SetDataAssignmentsRequest = z.infer<typeof SetDataAssignmentsRequestSchema>;

// --------------------------------------------------------------- audit log (P1-06)

/** Every audit action (09 §6); the `audit_log.action` CHECK is built from this list. */
export const AUDIT_ACTION_VALUES = [
  'create',
  'update',
  'delete',
  'restore',
  'transition',
  'approve',
  'post',
  'reverse',
  'print',
  'export',
  'import',
  'login',
  'login_failed',
  'lockout',
  'logout',
  'password_change',
  'password_reset_requested',
  'password_reset',
  'mfa_enabled',
  'mfa_disabled',
  'mfa_failed',
  'mfa_recovery_used',
  'mfa_recovery_regenerated',
  'session_revoked',
  'view_as',
  'rbac_change',
  'settings_change',
  'package_install',
  'license',
  'job_run',
] as const;
export const AuditActionSchema = z.enum(AUDIT_ACTION_VALUES);
export type AuditActionValue = z.infer<typeof AuditActionSchema>;

export const AUDIT_PAGE_MAX = 200;

/** `?action=a&action=b` or `?action=a,b`. */
const listOf = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) =>
      v === undefined
        ? undefined
        : (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(',')),
    z.array(item).min(1).max(30).optional(),
  );

export const AuditLogQuerySchema = z
  .object({
    /** Default: 30 days ago (keeps queries on a few monthly partitions). */
    from: IsoDateTime.optional(),
    to: IsoDateTime.optional(),
    action: listOf(AuditActionSchema),
    entity: z.string().trim().min(1).max(100).optional(),
    recordId: z.string().trim().min(1).max(100).optional(),
    userId: Uuid.optional(),
    companyId: Uuid.optional(),
    cursor: z.string().max(200).optional(),
    limit: z.coerce.number().int().min(1).max(AUDIT_PAGE_MAX).default(50),
  })
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    path: ['to'],
    message: 'The end is before the start',
  });
export type AuditLogQuery = z.infer<typeof AuditLogQuerySchema>;

export const AuditEntrySchema = z.object({
  id: z.number().int(),
  at: IsoDateTime,
  action: z.string(),
  entity: z.string().nullable(),
  recordId: z.string().nullable(),
  company: z.object({ id: Uuid, name: z.string() }).nullable(),
  user: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
  before: z.unknown(),
  after: z.unknown(),
  /** Changed fields only: `{column: {from, to}}`, custom fields as `cf.<key>` (06 §1.2). */
  diff: z.unknown(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;

/** Cursor pagination (07 §1): `nextCursor` null on the last page. */
export const AuditLogResponseSchema = z.object({
  data: z.array(AuditEntrySchema),
  meta: z.object({ nextCursor: z.string().nullable() }),
});
export type AuditLogResponse = z.infer<typeof AuditLogResponseSchema>;

// ----------------------------------------------------------- scheduled jobs (P1-07)

export const JOB_MODE_VALUES = ['auto', 'manual'] as const;
export const JobModeSchema = z.enum(JOB_MODE_VALUES);

export const JobRunViewSchema = z.object({
  id: Uuid,
  trigger: z.enum(['schedule', 'manual']),
  status: z.enum(['running', 'ok', 'failed', 'skipped_manual']),
  requestedBy: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  startedAt: IsoDateTime,
  finishedAt: IsoDateTime.nullable(),
  result: z.unknown(),
  error: z.string().nullable(),
});
export type JobRunView = z.infer<typeof JobRunViewSchema>;

/** A scheduled job as the platform settings show it: Auto (on schedule) or Manual. */
export const ScheduledJobViewSchema = z.object({
  key: z.string(),
  label: LabelSchema,
  everyMs: z.number().int().positive(),
  mode: JobModeSchema,
  defaultMode: JobModeSchema,
  lastRun: JobRunViewSchema.nullable(),
  /** Next scheduled run (in Manual mode it is skipped when it comes). */
  nextRunAt: IsoDateTime.nullable(),
});
export type ScheduledJobView = z.infer<typeof ScheduledJobViewSchema>;

export const JobsResponseSchema = z.object({ items: z.array(ScheduledJobViewSchema) });
export type JobsResponse = z.infer<typeof JobsResponseSchema>;

export const SetJobModeRequestSchema = z.object({ mode: JobModeSchema });
export type SetJobModeRequest = z.infer<typeof SetJobModeRequestSchema>;

export const RunJobResponseSchema = z.object({ queued: z.boolean(), jobId: z.string() });
export type RunJobResponse = z.infer<typeof RunJobResponseSchema>;

export const JobRunsResponseSchema = z.object({ items: z.array(JobRunViewSchema) });
export type JobRunsResponse = z.infer<typeof JobRunsResponseSchema>;

// ------------------------------------------------------------------ files (P1-08)

export const FILE_SCAN_STATUSES = ['clean', 'infected', 'unscanned', 'error'] as const;

export const FileMetaSchema = z.object({
  id: Uuid,
  name: z.string(),
  mime: z.string(),
  size: z.number().int().positive(),
  sha256: z.string(),
  scanStatus: z.enum(FILE_SCAN_STATUSES),
  uploadedBy: Uuid.nullable(),
  createdAt: IsoDateTime,
});
export type FileMeta = z.infer<typeof FileMetaSchema>;

export const FileResponseSchema = z.object({ file: FileMetaSchema });
export type FileResponse = z.infer<typeof FileResponseSchema>;

export const DispositionSchema = z.enum(['attachment', 'inline']);
export type Disposition = z.infer<typeof DispositionSchema>;

export const FileLinkRequestSchema = z.object({
  /** `inline` shows PDFs and images in the browser; everything else downloads. */
  disposition: z.enum(['attachment', 'inline']).default('attachment'),
});
export type FileLinkRequest = z.infer<typeof FileLinkRequestSchema>;

export const FileLinkResponseSchema = z.object({ url: z.string(), expiresAt: IsoDateTime });
export type FileLinkResponse = z.infer<typeof FileLinkResponseSchema>;

export const AttachmentSchema = z.object({
  id: Uuid,
  entity: z.string(),
  recordId: z.string(),
  file: FileMetaSchema,
  category: z.string().nullable(),
  note: z.string().nullable(),
  /** Document revision (1, 2, …). */
  revision: z.number().int().min(1),
  supersedesId: Uuid.nullable(),
  revisionNote: z.string().nullable(),
  /** Optimistic lock: send it back to detach. */
  version: z.number().int(),
  createdAt: IsoDateTime,
  createdBy: z.object({ id: Uuid, fullName: z.string() }).nullable(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

/** The current revision of each document, with the revisions it replaced (newest first). */
export const AttachmentsResponseSchema = z.object({
  items: z.array(z.object({ current: AttachmentSchema, history: z.array(AttachmentSchema) })),
});
export type AttachmentsResponse = z.infer<typeof AttachmentsResponseSchema>;

export const AttachRequestSchema = z
  .object({
    fileId: Uuid,
    category: z.string().trim().min(1).max(60).optional(),
    note: z.string().trim().max(500).optional(),
    /** Make this a new revision of that attachment (same record). */
    supersedesId: Uuid.optional(),
    revisionNote: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.revisionNote === undefined || v.supersedesId !== undefined, {
    path: ['revisionNote'],
    message: 'A revision note belongs to a new revision',
  });
export type AttachRequest = z.infer<typeof AttachRequestSchema>;
