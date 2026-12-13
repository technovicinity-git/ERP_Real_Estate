// Domain events and background jobs (docs/02 §3, 06 §2, P1-07).
//
// `outbox_events`: a service writes its event in the same transaction as the business change
// (@nexus/core-events `publish`), so the worker's relay only ever sees committed events —
// never one whose transaction rolled back. The relay hands each event to BullMQ (one job per
// subscribed handler) and marks it published; delivery is at-least-once, handlers are
// idempotent on the event id.
//
// `job_runs`: every run of a scheduled job (by its schedule or "Run now"), including scheduled
// runs skipped because the job is in Manual mode (tenants.settings.jobs.<key>.mode).
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

import { tenantIsolation } from '../columns.js';
import { newId } from '../ids.js';
import { tenants } from './core.js';

export const outboxEvents = pgTable(
  'outbox_events',
  {
    /** uuidv7: time-ordered, so the relay delivers in creation order. */
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    companyId: uuid('company_id'),
    /** `<module>.<entity>.<what happened>`, e.g. `real_estate.collection.received`. */
    eventType: text('event_type').notNull(),
    /** Entity key of the aggregate (`re.collection`). */
    aggregate: text('aggregate').notNull(),
    aggregateId: text('aggregate_id').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    actorId: uuid('actor_id'),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Handed to the queue; null while waiting (or retrying after a failed hand-off). */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    lastError: text('last_error'),
  },
  (t) => [
    foreignKey({
      name: 'outbox_events_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('outbox_events_tenant_id_idx').on(t.tenantId),
    index('outbox_events_due_idx')
      .on(t.nextAttemptAt)
      .where(sql`${t.publishedAt} is null`),
    index('outbox_events_aggregate_idx').on(t.aggregate, t.aggregateId),
    check('outbox_events_attempts_check', sql`${t.attempts} >= 0`),
    tenantIsolation(),
  ],
).enableRLS();

export const JOB_TRIGGERS = ['schedule', 'manual'] as const;
export const JOB_RUN_STATUSES = ['running', 'ok', 'failed', 'skipped_manual'] as const;
export type JobTrigger = (typeof JOB_TRIGGERS)[number];
export type JobRunStatus = (typeof JOB_RUN_STATUSES)[number];

const inList = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(', '));

export const jobRuns = pgTable(
  'job_runs',
  {
    id: uuid('id').primaryKey().$defaultFn(newId),
    tenantId: uuid('tenant_id').notNull(),
    jobKey: text('job_key').notNull(),
    trigger: text('trigger').$type<JobTrigger>().notNull(),
    status: text('status').$type<JobRunStatus>().notNull(),
    /** Who pressed "Run now" (manual runs). */
    requestedBy: uuid('requested_by'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /** What the job reported (counts, created items) — small JSON. */
    result: jsonb('result'),
    error: text('error'),
  },
  (t) => [
    foreignKey({
      name: 'job_runs_tenant_id_fk',
      columns: [t.tenantId],
      foreignColumns: [tenants.id],
    }).onDelete('restrict'),
    index('job_runs_key_started_idx').on(t.jobKey, t.startedAt),
    index('job_runs_tenant_id_idx').on(t.tenantId),
    check('job_runs_trigger_check', sql`${t.trigger} in (${inList(JOB_TRIGGERS)})`),
    check('job_runs_status_check', sql`${t.status} in (${inList(JOB_RUN_STATUSES)})`),
    tenantIsolation(),
  ],
).enableRLS();
