// @nexus/module-group-housing — Group Housing (group_housing): buyer Groups, joint account,
// committees, planning, execution, replacement, lottery allocation (docs/08-MODULES/group-housing.md).
// Public surface: the service (land unit status, members, Groups, roster) — never the tables.
import { fileURLToPath } from 'node:url';

export {
  type EntityHookContext,
  type EntityHookSet,
  groupHousingHooks,
  HOOK_KEYS,
} from './hooks.js';
export { manifest } from './manifest.js';
export {
  type FundBookPort,
  type GroupProjectDeps,
  GroupProjectService,
  type ProjectPort,
} from './project-service.js';
export { groupHousingRoutes, type GroupHousingRouteServices, type RouteKit } from './routes.js';
export { landCostFor, landStatusOf, planLandUnits, saleProgress, unitSalePrice } from './rules.js';
export {
  type AccountingPort,
  LAND_MAPPINGS,
  UNIT_SALE_DOC_TYPE,
  UNIT_SALE_ENTITY,
  UNIT_SALE_PAYMENT_ENTITY,
  UNIT_SALE_RECEIPT_DOC_TYPE,
  type UnitSaleDeps,
  UnitSaleService,
} from './sale-service.js';
export {
  DECISION_ENTITY,
  GROUP_ENTITY,
  type GroupHousingDeps,
  GroupHousingService,
  LAND_ENTITY,
  MEMBER_DOC_TYPE,
  MEMBER_ENTITY,
  type NumberIssuer,
  type PartyPort,
  type TransitionHookContext,
} from './service.js';

/** This module's migrations: lands, units, members, Groups, decisions, roster, unit sales, projects, committees (P5b-02..06). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
