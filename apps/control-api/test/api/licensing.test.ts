// Signing (P3-03 AC: sign/verify, key rotation) and licenses (P3-04 AC: activation binds the
// fingerprint; duplicate fingerprint alert): issue → activate → signed heartbeats → renew →
// revoke; replay, clock skew and bad signatures refused.
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';

import type { Alert } from '@nexus/control-contracts';
import { resolveModules } from '@nexus/core-metadata';
import {
  canonicalJson,
  HEARTBEAT_JWS_TYPE,
  type HeartbeatAnswer,
  type HeartbeatRequest,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  verifyJws,
} from '@nexus/licensing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CATALOG_MANIFESTS } from '../../src/catalog/manifests.js';
import { generateSigningKey, LocalFileKeyProvider, Signer } from '../../src/signing/keyring.js';
import {
  type Browser,
  buildApp,
  signedIn,
  startWorld,
  testSigningDir,
  type World,
} from '../support/world.js';

let world: World;
let built: Awaited<ReturnType<typeof buildApp>>;
let owner: Browser;
let instanceId: string;
let subscriptionId: string;
let licenseId: string;
let activationKey: string;

const agentKeys = generateKeyPairSync('ed25519');
const agentPem = agentKeys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const FINGERPRINT = `sha256:${'a'.repeat(64)}`;
const OTHER_FP = `sha256:${'b'.repeat(64)}`;
const code = (res: { body: unknown }) => (res.body as { error?: { code?: string } }).error?.code;

const keys = () => built.services.signer.publicKeys('license');

async function heartbeat(
  lid: string,
  overrides: Partial<HeartbeatRequest> = {},
  signer = agentKeys.privateKey,
) {
  const body: HeartbeatRequest = {
    lid,
    installId: 'inst_abc12345',
    fingerprint: FINGERPRINT,
    version: '1.0.0',
    packageVersion: 3,
    activeUsers: 4,
    namedUsers: 12,
    companies: 1,
    nonce: randomBytes(12).toString('base64url'),
    ts: world.clock.now.toISOString(),
    ...overrides,
  };
  const signature = sign(null, Buffer.from(canonicalJson(body)), signer).toString('base64url');
  return request(built.app)
    .post('/v1/heartbeat')
    .set({ 'X-Agent-Signature': signature, 'X-Forwarded-For': '198.51.100.9' })
    .send(body);
}

beforeAll(async () => {
  world = await startWorld();
  // Heartbeat tests move the clock by hours: keep the vendor session alive meanwhile.
  built = await buildApp(world, { config: { idleTimeoutMinutes: 24 * 60 } });
  owner = await signedIn(world, built, 'owner', 'owner@vendor.test');
  const client = await owner.post('/clients', {
    code: 'ABC',
    name: 'ABC Properties',
    legalName: 'ABC Properties Ltd.',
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
    maxUsers: 50,
    maxCompanies: 3,
    maxBranches: 10,
    // HR without payroll (deselected) — the license must list exactly what is on.
    selection: {
      modules: ['core_admin', 'reports', 'accounting', 'real_estate', 'hr_payroll'],
      features: ['hr_payroll.attendance', 'real_estate.rental'],
    },
    amount: '25000',
    status: 'active',
  });
  expect(sub.status, JSON.stringify(sub.body)).toBe(201);
  subscriptionId = (sub.body as { subscription: { id: string } }).subscription.id;
});

afterAll(async () => {
  await world?.close();
});

describe('signing keys (P3-03)', () => {
  it('signs with the active key and keeps verifying old ones after rotation', async () => {
    const dir = testSigningDir();
    const before = new Signer(new LocalFileKeyProvider(dir));
    const old = await before.sign('license', LICENSE_JWS_TYPE, { n: 1 });
    const newKid = generateSigningKey(dir, 'license', new Date('2027-06-01T00:00:00Z'));
    const after = new Signer(new LocalFileKeyProvider(dir));
    const fresh = await after.sign('license', LICENSE_JWS_TYPE, { n: 2 });
    expect(fresh.kid).toBe(newKid);
    expect(fresh.kid).not.toBe(old.kid);
    expect(after.verify('license', old.token, LICENSE_JWS_TYPE)).toMatchObject({
      n: 1,
      kid: old.kid,
    });
    expect(after.verify('license', fresh.token, LICENSE_JWS_TYPE)).toMatchObject({ n: 2 });
    // Purposes are separate keys: a license-signed token doesn't verify as a package.
    expect(() => after.verify('package', fresh.token, LICENSE_JWS_TYPE)).toThrow();
    expect(
      after
        .keys()
        .filter((k) => k.purpose === 'license')
        .map((k) => k.active),
    ).toEqual(expect.arrayContaining([true, false]));
  });

  it('lists public keys for the runtime', async () => {
    const res = await owner.get('/signing/keys');
    expect(
      (res.body as { keys: { purpose: string; publicKey: string }[] }).keys
        .map((k) => k.purpose)
        .sort(),
    ).toEqual(['license', 'package', 'release']);
  });
});

