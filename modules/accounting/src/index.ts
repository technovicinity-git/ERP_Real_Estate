// @nexus/module-accounting — Accounting (accounting). Public surface for other modules:
// `AccountingPublic` (post / reverse / mapping / partyBalance) — never the tables (AGENTS §3).
import { fileURLToPath } from 'node:url';

export { BankingService, type IssueChequeInput, type ReceiveChequeInput } from './banking.js';
export { bankingRoutes } from './banking-routes.js';
export {
  guessColumns,
  isPdc,
  leafNumber,
  parseCsv,
  parseStatement,
  parseStatementAmount,
  parseStatementDate,
  reconciliationSummary,
  suggestMatches,
} from './banking-rules.js';
export {
  COA_TEMPLATES,
  type CoaTemplate,
  PROJECT_JOINT_ACCOUNT,
  REAL_ESTATE_BD,
} from './coa-template.js';
export { seedAccountingDemo } from './demo.js';
export { fundBookRoutes } from './fund-book-routes.js';
export {
  type BookRow,
  FundBookService,
  INTER_BOOK_SOURCE,
  type OpenFundBookInput,
  type TransferInput,
} from './fund-books.js';
export {
  accountingHooks,
  type EntityHookContext,
  type EntityHookSet,
  HOOK_KEYS,
  type TransitionContext,
} from './hooks.js';
export { depreciationJob, type DepreciationJobDeps } from './jobs.js';
export { DEPRECIATION_JOB, manifest } from './manifest.js';
export { AUTO_APPROVE_SETTING } from './metadata.js';
export { DEPRECIATION_SOURCE, DISPOSAL_SOURCE, PeriodEndService } from './period-end.js';
export { periodEndRoutes } from './period-end-routes.js';
export {
  addMonths,
  balanceSheet,
  cashFlow,
  checkBudget,
  closingLines,
  fifoAging,
  monthEnd,
  monthlyDepreciation,
  profitAndLoss,
  spreadBudget,
  trialBalance,
} from './report-rules.js';
export {
  monthsBetween,
  REPORT_ROW_LIMIT,
  reportCsv,
  ReportService,
  YEAR_END_SOURCE,
} from './reports.js';
export { accountingRoutes, type RouteKit } from './routes.js';
export {
  baseAmounts,
  checkVoucher,
  DOC_TYPE_OF,
  type DraftLine,
  fiscalYearStartFor,
  planFiscalYear,
  type RuleAccount,
  VOUCHER_TYPES,
  type VoucherType,
} from './rules.js';
export * as accountingSchema from './schema.js';
export {
  type AccountingDeps,
  type AccountingPublic,
  AccountingService,
  type CashBankAccount,
  type ChequeChange,
  type ChequeListener,
  type NumberIssuer,
  type VoucherDraft,
} from './service.js';

/**
 * This module's migrations: chart of accounts, periods, vouchers, ledger, mappings (P4-01);
 * bank accounts, cheque books, cheques, statements, reconciliations (P4-04, P4-05); cash-flow
 * classes, report views, budgets, fixed assets and depreciation runs (P4-07, P4-08).
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
