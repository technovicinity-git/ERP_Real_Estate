// Regression: a dropped idle connection (DB restart, failover, admin terminate) must not
// crash the process. node-postgres emits it as a pool 'error' event; createDb listens.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { startTestDatabase, type TestDatabase } from '../support/postgres.js';

let pg: TestDatabase;
let owner: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase();
  owner = createDb({ connectionString: pg.ownerUrl });
});

afterAll(async () => {
  await owner?.close();
  await pg?.stop();
});

/** Terminates every backend of the app role, like a database restart would. */
async function terminateAppConnections(): Promise<number> {
  const result = await owner.pool.query<{ n: string }>(
    `select count(pg_terminate_backend(pid))::text as n
       from pg_stat_activity where usename = 'nexus_api'`,
  );
  return Number(result.rows[0]?.n ?? 0);
}

describe('pool resilience', () => {
  it('reports an idle connection failure to onPoolError and reconnects on the next query', async () => {
    const errors: Error[] = [];
    const app = createDb({
      connectionString: pg.appUrl,
      max: 1,
      onPoolError: (error) => errors.push(error),
    });
    try {
      await app.pool.query('select 1'); // leaves one idle client in the pool
      expect(await terminateAppConnections()).toBe(1);
      await expect.poll(() => errors.length, { timeout: 5_000 }).toBe(1);
      expect(errors[0]?.message).toMatch(/terminating connection/);

      const result = await app.pool.query<{ ok: number }>('select 1 as ok');
      expect(result.rows).toEqual([{ ok: 1 }]);
    } finally {
      await app.close();
    }
  });

  it('has a default handler, so callers that pass none do not crash either', async () => {
    const app = createDb({ connectionString: pg.appUrl, max: 1 });
    try {
      expect(app.pool.listenerCount('error')).toBe(1);
      await app.pool.query('select 1');
      await terminateAppConnections();
      await new Promise((resolve) => setTimeout(resolve, 300));
      const result = await app.pool.query<{ ok: number }>('select 1 as ok');
      expect(result.rows).toEqual([{ ok: 1 }]);
    } finally {
      await app.close();
    }
  });
});
