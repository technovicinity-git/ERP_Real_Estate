// @nexus/module-core-admin — Core / Admin (core_admin)
import { fileURLToPath } from 'node:url';

export { manifest } from './manifest.js';
export { costCenter, party, PARTY_TYPES } from './masters.js';
export {
  type CoreAdminPublic,
  coreAdminPublic,
  type CostCenterInput,
  type PartyInput,
  type PartyMatch,
  type PartySummary,
} from './public.js';

/** Shared master tables (parties, cost centres, P4-01); core_admin is always on. */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
