// `pnpm --filter @nexus/control-api registry:key -- [--dir path]` — creates the registry token key
// (EC P-256, once) and writes the JWK Set the image registry trusts (P9-04). Point
// REGISTRY_TOKEN_KEY_FILE at `<dir>/token.key.pem` and mount `<dir>/jwks.json` into the registry
// as `auth.token.jwks` (deploy/vendor/registry). Keep the folder with the other signing keys.
import { ensureRegistryKey } from '../registry/service.js';
import { cliOptions } from './args.js';

const values = cliOptions(['dir']);
const dir = values.dir ?? './data/registry';
const { keyFile, jwksFile } = ensureRegistryKey(dir);
process.stdout.write(
  `Registry token key: ${keyFile}\nRegistry JWKS: ${jwksFile}\n` +
    'Set REGISTRY_TOKEN_KEY_FILE to the key, give the JWKS to the registry, restart both.\n',
);
