// Control Plane schema (docs/04 §2), its own database (`nexus_control`) and migrations. The
// vendor is the only tenant, so tables have no tenant_id / RLS; the app role (`nexus_app`) has
// data privileges but no DDL, and can't change or delete audit rows (migration 0001).
// P3-01: vendor users, sessions, recovery codes, the audit log. P3-02: clients, instances, catalog
// prices, subscriptions. P3-04: licenses, activations, heartbeats, alerts. P3-14: releases,
// monitoring runs.
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  customType,
  date,
  index,
  inet,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });

export const vendorUsers = pgTable(
  'vendor_users',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    /** owner | admin | consultant | support | finance — a bundle of permission keys. */
    role: text('role').notNull(),
    /** active | disabled */
    status: text('status').notNull().default('active'),
    locale: text('locale').notNull().default('en'),
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    /** MFA is mandatory (04 §7): false only until the first sign-in sets it up. */
    mfaEnabled: boolean('mfa_enabled').notNull().default(false),
    /** TOTP secret sealed with CP_AUTH_SECRET_KEY, the user id as AAD. */
    mfaSecretEnc: text('mfa_secret_enc'),
    /** Last accepted TOTP step: a code is accepted once. */
    mfaLastStep: bigint('mfa_last_step', { mode: 'number' }),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: tz('locked_until'),
    lastLoginAt: tz('last_login_at'),
    createdAt: tz('created_at').notNull().defaultNow(),
    createdBy: uuid('created_by'),
    updatedAt: tz('updated_at').notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    version: integer('version').notNull().default(1),
    deletedAt: tz('deleted_at'),
  },
  (t) => [
    uniqueIndex('vendor_users_email_key')
      .on(sql`lower(${t.email})`)
      .where(sql`${t.deletedAt} is null`),
  ],
);

export const vendorSessions = pgTable(
  'vendor_sessions',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    userId: uuid('user_id')
      .notNull()
      .references(() => vendorUsers.id),
    /** SHA-256 of the cookie token (a leaked table can't be replayed). */
    tokenHash: text('token_hash').notNull(),
    csrfTokenHash: text('csrf_token_hash').notNull(),
    /** full | mfa (code due) | enroll (MFA set-up due) */
    stage: text('stage').notNull(),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    createdAt: tz('created_at').notNull(),
    lastSeenAt: tz('last_seen_at').notNull(),
    expiresAt: tz('expires_at').notNull(),
    revokedAt: tz('revoked_at'),
    revokedReason: text('revoked_reason'),
  },
  (t) => [
    uniqueIndex('vendor_sessions_token_key').on(t.tokenHash),
    index('vendor_sessions_user_idx').on(t.userId),
  ],
);

export const vendorRecoveryCodes = pgTable(
  'vendor_recovery_codes',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    userId: uuid('user_id')
      .notNull()
      .references(() => vendorUsers.id),
    /** Keyed HMAC of the code (shown once, never stored in clear). */
    codeHash: text('code_hash').notNull(),
    createdAt: tz('created_at').notNull(),
    usedAt: tz('used_at'),
  },
  (t) => [index('vendor_recovery_codes_user_idx').on(t.userId)],
);

/** Append-only (04 §7: full audit of license and publish actions; sign-ins from P3-01). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    entity: text('entity'),
    entityId: text('entity_id'),
    before: jsonb('before').$type<Record<string, unknown>>(),
    after: jsonb('after').$type<Record<string, unknown>>(),
    at: tz('at').notNull().defaultNow(),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    requestId: text('request_id'),
  },
  (t) => [
    index('audit_log_actor_idx').on(t.actorId, t.at),
    index('audit_log_entity_idx').on(t.entity, t.entityId),
  ],
);

// ------------------------------------------------------------------ P3-02 / P3-02b

const audited = () => ({
  createdAt: tz('created_at').notNull().defaultNow(),
  createdBy: uuid('created_by'),
  updatedAt: tz('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
  deletedAt: tz('deleted_at'),
});

export const clients = pgTable(
  'clients',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    code: text('code').notNull(),
    name: text('name').notNull(),
    legalName: text('legal_name'),
    country: text('country').notNull().default('BD'),
    bin: text('bin'),
    tin: text('tin'),
    tradeLicense: text('trade_license'),
    address: text('address'),
    contacts: jsonb('contacts')
      .$type<{ name: string; role?: string; email?: string; phone?: string }[]>()
      .notNull()
      .default([]),
    salesOwner: text('sales_owner'),
    notes: text('notes'),
    contractStart: date('contract_start'),
    contractEnd: date('contract_end'),
    /** active | suspended | churned */
    status: text('status').notNull().default('active'),
    ...audited(),
  },
  (t) => [
    uniqueIndex('clients_code_key')
      .on(t.code)
      .where(sql`${t.deletedAt} is null`),
    index('clients_name_idx').on(t.name),
  ],
);

