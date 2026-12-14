// P1-07: worker configuration — defaults, and a readable error for a bad environment.
import { describe, expect, it } from 'vitest';

import { loadWorkerConfig } from '../../src/config.js';

const REQUIRED = {
  DATABASE_URL: 'postgres://nexus_api:pw@localhost:5432/nexus',
  VALKEY_URL: 'redis://:pw@localhost:6379',
  ERP_TENANT_CODE: 'demo',
  AUTH_SECRET_KEY: Buffer.alloc(32, 1).toString('base64'),
};

describe('loadWorkerConfig', () => {
  it('applies defaults', () => {
    expect(loadWorkerConfig(REQUIRED)).toEqual({
      nodeEnv: 'development',
      logLevel: 'info',
      databaseUrl: REQUIRED.DATABASE_URL,
      databasePoolMax: 10,
      valkeyUrl: REQUIRED.VALKEY_URL,
      tenantCode: 'demo',
      concurrency: 4,
      relayIntervalMs: 1000,
      filesDir: './data/files',
      license: { stateDir: './data/license', domain: 'localhost' },
      secretKey: Buffer.alloc(32, 1),
      mail: {
        host: 'localhost',
        port: 1025,
        secure: false,
        user: undefined,
        pass: undefined,
        from: { name: 'Nexus ERP', address: 'no-reply@nexus.local' },
      },
    });
  });

  it('reads the server SMTP fallback (P1-10) and refuses a bad secret key', () => {
    expect(
      loadWorkerConfig({ ...REQUIRED, MAIL_FROM: 'ops@x.test', SMTP_SECURE: 'true' }).mail,
    ).toMatchObject({ secure: true, from: { name: '', address: 'ops@x.test' } });
    expect(() => loadWorkerConfig({ ...REQUIRED, AUTH_SECRET_KEY: 'c2hvcnQ=' })).toThrow(
      /AUTH_SECRET_KEY/,
    );
  });

  it('reads overrides and refuses bad values with every problem listed', () => {
    expect(
      loadWorkerConfig({ ...REQUIRED, WORKER_CONCURRENCY: '8', WORKER_RELAY_INTERVAL_MS: '250' }),
    ).toMatchObject({ concurrency: 8, relayIntervalMs: 250 });
    expect(() => loadWorkerConfig({ WORKER_CONCURRENCY: '0' })).toThrow(
      /DATABASE_URL[\s\S]*VALKEY_URL[\s\S]*ERP_TENANT_CODE[\s\S]*WORKER_CONCURRENCY/,
    );
  });
});
