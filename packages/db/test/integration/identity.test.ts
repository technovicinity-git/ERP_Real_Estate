// AC (P1-01): branches, users and the identity part of RBAC — constraints, tenant isolation
// (RLS on every new table) and the first-run seed.
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createDb, type DbHandle } from '../../src/client.js';
import { newId } from '../../src/ids.js';
import { runMigrations } from '../../src/migrate.js';
import {
  branches,
  companies,
  roles,
  tenants,
  userCompanyAccess,
  userRoles,
  users,
} from '../../src/schema/core.js';
import { type SeedInput, seedInstance, SUPER_ADMIN_ROLE_KEY } from '../../src/seed.js';
import { withTenant } from '../../src/tenant.js';
import { pgErrorCode, startTestDatabase, type TestDatabase } from '../support/postgres.js';

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;

/** Stand-in for @nexus/core-auth hashPassword (db must not depend on auth). */
const fakeHash = (p: string) => Promise.resolve(`hashed:${p}`);

const T = { tenant: newId(), company: newId(), other: newId(), otherCompany: newId() };

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  app = createDb({ connectionString: pg.appUrl, max: 1 });
  await owner.db.insert(tenants).values([
    { id: T.tenant, code: 'acme', name: 'Acme' },
    { id: T.other, code: 'other', name: 'Other' },
  ]);
  await owner.db.insert(companies).values([
    { id: T.company, tenantId: T.tenant, code: 'ACME', name: 'Acme Developers Ltd.' },
    { id: T.otherCompany, tenantId: T.other, code: 'OTH', name: 'Other Ltd.' },
  ]);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

const user = (over: Partial<typeof users.$inferInsert> = {}) => ({
  tenantId: T.tenant,
  username: `u${newId().slice(-8)}`,
  fullName: 'Test User',
  passwordHash: 'x',
  ...over,
});

async function rejects(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return pgErrorCode(error);
  }
  throw new Error('expected the statement to fail');
}

describe('constraints', () => {
  it('usernames are unique per tenant (always lower-case); another tenant may reuse one', async () => {
    await owner.db.insert(users).values(user({ username: 'rahim' }));
    expect(await rejects(owner.db.insert(users).values(user({ username: 'rahim' })))).toBe('23505');
    // Upper case never gets in, so "Rahim" can't shadow "rahim".
    expect(await rejects(owner.db.insert(users).values(user({ username: 'Rahim' })))).toBe('23514');
    await owner.db.insert(users).values(user({ tenantId: T.other, username: 'rahim' }));
  });

  it('usernames must be lower-case letters, digits, . _ - (3–64)', async () => {
    for (const bad of ['Rahim', 'ra', 'rahim uddin', 'x'.repeat(65)]) {
      expect(await rejects(owner.db.insert(users).values(user({ username: bad })))).toBe('23514');
    }
  });

  it('e-mail is unique per tenant ignoring case; many users may have none', async () => {
    await owner.db.insert(users).values(user({ email: 'Salma@Example.com' }));
    expect(await rejects(owner.db.insert(users).values(user({ email: 'salma@example.com' })))).toBe(
      '23505',
    );
    await owner.db.insert(users).values([user(), user()]);
  });

  it('a soft-deleted user frees the username', async () => {
    const [u] = await owner.db
      .insert(users)
      .values(user({ username: 'karim' }))
      .returning();
    await owner.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, u!.id));
    await owner.db.insert(users).values(user({ username: 'karim' }));
  });

  it('status, locale and manager are checked', async () => {
    expect(await rejects(owner.db.insert(users).values(user({ status: 'banned' as never })))).toBe(
      '23514',
    );
    expect(await rejects(owner.db.insert(users).values(user({ locale: 'fr' })))).toBe('23514');
    const id = newId();
    expect(await rejects(owner.db.insert(users).values(user({ id, managerUserId: id })))).toBe(
      '23514',
    );
  });

  it('branch codes are unique per company', async () => {
    await owner.db
      .insert(branches)
      .values({ tenantId: T.tenant, companyId: T.company, code: 'HO', name: 'Head office' });
    expect(
      await rejects(
        owner.db
          .insert(branches)
          .values({ tenantId: T.tenant, companyId: T.company, code: 'HO', name: 'Again' }),
      ),
    ).toBe('23505');
  });

  it('a super-admin role must be a system role', async () => {
    expect(
      await rejects(
        owner.db
          .insert(roles)
          .values({ tenantId: T.tenant, key: 'boss', name: { en: 'Boss' }, isSuperAdmin: true }),
      ),
    ).toBe('23514');
  });

  it('one assignment per (user, role, company) — "all companies" (null) included', async () => {
    const [u] = await owner.db.insert(users).values(user()).returning();
    const [r] = await owner.db
      .insert(roles)
      .values({ tenantId: T.tenant, key: `r_${newId().slice(-6)}`, name: { en: 'Clerk' } })
      .returning();
    const row = { tenantId: T.tenant, userId: u!.id, roleId: r!.id };
    await owner.db.insert(userRoles).values({ ...row, companyId: null });
    expect(await rejects(owner.db.insert(userRoles).values({ ...row, companyId: null }))).toBe(
      '23505',
    );
    await owner.db.insert(userRoles).values({ ...row, companyId: T.company });
  });

  it('a user has at most one default company, and each company once', async () => {
    const [u] = await owner.db.insert(users).values(user()).returning();
    const second = newId();
    await owner.db.insert(companies).values({
      id: second,
      tenantId: T.tenant,
      code: `C${newId().slice(-4)}`,
      name: 'Second Ltd.',
    });
    await owner.db
      .insert(userCompanyAccess)
      .values({ tenantId: T.tenant, userId: u!.id, companyId: T.company, isDefault: true });
    expect(
      await rejects(
        owner.db
          .insert(userCompanyAccess)
          .values({ tenantId: T.tenant, userId: u!.id, companyId: second, isDefault: true }),
      ),
    ).toBe('23505');
    expect(
      await rejects(
        owner.db
          .insert(userCompanyAccess)
          .values({ tenantId: T.tenant, userId: u!.id, companyId: T.company }),
      ),
    ).toBe('23505');
    await owner.db
      .insert(userCompanyAccess)
      .values({ tenantId: T.tenant, userId: u!.id, companyId: second });
  });
});

