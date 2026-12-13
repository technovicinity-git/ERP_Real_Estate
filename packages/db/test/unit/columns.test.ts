import { getTableConfig, pgTable, text } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';

import { standardColumns, tenantIsolation } from '../../src/columns.js';
import { companies, tenants } from '../../src/schema/core.js';

const TENANT_COLUMNS = [
  'id',
  'tenant_id',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'version',
  'deleted_at',
  'cf',
];

const describeColumns = (table: Parameters<typeof getTableConfig>[0]) =>
  Object.fromEntries(
    getTableConfig(table).columns.map((c) => [
      c.name,
      { type: c.getSQLType(), notNull: c.notNull, hasDefault: c.hasDefault, primary: c.primary },
    ]),
  );

describe('standardColumns (docs/06 §1)', () => {
  const tenantTable = pgTable('t_tenant', { ...standardColumns(), name: text('name') });
  const companyTable = pgTable('t_company', {
    ...standardColumns({ companyScoped: true }),
    name: text('name'),
  });

  it('adds exactly the standard columns to tenant-scoped tables', () => {
    expect(Object.keys(describeColumns(tenantTable))).toEqual([...TENANT_COLUMNS, 'name']);
  });

  it('adds company_id only to company-scoped tables', () => {
    const cols = describeColumns(companyTable);
    expect(Object.keys(cols)).toEqual([...TENANT_COLUMNS, 'company_id', 'name']);
    expect(cols['company_id']).toMatchObject({ type: 'uuid', notNull: true });
  });

  it('uses the documented types, defaults and nullability', () => {
    expect(describeColumns(tenantTable)).toMatchObject({
      id: { type: 'uuid', notNull: true, primary: true, hasDefault: true },
      tenant_id: { type: 'uuid', notNull: true, hasDefault: false },
      created_at: { type: 'timestamp with time zone', notNull: true, hasDefault: true },
      created_by: { type: 'uuid', notNull: false },
      updated_at: { type: 'timestamp with time zone', notNull: true, hasDefault: true },
      updated_by: { type: 'uuid', notNull: false },
      version: { type: 'integer', notNull: true, hasDefault: true },
      deleted_at: { type: 'timestamp with time zone', notNull: false },
      cf: { type: 'jsonb', notNull: true, hasDefault: true },
    });
  });

  it('generates a uuidv7 id by default', () => {
    const id = getTableConfig(tenantTable).columns.find((c) => c.name === 'id');
    expect(id?.defaultFn?.()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
  });
});

describe('tenantIsolation', () => {
  it('builds a permissive policy for all commands, to the app role', () => {
    const policy = tenantIsolation();
    expect(policy).toMatchObject({ name: 'tenant_isolation', as: 'permissive', for: 'all' });
    expect(policy.using).toBeDefined();
    expect(policy.withCheck).toBeDefined();
  });

  it('is applied, with RLS enabled, to the core tables', () => {
    for (const table of [tenants, companies]) {
      const config = getTableConfig(table);
      expect(config.enableRLS).toBe(true);
      expect(config.policies.map((p) => p.name)).toEqual(['tenant_isolation']);
    }
  });
});
