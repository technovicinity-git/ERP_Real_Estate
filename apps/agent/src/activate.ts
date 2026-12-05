// Activation (docs/05 §4): the installer step that binds the license to this install — the
// license key, install id, fingerprint, domain and the agent's public key go to the license
// server; the signed, bound license comes back and is stored.
import {
  LICENSE_JWS_TYPE,
  LicensePayloadSchema,
  type PublicKeySet,
  verifyJws,
} from '@nexus/licensing';

import type { ControlPlaneClient } from './control-plane.js';
import type { AgentState } from './state.js';

export async function activate(
  deps: {
    state: AgentState;
    client: ControlPlaneClient;
    keys: PublicKeySet;
    fingerprint: string;
    domain: string;
  },
  licenseKey: string,
) {
  const result = await deps.client.activate({
    licenseKey: licenseKey.trim().toUpperCase(),
    installId: deps.state.installId(),
    fingerprint: deps.fingerprint,
    domain: deps.domain,
    agentPublicKey: deps.state.agentKey().publicPem,
  });
  const license = LicensePayloadSchema.parse(
    verifyJws(result.license, deps.keys, LICENSE_JWS_TYPE).payload,
  );
  if (license.fingerprint !== deps.fingerprint)
    throw new Error('The license server bound another fingerprint');
  deps.state.saveLicense(result.license);
  return license;
}