export const instances = pgTable(
  'instances',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    name: text('name').notNull(),
    /** vps | saas */
    kind: text('kind').notNull(),
    /** prod | staging | training */
    env: text('env').notNull().default('prod'),
    domain: text('domain'),
    runtimeVersion: text('runtime_version'),
    packageVersion: integer('package_version'),
    channel: text('channel').notNull().default('stable'),
    /** pending | active | suspended | retired */
    status: text('status').notNull().default('pending'),
    /** Bound at activation (05 §3.2/§4). */
    installId: text('install_id'),
    fingerprintHash: text('fingerprint_hash'),
    agentPublicKey: text('agent_public_key'),
    lastHeartbeatAt: tz('last_heartbeat_at'),
    ...audited(),
  },
  (t) => [index('instances_client_idx').on(t.clientId)],
);

/** Vendor prices and availability per module/feature key (the tree itself comes from manifests). */
export const catalogPrices = pgTable('catalog_prices', {
  key: text('key').primaryKey(),
  priceMonthly: numeric('price_monthly', { precision: 18, scale: 2 }),
  active: boolean('active').notNull().default(true),
  updatedAt: tz('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
});

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id),
    /** starter | standard | enterprise | custom */
    plan: text('plan').notNull(),
    startsOn: date('starts_on').notNull(),
    endsOn: date('ends_on').notNull(),
    maxUsers: integer('max_users').notNull(),
    maxCompanies: integer('max_companies').notNull(),
    maxBranches: integer('max_branches').notNull(),
    /** Modules, features, trimmed items, deselected-with-data modes (04 §3.3) → the license. */
    selection: jsonb('selection')
      .$type<{
        modules: string[];
        features: string[];
        disabledItems: string[];
        disabledFeatureData: Record<string, 'readonly' | 'hidden'>;
      }>()
      .notNull(),
    amount: numeric('amount', { precision: 18, scale: 2 }).notNull(),
    catalogTotal: numeric('catalog_total', { precision: 18, scale: 2 }).notNull(),
    currency: text('currency').notNull().default('BDT'),
    /** draft | active | expired | cancelled */
    status: text('status').notNull().default('draft'),
    notes: text('notes'),
    ...audited(),
  },
  (t) => [index('subscriptions_client_idx').on(t.clientId)],
);

// ------------------------------------------------------------------ P3-04 licensing

export const licenses = pgTable(
  'licenses',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    lid: text('lid').notNull(),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id),
    subscriptionId: uuid('subscription_id')
      .notNull()
      .references(() => subscriptions.id),
    kid: text('kid').notNull(),
    /** issued (not activated) | active | superseded | revoked */
    status: text('status').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    /** The signed license (compact JWS). */
    token: text('token').notNull(),
    /** SHA-256 of the activation key (shown once at issue). */
    activationKeyHash: text('activation_key_hash').notNull(),
    issuedAt: tz('issued_at').notNull(),
    expiresAt: tz('expires_at').notNull(),
    activatedAt: tz('activated_at'),
    installId: text('install_id'),
    fingerprint: text('fingerprint'),
    agentPublicKey: text('agent_public_key'),
    /** Vendor approved a re-activation from a new fingerprint (05 §3.2 tolerance). */
    reactivationAllowed: boolean('reactivation_allowed').notNull().default(false),
    revokedAt: tz('revoked_at'),
    revokeReason: text('revoke_reason'),
    supersededBy: uuid('superseded_by'),
    createdBy: uuid('created_by'),
  },
  (t) => [
    uniqueIndex('licenses_lid_key').on(t.lid),
    uniqueIndex('licenses_activation_key').on(t.activationKeyHash),
    index('licenses_instance_idx').on(t.instanceId, t.issuedAt),
  ],
);

export const licenseActivations = pgTable(
  'license_activations',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    licenseId: uuid('license_id').references(() => licenses.id),
    fingerprint: text('fingerprint').notNull(),
    installId: text('install_id').notNull(),
    domain: text('domain'),
    ip: inet('ip'),
    /** activated | reactivated | refused_mismatch | refused_revoked | refused_key */
    result: text('result').notNull(),
    at: tz('at').notNull(),
  },
  (t) => [index('license_activations_license_idx').on(t.licenseId, t.at)],
);

