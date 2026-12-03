// The permission catalog of this installation (docs/09 §2.1): built once at boot from the
// module manifests and what the license enables. Until the signed license exists (P3-05) a
// development provider enables every feature.
import {
  allFeaturesEnabled,
  buildPermissionCatalog,
  type EnabledFeatures,
  type ModuleManifest,
  type PermissionCatalog,
} from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as crm } from '@nexus/module-crm';
import { manifest as groupHousing } from '@nexus/module-group-housing';
import { manifest as realEstate } from '@nexus/module-real-estate';
import { manifest as reports } from '@nexus/module-reports';

/** Manifests of the modules this runtime ships (P2-03 replaces this list with the loader). */
export const MODULE_MANIFESTS: readonly ModuleManifest[] = [
  coreAdmin,
  reports,
  accounting,
  realEstate,
  groupHousing,
  crm,
];

/** Development stand-in for `license.features` (P3-05): every module and feature on. */
export function devLicense(): EnabledFeatures {
  return allFeaturesEnabled(MODULE_MANIFESTS);
}

/** Module key → label, for the role editor's module sections. */
export function moduleLabels(): ReadonlyMap<string, { en: string; bn?: string | undefined }> {
  return new Map(MODULE_MANIFESTS.map((m) => [m.key, m.label]));
}

export function createCatalog(enabled: EnabledFeatures = devLicense()): PermissionCatalog {
  return buildPermissionCatalog(MODULE_MANIFESTS, enabled);
}
