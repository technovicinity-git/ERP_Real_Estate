// AC (P1-06): audit_log is partitioned by month, partitions are created ahead automatically
// (idempotently), and the app role can't UPDATE (or DELETE/TRUNCATE) audit rows — not through
// the parent, not through a partition. Also: an upgrade from 0008 keeps every row and id.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ensureAuditPartitions } from '../../src/audit-partitions.js';
import { createDb, type DbHandle } from '../../src/client.js';
import { newId } from '../../src/ids.js';
import {
  CORE_MIGRATIONS_FOLDER,
  journalTable,
  MIGRATIONS_SCHEMA,
  runMigrations,
} from '../../src/migrate.js';
import { pgErrorCode, startTestDatabase, type TestDatabase } from '../support/postgres.js';

const T1 = newId();
const T2 = newId();

let pg16: TestDatabase;
let owner: DbHandle;
let app: DbHandle;
let preIds: number[] = [];

const monthName = (d: Date) =>
  `audit_log_y${d.getUTCFullYear()}m${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const addMonths = (d: Date, n: number) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));

/** Applies the core migrations up to and including `lastTag` (an upgrade starting point). */
async function migrateUpTo(connectionString: string, lastTag: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-mig-'));
  try {
    cpSync(CORE_MIGRATIONS_FOLDER, dir, { recursive: true });
    const journalPath = path.join(dir, 'meta', '_journal.json');
    const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as {
      entries: { tag: string }[];
    };
    const last = journal.entries.findIndex((e) => e.tag === lastTag);
    journal.entries = journal.entries.slice(0, last + 1);
    writeFileSync(journalPath, JSON.stringify(journal));
    const client = new pg.Client({ connectionString });
    await client.connect();
    try {
      await migrate(drizzle({ client }), {
        migrationsFolder: dir,
        migrationsSchema: MIGRATIONS_SCHEMA,
        migrationsTable: journalTable('core'),
      });
    } finally {
      await client.end();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

beforeAll(async () => {
  pg16 = await startTestDatabase();
  // Upgrade path: rows written before 0009 (one of them months old) must survive the move.
  await migrateUpTo(pg16.ownerUrl, '0008_access_control_2');
  owner = createDb({ connectionString: pg16.ownerUrl });
  const { rows } = await owner.pool.query<{ id: string }>(
    `insert into audit_log (tenant_id, action, entity, at) values
       ($1, 'login', 'user', now() - interval '5 months'),
       ($1, 'create', 'thing', now())
     returning id`,
    [T1],
  );
  preIds = rows.map((r) => Number(r.id));
  await runMigrations({ connectionString: pg16.ownerUrl });
  app = createDb({ connectionString: pg16.appUrl, max: 1 });
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg16?.stop();
});

/** As the app role, in tenant `tenant`. */
async function asApp<T>(tenant: string, sql: string, params: unknown[] = []) {
  const client = await app.pool.connect();
  try {
    await client.query('begin');
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenant]);
    const result = await client.query<T & pg.QueryResultRow>(sql, params);
    await client.query('commit');
    return result.rows;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

const partitions = async () =>
  (
    await owner.pool.query<{ name: string }>(
      `select c.relname as name from pg_inherits i
         join pg_class c on c.oid = i.inhrelid
         join pg_class p on p.oid = i.inhparent
        where p.relname = 'audit_log' order by 1`,
    )
  ).rows.map((r) => r.name);

const failsWith = async (p: Promise<unknown>, code: string) => {
  const error = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, 'expected an error').not.toBeNull();
  expect(pgErrorCode(error)).toBe(code);
};

describe('partitioning (AC: monthly partitions auto-created)', () => {
  it('audit_log is partitioned by range of `at`, with a default partition', async () => {
    const { rows } = await owner.pool.query<{ kind: string; key: string }>(
      `select c.relkind as kind, pg_get_partkeydef(c.oid) as key
         from pg_class c where c.relname = 'audit_log'`,
    );
    expect(rows[0]).toEqual({ kind: 'p', key: 'RANGE (at)' });
    expect(await partitions()).toContain('audit_log_default');
  });

  it('the migration created months from the oldest row to 12 months ahead', async () => {
    const now = new Date();
    const names = await partitions();
    for (let n = -5; n <= 12; n++) expect(names).toContain(monthName(addMonths(now, n)));
  });

  it('kept old rows and ids; new ids continue after them', async () => {
    const { rows } = await owner.pool.query<{ id: string; part: string }>(
      `select id, tableoid::regclass::text as part from audit_log where id = any($1) order by id`,
      [preIds],
    );
    expect(rows.map((r) => Number(r.id))).toEqual(preIds);
    expect(rows.map((r) => r.part)).toEqual([
      monthName(addMonths(new Date(), -5)),
      monthName(new Date()),
    ]);
    const [fresh] = await asApp<{ id: string }>(
      T1,
      `insert into audit_log (tenant_id, action) values ($1, 'login') returning id`,
      [T1],
    );
    expect(Number(fresh!.id)).toBeGreaterThan(Math.max(...preIds));
  });

  it('ensureAuditPartitions (as the app role) is idempotent and extends ahead', async () => {
    expect(await ensureAuditPartitions(app.db, 12)).toEqual({ created: [], blocked: [] });
    const result = await ensureAuditPartitions(app.db, 15);
    expect(result.created).toEqual([13, 14, 15].map((n) => monthName(addMonths(new Date(), n))));
    expect((await ensureAuditPartitions(app.db, 15)).created).toEqual([]);
  });

  it('a row lands in its month; a far-future row falls into the default and is reported', async () => {
    const far = addMonths(new Date(), 40);
    await asApp(T1, `insert into audit_log (tenant_id, action, at) values ($1, 'login', $2)`, [
      T1,
      far.toISOString(),
    ]);
    const { rows } = await owner.pool.query<{ part: string }>(
      `select tableoid::regclass::text as part from audit_log where at = $1`,
      [far.toISOString()],
    );
    expect(rows[0]?.part).toBe('audit_log_default');
    // That month can't get a partition while its rows sit in the default: reported, not failed.
    const result = await ensureAuditPartitions(app.db, 0, far.toISOString().slice(0, 10));
    expect(result.blocked).toEqual([monthName(far)]);
  });

  it('refuses a silly horizon', async () => {
    await expect(ensureAuditPartitions(app.db, 500)).rejects.toThrow();
  });
});

describe('append-only (AC: the app role cannot UPDATE)', () => {
  it('the app role can insert and read its tenant’s rows only', async () => {
    await asApp(T2, `insert into audit_log (tenant_id, action) values ($1, 'logout')`, [T2]);
    const t2 = await asApp<{ tenant_id: string }>(T2, `select tenant_id from audit_log`);
    expect(new Set(t2.map((r) => r.tenant_id))).toEqual(new Set([T2]));
  });

  it.each([
    ['UPDATE', `update audit_log set action = 'logout'`],
    ['DELETE', `delete from audit_log`],
    ['TRUNCATE', `truncate audit_log`],
  ])('%s through the parent → permission denied', async (_what, statement) => {
    await failsWith(asApp(T1, statement), '42501');
  });

  it('partitions are closed to the app role (no direct SELECT/UPDATE/DELETE)', async () => {
    const part = monthName(new Date());
    for (const statement of [
      `select * from ${part}`,
      `update ${part} set action = 'logout'`,
      `delete from ${part}`,
      `select * from audit_log_default`,
    ]) {
      await failsWith(asApp(T1, statement), '42501');
    }
    const { rows } = await owner.pool.query<{ name: string; rls: boolean }>(
      `select c.relname as name, c.relrowsecurity as rls from pg_inherits i
         join pg_class c on c.oid = i.inhrelid join pg_class p on p.oid = i.inhparent
        where p.relname = 'audit_log'`,
    );
    expect(rows.every((r) => r.rls)).toBe(true);
    const grants = await owner.pool.query(
      `select table_name from information_schema.role_table_grants
        where grantee = 'nexus_app' and table_name like 'audit_log_%'`,
    );
    expect(grants.rows).toEqual([]);
  });

  it('even the owner can’t change or delete rows (trigger on every partition)', async () => {
    await failsWith(owner.pool.query(`update audit_log set action = 'logout'`), '42501');
    await failsWith(owner.pool.query(`delete from audit_log`), '42501');
    await failsWith(owner.pool.query(`delete from ${monthName(new Date())}`), '42501');
    await failsWith(owner.pool.query(`truncate audit_log`), '42501');
  });
});
