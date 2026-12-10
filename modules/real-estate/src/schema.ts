// Drizzle definitions of the real-estate tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_real_estate_core.sql, with RLS, the unit status guard and the
// insert-only status history); these definitions must match it. Shared masters (`parties`,
// `cost_centers`) belong to core_admin; only the columns used here are declared.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });
const qty = (name: string) => numeric(name, { precision: 18, scale: 4 });

export const reProjects = pgTable('re_projects', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  deliveryModel: text('delivery_model').notNull().default('developer'),
  projectType: text('project_type').notNull().default('apartment'),
  costCenterId: uuid('cost_center_id'),
  totalUnits: integer('total_units').notNull().default(0),
  status: text('status').notNull().default('planning'),
  district: text('district'),
  address: text('address'),
  description: text('description'),
});

export const reBuildings = pgTable('re_buildings', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  floorsCount: smallint('floors_count').notNull().default(0),
  basements: smallint('basements').notNull().default(0),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const reFloors = pgTable('re_floors', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  buildingId: uuid('building_id').notNull(),
  level: smallint('level').notNull(),
  label: text('label').notNull(),
  /** `A / 5`: building code and floor label, for pickers. */
  title: text('title').notNull(),
});

export const reUnits = pgTable('re_units', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  buildingId: uuid('building_id'),
  floorId: uuid('floor_id'),
  code: text('code').notNull(),
  position: text('position'),
  unitType: text('unit_type').notNull().default('flat'),
  sizeSft: qty('size_sft'),
  sizeKatha: qty('size_katha'),
  bedrooms: smallint('bedrooms'),
  facing: text('facing'),
  viewNote: text('view_note'),
  corner: boolean('corner').notNull().default(false),
  ownership: text('ownership').notNull().default('developer'),
  baseRatePerSft: money('base_rate_per_sft').notNull().default('0'),
  basePrice: money('base_price').notNull().default('0'),
  parkingIncluded: boolean('parking_included').notNull().default(false),
  parkingPrice: money('parking_price').notNull().default('0'),
  utilityCharge: money('utility_charge').notNull().default('0'),
  otherCharges: money('other_charges').notNull().default('0'),
  totalPrice: money('total_price').notNull().default('0'),
  status: text('status').notNull().default('available'),
  statusChangedAt: tz('status_changed_at'),
  blockReason: text('block_reason'),
  landownerAgreementId: uuid('landowner_agreement_id'),
});

export const reUnitStatusHistory = pgTable('re_unit_status_history', {
  ...standardColumns({ companyScoped: true }),
  unitId: uuid('unit_id').notNull(),
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  reason: text('reason'),
  sourceEntity: text('source_entity'),
  sourceId: uuid('source_id'),
  changedAt: tz('changed_at').notNull().defaultNow(),
});

export const reLandownerAgreements = pgTable('re_landowner_agreements', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  agreementNo: text('agreement_no').notNull(),
  agreementDate: date('agreement_date').notNull(),
  ratioDeveloper: numeric('ratio_developer', { precision: 5, scale: 2 }).notNull(),
  ratioLandowner: numeric('ratio_landowner', { precision: 5, scale: 2 }).notNull(),
  status: text('status').notNull().default('draft'),
});

export const reLandownerParties = pgTable('re_landowner_parties', {
  ...standardColumns({ companyScoped: true }),
  agreementId: uuid('agreement_id').notNull(),
  partyId: uuid('party_id').notNull(),
  sharePercent: numeric('share_percent', { precision: 5, scale: 2 }).notNull().default('0'),
});

export const reLandownerAllocations = pgTable('re_landowner_allocations', {
  ...standardColumns({ companyScoped: true }),
  agreementId: uuid('agreement_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  partyId: uuid('party_id'),
  note: text('note'),
});

export const rePriceLists = pgTable('re_price_lists', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  name: text('name').notNull(),
  effectiveFrom: date('effective_from').notNull(),
  active: boolean('active').notNull().default(true),
});

