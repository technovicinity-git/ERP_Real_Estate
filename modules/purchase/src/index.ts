// @nexus/module-purchase — Purchase (purchase): requisitions, suppliers' quotations, comparative
// statements and purchase orders with approvals (docs/08-MODULES/purchase-inventory.md, P6-03);
// goods receipts and supplier bills with 2/3-way matching, VAT, VDS and TDS (P6-04). Builds on
// inventory's public stock service, accounting's postings and core_admin's parties.
import { fileURLToPath } from 'node:url';

export {
  type BillInput,
  BillService,
  settingsWithholding,
  type WithholdingProvider,
} from './bill-service.js';
export { BILL_AGGREGATE, billCancelled, billPosted } from './events.js';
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
export {
  type AccountingPort,
  BILL_DOC_TYPE,
  BILL_ENTITY,
  PURCHASE_MAPPINGS,
  RECEIPT_DOC_TYPE,
  RECEIPT_ENTITY,
  ReceiptService,
  RECEIVING_SETTINGS,
  type ReceivingDeps,
  type StockPort,
} from './receipt-service.js';
export { purchaseRoutes, type RouteKit } from './routes.js';
export {
  billJournal,
  type BillLineAmounts,
  billLineAmounts,
  type JournalLine,
  landedRate,
  type LineAmounts,
  lineAmounts,
  lowestOffers,
  type MatchStatus,
  netRate,
  type Offer,
  orderStatusOf,
  priceMatch,
  progressOf,
  proportionalValue,
  receiptJournal,
  remaining,
  type Totals,
  totals,
} from './rules.js';

/**
 * This module's migrations: requisitions, quotations, comparative statements, purchase orders
 * (P6-03); goods receipts and supplier bills (P6-04).
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
