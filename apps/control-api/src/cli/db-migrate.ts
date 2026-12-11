// `pnpm --filter @nexus/control-api db:migrate` — applies the control plane migrations as the
// owner (CONTROL_MIGRATION_DATABASE_URL).
import { migrateControlDb } from '../db/client.js';
import { requireEnv } from './args.js';

await migrateControlDb(requireEnv('CONTROL_MIGRATION_DATABASE_URL'));
process.stdout.write('Control plane migrations applied\n');