export const rePriceListRates = pgTable('re_price_list_rates', {
  ...standardColumns({ companyScoped: true }),
  priceListId: uuid('price_list_id').notNull(),
  buildingId: uuid('building_id'),
  floorFrom: smallint('floor_from'),
  floorTo: smallint('floor_to'),
  unitType: text('unit_type'),
  facing: text('facing'),
  ratePerSft: money('rate_per_sft').notNull(),
});

export const rePriceRules = pgTable('re_price_rules', {
  ...standardColumns({ companyScoped: true }),
  priceListId: uuid('price_list_id').notNull(),
  ruleType: text('rule_type').notNull(),
  label: text('label').notNull(),
  floorFrom: smallint('floor_from'),
  floorTo: smallint('floor_to'),
  facing: text('facing'),
  unitType: text('unit_type'),
  viewNote: text('view_note'),
  basis: text('basis').notNull().default('per_sft'),
  value: qty('value').notNull(),
});

export const reHolds = pgTable('re_holds', {
  ...standardColumns({ companyScoped: true }),
  unitId: uuid('unit_id').notNull(),
  projectId: uuid('project_id').notNull(),
  partyId: uuid('party_id'),
  leadId: uuid('lead_id'),
  customerName: text('customer_name').notNull(),
  phone: text('phone'),
  heldBy: uuid('held_by'),
  heldAt: tz('held_at').notNull().defaultNow(),
  expiresAt: tz('expires_at').notNull(),
  holdMoney: money('hold_money').notNull().default('0'),
  status: text('status').notNull().default('active'),
  releasedAt: tz('released_at'),
  releasedBy: uuid('released_by'),
  releaseReason: text('release_reason'),
  note: text('note'),
  /** `customer` (Hold dialog) or `draft` (a booking being filled in). */
  kind: text('kind').notNull().default('customer'),
  bookingId: uuid('booking_id'),
});

export const rePaymentPlans = pgTable('re_payment_plans', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id'),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  rounding: text('rounding').notNull().default('nearest_100'),
  remainderTo: text('remainder_to').notNull().default('last'),
  active: boolean('active').notNull().default(true),
  description: text('description'),
});

export const rePaymentPlanItems = pgTable('re_payment_plan_items', {
  ...standardColumns({ companyScoped: true }),
  planId: uuid('plan_id').notNull(),
  seq: integer('seq').notNull().default(0),
  itemType: text('item_type').notNull(),
  basis: text('basis').notNull().default('percent'),
  value: qty('value').notNull().default('0'),
  count: integer('count'),
  frequency: text('frequency'),
  offsetDays: integer('offset_days').notNull().default(0),
  milestoneKey: text('milestone_key'),
  chargeKey: text('charge_key'),
  label: text('label'),
});

export const reProjectMilestones = pgTable('re_project_milestones', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  expectedOn: date('expected_on'),
  reachedOn: date('reached_on'),
  /** P5-14: the work package (and percent, building) whose progress reaches the milestone. */
  workPackage: text('work_package'),
  triggerPercent: numeric('trigger_percent', { precision: 5, scale: 2 }),
  buildingId: uuid('building_id'),
});

export const reBookings = pgTable('re_bookings', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  bookingDate: date('booking_date').notNull(),
  status: text('status').notNull().default('draft'),
  partyId: uuid('party_id'),
  leadId: uuid('lead_id'),
  holdId: uuid('hold_id'),
  salespersonId: uuid('salesperson_id'),
  agentId: uuid('agent_id'),
  priceListId: uuid('price_list_id'),
  priceSnapshot: jsonb('price_snapshot'),
  unitPrice: money('unit_price').notNull().default('0'),
  discountKind: text('discount_kind').notNull().default('none'),
  discountValue: qty('discount_value'),
  discountAmount: money('discount_amount').notNull().default('0'),
  discountReason: text('discount_reason'),
  amount: money('amount').notNull().default('0'),
  bookingMoney: money('booking_money').notNull().default('0'),
  planId: uuid('plan_id'),
  scheduleCustom: boolean('schedule_custom').notNull().default(false),
  scheduleDraft: jsonb('schedule_draft'),
  documentsMissing: boolean('documents_missing').notNull().default(false),
  /** Property VAT added on top of the price, fixed when confirmed (P8-01); null = none. */
  vatPct: numeric('vat_pct', { precision: 5, scale: 2 }),
  vatCode: text('vat_code'),
  step: smallint('step').notNull().default(1),
  ready: boolean('ready').notNull().default(false),
  note: text('note'),
  confirmedAt: tz('confirmed_at'),
  confirmedBy: uuid('confirmed_by'),
  cancelledAt: tz('cancelled_at'),
  cancelReason: text('cancel_reason'),
});

