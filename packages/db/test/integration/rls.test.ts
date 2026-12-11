// AC (P0-04): row-level security blocks cross-tenant reads — and writes — for the app role.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { newId } from '../../src/ids.js';
import { runMigrations } from '../../src/migrate.js';
import { companies, tenants } from '../../src/schema/core.js';
import { withTenant } from '../../src/tenant.js';
import { pgErrorCode, startTestDatabase, type TestDatabase } from '../support/postgres.js';

const A = { tenant: newId(), company: newId() };
const B = { tenant: newId(), company: newId() };

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  // max: 1 → every query reuses the same connection, so a leaked setting would show.
  app = createDb({ connectionString: pg.appUrl, max: 1 });

  await owner.db.insert(tenants).values([
    { id: A.tenant, code: 'tenant-a', name: 'Tenant A' },
    { id: B.tenant, code: 'tenant-b', name: 'Tenant B' },
  ]);
  await owner.db.insert(companies).values([
    { id: A.company, tenantId: A.tenant, code: 'A1', name: 'A Properties Ltd.' },
    { id: B.company, tenantId: B.tenant, code: 'B1', name: 'B Developers Ltd.' },
  ]);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

const tenantOf = (id: string) => ({ db: app.db, tenantId: id });

describe('reads are confined to the current tenant', () => {
  it('tenant A sees only its own tenant and company', async () => {
    const result = await withTenant(tenantOf(A.tenant), async (tx) => ({
      tenants: await tx.select({ id: tenants.id }).from(tenants),
      companies: await tx.select({ id: companies.id }).from(companies),
    }));
    expect(result.tenants).toEqual([{ id: A.tenant }]);
    expect(result.companies).toEqual([{ id: A.company }]);
  });

  it('tenant B sees only its own tenant and company', async () => {
    const rows = await withTenant(tenantOf(B.tenant), (tx) =>
      tx.select({ id: companies.id }).from(companies),
    );
    expect(rows).toEqual([{ id: B.company }]);
  });

  it("tenant A cannot read B's company even by primary key", async () => {
    const rows = await withTenant(tenantOf(A.tenant), (tx) =>
      tx.select().from(companies).where(eq(companies.id, B.company)),
    );
    expect(rows).toEqual([]);
  });

  it('without a tenant set, nothing is visible (fails closed)', async () => {
    expect(await app.db.select().from(companies)).toEqual([]);
    expect(await app.db.select().from(tenants)).toEqual([]);
  });

  it('the owner (migrator) still sees every row — RLS targets the app role', async () => {
    expect(await owner.db.select({ id: companies.id }).from(companies)).toHaveLength(2);
  });
});

describe('writes are confined to the current tenant', () => {
  it('can insert a company for its own tenant (uuidv7 id generated in the app)', async () => {
    const [row] = await withTenant(tenantOf(A.tenant), (tx) =>
      tx
        .insert(companies)
        .values({ tenantId: A.tenant, code: 'A2', name: 'A Holdings' })
        .returning({ id: companies.id, version: companies.version, cf: companies.cf }),
    );
    expect(row?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(row?.version).toBe(1);
    expect(row?.cf).toEqual({});
  });

  it('cannot insert a row for another tenant (WITH CHECK → 42501)', async () => {
    const attempt = withTenant(tenantOf(A.tenant), (tx) =>
      tx.insert(companies).values({ tenantId: B.tenant, code: 'X', name: 'Smuggled' }),
    );
    const error = await attempt.then(
      () => null,
      (e: unknown) => e,
    );
    expect(pgErrorCode(error)).toBe('42501');
  });

  it('cannot move its own row to another tenant', async () => {
    const attempt = withTenant(tenantOf(A.tenant), (tx) =>
      tx.update(companies).set({ tenantId: B.tenant }).where(eq(companies.id, A.company)),
    );
    expect(
      pgErrorCode(
        await attempt.then(
          () => null,
          (e: unknown) => e,
        ),
      ),
    ).toBe('42501');
  });

  it("updating or deleting B's company from A affects 0 rows", async () => {
    const { updated, deleted } = await withTenant(tenantOf(A.tenant), async (tx) => ({
      updated: await tx
        .update(companies)
        .set({ name: 'hacked' })
        .where(eq(companies.id, B.company))
        .returning(),
      deleted: await tx.delete(companies).where(eq(companies.id, B.company)).returning(),
    }));
    expect(updated).toEqual([]);
    expect(deleted).toEqual([]);
    const [b] = await owner.db.select().from(companies).where(eq(companies.id, B.company));
    expect(b?.name).toBe('B Developers Ltd.');
  });

  it('without a tenant set, inserts are rejected', async () => {
    const error = await app.db
      .insert(companies)
      .values({ tenantId: A.tenant, code: 'Y', name: 'No context' })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(pgErrorCode(error)).toBe('42501');
  });
});

describe('the tenant setting never leaks between transactions', () => {
  const currentSetting = async () => {
    const result = await app.db.execute<{ value: string | null }>(
      sql`select current_setting('app.tenant_id', true) as value`,
    );
    return result.rows[0]?.value ?? null;
  };

  it('is visible inside withTenant and gone afterwards on the same connection', async () => {
    const inside = await withTenant(tenantOf(A.tenant), async (tx) => {
      const r = await tx.execute<{ value: string }>(
        sql`select current_setting('app.tenant_id', true) as value`,
      );
      return r.rows[0]?.value;
    });
    expect(inside).toBe(A.tenant);
    expect(await currentSetting()).toBeFalsy();
  });

  it('is gone after a transaction that throws', async () => {
    await expect(
      withTenant(tenantOf(B.tenant), () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(await currentSetting()).toBeFalsy();
    expect(await app.db.select().from(companies)).toEqual([]);
  });
});
