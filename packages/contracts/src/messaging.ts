// Notifications, the client's e-mail/SMS providers, message templates and the message log
// (docs/07, 08 core-admin, P1-10).
import { z } from 'zod';

import { LabelSchema } from './admin.js';

const Uuid = z.uuid();
const IsoDateTime = z.iso.datetime({ offset: true });

export const MESSAGE_CHANNEL_VALUES = ['email', 'sms'] as const;
export const MessageChannelSchema = z.enum(MESSAGE_CHANNEL_VALUES);
export type MessageChannelValue = z.infer<typeof MessageChannelSchema>;

export const TEMPLATE_CHANNEL_VALUES = ['email', 'sms', 'in_app'] as const;
export const TemplateChannelSchema = z.enum(TEMPLATE_CHANNEL_VALUES);
export type TemplateChannelValue = z.infer<typeof TemplateChannelSchema>;

export const MESSAGE_STATUS_VALUES = ['queued', 'sending', 'sent', 'failed'] as const;
export const MessageStatusSchema = z.enum(MESSAGE_STATUS_VALUES);
export type MessageStatusValue = z.infer<typeof MessageStatusSchema>;

export const MessageLocaleSchema = z.enum(['en', 'bn']);

// ------------------------------------------------------------------ notifications

export const NotificationViewSchema = z.object({
  id: Uuid,
  kind: z.string(),
  title: LabelSchema,
  body: LabelSchema,
  link: z.string().nullable(),
  createdAt: IsoDateTime,
  readAt: IsoDateTime.nullable(),
});
export type NotificationView = z.infer<typeof NotificationViewSchema>;

export const NotificationsQuerySchema = z.object({
  unread: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type NotificationsQuery = z.input<typeof NotificationsQuerySchema>;

export const NotificationsResponseSchema = z.object({
  items: z.array(NotificationViewSchema),
  nextCursor: z.string().nullable(),
  unread: z.number().int().min(0),
});
export type NotificationsResponse = z.infer<typeof NotificationsResponseSchema>;

export const UnreadCountResponseSchema = z.object({ unread: z.number().int().min(0) });
export type UnreadCountResponse = z.infer<typeof UnreadCountResponseSchema>;

export const MarkReadRequestSchema = z.union([
  z.object({ ids: z.array(Uuid).min(1).max(200) }),
  z.object({ all: z.literal(true) }),
]);
export type MarkReadRequest = z.infer<typeof MarkReadRequestSchema>;

// ------------------------------------------------------------------ providers

export const ProviderKindSchema = z.enum(['smtp', 'http']);

/** A secret field as the API shows it: never the value, only whether one is saved. */
export const SecretStateSchema = z.object({ set: z.boolean() });

export const ProviderViewSchema = z.object({
  id: Uuid,
  version: z.number().int(),
  channel: MessageChannelSchema,
  name: z.string(),
  kind: ProviderKindSchema,
  preset: z.string().nullable(),
  /** Non-secret settings (SmtpConfig / HttpSmsConfig in @nexus/core-messaging). */
  config: z.record(z.string(), z.unknown()),
  /** Secret fields this setup needs, and whether each is saved. */
  secrets: z.record(z.string(), SecretStateSchema),
  priority: z.number().int().min(1).max(99),
  enabled: z.boolean(),
  updatedAt: IsoDateTime,
});
export type ProviderView = z.infer<typeof ProviderViewSchema>;

export const ProvidersQuerySchema = z.object({ channel: MessageChannelSchema.optional() });

export const ProvidersResponseSchema = z.object({
  items: z.array(ProviderViewSchema),
  /** E-mail falls back to the server's SMTP settings when no provider is enabled. */
  emailFallback: z.boolean(),
});
export type ProvidersResponse = z.infer<typeof ProvidersResponseSchema>;

export const ProviderResponseSchema = z.object({ provider: ProviderViewSchema });

/** Write-only secrets: a value replaces, `null` clears, absent or '' keeps the saved one. */
const SecretsUpdate = z.record(
  z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
  z.string().max(2000).nullable(),
);

export const CreateProviderRequestSchema = z.object({
  channel: MessageChannelSchema,
  name: z.string().trim().min(1).max(120),
  preset: z.string().max(60).nullable().default(null),
  config: z.record(z.string(), z.unknown()),
  secrets: SecretsUpdate.default({}),
  priority: z.number().int().min(1).max(99).optional(),
  enabled: z.boolean().default(true),
});
export type CreateProviderRequest = z.input<typeof CreateProviderRequestSchema>;

export const UpdateProviderRequestSchema = z.object({
  version: z.number().int().min(1),
  name: z.string().trim().min(1).max(120).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  secrets: SecretsUpdate.optional(),
  priority: z.number().int().min(1).max(99).optional(),
  enabled: z.boolean().optional(),
});
export type UpdateProviderRequest = z.input<typeof UpdateProviderRequestSchema>;

export const ProviderPresetViewSchema = z.object({
  key: z.string(),
  label: z.string(),
  channel: MessageChannelSchema,
  kind: ProviderKindSchema,
  config: z.record(z.string(), z.unknown()),
  hint: z.string(),
  docsUrl: z.string().nullable(),
  /** Built from the provider's public docs: check the details with the provider. */
  verify: z.boolean(),
});
export type ProviderPresetView = z.infer<typeof ProviderPresetViewSchema>;

export const PresetsResponseSchema = z.object({ items: z.array(ProviderPresetViewSchema) });

export const TestProviderRequestSchema = z.object({ to: z.string().trim().min(3).max(320) });
export type TestProviderRequest = z.infer<typeof TestProviderRequestSchema>;

export const TestProviderResponseSchema = z.object({
  ok: z.boolean(),
  status: z.number().int().nullable(),
  error: z.string().nullable(),
  response: z.string().nullable(),
  providerRef: z.string().nullable(),
  durationMs: z.number().int().min(0),
  /** The message log row of the test. */
  messageId: Uuid,
});
export type TestProviderResponse = z.infer<typeof TestProviderResponseSchema>;

// ------------------------------------------------------------------ templates

export const TemplateTextViewSchema = z.object({
  channel: TemplateChannelSchema,
  locale: MessageLocaleSchema,
  subject: z.string().nullable(),
  body: z.string(),
  /** The client's wording (true) or the module default. */
  custom: z.boolean(),
  defaultSubject: z.string().nullable(),
  defaultBody: z.string(),
  /** Lock version of the client's wording (null = default in use). */
  version: z.number().int().nullable(),
});
export type TemplateTextView = z.infer<typeof TemplateTextViewSchema>;

export const MessageTemplateViewSchema = z.object({
  key: z.string(),
  label: LabelSchema,
  module: z.string(),
  variables: z.array(z.object({ name: z.string(), label: LabelSchema, example: z.string() })),
  texts: z.array(TemplateTextViewSchema),
});
export type MessageTemplateView = z.infer<typeof MessageTemplateViewSchema>;

export const MessageTemplatesResponseSchema = z.object({
  items: z.array(MessageTemplateViewSchema),
});
export type MessageTemplatesResponse = z.infer<typeof MessageTemplatesResponseSchema>;

export const TemplateTextParamsSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
  channel: TemplateChannelSchema,
  locale: MessageLocaleSchema,
});

