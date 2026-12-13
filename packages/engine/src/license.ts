// Runtime license wiring shared by erp-api and erp-worker (docs/05 §3.3, §10, P3-05): the
// database half of the license store (identity + trusted clock via SECURITY DEFINER functions,
// migration 0019), loading the license from the agent's state folder, the module set it allows,
// and the repository write guard.
import { type EnabledFeatures, type ModuleSet } from '@nexus/core-metadata';
import { type Database, setWriteGuard } from '@nexus/db';
import {
  licenseKeys,
  type LicenseStore,
  type PublicKeySet,
  RuntimeLicense,
} from '@nexus/licensing';
import { sql } from 'drizzle-orm';

import { devLicense, loadModules } from './modules.js';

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
