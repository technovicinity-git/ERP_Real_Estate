// Runtime license wiring shared by erp-api and erp-worker (docs/05 §3.3, §10, P3-05): the
// database half of the license store (identity + trusted clock via SECURITY DEFINER functions,
// migration 0019), loading the license from the agent's state folder, the module set it allows,
// and the repository write guard.
import path from 'node:path';

import { type EnabledFeatures, type ModuleSet } from '@nexus/core-metadata';
import type { PdfInfo } from '@nexus/core-print';
import { type Database, setWriteGuard } from '@nexus/db';
import {
  checkIntegrity,
  integrityKeys,
  type IntegrityResult,
  licenseKeys,
  type LicenseStore,
  type PublicKeySet,
  RuntimeLicense,
  verifyInstalledPackage,
} from '@nexus/licensing';
import { sql } from 'drizzle-orm';

import { devLicense, loadModules } from './modules.js';
import { RUNTIME_VERSION } from './version.js';

export function databaseLicenseStore(db: Database): LicenseStore {
  const read = async () => {
    const { rows } = await db.execute<{ db_identity: string; max_seen: string | Date | null }>(
      sql`select db_identity, max_seen from public.nexus_license_state()`,
    );
    const row = rows[0];
    return {
      identity: row?.db_identity ?? 'unknown',
      maxSeen: row?.max_seen ? new Date(row.max_seen) : null,
    };
  };
  return {
    dbIdentity: async () => (await read()).identity,
    maxSeen: async () => (await read()).maxSeen,
    recordSeen: async (at) => {
      await db.execute(sql`select public.nexus_license_seen(${at.toISOString()}::timestamptz)`);
    },
    integrityFailedSince: async () => {
      const failed = (await integrityState(db)).filter((r) => r.status === 'failed');
      const times = failed.map((r) => r.firstFailedAt?.getTime() ?? Date.now());
      return times.length ? new Date(Math.min(...times)) : null;
    },
  };
}

// ------------------------------------------------------------------ integrity (05 §6, P9-02)

export type IntegrityComponent = 'erp-api' | 'erp-worker' | 'agent' | 'metadata';

export interface IntegrityRow {
  component: string;
  status: 'ok' | 'failed';
  problems: string[];
  firstFailedAt: Date | null;
  checkedAt: Date;
}

/** Records a component's check (the first failure time is kept until it passes again). */
export async function reportIntegrity(
  db: Database,
  component: IntegrityComponent,
  ok: boolean,
  problems: readonly string[],
): Promise<void> {
  await db.execute(
    sql`select public.nexus_integrity_report(${component}, ${ok}, ${JSON.stringify(problems.slice(0, 50))}::jsonb)`,
  );
}

export async function integrityState(db: Database): Promise<IntegrityRow[]> {
  const { rows } = await db.execute<{
    component: string;
    status: 'ok' | 'failed';
    problems: string[] | null;
    first_failed_at: string | Date | null;
    checked_at: string | Date;
  }>(sql`select * from public.nexus_integrity_state()`);
  return rows.map((r) => ({
    component: r.component,
    status: r.status,
    problems: r.problems ?? [],
    firstFailedAt: r.first_failed_at ? new Date(r.first_failed_at) : null,
    checkedAt: new Date(r.checked_at),
  }));
}

/** Summary for the heartbeat (05 §4/§6): failed if any component fails. */
export async function integritySummary(db: Database): Promise<{
  status: 'ok' | 'failed';
  failedSince: string | null;
  problems: string[];
}> {
  const failed = (await integrityState(db)).filter((r) => r.status === 'failed');
  const since = failed
    .map((r) => r.firstFailedAt?.getTime())
    .filter((t): t is number => t !== undefined);
  return {
    status: failed.length ? 'failed' : 'ok',
    failedSince: since.length ? new Date(Math.min(...since)).toISOString() : null,
    problems: failed
      .flatMap((r) => r.problems.map((p) => `${r.component}: ${p}`.slice(0, 300)))
      .slice(0, 50),
  };
}

/** The folder of the running bundle (release images: `/app`). */
export const bundleDir = (): string => path.dirname(path.resolve(process.argv[1] ?? '.'));

export interface IntegrityCheckConfig {
  db: Database;
  component: Exclude<IntegrityComponent, 'metadata'>;
  production: boolean;
  /** Default: the running bundle's folder. */
  dir?: string;
  keys?: PublicKeySet;
  /** Re-check period; default 6 h. */
  intervalMs?: number;
  onResult?: (result: IntegrityResult) => void;
}

/**
 * Checks this process's own files now and every `intervalMs`, and records the result (skipped
 * in development runs without a manifest). Never throws: a failure is reported, not fatal.
 */
