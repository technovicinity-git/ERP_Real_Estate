// Drizzle definitions of the group-housing tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_group_housing_core.sql, with RLS and the landowner-unit guard);
// these definitions must match it. Shared masters (`parties`) belong to core_admin and projects
// to real_estate; only the columns used here are declared.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const ghLands = pgTable('gh_lands', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  mouza: text('mouza'),
  areaDecimal: qty('area_decimal'),
  acquisitionType: text('acquisition_type').notNull().default('purchase'),
  totalUnits: integer('total_units').notNull().default(0),
  companyUnits: integer('company_units').notNull().default(0),
  ownerUnits: integer('owner_units').notNull().default(0),
  unitsReserved: integer('units_reserved').notNull().default(0),
  unitsSold: integer('units_sold').notNull().default(0),
  unitPrice: money('unit_price'),
  status: text('status').notNull().default('acquiring'),
  projectId: uuid('project_id'),
  ownerShareUnits: integer('owner_share_units'),
  purchaseCost: money('purchase_cost'),
  registrationCost: money('registration_cost'),
  otherCosts: money('other_costs'),
  costCenterId: uuid('cost_center_id'),
  costAllocated: money('cost_allocated').notNull().default('0'),
});

export const ghLandOwners = pgTable('gh_land_owners', {
  ...standardColumns({ companyScoped: true }),
  landId: uuid('land_id').notNull(),
  partyId: uuid('party_id').notNull(),
  entitlementUnits: integer('entitlement_units').notNull().default(0),
  projectId: uuid('project_id'),
});

export const ghLandUnits = pgTable('gh_land_units', {
  ...standardColumns({ companyScoped: true }),
  landId: uuid('land_id').notNull(),
  seq: integer('seq').notNull(),
  code: text('code').notNull(),
  shareBasis: text('share_basis').notNull().default('equal'),
  sizeDecimal: qty('size_decimal'),
  ownerType: text('owner_type').notNull().default('company'),
  ownerPartyId: uuid('owner_party_id'),
  status: text('status').notNull().default('available'),
  memberId: uuid('member_id'),
  saleId: uuid('sale_id'),
  reservedUntil: tz('reserved_until'),
  reservedBy: uuid('reserved_by'),
});

export const ghMembers = pgTable('gh_members', {
  ...standardColumns({ companyScoped: true }),
  memberNo: text('member_no').notNull(),
  partyId: uuid('party_id').notNull(),
  registeredOn: date('registered_on').notNull(),
  status: text('status').notNull().default('registered'),
  portalUserId: uuid('portal_user_id'),
  notes: text('notes'),
});

export const ghGroups = pgTable('gh_groups', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  landId: uuid('land_id').notNull(),
  status: text('status').notNull().default('forming'),
  projectId: uuid('project_id'),
  formedOn: date('formed_on'),
  membersCount: integer('members_count').notNull().default(0),
  unitsCount: integer('units_count').notNull().default(0),
});

export const ghGroupMembers = pgTable('gh_group_members', {
  ...standardColumns({ companyScoped: true }),
  groupId: uuid('group_id').notNull(),
  landId: uuid('land_id').notNull(),
  memberId: uuid('member_id').notNull(),
  unitsCount: integer('units_count').notNull().default(0),
  joinedOn: date('joined_on').notNull(),
  leftOn: date('left_on'),
  leftReason: text('left_reason'),
});

export const ghGroupDecisions = pgTable('gh_group_decisions', {
  ...standardColumns({ companyScoped: true }),
  groupId: uuid('group_id').notNull(),
  trigger: text('trigger').notNull(),
  landStatus: text('land_status'),
  projectId: uuid('project_id'),
  decision: text('decision').notNull(),
  decidedOn: date('decided_on').notNull(),
  status: text('status').notNull().default('draft'),
  approvedAt: tz('approved_at'),
  approvedBy: uuid('approved_by'),
  membersCopied: integer('members_copied'),
});