/**
 * Update attempts reported by an instance's agent (docs/10 §5, P9-06): one row per attempt, from
 * the version it ran to the one it tried; rolled back attempts carry the error.
 */
export const instanceUpdates = pgTable(
  'instance_updates',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id),
    licenseId: uuid('license_id').references(() => licenses.id),
    fromVersion: text('from_version'),
    toVersion: text('to_version').notNull(),
    /** applied | rolled_back | failed */
    status: text('status').notNull(),
    error: text('error'),
    backupId: text('backup_id'),
    ip: inet('ip'),
    at: tz('at').notNull(),
  },
  (t) => [index('instance_updates_instance_idx').on(t.instanceId, t.at)],
);

export const heartbeats = pgTable(
  'heartbeats',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id),
    licenseId: uuid('license_id')
      .notNull()
      .references(() => licenses.id),
    at: tz('at').notNull(),
    version: text('version').notNull(),
    packageVersion: integer('package_version'),
    activeUsers: integer('active_users').notNull(),
    namedUsers: integer('named_users').notNull(),
    companies: integer('companies').notNull(),
    dbSizeMb: integer('db_size_mb'),
    diskFreeMb: integer('disk_free_mb'),
    diskTotalMb: integer('disk_total_mb'),
    errors24h: integer('errors_24h'),
    backupOk: boolean('backup_ok'),
    backupAt: tz('backup_at'),
    fingerprint: text('fingerprint').notNull(),
    installId: text('install_id').notNull(),
    ip: inet('ip'),
    signatureOk: boolean('signature_ok').notNull(),
    /** The answer: ok | renewed | revoked | reactivate */
    status: text('status').notNull(),
    nonce: text('nonce').notNull(),
  },
  (t) => [
    uniqueIndex('heartbeats_nonce_key').on(t.licenseId, t.nonce),
    index('heartbeats_instance_idx').on(t.instanceId, t.at),
  ],
);

export const licenseAlerts = pgTable(
  'license_alerts',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    instanceId: uuid('instance_id').references(() => instances.id),
    licenseId: uuid('license_id').references(() => licenses.id),
    /**
     * License: duplicate_fingerprint | fingerprint_mismatch | revoked_license_used | bad_signature |
     * replay | over_user_limit | integrity_failed (P9-02) | update_failed (P9-06). Monitoring rules (P3-14): heartbeat_missing |
     * heartbeat_missing_long | version_drift | disk_low | backup_failed.
     */
    kind: text('kind').notNull(),
    /** info | warning | critical */
    severity: text('severity').notNull().default('warning'),
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: tz('created_at').notNull(),
    resolvedAt: tz('resolved_at'),
    resolvedBy: uuid('resolved_by'),
  },
  (t) => [
    index('license_alerts_open_idx').on(t.resolvedAt, t.createdAt),
    // One open alert per rule and instance: re-evaluating never stacks duplicates.
    uniqueIndex('license_alerts_open_rule_key')
      .on(t.instanceId, t.kind)
      .where(
        sql`${t.resolvedAt} is null and ${t.kind} in ('heartbeat_missing','heartbeat_missing_long','version_drift','disk_low','backup_failed','over_user_limit','integrity_failed','update_failed')`,
      ),
  ],
);

// ------------------------------------------------------------------ P3-07 / P3-12 Studio

/** The working overlay of an instance (04 §3): nothing reaches the client until published. */
export const configDrafts = pgTable('config_drafts', {
  instanceId: uuid('instance_id')
    .primaryKey()
    .references(() => instances.id),
  /** Overlay operations (03 §13), in order. */
  operations: jsonb('operations').$type<unknown[]>().notNull().default([]),
  updatedAt: tz('updated_at').notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
  version: integer('version').notNull().default(1),
});

/** Published, signed packages (04 §4); rollback republishes an old one as a new version. */
export const configPackages = pgTable(
  'config_packages',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id),
    version: integer('version').notNull(),
    overlay: jsonb('overlay').$type<Record<string, unknown>>().notNull(),
    hash: text('hash').notNull(),
    /** The signed package (compact JWS, package key). */
    token: text('token').notNull(),
    kid: text('kid').notNull(),
    requiresRuntime: text('requires_runtime').notNull(),
    notes: text('notes'),
    /** published | applied | failed */
    status: text('status').notNull().default('published'),
    /** Set when this version is a rollback to an older one. */
    rollbackOf: integer('rollback_of'),
    report: jsonb('report').$type<Record<string, unknown>>(),
    publishedBy: uuid('published_by'),
    publishedAt: tz('published_at').notNull(),
    appliedAt: tz('applied_at'),
  },
  (t) => [uniqueIndex('config_packages_version_key').on(t.instanceId, t.version)],
);

