// `pnpm --filter @nexus/control-api signing:new-key -- --purpose license` — creates a new Ed25519
// key for a purpose and makes it the active signing key (rotation; old keys keep verifying).
// Keys live in CP_SIGNING_DIR (default ./data/signing) — keep that folder in an encrypted vault.
import { parseArgs } from 'node:util';

import { generateSigningKey, SIGNING_PURPOSES, type SigningPurpose } from '../signing/keyring.js';

const { values } = parseArgs({ options: { purpose: { type: 'string' }, dir: { type: 'string' } } });
const purpose = values.purpose as SigningPurpose | undefined;
if (!purpose || !SIGNING_PURPOSES.includes(purpose)) {
  process.stderr.write(
    `Usage: signing:new-key -- --purpose ${SIGNING_PURPOSES.join('|')} [--dir path]\n`,
  );
  process.exit(1);
}
const dir = values.dir ?? process.env['CP_SIGNING_DIR'] ?? './data/signing';
const kid = generateSigningKey(dir, purpose);
process.stdout.write(
  `New active ${purpose} key: ${kid} (in ${dir}/${purpose}). Restart control-api to use it.\n`,
);
