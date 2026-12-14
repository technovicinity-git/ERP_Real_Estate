// The runtime agent (docs/05 §4, 10 §5, P3-06/P3-13):
//   agent activate <LICENSE-KEY>   bind this install to its license (installer step)
//   agent heartbeat                one heartbeat now
//   agent verify-image <ref>       refuse an image without the vendor's signature (P9-04)
//   agent run                      heartbeats every license interval (retry sooner when offline)
//                                  config-package polling and feedback forwarding
//   agent sync                     one heartbeat, one package poll and feedback forwarding (P9-05/P9-13)
//   agent status                   license and integrity state as JSON (`nexus status/doctor`)
//   agent release-check [--current x.y.z] [--version x.y.z]
//                                  the next release, verified (`nexus update`, P9-06)
//   agent release-report <version> <applied|rolled_back|failed> [--from x] [--error m] [--backup id]
// Machine commands print one line `@@nexus-result <json>` for the installer to read.
import { createDb } from '@nexus/db';
import {
  integritySummary,
  loadRuntimeLicense,
  RUNTIME_VERSION,
  startIntegrityChecks,
} from '@nexus/engine';
import { imageSigningKeys, licenseKeys, RegistryClient } from '@nexus/licensing';
import { pino } from 'pino';

import { activate } from './activate.js';
import { loadAgentConfig } from './config.js';
import { ControlPlaneClient } from './control-plane.js';
import { forwardFeedbackOnce } from './feedback.js';
import { heartbeatOnce } from './heartbeat.js';
import { pollPackagesOnce } from './packages.js';
import { checkRelease, reportRelease } from './releases.js';
import { AgentState } from './state.js';
import { readBackup, readDisk, readUsage } from './usage.js';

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
      ...(await readBackup(config.backupStatusFile)),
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

/** Pending user feedback to vendor support (P9-13). */
async function forwardFeedback() {
  const { license } = await currentFingerprint();
  const result = await forwardFeedbackOnce({
    client,
    license,
    db: app.db,
    tenantCode: config.tenantCode,
  });
  if (result.sent || result.failed) logger.info(result, 'Feedback forwarded');
}

/** The line the installer reads (logs may come before it). */
const result = (value: unknown) =>
  process.stdout.write(`@@nexus-result ${JSON.stringify(value)}\n`);

async function main() {
  const argv = process.argv.slice(2).filter((a) => a !== '--');
  const [command, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const positional = rest.filter((a, i) => !a.startsWith('--') && !rest[i - 1]?.startsWith('--'));
  const arg = positional[0];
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
  if (command === 'sync') {
    const outcome = await beat();
    if (outcome.ok) {
      await packages();
      // Feedback never fails a sync: it waits for the next run.
      await forwardFeedback().catch((err: unknown) =>
        logger.warn({ err }, 'Feedback forwarding failed'),
      );
    }
    result({ heartbeat: outcome.ok ? outcome.answer.status : outcome.reason });
    if (!outcome.ok) process.exitCode = 1;
    return;
  }
  if (command === 'status') {
    const { license } = await currentFingerprint();
    result({
      version: RUNTIME_VERSION,
      license: license.status(),
      watermark: license.watermark,
      packageVersion: state.packageVersion() || null,
      integrity: await integritySummary(app.db),
    });
    return;
  }
  if (command === 'release-check') {
    const { license } = await currentFingerprint();
    const check = await checkRelease(
      { client, keys, license, current: flag('current') ?? RUNTIME_VERSION },
      flag('version'),
    );
    result(check);
    if (check.status === 'refused') process.exitCode = 1;
    return;
  }
  if (command === 'release-report') {
    const status = positional[1];
    if (!arg || (status !== 'applied' && status !== 'rolled_back' && status !== 'failed'))
      throw new Error(
        'Usage: agent release-report <version> <applied|rolled_back|failed> [--from x.y.z] [--error text] [--backup id]',
      );
    const { license } = await currentFingerprint();
    await reportRelease(
      { client, license },
      {
        fromVersion: flag('from') ?? null,
        version: arg,
        status,
        error: flag('error'),
        backupId: flag('backup'),
      },
    );
    result({ reported: true });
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
    void loop(
      'Feedback forwarding',
      () => Promise.resolve(config.packagePollMinutes),
      async () => {
        await forwardFeedback();
        return true;
      },
    );
    // Keep the process alive.
    setInterval(() => undefined, 1 << 30);
    return;
  }
  throw new Error(
    'Usage: agent activate <LICENSE-KEY> | heartbeat | sync | status | run | verify-image <image@digest> | release-check | release-report',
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
