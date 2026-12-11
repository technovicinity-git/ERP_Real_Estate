// The permission catalog of this installation (docs/09 §2.1): built once at boot from the
// module set the license selects (P2-03 loader, `src/modules/registry.ts`).
import {
  type EnabledFeatures,
  mergeMetadata,
  metadataPermissions,
  type PermissionCatalog,
} from '@nexus/core-metadata';

import { devLicense, loadModules, MODULE_MANIFESTS } from '../modules/registry.js';

export { devLicense, MODULE_MANIFESTS };

/** Module key → label, for the role editor's module sections. */
export function moduleLabels(): ReadonlyMap<string, { en: string; bn?: string | undefined }> {
  return new Map(MODULE_MANIFESTS.map((m) => [m.key, m.label]));
}

/**
 * The catalog of the base metadata (no config package): declared keys plus those the base
 * metadata implies (`report.<key>`, `wf.<workflow>.<transition>`…). The runtime swaps in the
 * catalog of the EFFECTIVE metadata once it is loaded (MetadataStore onChange).
 */
export function createCatalog(enabled: EnabledFeatures = devLicense()): PermissionCatalog {
  const modules = loadModules(enabled);
  const { metadata } = mergeMetadata(modules.baseMetadata(), null, { modules });
  return modules.catalog(metadataPermissions(metadata));
}
