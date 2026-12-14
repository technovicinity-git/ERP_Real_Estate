// Migration runner (docs/06-DATABASE-SCHEMA.md §1.1, docs/02-ARCHITECTURE.md §2).
// Core migrations run first, then each enabled module's, in the order given. Every folder
// has its own journal table, so modules migrate independently and a disabled module's
// migrations never run. A session advisory lock serializes concurrent runners.
import { fileURLToPath } from 'node:url';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

export const CORE_MIGRATIONS_FOLDER = fileURLToPath(new URL('../migrations', import.meta.url));
export const MIGRATIONS_SCHEMA = 'drizzle';

/** Arbitrary constant key for pg_advisory_lock ("NEXUSMIG" in ASCII). */
const MIGRATION_LOCK_KEY = '5639413233818835271';

const MODULE_KEY = /^[a-z][a-z0-9_]{0,40}$/;

export interface MigrationModule {
  /** Module key, e.g. `real_estate`. Names the journal table `__migrations_<key>`. */
  key: string;
  /** Folder with drizzle-kit migrations (`meta/_journal.json` + `.sql` files). */
  folder: string;
}

export interface RunMigrationsOptions {
  /** Owner/migrator connection (MIGRATION_DATABASE_URL), never the app role. */
  connectionString: string;
  /** Enabled modules, in dependency order. Core always runs first. */
  modules?: MigrationModule[];
  /** false: only `modules` (another database, e.g. the control plane's). Default true. */
  core?: boolean;
}

/**
 * List search under row-level security (P9-09). PostgreSQL evaluates a condition before the RLS
 * policy only when its function is LEAKPROOF; `ILIKE` (`texticlike`) is not marked so, which
 * keeps the trigram search indexes unused and every `?q=` search a scan of the whole table
 * (2 s on 2.5M vouchers). `texticlike` has no side effects and its only errors come from the
 * pattern, never from row data, so marking it leaks nothing. A catalog flag is not in a
 * `pg_dump`, so this runs on every migration (restores included). Needs a superuser — the
 * runtime's migration role is one; elsewhere search still works, unindexed.
 */
export async function allowIndexedSearch(client: pg.Client): Promise<boolean> {
  const { rows } = await client.query<{ rolsuper: boolean }>(
    'select rolsuper from pg_roles where rolname = current_user',
  );
  if (!rows[0]?.rolsuper) return false;
  await client.query('alter function pg_catalog.texticlike(text, text) leakproof');
  return true;
}

export function journalTable(key: string): string {
  return `__migrations_${key}`;
}

/** Applies all pending migrations. Returns the keys of the folders it processed. */
export async function runMigrations(options: RunMigrationsOptions): Promise<string[]> {
  const folders: MigrationModule[] = [
    ...(options.core === false ? [] : [{ key: 'core', folder: CORE_MIGRATIONS_FOLDER }]),
    ...(options.modules ?? []),
  ];
  for (const { key } of folders) {
    if (!MODULE_KEY.test(key)) throw new Error(`Invalid migration module key "${key}"`);
  }
  if (new Set(folders.map((f) => f.key)).size !== folders.length) {
    throw new Error('Duplicate migration module key');
  }

  // One connection: the advisory lock is held by the session that runs the migrations.
  const client = new pg.Client({ connectionString: options.connectionString });
  await client.connect();
  try {
    await client.query('select pg_advisory_lock($1::bigint)', [MIGRATION_LOCK_KEY]);
    try {
      const db = drizzle({ client });
      for (const { key, folder } of folders) {
        await migrate(db, {
          migrationsFolder: folder,
          migrationsSchema: MIGRATIONS_SCHEMA,
          migrationsTable: journalTable(key),
        });
      }
      if (options.core !== false) await allowIndexedSearch(client);
    } finally {
      await client.query('select pg_advisory_unlock($1::bigint)', [MIGRATION_LOCK_KEY]);
    }
  } finally {
    await client.end();
  }
  return folders.map((f) => f.key);
}
