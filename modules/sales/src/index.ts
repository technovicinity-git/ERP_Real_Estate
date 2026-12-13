// @nexus/module-sales — Sales, general (sales): price lists, quotations, sales invoices for goods
// and services, credit notes and customer receipts with VDS / AIT, allocations, the customer
// statement and the sales reports (docs/08-MODULES/sales-general.md, P7-06). Builds on
// inventory's items and stock ledger, accounting's postings and core_admin's parties.
import { fileURLToPath } from 'node:url';

export {
  type AccountingPort,
  CUSTOMER_TYPES,
  DOC_TYPES,
  ENTITIES,
  type InventoryPort,
  type NumberIssuer,
  type PartyPort,
  SALES_MAPPINGS,
  SALES_SETTINGS,
  type SalesDeps,
  type StockPort,
  type TransitionHookContext,
} from './common.js';
export {
  CREDIT_NOTE_AGGREGATE,
  creditNoteCancelled,
  creditNotePosted,
  INVOICE_AGGREGATE,
  invoiceCancelled,
  invoicePosted,
} from './events.js';
export { type EntityHookContext, type EntityHookSet, salesHooks, WORKFLOW_HOOKS } from './hooks.js';
export { manifest } from './manifest.js';
export { INVOICE_PRINT, RECEIPT_PRINT } from './metadata-print.js';
export { salesReports } from './metadata-reports.js';
export { type RouteKit, salesRoutes } from './routes.js';
export {
  aging,
  AGING_BUCKETS,
  type AgingBucket,
  allocateOldestFirst,
  bucketOf,
  creditNoteJournal,
  daysOverdue,
  invoiceJournal,
  type JournalLine,
  type LineAmounts,
  lineAmounts,
  merged,
  netRate,
  type PaymentStatus,
  pickPriceList,
  receiptJournal,
  settlement,
  statementRows,
  type Totals,
  totals,
} from './rules.js';
export { SalesService } from './sales-service.js';
export {
  type AllocationInput,
  type AllocationSource,
  SettlementService,
} from './settlement-service.js';

/** This module's migrations: price lists, quotations, invoices, credit notes, receipts (P7-06). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
