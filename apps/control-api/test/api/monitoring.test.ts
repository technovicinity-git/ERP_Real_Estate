// Release registry and monitoring (P3-14 AC: "Missing heartbeat alert fires"): an activated
// instance that stops sending heartbeats gets a warning after 48 h and a critical alert after
// 7 days; both resolve by themselves once a heartbeat arrives. Also: version drift against the
// latest stable release, low disk, one open alert per rule, releases signed with the release key,
// and Studio validating against the snapshot of the instance's runtime version.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { canonicalJson, type HeartbeatRequest, verifyRelease } from '@nexus/licensing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CATALOG_MANIFESTS } from '../../src/catalog/manifests.js';
import { RELEASE_JWS_TYPE } from '../../src/releases/service.js';
import { generateSigningKey } from '../../src/signing/keyring.js';
import { type Browser, buildApp, signedIn, startWorld, type World } from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let support: Browser;
let instanceId: string;
let lid: string;

const agentKeys = generateKeyPairSync('ed25519');
const agentPem = agentKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const FINGERPRINT = `sha256:${'c'.repeat(64)}`;

async function heartbeat(overrides: Partial<HeartbeatRequest> = {}) {
  const body: HeartbeatRequest = {
    lid,
    installId: 'inst_mon12345',
    fingerprint: FINGERPRINT,
    version: '1.0.0',
    packageVersion: null,
    activeUsers: 2,
    namedUsers: 5,
    companies: 1,
    nonce: randomBytes(12).toString('base64url'),
    ts: world.clock.now.toISOString(),
    ...overrides,
  };
  const signature = sign(null, Buffer.from(canonicalJson(body)), agentKeys.privateKey).toString(
    'base64url',
  );
  const res = await request(built.app)
    .post('/v1/heartbeat')
    .set({ 'X-Agent-Signature': signature })
    .send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
}

const evaluate = async () =>
  (await owner.post('/monitoring/evaluate', {})).body as { opened: number; resolved: number };
const overview = async () =>
  (await owner.get('/monitoring')).body as {
    counts: { heartbeatMissing: number; critical: number };
    instances: {
      id: string;
      heartbeat: string;
      versionsBehind: number | null;
      diskFreePct: number | null;
    }[];
    alerts: { kind: string; severity: string; instanceId: string }[];
    latestStable: string | null;
  };
const openKinds = async () =>
  (await overview()).alerts.map((a) => `${a.kind}:${a.severity}`).sort();

beforeAll(async () => {
  world = await startWorld();
  built = await buildApp(world, {
    config: { idleTimeoutMinutes: 30 * 24 * 60, absoluteTimeoutHours: 60 * 24 },
  });
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  support = await signedIn(world, built, 'support', 'support@vendor.test');
  const client = await owner.post('/clients', {
    code: 'MON',
    name: 'Monitored Ltd',
    legalName: 'Monitored Ltd',
  });
  const clientId = (client.body as { client: { id: string } }).client.id;
  const inst = await owner.post(`/clients/${clientId}/instances`, {
    name: 'Production',
    kind: 'vps',
  });
  instanceId = (inst.body as { instance: { id: string } }).instance.id;
  const sub = await owner.post(`/clients/${clientId}/subscriptions`, {
    plan: 'standard',
    startsOn: '2026-12-01',
    endsOn: '2027-11-30',
    maxUsers: 10,
    maxCompanies: 1,
    maxBranches: 1,
    selection: { modules: ['core_admin', 'reports', 'accounting', 'hr_payroll'], features: [] },
    amount: '1000',
    status: 'active',
  });
  expect(sub.status, JSON.stringify(sub.body)).toBe(201);
  const subscriptionId = (sub.body as { subscription: { id: string } }).subscription.id;
  const issued = await owner.post(`/instances/${instanceId}/licenses`, { subscriptionId });
  const { activationKey, license } = issued.body as {
    activationKey: string;
    license: { lid: string };
  };
  lid = license.lid;
  const act = await request(built.app).post('/v1/activate').send({
    licenseKey: activationKey,
    installId: 'inst_mon12345',
    fingerprint: FINGERPRINT,
    domain: 'erp.mon.test',
    agentPublicKey: agentPem,
  });
  expect(act.status, JSON.stringify(act.body)).toBe(200);
  await built.services.releases.ensureCurrent();
});

