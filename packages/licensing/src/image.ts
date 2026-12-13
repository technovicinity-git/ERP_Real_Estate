// Signed release images (docs/05 §2.1 step 6, 10 §5; P9-04): the runtime only takes images the
// vendor signed with cosign. A cosign signature (key pair, no transparency log) is an OCI
// artifact tagged `sha256-<digest hex>.sig` next to the image: each layer is a "simple signing"
// payload naming the image's manifest digest, with the ECDSA P-256 / SHA-256 signature (base64,
// DER) in the layer annotation `dev.cosignproject.cosign/signature`. An image is trusted when a
// layer's payload names exactly its digest and the signature verifies with a release key.
import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8').trim() || null;
  } catch {
    return null;
  }
}

/** PEM public keys of the release signing key (cosign.pub); filled in by the release build. */
export const EMBEDDED_IMAGE_SIGNING_KEYS: readonly string[] = [];

/**
 * The image signing keys: production uses the embedded keys only; development may name a file
 * (`IMAGE_SIGNING_PUBLIC_KEYS_FILE`, one PEM key or several one after another).
 */
export function imageSigningKeys(
  production: boolean,
  file = process.env['IMAGE_SIGNING_PUBLIC_KEYS_FILE'],
): readonly string[] {
  if (production || !file) return EMBEDDED_IMAGE_SIGNING_KEYS;
  const text = readText(file);
  if (!text) return EMBEDDED_IMAGE_SIGNING_KEYS;
  return text.match(/-----BEGIN PUBLIC KEY-----[\s\S]+?-----END PUBLIC KEY-----/g) ?? [];
}

export interface ImageRef {
  /** Registry host (and port). */
  registry: string;
  /** Repository path, e.g. `nexus/erp-api`. */
  repository: string;
  /** `sha256:<64 hex>`. */
  digest: string;
}

/** `registry.example.com/nexus/erp-api@sha256:…` — images are always referenced by digest. */
export function parseImageRef(ref: string): ImageRef {
  const m =
    /^([a-z0-9.-]+(?::\d+)?)\/([a-z0-9]+(?:[._/-][a-z0-9]+)*)(?::[\w.-]+)?@(sha256:[0-9a-f]{64})$/.exec(
      ref.trim(),
    );
  if (!m) throw new Error(`Not an image reference by digest: ${ref}`);
  return { registry: m[1]!, repository: m[2]!, digest: m[3]! };
}

/** The tag cosign stores an image's signatures under. */
export const signatureTag = (digest: string) => digest.replace(':', '-') + '.sig';

export const SIMPLE_SIGNING_MEDIA_TYPE = 'application/vnd.dev.cosign.simplesigning.v1+json';
export const SIGNATURE_ANNOTATION = 'dev.cosignproject.cosign/signature';

export interface SignatureLayer {
  /** The layer blob: the simple signing payload (JSON bytes). */
  payload: Buffer;
  /** Its digest as the manifest lists it. */
  digest: string;
  /** The annotation's base64 signature. */
  signature: string | undefined;
}

export type ImageVerdict = { ok: true; keyIndex: number } | { ok: false; reason: string };

/**
 * Whether one of the signature layers signs exactly `digest` with one of `keys`. Each layer's
 * bytes must match the digest the manifest gives for it; the payload must be a cosign container
 * image signature naming `digest`.
 */
export function verifyImageSignature(input: {
  digest: string;
  layers: readonly SignatureLayer[];
  keys: readonly string[];
}): ImageVerdict {
  if (!input.keys.length) return { ok: false, reason: 'No image signing key is configured' };
  if (!input.layers.length) return { ok: false, reason: 'The image is not signed' };
  const keys = input.keys.map((pem) => createPublicKey(pem));
  let reason = 'No signature matches this image';
  for (const layer of input.layers) {
    const actual = `sha256:${createHash('sha256').update(layer.payload).digest('hex')}`;
    if (actual !== layer.digest) {
      reason = 'A signature payload does not match its digest';
      continue;
    }
    let payload: {
      critical?: { type?: string; image?: { 'docker-manifest-digest'?: string } };
    };
    try {
      payload = JSON.parse(layer.payload.toString('utf8')) as typeof payload;
    } catch {
      reason = 'A signature payload is not JSON';
      continue;
    }
    if (payload.critical?.type !== 'cosign container image signature') {
      reason = 'A signature payload is not a cosign image signature';
      continue;
    }
    if (payload.critical.image?.['docker-manifest-digest'] !== input.digest) {
      reason = 'The signature is for another image';
      continue;
    }
    if (!layer.signature) {
      reason = 'A signature layer has no signature';
      continue;
    }
    const sig = Buffer.from(layer.signature, 'base64');
    const index = keys.findIndex((k) => verify('sha256', layer.payload, k, sig));
    if (index >= 0) return { ok: true, keyIndex: index };
    reason = 'The signature does not verify with the release key';
  }
  return { ok: false, reason };
}
