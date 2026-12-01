import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../src/config.js';

const DATABASE_URL = 'postgres://nexus_api:pw@localhost:5432/nexus';

describe('loadConfig', () => {
  it('applies defaults', () => {
    expect(loadConfig({ DATABASE_URL })).toEqual({
      nodeEnv: 'development',
      port: 4000,
      logLevel: 'info',
      databaseUrl: DATABASE_URL,
    });
  });

  it('reads and coerces values', () => {
    const config = loadConfig({
      DATABASE_URL,
      NODE_ENV: 'production',
      ERP_API_PORT: '8080',
      LOG_LEVEL: 'warn',
    });
    expect(config).toMatchObject({ nodeEnv: 'production', port: 8080, logLevel: 'warn' });
  });

  it('lists every problem in one error', () => {
    let message = '';
    try {
      loadConfig({ LOG_LEVEL: 'loud', ERP_API_PORT: '70000' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/^Invalid environment configuration:/);
    expect(message).toContain('DATABASE_URL');
    expect(message).toContain('LOG_LEVEL');
    expect(message).toContain('ERP_API_PORT');
  });

  it.each(['mysql://x@localhost/db', 'not a url'])('rejects DATABASE_URL %j', (url) => {
    expect(() => loadConfig({ DATABASE_URL: url })).toThrow(/DATABASE_URL/);
  });
});
