// Runtime engine tables (Phase 2: P2-08 settings, P2-12 workflow, P2-13 automation, P2-14
// print, P2-15 reports, P2-17 imports).
//
// `setting_values`      — the CLIENT's values of module settings and feature flags (platform
//                         settings screen); the package value / default applies when absent.
// `workflow_requests`   — an approval in progress for one transition of one record (03 §8):
//                         the resolved steps (approvers, rule, SLA), who decided what.
// `workflow_history`    — every transition, submission, approval, rejection, escalation.
// `automation_runs`     — one row per automation run (03 §9): trigger, status, action results.
// `async_jobs`          — background work a user waits for (PDF, report export, import):
//                         status/progress/result file (07 §4.5 `GET /jobs/:id`).
// `print_renders`       — PDF cache: (template hash, record, version, locale) → file.
// `report_schedules`    — scheduled reports e-mailed as attachments (03 §12).
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { standardColumns, tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';
import { tenants } from './core.js';

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));
const tenantFk = (name: string, column: Parameters<typeof foreignKey>[0]['columns'][number]) =>
  foreignKey({ name, columns: [column], foreignColumns: [tenants.id] }).onDelete('restrict');

// ------------------------------------------------------------------ settings (P2-08)

export const settingValues = pgTable(
  'setting_values',
  {
    ...standardColumns(),
    /** Setting key (`real_estate.late_fee_grace_days`) or `flag:<feature flag key>`. */
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
  },
  (t) => [
    tenantFk('setting_values_tenant_id_fk', t.tenantId),
    uniqueIndex('setting_values_key_uq')
      .on(t.tenantId, t.key)
      .where(sql`${t.deletedAt} is null`),
    tenantIsolation(),
  ],
).enableRLS();

// ------------------------------------------------------------------ workflow (P2-12)

export const WORKFLOW_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type WorkflowRequestStatus = (typeof WORKFLOW_REQUEST_STATUSES)[number];

export const workflowRequests = pgTable(
  'workflow_requests',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    entity: text('entity').notNull(),
    recordId: uuid('record_id').notNull(),
    workflow: text('workflow').notNull(),
    transition: text('transition').notNull(),
    fromState: text('from_state').notNull(),
    toState: text('to_state').notNull(),
    status: text('status').$type<WorkflowRequestStatus>().notNull().default('pending'),
    /** Index of the step waiting for a decision. */
    stepIndex: integer('step_index').notNull().default(0),
    /** The steps that apply (conditions resolved at submission) and each decision. */
    steps: jsonb('steps').notNull(),
    /** The record's title, for the approval inbox. */
    title: text('title'),
    /** Amount the approval limits compare to (money). */
    amount: numeric('amount', { precision: 18, scale: 2 }),
    requestedBy: uuid('requested_by'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    comment: text('comment'),
    /** SLA deadline of the current step. */
    dueAt: timestamp('due_at', { withTimezone: true }),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
  },
  (t) => [
    tenantFk('workflow_requests_tenant_id_fk', t.tenantId),
    index('workflow_requests_record_idx').on(t.entity, t.recordId),
    index('workflow_requests_pending_idx')
      .on(t.tenantId, t.status, t.dueAt)
      .where(sql`${t.status} = 'pending'`),
    uniqueIndex('workflow_requests_one_pending_uq')
      .on(t.entity, t.recordId)
      .where(sql`${t.status} = 'pending'`),
    check(
      'workflow_requests_status_check',
      sql`${t.status} in (${inList(WORKFLOW_REQUEST_STATUSES)})`,
    ),
    tenantIsolation(),
  ],
).enableRLS();

export const workflowHistory = pgTable(
  'workflow_history',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    entity: text('entity').notNull(),
    recordId: uuid('record_id').notNull(),
    workflow: text('workflow').notNull(),
    transition: text('transition'),
    fromState: text('from_state'),
    toState: text('to_state'),
    /** transition, submitted, approved, rejected, escalated, cancelled */
    action: text('action').notNull(),
    userId: uuid('user_id'),
    /** Acting for another user (delegation, 09 §2.5). */
    onBehalfOf: uuid('on_behalf_of'),
    comment: text('comment'),
    requestId: uuid('request_id'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    tenantFk('workflow_history_tenant_id_fk', t.tenantId),
    index('workflow_history_record_idx').on(t.entity, t.recordId, t.at),
    tenantIsolation(),
  ],
).enableRLS();

