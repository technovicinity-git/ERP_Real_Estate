import { AppError } from '@nexus/contracts';
import { describe, expect, it, vi } from 'vitest';

import type { Database } from '../../src/client.js';
import { withTenant } from '../../src/tenant.js';

describe('withTenant input validation', () => {
  it.each(['', 'tenant-a', '1; drop table companies', "' or '1'='1", '0190f5a2-0000-7000-8000'])(
    'rejects tenant id %j before touching the database',
    async (tenantId) => {
      const transaction = vi.fn();
      const db = { transaction } as unknown as Database;
      await expect(withTenant({ db, tenantId }, () => Promise.resolve(1))).rejects.toBeInstanceOf(
        AppError,
      );
      expect(transaction).not.toHaveBeenCalled();
    },
  );
});
