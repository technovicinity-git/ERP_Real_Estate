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
export { groupHousingRoutes, type RouteKit } from './routes.js';
export { landStatusOf, planLandUnits, saleProgress } from './rules.js';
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

/** This module's migrations: lands, land units, owners, members, Groups, decisions, roster (P5b-02, P5b-03). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
