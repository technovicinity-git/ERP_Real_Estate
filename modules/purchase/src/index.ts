// @nexus/module-purchase — Purchase (purchase): requisitions, suppliers' quotations, comparative
// statements and purchase orders with approvals (docs/08-MODULES/purchase-inventory.md, P6-03).
// Builds on inventory's public stock service (items, units, warehouses) and core_admin's parties.
import { fileURLToPath } from 'node:url';

export {
  type EntityHookContext,
  type EntityHookSet,
  purchaseHooks,
  WORKFLOW_HOOKS,
} from './hooks.js';
export { manifest } from './manifest.js';
export { SETTINGS } from './metadata.js';
export { ORDER_PRINT, orderPrintTemplate } from './metadata-print.js';
export {
  DOC_TYPES,
  ENTITIES,
  type InventoryPort,
  type NumberIssuer,
  type PartyPort,
  PurchaseService,
  SUPPLIER_TYPES,
  type TransitionHookContext,
} from './purchase-service.js';
export { purchaseRoutes, type RouteKit } from './routes.js';
export {
  landedRate,
  type LineAmounts,
  lineAmounts,
  lowestOffers,
  type Offer,
  orderStatusOf,
  remaining,
  type Totals,
  totals,
} from './rules.js';

/** This module's migrations: requisitions, quotations, comparative statements, purchase orders. */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
