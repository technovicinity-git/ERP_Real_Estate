// Integrity self-check and metadata verification (P9-02 AC: modified file detected → reported +
// delayed read-only) and the build watermark (P9-03): failures are recorded through SECURITY
// DEFINER functions, the license turns read-only only after the heartbeat grace days, licensed
// installs use the signed copy of a config package (an edited database overlay is reported, a
// package whose token doesn't verify is refused), and every response carries `X-Nexus-Build`.
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { setWriteGuard } from '@nexus/db';
import {
  applyPackage,
  databaseLicenseStore,
  installedPackageVerifier,
  integrityState,
  integritySummary,
  licensedFeatures,
  loadModules,
  loadRuntimeLicense,
  MetadataStore,
  reportIntegrity,
} from '@nexus/engine';
import {
  fingerprint,
  HEARTBEAT_JWS_TYPE,
  LICENSE_JWS_TYPE,
  type LicensePayload,
  overlayHash,
  PACKAGE_JWS_TYPE,
  readMachineId,
  signJws,
  STATE_FILES,
} from '@nexus/licensing';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { type AuthWorld, buildAuthApp, startAuthWorld } from '../support/auth.js';
import { EMPLOYEE, testPackage } from '../support/metadata.js';

const keys = generateKeyPairSync('ed25519');
const pem = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();
const KEYS = { 'lic-test': pem, 'package-test': pem };
const signer = (input: Buffer) => sign(null, input, keys.privateKey);
const INSTANCE = '0190f5a2-0000-7000-8000-000000000002';

let world: AuthWorld;
let stateDir: string;