describe('licenses (P3-04)', () => {
  it('issues a signed license that lists exactly the selected features', async () => {
    const res = await owner.post(`/instances/${instanceId}/licenses`, { subscriptionId });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const body = res.body as {
      license: { id: string; token: string; status: string };
      activationKey: string;
    };
    licenseId = body.license.id;
    activationKey = body.activationKey;
    expect(activationKey).toMatch(/^NX(-[A-Z0-9]{5}){5}$/);
    expect(body.license.status).toBe('issued');
    const { payload, header } = verifyJws<LicensePayload>(
      body.license.token,
      keys(),
      LICENSE_JWS_TYPE,
    );
    expect(header.kid).toBe(payload.kid);
    expect(payload.modules).toEqual([
      'accounting',
      'core_admin',
      'hr_payroll',
      'real_estate',
      'reports',
    ]);
    expect(payload.features).toEqual(['hr_payroll.attendance', 'real_estate.rental']);
    expect(payload).toMatchObject({
      clientName: 'ABC Properties Ltd.',
      fingerprint: null,
      limits: { namedUsers: 50 },
      edition: 'standard',
      expiresAt: '2027-11-30T18:00:00.000Z',
    });
  });

  it('the runtime resolves the license to exactly that selection (HR on, payroll off)', async () => {
    const [lic] = (
      (await owner.get(`/instances/${instanceId}/licenses`)).body as { data: { token: string }[] }
    ).data;
    const { payload } = verifyJws<LicensePayload>(lic!.token, keys(), LICENSE_JWS_TYPE);
    const set = resolveModules(CATALOG_MANIFESTS, {
      modules: payload.modules,
      features: payload.features,
      disabledItems: payload.disabledItems,
      dataModes: payload.disabledFeatureData,
    });
    expect(set.hasModule('hr_payroll')).toBe(true);
    expect(set.hasFeature('hr_payroll.attendance')).toBe(true);
    expect(set.hasFeature('hr_payroll.payroll')).toBe(false);
    expect(set.hasModule('crm')).toBe(false);
    expect(set.catalog().has('hr.pf.read')).toBe(false);
    expect(set.catalog().has('hr.employee.read')).toBe(true);
  });

  it('activation binds the install, fingerprint and agent key', async () => {
    const bad = await request(built.app).post('/v1/activate').send({
      licenseKey: 'NX-AAAAA-AAAAA-AAAAA-AAAAA-AAAAA',
      installId: 'inst_abc12345',
      fingerprint: FINGERPRINT,
      domain: 'erp.abc.test',
      agentPublicKey: agentPem,
    });
    expect(bad.status).toBe(404);
    const res = await request(built.app).post('/v1/activate').send({
      licenseKey: activationKey,
      installId: 'inst_abc12345',
      fingerprint: FINGERPRINT,
      domain: 'erp.abc.test',
      agentPublicKey: agentPem,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const { payload } = verifyJws<LicensePayload>(
      (res.body as { license: string }).license,
      keys(),
      LICENSE_JWS_TYPE,
    );
    expect(payload).toMatchObject({
      installId: 'inst_abc12345',
      fingerprint: FINGERPRINT,
      agentPublicKey: agentPem,
    });
    const inst = await owner.get(`/instances/${instanceId}`);
    expect(inst.body).toMatchObject({
      instance: { status: 'active', fingerprintHash: FINGERPRINT, domain: 'erp.abc.test' },
    });

    // The same key from another server: refused and alerted, until the vendor approves.
    const other = await request(built.app).post('/v1/activate').send({
      licenseKey: activationKey,
      installId: 'inst_other999',
      fingerprint: OTHER_FP,
      domain: 'copy.test',
      agentPublicKey: agentPem,
    });
    expect(code(other)).toBe('INVALID_STATE');
    const activity = await owner.get(`/instances/${instanceId}/activity`);
    const a = activity.body as { activations: { result: string }[]; alerts: { kind: string }[] };
    expect(a.activations.map((x) => x.result)).toEqual(
      ['refused_mismatch', 'activated', 'refused_key'].slice(0, 2),
    );
    expect(a.alerts.map((x) => x.kind)).toContain('fingerprint_mismatch');
  });

  it('answers signed heartbeats with the trusted time; refuses replay, skew and bad signatures', async () => {
    const lid = (await owner.get(`/instances/${instanceId}/licenses`)).body as {
      data: { lid: string }[];
    };
    const LID = lid.data[0]!.lid;
    const res = await heartbeat(LID, { nonce: 'nonce-0000000000001' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const answer = verifyJws<HeartbeatAnswer>(
      (res.body as { answer: string }).answer,
      keys(),
      HEARTBEAT_JWS_TYPE,
    ).payload;
    expect(answer).toMatchObject({
      status: 'ok',
      lid: LID,
      nonce: 'nonce-0000000000001',
      serverTime: world.clock.now.toISOString(),
    });
    expect(code(await heartbeat(LID, { nonce: 'nonce-0000000000001' }))).toBe('DUPLICATE');
    expect(
      (await heartbeat(LID, { ts: new Date(world.clock.now.getTime() - 3_600_000).toISOString() }))
        .status,
    ).toBe(400);
    const stranger = generateKeyPairSync('ed25519').privateKey;
    expect((await heartbeat(LID, {}, stranger)).status).toBe(401);
    const inst = await owner.get(`/instances/${instanceId}`);
    expect(inst.body).toMatchObject({ instance: { runtimeVersion: '1.0.0', packageVersion: 3 } });
  });

  it('a failed integrity check in a heartbeat opens one critical alert; a clean one resolves it', async () => {
    const LID = (
      (await owner.get(`/instances/${instanceId}/licenses`)).body as { data: { lid: string }[] }
    ).data[0]!.lid;
    const integrityAlerts = async () =>
      ((await owner.get('/alerts')).body as { data: Alert[] }).data.filter(
        (a) => a.kind === 'integrity_failed' && a.instanceId === instanceId,
      );
    const failed = {
      status: 'failed',
      failedSince: '2026-12-01T00:00:00.000Z',
      problems: ['erp-api: modified: main.jsc'],
    } as const;
    world.clock.advanceMinutes(10);
    expect(
      (await heartbeat(LID, { integrity: { ...failed, problems: [...failed.problems] } })).status,
    ).toBe(200);
    world.clock.advanceMinutes(10);
    expect(
      (await heartbeat(LID, { integrity: { ...failed, problems: [...failed.problems] } })).status,
    ).toBe(200);
    const open = await integrityAlerts();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({
      severity: 'critical',
      details: { failedSince: failed.failedSince, problems: failed.problems },
    });
    world.clock.advanceMinutes(10);
    const clean = { status: 'ok' as const, failedSince: null, problems: [] };
    expect((await heartbeat(LID, { integrity: clean })).status).toBe(200);
    expect(await integrityAlerts()).toHaveLength(0);
  });

  it('the same license from a second machine raises a duplicate-fingerprint alert', async () => {
    const LID = (
      (await owner.get(`/instances/${instanceId}/licenses`)).body as { data: { lid: string }[] }
    ).data[0]!.lid;
    world.clock.advanceMinutes(60);
    const res = await heartbeat(LID, { fingerprint: OTHER_FP, installId: 'inst_copy0001' });
    const answer = verifyJws<HeartbeatAnswer>(
      (res.body as { answer: string }).answer,
      keys(),
      HEARTBEAT_JWS_TYPE,
    ).payload;
    expect(answer.status).toBe('reactivate');
    const alerts = await owner.get('/alerts');
    expect(alerts.status, JSON.stringify(alerts.body)).toBe(200);
    expect((alerts.body as { data: { kind: string }[] }).data.map((a) => a.kind)).toContain(
      'duplicate_fingerprint',
    );
  });

  it('renewal keeps the binding and is delivered by the next heartbeat; revocation too', async () => {
    const old = (
      (await owner.get(`/instances/${instanceId}/licenses`)).body as {
        data: { lid: string; id: string }[];
      }
    ).data[0]!;
    const renewed = await owner.post(`/licenses/${licenseId}/renew`, { expiresOn: '2028-11-30' });
    expect(renewed.status, JSON.stringify(renewed.body)).toBe(201);
    const fresh = (
      renewed.body as {
        license: { id: string; status: string; fingerprint: string; token: string };
      }
    ).license;
    expect(fresh).toMatchObject({ status: 'active', fingerprint: FINGERPRINT });
    world.clock.advanceMinutes(5);
    const beat = await heartbeat(old.lid);
    const answer = verifyJws<HeartbeatAnswer>(
      (beat.body as { answer: string }).answer,
      keys(),
      HEARTBEAT_JWS_TYPE,
    ).payload;
    expect(answer.status).toBe('renewed');
    expect(answer.newLicense).toBe(fresh.token);

    const revoked = await owner.post(`/licenses/${fresh.id}/revoke`, { reason: 'Contract ended' });
    expect(revoked.body).toMatchObject({
      license: { status: 'revoked', revokeReason: 'Contract ended' },
    });
    const newLid = verifyJws<LicensePayload>(fresh.token, keys(), LICENSE_JWS_TYPE).payload.lid;
    world.clock.advanceMinutes(5);
    const after = verifyJws<HeartbeatAnswer>(
      ((await heartbeat(newLid)).body as { answer: string }).answer,
      keys(),
      HEARTBEAT_JWS_TYPE,
    ).payload;
    expect(after.status).toBe('revoked');
  });

  it('needs the license permissions', async () => {
    const support = await signedIn(world, built, 'support', 'support@vendor.test');
    expect((await support.get(`/instances/${instanceId}/licenses`)).status).toBe(200);
    expect(
      (await support.post(`/instances/${instanceId}/licenses`, { subscriptionId })).status,
    ).toBe(403);
  });
});
