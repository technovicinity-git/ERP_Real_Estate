// P1-01: the seed command's configuration and what it prints.
import { describe, expect, it } from 'vitest';

import { describeResult, planSeed } from '../../src/cli/seed.js';

const URL = 'postgres://nexus:pw@localhost:5432/nexus';

describe('planSeed', () => {
  it('uses defaults and generates a password when none is set', () => {
    const plan = planSeed({ MIGRATION_DATABASE_URL: URL });
    expect(plan.generatedPassword).toBe(true);
    expect(plan.input.admin.password).toHaveLength(20);
    expect(plan.input).toMatchObject({
      tenant: { code: 'main' },
      company: { code: 'MAIN' },
      admin: { username: 'admin', fullName: 'System Administrator' },
    });
  });

  it('takes SEED_* values, and treats empty ones as unset', () => {
    const plan = planSeed({
      MIGRATION_DATABASE_URL: URL,
      SEED_TENANT_CODE: 'acme',
      SEED_COMPANY_CODE: 'ACME',
      SEED_COMPANY_NAME: 'Acme Developers Ltd.',
      SEED_ADMIN_EMAIL: 'it@acme.test',
      SEED_ADMIN_PASSWORD: 'Given-password-1',
      SEED_TENANT_NAME: '',
    });
    expect(plan.generatedPassword).toBe(false);
    expect(plan.input).toMatchObject({
      tenant: { code: 'acme', name: 'Main' },
      company: { code: 'ACME', name: 'Acme Developers Ltd.' },
      admin: { email: 'it@acme.test', password: 'Given-password-1' },
    });
  });

  it('lists every problem at once', () => {
    expect(() => planSeed({ SEED_ADMIN_EMAIL: 'nope' })).toThrow(
      /MIGRATION_DATABASE_URL[\s\S]*SEED_ADMIN_EMAIL/,
    );
  });
});

describe('describeResult', () => {
  const generated = planSeed({ MIGRATION_DATABASE_URL: URL });
  const given = planSeed({ MIGRATION_DATABASE_URL: URL, SEED_ADMIN_PASSWORD: 'Given-password-1' });
  const created = { status: 'created', tenantId: 't', companyId: 'c', adminUserId: 'u' } as const;

  it('shows a generated password exactly once, with the change-at-first-login note', () => {
    const out = describeResult(generated, created);
    expect(out).toContain(`Admin password (shown once): ${generated.input.admin.password}`);
    expect(out).toContain('changed at first login');
  });

  it('never prints a password that came from the environment', () => {
    expect(describeResult(given, created)).not.toContain('Given-password-1');
  });

  it('a re-run says nothing changed and shows no password', () => {
    const out = describeResult(generated, { ...created, status: 'already-seeded' });
    expect(out).toContain('nothing changed');
    expect(out).not.toContain(generated.input.admin.password);
  });
});
