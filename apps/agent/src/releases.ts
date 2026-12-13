// Runtime update offers (docs/10 §5, P9-06). The updater (`nexus update`, on the host) asks the
// agent — the part that holds the install's key and the compiled-in release keys — for the next
// release. The agent asks the control plane, verifies the signed release manifest (release key,
// every image pinned by digest, newer than what runs) and hands back only what verified. After the
// update the updater reports the outcome through the agent too.
import {
  compareVersions,
  type PublicKeySet,
  type ReleaseManifest,
  type RuntimeLicense,
  verifyRelease,
} from '@nexus/licensing';

import { type ControlPlaneClient, newNonce } from './control-plane.js';

export type ReleaseCheck =
  | { status: 'none' }
  | { status: 'refused'; reason: string }
  | {
      status: 'offer';
      version: string;
      changelog: string;
      imageDigests: ReleaseManifest['imageDigests'];
      minDbVersion: string | null;
    };

export interface ReleaseDeps {
  client: ControlPlaneClient;
  keys: PublicKeySet;
  license: RuntimeLicense;
  /** The runtime version that runs now. */
  current: string;
}

/** Only a license in good standing may update (read-only or invalid installs stay where they are). */
function blocked(license: RuntimeLicense): string | null {
  if (!license.license) return 'No valid license — activate first';
  const state = license.status().state;
  return state === 'active' || state === 'grace' ? null : `The license is ${state}`;
}

export async function checkRelease(deps: ReleaseDeps, wanted?: string): Promise<ReleaseCheck> {
  const why = blocked(deps.license);
  if (why) return { status: 'refused', reason: why };
  const lic = deps.license.license!;
  const offer = await deps.client.latestRelease(lic.instanceId, lic.lid, deps.current, wanted);
  if (!offer) return { status: 'none' };
  let manifest: ReleaseManifest;
  try {
    manifest = verifyRelease(offer.release, deps.keys);
  } catch (error) {
    return { status: 'refused', reason: error instanceof Error ? error.message : String(error) };
  }
  if (manifest.version !== offer.version)
    return { status: 'refused', reason: 'The offer and its signed manifest name other versions' };
  if (compareVersions(manifest.version, deps.current) <= 0)
    return { status: 'refused', reason: `${manifest.version} is not newer than ${deps.current}` };
  if (wanted && manifest.version !== wanted)
    return { status: 'refused', reason: `Asked for ${wanted}, offered ${manifest.version}` };
  return {
    status: 'offer',
    version: manifest.version,
    changelog: offer.changelog,
    imageDigests: manifest.imageDigests,
    minDbVersion: manifest.minDbVersion ?? null,
  };
}

export async function reportRelease(
  deps: Pick<ReleaseDeps, 'client' | 'license'>,
  report: {
    fromVersion: string | null;
    version: string;
    status: 'applied' | 'rolled_back' | 'failed';
    error?: string | undefined;
    backupId?: string | undefined;
  },
): Promise<void> {
  const lic = deps.license.license;
  if (!lic) throw new Error('No valid license — nothing to report to');
  await deps.client.reportRelease(lic.instanceId, {
    lid: lic.lid,
    fromVersion: report.fromVersion,
    version: report.version,
    status: report.status,
    ...(report.error ? { error: report.error.slice(0, 2000) } : {}),
    ...(report.backupId ? { backupId: report.backupId } : {}),
    nonce: newNonce(),
    ts: new Date().toISOString(),
  });
}
