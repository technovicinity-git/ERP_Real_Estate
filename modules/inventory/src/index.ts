// @nexus/module-inventory — Inventory (inventory): items, units of measure, warehouses and project
// sites, the stock ledger with weighted-average values and balances, opening stock, issues to
// projects, transfers, adjustments and stock counts (docs/08-MODULES/purchase-inventory.md). Public surface for other modules (purchase GRNs,
// issues to projects): the stock service — never the tables.
import { fileURLToPath } from 'node:url';

export {
  type EntityHookContext,
  type EntityHookSet,
  HOOK_KEYS,
  inventoryHooks,
  WORKFLOW_HOOKS,
} from './hooks.js';
export { manifest } from './manifest.js';
export { STOCK_SCOPE, stockReports } from './metadata-reports.js';
export {
  adjustmentJournal,
  countDifference,
  issueJournal,
  type JournalLine,
  transferJournal,
} from './movement-rules.js';
export {
  ADJUSTMENT_REASONS,
  MOVEMENT_DOC_TYPES,
  MOVEMENT_ENTITIES,
  MOVEMENT_MAPPINGS,
  MovementService,
} from './movement-service.js';
export {
  type AccountingPort,
  type NumberIssuer,
  OPENING_DOC_TYPE,
  OPENING_ENTITY,
  OpeningService,
  STOCK_MAPPINGS,
  type TransitionHookContext,
} from './opening-service.js';
export { inventoryRoutes, type RouteKit } from './routes.js';
export {
  IN_KINDS,
  type MoveInput,
  type MoveKind,
  OUT_KINDS,
  type PostedMove,
  StockService,
} from './stock-service.js';
export {
  applyIn,
  applyOut,
  applyReversal,
  averageCost,
  type Balance,
  lineValue,
  toBase,
  valueAtAverage,
} from './valuation.js';

/**
 * This module's migrations: units, categories, items, warehouses, stock ledger, opening stock;
 * issues, transfers, adjustments and stock counts.
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
