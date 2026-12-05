// Control Plane schema (docs/04 §2), its own database (`nexus_control`) and migrations. The
// vendor is the only tenant, so tables have no tenant_id / RLS; the app role (`nexus_app`) has
// data privileges but no DDL, and can't change or delete audit rows (migration 0001).
// P3-01: vendor users, their sessions and recovery codes, the audit log. The client, instance,
// catalog, subscription and license tables come with P3-02 onwards.
import { newId } from '@nexus/db';
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  index,
  inet,
  integer,
  jsonb,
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
