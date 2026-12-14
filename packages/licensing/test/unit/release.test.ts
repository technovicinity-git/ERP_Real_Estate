// Release manifests (P9-06): the agent accepts an update offer only when the release key signed
// it and it pins every runtime image by digest.
import { generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { signJws } from '../../src/jws.js';
import { compareVersions, RELEASE_JWS_TYPE, verifyRelease } from '../../src/release.js';

const keys = generateKeyPairSync('ed25519');
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const signer = (input: Buffer) => sign(null, input, keys.privateKey);
const d = (c: string) => `sha256:${c.repeat(64)}`;
const manifest = {
  version: '1.2.0',
  channel: 'stable',
  imageDigests: {
    'erp-api': d('a'),
    'erp-worker': d('b'),
    'erp-web': d('c'),
    agent: d('e'),
    pgbouncer: d('f'),
  },
  manifestHash: 'abc',
  minDbVersion: null,
  releasedAt: '2026-12-13T00:00:00.000Z',
};
const token = (kid: string, body: Record<string, unknown> = manifest) =>
  signJws({ alg: 'EdDSA', kid, typ: RELEASE_JWS_TYPE }, { ...body, kid }, signer);

describe('verifyRelease', () => {
  it('accepts a release-key manifest with all five images', async () => {
    const keySet = { 'release-1': pem };
    expect(verifyRelease(await token('release-1'), keySet)).toMatchObject({
      version: '1.2.0',
      imageDigests: { agent: d('e') },
    });
  });

  it('refuses another key purpose, a missing image, a bad signature', async () => {
    expect(() => verifyRelease('not-a-jws', { 'release-1': pem })).toThrow();
    const wrongPurpose = await token('license-1');
    expect(() => verifyRelease(wrongPurpose, { 'license-1': pem })).toThrow(/not a release key/);
    const noAgent = await token('release-1', {
      ...manifest,
      imageDigests: { 'erp-api': d('a'), 'erp-worker': d('b'), 'erp-web': d('c') },
    });
    expect(() => verifyRelease(noAgent, { 'release-1': pem })).toThrow(/no digest for agent/);
    const other = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' });
    expect(() => verifyRelease(wrongPurpose, { 'license-1': other.toString() })).toThrow();
  });

  it('compares versions numerically', () => {
    expect(compareVersions('1.10.0', '1.9.3')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.2.0')).toBe(0);
    expect(compareVersions('0.9.9', '1.0.0')).toBeLessThan(0);
  });
});