// ------------------------------------------------------------------ automation (P2-13)

export const AUTOMATION_RUN_STATUSES = ['success', 'failed', 'skipped'] as const;

export const automationRuns = pgTable(
  'automation_runs',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    automation: text('automation').notNull(),
    /** record, schedule, event, manual */
    trigger: text('trigger').notNull(),
    entity: text('entity'),
    recordId: uuid('record_id'),
    status: text('status').notNull(),
    /** Automation-caused chain depth (loop guard, max 3). */
    depth: integer('depth').notNull().default(0),
    /** Per action: type, ok, detail. */
    actions: jsonb('actions').notNull().default([]),
    error: text('error'),
    /** Outbox event that caused it (idempotency). */
    eventId: text('event_id'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    tenantFk('automation_runs_tenant_id_fk', t.tenantId),
    index('automation_runs_key_idx').on(t.automation, t.startedAt),
    uniqueIndex('automation_runs_event_uq')
      .on(t.automation, t.eventId, t.recordId)
      .where(sql`${t.eventId} is not null`),
    check('automation_runs_status_check', sql`${t.status} in (${inList(AUTOMATION_RUN_STATUSES)})`),
    tenantIsolation(),
  ],
).enableRLS();

// ------------------------------------------------------------------ async jobs (P2-14/15/17)

export const ASYNC_JOB_KINDS = ['print', 'report', 'import', 'export'] as const;
export type AsyncJobKind = (typeof ASYNC_JOB_KINDS)[number];
export const ASYNC_JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
export type AsyncJobStatus = (typeof ASYNC_JOB_STATUSES)[number];

export const asyncJobs = pgTable(
  'async_jobs',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    kind: text('kind').$type<AsyncJobKind>().notNull(),
    status: text('status').$type<AsyncJobStatus>().notNull().default('queued'),
    /** 0–100. */
    progress: integer('progress').notNull().default(0),
    /** What to do (validated per kind by the API before queueing). */
    input: jsonb('input').notNull(),
    /** Counts, warnings… */
    result: jsonb('result'),
    resultFileId: uuid('result_file_id'),
    error: text('error'),
    requestedBy: uuid('requested_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    tenantFk('async_jobs_tenant_id_fk', t.tenantId),
    index('async_jobs_requested_idx').on(t.requestedBy, t.createdAt),
    check('async_jobs_kind_check', sql`${t.kind} in (${inList(ASYNC_JOB_KINDS)})`),
    check('async_jobs_status_check', sql`${t.status} in (${inList(ASYNC_JOB_STATUSES)})`),
    check('async_jobs_progress_check', sql`${t.progress} between 0 and 100`),
    tenantIsolation(),
  ],
).enableRLS();

export const printRenders = pgTable(
  'print_renders',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    templateKey: text('template_key').notNull(),
    /** Hash of the template definition (a Studio change makes a new cache entry). */
    templateHash: text('template_hash').notNull(),
    entity: text('entity').notNull(),
    recordId: uuid('record_id').notNull(),
    recordVersion: integer('record_version').notNull(),
    locale: text('locale').notNull(),
    fileId: uuid('file_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    tenantFk('print_renders_tenant_id_fk', t.tenantId),
    uniqueIndex('print_renders_key_uq').on(
      t.tenantId,
      t.templateHash,
      t.entity,
      t.recordId,
      t.recordVersion,
      t.locale,
    ),
    tenantIsolation(),
  ],
).enableRLS();

// ------------------------------------------------------------------ reports (P2-15)

export const REPORT_FORMATS = ['xlsx', 'csv', 'pdf'] as const;

export const reportSchedules = pgTable(
  'report_schedules',
  {
    ...standardColumns({ companyScoped: true }),
    reportKey: text('report_key').notNull(),
    name: text('name').notNull(),
    /** 5-field cron in Asia/Dhaka. */
    cron: text('cron').notNull(),
    params: jsonb('params').notNull().default({}),
    format: text('format').notNull(),
    /** E-mail addresses. */
    recipients: jsonb('recipients').$type<string[]>().notNull(),
    active: boolean('active').notNull().default(true),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    lastStatus: text('last_status'),
  },
  (t) => [
    tenantFk('report_schedules_tenant_id_fk', t.tenantId),
    index('report_schedules_company_idx').on(t.companyId),
    check('report_schedules_format_check', sql`${t.format} in (${inList(REPORT_FORMATS)})`),
    tenantIsolation(),
  ],
).enableRLS();
