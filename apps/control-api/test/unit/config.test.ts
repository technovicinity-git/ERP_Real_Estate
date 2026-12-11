// control-api configuration: empty values count as unset; missing ones are explained.
import { describe, expect, it } from 'vitest';

import { DEV_EXAMPLE_CP_SECRET_KEY, loadConfig } from '../../src/config.js';

const base = {
  CONTROL_DATABASE_URL: 'postgres://nexus_api:x@localhost:5432/nexus_control',
  VALKEY_URL: 'redis://:x@localhost:6379/0',
  CP_AUTH_SECRET_KEY: DEV_EXAMPLE_CP_SECRET_KEY,
};

describe('loadConfig', () => {
  it('treats empty values (COOKIE_SECURE=, CP_IP_ALLOWLIST=) as unset', () => {
    const c = loadConfig({ ...base, COOKIE_SECURE: '', CP_IP_ALLOWLIST: '', CP_SIGNING_DIR: '' });
    expect(c.auth.cookieSecure).toBe(false);
    expect(c.ipAllowlist).toEqual([]);
    expect(c.signingDir).toBe('./data/signing');
  });

  it('names what is missing and where to copy it from', () => {
    expect(() => loadConfig({ CONTROL_DATABASE_URL: base.CONTROL_DATABASE_URL })).toThrow(
      /CP_AUTH_SECRET_KEY[\s\S]*\.env\.example/,
    );
  });

  it('refuses the development key in production', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/development example/);
  });
});
