// Signing service (docs/05 §3, 04 §7, P3-03). Separate keys per purpose — license, package,
// plugin, release — each with a key id (`kid`) carried in every signed payload, so keys rotate:
// a new key becomes active for signing while the old public keys keep verifying.
// `SigningKeyProvider` is the seam for a cloud KMS (sign without ever holding the private key);
// `LocalFileKeyProvider` keeps Ed25519 keys as files (dev, or an encrypted vault volume). Private
// keys are never stored in the database or in environment variables.
import {
  createPrivateKey,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
  sign as edSign,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { AppError } from '@nexus/contracts';
import { type JwsHeader, type PublicKeySet, signJws, verifyJws } from '@nexus/licensing';

export const SIGNING_PURPOSES = ['license', 'package', 'plugin', 'release'] as const;
export type SigningPurpose = (typeof SIGNING_PURPOSES)[number];

export interface SigningKeyInfo {
  purpose: SigningPurpose;
  kid: string;
  active: boolean;
  /** SPKI PEM — embedded in the runtime / agent for verification. */
  publicKey: string;
}

/** Where signatures come from. A KMS-backed provider implements the same three calls. */
export interface SigningKeyProvider {
  activeKid(purpose: SigningPurpose): string;
  /** Raw Ed25519 signature of `data` with key `kid`. */
  sign(purpose: SigningPurpose, kid: string, data: Buffer): Promise<Buffer>;
  keys(): SigningKeyInfo[];
}

/**
 * A missing or unknown signing key. An API error (409 INVALID_STATE) so the console shows what to
 * do (e.g. `run signing:new-key -- --purpose release`) instead of a bare server error.
 */
export class SigningError extends AppError {
  constructor(message: string) {
    super('INVALID_STATE', message);
  }
}

const KID = /^[a-z]+-\d{8}-[0-9a-f]{6}$/;

export function newKid(purpose: SigningPurpose, at = new Date()): string {
  return `${purpose}-${at.toISOString().slice(0, 10).replace(/-/g, '')}-${randomBytes(3).toString('hex')}`;
}

/**
 * Creates a key pair for `purpose` under `dir/<purpose>/` and makes it the active one (rotation):
 * `<kid>.key.pem` (PKCS#8, mode 600), `<kid>.pub.pem`, `active` (the kid).
 */
export function generateSigningKey(dir: string, purpose: SigningPurpose, at = new Date()): string {
  const folder = join(dir, purpose);
  mkdirSync(folder, { recursive: true });
  const kid = newKid(purpose, at);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const keyFile = join(folder, `${kid}.key.pem`);
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  try {
    chmodSync(keyFile, 0o600);
  } catch {
    // Windows: permissions come from the folder ACL.
  }
  writeFileSync(join(folder, `${kid}.pub.pem`), publicKey.export({ type: 'spki', format: 'pem' }));
  writeFileSync(join(folder, 'active'), `${kid}\n`);
  return kid;
}

/** Keys as files: `dir/<purpose>/{<kid>.key.pem, <kid>.pub.pem, active}`. */
export class LocalFileKeyProvider implements SigningKeyProvider {
  private readonly privateKeys = new Map<string, KeyObject>();
  private readonly infos: SigningKeyInfo[] = [];
  private readonly active = new Map<SigningPurpose, string>();

  constructor(dir: string) {
    for (const purpose of SIGNING_PURPOSES) {
      const folder = join(dir, purpose);
      if (!existsSync(folder)) continue;
      const activeFile = join(folder, 'active');
      const activeKid = existsSync(activeFile) ? readFileSync(activeFile, 'utf8').trim() : '';
      for (const file of readdirSync(folder)
        .filter((f) => f.endsWith('.pub.pem'))
        .sort()) {
        const kid = file.slice(0, -'.pub.pem'.length);
        if (!KID.test(kid)) continue;
        const keyFile = join(folder, `${kid}.key.pem`);
        // A retired key may keep only its public half: it still verifies, never signs.
        if (existsSync(keyFile))
          this.privateKeys.set(`${purpose}/${kid}`, createPrivateKey(readFileSync(keyFile)));
        this.infos.push({
          purpose,
          kid,
          active: kid === activeKid,
          publicKey: readFileSync(join(folder, file), 'utf8'),
        });
      }
      if (activeKid) {
        if (!this.privateKeys.has(`${purpose}/${activeKid}`))
          throw new SigningError(`Active ${purpose} key ${activeKid} has no private key file`);
        this.active.set(purpose, activeKid);
      }
    }
  }

  activeKid(purpose: SigningPurpose): string {
    const kid = this.active.get(purpose);
    if (!kid)
      throw new SigningError(
        `No active ${purpose} signing key — run signing:new-key -- --purpose ${purpose}`,
      );
    return kid;
  }

  sign(purpose: SigningPurpose, kid: string, data: Buffer): Promise<Buffer> {
    const key = this.privateKeys.get(`${purpose}/${kid}`);
    if (!key) return Promise.reject(new SigningError(`Unknown ${purpose} key ${kid}`));
    return Promise.resolve(edSign(null, data, key));
  }

  keys(): SigningKeyInfo[] {
    return this.infos.map((k) => ({ ...k }));
  }
}

/** Signs and verifies compact JWS for one purpose at a time with the provider's keys. */
export class Signer {
  constructor(private readonly provider: SigningKeyProvider) {}

  async sign(
    purpose: SigningPurpose,
    typ: string,
    payload: Record<string, unknown>,
  ): Promise<{ token: string; kid: string }> {
    const kid = this.provider.activeKid(purpose);
    const header: JwsHeader = { alg: 'EdDSA', kid, typ };
    const token = await signJws(header, { ...payload, kid }, (input) =>
      this.provider.sign(purpose, kid, input),
    );
    return { token, kid };
  }

  /** The kid that will sign next (to put in payloads before signing). */
  activeKid(purpose: SigningPurpose): string {
    return this.provider.activeKid(purpose);
  }

  publicKeys(purpose: SigningPurpose): PublicKeySet {
    return Object.fromEntries(
      this.provider
        .keys()
        .filter((k) => k.purpose === purpose)
        .map((k) => [k.kid, k.publicKey]),
    );
  }

  verify<T>(purpose: SigningPurpose, token: string, typ: string): T {
    return verifyJws<T>(token, this.publicKeys(purpose), typ).payload;
  }

  keys(): SigningKeyInfo[] {
    return this.provider.keys();
  }
}
