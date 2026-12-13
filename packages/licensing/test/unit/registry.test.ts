// The agent refuses unsigned images (P9-04 AC): against a stand-in registry with a token service,
// a cosign-signed image verifies with the release key; an unsigned image, one signed with another
// key, or a revoked pull token is refused.
import { createHash, generateKeyPairSync, sign } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { SIMPLE_SIGNING_MEDIA_TYPE } from '../../src/image.js';
import { type FetchLike, parseChallenge, RegistryClient } from '../../src/registry.js';

const REGISTRY = 'registry.example.com';
const DIGEST = `sha256:${'c'.repeat(64)}`;
const UNSIGNED = `sha256:${'d'.repeat(64)}`;
const REF = (digest: string) => `${REGISTRY}/nexus/erp-api@${digest}`;
const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
const release = pair();
const RELEASE_PEM = release.publicKey.export({ type: 'spki', format: 'pem' }).toString();

/** A registry with one signed image; the pull token `good` is valid, anything else revoked. */
function fakeRegistry(signer = release.privateKey) {
  const payload = Buffer.from(
    JSON.stringify({
      critical: {
        identity: { 'docker-reference': `${REGISTRY}/nexus/erp-api` },
        image: { 'docker-manifest-digest': DIGEST },
        type: 'cosign container image signature',
      },
      optional: null,
    }),
  );
  const blobDigest = `sha256:${createHash('sha256').update(payload).digest('hex')}`;
  const manifest = {
    schemaVersion: 2,
    mediaType: 'application/vnd.oci.image.manifest.v1+json',
    layers: [
      {
        mediaType: SIMPLE_SIGNING_MEDIA_TYPE,
        digest: blobDigest,
        size: payload.length,
        annotations: {
          'dev.cosignproject.cosign/signature': sign('sha256', payload, signer).toString('base64'),
        },
      },
    ],
  };
  const calls: string[] = [];
  const respond = (status: number, body: Buffer | string, headers: Record<string, string> = {}) => {
    const buf = typeof body === 'string' ? Buffer.from(body) : body;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
      arrayBuffer: () => Promise.resolve(Uint8Array.from(buf).buffer),
    });
  };
  const fetchFn: FetchLike = (url, init) => {
    calls.push(url);
    const u = new URL(url);
    const auth = init?.headers?.['authorization'] ?? '';
    if (u.host === 'cp.example.com' && u.pathname === '/v1/registry/token') {
      const [, token] = Buffer.from(auth.replace(/^Basic /, ''), 'base64')
        .toString()
        .split(':');
      return token === 'good'
        ? respond(200, JSON.stringify({ token: 'jwt-for-pull', expires_in: 300 }))
        : respond(401, '{"errors":[{"code":"UNAUTHORIZED"}]}');
    }
    if (auth !== 'Bearer jwt-for-pull')
      return respond(401, '', {
        'www-authenticate':
          'Bearer realm="https://cp.example.com/v1/registry/token",service="nexus-registry",scope="repository:nexus/erp-api:pull"',
      });
    if (u.pathname === `/v2/nexus/erp-api/manifests/sha256-${'c'.repeat(64)}.sig`)
      return respond(200, JSON.stringify(manifest));
    if (u.pathname === `/v2/nexus/erp-api/blobs/${blobDigest}`) return respond(200, payload);
    if (u.pathname === '/v2/nexus/erp-api/manifests/1.2.0')
      return respond(200, '{}', { 'docker-content-digest': DIGEST });
    return respond(404, '{"errors":[{"code":"MANIFEST_UNKNOWN"}]}');
  };
  return { fetchFn, calls };
}

describe('registry token challenge', () => {
  it('reads the realm, service and scope', () => {
    expect(
      parseChallenge(
        'Bearer realm="https://cp/v1/registry/token",service="r",scope="repository:x:pull"',
      ),
    ).toEqual({ realm: 'https://cp/v1/registry/token', service: 'r', scope: 'repository:x:pull' });
    expect(parseChallenge('Basic realm="x"')).toBeNull();
  });
});

describe('RegistryClient.verify', () => {
  it('a signed image verifies with the release key, signing in with the pull token', async () => {
    const reg = fakeRegistry();
    const client = new RegistryClient({ username: 'inst-1', token: 'good' }, reg.fetchFn);
    expect(await client.verify(REF(DIGEST), [RELEASE_PEM])).toEqual({ ok: true, keyIndex: 0 });
    expect(reg.calls.some((c) => c.startsWith('https://cp.example.com/v1/registry/token?'))).toBe(
      true,
    );
  });

  it('an unsigned image, another signer or a revoked token is refused', async () => {
    const good = { username: 'inst-1', token: 'good' };
    expect(
      await new RegistryClient(good, fakeRegistry().fetchFn).verify(REF(UNSIGNED), [RELEASE_PEM]),
    ).toEqual({ ok: false, reason: 'The image is not signed' });
    expect(
      await new RegistryClient(good, fakeRegistry(pair().privateKey).fetchFn).verify(REF(DIGEST), [
        RELEASE_PEM,
      ]),
    ).toMatchObject({ ok: false, reason: 'The signature does not verify with the release key' });
    const revoked = await new RegistryClient(
      { username: 'inst-1', token: 'revoked' },
      fakeRegistry().fetchFn,
    ).verify(REF(DIGEST), [RELEASE_PEM]);
    expect(revoked.ok ? '' : revoked.reason).toMatch(/refused this install's pull token/);
    const tagged = await new RegistryClient(good, fakeRegistry().fetchFn).verify(
      'nexus/erp-api:latest',
      [RELEASE_PEM],
    );
    expect(tagged.ok ? '' : tagged.reason).toMatch(/by digest/);
  });
});

describe('RegistryClient.resolveDigest (P9-05)', () => {
  it('pins a release tag to its digest; unknown tags and odd names are refused', async () => {
    const client = new RegistryClient(
      { username: 'inst-1', token: 'good' },
      fakeRegistry().fetchFn,
    );
    expect(await client.resolveDigest(REGISTRY, 'nexus/erp-api', '1.2.0')).toBe(DIGEST);
    await expect(client.resolveDigest(REGISTRY, 'nexus/erp-api', '9.9.9')).rejects.toThrow(
      /does not exist/,
    );
    await expect(client.resolveDigest(REGISTRY, 'nexus/erp-api', '../x')).rejects.toThrow(
      /Not an image tag/,
    );
  });
});