export const reBookingApplicants = pgTable('re_booking_applicants', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  partyId: uuid('party_id').notNull(),
  role: text('role').notNull().default('co_applicant'),
  seq: integer('seq').notNull().default(0),
});

export const reBookingNominees = pgTable('re_booking_nominees', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  name: text('name').notNull(),
  relation: text('relation').notNull(),
  sharePercent: numeric('share_percent', { precision: 5, scale: 2 }).notNull().default('100'),
  phone: text('phone'),
  nid: text('nid'),
});

export const reApplicantProfiles = pgTable('re_applicant_profiles', {
  ...standardColumns({ companyScoped: true }),
  partyId: uuid('party_id').notNull(),
  fatherName: text('father_name'),
  motherName: text('mother_name'),
  spouseName: text('spouse_name'),
  dateOfBirth: date('date_of_birth'),
  profession: text('profession'),
  passportNo: text('passport_no'),
  presentAddress: text('present_address'),
  permanentAddress: text('permanent_address'),
  nrb: boolean('nrb').notNull().default(false),
});

export const reSchedules = pgTable('re_schedules', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  projectId: uuid('project_id').notNull(),
  seq: integer('seq').notNull(),
  dueType: text('due_type').notNull(),
  partNo: integer('part_no').notNull().default(1),
  partCount: integer('part_count').notNull().default(1),
  label: text('label'),
  dueDate: date('due_date'),
  milestoneKey: text('milestone_key'),
  chargeKey: text('charge_key'),
  amount: money('amount').notNull(),
  paidAmount: money('paid_amount').notNull().default('0'),
  waivedAmount: money('waived_amount').notNull().default('0'),
  status: text('status').notNull().default('open'),
  /** Late fees (P5-11): charged up to this date, and how much in total (the cap). */
  lateFeeThrough: date('late_fee_through'),
  lateFeeTotal: money('late_fee_total').notNull().default('0'),
  /** A `vat` due: the price due it carries VAT for (P8-01). */
  vatFor: uuid('vat_for'),
});

export const reScheduleRevisions = pgTable('re_schedule_revisions', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  revision: integer('revision').notNull(),
  kind: text('kind').notNull(),
  reason: text('reason'),
  total: money('total').notNull(),
  rows: jsonb('rows').notNull(),
});

// ---------------------------------------------------------------- sales & collections (P5-09, P5-10)

export const reSales = pgTable('re_sales', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  bookingId: uuid('booking_id').notNull(),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  partyId: uuid('party_id').notNull(),
  saleDate: date('sale_date').notNull(),
  agreementNo: text('agreement_no'),
  agreementDate: date('agreement_date'),
  totalPrice: money('total_price').notNull(),
  status: text('status').notNull().default('active'),
  registrationStatus: text('registration_status').notNull().default('not_started'),
  handoverStatus: text('handover_status').notNull().default('not_started'),
  salespersonId: uuid('salesperson_id'),
  note: text('note'),
  agentId: uuid('agent_id'),
  revenueVoucherId: uuid('revenue_voucher_id'),
  revenueOn: date('revenue_on'),
  completedOn: date('completed_on'),
  cancelledOn: date('cancelled_on'),
});

