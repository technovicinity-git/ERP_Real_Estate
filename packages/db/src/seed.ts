// First-run bootstrap of an instance (P1-01): tenant → company → head-office branch →
// system role `super_admin` → admin user → role assignment → company access.
// Runs as the migration owner (like migrations): it creates the tenant itself, before any
// tenant context exists. Idempotent: an instance that already has the tenant is left as is
// — in particular, an existing admin's password is never changed.
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { Database } from './client.js';
import { newId } from './ids.js';
import {
  branches,
  companies,
  roles,
  tenants,
  userCompanyAccess,
  userRoles,
  users,
} from './schema/core.js';

export const SUPER_ADMIN_ROLE_KEY = 'super_admin';

export const SeedInputSchema = z.object({
  tenant: z.object({
    code: z.string().regex(/^[a-z0-9][a-z0-9-]{1,31}$/, 'Use 2–32 lower-case letters, digits or -'),
    name: z.string().trim().min(1),
  }),
  company: z.object({
    code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/, 'Use 1–16 upper-case letters, digits or -'),
    name: z.string().trim().min(1),
    legalName: z.string().trim().min(1).optional(),
  }),
  branch: z
    .object({
      code: z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,15}$/),
      name: z.string().trim().min(1),
    })
    .default({ code: 'HO', name: 'Head office' }),
  admin: z.object({
    username: z
      .string()
      .regex(/^[a-z0-9._-]{3,64}$/, 'Use 3–64 lower-case letters, digits, . _ or -'),
    email: z.email().optional(),
    fullName: z.string().trim().min(1),
    /** Plain text: hashed with `deps.hashPassword`, never stored or logged. */
    password: z.string(),
  }),
});
export type SeedInput = z.input<typeof SeedInputSchema>;

export interface SeedDeps {
  /** `@nexus/core-auth` hashPassword (argon2id + policy). Injected: db must not depend on auth. */
  hashPassword: (password: string) => Promise<string>;
}

export interface SeedResult {
  status: 'created' | 'already-seeded';
  tenantId: string;
  companyId: string | null;
  adminUserId: string | null;
}

/** Serializes concurrent seed runs (two installers / replicas starting at once). */
const SEED_LOCK = sql`select pg_advisory_xact_lock(hashtext('nexus.seed'))`;

export async function seedInstance(
  db: Database,
  rawInput: SeedInput,
  deps: SeedDeps,
): Promise<SeedResult> {
  const input = SeedInputSchema.parse(rawInput);
  const existing = await findSeeded(db, input);
  if (existing) return existing;

  // Hash outside the transaction (argon2 takes ~50 ms+); also applies the password policy.
  const passwordHash = await deps.hashPassword(input.admin.password);

  return db.transaction(async (tx) => {
    await tx.execute(SEED_LOCK);
    const raced = await findSeeded(tx, input);
    if (raced) return raced;

    const tenantId = newId();
    const companyId = newId();
    const branchId = newId();
    const roleId = newId();
    const adminUserId = newId();

    await tx
      .insert(tenants)
      .values({ id: tenantId, code: input.tenant.code, name: input.tenant.name });
    await tx.insert(companies).values({
      id: companyId,
      tenantId,
      code: input.company.code,
      name: input.company.name,
      legalName: input.company.legalName ?? input.company.name,
    });
    await tx.insert(branches).values({
      id: branchId,
      tenantId,
      companyId,
      code: input.branch.code,
      name: input.branch.name,
    });
    await tx.insert(roles).values({
      id: roleId,
      tenantId,
      key: SUPER_ADMIN_ROLE_KEY,
      name: { en: 'Super Admin', bn: 'সুপার অ্যাডমিন' },
      description: 'Full access to everything the licence enables. Cannot be edited or deleted.',
      isSystem: true,
      isSuperAdmin: true,
      requireMfa: true,
    });
    await tx.insert(users).values({
      id: adminUserId,
      tenantId,
      username: input.admin.username,
      email: input.admin.email ?? null,
      fullName: input.admin.fullName,
      passwordHash,
      mustChangePassword: true,
    });
    // company_id null = the role applies in every company the user can access.
    await tx.insert(userRoles).values({ tenantId, userId: adminUserId, roleId, companyId: null });
    await tx
      .insert(userCompanyAccess)
      .values({ tenantId, userId: adminUserId, companyId, isDefault: true });

    return { status: 'created', tenantId, companyId, adminUserId } satisfies SeedResult;
  });
}

async function findSeeded(db: Database, input: z.output<typeof SeedInputSchema>) {
  const [tenant] = await db
    .select({ id: tenants.id })
    .from(tenants)
    .where(eq(tenants.code, input.tenant.code));
  if (!tenant) return null;
  const [company] = await db
    .select({ id: companies.id })
    .from(companies)
    .where(
      and(
        eq(companies.tenantId, tenant.id),
        eq(companies.code, input.company.code),
        isNull(companies.deletedAt),
      ),
    );
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.tenantId, tenant.id),
        sql`lower(${users.username}) = ${input.admin.username}`,
        isNull(users.deletedAt),
      ),
    );
  return {
    status: 'already-seeded',
    tenantId: tenant.id,
    companyId: company?.id ?? null,
    adminUserId: admin?.id ?? null,
  } satisfies SeedResult;
}