/** Reusable starting configurations (04 §1, §3.4): overlay operations merged into a draft. */
export const starterTemplates = pgTable(
  'starter_templates',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    operations: jsonb('operations').$type<unknown[]>().notNull(),
    ...audited(),
  },
  (t) => [
    uniqueIndex('starter_templates_key')
      .on(t.key)
      .where(sql`${t.deletedAt} is null`),
  ],
);

// ------------------------------------------------------------------ P3-14 releases & monitoring

/**
 * Runtime releases (04 §5). Each keeps a SNAPSHOT of the module manifests it ships — the base
 * metadata Studio validates drafts against for instances on that version (04 §3.2) — and, once
 * published, a release manifest signed with the release key.
 */
export const releases = pgTable(
  'releases',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    /** Semver of the runtime (`1.4.0`). */
    releaseVersion: text('release_version').notNull(),
    /** stable | beta */
    channel: text('channel').notNull().default('stable'),
    changelog: text('changelog').notNull(),
    imageDigests: jsonb('image_digests').$type<Record<string, string>>().notNull().default({}),
    minDbVersion: text('min_db_version'),
    manifests: jsonb('manifests').$type<unknown[]>().notNull(),
    manifestHash: text('manifest_hash').notNull(),
    /** draft | published | yanked */
    status: text('status').notNull().default('draft'),
    token: text('token'),
    kid: text('kid'),
    releasedAt: tz('released_at'),
    yankedReason: text('yanked_reason'),
    ...audited(),
  },
  (t) => [uniqueIndex('releases_version_key').on(t.releaseVersion)],
);

/** Runs of the monitoring rules (04 §6): when they last ran and what changed. */
export const monitoringRuns = pgTable('monitoring_runs', {
  id: uuid('id').primaryKey().$defaultFn(newId),
  at: tz('at').notNull(),
  opened: integer('opened').notNull(),
  resolved: integer('resolved').notNull(),
});

/**
 * Private registry pull / push tokens (docs/05 §1, 10 §4; P9-04). An instance token lets one
 * client install pull the release images (revoked when the client stops paying or leaks it); a
 * publisher token lets the release pipeline push. Only the SHA-256 of the token is kept.
 */
export const registryTokens = pgTable(
  'registry_tokens',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    /** instance | publisher */
    kind: text('kind').notNull(),
    instanceId: uuid('instance_id').references(() => instances.id),
    label: text('label').notNull(),
    tokenHash: text('token_hash').notNull(),
    /** The first characters, to tell tokens apart in lists. */
    prefix: text('prefix').notNull(),
    lastUsedAt: tz('last_used_at'),
    revokedAt: tz('revoked_at'),
    revokedBy: uuid('revoked_by'),
    revokeReason: text('revoke_reason'),
    ...audited(),
  },
  (t) => [
    uniqueIndex('registry_tokens_hash_key').on(t.tokenHash),
    index('registry_tokens_instance_idx').on(t.instanceId),
  ],
);

/** Raw bytes (a feedback screenshot, at most 700 KiB like the runtime's own limit). */
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => 'bytea' });

/**
 * Feedback the users of a client installation sent from the app (P9-13, 14 §14), forwarded by
 * its agent. `remote_id` is the runtime's row id: forwarding again (a lost answer) changes
 * nothing. Support works through them in the console (`cp.support.*`).
 */
export const supportFeedback = pgTable(
  'support_feedback',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    instanceId: uuid('instance_id')
      .notNull()
      .references(() => instances.id),
    remoteId: uuid('remote_id').notNull(),
    /** problem | idea | question */
    kind: text('kind').notNull(),
    message: text('message').notNull(),
    page: text('page').notNull(),
    locale: text('locale').notNull(),
    runtimeVersion: text('runtime_version').notNull(),
    /** The sender as the client's installation names them (full name, username). */
    userName: text('user_name').notNull(),
    username: text('username'),
    screenshot: bytea('screenshot'),
    screenshotMime: text('screenshot_mime'),
    /** When the user sent it (the runtime's clock). */
    sentAt: tz('sent_at').notNull(),
    receivedAt: tz('received_at').notNull().defaultNow(),
    /** new | read | done */
    status: text('status').notNull().default('new'),
    statusBy: uuid('status_by'),
    statusAt: tz('status_at'),
  },
  (t) => [
    uniqueIndex('support_feedback_remote_key').on(t.instanceId, t.remoteId),
    index('support_feedback_status_idx').on(t.status, t.receivedAt),
  ],
);
