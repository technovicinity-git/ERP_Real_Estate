// `pnpm --filter @nexus/erp-api db:seed` — first-run bootstrap (P1-01): tenant, company,
// head-office branch, super-admin role and the admin user. Safe to re-run: an instance that
// is already seeded is left unchanged (the admin's password is never reset).
// Runs as the migration owner (MIGRATION_DATABASE_URL), like `db:migrate`.
import { generatePassword, hashPassword } from '@nexus/core-auth';
import { createDb, type SeedInput, seedInstance, type SeedResult } from '@nexus/db';
import { z } from 'zod';

const SeedEnvSchema = z.object({
  MIGRATION_DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  SEED_TENANT_CODE: z.string().default('main'),
  SEED_TENANT_NAME: z.string().default('Main'),
  SEED_COMPANY_CODE: z.string().default('MAIN'),
  SEED_COMPANY_NAME: z.string().default('Main Company Ltd.'),
  SEED_ADMIN_USERNAME: z.string().default('admin'),
  SEED_ADMIN_EMAIL: z.email().optional(),
  SEED_ADMIN_FULL_NAME: z.string().default('System Administrator'),
  /** Optional: when missing, a 20-character password is generated and printed once. */
  SEED_ADMIN_PASSWORD: z.string().optional(),
});

export interface SeedPlan {
  connectionString: string;
  input: SeedInput;
  /** True when the password was generated here (so it must be shown to the operator). */
  generatedPassword: boolean;
}

/** Env → what to seed. Empty strings count as "not set" (.env lines like `X=`). */
export function planSeed(env: NodeJS.ProcessEnv): SeedPlan {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const result = SeedEnvSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid seed configuration:\n${problems}`);
  }
  const e = result.data;
  const password = e.SEED_ADMIN_PASSWORD ?? generatePassword(20);
  return {
    connectionString: e.MIGRATION_DATABASE_URL,
    generatedPassword: e.SEED_ADMIN_PASSWORD === undefined,
    input: {
      tenant: { code: e.SEED_TENANT_CODE, name: e.SEED_TENANT_NAME },
      company: { code: e.SEED_COMPANY_CODE, name: e.SEED_COMPANY_NAME },
      admin: {
        username: e.SEED_ADMIN_USERNAME,
        fullName: e.SEED_ADMIN_FULL_NAME,
        password,
        ...(e.SEED_ADMIN_EMAIL ? { email: e.SEED_ADMIN_EMAIL } : {}),
      },
    },
  };
}

/** What the operator sees. The password appears only when it was generated and just used. */
export function describeResult(plan: SeedPlan, result: SeedResult): string {
  const { input } = plan;
  if (result.status === 'already-seeded') {
    return [
      `Already seeded: tenant "${input.tenant.code}" exists — nothing changed.`,
      'The admin password was NOT changed. Use password reset if it is lost.',
    ].join('\n');
  }
  const lines = [
    `Seeded tenant "${input.tenant.code}", company "${input.company.code}", branch "HO",`,
    `role "super_admin" and admin user "${input.admin.username}".`,
  ];
  if (plan.generatedPassword) {
    lines.push(
      '',
      `  Admin password (shown once): ${input.admin.password}`,
      '',
      'Store it safely. It must be changed at first login.',
    );
  } else {
    lines.push('Admin password: from SEED_ADMIN_PASSWORD. It must be changed at first login.');
  }
  return lines.join('\n');
}

export async function main(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let plan: SeedPlan;
  try {
    plan = planSeed(env);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
  const handle = createDb({ connectionString: plan.connectionString, max: 2 });
  try {
    const result = await seedInstance(handle.db, plan.input, { hashPassword });
    process.stdout.write(`${describeResult(plan, result)}\n`);
    return 0;
  } catch (error) {
    const details = (error as { details?: { path: string; message: string }[] }).details;
    const extra = details?.map((d) => `\n  - ${d.path}: ${d.message}`).join('') ?? '';
    process.stderr.write(`Seed failed: ${(error as Error).message}${extra}\n`);
    return 1;
  } finally {
    await handle.close();
  }
}
