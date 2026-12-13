// Registry access (P9-04): per-instance pull tokens and the CI publisher token are issued once,
// exchanged at /v1/registry/token for short-lived ES256 JWTs the registry checks with our JWKS,
// limited to our namespace and the token's actions, and refused once revoked or the instance is
// suspended.
import { createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type Browser, buildApp, signedIn, startWorld, type World } from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let support: Browser;
let instanceId: string;
let instanceVersion: number;

const basic = (user: string, secret: string) =>
  `Basic ${Buffer.from(`${user}:${secret}`).toString('base64')}`;

function tokenFor(authorization: string | null, scopes: string[]) {
  const req = request(built.app)
    .get('/v1/registry/token')
    .query({ service: 'nexus-registry', scope: scopes })
    .set('X-Forwarded-For', '198.51.100.20');
  return authorization ? req.set('Authorization', authorization) : req;
}

/** Verifies the JWT with the JWKS the registry is given and returns its claims. */
function claimsOf(jwt: string): { sub: string; aud: string; access: unknown[]; exp: number } {
  const [h, p, s] = jwt.split('.') as [string, string, string];
  const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { kid: string; alg: string };
  const jwks = JSON.parse(readFileSync(join(built.registryDir, 'jwks.json'), 'utf8')) as {
    keys: { kid: string }[];
  };
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  expect(header.alg).toBe('ES256');
  expect(jwk).toBeDefined();
  const ok = verify(
    'sha256',
    Buffer.from(`${h}.${p}`),
    { key: createPublicKey({ key: jwk as never, format: 'jwk' }), dsaEncoding: 'ieee-p1363' },
    Buffer.from(s, 'base64url'),
  );
  expect(ok).toBe(true);
  return JSON.parse(Buffer.from(p, 'base64url').toString()) as never;
}

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world);
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  support = await signedIn(world, built, 'support', 'support@vendor.test');
  const client = await owner.post('/clients', { code: 'REG', name: 'Registry Client' });
  const clientId = (client.body as { client: { id: string } }).client.id;
  const inst = await owner.post(`/clients/${clientId}/instances`, { name: 'Prod', kind: 'vps' });
  const instance = (inst.body as { instance: { id: string; version: number } }).instance;
  instanceId = instance.id;
  instanceVersion = instance.version;
});

afterAll(async () => {
  await world?.close();
});

describe('registry access', () => {
  let pull: { token: string; username: string; id: string };

  it('issues an instance pull token once and lists it without the secret', async () => {
    expect(
      (await support.post(`/instances/${instanceId}/registry-tokens`, { label: 'VPS' })).status,
    ).toBe(403);
    const res = await owner.post(`/instances/${instanceId}/registry-tokens`, { label: 'Main VPS' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as {
      token: string;
      username: string;
      registryToken: { id: string; prefix: string };
    };
    expect(body.token).toMatch(/^nxr_[\w-]{43}$/);
    expect(body.username).toBe(`instance-${instanceId}`);
    pull = { token: body.token, username: body.username, id: body.registryToken.id };

    const list = await support.get(`/instances/${instanceId}/registry-tokens`);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain(body.token);
    expect((list.body as { data: { prefix: string }[] }).data[0]!.prefix).toBe(
      body.token.slice(0, 10),
    );
  });

  it('grants pull on our repositories only, as a JWT the registry verifies', async () => {
    const res = await tokenFor(basic(pull.username, pull.token), [
      'repository:nexus/erp-api:pull,push',
      'repository:other/thing:pull',
      'registry:catalog:*',
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const claims = claimsOf((res.body as { token: string }).token);
    expect(claims.sub).toBe(pull.username);
    expect(claims.aud).toBe('nexus-registry');
    expect(claims.access).toEqual([
      { type: 'repository', name: 'nexus/erp-api', actions: ['pull'] },
    ]);
    const list = await owner.get(`/instances/${instanceId}/registry-tokens`);
    expect((list.body as { data: { lastUsedAt: string | null }[] }).data[0]!.lastUsedAt).not.toBe(
      null,
    );
  });

  it('answers the OAuth2 password form docker sends', async () => {
    const res = await request(built.app).post('/v1/registry/token').type('form').send({
      grant_type: 'password',
      username: pull.username,
      password: pull.token,
      service: 'nexus-registry',
      scope: 'repository:nexus/agent:pull repository:nexus/erp-api:pull',
      client_id: 'docker',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(claimsOf((res.body as { access_token: string }).access_token).access).toHaveLength(2);
    const wrong = await request(built.app)
      .post('/v1/registry/token')
      .type('form')
      .send({ grant_type: 'password', username: pull.username, password: 'nxr_bad' });
    expect(wrong.status).toBe(401);
  });

  it('refuses missing, wrong or mismatched credentials with a Basic challenge', async () => {
    const none = await tokenFor(null, ['repository:nexus/erp-api:pull']);
    expect(none.status).toBe(401);
    expect(none.headers['www-authenticate']).toMatch(/^Basic/);
    expect((await tokenFor(basic(pull.username, 'nxr_wrong'), [])).status).toBe(401);
    expect((await tokenFor(basic('publisher', pull.token), [])).status).toBe(401);
  });

  it('lets only release managers issue the publisher token, which may push', async () => {
    expect((await support.post('/registry-tokens', { label: 'CI' })).status).toBe(403);
    const res = await owner.post('/registry-tokens', { label: 'CI' });
    expect(res.status).toBe(201);
    const { token, username } = res.body as { token: string; username: string };
    expect(username).toBe('publisher');
    const grant = await tokenFor(basic(username, token), ['repository:nexus/agent:pull,push']);
    expect(claimsOf((grant.body as { token: string }).token).access).toEqual([
      { type: 'repository', name: 'nexus/agent', actions: ['pull', 'push'] },
    ]);
    expect(((await owner.get('/registry-tokens')).body as { data: unknown[] }).data).toHaveLength(
      1,
    );
  });

  it('stops pulls of a suspended instance and of a revoked token', async () => {
    const suspend = await owner.send('patch', `/instances/${instanceId}`, {
      status: 'suspended',
      version: instanceVersion,
    });
    expect(suspend.status, JSON.stringify(suspend.body)).toBe(200);
    expect((await tokenFor(basic(pull.username, pull.token), [])).status).toBe(403);
    const resumed = await owner.send('patch', `/instances/${instanceId}`, {
      status: 'active',
      version: instanceVersion + 1,
    });
    expect(resumed.status).toBe(200);
    expect((await tokenFor(basic(pull.username, pull.token), [])).status).toBe(200);

    expect(
      (await support.post(`/registry-tokens/${pull.id}/revoke`, { reason: 'Moved host' })).status,
    ).toBe(403);
    const revoked = await owner.post(`/registry-tokens/${pull.id}/revoke`, {
      reason: 'Moved to a new server',
    });
    expect(revoked.status).toBe(200);
    expect((revoked.body as { registryToken: { revokedAt: string } }).registryToken.revokedAt).toBe(
      world.clock.now.toISOString(),
    );
    expect((await tokenFor(basic(pull.username, pull.token), [])).status).toBe(401);
  });
});
