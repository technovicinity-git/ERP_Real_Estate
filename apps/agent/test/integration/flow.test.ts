// End to end across control plane, agent and runtime (real PostgreSQL: the runtime database and
// the control database). Covers:
//   P3-06  activation, signed heartbeats, offline → grace → read-only
//   P3-08  a custom field added in Studio reaches the runtime's effective metadata
//   P3-12  publish → the runtime applies → rollback works
//   P3-13  a tampered package is rejected and nothing is installed
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hashPassword } from '@nexus/core-auth';
import { createDb, type DbHandle, metaPackages, runMigrations, seedInstance } from '@nexus/db';
import {
  installedPackageVerifier,
  integritySummary,
  loadModules,
  loadRuntimeLicense,
  MetadataStore,
  migrationModules,
  modulesForLicense,
} from '@nexus/engine';
import { type PublicKeySet, STATE_FILES } from '@nexus/licensing';
import { createLogger, MemoryCounterStore, Readiness } from '@nexus/server-kit';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  startTestDatabase,
  type TestDatabase,
} from '../../../../packages/db/test/support/postgres.js';
import { createApp } from '../../../control-api/src/app.js';
import { VendorAuthService } from '../../../control-api/src/auth/service.js';
import { CATALOG_MANIFESTS } from '../../../control-api/src/catalog/manifests.js';
import { CatalogService } from '../../../control-api/src/catalog/service.js';
import { ClientService } from '../../../control-api/src/clients/service.js';
import { createControlDb, migrateControlDb } from '../../../control-api/src/db/client.js';
import { configPackages } from '../../../control-api/src/db/schema.js';
import { instanceUpdates } from '../../../control-api/src/db/schema.js';
import { LicenseService } from '../../../control-api/src/licensing/service.js';
import { ReleaseService } from '../../../control-api/src/releases/service.js';
import {
  generateSigningKey,
  LocalFileKeyProvider,
  Signer,
} from '../../../control-api/src/signing/keyring.js';
import { StudioService } from '../../../control-api/src/studio/service.js';
import { activate } from '../../src/activate.js';
import { ControlPlaneClient } from '../../src/control-plane.js';
import { heartbeatOnce } from '../../src/heartbeat.js';
import { pollPackagesOnce } from '../../src/packages.js';
import { checkRelease, reportRelease } from '../../src/releases.js';
import { AgentState } from '../../src/state.js';
import { readUsage } from '../../src/usage.js';

const t = (en: string) => ({ en, bn: en });
const actor = { userId: null, meta: { ip: null, userAgent: 'test', requestId: 'test' } };
const BLOOD_DONOR = {
  op: 'addField',
  entity: 'hr_payroll.employee',
  field: { key: 'blood_donor', type: 'boolean', storage: 'cf', label: t('Blood donor') },
};

let pg: TestDatabase;
let runtimeOwner: DbHandle;
let runtimeApp: DbHandle;
let control: ReturnType<typeof createControlDb>;
let server: ReturnType<ReturnType<typeof createApp>['listen']>;
let baseUrl: string;
let services: {
  clients: ClientService;
  catalog: CatalogService;
  licenses: LicenseService;
  studio: StudioService;
  releases: ReleaseService;
  signer: Signer;
};
let keys: PublicKeySet;
let state: AgentState;
let instanceId: string;
let tenantId: string;

const runtimeLicense = (now?: string) =>
  loadRuntimeLicense({
    db: runtimeApp.db,
    stateDir: state.dir,
    domain: 'erp.abc.test',
    production: true,
    keys,
    ...(now ? { now: () => new Date(now) } : {}),
  });
const client = (url = baseUrl) => new ControlPlaneClient({ baseUrl: url, state });

