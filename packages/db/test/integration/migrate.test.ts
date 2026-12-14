// AC (P0-04): migrations create the core tables, with RLS and the app role set up.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { journalTable, MIGRATIONS_SCHEMA, runMigrations } from '../../src/migrate.js';
import { startTestDatabase, type TestDatabase } from '../support/postgres.js';

const DEMO_MODULE = fileURLToPath(new URL('../fixtures/module-demo', import.meta.url));
/** Every SQL file in migrations/ is one journal entry. */
const CORE_MIGRATIONS = readdirSync(
  fileURLToPath(new URL('../../migrations', import.meta.url)),
).filter((f) => f.endsWith('.sql')).length;
const CORE_TABLES = [
  'async_jobs',
  'attachments',
  'audit_log',
  'automation_runs',
  'branches',
  'companies',
  'delegations',
  'feedback',
  'files',
  'integration_providers',
  'integrity_state',
  'job_runs',
  'license_clock',
  'message_log',
  'message_templates',
  'meta_ddl_log',
  'meta_packages',
  'notifications',
  'number_series',
  'number_series_counters',
  'outbox_events',
  'password_reset_codes',
  'print_renders',
  'rbac_change_log',
  'record_comments',
  'report_schedules',
  'role_field_access',
  'role_permissions',
  'roles',
  'sessions',
  'setting_values',
  'sod_rules',
  'tenants',
  'user_company_access',
  'user_data_assignments',
  'user_invitations',
  'user_permission_overrides',
  'user_recovery_codes',
  'user_roles',
  'user_views',
  'users',
  'workflow_history',
  'workflow_requests',
];

/** Instance-wide tables: RLS on, no policy, no grants — the app role can't touch them. */
const INSTANCE_TABLES = ['integrity_state', 'license_clock', 'meta_ddl_log'];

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
  it('create the core tables (06 §2)', async () => {
    const rows = await query<{ table_name: string }>(
      // Top-level tables only: audit_log's monthly partitions are covered by audit-partitions.test.
      `select t.table_name from information_schema.tables t
         join pg_class c on c.relname = t.table_name
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = t.table_schema
        where t.table_schema = 'public' and not c.relispartition order by t.table_name`,
    );
    expect(rows.map((r) => r.table_name)).toEqual(CORE_TABLES);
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

  it('enable RLS with a tenant_isolation policy for the app role on EVERY table', async () => {
    // Any future table without RLS fails here (06 §1: RLS on all tenant tables).
    const rls = await query<{ relname: string; relrowsecurity: boolean }>(
      `select c.relname, c.relrowsecurity from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
        order by c.relname`,
    );
    expect(rls).toEqual(CORE_TABLES.map((relname) => ({ relname, relrowsecurity: true })));
    const policies = await query<{ tablename: string; policyname: string; roles: string }>(
      `select tablename, policyname, roles::text from pg_policies
        where schemaname = 'public' order by tablename`,
    );
    expect(policies).toEqual(
      CORE_TABLES.filter((t) => !INSTANCE_TABLES.includes(t)).map((tablename) => ({
        tablename,
        policyname: 'tenant_isolation',
        roles: '{nexus_app}',
      })),
    );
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
              has_schema_privilege('nexus_api', 'public', 'CREATE') as create_in_public,
              has_table_privilege('nexus_api', 'meta_ddl_log', 'SELECT') as ddl_log`,
    );
    expect(privs).toEqual({
      sel: true,
      ins: true,
      trunc: false,
      create_in_public: false,
      ddl_log: false,
    });
  });

  it('record each applied migration in the core journal', async () => {
    const rows = await query(`select hash from ${MIGRATIONS_SCHEMA}."${journalTable('core')}"`);
    expect(rows).toHaveLength(CORE_MIGRATIONS);
  });
});

describe('runner', () => {
  it('is idempotent: a re-run applies nothing', async () => {
    await runMigrations({ connectionString: db.ownerUrl });
    const rows = await query(`select 1 from ${MIGRATIONS_SCHEMA}."${journalTable('core')}"`);
    expect(rows).toHaveLength(CORE_MIGRATIONS);
  });

  it('marks ILIKE leakproof, so search indexes work under RLS (P9-09)', async () => {
    await query('alter function pg_catalog.texticlike(text, text) not leakproof');
    await runMigrations({ connectionString: db.ownerUrl });
    const rows = await query(`select proleakproof from pg_proc where proname = 'texticlike'`);
    expect(rows).toEqual([{ proleakproof: true }]);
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
