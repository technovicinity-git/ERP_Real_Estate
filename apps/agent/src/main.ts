// The runtime agent (docs/05 §4, 10 §5, P3-06/P3-13):
//   agent activate <LICENSE-KEY>   bind this install to its license (installer step)
//   agent heartbeat                one heartbeat now
//   agent verify-image <ref>       refuse an image without the vendor's signature (P9-04)
//   agent run                      heartbeats every license interval (retry sooner when offline)
//                                  and config-package polling
import { createDb } from '@nexus/db';
import {
  integritySummary,
  loadRuntimeLicense,
  RUNTIME_VERSION,
  startIntegrityChecks,
} from '@nexus/engine';
import { imageSigningKeys, licenseKeys } from '@nexus/licensing';
import { pino } from 'pino';

import { activate } from './activate.js';
import { loadAgentConfig } from './config.js';
import { ControlPlaneClient } from './control-plane.js';
import { heartbeatOnce } from './heartbeat.js';
import { pollPackagesOnce } from './packages.js';
import { RegistryClient } from './registry.js';
import { AgentState } from './state.js';
import { readDisk, readUsage } from './usage.js';

const RETRY_MINUTES = 15;

const config = loadAgentConfig();
const logger = pino({ level: config.logLevel, base: { service: 'agent' } });
const state = new AgentState(config.stateDir);
const keys = licenseKeys(config.production);
const client = new ControlPlaneClient({ baseUrl: config.controlPlaneUrl, state });
const app = createDb({ connectionString: config.databaseUrl, max: 2 });
const owner = createDb({ connectionString: config.migrationDatabaseUrl, max: 2 });

/** The install's fingerprint, computed exactly as erp-api computes it. */
async function currentFingerprint() {
  state.installId();
  const license = await loadRuntimeLicense({
    db: app.db,
    stateDir: config.stateDir,
    domain: config.domain,
    production: config.production,
    keys,
  });
  return { license, fingerprint: license.fingerprint };
}

async function beat() {
  const { fingerprint } = await currentFingerprint();
  const outcome = await heartbeatOnce({
    state,
    client,
    keys,
    fingerprint,
    usage: async () => ({
      ...(await readUsage(app.db, config.tenantCode)),
      ...(await readDisk(config.stateDir)),
    }),
    runtimeVersion: RUNTIME_VERSION,
    packageVersion: () => state.packageVersion() || null,
    integrity: () => integritySummary(app.db),
  });
  if (outcome.ok)
    logger.info(
      { status: outcome.answer.status, renewed: outcome.licenseRenewed },
      'Heartbeat answered',
    );
  else logger.warn({ reason: outcome.reason, message: outcome.message }, 'Heartbeat failed');
  return outcome;
}

async function packages() {
  const { license } = await currentFingerprint();
  const result = await pollPackagesOnce({
    state,
    client,
    keys,
    license,
    ownerDb: owner.db,
    tenantCode: config.tenantCode,
  });
  if (result.applied) logger.info({ version: result.applied }, 'Config package installed');
  if (result.error) logger.error({ error: result.error }, 'Config package install failed');
}

async function main() {
  const [command, arg] = process.argv.slice(2).filter((a) => a !== '--');
  if (command === 'activate') {
    if (!arg) throw new Error('Usage: agent activate <LICENSE-KEY>');
    const { fingerprint } = await currentFingerprint();
    const license = await activate(
      { state, client, keys, fingerprint, domain: config.domain },
      arg,
    );
    logger.info(
      { lid: license.lid, client: license.clientName, expiresAt: license.expiresAt },
      'Activated',
    );
    await beat();
    return;
  }
  // Before an image is used (updates, P9-06): only images the vendor signed (P9-04).
  if (command === 'verify-image') {
    if (!arg) throw new Error('Usage: agent verify-image <registry/repository@sha256:…>');
    const verdict = await new RegistryClient(config.registry).verify(
      arg,
      imageSigningKeys(config.production),
    );
    if (verdict.ok) logger.info({ image: arg }, 'Image signature verified');
    else {
      logger.error(
        { image: arg, reason: verdict.reason },
        'Image refused: not signed by the vendor',
      );
      process.exitCode = 1;
    }
    return;
  }
  if (command === 'heartbeat') {
    const outcome = await beat();
    if (!outcome.ok) process.exitCode = 1;
    return;
  }
  if (command === 'run') {
    // Integrity self-check of the agent's own files (05 §6, P9-02); results go out with heartbeats.
    await startIntegrityChecks({
      db: app.db,
      component: 'agent',
      production: config.production,
      onResult: (r) => {
        if (r.status === 'failed') logger.warn({ problems: r.problems }, 'Integrity check failed');
      },
    });
    let stopping = false;
    const loop = async (
      name: string,
      everyMinutes: () => Promise<number>,
      task: () => Promise<boolean>,
    ) => {
      while (!stopping) {
        let ok = false;
        try {
          ok = await task();
        } catch (err) {
          logger.error({ err }, `${name} failed`);
        }
        const minutes = ok ? await everyMinutes() : RETRY_MINUTES;
        await new Promise((r) => setTimeout(r, minutes * 60_000).unref());
      }
    };
    const heartbeatEvery = async () => {
      if (config.heartbeatIntervalMinutes) return config.heartbeatIntervalMinutes;
      const { license } = await currentFingerprint();
      return (license.license?.heartbeat.intervalHours ?? 24) * 60;
    };
    process.on('SIGTERM', () => {
      stopping = true;
      void Promise.allSettled([app.close(), owner.close()]).then(() => process.exit(0));
    });
    void loop('Heartbeat', heartbeatEvery, async () => (await beat()).ok);
    void loop(
      'Package poll',
      () => Promise.resolve(config.packagePollMinutes),
      async () => {
        await packages();
        return true;
      },
    );
    // Keep the process alive.
    setInterval(() => undefined, 1 << 30);
    return;
  }
  throw new Error(
    'Usage: agent activate <LICENSE-KEY> | heartbeat | run | verify-image <image@digest>',
  );
}

// Not top-level await: release builds are CommonJS bundles compiled to bytecode (P9-01).
void (async () => {
  try {
    await main();
  } catch (error) {
    logger.error({ err: error }, error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    if (process.argv[2] !== 'run') await Promise.allSettled([app.close(), owner.close()]);
  }
})();
