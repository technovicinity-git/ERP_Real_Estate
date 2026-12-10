// The module manifests of the current runtime release (the catalog tree comes from them, 04 §3.3).
// P3-14's release registry will keep one set per runtime version; until then: this build's.
import type { ModuleManifest } from '@nexus/core-metadata';
import { manifest as accounting } from '@nexus/module-accounting';
import { manifest as bdCompliance } from '@nexus/module-bd-compliance';
import { manifest as coreAdmin } from '@nexus/module-core-admin';
import { manifest as crm } from '@nexus/module-crm';
import { manifest as groupHousing } from '@nexus/module-group-housing';
import { manifest as hrPayroll } from '@nexus/module-hr-payroll';
import { manifest as inventory } from '@nexus/module-inventory';
import { manifest as payments } from '@nexus/module-payments-sslcommerz';
import { manifest as purchase } from '@nexus/module-purchase';
import { manifest as realEstate } from '@nexus/module-real-estate';
import { manifest as reports } from '@nexus/module-reports';
import { manifest as sales } from '@nexus/module-sales';

export const CATALOG_MANIFESTS: readonly ModuleManifest[] = [
  coreAdmin,
  reports,
  accounting,
  realEstate,
  groupHousing,
  crm,
  inventory,
  purchase,
  hrPayroll,
  sales,
  bdCompliance,
  payments,
];

/** The runtime version these manifests ship with (packages require `>=` it). Matches @nexus/engine RUNTIME_VERSION of the same release. */
export const CATALOG_RUNTIME_VERSION = '1.0.0';
