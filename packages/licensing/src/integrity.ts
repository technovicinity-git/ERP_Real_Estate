// Integrity self-check (docs/05 §6, P9-02). The release build writes a manifest of every file it
// ships (SHA-256 per path) next to the bundle and signs it with the vendor's integrity key
// (`integrity.jws`; a local build without the key writes an unsigned `integrity.json`). At boot
// and periodically each process re-hashes its own folder: a changed, missing or added code file
// is a failure. Failures are reported (heartbeat) and only later lead to read-only — never a
// crash, so an attacker gets no clear signal of what was noticed.
import { createHash, createPublicKey } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { z } from 'zod';

import { type PublicKeySet, verifyJws } from './jws.js';

export const INTEGRITY_JWS_TYPE = 'nexus-integrity+jws';
export const INTEGRITY_FILES = { signed: 'integrity.jws', unsigned: 'integrity.json' } as const;

export const IntegrityManifestSchema = z.object({
  app: z.string(),
  version: z.string(),
  createdAt: z.iso.datetime(),
  /** Release-relative path (`/` separators) → SHA-256 hex. */
  files: z.record(z.string(), z.string().regex(/^[0-9a-f]{64}$/)),
});
export type IntegrityManifest = z.infer<typeof IntegrityManifestSchema>;

export interface IntegrityResult {
  /** `skipped`: development run without a manifest (source checkout). */
  status: 'ok' | 'failed' | 'skipped';
  /** `modified: server.jsc`, `missing: …`, `added: …`, `manifest: …` (at most 50). */
  problems: string[];
  app: string | null;
  checkedAt: string;
}

/** Public keys compiled into the release (05 §6); empty in source builds. */
export const EMBEDDED_INTEGRITY_KEYS: readonly string[] = [];

/** `integrity-<12 hex>` from the key's SPKI bytes — the build signs with this `kid`. */
export function integrityKeyId(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return `integrity-${createHash('sha256').update(der).digest('hex').slice(0, 12)}`;
}

/**
 * The verification keys: production uses the embedded keys only; development may name a file
 * (`INTEGRITY_PUBLIC_KEYS_FILE`, one or more PEM keys).
 */
export function integrityKeys(
  production: boolean,
  file = process.env['INTEGRITY_PUBLIC_KEYS_FILE'],
): PublicKeySet {
  let pems: readonly string[] = EMBEDDED_INTEGRITY_KEYS;
  if (!production && file) {
    try {
      const text = readFileSync(file, 'utf8');
      const found = text.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g);
      if (found?.length) pems = found;
    } catch {
      // No file: the embedded keys.
    }
  }
  return Object.fromEntries(pems.map((pem) => [integrityKeyId(pem), pem]));
}

/** Code a process could load: these may not appear without being in the manifest. */
const CODE_FILE = /\.(js|cjs|mjs|jsc|node|json)$/;

function walk(dir: string, base = dir, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** Hashes of every file under `dir` but the manifests themselves (the build uses this too). */
export function hashTree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of walk(dir).sort()) {
    if (rel === INTEGRITY_FILES.signed || rel === INTEGRITY_FILES.unsigned) continue;
    files[rel] = sha256(path.join(dir, rel));
  }
  return files;
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

export interface IntegrityCheckOptions {
  /** The release folder (where the bundle and its manifest are). */
  dir: string;
  keys: PublicKeySet;
  /** Production: a missing or unsigned manifest is a failure. */
  production: boolean;
  now?: () => Date;
}

export function checkIntegrity(opts: IntegrityCheckOptions): IntegrityResult {
  const checkedAt = (opts.now?.() ?? new Date()).toISOString();
  const fail = (problems: string[], app: string | null = null): IntegrityResult => ({
    status: 'failed',
    problems: problems.slice(0, 50),
    app,
    checkedAt,
  });
  let manifest: IntegrityManifest;
  const signed = readText(path.join(opts.dir, INTEGRITY_FILES.signed));
  if (signed) {
    try {
      const parsed = IntegrityManifestSchema.safeParse(
        verifyJws<unknown>(signed, opts.keys, INTEGRITY_JWS_TYPE).payload,
      );
      if (!parsed.success) return fail(['manifest: malformed']);
      manifest = parsed.data;
    } catch {
      return fail(['manifest: signature does not verify']);
    }
  } else {
    const unsigned = readText(path.join(opts.dir, INTEGRITY_FILES.unsigned));
    if (!unsigned) {
      if (!opts.production) return { status: 'skipped', problems: [], app: null, checkedAt };
      return fail(['manifest: missing']);
    }
    if (opts.production) return fail(['manifest: not signed']);
    const parsed = IntegrityManifestSchema.safeParse(JSON.parse(unsigned));
    if (!parsed.success) return fail(['manifest: malformed']);
    manifest = parsed.data;
  }

  const problems: string[] = [];
  const present = new Set<string>();
  for (const rel of walk(opts.dir)) present.add(rel);
  for (const [rel, hash] of Object.entries(manifest.files)) {
    if (!present.has(rel)) problems.push(`missing: ${rel}`);
    else if (sha256(path.join(opts.dir, rel)) !== hash) problems.push(`modified: ${rel}`);
  }
  for (const rel of present) {
    if (rel === INTEGRITY_FILES.signed || rel === INTEGRITY_FILES.unsigned) continue;
    if (!(rel in manifest.files) && CODE_FILE.test(rel)) problems.push(`added: ${rel}`);
  }
  if (problems.length) return fail(problems.sort(), manifest.app);
  return { status: 'ok', problems: [], app: manifest.app, checkedAt };
}
