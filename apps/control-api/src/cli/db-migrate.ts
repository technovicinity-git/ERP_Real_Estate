// `pnpm --filter @nexus/control-api db:migrate` — applies the control plane migrations as the
// owner (CONTROL_MIGRATION_DATABASE_URL).
import { migrateControlDb } from '../db/client.js';

const url = process.env['CONTROL_MIGRATION_DATABASE_URL'];
if (!url) {
  process.stderr.write('CONTROL_MIGRATION_DATABASE_URL is not set\n');
  process.exit(1);
}
await migrateControlDb(url);
process.stdout.write('Control plane migrations applied\n');
