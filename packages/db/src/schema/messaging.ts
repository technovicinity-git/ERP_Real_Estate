// Notifications, messages and the client's providers (docs/06 communication, 08 core-admin
// Integrations, P1-10).
//
// `notifications`: in-app notices per user (the bell). Title and body are I18nText (both
// languages written at creation), so a language switch needs no re-render.
//
// `message_log`: every e-mail/SMS the system sends — queued in the caller's transaction, delivered
// by the worker; status, attempts, the provider used and its reference, the last error.
//
// `integration_providers`: the client's own e-mail (SMTP) and SMS (HTTP gateway) providers, set
// up in platform settings. Secrets are sealed (AES-256-GCM, `secrets_enc`), never in `config`.
// Several per channel, tried in `priority` order (failover).
//
// `message_templates`: the client's wording of a module's template, per channel and language;
// no row = the module's default.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';
import { tenants, users } from './core.js';

export const MESSAGE_CHANNELS = ['email', 'sms'] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];
export const TEMPLATE_CHANNELS = ['email', 'sms', 'in_app'] as const;
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number];
export const MESSAGE_STATUSES = ['queued', 'sending', 'sent', 'failed'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];
export const PROVIDER_KINDS = ['smtp', 'http'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];

type LocalText = { en: string; bn?: string };

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    userId: uuid('user_id').notNull(),
    /** What it is about, e.g. `core.access_change_decided`. */
    kind: text('kind').notNull(),
    title: jsonb('title').$type<LocalText>().notNull(),
    body: jsonb('body').$type<LocalText>().notNull(),
    /** Deep link into the app (relative path), or null. */
    link: text('link'),
    entity: text('entity'),
    recordId: text('record_id'),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: 'notifications_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'notifications_user_id_fk',
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete('cascade'),
    index('notifications_tenant_id_idx').on(t.tenantId),
    index('notifications_user_idx').on(t.userId, t.readAt, t.createdAt.desc()),
    check('notifications_link_check', sql`${t.link} is null or ${t.link} ~ '^/[^/]'`),
    tenantIsolation(),
  ],
).enableRLS();

export const integrationProviders = pgTable(
  'integration_providers',
  {
    ...standardColumns(),
    channel: text('channel').$type<MessageChannel>().notNull(),
    name: text('name').notNull(),
    kind: text('kind').$type<ProviderKind>().notNull(),
    /** The ready-made setting it started from (`gmail`, `ssl_wireless`…), or null. */
    preset: text('preset'),
    /** Everything except secrets (validated by the adapter's schema). */
    config: jsonb('config').$type<Record<string, unknown>>().notNull(),
    /** Sealed JSON `{name: value}` of the secret fields (password, API key…). */
    secretsEnc: text('secrets_enc'),
    /** 1 = primary; higher = later in the failover order. */
    priority: integer('priority').notNull().default(1),
    enabled: boolean('enabled').notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: 'integration_providers_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('integration_providers_tenant_id_idx').on(t.tenantId),
    index('integration_providers_channel_idx').on(t.channel, t.priority),
    check(
      'integration_providers_channel_check',
      sql`${t.channel} in (${inList(MESSAGE_CHANNELS)})`,
    ),
    check('integration_providers_kind_check', sql`${t.kind} in (${inList(PROVIDER_KINDS)})`),
    check('integration_providers_priority_check', sql`${t.priority} between 1 and 99`),
    tenantIsolation(),
  ],
).enableRLS();

export const messageTemplates = pgTable(
  'message_templates',
  {
    ...standardColumns(),
    templateKey: text('template_key').notNull(),
    /** `email`, `sms` or `in_app` (notification title/body). */
    channel: text('channel').$type<TemplateChannel>().notNull(),
    locale: text('locale').notNull(),
    subject: text('subject'),
    body: text('body').notNull(),
  },
  (t) => [
    foreignKey({
      name: 'message_templates_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('message_templates_tenant_id_idx').on(t.tenantId),
    uniqueIndex('message_templates_key_uq')
      .on(t.tenantId, t.templateKey, t.channel, t.locale)
      .where(sql`${t.deletedAt} is null`),
    check('message_templates_channel_check', sql`${t.channel} in (${inList(TEMPLATE_CHANNELS)})`),
    check('message_templates_locale_check', sql`${t.locale} in ('en', 'bn')`),
    tenantIsolation(),
  ],
).enableRLS();

export const messageLog = pgTable(
  'message_log',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    channel: text('channel').$type<MessageChannel>().notNull(),
    toAddr: text('to_addr').notNull(),
    templateKey: text('template_key'),
    locale: text('locale').notNull(),
    subject: text('subject'),
    /** Plain text (SMS, or the e-mail's text part). */
    body: text('body').notNull(),
    /** E-mail HTML part (null for SMS). */
    html: text('html'),
    /** Files sent with an e-mail (scheduled reports, P2-15): `[{fileId, name, mime}]`. */
    attachments: jsonb('attachments')
      .$type<{ fileId: string; name: string; mime: string }[]>()
      .notNull()
      .default([]),
    status: text('status').$type<MessageStatus>().notNull().default('queued'),
    providerId: uuid('provider_id'),
    providerRef: text('provider_ref'),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    entity: text('entity'),
    recordId: text('record_id'),
    requestedBy: uuid('requested_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: 'message_log_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    foreignKey({
      name: 'message_log_provider_id_fk',
      columns: [t.providerId],
      foreignColumns: [integrationProviders.id],
    }).onDelete('set null'),
    index('message_log_tenant_id_idx').on(t.tenantId),
    index('message_log_status_idx').on(t.status, t.createdAt),
    index('message_log_record_idx').on(t.entity, t.recordId),
    check('message_log_channel_check', sql`${t.channel} in (${inList(MESSAGE_CHANNELS)})`),
    check('message_log_status_check', sql`${t.status} in (${inList(MESSAGE_STATUSES)})`),
    tenantIsolation(),
  ],
).enableRLS();
