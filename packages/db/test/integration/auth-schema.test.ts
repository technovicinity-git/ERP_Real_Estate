// P1-02: auth support in the database — instance tenant lookup, append-only audit log.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { newId } from '../../src/ids.js';
import { runMigrations } from '../../src/migrate.js';
import { auditLog, tenants } from '../../src/schema/core.js';
import { withTenant } from '../../src/tenant.js';
import { pgErrorCode, startTestDatabase, type TestDatabase } from '../support/postgres.js';

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;
const T = newId();

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  app = createDb({ connectionString: pg.appUrl, max: 1 });
  await owner.db.insert(tenants).values([
    { id: T, code: 'acme', name: 'Acme' },
    { id: newId(), code: 'gone', name: 'Gone', status: 'suspended' },
  ]);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'ok';
  } catch (error) {
    return pgErrorCode(error);
  }
}

describe('instance_tenant_id()', () => {
  const lookup = async (code: string) =>
    (
      await app.db.execute<{ id: string | null }>(
        sql`select public.instance_tenant_id(${code}) as id`,
      )
    ).rows[0]!.id;

  it('lets the app role find its active tenant by code (despite RLS)', async () => {
    expect(await lookup('acme')).toBe(T);
  });

  it('returns null for an unknown or suspended tenant', async () => {
    expect(await lookup('nope')).toBeNull();
    expect(await lookup('gone')).toBeNull();
  });

  it('the app role still cannot read tenants directly', async () => {
    expect(await app.db.select().from(tenants)).toEqual([]);
  });
});

describe('audit_log is append-only', () => {
  it('the app role can insert and read its tenant rows', async () => {
    await withTenant({ db: app.db, tenantId: T }, (tx) =>
      tx.insert(auditLog).values({ tenantId: T, action: 'login', entity: 'user', recordId: 'u1' }),
    );
    const rows = await withTenant({ db: app.db, tenantId: T }, (tx) => tx.select().from(auditLog));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'login', entity: 'user' });
  });

  it('the app role cannot update or delete', async () => {
    const tenantTx = <R>(fn: Parameters<typeof withTenant<R>>[1]) =>
      withTenant({ db: app.db, tenantId: T }, fn);
    expect(await codeOf(tenantTx((tx) => tx.update(auditLog).set({ action: 'logout' })))).toBe(
      '42501',
    );
    expect(await codeOf(tenantTx((tx) => tx.delete(auditLog)))).toBe('42501');
  });

  it('even the owner cannot update, delete or truncate (trigger)', async () => {
    expect(
      await codeOf(
        owner.db.update(auditLog).set({ action: 'logout' }).where(eq(auditLog.tenantId, T)),
      ),
    ).toBe('42501');
    expect(await codeOf(owner.db.delete(auditLog))).toBe('42501');
    expect(await codeOf(owner.db.execute(sql`truncate audit_log`))).toBe('42501');
  });

  it('only known actions are accepted', async () => {
    expect(
      await codeOf(owner.db.insert(auditLog).values({ tenantId: T, action: 'hacked' as never })),
    ).toBe('23514');
  });
});
