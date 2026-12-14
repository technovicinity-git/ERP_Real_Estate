// Signed release manifests (docs/04 §5, 10 §5; P3-14, P9-06). The control plane signs
// `{version, channel, imageDigests, manifestHash, minDbVersion, releasedAt}` with a RELEASE key when
// a release is published. The agent checks the signature, purpose (a `release-…` key) and the
// image set before the installer's updater may use an offer; the image digests it names are then
// checked one by one against their cosign signatures.
import { z } from 'zod';

import { JwsError, type PublicKeySet, verifyJws } from './jws.js';

export const RELEASE_JWS_TYPE = 'nexus-release+jws';

/**
 * The images every release ships (Dockerfile targets, registry repositories `nexus/<name>`).
 * pgbouncer (P9-09) is the optional connection pooler: built, scanned and signed with the rest.
 */
export const RELEASE_IMAGES = ['erp-api', 'erp-worker', 'erp-web', 'agent', 'pgbouncer'] as const;
export type ReleaseImage = (typeof RELEASE_IMAGES)[number];

const SEMVER = /^\d+\.\d+\.\d+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

export const ReleaseManifestSchema = z.object({
  kid: z.string(),
  version: z.string().regex(SEMVER),
  channel: z.enum(['stable', 'beta']),
  imageDigests: z.record(z.string(), z.string().regex(DIGEST)),
  manifestHash: z.string(),
  minDbVersion: z.string().nullable().optional(),
  releasedAt: z.iso.datetime(),
});
export type ReleaseManifest = z.infer<typeof ReleaseManifestSchema>;

export class ReleaseError extends Error {
  constructor(
    readonly code: 'bad_signature' | 'wrong_key' | 'malformed' | 'images_missing',
    message: string,
  ) {
    super(message);
    this.name = 'ReleaseError';
  }
}

/** Compares `1.10.0` with `1.9.3` numerically (negative, 0, positive). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Verifies a release manifest and that it pins every runtime image by digest. */
export function verifyRelease(token: string, keys: PublicKeySet): ReleaseManifest {
  let header;
  let raw: unknown;
  try {
    ({ header, payload: raw } = verifyJws<unknown>(token, keys, RELEASE_JWS_TYPE));
  } catch (error) {
    throw new ReleaseError(
      'bad_signature',
      error instanceof JwsError ? error.message : 'The release signature does not verify',
    );
  }
  if (!header.kid.startsWith('release-'))
    throw new ReleaseError('wrong_key', `Signed with "${header.kid}", not a release key`);
  const parsed = ReleaseManifestSchema.safeParse(raw);
  if (!parsed.success) throw new ReleaseError('malformed', 'The release manifest is malformed');
  const missing = RELEASE_IMAGES.filter((i) => !parsed.data.imageDigests[i]);
  if (missing.length)
    throw new ReleaseError('images_missing', `The release has no digest for ${missing.join(', ')}`);
  return parsed.data;
}
