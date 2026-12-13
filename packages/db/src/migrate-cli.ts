// `pnpm --filter @nexus/db db:migrate` — applies core migrations using MIGRATION_DATABASE_URL.
// Module migrations are added by the module loader (P2-03).
import { runMigrations } from './migrate.js';

const connectionString = process.env['MIGRATION_DATABASE_URL'];
if (!connectionString) {
  process.stderr.write('MIGRATION_DATABASE_URL is not set (see .env.example)\n');
  process.exit(1);
}

try {
  const applied = await runMigrations({ connectionString });
  process.stdout.write(`Migrations up to date: ${applied.join(', ')}\n`);
} catch (error) {
  process.stderr.write(
    `Migration failed: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exit(1);
}
