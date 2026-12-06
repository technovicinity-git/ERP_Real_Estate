// @nexus/module-real-estate — Real Estate (real_estate). Public surface for other modules: the
// unit status service (`RealEstateService.changeStatus`) — never the tables (AGENTS §3).
import { fileURLToPath } from 'node:url';

export { type ProjectAssignmentTargets, projectAssignmentTargets } from './assignment-targets.js';
export { type EntityHookContext, type EntityHookSet, HOOK_KEYS, realEstateHooks } from './hooks.js';
export { holdExpiryJob, type HoldExpiryJobDeps } from './jobs.js';
export { HOLD_EXPIRY_JOB, manifest } from './manifest.js';
export { UNIT_STATUS_OPTIONS } from './metadata.js';
export { GenerateUnitsRequestSchema, realEstateRoutes, type RouteKit } from './routes.js';
export {
  buildingLevels,
  canTransition,
  computePrice,
  DEFAULT_HOLD_HOURS,
  DEFAULT_HOLD_MAX_HOURS,
  floorLabel,
  holdExpiry,
  holdHours,
  listInForce,
  matchRate,
  type PriceListRef,
  type PriceRate,
  type PriceRule,
  type PriceUnit,
  ruleApplies,
  settingHours,
  UNIT_TRANSITIONS,
  unitCode,
} from './rules.js';
export * as realEstateSchema from './schema.js';
export {
  type GenerateUnitsInput,
  HOLD_HOURS_SETTING,
  HOLD_MAX_HOURS_SETTING,
  type RealEstateDeps,
  RealEstateService,
  type StatusChange,
} from './service.js';

/**
 * This module's migrations: projects, buildings, floors, units with the status guard and history,
 * land parcels, landowner agreements, price lists and unit holds (P5-01..P5-03, P5-06).
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
