// P1-10: notification, provider, template and message-log shapes.
import { describe, expect, it } from 'vitest';

import {
  CreateProviderRequestSchema,
  MarkReadRequestSchema,
  MessageLogQuerySchema,
  NotificationsQuerySchema,
  PreviewTemplateRequestSchema,
  SaveTemplateTextRequestSchema,
  TemplateTextParamsSchema,
  TestProviderRequestSchema,
  UpdateProviderRequestSchema,
} from '../../src/messaging.js';

const ID = '0190f5a2-0000-7000-8000-00000000e001';

describe('messaging contracts', () => {
  it('notifications: query flags and mark-read bodies', () => {
    expect(NotificationsQuerySchema.parse({ unread: 'true' })).toEqual({ unread: true, limit: 20 });
    expect(NotificationsQuerySchema.parse({ limit: '5' })).toEqual({ limit: 5 });
    expect(MarkReadRequestSchema.safeParse({ ids: [ID] }).success).toBe(true);
    expect(MarkReadRequestSchema.safeParse({ all: true }).success).toBe(true);
    expect(MarkReadRequestSchema.safeParse({ ids: [] }).success).toBe(false);
    expect(MarkReadRequestSchema.safeParse({ all: false }).success).toBe(false);
  });

  it('providers: defaults, write-only secrets, version on update', () => {
    expect(CreateProviderRequestSchema.parse({ channel: 'sms', name: ' GW ', config: {} })).toEqual(
      { channel: 'sms', name: 'GW', preset: null, config: {}, secrets: {}, enabled: true },
    );
    expect(
      CreateProviderRequestSchema.safeParse({
        channel: 'sms',
        name: 'x',
        config: {},
        secrets: { 'bad name': 'v' },
      }).success,
    ).toBe(false);
    expect(UpdateProviderRequestSchema.safeParse({ secrets: { apiKey: null } }).success).toBe(
      false,
    );
    expect(UpdateProviderRequestSchema.parse({ version: 1, secrets: { apiKey: null } })).toEqual({
      version: 1,
      secrets: { apiKey: null },
    });
    expect(TestProviderRequestSchema.safeParse({ to: 'x' }).success).toBe(false);
  });

  it('templates: params, save, preview', () => {
    expect(
      TemplateTextParamsSchema.safeParse({
        key: 're.collection_receipt',
        channel: 'in_app',
        locale: 'bn',
      }).success,
    ).toBe(true);
    expect(
      TemplateTextParamsSchema.safeParse({ key: 'Bad', channel: 'sms', locale: 'en' }).success,
    ).toBe(false);
    expect(SaveTemplateTextRequestSchema.parse({ body: 'x' })).toEqual({
      subject: null,
      body: 'x',
    });
    expect(
      PreviewTemplateRequestSchema.parse({ key: 'a.b', channel: 'sms', locale: 'en', body: 'x' }),
    ).toMatchObject({ subject: null });
  });

  it('message log query', () => {
    expect(MessageLogQuerySchema.parse({ status: 'failed' })).toEqual({
      status: 'failed',
      limit: 50,
    });
    expect(MessageLogQuerySchema.safeParse({ status: 'lost' }).success).toBe(false);
  });
});