export async function startIntegrityChecks(
  config: IntegrityCheckConfig,
): Promise<{ first: IntegrityResult; stop: () => void }> {
  const run = async (): Promise<IntegrityResult> => {
    let result: IntegrityResult;
    try {
      result = checkIntegrity({
        dir: config.dir ?? bundleDir(),
        keys: config.keys ?? integrityKeys(config.production),
        production: config.production,
      });
    } catch (error) {
      result = {
        status: 'failed',
        problems: [`check: ${error instanceof Error ? error.message : String(error)}`],
        app: null,
        checkedAt: new Date().toISOString(),
      };
    }
    if (result.status !== 'skipped') {
      await reportIntegrity(
        config.db,
        config.component,
        result.status === 'ok',
        result.problems,
      ).catch(() => undefined);
    }
    config.onResult?.(result);
    return result;
  };
  const first = await run();
  const timer = setInterval(() => void run(), config.intervalMs ?? 6 * 3_600_000);
  timer.unref();
  return { first, stop: () => clearInterval(timer) };
}

/**
 * `X-Nexus-Build` / PDF / page watermark (05 §7): runtime version + the license's watermark.
 */
export const buildTag = (license: RuntimeLicense): string =>
  `${RUNTIME_VERSION}+${license.watermark}`;

/** Document information of every printed PDF (05 §7, P9-03). */
export function pdfInfo(license: RuntimeLicense): PdfInfo {
  const tag = buildTag(license);
  return {
    creator: 'Nexus ERP',
    producer: `Nexus ERP ${RUNTIME_VERSION} (Chromium)`,
    keywords: `nexus-build:${tag}`,
    custom: { NexusBuild: tag },
  };
}

/**
 * Verifier of installed config packages for the metadata store (05 §6): licensed installs only
 * use packages whose stored signed token verifies for this instance; dev mode trusts the rows.
 */
export function installedPackageVerifier(license: RuntimeLicense, keys: PublicKeySet) {
  return (row: {
    version: number;
    signed: string | null;
  }): { ok: true; overlay: unknown } | { ok: false; reason: string } | null => {
    const lic = license.license;
    if (license.mode === 'dev' || !lic) return null;
    if (!row.signed) return { ok: false, reason: `package v${row.version}: not signed` };
    try {
      const p = verifyInstalledPackage(row.signed, keys, {
        instanceId: lic.instanceId,
        version: row.version,
      });
      return { ok: true, overlay: p.overlay };
    } catch (error) {
      return {
        ok: false,
        reason: `package v${row.version}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  };
}

export interface RuntimeLicenseConfig {
  db: Database;
  /** The agent's state folder: license.jws, heartbeat.jws, install-id. */
  stateDir: string;
  /** Primary domain of the instance (fingerprint factor). */
  domain: string;
  production: boolean;
  /** Development/test verification keys (ignored in production). */
  keys?: PublicKeySet;
  now?: () => Date;
}

export function loadRuntimeLicense(config: RuntimeLicenseConfig): Promise<RuntimeLicense> {
  return RuntimeLicense.load({
    stateDir: config.stateDir,
    domain: config.domain,
    production: config.production,
    keys: config.keys ?? licenseKeys(config.production),
    store: databaseLicenseStore(config.db),
    ...(config.now ? { now: config.now } : {}),
  });
}

/** The module selection the license allows (dev mode: everything). */
export function licensedFeatures(license: RuntimeLicense): EnabledFeatures {
  return license.enabled() ?? devLicense();
}

export function modulesForLicense(license: RuntimeLicense): ModuleSet {
  return loadModules(licensedFeatures(license));
}

/** Every repository write asks the license first (read-only mode → 402 LICENSE_READONLY). */
export function installLicenseWriteGuard(license: RuntimeLicense): void {
  setWriteGuard(() => license.assertActive('write'));
}

/**
 * The licensed module selection for tools that run before/without the app (migrations, package
 * install): the signature is checked as usual; the database clock isn't needed (it may not exist
 * yet on a first migration). Invalid in production → throws.
 */
export async function licensedModulesForTool(config: {
  stateDir: string;
  production: boolean;
  keys?: PublicKeySet;
}): Promise<ModuleSet> {
  const license = await RuntimeLicense.load({
    stateDir: config.stateDir,
    domain: '',
    production: config.production,
    keys: config.keys ?? licenseKeys(config.production),
    store: {
      dbIdentity: () => Promise.resolve(''),
      maxSeen: () => Promise.resolve(null),
      recordSeen: () => Promise.resolve(),
    },
  });
  if (license.mode === 'licensed' && !license.license)
    throw new Error('No valid license in the state folder — install or activate it first');
  return modulesForLicense(license);
}