afterAll(async () => {
  await world?.close();
});

describe('missing heartbeat (P3-14 AC)', () => {
  it('fires a warning after 48 h and a critical alert after 7 days, once each', async () => {
    await heartbeat();
    expect(await evaluate()).toMatchObject({ opened: 0 });
    world.clock.advanceMinutes(47 * 60);
    expect((await evaluate()).opened).toBe(0);
    world.clock.advanceMinutes(2 * 60); // 49 h
    expect((await evaluate()).opened).toBe(1);
    expect(await openKinds()).toEqual(['heartbeat_missing:warning']);
    expect((await overview()).instances[0]).toMatchObject({ heartbeat: 'missing' });
    // Re-running doesn't stack duplicates.
    expect((await evaluate()).opened).toBe(0);
    world.clock.advanceMinutes(6 * 24 * 60); // 7 days + 1 h
    expect((await evaluate()).opened).toBe(1);
    expect(await openKinds()).toEqual([
      'heartbeat_missing:warning',
      'heartbeat_missing_long:critical',
    ]);
    const o = await overview();
    expect(o.counts).toMatchObject({ heartbeatMissing: 1, critical: 1 });
  });

  it('resolves both by itself when the instance comes back', async () => {
    await heartbeat();
    expect((await evaluate()).resolved).toBe(2);
    expect(await openKinds()).toEqual([]);
  });

  it('support staff can read monitoring but not change releases', async () => {
    expect((await support.get('/monitoring')).status).toBe(200);
    expect((await support.post('/releases', { version: '9.9.9', changelog: 'x' })).status).toBe(
      403,
    );
  });
});

describe('disk, users and version drift', () => {
  it('low disk and over the user limit open alerts that clear with the next good heartbeat', async () => {
    await heartbeat({ diskFreeMb: 500, diskTotalMb: 10_000, namedUsers: 12 });
    await evaluate();
    expect(await openKinds()).toEqual(['disk_low:critical', 'over_user_limit:warning']);
    expect((await overview()).instances[0]!.diskFreePct).toBe(5);
    await heartbeat({ diskFreeMb: 5_000, diskTotalMb: 10_000, namedUsers: 8 });
    await evaluate();
    expect(await openKinds()).toEqual([]);
  });

  it('publishing without a release signing key says which key to create (409, not a 500)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-signing-'));
    generateSigningKey(dir, 'license');
    const noReleaseKey = await buildApp(world, { signingDir: dir });
    const browser = await signedIn(world, noReleaseKey, 'owner', 'keyless.owner@vendor.test');
    const created = await browser.post('/releases', {
      version: '0.9.1',
      channel: 'beta',
      changelog: 'Without a release key',
      imageDigests: { 'erp-api': `sha256:${'e'.repeat(64)}` },
      manifests: CATALOG_MANIFESTS,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { release: { id: string } }).release.id;
    const published = await browser.post(`/releases/${id}/publish`, {});
    expect(published.status).toBe(409);
    const { error } = published.body as { error: { code: string; message: string } };
    expect(error.code).toBe('INVALID_STATE');
    expect(error.message).toContain('signing:new-key -- --purpose release');
    // Remove the draft again so the version checks below see the same releases as before.
    await world.owner.db.execute(sql`delete from releases where id = ${id}`);
  });

  it('reminds when an instance is more than 2 minor versions behind the latest stable', async () => {
    const created = await owner.post('/releases', {
      version: '1.3.0',
      channel: 'stable',
      changelog: 'Bookings and collections',
      imageDigests: { 'erp-api': `sha256:${'d'.repeat(64)}` },
      manifests: CATALOG_MANIFESTS,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { release: { id: string; status: string } }).release.id;
    // A draft doesn't count yet.
    await evaluate();
    expect(await openKinds()).toEqual([]);
    const published = await owner.post(`/releases/${id}/publish`, {});
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    const release = (published.body as { release: { kid: string; status: string } }).release;
    expect(release.status).toBe('published');
    expect(release.kid).toMatch(/^release-/);
    await evaluate();
    expect(await openKinds()).toEqual(['version_drift:info']);
    expect((await overview()).instances[0]!.versionsBehind).toBe(3);
    // The signed manifest verifies with the release key only.
    const { rows } = await world.owner.db.execute<{ token: string }>(
      sql`select token from releases where release_version = '1.3.0'`,
    );
    const row = rows[0];
    expect(built.services.signer.verify('release', row!.token, RELEASE_JWS_TYPE)).toMatchObject({
      version: '1.3.0',
    });
    await heartbeat({ version: '1.2.0' });
    await evaluate();
    expect(await openKinds()).toEqual([]);
  });
});