beforeAll(async () => {
  pg = await startTestDatabase();
  // Runtime database: core + every module's tables, one tenant.
  await runMigrations({ connectionString: pg.ownerUrl, modules: migrationModules(loadModules()) });
  runtimeOwner = createDb({ connectionString: pg.ownerUrl });
  runtimeApp = createDb({ connectionString: pg.appUrl });
  const seeded = await seedInstance(
    runtimeOwner.db,
    {
      tenant: { code: 'abc', name: 'ABC' },
      company: { code: 'ABC', name: 'ABC Properties' },
      admin: { username: 'admin', fullName: 'Admin', password: 'Admin-pass-12345' },
    },
    { hashPassword },
  );
  tenantId = seeded.tenantId;
  // Control database in the same server.
  await runtimeOwner.db.execute(sql.raw('create database nexus_control'));
  const ownerControl = new URL(pg.ownerUrl);
  ownerControl.pathname = '/nexus_control';
  const appControl = new URL(pg.appUrl);
  appControl.pathname = '/nexus_control';
  await migrateControlDb(ownerControl.toString());
  control = createControlDb(appControl.toString(), 4);

  const signingDir = mkdtempSync(join(tmpdir(), 'nexus-flow-signing-'));
  generateSigningKey(signingDir, 'license');
  generateSigningKey(signingDir, 'package');
  generateSigningKey(signingDir, 'release');
  const signer = new Signer(new LocalFileKeyProvider(signingDir));
  const clients = new ClientService(control.db);
  const catalog = new CatalogService(control.db, clients);
  const licenses = new LicenseService(control.db, signer, clients, catalog);
  const studio = new StudioService(control.db, clients, catalog, signer);
  const releases = new ReleaseService(control.db, signer);
  services = { clients, catalog, licenses, studio, releases, signer };
  keys = {
    ...signer.publicKeys('license'),
    ...signer.publicKeys('package'),
    ...signer.publicKeys('release'),
  };
  const counters = new MemoryCounterStore();
  const auth = await VendorAuthService.create({
    db: control.db,
    counters,
    config: {
      idleTimeoutMinutes: 30,
      absoluteTimeoutHours: 12,
      maxFailedAttempts: 5,
      lockMinutes: 15,
      loginRatePerMinute: 100,
      cookieSecure: false,
      secretKey: Buffer.alloc(32, 1),
      mfaIssuer: 'x',
    },
  });
  const app = createApp({
    logger: createLogger({ logLevel: 'silent', nodeEnv: 'test', service: 'control-api' }),
    readiness: new Readiness(),
    auth,
    counters,
    services,
  });
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // Vendor side: client, instance, an active subscription with HR (attendance, no payroll).
  const c = await clients.create({ code: 'ABC', name: 'ABC Properties' }, actor);
  instanceId = (await clients.createInstance(c.id, { name: 'Production', kind: 'vps' }, actor)).id;
  await catalog.create(
    c.id,
    {
      plan: 'standard',
      startsOn: '2026-01-01',
      endsOn: '2030-12-31',
      maxUsers: 20,
      maxCompanies: 1,
      maxBranches: 3,
      selection: {
        modules: ['core_admin', 'reports', 'accounting', 'hr_payroll'],
        features: ['hr_payroll.attendance'],
        disabledItems: [],
        disabledFeatureData: {},
      },
      amount: '10000',
      status: 'active',
    },
    actor,
  );
  state = new AgentState(mkdtempSync(join(tmpdir(), 'nexus-flow-state-')));
}, 240_000);

afterAll(async () => {
  server?.close();
  await Promise.allSettled([control?.close(), runtimeApp?.close(), runtimeOwner?.close()]);
  await pg?.stop();
});

