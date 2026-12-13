// Release keys compiled into the bundle (docs/05 §3.1, §2.1; P9-01/P9-04). Source builds ship empty
// key sets (dev uses key files); a release replaces them with the vendor's public keys, so a
// production runtime trusts only those — no file next to the app can add a key.
//   <dir>/license-keys.json   {kid: pem} or the console's `GET /cp/v1/signing/keys` answer —
//                             license AND package keys (licenses, heartbeats, config packages)
//   <dir>/image-signing.pub   one or more PEM public keys (cosign.pub)
//   <dir>/integrity.pub       the integrity manifest key(s) (05 §6, P9-02)
import { createHash, createPublicKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface ReleaseKeys {
  license?: Record<string, string>;
  image?: string[];
  integrity?: string[];
}

/**
 * Key purposes the runtime verifies with the license key set: licenses and heartbeats, config
 * packages, release manifests (the agent's update offers, P9-06).
 */
const RUNTIME_PURPOSES = new Set(['license', 'package', 'release']);

const PEM = /-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g;

/** Parses `{kid: pem}` or `{keys: [{purpose, kid, publicKey}]}` (license, package, release). */
export function parseLicenseKeys(text: string): Record<string, string> {
  const json = JSON.parse(text) as unknown;
  const out: Record<string, string> = {};
  if (json && typeof json === 'object' && Array.isArray((json as { keys?: unknown }).keys)) {
    for (const k of (json as { keys: { purpose?: string; kid?: string; publicKey?: string }[] })
      .keys)
      if (k.purpose && RUNTIME_PURPOSES.has(k.purpose) && k.kid && k.publicKey)
        out[k.kid] = k.publicKey;
  } else if (json && typeof json === 'object') {
    for (const [kid, pem] of Object.entries(json as Record<string, unknown>))
      if (typeof pem === 'string') out[kid] = pem;
  }
  for (const [kid, pem] of Object.entries(out))
    if (!pem.includes('BEGIN PUBLIC KEY')) throw new Error(`License key ${kid} is not a PEM key`);
  return out;
}

export const parsePemKeys = (text: string): string[] => text.match(PEM) ?? [];

/** Reads the keys folder; missing files mean "no keys of that kind". */
export function readReleaseKeys(dir: string): ReleaseKeys {
  const keys: ReleaseKeys = {};
  const lic = path.join(dir, 'license-keys.json');
  if (existsSync(lic)) keys.license = parseLicenseKeys(readFileSync(lic, 'utf8'));
  const img = path.join(dir, 'image-signing.pub');
  if (existsSync(img)) keys.image = parsePemKeys(readFileSync(img, 'utf8'));
  const integrity = path.join(dir, 'integrity.pub');
  if (existsSync(integrity)) keys.integrity = parsePemKeys(readFileSync(integrity, 'utf8'));
  return keys;
}

/** Problems that stop a release (`--require-keys`). */
export function missingKeys(keys: ReleaseKeys): string[] {
  const out: string[] = [];
  if (!keys.license || !Object.keys(keys.license).length) out.push('no license public key');
  else {
    const kids = Object.keys(keys.license);
    if (!kids.some((kid) => kid.startsWith('package-'))) out.push('no package public key');
    if (!kids.some((kid) => kid.startsWith('release-'))) out.push('no release public key');
  }
  if (!keys.image?.length) out.push('no image signing public key');
  if (!keys.integrity?.length) out.push('no integrity public key');
  return out;
}

const LICENSE_DECL = /(\bEMBEDDED_LICENSE_KEYS\s*=\s*)\{\s*\}/;
const IMAGE_DECL = /(\bEMBEDDED_IMAGE_SIGNING_KEYS\s*=\s*)\[\s*\]/;
const INTEGRITY_DECL = /(\bEMBEDDED_INTEGRITY_KEYS\s*=\s*)\[\s*\]/;

/** Puts the keys into a licensing module's source; returns the source and what it replaced. */
export function embedKeys(src: string, keys: ReleaseKeys): { src: string; embedded: string[] } {
  const embedded: string[] = [];
  let out = src;
  if (keys.license && Object.keys(keys.license).length && LICENSE_DECL.test(out)) {
    out = out.replace(LICENSE_DECL, (_m, lhs: string) => `${lhs}${JSON.stringify(keys.license)}`);
    embedded.push('license');
  }
  if (keys.image?.length && IMAGE_DECL.test(out)) {
    out = out.replace(IMAGE_DECL, (_m, lhs: string) => `${lhs}${JSON.stringify(keys.image)}`);
    embedded.push('image');
  }
  if (keys.integrity?.length && INTEGRITY_DECL.test(out)) {
    out = out.replace(
      INTEGRITY_DECL,
      (_m, lhs: string) => `${lhs}${JSON.stringify(keys.integrity)}`,
    );
    embedded.push('integrity');
  }
  return { src: out, embedded };
}

/** `integrity-<12 hex>` of a public key (same as @nexus/licensing `integrityKeyId`). */
export function integrityKid(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return `integrity-${createHash('sha256').update(der).digest('hex').slice(0, 12)}`;
}

/** A new Ed25519 integrity key pair: `<dir>/integrity.key` (private) and `<dir>/integrity.pub`. */
export function newIntegrityKey(dir: string): { keyFile: string; publicFile: string; kid: string } {
  mkdirSync(dir, { recursive: true });
  const keyFile = path.join(dir, 'integrity.key');
  if (existsSync(keyFile)) throw new Error(`${keyFile} exists — refusing to overwrite a key`);
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const publicFile = path.join(dir, 'integrity.pub');
  writeFileSync(publicFile, publicPem);
  return { keyFile, publicFile, kid: integrityKid(publicPem) };
}
