// @nexus/module-bd-compliance — Bangladesh Compliance (bd_compliance): VAT rates with property
// VAT slabs, VDS / TDS rates and suppliers' tax profiles, the register of what was withheld,
// treasury challans and certificates (docs/08-MODULES/reports-bd-payments.md B; P8-01, P8-03).
// Real estate takes the property VAT rate and purchase the VDS / TDS rates through ports erp-api
// wires to this module's service.
import { fileURLToPath } from 'node:url';

export {
  type AccountingPort,
  BD_MAPPINGS,
  BD_SETTINGS,
  type BdDeps,
  DOC_TYPES,
  ENTITIES,
  MODULE,
  type NumberIssuer,
  type PartyPort,
  PROPERTY_VAT_MODES,
  type PropertyVatMode,
  type TransitionHookContext,
  WITHHOLDING_KINDS,
  type WithholdingKind,
} from './common.js';
export { bdHooks, type EntityHookContext, type EntityHookSet, WORKFLOW_HOOKS } from './hooks.js';
export { manifest } from './manifest.js';
export { CERTIFICATE_PRINT } from './metadata-print.js';
export { bdReports } from './metadata-reports.js';
export { bdRoutes, type RouteKit } from './routes.js';
export {
  checkSlabs,
  depositJournal,
  inForce,
  pickPropertyVat,
  pickWithholding,
  PROPERTY_KINDS,
  type PropertyKind,
  propertyKindOf,
  vatOn,
  withheld,
} from './rules.js';
export { BdService, type WithheldDocument, type WithholdingRatesInput } from './service.js';
export { STANDARD_VAT_RATES, STANDARD_WITHHOLDING_RATES } from './standard.js';

/** This module's migrations: rates, profiles, the withholding register, challans, certificates. */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