describe('licensing (P3-06)', () => {
  it('activates: the license binds this install and the runtime runs licensed', async () => {
    const sub = (
      await services.catalog.subscriptions((await services.clients.instance(instanceId)).client.id)
    )[0]!;
    const issued = await services.licenses.issue(
      instanceId,
      {
        subscriptionId: sub.id,
        heartbeatIntervalHours: 24,
        graceExpiryDays: 14,
        graceHeartbeatDays: 14,
      },
      actor,
    );
    const before = await runtimeLicense();
    expect(before.status()).toMatchObject({ state: 'invalid', reasons: ['missing'] });
    const lic = await activate(
      { state, client: client(), keys, fingerprint: before.fingerprint, domain: 'erp.abc.test' },
      issued.activationKey,
    );
    expect(lic.fingerprint).toBe(before.fingerprint);
    const after = await runtimeLicense();
    // Activated, no heartbeat yet: active (first heartbeat due within two intervals).
    expect(after.status()).toMatchObject({ mode: 'licensed', state: 'active' });
    expect(after.hasModule('hr_payroll')).toBe(true);
    expect(after.hasFeature('hr_payroll.payroll')).toBe(false);
  });

  it('heartbeats: the signed answer is stored and verified by the runtime', async () => {
    const lic = await runtimeLicense();
    const outcome = await heartbeatOnce({
      state,
      client: client(),
      keys,
      fingerprint: lic.fingerprint,
      usage: () => readUsage(runtimeApp.db, 'abc'),
      runtimeVersion: '1.0.0',
      packageVersion: () => null,
      integrity: () => integritySummary(runtimeApp.db),
    });
    expect(outcome).toMatchObject({ ok: true, answer: { status: 'ok' } });
    expect(state.read(STATE_FILES.heartbeat)).toMatch(/^ey/);
    const inst = await services.clients.instance(instanceId);
    expect(inst.instance).toMatchObject({ status: 'active', runtimeVersion: '1.0.0' });
  });
});