export const reSaleApplicants = pgTable('re_sale_applicants', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  partyId: uuid('party_id').notNull(),
  role: text('role').notNull().default('primary'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const reSaleNominees = pgTable('re_sale_nominees', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  name: text('name').notNull(),
  relation: text('relation').notNull(),
  sharePercent: numeric('share_percent', { precision: 5, scale: 2 }).notNull(),
  phone: text('phone'),
  nid: text('nid'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const reCollections = pgTable('re_collections', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  receiptDate: date('receipt_date').notNull(),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  payerPartyId: uuid('payer_party_id').notNull(),
  amount: money('amount').notNull(),
  allocatedAmount: money('allocated_amount').notNull().default('0'),
  advanceAmount: money('advance_amount').notNull().default('0'),
  mode: text('mode').notNull(),
  depositAccountId: uuid('deposit_account_id'),
  bankName: text('bank_name'),
  branch: text('branch'),
  chequeNo: text('cheque_no'),
  chequeDate: date('cheque_date'),
  referenceNo: text('reference_no'),
  provider: text('provider'),
  senderNo: text('sender_no'),
  chequeId: uuid('cheque_id'),
  voucherId: uuid('voucher_id'),
  status: text('status').notNull().default('received'),
  manual: boolean('manual').notNull().default(false),
  remarks: text('remarks'),
  locale: text('locale').notNull().default('en'),
  idempotencyKey: text('idempotency_key'),
  requestHash: text('request_hash'),
  clearedOn: date('cleared_on'),
  bouncedOn: date('bounced_on'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const reCollectionAllocations = pgTable('re_collection_allocations', {
  ...standardColumns({ companyScoped: true }),
  collectionId: uuid('collection_id').notNull(),
  scheduleId: uuid('schedule_id').notNull(),
  bookingId: uuid('booking_id').notNull(),
  amount: money('amount').notNull(),
  dueType: text('due_type').notNull(),
  partNo: integer('part_no').notNull().default(1),
  partCount: integer('part_count').notNull().default(1),
  dueDate: date('due_date'),
  source: text('source').notNull().default('receipt'),
  appliedOn: date('applied_on').notNull(),
  reversedAt: tz('reversed_at'),
  reversalReason: text('reversal_reason'),
  /** Penalty income voucher (late fee, bounce or transfer fee paid by this allocation). */
  voucherId: uuid('voucher_id'),
});

// ---------------------------------------------------------------- after the sale (P5-11, P5-12)

export const reWaivers = pgTable('re_waivers', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  projectId: uuid('project_id').notNull(),
  scheduleId: uuid('schedule_id').notNull(),
  amount: money('amount').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('requested'),
  appliedOn: date('applied_on'),
});

export const reCancellations = pgTable('re_cancellations', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  partyId: uuid('party_id').notNull(),
  requestDate: date('request_date').notNull(),
  reason: text('reason').notNull(),
  paidTotal: money('paid_total').notNull(),
  forfeitureBasis: text('forfeiture_basis').notNull().default('percent'),
  forfeitureValue: qty('forfeiture_value').notNull().default('0'),
  forfeitureAmount: money('forfeiture_amount').notNull().default('0'),
  adminFee: money('admin_fee').notNull().default('0'),
  otherDeduction: money('other_deduction').notNull().default('0'),
  otherDeductionNote: text('other_deduction_note'),
  refundable: money('refundable').notNull(),
  unitAfter: text('unit_after').notNull().default('available'),
  status: text('status').notNull().default('draft'),
  executedOn: date('executed_on'),
  voucherId: uuid('voucher_id'),
  refunded: money('refunded').notNull().default('0'),
});

export const reRefunds = pgTable('re_refunds', {
  ...standardColumns({ companyScoped: true }),
  cancellationId: uuid('cancellation_id').notNull(),
  seq: integer('seq').notNull(),
  dueDate: date('due_date').notNull(),
  amount: money('amount').notNull(),
  paidOn: date('paid_on'),
  accountId: uuid('account_id'),
  chequeNo: text('cheque_no'),
  voucherId: uuid('voucher_id'),
  status: text('status').notNull().default('open'),
});

export const reTransfers = pgTable('re_transfers', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  bookingId: uuid('booking_id').notNull(),
  projectId: uuid('project_id').notNull(),
  transferDate: date('transfer_date').notNull(),
  fromApplicants: jsonb('from_applicants').notNull(),
  toApplicants: jsonb('to_applicants').notNull(),
  fromPartyId: uuid('from_party_id').notNull(),
  toPartyId: uuid('to_party_id').notNull(),
  fee: money('fee').notNull().default('0'),
  agreementNo: text('agreement_no'),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('draft'),
  executedOn: date('executed_on'),
  feeScheduleId: uuid('fee_schedule_id'),
  voucherId: uuid('voucher_id'),
});

export const reRegistrations = pgTable('re_registrations', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  projectId: uuid('project_id').notNull(),
  deedType: text('deed_type').notNull().default('saf_kabala'),
  deedNo: text('deed_no'),
  deedDate: date('deed_date'),
  subRegistryOffice: text('sub_registry_office'),
  registrationCost: money('registration_cost').notNull().default('0'),
  costPaidBy: text('cost_paid_by').notNull().default('customer'),
  stampDuty: money('stamp_duty').notNull().default('0'),
  gainTax: money('gain_tax').notNull().default('0'),
  mutationNo: text('mutation_no'),
  mutationStatus: text('mutation_status').notNull().default('none'),
  note: text('note'),
  status: text('status').notNull().default('in_progress'),
  completedOn: date('completed_on'),
});

export const reHandovers = pgTable('re_handovers', {
  ...standardColumns({ companyScoped: true }),
  saleId: uuid('sale_id').notNull(),
  projectId: uuid('project_id').notNull(),
  handoverDate: date('handover_date'),
  checklist: jsonb('checklist').notNull().default([]),
  outstanding: money('outstanding').notNull().default('0'),
  exceptionReason: text('exception_reason'),
  note: text('note'),
  ready: boolean('ready').notNull().default(false),
  status: text('status').notNull().default('in_progress'),
  completedOn: date('completed_on'),
});

// ---------------------------------------------------------------- agents & construction (P5-13, P5-14)

export const reCommissionRules = pgTable('re_commission_rules', {
  ...standardColumns({ companyScoped: true }),
  name: text('name').notNull(),
  projectId: uuid('project_id'),
  agentId: uuid('agent_id'),
  basis: text('basis').notNull().default('percent'),
  value: qty('value').notNull(),
  active: boolean('active').notNull().default(true),
});

export const reCommissionRuleStages = pgTable('re_commission_rule_stages', {
  ...standardColumns({ companyScoped: true }),
  ruleId: uuid('rule_id').notNull(),
  seq: integer('seq').notNull().default(1),
  trigger: text('trigger').notNull(),
  thresholdPercent: numeric('threshold_percent', { precision: 5, scale: 2 }),
  sharePercent: numeric('share_percent', { precision: 5, scale: 2 }).notNull(),
});

export const reCommissions = pgTable('re_commissions', {
  ...standardColumns({ companyScoped: true }),
  bookingId: uuid('booking_id').notNull(),
  saleId: uuid('sale_id'),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  agentId: uuid('agent_id').notNull(),
  ruleId: uuid('rule_id'),
  basis: text('basis').notNull(),
  value: qty('value').notNull(),
  baseAmount: qty('base_amount').notNull(),
  total: money('total').notNull(),
  earned: money('earned').notNull().default('0'),
  paid: money('paid').notNull().default('0'),
  status: text('status').notNull().default('active'),
  cancelledOn: date('cancelled_on'),
});

export const reCommissionLines = pgTable('re_commission_lines', {
  ...standardColumns({ companyScoped: true }),
  commissionId: uuid('commission_id').notNull(),
  seq: integer('seq').notNull(),
  trigger: text('trigger').notNull(),
  thresholdPercent: numeric('threshold_percent', { precision: 5, scale: 2 }),
  sharePercent: numeric('share_percent', { precision: 5, scale: 2 }).notNull(),
  amount: money('amount').notNull(),
  status: text('status').notNull().default('pending'),
  earnedOn: date('earned_on'),
  accrualVoucherId: uuid('accrual_voucher_id'),
  paidOn: date('paid_on'),
  accountId: uuid('account_id'),
  chequeNo: text('cheque_no'),
  payoutVoucherId: uuid('payout_voucher_id'),
});

export const reConstructionProgress = pgTable('re_construction_progress', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  buildingId: uuid('building_id'),
  workPackage: text('work_package').notNull(),
  percent: numeric('percent', { precision: 5, scale: 2 }).notNull(),
  progressDate: date('progress_date').notNull(),
  note: text('note'),
});

export const reConstructionBudgetLines = pgTable('re_construction_budget_lines', {
  ...standardColumns({ companyScoped: true }),
  projectId: uuid('project_id').notNull(),
  costHead: text('cost_head').notNull(),
  accountId: uuid('account_id').notNull(),
  amount: money('amount').notNull(),
  note: text('note'),
});

// ---------------------------------------------------------------- rental (P5-15, 0005)

export const reLeases = pgTable('re_leases', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no'),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  tenantPartyId: uuid('tenant_party_id').notNull(),
  startDate: date('start_date').notNull(),
  endDate: date('end_date').notNull(),
  rent: money('rent').notNull(),
  serviceCharge: money('service_charge').notNull().default('0'),
  securityDeposit: money('security_deposit').notNull().default('0'),
  escalationPercent: numeric('escalation_percent', { precision: 5, scale: 2 })
    .notNull()
    .default('0'),
  billingDay: smallint('billing_day').notNull().default(1),
  status: text('status').notNull().default('draft'),
  activatedOn: date('activated_on'),
  invoicedThrough: text('invoiced_through'),
  endedOn: date('ended_on'),
  endReason: text('end_reason'),
  note: text('note'),
});