export const ghRoster = pgTable('gh_roster', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  memberId: uuid('member_id').notNull(),
  sourceGroupId: uuid('source_group_id'),
  unitsCount: integer('units_count').notNull().default(0),
  entitlement: text('entitlement'),
  joinedOn: date('joined_on').notNull(),
  status: text('status').notNull().default('active'),
  displayName: text('display_name'),
  overdueAmount: money('overdue_amount').notNull().default('0'),
  overdueMonths: integer('overdue_months').notNull().default(0),
  defaulterSince: date('defaulter_since'),
});

// ---------------------------------------------------------------- unit sales (P5b-04)

export const ghUnitSales = pgTable('gh_unit_sales', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  saleDate: date('sale_date').notNull(),
  landId: uuid('land_id').notNull(),
  memberId: uuid('member_id').notNull(),
  partyId: uuid('party_id').notNull(),
  groupId: uuid('group_id'),
  unitsCount: integer('units_count').notNull(),
  unitPrice: money('unit_price').notNull(),
  price: money('price').notNull(),
  landCost: money('land_cost').notNull().default('0'),
  collected: money('collected').notNull().default('0'),
  status: text('status').notNull().default('confirmed'),
  voucherId: uuid('voucher_id'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
  notes: text('notes'),
});

export const ghUnitSaleUnits = pgTable('gh_unit_sale_units', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  landUnitId: uuid('land_unit_id').notNull(),
  code: text('code').notNull(),
});

export const ghUnitSalePayments = pgTable('gh_unit_sale_payments', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  saleId: uuid('sale_id').notNull(),
  memberId: uuid('member_id').notNull(),
  partyId: uuid('party_id').notNull(),
  landId: uuid('land_id').notNull(),
  paymentDate: date('payment_date').notNull(),
  amount: money('amount').notNull(),
  mode: text('mode').notNull(),
  accountId: uuid('account_id').notNull(),
  chequeNo: text('cheque_no'),
  chequeDate: date('cheque_date'),
  bankName: text('bank_name'),
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  voucherId: uuid('voucher_id'),
  status: text('status').notNull().default('received'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

// ---------------------------------------------------------------- group projects (P5b-05)

export const ghProjectLands = pgTable('gh_project_lands', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  landId: uuid('land_id').notNull(),
  addedOn: date('added_on').notNull(),
});

export const ghProjectGroups = pgTable('gh_project_groups', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  groupId: uuid('group_id').notNull(),
  addedOn: date('added_on').notNull(),
  membersAdded: integer('members_added').notNull().default(0),
});

export const ghProjectRequirements = pgTable('gh_project_requirements', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  amenities: text('amenities'),
  parkingCount: integer('parking_count'),
  budgetExpectation: money('budget_expectation'),
  notes: text('notes'),
  overrunPolicy: text('overrun_policy').notNull().default('contingency_first'),
  showMemberAmounts: boolean('show_member_amounts').notNull().default(false),
  defaultAfterMonths: integer('default_after_months').notNull().default(2),
  defaultAfterAmount: money('default_after_amount'),
  forfeiturePct: numeric('forfeiture_pct', { precision: 5, scale: 2 }).notNull().default('10'),
  forfeitureFixed: money('forfeiture_fixed'),
  adminFee: money('admin_fee').notNull().default('0'),
  minWitnesses: integer('min_witnesses').notNull().default(2),
});

export const ghApartmentTypes = pgTable('gh_apartment_types', {
  ...standardColumns({ companyScoped: true }),
  requirementId: uuid('requirement_id').notNull(),
  type: text('type').notNull(),
  sizeSft: qty('size_sft').notNull(),
  apartments: integer('apartments').notNull(),
});

// ---------------------------------------------------------------- committees (P5b-06)

export const ghCommittees = pgTable('gh_committees', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  name: text('name').notNull(),
  formedOn: date('formed_on').notNull(),
  status: text('status').notNull().default('proposed'),
  registeredOn: date('registered_on'),
});

export const ghCommitteeSeats = pgTable('gh_committee_seats', {
  ...standardColumns({ companyScoped: true }),
  committeeId: uuid('committee_id').notNull(),
  rosterId: uuid('roster_id').notNull(),
  seat: text('seat').notNull(),
  fromDate: date('from_date').notNull(),
  toDate: date('to_date'),
});

