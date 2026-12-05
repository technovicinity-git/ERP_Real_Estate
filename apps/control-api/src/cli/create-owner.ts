// `pnpm --filter @nexus/control-api vendor:create-owner -- --name "Jane" --email jane@vendor.com`
// The first Owner: prints a temporary password once. At first sign-in they must set up MFA and
// then change the password. Needs CONTROL_DATABASE_URL and CP_AUTH_SECRET_KEY.
import { parseArgs } from 'node:util';

import { MemoryCounterStore } from '@nexus/server-kit';

import { VendorAuthService } from '../auth/service.js';
import { loadConfig } from '../config.js';
import { createControlDb } from '../db/client.js';

const { values } = parseArgs({ options: { name: { type: 'string' }, email: { type: 'string' } } });
if (!values.name || !values.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
  process.stderr.write(
    'Usage: vendor:create-owner -- --name "Full Name" --email owner@example.com\n',
  );
  process.exit(1);
}
const config = loadConfig();
const database = createControlDb(config.databaseUrl, 1);
try {
  const auth = await VendorAuthService.create({
    db: database.db,
    counters: new MemoryCounterStore(),
    config: config.auth,
  });
  const { temporaryPassword } = await auth.createOwner({ name: values.name, email: values.email });
  process.stdout.write(
    `Owner ${values.email} created.\nTemporary password (shown once): ${temporaryPassword}\n` +
      'At first sign-in: set up the authenticator app, then choose a new password.\n',
  );
} finally {
  await database.close();
}
