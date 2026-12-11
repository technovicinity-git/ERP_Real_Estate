// @nexus/module-group-housing — Group Housing (group_housing): buyer Groups, joint account,
// committees, planning, execution, replacement, lottery allocation (docs/08-MODULES/group-housing.md).
// Public surface: the service (land unit status, members, Groups, roster) — never the tables.
import { fileURLToPath } from 'node:url';

export { type AllocRouteServices } from './alloc-routes.js';
export {
  addMonths,
  drawPool,
  LOTTERY_ALGORITHM,
  newSeed,
  refundSchedule,
  seededShuffle,
  seedHash,
  seedMatches,
  settlementOf,
} from './alloc-rules.js';
export {
  defaulterFlagged,
  AUTOMATION_EVENTS as GROUP_HOUSING_AUTOMATION_EVENTS,
  handoverReady,
  lotteryPublished,
  reconciliationDifference,
  taskBlocked,
  taskFunded,
} from './events.js';
export {
  ExecutionService,
  OVERRUN_ENTITY,
  PROJECT_SUPPORT_MAPPING,
  TASK_ENTITY,
  WIP_MAPPINGS,
} from './execution-service.js';
export {
  DEPOSIT_DOC_TYPE,
  DEPOSIT_ENTITY,
  EXPENSE_ENTITY,
  FUND_MAPPINGS,
  FundingService,
  RECONCILE_JOB,
} from './funding-service.js';
export { type FundsDeps, type FundTransferPort, ProjectFunds } from './funds.js';
export {
  type EntityHookContext,
  type EntityHookSet,
  groupHousingHooks,
  HOOK_KEYS,
} from './hooks.js';
export {
  flagDefaultersJob,
  type FlagDefaultersJobDeps,
  reconcileFundingJob,
  type ReconcileJobDeps,
} from './jobs.js';
export {
  ALLOCATION_ENTITY,
  DRAW_DOC_TYPE,
  type FundClosePort,
  LotteryService,
  type ProjectClosePort,
} from './lottery-service.js';
export { manifest } from './manifest.js';
export { companyDashboard, ghReports } from './metadata-reports.js';
export {
  dueFacts,
  NoticeService as GroupHousingNoticeService,
  lastDayOf,
} from './notice-service.js';
export { type PlanRouteServices } from './plan-routes.js';
export {
  allocateOldestFirst,
  boqAmount,
  budgetByCategory,
  deriveInstallments,
  fundingCheck,
  monthsFrom,
  planDiff,
  plannedSpendByMonth,
  reconcileBudget,
  runway,
} from './plan-rules.js';
export { PLAN_ENTITY, PlanningService } from './planning-service.js';
export { type PortalDeps, PortalService } from './portal-service.js';
export {
  type FundBookPort,
  type GroupProjectDeps,
  GroupProjectService,
  type ProjectPort,
} from './project-service.js';
export {
  DEFAULTER_JOB,
  REPLACEMENT_DOC_TYPE,
  ReplacementService,
  SETTLEMENT_ENTITY,
} from './replacement-service.js';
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

/** This module's migrations: lands … committees (P5b-02..06), planning, funding, execution (P5b-07..09). */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
