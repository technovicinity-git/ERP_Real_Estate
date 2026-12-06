// @nexus/module-crm — CRM (crm). Leads, activities, site visits, web lead capture (P5-05).
import { fileURLToPath } from 'node:url';

export { CRM_HOOK_KEYS, crmHooks, type EntityHookContext, type EntityHookSet } from './hooks.js';
export { manifest } from './manifest.js';
export { LEAD_STATUS_OPTIONS } from './metadata.js';
export {
  CAPTURE_LIMITS,
  crmPublicRoutes,
  crmRoutes,
  type PublicKit,
  type RouteKit,
} from './routes.js';
export * as crmSchema from './schema.js';
export { CAPTURE_KEY_PATTERN, type CrmDeps, CrmService, hashKey } from './service.js';

/** This module's migrations: sources, lost reasons, leads, activities, site visits, capture keys. */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