export const reRentInvoices = pgTable('re_rent_invoices', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  leaseId: uuid('lease_id').notNull(),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  tenantPartyId: uuid('tenant_party_id').notNull(),
  kind: text('kind').notNull().default('rent'),
  period: text('period'),
  invoiceDate: date('invoice_date').notNull(),
  dueDate: date('due_date').notNull(),
  rent: money('rent').notNull().default('0'),
  serviceCharge: money('service_charge').notNull().default('0'),
  total: money('total').notNull(),
  paid: money('paid').notNull().default('0'),
  status: text('status').notNull().default('open'),
  voucherId: uuid('voucher_id'),
});

export const reRentReceipts = pgTable('re_rent_receipts', {
  ...standardColumns({ companyScoped: true }),
  docNo: text('doc_no').notNull(),
  leaseId: uuid('lease_id').notNull(),
  projectId: uuid('project_id').notNull(),
  unitId: uuid('unit_id').notNull(),
  tenantPartyId: uuid('tenant_party_id').notNull(),
  receiptDate: date('receipt_date').notNull(),
  amount: money('amount').notNull(),
  mode: text('mode').notNull(),
  accountId: uuid('account_id').notNull(),
  chequeNo: text('cheque_no'),
  referenceNo: text('reference_no'),
  remarks: text('remarks'),
  voucherId: uuid('voucher_id'),
  status: text('status').notNull().default('received'),
  cancelledOn: date('cancelled_on'),
  cancelReason: text('cancel_reason'),
});

export const reRentAllocations = pgTable('re_rent_allocations', {
  ...standardColumns({ companyScoped: true }),
  receiptId: uuid('receipt_id').notNull(),
  invoiceId: uuid('invoice_id').notNull(),
  amount: money('amount').notNull(),
  reversedAt: tz('reversed_at'),
});

/** core_admin's shared master (read here; written only through core_admin's public helper). */
export const coreParties = pgTable('parties', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  email: text('email'),
  address: text('address'),
  nid: text('nid'),
  deletedAt: tz('deleted_at'),
});
