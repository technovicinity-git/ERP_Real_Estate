// The modules this runtime ships and the module set the license selects (docs/02 §2, 04 §3.3,
// P2-03). `loadModules(license)` resolves dependencies and modes once at boot; everything else —
// the permission catalog, the base metadata, the route guard, migrations — reads the result.
// Until the signed license exists (P3-05) a development provider enables every feature.
import {
  allFeaturesEnabled,
  type EnabledFeatures,
  type ModuleManifest,
  type ModuleSet,
  resolveModules,
} from '@nexus/core-metadata';
import type { MigrationModule } from '@nexus/db';
import {
  manifest as accounting,
  migrationsFolder as accountingMigrations,
} from '@nexus/module-accounting';
import {
  manifest as bdCompliance,
  migrationsFolder as bdComplianceMigrations,
} from '@nexus/module-bd-compliance';
import {
  manifest as coreAdmin,
  migrationsFolder as coreAdminMigrations,
} from '@nexus/module-core-admin';
import { manifest as crm, migrationsFolder as crmMigrations } from '@nexus/module-crm';
import {
  manifest as groupHousing,
  migrationsFolder as groupHousingMigrations,
} from '@nexus/module-group-housing';
import {
  manifest as hrPayroll,
  migrationsFolder as hrPayrollMigrations,
} from '@nexus/module-hr-payroll';
import {
  manifest as inventory,
  migrationsFolder as inventoryMigrations,
} from '@nexus/module-inventory';
import {
  manifest as payments,
  migrationsFolder as paymentsMigrations,
} from '@nexus/module-payments-sslcommerz';
import {
  manifest as purchase,
  migrationsFolder as purchaseMigrations,
} from '@nexus/module-purchase';
import {
  manifest as realEstate,
  migrationsFolder as realEstateMigrations,
} from '@nexus/module-real-estate';
import { manifest as reports } from '@nexus/module-reports';
import { manifest as sales, migrationsFolder as salesMigrations } from '@nexus/module-sales';

export interface ShippedModule {
  manifest: ModuleManifest;
  /** Drizzle migrations folder; absent while the module has no tables yet. */
  migrationsFolder?: string;
}

export const SHIPPED_MODULES: readonly ShippedModule[] = [
  { manifest: coreAdmin, migrationsFolder: coreAdminMigrations },
  { manifest: reports },
  { manifest: accounting, migrationsFolder: accountingMigrations },
  { manifest: realEstate, migrationsFolder: realEstateMigrations },
  { manifest: groupHousing, migrationsFolder: groupHousingMigrations },
  { manifest: crm, migrationsFolder: crmMigrations },
  { manifest: inventory, migrationsFolder: inventoryMigrations },
  { manifest: purchase, migrationsFolder: purchaseMigrations },
  { manifest: hrPayroll, migrationsFolder: hrPayrollMigrations },
  { manifest: sales, migrationsFolder: salesMigrations },
  { manifest: bdCompliance, migrationsFolder: bdComplianceMigrations },
  { manifest: payments, migrationsFolder: paymentsMigrations },
];

export const MODULE_MANIFESTS: readonly ModuleManifest[] = SHIPPED_MODULES.map((m) => m.manifest);

/** Development stand-in for the signed license (P3-05): every module and feature on. */
export function devLicense(): EnabledFeatures {
  return allFeaturesEnabled(MODULE_MANIFESTS);
}

export function loadModules(
  license: EnabledFeatures = devLicense(),
  shipped: readonly ShippedModule[] = SHIPPED_MODULES,
): ModuleSet {
  return resolveModules(
    shipped.map((m) => m.manifest),
    license,
  );
}

/**
 * Migration folders of the modules that are or were enabled, dependencies first. A module the
 * client never had creates no tables; one deselected later keeps its tables and data.
 */
export function migrationModules(
  set: ModuleSet,
  shipped: readonly ShippedModule[] = SHIPPED_MODULES,
): MigrationModule[] {
  const folders = new Map(shipped.map((m) => [m.manifest.key, m.migrationsFolder]));
  return set.migrating.flatMap((m) => {
    const folder = folders.get(m.key);
    return folder ? [{ key: m.key, folder }] : [];
  });
}
