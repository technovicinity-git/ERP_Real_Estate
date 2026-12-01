// AC (P0-04): migrations create the core tables, with RLS and the app role set up.
import { fileURLToPath } from 'node:url';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { journalTable, MIGRATIONS_SCHEMA, runMigrations } from '../../src/migrate.js';
import { startTestDatabase, type TestDatabase } from '../support/postgres.js';

const DEMO_MODULE = fileURLToPath(new URL('../fixtures/module-demo', import.meta.url));

let db: TestDatabase;
let client: pg.Client;

const query = async <T extends pg.QueryResultRow>(text: string, values: unknown[] = []) =>
  (await client.query<T>(text, values)).rows;

beforeAll(async () => {
  db = await startTestDatabase();
  await runMigrations({ connectionString: db.ownerUrl });
  client = new pg.Client({ connectionString: db.ownerUrl });
  await client.connect();
});

afterAll(async () => {
  await client?.end();
  await db?.stop();
});

describe('core migrations', () => {
  it('create tenants and companies', async () => {
    const rows = await query<{ table_name: string }>(
      `select table_name from information_schema.tables
        where table_schema = 'public' order by table_name`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(['companies', 'tenants']);
  });

  it('give companies every standard column (docs/06 §1) with the right types', async () => {
    const rows = await query<{ column_name: string; data_type: string; is_nullable: string }>(
      `select column_name, data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'companies'`,
    );
    const col = (name: string) => rows.find((r) => r.column_name === name);
    expect(col('id')).toMatchObject({ data_type: 'uuid', is_nullable: 'NO' });
    expect(col('tenant_id')).toMatchObject({ data_type: 'uuid', is_nullable: 'NO' });
    expect(col('created_at')).toMatchObject({
      data_type: 'timestamp with time zone',
      is_nullable: 'NO',
    });
    expect(col('created_by')).toMatchObject({ data_type: 'uuid', is_nullable: 'YES' });
    expect(col('updated_at')).toMatchObject({ data_type: 'timestamp with time zone' });
    expect(col('updated_by')).toMatchObject({ data_type: 'uuid' });
    expect(col('version')).toMatchObject({ data_type: 'integer', is_nullable: 'NO' });
    expect(col('deleted_at')).toMatchObject({
      data_type: 'timestamp with time zone',
      is_nullable: 'YES',
    });
    expect(col('cf')).toMatchObject({ data_type: 'jsonb', is_nullable: 'NO' });
  });

  it('enable RLS with a tenant_isolation policy for the app role on both tables', async () => {
    const rls = await query<{ relname: string; relrowsecurity: boolean }>(
      `select relname, relrowsecurity from pg_class
        where relname in ('tenants', 'companies') order by relname`,
    );
    expect(rls).toEqual([
      { relname: 'companies', relrowsecurity: true },
      { relname: 'tenants', relrowsecurity: true },
    ]);
    const policies = await query<{ tablename: string; policyname: string; roles: string }>(
      `select tablename, policyname, roles::text from pg_policies order by tablename`,
    );
    expect(policies).toEqual([
      { tablename: 'companies', policyname: 'tenant_isolation', roles: '{nexus_app}' },
      { tablename: 'tenants', policyname: 'tenant_isolation', roles: '{nexus_app}' },
    ]);
  });

  it('the app login role is not a superuser, cannot bypass RLS and owns nothing', async () => {
    const [role] = await query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      `select rolsuper, rolbypassrls from pg_roles where rolname = 'nexus_api'`,
    );
    expect(role).toEqual({ rolsuper: false, rolbypassrls: false });
    const owned = await query(
      `select tablename from pg_tables where schemaname = 'public' and tableowner = 'nexus_api'`,
    );
    expect(owned).toEqual([]);
  });

  it('grant data privileges but no DDL to the app role', async () => {
    const [privs] = await query<Record<string, boolean>>(
      `select has_table_privilege('nexus_api', 'companies', 'SELECT') as sel,
              has_table_privilege('nexus_api', 'companies', 'INSERT') as ins,
              has_table_privilege('nexus_api', 'companies', 'TRUNCATE') as trunc,
              has_schema_privilege('nexus_api', 'public', 'CREATE') as create_in_public`,
    );
    expect(privs).toEqual({ sel: true, ins: true, trunc: false, create_in_public: false });
  });

  it('record each applied migration in the core journal', async () => {
    const rows = await query(`select hash from ${MIGRATIONS_SCHEMA}."${journalTable('core')}"`);
    expect(rows).toHaveLength(2);
  });
});

describe('runner', () => {
  it('is idempotent: a re-run applies nothing', async () => {
    await runMigrations({ connectionString: db.ownerUrl });
    const rows = await query(`select 1 from ${MIGRATIONS_SCHEMA}."${journalTable('core')}"`);
    expect(rows).toHaveLength(2);
  });

  it('serializes concurrent runners with an advisory lock', async () => {
    const runs = await Promise.all(
      Array.from({ length: 3 }, () =>
        runMigrations({
          connectionString: db.ownerUrl,
          modules: [{ key: 'demo', folder: DEMO_MODULE }],
        }),
      ),
    );
    expect(runs).toEqual(Array.from({ length: 3 }, () => ['core', 'demo']));
    const rows = await query(`select 1 from ${MIGRATIONS_SCHEMA}."${journalTable('demo')}"`);
    expect(rows).toHaveLength(1);
  });

  it('runs module migrations with their own journal, and the app role can use new tables', async () => {
    const [row] = await query<{ exists: boolean; sel: boolean }>(
      `select to_regclass('public.demo_items') is not null as exists,
              has_table_privilege('nexus_api', 'demo_items', 'SELECT') as sel`,
    );
    expect(row).toEqual({ exists: true, sel: true });
  });

  it.each([
    [[{ key: 'Bad-Key', folder: DEMO_MODULE }], 'Invalid migration module key'],
    [[{ key: 'core', folder: DEMO_MODULE }], 'Duplicate migration module key'],
  ])('rejects invalid module lists (%#)', async (modules, message) => {
    await expect(runMigrations({ connectionString: db.ownerUrl, modules })).rejects.toThrow(
      message,
    );
  });
});