describe('config packages (P3-08, P3-12, P3-13)', () => {
  async function effectiveEmployeeFields() {
    const lic = await runtimeLicense();
    // As erp-api loads it in a licensed install (P9-02): each package's stored signed token is
    // re-verified and its overlay used; nothing may be reported.
    const problems: string[] = [];
    const store = new MetadataStore({
      db: runtimeApp.db,
      modules: modulesForLicense(lic),
      checkIntervalMs: 0,
      verify: installedPackageVerifier(lic, keys),
      onIntegrity: (_ok, found) => {
        problems.push(...found);
      },
    });
    const loaded = await store.get(tenantId);
    expect(problems).toEqual([]);
    return loaded.metadata.entities
      .find((e) => e.key === 'hr_payroll.employee')!
      .fields.map((f) => f.key);
  }
  const poll = async (cp = client()) =>
    pollPackagesOnce({
      state,
      client: cp,
      keys,
      license: await runtimeLicense(),
      ownerDb: runtimeOwner.db,
      tenantCode: 'abc',
    });

  it('a custom field added in Studio reaches the runtime after publish', async () => {
    expect(await effectiveEmployeeFields()).not.toContain('blood_donor');
    await services.studio.saveDraft(instanceId, 0, [BLOOD_DONOR], actor);
    const pkg = await services.studio.publish(instanceId, 'Blood donor field', actor);
    expect(pkg.version).toBe(1);
    expect(await poll()).toEqual({ applied: 1, error: null });
    expect(await effectiveEmployeeFields()).toContain('blood_donor');
    const [row] = await control.db
      .select()
      .from(configPackages)
      .where(eq(configPackages.instanceId, instanceId));
    expect(row).toMatchObject({ status: 'applied' });
    expect(await poll()).toEqual({ applied: null, error: null }); // nothing newer
  });

  it('rollback: removing the field, then rolling back to version 1, restores it', async () => {
    await services.studio.saveDraft(instanceId, 1, [], actor);
    await services.studio.publish(instanceId, 'remove', actor);
    expect((await poll()).applied).toBe(2);
    expect(await effectiveEmployeeFields()).not.toContain('blood_donor');
    const rb = await services.studio.rollback(instanceId, 1, actor);
    expect(rb).toMatchObject({ version: 3, rollbackOf: 1 });
    expect((await poll()).applied).toBe(3);
    expect(await effectiveEmployeeFields()).toContain('blood_donor');
  });

  it('a tampered package is rejected and nothing is installed', async () => {
    await services.studio.saveDraft(
      instanceId,
      2,
      [BLOOD_DONOR, { op: 'hideField', entity: 'hr_payroll.employee', field: 'blood_donor' }],
      actor,
    );
    await services.studio.publish(instanceId, 'hide', actor);
    const real = client();
    const tampering = new ControlPlaneClient({ baseUrl, state });
    tampering.latestPackage = async (id, lid, after) => {
      const offer = await real.latestPackage(id, lid, after);
      if (!offer) return null;
      const [h, p, s] = offer.package.split('.');
      const payload = JSON.parse(Buffer.from(p!, 'base64url').toString()) as {
        overlay: { operations: unknown[] };
      };
      payload.overlay.operations = [
        BLOOD_DONOR,
        { op: 'hideField', entity: 'hr_payroll.employee', field: 'full_name' },
      ];
      return {
        version: offer.version,
        package: `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`,
      };
    };
    const result = await poll(tampering);
    expect(result.applied).toBeNull();
    expect(result.error).toMatch(/^bad_signature/);
    const versions = await runtimeOwner.db
      .select({ v: metaPackages.version })
      .from(metaPackages)
      .where(eq(metaPackages.tenantId, tenantId));
    expect(versions.map((r) => r.v).sort()).toEqual([1, 2, 3]);
    const [row] = await control.db
      .select()
      .from(configPackages)
      .where(eq(configPackages.version, 4));
    expect(row).toMatchObject({ status: 'failed' });
    // The genuine package installs.
    expect((await poll()).applied).toBe(4);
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

  it('the agent hands the updater only a release the release key signed; the outcome is recorded', async () => {
    const lic = await runtimeLicense();
    const deps = { client: client(), keys, license: lic, current: '1.0.0' };
    expect(await checkRelease(deps)).toEqual({ status: 'none' });
    const created = await services.releases.create(
      {
        version: '1.1.0',
        channel: 'stable',
        changelog: 'Faster reports',
        imageDigests: digests,
        manifests: [...CATALOG_MANIFESTS],
      },
      actor,
    );
    await services.releases.publish(created.id, actor);
    expect(await checkRelease(deps)).toEqual({
      status: 'offer',
      version: '1.1.0',
      changelog: 'Faster reports',
      imageDigests: digests,
      minDbVersion: null,
    });

    // A changed digest on the way breaks the signature: nothing is offered to the updater.
    const real = client();
    const tampering = new ControlPlaneClient({ baseUrl, state });
    tampering.latestRelease = async (...args) => {
      const offer = (await real.latestRelease(...args))!;
      const [h, p, s] = offer.release.split('.');
      const payload = JSON.parse(Buffer.from(p!, 'base64url').toString()) as {
        imageDigests: Record<string, string>;
      };
      payload.imageDigests['erp-api'] = `sha256:${'9'.repeat(64)}`;
      return {
        ...offer,
        release: `${h}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.${s}`,
      };
    };
    const refused = await checkRelease({ ...deps, client: tampering });
    expect(refused.status).toBe('refused');

    await reportRelease(
      { client: client(), license: lic },
      {
        fromVersion: '1.0.0',
        version: '1.1.0',
        status: 'rolled_back',
        error: 'health check',
        backupId: 'b1',
      },
    );
    const rows = await control.db.select().from(instanceUpdates);
    expect(rows).toEqual([
      expect.objectContaining({ toVersion: '1.1.0', status: 'rolled_back', backupId: 'b1' }),
    ]);
  });
});

describe('offline (P3-06 AC)', () => {
  it('no license server → grace after two intervals → read-only after the heartbeat grace', async () => {
    const lic = await runtimeLicense();
    const offline = await heartbeatOnce({
      state,
      client: client('http://127.0.0.1:9'),
      keys,
      fingerprint: lic.fingerprint,
      usage: () => readUsage(runtimeApp.db, 'abc'),
      runtimeVersion: '1.0.0',
      packageVersion: () => null,
    });
    expect(offline).toMatchObject({ ok: false, reason: 'unreachable' });
    const day = 86_400_000;
    const last = Date.now();
    expect((await runtimeLicense(new Date(last + 1 * day).toISOString())).status().state).toBe(
      'active',
    );
    const grace = (await runtimeLicense(new Date(last + 3 * day).toISOString())).status();
    expect(grace).toMatchObject({ state: 'grace', reasons: ['heartbeat_overdue'] });
    const readonly = await runtimeLicense(new Date(last + 15 * day).toISOString());
    expect(readonly.status()).toMatchObject({ state: 'readonly', reasons: ['heartbeat_overdue'] });
    expect(() => readonly.assertActive('write')).toThrow(/read-only/);
  });
});
