// Core platform tables (docs/06-DATABASE-SCHEMA.md §2): tenants and companies (P0-04);
// branches, users and the identity part of RBAC — roles, user_roles, user_company_access
// (P1-01). Role permissions, overrides and the permission catalog follow with P1-04.
import { AUDIT_ACTION_VALUES } from '@nexus/contracts';
import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';

/** One customer organization. V1: exactly one per instance (docs/02 §5). */
export const tenants = pgTable(
  'tenants',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    code: text('code').notNull().unique(),
    name: text('name').notNull(),
    status: text('status').notNull().default('active'),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('tenants_status_check', sql`${t.status} in ('active', 'suspended')`),
    // A tenant row is visible only to itself.
    tenantIsolation('id'),
  ],
).enableRLS();

/** How `{FY}` prints in document numbers (03 §10): long 2026-27, full 2026-2027, compact 2627,
 * fy_end FY27, start 2026. */
export const FISCAL_YEAR_LABELS = ['long', 'full', 'compact', 'fy_end', 'start'] as const;
export type FiscalYearLabel = (typeof FISCAL_YEAR_LABELS)[number];

/** What a company row keeps books for (accounting.md §1.1, P5b-01). */
export const COMPANY_KINDS = ['company', 'fund'] as const;
export type CompanyKind = (typeof COMPANY_KINDS)[number];

/**
 * A legal entity inside a tenant — or a **fund book** (`kind = 'fund'`): books that hold money
 * on behalf of others (a group project's joint account), owned by `parent_company_id`, never
 * consolidated into it, closed (`closed_at`) when the project closes.
 */