describe('tenant isolation on every new table', () => {
  const tables = { branches, users, roles, userRoles, userCompanyAccess };

  it.each(Object.keys(tables))(
    '%s: nothing visible without a tenant (fails closed)',
    async (name) => {
      const table = tables[name as keyof typeof tables];
      expect(await app.db.select({ id: table.id }).from(table)).toEqual([]);
    },
  );

  it("a tenant sees only its own users, and can't write into another tenant", async () => {
    const own = await withTenant({ db: app.db, tenantId: T.other }, (tx) =>
      tx.select({ tenantId: users.tenantId }).from(users),
    );
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((u) => u.tenantId === T.other)).toBe(true);
    const code = await rejects(
      withTenant({ db: app.db, tenantId: T.other }, (tx) =>
        tx.insert(users).values(user({ tenantId: T.tenant })),
      ),
    );
    expect(code).toBe('42501'); // RLS WITH CHECK violation
  });
});

describe('seedInstance (AC: seed creates tenant, company, admin)', () => {
  const input: SeedInput = {
    tenant: { code: 'demo', name: 'Demo Group' },
    company: { code: 'DEMO', name: 'Demo Developers Ltd.' },
    admin: {
      username: 'admin',
      email: 'admin@demo.test',
      fullName: 'System Administrator',
      password: 'S3cure-pass-123',
    },
  };

  it('creates tenant → company → branch → super-admin role → admin with access', async () => {
    const result = await seedInstance(owner.db, input, { hashPassword: fakeHash });
    expect(result.status).toBe('created');

    const [tenant] = await owner.db.select().from(tenants).where(eq(tenants.id, result.tenantId));
    expect(tenant).toMatchObject({ code: 'demo', name: 'Demo Group', status: 'active' });

    const [company] = await owner.db
      .select()
      .from(companies)
      .where(eq(companies.id, result.companyId!));
    expect(company).toMatchObject({
      tenantId: result.tenantId,
      code: 'DEMO',
      baseCurrency: 'BDT',
      fiscalYearStart: 7,
    });

    const [branch] = await owner.db
      .select()
      .from(branches)
      .where(eq(branches.companyId, result.companyId!));
    expect(branch).toMatchObject({ code: 'HO', name: 'Head office' });

    const [admin] = await owner.db.select().from(users).where(eq(users.id, result.adminUserId!));
    expect(admin).toMatchObject({
      tenantId: result.tenantId,
      username: 'admin',
      email: 'admin@demo.test',
      status: 'active',
      mustChangePassword: true,
      passwordHash: 'hashed:S3cure-pass-123',
    });

    const assignments = await owner.db
      .select({
        key: roles.key,
        isSuperAdmin: roles.isSuperAdmin,
        isSystem: roles.isSystem,
        companyId: userRoles.companyId,
      })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, result.adminUserId!));
    expect(assignments).toEqual([
      { key: SUPER_ADMIN_ROLE_KEY, isSuperAdmin: true, isSystem: true, companyId: null },
    ]);

    const access = await owner.db
      .select({ companyId: userCompanyAccess.companyId, isDefault: userCompanyAccess.isDefault })
      .from(userCompanyAccess)
      .where(eq(userCompanyAccess.userId, result.adminUserId!));
    expect(access).toEqual([{ companyId: result.companyId, isDefault: true }]);
  });

  it('the app role sees the admin through withTenant (RLS)', async () => {
    const [seeded] = await owner.db
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.code, 'demo'));
    const rows = await withTenant({ db: app.db, tenantId: seeded!.id }, (tx) =>
      tx
        .select({ username: users.username })
        .from(users)
        .where(and(eq(users.tenantId, seeded!.id))),
    );
    expect(rows).toEqual([{ username: 'admin' }]);
  });

  it('a second run changes nothing — never resets the admin password', async () => {
    let hashed = 0;
    const again = await seedInstance(
      owner.db,
      { ...input, admin: { ...input.admin, password: 'Different-pass-456' } },
      { hashPassword: async (p) => (hashed++, fakeHash(p)) },
    );
    expect(again.status).toBe('already-seeded');
    expect(hashed).toBe(0);
    const [admin] = await owner.db.select().from(users).where(eq(users.id, again.adminUserId!));
    expect(admin!.passwordHash).toBe('hashed:S3cure-pass-123');
    const [{ count }] = (
      await owner.db.execute(sql`select count(*)::int as count from tenants where code = 'demo'`)
    ).rows as [{ count: number }];
    expect(count).toBe(1);
  });

  it('concurrent first runs create exactly one instance', async () => {
    const concurrent: SeedInput = { ...input, tenant: { code: 'race', name: 'Race' } };
    const results = await Promise.all([
      seedInstance(owner.db, concurrent, { hashPassword: fakeHash }),
      seedInstance(owner.db, concurrent, { hashPassword: fakeHash }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['already-seeded', 'created']);
    expect(results[0].tenantId).toBe(results[1].tenantId);
  });

  it('validates input before touching the database', async () => {
    await expect(
      seedInstance(
        owner.db,
        { ...input, tenant: { code: 'Bad Code', name: 'x' } },
        { hashPassword: fakeHash },
      ),
    ).rejects.toThrow(/lower-case/);
  });
});