/** Columns of core_admin's parties used here (names, contact on member screens). */
export const parties = pgTable('parties', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  deletedAt: tz('deleted_at'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  phone: text('phone'),
  nid: text('nid'),
});

/** Columns of real_estate's projects used here. */
export const reProjects = pgTable('re_projects', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  companyId: uuid('company_id').notNull(),
  deletedAt: tz('deleted_at'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  status: text('status').notNull(),
  deliveryModel: text('delivery_model').notNull(),
  costCenterId: uuid('cost_center_id'),
});

// ---------------------------------------------------------------- planning (P5b-07)

export const ghPlanVersions = pgTable('gh_plan_versions', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  versionNo: integer('version_no').notNull(),
  status: text('status').notNull().default('draft'),
  changeReason: text('change_reason'),
  basedOnId: uuid('based_on_id'),
  budgetTotal: money('budget_total'),
  diff: jsonb('diff'),
  submittedBy: uuid('submitted_by'),
  submittedAt: tz('submitted_at'),
  approvedBy: uuid('approved_by'),
  approvedOn: date('approved_on'),
  reviewComment: text('review_comment'),
});

export const ghBoqItems = pgTable('gh_boq_items', {
  ...standardColumns({ companyScoped: true }),
  planVersionId: uuid('plan_version_id').notNull(),
  category: text('category').notNull(),
  code: text('code').notNull(),
  description: text('description').notNull(),
  unit: text('unit').notNull(),
  quantity: qty('quantity').notNull(),
  rate: money('rate').notNull(),
  amount: money('amount').notNull(),
});

export const ghBudgetLines = pgTable('gh_budget_lines', {
  ...standardColumns({ companyScoped: true }),
  planVersionId: uuid('plan_version_id').notNull(),
  category: text('category').notNull(),
  contingencyPct: numeric('contingency_pct', { precision: 5, scale: 2 }).notNull().default('0'),
});

export const ghInstallmentPlans = pgTable('gh_installment_plans', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  planVersionId: uuid('plan_version_id').notNull(),
  method: text('method').notNull(),
  rounding: text('rounding').notNull().default('nearest_100'),
  startMonth: date('start_month').notNull(),
  tenureMonths: integer('tenure_months').notNull(),
  fundingTotal: money('funding_total').notNull(),
  fundsHeld: money('funds_held').notNull().default('0'),
  keptTotal: money('kept_total').notNull().default('0'),
  weights: jsonb('weights'),
  status: text('status').notNull().default('active'),
  derivedOn: date('derived_on').notNull(),
});

export const ghMilestones = pgTable('gh_milestones', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  plannedDate: date('planned_date').notNull(),
  reachedOn: date('reached_on'),
});

// ---------------------------------------------------------------- execution (P5b-09)

export const ghTasks = pgTable('gh_tasks', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  milestoneId: uuid('milestone_id'),
  category: text('category').notNull(),
  name: text('name').notNull(),
  plannedStart: date('planned_start').notNull(),
  plannedEnd: date('planned_end').notNull(),
  plannedCost: money('planned_cost').notNull(),
  covered: money('covered').notNull().default('0'),
  spent: money('spent').notNull().default('0'),
  status: text('status').notNull().default('planned'),
  fundedOn: date('funded_on'),
  startedOn: date('started_on'),
  completedOn: date('completed_on'),
  fundingCheckedAt: tz('funding_checked_at'),
  availableAtCheck: money('available_at_check'),
  statusReason: text('status_reason'),
});

export const ghTaskFundingChecks = pgTable('gh_task_funding_checks', {
  ...standardColumns({ companyScoped: true }),
  taskId: uuid('task_id').notNull(),
  checkedAt: tz('checked_at').notNull(),
  remaining: money('remaining').notNull(),
  available: money('available').notNull(),
  ok: boolean('ok').notNull(),
});

