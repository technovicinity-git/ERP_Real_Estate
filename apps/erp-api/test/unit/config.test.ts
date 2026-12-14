import { describe, expect, it } from 'vitest';

import { DEV_EXAMPLE_SECRET_KEY, loadConfig } from '../../src/config.js';

const KEY = Buffer.alloc(32, 9);
const REQUIRED = {
  DATABASE_URL: 'postgres://nexus_api:pw@localhost:5432/nexus',
  ERP_TENANT_CODE: 'demo',
  VALKEY_URL: 'redis://:pw@localhost:6379/0',
  AUTH_SECRET_KEY: KEY.toString('base64'),
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(REQUIRED)).toEqual({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      databaseUrl: REQUIRED.DATABASE_URL,
      databasePoolMax: 20,
      valkeyUrl: REQUIRED.VALKEY_URL,
      trustProxy: 'loopback',
      auth: {
        tenantCode: 'demo',
        idleTimeoutMinutes: 30,
        absoluteTimeoutHours: 12,
        maxFailedAttempts: 5,
        lockMinutes: 15,
        loginRatePerMinute: 10,
        apiRatePerMinute: 600,
        cookieSecure: false,
        secretKey: KEY,
        resetCodeTtlMinutes: 10,
        mfaIssuer: 'Nexus ERP',
        viewAsMinutes: 30,
      },
      license: { stateDir: './data/license', domain: 'localhost' },
      files: { dir: './data/files', maxBytes: 25 * 1024 * 1024, requireScan: false, clamav: null },
      mail: {
        host: 'localhost',
        port: 1025,
        secure: false,
        from: 'Nexus ERP <no-reply@nexus.local>',
      },
    });
  });

  it('reads and coerces values; Secure cookies default on in production', () => {
    const config = loadConfig({
      ...REQUIRED,
      NODE_ENV: 'production',
      ERP_API_PORT: '8080',
      LOG_LEVEL: 'warn',
      AUTH_IDLE_TIMEOUT_MIN: '20',
    });
    expect(config).toMatchObject({ nodeEnv: 'production', port: 8080, logLevel: 'warn' });
    expect(config.auth).toMatchObject({ idleTimeoutMinutes: 20, cookieSecure: true });
  });

  it('an empty value (X= in .env) means "not set": the default applies', () => {
    const config = loadConfig({ ...REQUIRED, COOKIE_SECURE: '', AUTH_IDLE_TIMEOUT_MIN: '' });
    expect(config.auth).toMatchObject({ cookieSecure: false, idleTimeoutMinutes: 30 });
  });

  it('COOKIE_SECURE overrides the default', () => {
    expect(loadConfig({ ...REQUIRED, COOKIE_SECURE: 'true' }).auth.cookieSecure).toBe(true);
    expect(
      loadConfig({ ...REQUIRED, NODE_ENV: 'production', COOKIE_SECURE: 'false' }).auth.cookieSecure,
    ).toBe(false);
  });

  it('lists every problem in one error', () => {
    let message = '';
    try {
      loadConfig({ LOG_LEVEL: 'loud', ERP_API_PORT: '70000' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^Invalid environment configuration:/);
    for (const name of [
      'DATABASE_URL',
      'ERP_TENANT_CODE',
      'VALKEY_URL',
      'AUTH_SECRET_KEY',
      'LOG_LEVEL',
      'ERP_API_PORT',
    ]) {
      expect(message).toContain(name);
    }
  });

  it.each(['mysql://x@localhost/db', 'not a url'])('rejects DATABASE_URL %j', (url) => {
    expect(() => loadConfig({ ...REQUIRED, DATABASE_URL: url })).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-Redis Valkey URL and a bad tenant code', () => {
    expect(() => loadConfig({ ...REQUIRED, VALKEY_URL: 'http://x' })).toThrow(/VALKEY_URL/);
    expect(() => loadConfig({ ...REQUIRED, ERP_TENANT_CODE: 'Bad Code' })).toThrow(
      /ERP_TENANT_CODE/,
    );
  });

  it('AUTH_SECRET_KEY must decode to 32 bytes', () => {
    expect(() =>
      loadConfig({ ...REQUIRED, AUTH_SECRET_KEY: Buffer.alloc(16).toString('base64') }),
    ).toThrow(/AUTH_SECRET_KEY/);
  });

  it('the development example key is refused in production only', () => {
    expect(
      loadConfig({ ...REQUIRED, AUTH_SECRET_KEY: DEV_EXAMPLE_SECRET_KEY }).auth.secretKey,
    ).toHaveLength(32);
    expect(() =>
      loadConfig({ ...REQUIRED, NODE_ENV: 'production', AUTH_SECRET_KEY: DEV_EXAMPLE_SECRET_KEY }),
    ).toThrow(/development example key/);
  });

  it('reads SMTP settings; credentials only when given', () => {
    const config = loadConfig({
      ...REQUIRED,
      SMTP_HOST: 'smtp.example.com',
      SMTP_PORT: '465',
      SMTP_SECURE: 'true',
      SMTP_USER: 'mailer',
      SMTP_PASS: 'secret',
      MAIL_FROM: 'Demo <erp@example.com>',
    });
    expect(config.mail).toEqual({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      user: 'mailer',
      pass: 'secret',
      from: 'Demo <erp@example.com>',
    });
  });
});
