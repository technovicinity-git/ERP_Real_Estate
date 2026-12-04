// P1-10: provider settings ↔ form values, secret fields, server-error placement.
import { describe, expect, it } from 'vitest';

import {
  emailConfig,
  emailFormFrom,
  formFieldOf,
  secretsUpdate,
  smsConfig,
  smsFormFrom,
  smsSecretNames,
} from '../src/features/admin/integrations/model';

describe('integrations form model', () => {
  it('round-trips SMTP settings', () => {
    const config = {
      host: 'smtp.gmail.com',
      port: 587,
      security: 'starttls',
      username: 'ops@x.test',
      fromAddress: 'ops@x.test',
      fromName: 'Nexus',
      replyTo: '',
      allowInvalidCerts: false,
      timeoutMs: 20000,
    };
    const form = emailFormFrom('Mail', true, config);
    expect(form).toMatchObject({ name: 'Mail', port: '587', security: 'starttls' });
    expect(emailConfig(form)).toEqual(config);
    expect(emailFormFrom('', true, {})).toMatchObject({
      port: '587',
      security: 'starttls',
      timeoutMs: '20000',
    });
  });

  it('round-trips an HTTP SMS gateway and cleans empty lines', () => {
    const config = {
      method: 'POST',
      url: 'https://api.example.bd/send',
      bodyType: 'json',
      query: [],
      body: [{ key: 'to', value: '{{to}}' }],
      rawBody: '',
      rawContentType: 'application/json',
      headers: [{ key: 'Accept', value: 'application/json' }],
      auth: { type: 'header', name: 'Authorization', prefix: 'App ' },
      secretNames: ['userName'],
      phoneFormat: 'e164',
      countryCode: '880',
      sender: 'NEXUS',
      unicode: { mode: 'auto', params: [{ key: 'type', value: 'unicode' }] },
      success: {
        statuses: [200, 202],
        bodyContains: 'OK',
        jsonPath: 'status',
        jsonEquals: 'SUCCESS',
      },
      messageIdPath: 'data.id',
      messageIdRegex: '',
      timeoutMs: 15000,
      maxParts: 5,
    };
    const form = smsFormFrom('GW', true, config);
    expect(form).toMatchObject({
      authType: 'header',
      successStatuses: '200, 202',
      secretNames: 'userName',
    });
    expect(smsConfig(form)).toEqual(config);
    const withBlank = {
      ...form,
      body: [...form.body, { key: ' ', value: 'x' }],
      method: 'GET' as const,
    };
    expect(smsConfig(withBlank)).toMatchObject({
      bodyType: 'none',
      body: [{ key: 'to', value: '{{to}}' }],
    });
  });

  it('lists the secret fields the setup needs', () => {
    expect(smsSecretNames({ authType: 'basic', secretNames: 'apiKey, x' })).toEqual([
      'password',
      'apiKey',
      'x',
    ]);
    expect(smsSecretNames({ authType: 'query', secretNames: 'apiKey' })).toEqual(['apiKey']);
    expect(smsSecretNames({ authType: 'none', secretNames: '' })).toEqual([]);
  });

  it('sends typed secrets, clears ticked ones, keeps the rest', () => {
    expect(secretsUpdate({ a: 'new', b: '' }, ['a', 'b', 'c'], new Set(['c']))).toEqual({
      a: 'new',
      c: null,
    });
  });

  it('maps a server error path to its form field', () => {
    expect(formFieldOf('config.url')).toBe('url');
    expect(formFieldOf('config.success.jsonPath')).toBe('jsonPath');
    expect(formFieldOf('config.auth.name')).toBe('authName');
    expect(formFieldOf('config.body[0].key')).toBe('body');
    expect(formFieldOf('name')).toBe('name');
    expect(formFieldOf('secrets.apiKey')).toBeNull();
  });
});