export const companies = pgTable(
  'companies',
  {
    ...standardColumns(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    legalName: text('legal_name'),
    bin: text('bin'),
    tin: text('tin'),
    tradeLicense: text('trade_license'),
    address: jsonb('address').$type<Record<string, unknown>>(),
    baseCurrency: char('base_currency', { length: 3 }).notNull().default('BDT'),
    /** Month the fiscal year starts (BD default: July). */
    fiscalYearStart: smallint('fiscal_year_start').notNull().default(7),
    fiscalYearLabel: text('fiscal_year_label').$type<FiscalYearLabel>().notNull().default('long'),
    logoFileId: uuid('logo_file_id'),
    letterheadFileId: uuid('letterhead_file_id'),
    active: boolean('active').notNull().default(true),
    kind: text('kind').$type<CompanyKind>().notNull().default('company'),
    /** The company that runs a fund book (null for kind `company`). */
    parentCompanyId: uuid('parent_company_id').references((): AnyPgColumn => companies.id, {
      onDelete: 'restrict',
    }),
    /** The project a fund book holds money for (soft reference to the module's projects). */
    projectId: uuid('project_id'),
    /** A closed book takes no new postings. */
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'companies_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    check('companies_kind_check', sql`${t.kind} in ('company', 'fund')`),
    // A fund book always has an owner; a company never does.
    check(
      'companies_fund_parent_check',
      sql`(${t.kind} = 'fund') = (${t.parentCompanyId} is not null)`,
    ),
    uniqueIndex('companies_fund_project_uq')
      .on(t.projectId)
      .where(sql`${t.projectId} is not null and ${t.deletedAt} is null`),
    index('companies_tenant_id_idx').on(t.tenantId),
    uniqueIndex('companies_tenant_code_uq')
      .on(t.tenantId, t.code)
      .where(sql`${t.deletedAt} is null`),
    check('companies_fiscal_year_start_check', sql`${t.fiscalYearStart} between 1 and 12`),
    check(
      'companies_fiscal_year_label_check',
      sql`${t.fiscalYearLabel} in ('long', 'full', 'compact', 'fy_end', 'start')`,
    ),
    check('companies_base_currency_check', sql`${t.baseCurrency} ~ '^[A-Z]{3}$'`),
    tenantIsolation(),
  ],
).enableRLS();

/** A branch / office of a company (06 §2). */
export const branches = pgTable(
  'branches',
  {
    ...standardColumns({ companyScoped: true }),
    code: text('code').notNull(),
    name: text('name').notNull(),
    address: jsonb('address').$type<Record<string, unknown>>(),
    active: boolean('active').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'branches_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'branches_company_id_fk',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    index('branches_tenant_id_idx').on(t.tenantId),
    index('branches_company_id_idx').on(t.companyId),
    uniqueIndex('branches_company_code_uq')
      .on(t.companyId, t.code)
      .where(sql`${t.deletedAt} is null`),
    tenantIsolation(),
  ],
).enableRLS();

export const USER_STATUSES = ['active', 'inactive', 'locked'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];
export const USER_KINDS = ['staff', 'member'] as const;
export type UserKind = (typeof USER_KINDS)[number];

/** People who sign in (06 §2, 09 §1). Usernames and e-mails are unique per tenant, ignoring case. */
export const users = pgTable(
  'users',
  {
    ...standardColumns(),
    /** Lower-case login name: letters, digits and . _ - (3–64). */
    username: text('username').notNull(),
    email: text('email'),
    phone: text('phone'),
    fullName: text('full_name').notNull(),
    /** argon2id PHC string (`@nexus/core-auth` hashPassword). Never selected by default APIs. */
    passwordHash: text('password_hash').notNull(),
    locale: text('locale').notNull().default('en'),
    tz: text('tz').notNull().default('Asia/Dhaka'),
    status: text('status').$type<UserStatus>().notNull().default('active'),
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    /** TOTP secret, encrypted at rest (P1-03). */
    mfaSecretEnc: text('mfa_secret_enc'),
    /** Last TOTP step accepted: a code can't be used twice (P1-03). */
    mfaLastStep: bigint('mfa_last_step', { mode: 'number' }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** Soft reference to hr_employees (optional module → no FK, 06 §1). */
    employeeId: uuid('employee_id'),
    /** Drives the `team` data scope (09 §2.3). */
    managerUserId: uuid('manager_user_id').references((): AnyPgColumn => users.id, {
      onDelete: 'restrict',
    }),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    /** Consecutive failed logins; reset on success (09 §1 lockout). */
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    /** Temporary lockout after too many failures. `status = 'locked'` is the admin lock. */
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    passwordChangedAt: timestamp('password_changed_at', { withTimezone: true }),
    /**
     * `staff` (office users) or `member` (group-housing members in the portal, 09 §1.1): a member
     * holds only portal permissions (scope `self`) and reaches only /auth and /portal routes.
     */
    kind: text('kind').$type<UserKind>().notNull().default('staff'),
    /** The member's party (scope `self` filters by it); required for members. */
    partyId: uuid('party_id'),
  },
  (t) => [
    foreignKey({
      name: 'users_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('users_tenant_id_idx').on(t.tenantId),
    index('users_manager_user_id_idx').on(t.managerUserId),
    index('users_employee_id_idx').on(t.employeeId),
    uniqueIndex('users_tenant_username_uq')
      .on(t.tenantId, sql`lower(${t.username})`)
      .where(sql`${t.deletedAt} is null`),
    uniqueIndex('users_tenant_email_uq')
      .on(t.tenantId, sql`lower(${t.email})`)
      .where(sql`${t.deletedAt} is null and ${t.email} is not null`),
    check('users_username_check', sql`${t.username} ~ '^[a-z0-9._-]{3,64}$'`),
    check('users_status_check', sql`${t.status} in ('active', 'inactive', 'locked')`),
    check('users_locale_check', sql`${t.locale} in ('en', 'bn')`),
    check('users_manager_not_self_check', sql`${t.managerUserId} <> ${t.id}`),
    check('users_failed_login_count_check', sql`${t.failedLoginCount} >= 0`),
    check('users_kind_check', sql`${t.kind} in ('staff', 'member')`),
    check('users_member_party_check', sql`${t.kind} <> 'member' or ${t.partyId} is not null`),
    index('users_party_id_idx').on(t.partyId),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * Roles are bundles of permission keys (09 §2); code never checks a role's key or name.
 * `is_super_admin` roles bypass permission checks and can only be system roles.
 */
export const roles = pgTable(
  'roles',
  {
    ...standardColumns(),
    key: text('key').notNull(),
    /** I18nText: { en, bn? } */
    name: jsonb('name').$type<{ en: string; bn?: string | undefined }>().notNull(),
    description: text('description'),
    isSystem: boolean('is_system').notNull().default(false),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    /** Vendor role template this role started from (04 §3.1 #13). */
    templateKey: text('template_key'),
    templateVersion: text('template_version'),
    /** The client admin changed it: package updates never overwrite it. */
    clientModified: boolean('client_modified').notNull().default(false),
    active: boolean('active').notNull().default(true),
    /** Holders must use MFA (09 §1). Stored now; enforced with the RBAC engine (P1-04). */
    requireMfa: boolean('require_mfa').notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'roles_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('roles_tenant_id_idx').on(t.tenantId),
    uniqueIndex('roles_tenant_key_uq')
      .on(t.tenantId, t.key)
      .where(sql`${t.deletedAt} is null`),
    check('roles_key_check', sql`${t.key} ~ '^[a-z][a-z0-9_]{1,63}$'`),
    check('roles_super_admin_is_system_check', sql`not ${t.isSuperAdmin} or ${t.isSystem}`),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * Columns of link tables (assignments): tenant for RLS and who/when, but no soft delete,
 * version or custom fields — an assignment is removed outright (and audited, P1-04).
 */
export const linkColumns = () => ({
  id: uuid('id').primaryKey().$defaultFn(newId),
  tenantId: uuid('tenant_id').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
});

/** Role assignments; `company_id` null = in every company the user can access (06 §2). */
export const userRoles = pgTable(
  'user_roles',
  {
    ...linkColumns(),
    userId: uuid('user_id').notNull(),
    roleId: uuid('role_id').notNull(),
    companyId: uuid('company_id'),
  },
  (t) => [
    foreignKey({
      name: 'user_roles_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_roles_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_roles_role_id_fk',
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_roles_company_id_fk',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    index('user_roles_tenant_id_idx').on(t.tenantId),
    index('user_roles_role_id_idx').on(t.roleId),
    index('user_roles_company_id_idx').on(t.companyId),
    // One assignment per (user, role, company); "all companies" (null) counts as a value.
    unique('user_roles_user_role_company_uq')
      .on(t.userId, t.roleId, t.companyId)
      .nullsNotDistinct(),
    tenantIsolation(),
  ],
).enableRLS();

/** Which companies (and optionally which branches) a user may work in (06 §2). */
export const userCompanyAccess = pgTable(
  'user_company_access',
  {
    ...linkColumns(),
    userId: uuid('user_id').notNull(),
    companyId: uuid('company_id').notNull(),
    /** null = all branches of the company. */
    branchIds: uuid('branch_ids').array(),
    /** The company a new session/tab starts in. */
    isDefault: boolean('is_default').notNull().default(false),
  },
  (t) => [
    foreignKey({
      name: 'user_company_access_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_company_access_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_company_access_company_id_fk',
      columns: [t.companyId],
      foreignColumns: [companies.id],
    }).onDelete('restrict'),
    index('user_company_access_tenant_id_idx').on(t.tenantId),
    index('user_company_access_company_id_idx').on(t.companyId),
    unique('user_company_access_user_company_uq').on(t.userId, t.companyId),
    uniqueIndex('user_company_access_one_default_uq')
      .on(t.userId)
      .where(sql`${t.isDefault}`),
    tenantIsolation(),
  ],
).enableRLS();

export const SESSION_STAGES = ['mfa', 'full'] as const;
export type SessionStage = (typeof SESSION_STAGES)[number];
export const SESSION_REVOKE_REASONS = [
  'logout',
  'expired',
  'password_change',
  'admin',
  'user_disabled',
  'mfa_failed',
  'mfa_change',
  'password_reset',
  /** A pending MFA session replaced by the signed-in one. */
  'superseded',
] as const;
export type SessionRevokeReason = (typeof SESSION_REVOKE_REASONS)[number];

/**
 * Server-side sessions (09 §1). The browser holds an opaque token in an HttpOnly cookie;
 * only its SHA-256 is stored, so a leaked table can't be replayed. The CSRF token of the
 * session is stored the same way (synchronizer token, 07 §1).
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    csrfTokenHash: text('csrf_token_hash').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Last request (updated at most once a minute) — drives the idle timeout. */
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute end (created + 12 h by default), regardless of activity. */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokedReason: text('revoked_reason'),
    /**
     * `mfa`: the password was right but the second factor is still due — the session may
     * only verify the code or sign out, and lasts 5 minutes (P1-03). `full`: signed in.
     */
    stage: text('stage').$type<SessionStage>().notNull().default('full'),
    /**
     * "View as user" (09 §2.6 #8, P1-04c): while set and not expired, the session reads as
     * this user (read-only); the session's own user stays the one accountable in the audit log.
     */
    viewAsUserId: uuid('view_as_user_id'),
    viewAsStartedAt: timestamp('view_as_started_at', { withTimezone: true }),
    viewAsExpiresAt: timestamp('view_as_expires_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'sessions_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'sessions_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'sessions_view_as_user_id_fk',
      columns: [t.viewAsUserId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    check(
      'sessions_view_as_check',
      sql`(${t.viewAsUserId} is null) = (${t.viewAsExpiresAt} is null) and ${t.viewAsUserId} is distinct from ${t.userId}`,
    ),
    uniqueIndex('sessions_token_hash_uq').on(t.tokenHash),
    index('sessions_tenant_id_idx').on(t.tenantId),
    index('sessions_active_user_idx')
      .on(t.userId)
      .where(sql`${t.revokedAt} is null`),
    check(
      'sessions_revoked_reason_check',
      sql`${t.revokedReason} is null or ${t.revokedReason} in (${sql.raw(SESSION_REVOKE_REASONS.map((r) => `'${r}'`).join(', '))})`,
    ),
    check('sessions_stage_check', sql`${t.stage} in ('mfa', 'full')`),
    tenantIsolation(),
  ],
).enableRLS();

/** One list, shared with the API contracts (`AUDIT_ACTION_VALUES`). */
export const AUDIT_ACTIONS = AUDIT_ACTION_VALUES;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/**
 * Append-only audit trail (06 §2, 09 §6). The app role may INSERT and SELECT only; a
 * trigger rejects UPDATE/DELETE even for owners (migrations 0004, 0009). Partitioned by month
 * of `at` (P1-06, migration 0009 — drizzle-kit can't express partitioning, so the DDL is
 * hand-written there): `audit_log_yYYYYmMM` partitions kept ahead by
 * `audit_log_ensure_partitions()` and a default partition as a safety net.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    /**
     * From the `audit_log_seq` sequence: partitioned tables can't have identity columns in
     * PostgreSQL 16. Unique with `at` (the partition key), PK `(id, at)`.
     */
    id: bigint('id', { mode: 'number' })
      .notNull()
      .default(sql`nextval('audit_log_seq')`),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    /** Actor (null for system actions or a login attempt for an unknown name). */
    userId: uuid('user_id'),
    action: text('action').$type<AuditAction>().notNull(),
    entity: text('entity'),
    recordId: text('record_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    diff: jsonb('diff'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'audit_log_id_at_pk', columns: [t.id, t.at] }),
    index('audit_log_tenant_at_idx').on(t.tenantId, t.at),
    index('audit_log_record_idx').on(t.entity, t.recordId),
    index('audit_log_user_idx').on(t.userId),
    check(
      'audit_log_action_check',
      sql.raw(`action in (${AUDIT_ACTIONS.map((a) => `'${a}'`).join(', ')})`),
    ),
    tenantIsolation(),
  ],
).enableRLS();

/** MFA recovery codes (09 §1): one-time, stored as keyed HMAC; replaced as a set. */
export const userRecoveryCodes = pgTable(
  'user_recovery_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    codeHash: text('code_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'user_recovery_codes_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_recovery_codes_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('user_recovery_codes_tenant_id_idx').on(t.tenantId),
    uniqueIndex('user_recovery_codes_user_code_uq').on(t.userId, t.codeHash),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * Password-reset codes sent by e-mail (09 §1): 6 digits, 10 minutes, single use, at most
 * 5 wrong attempts. Stored as keyed HMAC so a leaked table can't be brute-forced offline.
 */
export const passwordResetCodes = pgTable(
  'password_reset_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    codeHash: text('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** Set when used, or when a newer code replaced it. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'password_reset_codes_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'password_reset_codes_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('password_reset_codes_tenant_id_idx').on(t.tenantId),
    index('password_reset_codes_open_user_idx')
      .on(t.userId)
      .where(sql`${t.usedAt} is null`),
    check('password_reset_codes_attempts_check', sql`${t.attempts} >= 0`),
    tenantIsolation(),
  ],
).enableRLS();

/**
 * Portal invitations (P5b-12, 09 §1.1): a single-use link token (stored as a keyed hash) that
 * lets an invited member set their first password. A newer invitation replaces older ones.
 */
export const userInvitations = pgTable(
  'user_invitations',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** Set when used, or when a newer invitation replaced it. */
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    createdBy: uuid('created_by'),
  },
  (t) => [
    foreignKey({
      name: 'user_invitations_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'user_invitations_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('restrict'),
    index('user_invitations_tenant_id_idx').on(t.tenantId),
    uniqueIndex('user_invitations_token_uq').on(t.tokenHash),
    index('user_invitations_open_user_idx')
      .on(t.userId)
      .where(sql`${t.usedAt} is null`),
    tenantIsolation(),
  ],
).enableRLS();
