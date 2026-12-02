import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config.js';

const REQUIRED = {
  DATABASE_URL: 'postgres://nexus_api:pw@localhost:5432/nexus',
  ERP_TENANT_CODE: 'demo',
  VALKEY_URL: 'redis://:pw@localhost:6379/0',
};

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig(REQUIRED)).toEqual({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      databaseUrl: REQUIRED.DATABASE_URL,
      valkeyUrl: REQUIRED.VALKEY_URL,
      trustProxy: 'loopback',
      auth: {
        tenantCode: 'demo',
        idleTimeoutMinutes: 30,
        absoluteTimeoutHours: 12,
        maxFailedAttempts: 5,
        lockMinutes: 15,
        loginRatePerMinute: 10,
        cookieSecure: false,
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
});
