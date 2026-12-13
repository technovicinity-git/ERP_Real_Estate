// @nexus/module-payments-sslcommerz — Payments, SSLCommerz (payments_sslcommerz): gateway set-up,
// payment links for a sale's dues, the public pay page, the IPN confirmed with the gateway's
// validation API, automatic money receipts and settlement import (docs/08-MODULES/
// reports-bd-payments.md C; P8-04, P8-05). Real estate's collections, accounting, messaging and
// the integration secret box reach it through ports erp-api wires.
import { fileURLToPath } from 'node:url';

export {
  type AccountingPort,
  type CollectionsPort,
  DOC_TYPES,
  ENTITIES,
  LINK_TEMPLATE,
  type MessagePort,
  MODULE,
  type NumberIssuer,
  PAY_MAPPINGS,
  type PaymentDeps,
  type SecretBox,
  type TransitionHookContext,
} from './common.js';
export {
  type EntityHookContext,
  type EntityHookSet,
  paymentHooks,
  WORKFLOW_HOOKS,
} from './hooks.js';
export { manifest } from './manifest.js';
export {
  paymentPublicRoutes,
  paymentRoutes,
  PUBLIC_LIMITS,
  type PublicKit,
  type RouteKit,
  type SheetReader,
} from './routes.js';
export {
  amountToPay,
  checkValidation,
  failedStatus,
  GATEWAY_LIMITS,
  hashToken,
  isTokenShape,
  linkState,
  matchSettlement,
  newLinkToken,
  newTranId,
  readAmount,
  settlementJournal,
  type SettlementMapping,
  suggestSettlementMapping,
} from './rules.js';
export { PaymentService, type SheetData } from './service.js';
export {
  type FetchLike,
  GatewayError,
  type PaymentGatewayAdapter,
  readAnswer,
  SslCommerzAdapter,
} from './sslcommerz.js';

/** This module's migrations: gateway set-up, links, transactions, settlements. */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
