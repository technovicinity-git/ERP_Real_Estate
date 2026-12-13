// Runtime licensing in the API (P3-05 AC: expired → read-only after grace; module not licensed →
// 402; clock rollback handled): the license selects the modules, writes are refused in read-only
// mode (API and repository), users can still sign in and read, the named-user limit holds, and the
// database clock only moves forward.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { assertWriteAllowed, setWriteGuard } from '@nexus/db';
import {
  databaseLicenseStore,
  installLicenseWriteGuard,
  licensedFeatures,
  loadRuntimeLicense,
} from '@nexus/engine';
import {
  fingerprint,
  HEARTBEAT_JWS_TYPE,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  readMachineId,
  signJws,
  STATE_FILES,
} from '@nexus/licensing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import { ADMIN, type AuthWorld, Browser, buildAuthApp, startAuthWorld } from '../support/auth.js';

const keys = generateKeyPairSync('ed25519');
const KEYS = { 'lic-test': keys.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
const signer = (input: Buffer) => sign(null, input, keys.privateKey);

let world: AuthWorld;
let stateDir: string;
let dbIdentity: string;

function payload(fp: string, over: Partial<LicensePayload> = {}): LicensePayload {
  return {
    lid: 'lic_0123456789abcdef0123456789abcdef',
    kid: 'lic-test',
    clientId: '0190f5a2-0000-7000-8000-000000000001',
    clientName: 'Demo Developers Ltd.',
    instanceId: '0190f5a2-0000-7000-8000-000000000002',
    installId: 'inst_test',
    fingerprint: fp,
    agentPublicKey: 'pem',
    edition: 'starter',
    // HR & payroll not licensed.
    modules: ['core_admin', 'reports', 'accounting', 'real_estate'],
    features: [],
    disabledItems: [],
    disabledFeatureData: {},
    limits: { namedUsers: 2, companies: 1, branches: 3 },
    issuedAt: '2026-12-01T00:00:00.000Z',
    notBefore: '2026-12-01T00:00:00.000Z',
    expiresAt: '2026-12-31T18:00:00.000Z',
    heartbeat: { intervalHours: 24 },
    grace: { expiryDays: 14, heartbeatDays: 14 },
    channel: 'stable',
    watermark: 'wm_test',
    ...over,
  };
}

async function writeState(lic: LicensePayload, heartbeatAt: string) {
  writeFileSync(join(stateDir, STATE_FILES.installId), 'inst_test\n');
  writeFileSync(
    join(stateDir, STATE_FILES.license),
    await signJws({ alg: 'EdDSA', kid: 'lic-test', typ: LICENSE_JWS_TYPE }, lic, signer),
  );
  writeFileSync(
    join(stateDir, STATE_FILES.heartbeat),
    await signJws(
      { alg: 'EdDSA', kid: 'lic-test', typ: HEARTBEAT_JWS_TYPE },
      { status: 'ok', lid: lic.lid, nonce: 'n', serverTime: heartbeatAt },
      signer,
    ),
  );
}

const loadAt = (now: string) =>
  loadRuntimeLicense({
    db: world.app.db,
    stateDir,
    domain: 'erp.demo.test',
    production: true,
    keys: KEYS,
    now: () => new Date(now),
  });

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  stateDir = mkdtempSync(join(tmpdir(), 'nexus-license-'));
  dbIdentity = await databaseLicenseStore(world.app.db).dbIdentity();
  const fp = fingerprint({
    installId: 'inst_test',
    machineId: readMachineId(),
    dbIdentity,
    domain: 'erp.demo.test',
  });
  await writeState(payload(fp), '2026-12-10T00:00:00.000Z');
});

afterAll(async () => {
  setWriteGuard(null);
  await world?.close();
});

describe('database half of the license store', () => {
  it('gives the app role an identity and a clock that only moves forward', async () => {
    expect(dbIdentity).toMatch(/\S{8,}/);
    const store = databaseLicenseStore(world.app.db);
    await store.recordSeen(new Date('2026-12-09T00:00:00Z'));
    await store.recordSeen(new Date('2026-01-01T00:00:00Z'));
    expect((await store.maxSeen())?.toISOString()).toBe('2026-12-09T00:00:00.000Z');
    // The table itself stays out of reach.
    await expect(world.app.db.execute(sql`select * from license_clock`)).rejects.toThrow();
  });
});

describe('licensed runtime', () => {
  it('active: the license selects the modules; an unlicensed module answers 402', async () => {
    const license = await loadAt('2026-12-10T06:00:00Z');
    expect(license.status()).toMatchObject({ mode: 'licensed', state: 'active' });
    const built = await buildAuthApp(world, {
      runtimeLicense: license,
      license: licensedFeatures(license),
    });
    const admin = new Browser(built.app);
    expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
    expectError(await admin.get('/e/hr_payroll.employee'), 402, 'MODULE_NOT_LICENSED');
    const me = await admin.get('/auth/me');
    expect(me.body).toMatchObject({ license: { mode: 'licensed', state: 'active' } });
    // Two active users already (admin + sales): the license allows two.
    const res = await admin.post('/admin/users', {
      username: 'third',
      fullName: 'Third User',
      password: 'Third-user-pass-1',
      companyIds: [world.companyId],
      defaultCompanyId: world.companyId,
    });
    expectError(res, 402, 'LIMIT_REACHED');
  });

  it('expired past the grace period → read-only: sign-in and reads work, writes answer 402', async () => {
    // Heartbeats keep coming; only the expiry matters here.
    const fp = (await loadAt('2026-12-10T06:00:00Z')).fingerprint;
    await writeState(payload(fp), '2027-01-04T00:00:00.000Z');
    const grace = await loadAt('2027-01-05T00:00:00Z');
    expect(grace.status().state).toBe('grace');
    expect(grace.status().reasons).toContain('expired');
    await writeState(payload(fp), '2027-01-31T00:00:00.000Z');
    const license = await loadAt('2027-02-01T00:00:00Z');
    expect(license.status()).toMatchObject({ state: 'readonly', reasons: ['expired'] });
    const built = await buildAuthApp(world, {
      runtimeLicense: license,
      license: licensedFeatures(license),
    });
    const admin = new Browser(built.app);
    expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
    const me = await admin.get('/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ license: { state: 'readonly' } });
    expect((await admin.get('/admin/users')).status).toBe(200);
    expectError(
      await admin.post('/admin/users', {
        username: 'x',
        fullName: 'X',
        password: 'X-user-pass-123',
        companyIds: [world.companyId],
        defaultCompanyId: world.companyId,
      }),
      402,
      'LICENSE_READONLY',
    );

    // The repository write path refuses too (a second, independent guard).
    installLicenseWriteGuard(license);
    expect(() => assertWriteAllowed('core.setting', 'insert')).toThrow(/read-only/);
    setWriteGuard(null);
  });

  it('turning the server clock back does not bring the license back', async () => {
    // The previous test recorded 2027-02-01 as seen; now the system clock says December.
    const rolled = await loadAt('2026-12-15T00:00:00Z');
    const s = rolled.status();
    expect(s.state).toBe('readonly');
    expect(s.reasons).toEqual(expect.arrayContaining(['clock_rollback', 'expired']));
  });
});
