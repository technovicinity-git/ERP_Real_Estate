// Database client: drizzle over a node-postgres pool.
// The app connects with DATABASE_URL as `nexus_api` (not an owner or superuser), so RLS
// applies. Migrations use MIGRATION_DATABASE_URL (the owner) — see migrate.ts.
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import * as schema from './schema/index.js';

export type Schema = typeof schema;
export type Database = NodePgDatabase<Schema>;

export interface DbHandle {
  db: Database;
  pool: pg.Pool;
  close(): Promise<void>;
}

export type CreateDbOptions = { connectionString: string; max?: number } | { pool: pg.Pool };

export function createDb(options: CreateDbOptions): DbHandle {
  const pool =
    'pool' in options
      ? options.pool
      : new pg.Pool({ connectionString: options.connectionString, max: options.max ?? 10 });
  const db = drizzle({ client: pool, schema });
  return { db, pool, close: () => pool.end() };
}
