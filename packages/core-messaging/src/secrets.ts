// Provider secrets at rest (09 §5, P1-10): AES-256-GCM under a key derived from the installation's
// AUTH_SECRET_KEY for this purpose only (decided 2026-12-04: no extra secret to manage). The
// tenant and provider ids are bound as additional data, so a sealed value copied to another
// provider (or tenant) does not open.
import { createHmac } from 'node:crypto';

import { openSecret, sealSecret } from '@nexus/core-auth';

const PURPOSE = 'nexus:integrations:v1';

export type SecretValues = Record<string, string>;

export class IntegrationSecretBox {
  private readonly key: Buffer;

  constructor(authSecretKey: Buffer) {
    if (authSecretKey.length !== 32) throw new Error('The secret key must be 32 bytes');
    this.key = createHmac('sha256', authSecretKey).update(PURPOSE).digest();
  }

  seal(tenantId: string, providerId: string, values: SecretValues): string | null {
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    if (!Object.keys(clean).length) return null;
    return sealSecret(this.key, JSON.stringify(clean), `${tenantId}|${providerId}`);
  }

  open(tenantId: string, providerId: string, sealed: string | null): SecretValues {
    if (!sealed) return {};
    const parsed: unknown = JSON.parse(openSecret(this.key, sealed, `${tenantId}|${providerId}`));
    return parsed && typeof parsed === 'object' ? (parsed as SecretValues) : {};
  }
}

/**
 * Applies a write-only secrets update: a value replaces, `null` clears, an absent or empty field
 * keeps what was saved.
 */
export function mergeSecrets(
  saved: SecretValues,
  update: Readonly<Record<string, string | null | undefined>> | undefined,
): SecretValues {
  const next = { ...saved };
  for (const [name, value] of Object.entries(update ?? {})) {
    if (value === null) delete next[name];
    else if (value) next[name] = value;
  }
  return next;
}
