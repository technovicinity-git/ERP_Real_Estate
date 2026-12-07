// Drizzle definitions of the group-housing tables for typed queries. The DDL is the module's own
// SQL migration (migrations/0000_group_housing_core.sql, with RLS and the landowner-unit guard);
// these definitions must match it. Shared masters (`parties`) belong to core_admin and projects
// to real_estate; only the columns used here are declared.
import { standardColumns } from '@nexus/db';
import { date, integer, numeric, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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
  deliveryModel: text('delivery_model').notNull(),
});
