import { createHash, generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import {
  parseImageRef,
  type SignatureLayer,
  signatureTag,
  verifyImageSignature,
} from '../../src/image.js';

const DIGEST = `sha256:${'a'.repeat(64)}`;
const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = (k: ReturnType<typeof keyPair>) =>
  k.publicKey.export({ type: 'spki', format: 'pem' }).toString();

/** A cosign "simple signing" layer as `cosign sign --key` writes it. */
function layer(
  privateKey: ReturnType<typeof keyPair>['privateKey'],
  digest = DIGEST,
  type = 'cosign container image signature',
): SignatureLayer {
  const payload = Buffer.from(
    JSON.stringify({
      critical: {
        identity: { 'docker-reference': 'registry.example.com/nexus/erp-api' },
        image: { 'docker-manifest-digest': digest },
        type,
      },
      optional: null,
    }),
  );
  return {
    payload,
    digest: `sha256:${createHash('sha256').update(payload).digest('hex')}`,
    signature: sign('sha256', payload, privateKey).toString('base64'),
  };
}

describe('image references', () => {
  it('parses a registry image by digest and names its signature tag', () => {
    expect(parseImageRef(`registry.example.com:5000/nexus/erp-api@${DIGEST}`)).toEqual({
      registry: 'registry.example.com:5000',
      repository: 'nexus/erp-api',
      digest: DIGEST,
    });
    expect(parseImageRef(`registry.example.com/nexus/erp-api:1.4.0@${DIGEST}`).repository).toBe(
      'nexus/erp-api',
    );
    expect(() => parseImageRef('registry.example.com/nexus/erp-api:latest')).toThrow(/by digest/);
    expect(signatureTag(DIGEST)).toBe(`sha256-${'a'.repeat(64)}.sig`);
  });
});

describe('verifyImageSignature (unsigned images are refused)', () => {
  const release = keyPair();
  const other = keyPair();

  it('a layer signing this digest with a release key is trusted', () => {
    expect(
      verifyImageSignature({
        digest: DIGEST,
        layers: [layer(release.privateKey)],
        keys: [pem(release)],
      }),
    ).toEqual({ ok: true, keyIndex: 0 });
    // A second (rotated) key also works.
    expect(
      verifyImageSignature({
        digest: DIGEST,
        layers: [layer(release.privateKey)],
        keys: [pem(other), pem(release)],
      }),
    ).toEqual({ ok: true, keyIndex: 1 });
  });

  it('unsigned, another key, another image, a changed payload or no key is refused', () => {
    const keys = [pem(release)];
    expect(verifyImageSignature({ digest: DIGEST, layers: [], keys })).toEqual({
      ok: false,
      reason: 'The image is not signed',
    });
    expect(
      verifyImageSignature({ digest: DIGEST, layers: [layer(other.privateKey)], keys }),
    ).toMatchObject({ ok: false, reason: 'The signature does not verify with the release key' });
    expect(
      verifyImageSignature({
        digest: DIGEST,
        layers: [layer(release.privateKey, `sha256:${'b'.repeat(64)}`)],
        keys,
      }),
    ).toMatchObject({ ok: false, reason: 'The signature is for another image' });
    const tampered = layer(release.privateKey);
    expect(
      verifyImageSignature({
        digest: DIGEST,
        layers: [
          {
            ...tampered,
            payload: Buffer.from(tampered.payload.toString().replace('aaaa', 'aaab')),
          },
        ],
        keys,
      }),
    ).toMatchObject({ ok: false, reason: 'A signature payload does not match its digest' });
    expect(
      verifyImageSignature({
        digest: DIGEST,
        layers: [layer(release.privateKey, DIGEST, 'other')],
        keys,
      }),
    ).toMatchObject({ ok: false });
    expect(
      verifyImageSignature({ digest: DIGEST, layers: [layer(release.privateKey)], keys: [] }),
    ).toEqual({
      ok: false,
      reason: 'No image signing key is configured',
    });
  });
});
