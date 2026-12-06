// Drizzle definitions of the real-estate tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_real_estate_core.sql, with RLS, the unit status guard and the
// insert-only status history); these definitions must match it. Shared masters (`parties`,
// `cost_centers`) belong to core_admin; only the columns used here are declared.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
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
});

/** core_admin's shared master (read here; written only through core_admin's public helper). */
export const coreParties = pgTable('parties', {
  id: uuid('id').primaryKey(),
  tenantId: uuid('tenant_id').notNull(),
  name: text('name').notNull(),
  phone: text('phone'),
  deletedAt: tz('deleted_at'),
});