export const ghOverrunCovers = pgTable('gh_overrun_covers', {
  ...standardColumns({ companyScoped: true }),
  taskId: uuid('task_id').notNull(),
  projectId: uuid('project_id').notNull(),
  category: text('category').notNull(),
  amount: money('amount').notNull(),
  policy: text('policy').notNull(),
  status: text('status').notNull().default('pending'),
  reason: text('reason').notNull(),
  postings: jsonb('postings').notNull().default([]),
  decidedBy: uuid('decided_by'),
  decidedAt: tz('decided_at'),
  comment: text('comment'),
  result: text('result'),
  transferId: uuid('transfer_id'),
});

export const ghTaskExpenses = pgTable('gh_task_expenses', {
  ...standardColumns({ companyScoped: true }),
  taskId: uuid('task_id').notNull(),
  projectId: uuid('project_id').notNull(),
  fundBookId: uuid('fund_book_id').notNull(),
  category: text('category').notNull(),
  expenseDate: date('expense_date').notNull(),
  amount: money('amount').notNull(),
  description: text('description').notNull(),
  billRef: text('bill_ref'),
  partyId: uuid('party_id'),
  accountId: uuid('account_id').notNull(),
  status: text('status').notNull().default('posted'),
  voucherId: uuid('voucher_id'),
  sourceEntity: text('source_entity'),
  sourceId: uuid('source_id'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

// ---------------------------------------------------------------- funding (P5b-08)

export const ghMemberInstallments = pgTable('gh_member_installments', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  rosterId: uuid('roster_id').notNull(),
  installmentPlanId: uuid('installment_plan_id'),
  overrunCoverId: uuid('overrun_cover_id'),
  kind: text('kind').notNull().default('plan'),
  month: date('month').notNull(),
  amount: money('amount').notNull(),
  paid: money('paid').notNull().default('0'),
  movedFromId: uuid('moved_from_id'),
});

export const ghMemberDeposits = pgTable('gh_member_deposits', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  fundBookId: uuid('fund_book_id').notNull(),
  rosterId: uuid('roster_id').notNull(),
  memberId: uuid('member_id').notNull(),
  partyId: uuid('party_id').notNull(),
  docNo: text('doc_no').notNull(),
  depositDate: date('deposit_date').notNull(),
  amount: money('amount').notNull(),
  mode: text('mode').notNull(),
  accountId: uuid('account_id').notNull(),
  chequeNo: text('cheque_no'),
  chequeDate: date('cheque_date'),
  bankName: text('bank_name'),
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  status: text('status').notNull().default('received'),
  voucherId: uuid('voucher_id'),
  unallocated: money('unallocated').notNull().default('0'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const ghDepositAllocations = pgTable('gh_deposit_allocations', {
  ...standardColumns({ companyScoped: true }),
  depositId: uuid('deposit_id').notNull(),
  installmentId: uuid('installment_id').notNull(),
  amount: money('amount').notNull(),
});

export const ghReconciliationRuns = pgTable('gh_reconciliation_runs', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  fundBookId: uuid('fund_book_id').notNull(),
  runAt: tz('run_at').notNull(),
  trigger: text('trigger').notNull(),
  status: text('status').notNull(),
  checks: jsonb('checks').notNull(),
});

// ---------------------------------------------------------------- replacement (P5b-10)

export const ghReplacements = pgTable('gh_replacements', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  docNo: text('doc_no').notNull(),
  outgoingRosterId: uuid('outgoing_roster_id').notNull(),
  incomingMemberId: uuid('incoming_member_id').notNull(),
  incomingRosterId: uuid('incoming_roster_id'),
  units: integer('units').notNull(),
  effectiveOn: date('effective_on').notNull(),
  payMode: text('pay_mode').notNull().default('joint_account'),
  refundCount: integer('refund_count').notNull().default(1),
  refundStart: date('refund_start'),
  status: text('status').notNull().default('draft'),
  submittedAt: tz('submitted_at'),
  submittedBy: uuid('submitted_by'),
  decidedAt: tz('decided_at'),
  decidedBy: uuid('decided_by'),
  comment: text('comment'),
  voucherId: uuid('voucher_id'),
});

export const ghSettlements = pgTable('gh_settlements', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  kind: text('kind').notNull().default('replacement'),
  replacementId: uuid('replacement_id'),
  rosterId: uuid('roster_id').notNull(),
  memberId: uuid('member_id').notNull(),
  partyId: uuid('party_id').notNull(),
  incomingMemberId: uuid('incoming_member_id'),
  units: integer('units').notNull(),
  settledOn: date('settled_on'),
  paidIn: money('paid_in').notNull(),
  forfeiture: money('forfeiture').notNull(),
  adminFee: money('admin_fee').notNull(),
  refundOwed: money('refund_owed').notNull(),
  directPayment: money('direct_payment').notNull().default('0'),
  duesTransferred: money('dues_transferred').notNull(),
  incomingPays: money('incoming_pays').notNull(),
  refundPaid: money('refund_paid').notNull().default('0'),
  status: text('status').notNull().default('open'),
  voucherId: uuid('voucher_id'),
});

export const ghSettlementRefunds = pgTable('gh_settlement_refunds', {
  ...standardColumns({ companyScoped: true }),
  settlementId: uuid('settlement_id').notNull(),
  seq: integer('seq').notNull(),
  dueOn: date('due_on').notNull(),
  amount: money('amount').notNull(),
  paidOn: date('paid_on'),
  accountId: uuid('account_id'),
  voucherId: uuid('voucher_id'),
});

export const ghTransferChecklistItems = pgTable('gh_transfer_checklist_items', {
  ...standardColumns({ companyScoped: true }),
  replacementId: uuid('replacement_id').notNull(),
  item: text('item').notNull(),
  doneOn: date('done_on'),
  doneBy: uuid('done_by'),
  note: text('note'),
});

// ---------------------------------------------------------------- lottery & allocation (P5b-11)

export const ghLotteryDraws = pgTable('gh_lottery_draws', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  docNo: text('doc_no').notNull(),
  status: text('status').notNull().default('prepared'),
  algorithm: text('algorithm').notNull(),
  pools: jsonb('pools').notNull().default([]),
  seedHash: text('seed_hash'),
  seedSecret: text('seed_secret'),
  seed: text('seed'),
  witnesses: jsonb('witnesses').notNull().default([]),
  committedAt: tz('committed_at'),
  drawnAt: tz('drawn_at'),
  revealedAt: tz('revealed_at'),
  verified: boolean('verified'),
  supersededReason: text('superseded_reason'),
});