describe('release registry', () => {
  it('lists releases with their instance counts; duplicates and unknown manifests are refused', async () => {
    const list = (await owner.get('/releases')).body as {
      data: { version: string; status: string; instances: number; modules: unknown[] }[];
    };
    expect(list.data.map((r) => `${r.version}:${r.status}`)).toEqual([
      '1.3.0:published',
      '1.0.0:draft',
    ]);
    expect(list.data[0]!.modules.length).toBe(CATALOG_MANIFESTS.length);
    const dup = await owner.post('/releases', {
      version: '1.3.0',
      changelog: 'again',
      manifests: CATALOG_MANIFESTS,
    });
    expect(dup.status).toBe(409);
    const other = await owner.post('/releases', { version: '2.0.0', changelog: 'no manifests' });
    expect(other.status).toBe(422);
  });

  it('yanking keeps the record', async () => {
    const list = (await owner.get('/releases')).body as { data: { id: string; version: string }[] };
    const id = list.data.find((r) => r.version === '1.3.0')!.id;
    const res = await owner.post(`/releases/${id}/yank`, { reason: 'Broken migration' });
    expect(
      (res.body as { release: { status: string; yankedReason: string } }).release,
    ).toMatchObject({
      status: 'yanked',
      yankedReason: 'Broken migration',
    });
  });

  it('Studio validates an instance against the snapshot of its runtime version', async () => {
    // A release whose snapshot has no HR module: the instance on it can't customise HR.
    const noHr = CATALOG_MANIFESTS.filter((m) => m.key !== 'hr_payroll');
    const created = await owner.post('/releases', {
      version: '1.1.0',
      changelog: 'Older build',
      manifests: noHr,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    await heartbeat({ version: '1.1.0' });
    const ctx = (await owner.get(`/studio/${instanceId}`)).body as {
      runtimeVersion: string;
      requiresRuntime: string;
      baseEntities: { key: string }[];
    };
    expect(ctx.runtimeVersion).toBe('1.1.0');
    expect(ctx.requiresRuntime).toBe('>=1.1.0 <2.0.0');
    expect(ctx.baseEntities.some((e) => e.key.startsWith('hr_payroll.'))).toBe(false);
  });
});

describe('runtime updates (P9-06)', () => {
  const digests = {
    'erp-api': `sha256:${'1'.repeat(64)}`,
    'erp-worker': `sha256:${'2'.repeat(64)}`,
    'erp-web': `sha256:${'3'.repeat(64)}`,
    agent: `sha256:${'4'.repeat(64)}`,
    pgbouncer: `sha256:${'5'.repeat(64)}`,
  };
  const publish = async (version: string, extra: Record<string, unknown> = {}) => {
    const created = await owner.post('/releases', {
      version,
      channel: 'stable',
      changelog: `Release ${version}`,
      imageDigests: digests,
      manifests: CATALOG_MANIFESTS,
      ...extra,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = (created.body as { release: { id: string } }).release.id;
    expect((await owner.post(`/releases/${id}/publish`, {})).status).toBe(200);
  };
  /** A GET signed by the agent, like ControlPlaneClient does. */
  const offer = (query: string, key = agentKeys.privateKey) => {
    const path = `/v1/releases/${instanceId}/latest?${query}`;
    const ts = world.clock.now.toISOString();
    const nonce = randomBytes(12).toString('base64url');
    const proof = canonicalJson({ method: 'GET', path, lid, ts, nonce });
    return request(built.app)
      .get(path)
      .set({
        'X-Agent-Lid': lid,
        'X-Agent-Ts': ts,
        'X-Agent-Nonce': nonce,
        'X-Agent-Signature': sign(null, Buffer.from(proof), key).toString('base64url'),
      });
  };
  const report = (body: Record<string, unknown>) => {
    const full = {
      lid,
      nonce: randomBytes(12).toString('base64url'),
      ts: world.clock.now.toISOString(),
      ...body,
    };
    return request(built.app)
      .post(`/v1/releases/${instanceId}/status`)
      .set({
        'X-Agent-Signature': sign(
          null,
          Buffer.from(canonicalJson(full)),
          agentKeys.privateKey,
        ).toString('base64url'),
      })
      .send(full);
  };

  it('offers the newest reachable release of the channel, signed with the release key', async () => {
    await publish('1.4.0');
    await publish('1.5.0', { minDbVersion: '1.4.0' });
    await publish('1.6.0', { channel: 'beta' });
    // 1.5.0 needs 1.4.0 first; 1.3.0 was yanked; 1.6.0 is beta.
    const first = await offer('current=1.2.0');
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    const body = first.body as { version: string; release: string; changelog: string };
    expect(body).toMatchObject({ version: '1.4.0', changelog: 'Release 1.4.0' });
    expect(verifyRelease(body.release, built.services.signer.publicKeys('release'))).toMatchObject({
      version: '1.4.0',
      imageDigests: digests,
    });
    expect((await offer('current=1.4.0')).body).toMatchObject({ version: '1.5.0' });
    expect((await offer('current=1.5.0')).status).toBe(204);
    // An explicit version must be newer and on the channel.
    expect((await offer('current=1.2.0&version=1.5.0')).body).toMatchObject({ version: '1.5.0' });
    expect((await offer('current=1.5.0&version=1.4.0')).status).toBe(204);
    expect((await offer('current=1.5.0&version=1.6.0')).status).toBe(204);
    // Only this install's agent may ask.
    expect((await offer('current=1.2.0', generateKeyPairSync('ed25519').privateKey)).status).toBe(
      401,
    );
  });

  it('a rolled back update opens one critical alert; the next applied update resolves it', async () => {
    const failed = {
      fromVersion: '1.2.0',
      version: '1.4.0',
      status: 'rolled_back',
      error: 'erp-api did not become healthy within 120 s',
      backupId: 'pre-update-1',
    };
    expect((await report(failed)).status).toBe(204);
    expect((await report({ ...failed, backupId: 'pre-update-2' })).status).toBe(204);
    const open = (await overview()).alerts.filter((a) => a.kind === 'update_failed');
    expect(open).toEqual([expect.objectContaining({ severity: 'critical' })]);
    expect(
      (await report({ fromVersion: '1.2.0', version: '1.4.0', status: 'applied' })).status,
    ).toBe(204);
    expect((await overview()).alerts.filter((a) => a.kind === 'update_failed')).toEqual([]);
    const activity = (await owner.get(`/instances/${instanceId}/activity`)).body as {
      updates: { toVersion: string; status: string; error: string | null }[];
    };
    expect(activity.updates.map((u) => u.status)).toEqual([
      'applied',
      'rolled_back',
      'rolled_back',
    ]);
    expect(activity.updates[1]!.error).toBe('erp-api did not become healthy within 120 s');
    const inst = (await owner.get(`/instances/${instanceId}`)).body as {
      instance: { runtimeVersion: string };
    };
    expect(inst.instance.runtimeVersion).toBe('1.4.0');
    // Unsigned reports are refused.
    const bad = await request(built.app)
      .post(`/v1/releases/${instanceId}/status`)
      .send({ lid, ...failed, nonce: 'x', ts: world.clock.now.toISOString() });
    expect(bad.status).toBe(401);
  });
});