function payload(fp: string): LicensePayload {
  return {
    lid: 'lic_0123456789abcdef0123456789abcdef',
    kid: 'lic-test',
    clientId: '0190f5a2-0000-7000-8000-000000000001',
    clientName: 'Demo Developers Ltd.',
    instanceId: INSTANCE,
    installId: 'inst_test',
    fingerprint: fp,
    agentPublicKey: 'pem',
    edition: 'starter',
    modules: ['core_admin', 'reports', 'accounting', 'real_estate', 'hr_payroll'],
    features: [],
    disabledItems: [],
    disabledFeatureData: {},
    limits: { namedUsers: 20, companies: 1, branches: 3 },
    issuedAt: '2026-12-01T00:00:00.000Z',
    notBefore: '2026-12-01T00:00:00.000Z',
    expiresAt: '2027-12-31T18:00:00.000Z',
    heartbeat: { intervalHours: 24 },
    grace: { expiryDays: 14, heartbeatDays: 14 },
    channel: 'stable',
    watermark: 'wm_0123456789abcdef',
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

const signPackage = (overlay: unknown, version: number, instanceId = INSTANCE) =>
  signJws(
    { alg: 'EdDSA', kid: 'package-test', typ: PACKAGE_JWS_TYPE },
    {
      kid: 'package-test',
      instanceId,
      version,
      overlay,
      requiresRuntime: '>=1.0.0 <2.0.0',
      hash: overlayHash(overlay),
      publishedAt: '2026-12-05T00:00:00.000Z',
      notes: null,
    },
    signer,
  );

beforeAll(async () => {
  world = await startAuthWorld();
  stateDir = mkdtempSync(join(tmpdir(), 'nexus-integrity-'));
  const dbIdentity = await databaseLicenseStore(world.app.db).dbIdentity();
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

describe('integrity state', () => {
  it('keeps the first failure time until the component passes again; the table stays private', async () => {
    const db = world.app.db;
    await reportIntegrity(db, 'erp-worker', false, ['modified: main.jsc']);
    const [first] = await integrityState(db);
    expect(first).toMatchObject({ component: 'erp-worker', status: 'failed' });
    await reportIntegrity(db, 'erp-worker', false, ['modified: main.jsc', 'added: x.js']);
    const [again] = await integrityState(db);
    expect(again!.firstFailedAt?.toISOString()).toBe(first!.firstFailedAt?.toISOString());
    expect(again!.problems).toEqual(['modified: main.jsc', 'added: x.js']);
    expect(await integritySummary(db)).toMatchObject({
      status: 'failed',
      problems: ['erp-worker: modified: main.jsc', 'erp-worker: added: x.js'],
    });

    await reportIntegrity(db, 'erp-worker', true, []);
    const [ok] = await integrityState(db);
    expect(ok).toMatchObject({ status: 'ok', firstFailedAt: null, problems: [] });
    expect(await integritySummary(db)).toEqual({ status: 'ok', failedSince: null, problems: [] });

    await expect(db.execute(sql`select * from integrity_state`)).rejects.toThrow();
    await expect(db.execute(sql`delete from integrity_state`)).rejects.toThrow();
  });

  it('a modified file → reported, silent until the heartbeat grace days pass, then read-only', async () => {
    await reportIntegrity(world.app.db, 'erp-api', false, ['modified: main.jsc']);
    await world.owner.db.execute(
      sql`update integrity_state set first_failed_at = '2026-12-01T00:00:00Z' where component = 'erp-api'`,
    );
    // Nine days after the failure: nothing visible yet.
    const silent = await loadAt('2026-12-10T06:00:00Z');
    expect(silent.status()).toMatchObject({ state: 'active' });
    expect(silent.status().reasons).not.toContain('integrity_failed');

    // Past 14 days: read-only.
    const late = await loadAt('2026-12-16T00:00:00Z');
    expect(late.status().state).toBe('readonly');
    expect(late.status().reasons).toContain('integrity_failed');
    expect(() => late.assertActive('write')).toThrow();

    // Fixed (a clean check) → the license is back.
    await reportIntegrity(world.app.db, 'erp-api', true, []);
    const fixed = await loadAt('2026-12-16T01:00:00Z');
    expect(fixed.status().reasons).not.toContain('integrity_failed');
  });
});

describe('installed config packages (licensed)', () => {
  it('uses the signed copy: an edited overlay is reported, a refused token falls back', async () => {
    const license = await loadAt('2026-12-16T02:00:00Z');
    const overlay = testPackage(1);
    await applyPackage(
      { ownerDb: world.owner.db, modules: loadModules() },
      {
        tenantId: world.tenantId,
        overlay,
        installedBy: 'test',
        signed: await signPackage(overlay, 1),
      },
    );
    const reports: { ok: boolean; problems: string[] }[] = [];
    const store = new MetadataStore({
      db: world.app.db,
      modules: loadModules(licensedFeatures(license)),
      checkIntervalMs: 0,
      verify: installedPackageVerifier(license, KEYS),
      onIntegrity: (ok, problems) => {
        reports.push({ ok, problems });
      },
    });
    const bloodType = async () =>
      (await store.get(world.tenantId)).metadata.entities
        .find((e) => e.key === EMPLOYEE)
        ?.fields.find((f) => f.key === 'blood_type');

    expect((await bloodType())?.label.en).toBe('Blood type');
    expect(reports.at(-1)).toEqual({ ok: true, problems: [] });

    // Someone edits the overlay in the database: the signed copy still wins.
    await world.owner.db.execute(
      sql`update meta_packages set overlay = jsonb_set(overlay, '{operations,0,field,label,en}', '"Hacked"') where tenant_id = ${world.tenantId}`,
    );
    store.invalidate(world.tenantId);
    expect((await bloodType())?.label.en).toBe('Blood type');
    expect(reports.at(-1)).toEqual({
      ok: false,
      problems: ['package v1: overlay changed in the database (signed copy used)'],
    });

    // A token for another instance (or none) is refused → the base metadata.
    await world.owner.db.execute(
      sql`update meta_packages set signed = ${await signPackage(overlay, 1, '0190f5a2-0000-7000-8000-0000000000ff')} where tenant_id = ${world.tenantId}`,
    );
    store.invalidate(world.tenantId);
    expect(await bloodType()).toBeUndefined();
    expect(reports.at(-1)?.ok).toBe(false);
    expect(reports.at(-1)?.problems[0]).toMatch(/^package v1: .*another instance/);

    await world.owner.db.execute(
      sql`update meta_packages set signed = null where tenant_id = ${world.tenantId}`,
    );
    store.invalidate(world.tenantId);
    expect(await bloodType()).toBeUndefined();
    expect(reports.at(-1)).toEqual({ ok: false, problems: ['package v1: not signed'] });
  });
});

describe('build watermark (P9-03)', () => {
  it('every response carries X-Nexus-Build; GET /api/v1/build answers it', async () => {
    const license = await loadAt('2026-12-16T03:00:00Z');
    const built = await buildAuthApp(world, {
      runtimeLicense: license,
      license: licensedFeatures(license),
    });
    const tag = ((await request(built.app).get('/api/v1/build')).body as { build: string }).build;
    expect(tag).toMatch(/^\d+\.\d+\.\d+\+wm_0123456789abcdef$/);
    const res = await request(built.app).get('/api/v1/build');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ build: tag });
    expect(res.headers['x-nexus-build']).toBe(tag);
    const health = await request(built.app).get('/api/v1/auth/me');
    expect(health.headers['x-nexus-build']).toBe(tag);
  });
});
