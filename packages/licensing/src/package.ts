// Signed config packages (docs/04 §4, 05 §5, P3-12/P3-13). The control plane signs
// `{instanceId, version, overlay, requiresRuntime, hash, …}` with a PACKAGE key; the runtime checks
// signature, purpose (a `package-…` key), instance, version (newer than installed), runtime range
// and that the overlay still hashes to what was signed. Any failure → the package is refused.
import { createHash } from 'node:crypto';

import { z } from 'zod';

import { canonicalJson, JwsError, type PublicKeySet, verifyJws } from './jws.js';

export const PACKAGE_JWS_TYPE = 'nexus-package+jws';

export const PackagePayloadSchema = z.object({
  kid: z.string(),
  instanceId: z.uuid(),
  version: z.number().int().min(1),
  /** The overlay (03 §13): `{packageVersion, requiresRuntime, operations}`. */
  overlay: z
    .object({
      packageVersion: z.number().int(),
      requiresRuntime: z.string(),
      operations: z.array(z.unknown()),
    })
    .loose(),
  requiresRuntime: z.string(),
  /** `sha256:` of the canonical JSON of `overlay`. */
  hash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  publishedAt: z.iso.datetime(),
  notes: z.string().nullable(),
});
export type PackagePayload = z.infer<typeof PackagePayloadSchema>;

export function overlayHash(overlay: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(overlay)).digest('hex')}`;
}

export class PackageError extends Error {
  constructor(
    readonly code:
      | 'bad_signature'
      | 'wrong_key'
      | 'malformed'
      | 'wrong_instance'
      | 'not_newer'
      | 'runtime_mismatch'
      | 'hash_mismatch',
    message: string,
  ) {
    super(message);
    this.name = 'PackageError';
  }
}

export interface PackageCheck {
  instanceId: string;
  installedVersion: number;
  /** `satisfiesRange(runtimeVersion, range)` — injected to keep this package dependency-free. */
  runtimeSatisfies: (range: string) => boolean;
}

export function verifyPackage(
  token: string,
  keys: PublicKeySet,
  check: PackageCheck,
): PackagePayload {
  let header;
  let raw: unknown;
  try {
    ({ header, payload: raw } = verifyJws<unknown>(token, keys, PACKAGE_JWS_TYPE));
  } catch (error) {
    throw new PackageError(
      'bad_signature',
      error instanceof JwsError ? error.message : 'The package signature does not verify',
    );
  }
  if (!header.kid.startsWith('package-'))
    throw new PackageError('wrong_key', `Signed with "${header.kid}", not a package key`);
  const parsed = PackagePayloadSchema.safeParse(raw);
  if (!parsed.success) throw new PackageError('malformed', 'The package content is malformed');
  const p = parsed.data;
  if (p.instanceId !== check.instanceId)
    throw new PackageError('wrong_instance', 'The package is for another instance');
  if (p.version <= check.installedVersion)
    throw new PackageError(
      'not_newer',
      `Version ${p.version} is not newer than ${check.installedVersion}`,
    );
  if (p.overlay.packageVersion !== p.version)
    throw new PackageError('malformed', 'The overlay version differs from the package version');
  if (!check.runtimeSatisfies(p.requiresRuntime))
    throw new PackageError('runtime_mismatch', `The package needs runtime ${p.requiresRuntime}`);
  if (overlayHash(p.overlay) !== p.hash)
    throw new PackageError('hash_mismatch', 'The overlay does not match its hash');
  return p;
}

/**
 * Re-checks a package already installed (05 §6): the stored signed token must verify with a
 * package key, be for this instance and carry the stored version. The caller then uses the
 * overlay FROM THE TOKEN — an overlay edited in the database is never applied.
 */
export function verifyInstalledPackage(
  token: string,
  keys: PublicKeySet,
  installed: { instanceId: string; version: number },
): PackagePayload {
  const p = verifyPackage(token, keys, {
    instanceId: installed.instanceId,
    installedVersion: installed.version - 1,
    runtimeSatisfies: () => true,
  });
  if (p.version !== installed.version)
    throw new PackageError(
      'malformed',
      `The stored package is v${p.version}, not v${installed.version}`,
    );
  return p;
}