export const SaveTemplateTextRequestSchema = z.object({
  subject: z.string().max(200).nullable().default(null),
  body: z.string().max(5000),
  /** Required when replacing the client's own wording (optimistic lock). */
  version: z.number().int().min(1).optional(),
});
export type SaveTemplateTextRequest = z.input<typeof SaveTemplateTextRequestSchema>;

export const TemplateProblemSchema = z.object({
  field: z.enum(['subject', 'body']),
  code: z.string(),
  value: z.string().optional(),
});
export type TemplateProblem = z.infer<typeof TemplateProblemSchema>;

export const PreviewTemplateRequestSchema = TemplateTextParamsSchema.extend({
  subject: z.string().max(200).nullable().default(null),
  body: z.string().max(5000),
});
export type PreviewTemplateRequest = z.input<typeof PreviewTemplateRequestSchema>;

export const PreviewTemplateResponseSchema = z.object({
  subject: z.string().nullable(),
  text: z.string().nullable(),
  problems: z.array(TemplateProblemSchema),
  /** SMS only: encoding and parts (cost). */
  sms: z
    .object({ encoding: z.enum(['gsm', 'unicode']), characters: z.number(), parts: z.number() })
    .nullable(),
});
export type PreviewTemplateResponse = z.infer<typeof PreviewTemplateResponseSchema>;

// ------------------------------------------------------------------ message log

export const MessageLogQuerySchema = z.object({
  channel: MessageChannelSchema.optional(),
  status: MessageStatusSchema.optional(),
  /** Recipient or template key contains. */
  q: z.string().trim().min(1).max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type MessageLogQuery = z.input<typeof MessageLogQuerySchema>;

export const MessageLogEntrySchema = z.object({
  id: Uuid,
  channel: MessageChannelSchema,
  to: z.string(),
  templateKey: z.string().nullable(),
  locale: MessageLocaleSchema,
  subject: z.string().nullable(),
  body: z.string(),
  status: MessageStatusSchema,
  provider: z.object({ id: Uuid, name: z.string() }).nullable(),
  providerRef: z.string().nullable(),
  attempts: z.number().int(),
  error: z.string().nullable(),
  entity: z.string().nullable(),
  recordId: z.string().nullable(),
  requestedBy: z.object({ id: Uuid, fullName: z.string() }).nullable(),
  createdAt: IsoDateTime,
  sentAt: IsoDateTime.nullable(),
});
export type MessageLogEntry = z.infer<typeof MessageLogEntrySchema>;

export const MessageLogResponseSchema = z.object({
  items: z.array(MessageLogEntrySchema),
  nextCursor: z.string().nullable(),
});
export type MessageLogResponse = z.infer<typeof MessageLogResponseSchema>;
