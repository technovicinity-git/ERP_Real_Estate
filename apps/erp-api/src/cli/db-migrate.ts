// `pnpm --filter @nexus/erp-api db:migrate` — core migrations, then the migrations of every
// module the license enables (or enabled before, so its tables stay current) (P2-03).
// `--core-only`: just the core schema — a fresh install needs it before the license can be activated
// (the fingerprint reads the database identity from core), and activation before the modules (P9-05).
import { runMigrations } from '@nexus/db';

import { migrationModules } from '../modules/registry.js';
import { cliModules } from './license.js';

// Startup in an async function, not top-level await: release builds are CommonJS bundles
// compiled to V8 bytecode (docs/05 §2.1, P9-01).
async function main(): Promise<void> {
  const connectionString = process.env['MIGRATION_DATABASE_URL'];
  if (!connectionString) {
    process.stderr.write('MIGRATION_DATABASE_URL is not set (see .env.example)\n');
    process.exit(1);
  }

  try {
    const coreOnly = process.argv.includes('--core-only');
    const applied = await runMigrations({
      connectionString,
      modules: coreOnly ? [] : migrationModules(await cliModules()),
    });
    process.stdout.write(`Migrations up to date: ${applied.join(', ')}\n`);
  } catch (error) {
    process.stderr.write(
      `Migration failed: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exit(1);
  }
}

void main();
