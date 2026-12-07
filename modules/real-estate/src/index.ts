// @nexus/module-real-estate — Real Estate (real_estate). Public surface for other modules: the
// unit status service (`RealEstateService.changeStatus`) — never the tables (AGENTS §3).
import { fileURLToPath } from 'node:url';

export {
  type AfterSaleDeps,
  AfterSaleService,
  CANCELLATION_ENTITY,
  HANDOVER_ENTITY,
  REGISTRATION_ENTITY,
  TRANSFER_ENTITY,
  WAIVER_ENTITY,
} from './after-sale-service.js';
export { type ProjectAssignmentTargets, projectAssignmentTargets } from './assignment-targets.js';
export {
  BOOKING_DOC_TYPE,
  BOOKING_ENTITY,
  type BookingDeps,
  BookingService,
  CUSTOM_SCHEDULE_APPROVAL_SETTING,
  DISCOUNT_APPROVAL_SETTING,
  type NumberIssuer,
  type TransitionHookContext,
} from './booking-service.js';
export {
  ADVANCE_MAPPING,
  BACKDATE_SETTING,
  type ChequePort,
  COLLECTION_ENTITY,
  type CollectionDeps,
  CollectionService,
  LATE_FEE_ORDER_SETTING,
  MONEY_RECEIPT_DOC_TYPE,
} from './collection-service.js';
export { COMMISSION_ENTITY, type CommissionDeps, CommissionService } from './commission-service.js';
export {
  type ConstructionDeps,
  ConstructionService,
  PROGRESS_ENTITY,
} from './construction-service.js';
export {
  bookingCancelled,
  bookingConfirmed,
  collectionReceived,
  milestoneReachedEvent,
  saleCancelled,
  saleCreated,
  saleTransferred,
} from './events.js';
export { type EntityHookContext, type EntityHookSet, HOOK_KEYS, realEstateHooks } from './hooks.js';
export {
  advanceApplyJob,
  type AdvanceApplyJobDeps,
  holdExpiryJob,
  type HoldExpiryJobDeps,
  lateFeeJob,
  type LateFeeJobDeps,
} from './jobs.js';
export { ADVANCE_APPLY_JOB, HOLD_EXPIRY_JOB, LATE_FEE_JOB, manifest } from './manifest.js';
export { UNIT_STATUS_OPTIONS } from './metadata.js';
export { GenerateUnitsRequestSchema, realEstateRoutes, type RouteKit } from './routes.js';
export {
  addDays,
  addMonths,
  allocate,
  type AllocationLine,
  buildingLevels,
  cancellationAmounts,
  canTransition,
  checkCommissionStages,
  checkManualAllocation,
  checkRefundPlan,
  checkSchedule,
  commissionTotal,
  computePrice,
  DEFAULT_HOLD_HOURS,
  DEFAULT_HOLD_MAX_HOURS,
  discountAmount,
  dueStatus,
  endOfPreviousMonth,
  floorLabel,
  generateSchedule,
  holdExpiry,
  holdHours,
  isExtraDue,
  lateFeeForDue,
  type LateFeePolicy,
  latestProgress,
  listInForce,
  matchRate,
  milestoneReached,
  type OpenDue,
  pickCommissionRule,
  type PlanDef,
  PlanError,
  type PlanItem,
  type PriceListRef,
  type PriceRate,
  type PriceRule,
  type PriceUnit,
  type ProgressEntry,
  roundPlan,
  ruleApplies,
  saleSummary,
  settingHours,
  splitCommission,
  UNIT_TRANSITIONS,
  unitCode,
} from './rules.js';
export { SALE_DOC_TYPE, SALE_ENTITY, type SaleDeps, SaleService } from './sale-service.js';
export * as realEstateSchema from './schema.js';
export {
  type GenerateUnitsInput,
  HOLD_HOURS_SETTING,
  HOLD_MAX_HOURS_SETTING,
  type RealEstateDeps,
  RealEstateService,
  type StatusChange,
} from './service.js';

/**
 * This module's migrations: projects, buildings, floors, units with the status guard and history,
 * land parcels, landowner agreements, price lists and unit holds (P5-01..P5-03, P5-06); payment
 * plans, milestones, bookings and schedules (P5-07, P5-08); sales, money receipts and their
 * allocations (P5-09, P5-10).
 */
export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));
