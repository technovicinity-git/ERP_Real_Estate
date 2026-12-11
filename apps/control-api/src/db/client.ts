// Control database client (drizzle over node-postgres) and its migrations.
import { fileURLToPath } from 'node:url';

import { runMigrations } from '@nexus/db';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import * as schema from './schema.js';

export type ControlDb = NodePgDatabase<typeof schema>;
export type ControlTx = Parameters<Parameters<ControlDb['transaction']>[0]>[0];

export interface ControlDbHandle {
  db: ControlDb;
  close(): Promise<void>;
}

export function createControlDb(connectionString: string, max = 10): ControlDbHandle {
  const pool = new pg.Pool({ connectionString, max });
  // An idle connection dying (database restart) must not crash the process.
  pool.on('error', (error) => {
    process.stderr.write(`[control-api] idle database connection failed: ${error.message}\n`);
  });
  return { db: drizzle({ client: pool, schema }), close: () => pool.end() };
}

export const CONTROL_MIGRATIONS_FOLDER = fileURLToPath(
  new URL('../../migrations', import.meta.url),
);

/** Applies the control plane's migrations (owner connection; never the runtime's core). */
export function migrateControlDb(ownerUrl: string): Promise<string[]> {
  return runMigrations({
    connectionString: ownerUrl,
    core: false,
    modules: [{ key: 'control', folder: CONTROL_MIGRATIONS_FOLDER }],
  });
}
