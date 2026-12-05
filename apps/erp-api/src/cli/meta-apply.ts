// `pnpm --filter @nexus/erp-api meta:apply <package.json>` — installs a config package with the
// owner connection (until the agent does it, P3). Signature checks come with P3 packages.
import { readFile } from 'node:fs/promises';

import { createDb, tenants } from '@nexus/db';

import { applyPackage } from '../metadata/apply.js';
import { loadModules } from '../modules/registry.js';

const connectionString = process.env['MIGRATION_DATABASE_URL'];
const file = process.argv[2];
if (!connectionString || !file) {
  process.stderr.write('Usage: MIGRATION_DATABASE_URL=… meta:apply <package.json>\n');
  process.exit(1);
}

const owner = createDb({ connectionString });
try {
  const overlay: unknown = JSON.parse(await readFile(file, 'utf8'));
  const [tenant] = await owner.db.select({ id: tenants.id }).from(tenants).limit(1);
  if (!tenant) throw new Error('No tenant: run db:seed first');
  const result = await applyPackage(
    { ownerDb: owner.db, modules: loadModules() },
    { tenantId: tenant.id, overlay, installedBy: 'cli' },
  );
  process.stdout.write(
    `Installed package v${result.version} (${result.hash.slice(0, 12)}): ${result.ddl.length} DDL statement(s), ${result.warnings.length} warning(s)\n`,
  );
  for (const w of result.warnings) process.stdout.write(`  warning: ${w.message}\n`);
} catch (error) {
  const e = error as { message?: string; details?: { path: string; message: string }[] };
  process.stderr.write(`Install failed: ${e.message ?? String(error)}\n`);
  for (const d of e.details ?? []) process.stderr.write(`  - ${d.path}: ${d.message}\n`);
  process.exitCode = 1;
} finally {
  await owner.close();
}