export const ghAllocations = pgTable('gh_allocations', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  drawId: uuid('draw_id'),
  rosterId: uuid('roster_id').notNull(),
  memberId: uuid('member_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  unitCode: text('unit_code').notNull(),
  floor: text('floor'),
  aptType: text('apt_type').notNull(),
  sizeSft: qty('size_sft'),
  pool: text('pool').notNull(),
  ticket: integer('ticket').notNull(),
  status: text('status').notNull().default('allotted'),
  handedOverOn: date('handed_over_on'),
  handoverChecklist: jsonb('handover_checklist').notNull().default([]),
  handoverException: text('handover_exception'),
});

export const ghProjectClosures = pgTable('gh_project_closures', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  signedOffBy: uuid('signed_off_by'),
  signedOffOn: date('signed_off_on'),
  signOffNote: text('sign_off_note'),
  checks: jsonb('checks').notNull().default([]),
  closedOn: date('closed_on'),
});

/** Columns of real_estate's units read for the apartment inventory (never written here). */
export const reUnits = pgTable('re_units', {
  id: uuid('id').primaryKey(),
  companyId: uuid('company_id').notNull(),
  deletedAt: tz('deleted_at'),
  projectId: uuid('project_id').notNull(),
  floorId: uuid('floor_id'),
  code: text('code').notNull(),
  unitType: text('unit_type').notNull(),
  sizeSft: qty('size_sft'),
  ownership: text('ownership').notNull(),
});

/** Columns of real_estate's floors (the apartment's floor on results and letters). */
export const reFloors = pgTable('re_floors', {
  id: uuid('id').primaryKey(),
  title: text('title').notNull(),
});
