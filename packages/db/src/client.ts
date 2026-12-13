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

/**
 * Called when an idle pooled connection fails (e.g. the database restarts). The pool has
 * already discarded that connection and the next query opens a new one, so this is only
 * for logging.
 */
export type PoolErrorHandler = (error: Error) => void;

export type CreateDbOptions = ({ connectionString: string; max?: number } | { pool: pg.Pool }) & {
  onPoolError?: PoolErrorHandler;
};

const defaultPoolErrorHandler: PoolErrorHandler = (error) => {
  process.stderr.write(`[@nexus/db] idle database connection failed: ${error.message}\n`);
};

export function createDb(options: CreateDbOptions): DbHandle {
  const pool =
    'pool' in options
      ? options.pool
      : new pg.Pool({ connectionString: options.connectionString, max: options.max ?? 10 });
  // node-postgres emits 'error' on the pool when an idle client dies. Without a listener
  // Node treats it as unhandled and terminates the process — so a database restart would
  // crash the API. Always listen.
  pool.on('error', options.onPoolError ?? defaultPoolErrorHandler);
  const db = drizzle({ client: pool, schema });
  return { db, pool, close: () => pool.end() };
}
