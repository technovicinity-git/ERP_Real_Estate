// Config package polling and install (docs/04 §4, P3-13). The agent asks the control plane for a
// package newer than the installed one, verifies it (package key, instance from the license,
// version, runtime range, content hash), installs it with the owner connection through the same
// `applyPackage` as `meta:apply` (merge with the LICENSED base — a package can never enable
// anything; schema sync; one transaction), and reports `applied` or `failed`. erp-api notices the
// new active package within seconds. A tampered package never reaches the database.
import { satisfiesRange } from '@nexus/core-metadata';
import { type Database, metaPackages } from '@nexus/db';
import { applyPackage, modulesForLicense, RUNTIME_VERSION } from '@nexus/engine';
import {
  PackageError,
  type PublicKeySet,
  type RuntimeLicense,
  verifyPackage,
} from '@nexus/licensing';
import { desc, eq, sql } from 'drizzle-orm';

import { type ControlPlaneClient, newNonce } from './control-plane.js';
import type { AgentState } from './state.js';

export interface PackageDeps {
  state: AgentState;
  client: ControlPlaneClient;
  keys: PublicKeySet;
  license: RuntimeLicense;
  ownerDb: Database;
  tenantCode: string;
  runtimeVersion?: string;
}

export interface PollResult {
  applied: number | null;
  error: string | null;
}

async function tenantId(db: Database, code: string): Promise<string> {
  const { rows } = await db.execute<{ id: string }>(
    sql`select id from tenants where code = ${code} limit 1`,
  );
  const id = rows[0]?.id;
  if (!id) throw new Error(`Tenant "${code}" not found — run db:seed first`);
  return id;
}

/** One poll: install at most the newest package; report the outcome. */
export async function pollPackagesOnce(deps: PackageDeps): Promise<PollResult> {
  const lic = deps.license.license;
  if (!lic) return { applied: null, error: null };
  const tenant = await tenantId(deps.ownerDb, deps.tenantCode);
  const [latest] = await deps.ownerDb
    .select({ version: metaPackages.version })
    .from(metaPackages)
    .where(eq(metaPackages.tenantId, tenant))
    .orderBy(desc(metaPackages.version))
    .limit(1);
  const installed = latest?.version ?? 0;
  const offer = await deps.client.latestPackage(lic.instanceId, lic.lid, installed);
  if (!offer) return { applied: null, error: null };

  const report = (status: 'applied' | 'failed', error?: string) =>
    deps.client
      .reportPackage(lic.instanceId, {
        lid: lic.lid,
        version: offer.version,
        status,
        ...(error ? { error: error.slice(0, 2000) } : {}),
        nonce: newNonce(),
        ts: new Date().toISOString(),
      })
      .catch(() => undefined);
  try {
    const runtime = deps.runtimeVersion ?? RUNTIME_VERSION;
    const pkg = verifyPackage(offer.package, deps.keys, {
      instanceId: lic.instanceId,
      installedVersion: installed,
      runtimeSatisfies: (range) => satisfiesRange(runtime, range),
    });
    await applyPackage(
      { ownerDb: deps.ownerDb, modules: modulesForLicense(deps.license), runtimeVersion: runtime },
      {
        tenantId: tenant,
        overlay: pkg.overlay,
        installedBy: 'agent',
        // Kept so erp-api and the worker re-verify it on every load (05 §6, P9-02).
        signed: offer.package,
        ...(pkg.notes ? { notes: pkg.notes } : {}),
      },
    );
    deps.state.savePackageVersion(pkg.version);
    await report('applied');
    return { applied: pkg.version, error: null };
  } catch (error) {
    const e = error as { message?: string; details?: { path: string; message: string }[] };
    const message =
      error instanceof PackageError
        ? `${error.code}: ${error.message}`
        : [
            e.message ?? String(error),
            ...(e.details ?? []).slice(0, 5).map((d) => `${d.path}: ${d.message}`),
          ].join(' · ');
    await report('failed', message);
    return { applied: null, error: message };
  }
}
