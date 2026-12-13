// Drizzle definitions of the CRM tables for typed queries. The DDL is the module's own SQL migration
// (migrations/0000_crm_leads.sql, with RLS and the one-lead-per-phone index); these must match it.
import { standardColumns } from '@nexus/db';
import {
  boolean,
  date,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const tz = (name: string) => timestamp(name, { withTimezone: true });
const money = (name: string) => numeric(name, { precision: 18, scale: 2 });

export const crmSources = pgTable('crm_sources', {
  ...standardColumns({ companyScoped: true }),
  code: text('code').notNull(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  active: boolean('active').notNull().default(true),
});

export const crmLeads = pgTable('crm_leads', {
  ...standardColumns({ companyScoped: true }),
  name: text('name').notNull(),
  phone: text('phone').notNull(),
  phoneNormalized: text('phone_normalized').notNull(),
  email: text('email'),
  sourceId: uuid('source_id'),
  projectId: uuid('project_id'),
  unitType: text('unit_type'),
  budgetMin: money('budget_min'),
  budgetMax: money('budget_max'),
  preferences: text('preferences'),
  assignedTo: uuid('assigned_to'),
  status: text('status').notNull().default('new'),
  lostReasonId: uuid('lost_reason_id'),
  lostNote: text('lost_note'),
  nextFollowUp: date('next_follow_up'),
  partyId: uuid('party_id'),
  convertedAt: tz('converted_at'),
  bookingId: uuid('booking_id'),
  wonAt: tz('won_at'),
  captureKeyId: uuid('capture_key_id'),
  notes: text('notes'),
});

export const crmActivities = pgTable('crm_activities', {
  ...standardColumns({ companyScoped: true }),
  leadId: uuid('lead_id').notNull(),
  activityType: text('activity_type').notNull().default('call'),
  happenedAt: tz('happened_at').notNull().defaultNow(),
  summary: text('summary').notNull(),
  outcome: text('outcome'),
  nextFollowUp: date('next_follow_up'),
});

export const crmCaptureKeys = pgTable('crm_capture_keys', {
  ...standardColumns({ companyScoped: true }),
  label: text('label').notNull(),
  keyPrefix: text('key_prefix').notNull(),
  keyHash: text('key_hash').notNull(),
  sourceId: uuid('source_id'),
  active: boolean('active').notNull().default(true),
  lastUsedAt: tz('last_used_at'),
  useCount: integer('use_count').notNull().default(0),
});
