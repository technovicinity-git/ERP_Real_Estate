// @nexus/core-events — domain events (outbox pattern), the event bus API and scheduled jobs
// (docs/02 §3, P1-07). Queue-agnostic: the worker plugs BullMQ in through `Enqueue`.
export {
  defineEvent,
  EVENT_TYPE,
  type EventDefinition,
  type EventEnvelope,
  type EventPayload,
  publish,
} from './events.js';
export {
  createJobCatalog,
  defineScheduledJob,
  executeJob,
  JOB_KEY,
  JOB_MODES,
  JobCatalog,
  type JobContext,
  type JobMode,
  type JobRunRecord,
  listJobRuns,
  modeOf,
  readJobModes,
  type ScheduledJob,
  setJobModeSql,
} from './jobs.js';
export {
  type EventJobData,
  manualRunId,
  QUEUES,
  schedulerId,
  type SystemJobData,
} from './queues.js';
export { type EventHandler, EventRegistry, HANDLER_KEY } from './registry.js';
export {
  type Enqueue,
  type EventJob,
  OutboxRelay,
  type OutboxRelayOptions,
  relayBackoffMs,
  type RelayLogger,
} from './relay.js';
export { auditPartitionsJob, SYSTEM_JOBS } from './system-jobs.js';
