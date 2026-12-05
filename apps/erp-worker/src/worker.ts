// The worker (docs/02 §3, P1-07):
//   - the outbox relay hands committed events to the `events` queue (one job per handler);
//   - the `events` worker runs each handler, retried on its own (8 tries, exponential backoff);
//   - the `system` queue runs scheduled jobs on their schedule (skipped in Manual mode) and
//     "Run now" requests from erp-api.
// At-least-once delivery: a handler can see the same event twice, so it must be idempotent on
// `envelope.id`.
import {
  type EventJobData,
  type EventRegistry,
  executeJob,
  type JobCatalog,
  OutboxRelay,
  QUEUES,
  schedulerId,
  type SystemJobData,
} from '@nexus/core-events';
import type { Database } from '@nexus/db';
import {
  type ConnectionOptions,
  type JobsOptions,
  Queue,
  UnrecoverableError,
  Worker,
} from 'bullmq';
import type { Logger } from 'pino';

/** Per-handler retries (BullMQ's own backoff: 2 s, 4 s, 8 s …). */
export const EVENT_JOB_OPTIONS: JobsOptions = {
  attempts: 8,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { age: 24 * 3600 },
  removeOnFail: { age: 14 * 24 * 3600 },
};

const SYSTEM_JOB_OPTIONS: JobsOptions = {
  attempts: 1,
  removeOnComplete: { age: 7 * 24 * 3600, count: 500 },
  removeOnFail: { age: 30 * 24 * 3600 },
};

export interface StartWorkerOptions {
  db: Database;
  tenantId: string;
  connection: ConnectionOptions;
  registry: EventRegistry;
  catalog: JobCatalog;
  logger: Logger;
  concurrency?: number;
  relayIntervalMs?: number;
  /** Override the event job options (tests: short backoff). */
  eventJobOptions?: JobsOptions;
  /** License check before every job (P3-05): no valid license → the job fails and retries later. */
  license?: { assertActive(mode: 'read' | 'write'): void };
}

export interface RunningWorker {
  eventsQueue: Queue<EventJobData>;
  systemQueue: Queue<SystemJobData>;
  relay: OutboxRelay;
  /** One relay pass (also used by tests). */
  drainOnce: () => Promise<{ published: number; failed: number }>;
  stop: () => Promise<void>;
}

export async function startWorker(options: StartWorkerOptions): Promise<RunningWorker> {
  const { db, tenantId, connection, registry, catalog, logger } = options;
  const jobOptions = { ...EVENT_JOB_OPTIONS, ...options.eventJobOptions };
  const eventsQueue = new Queue<EventJobData>(QUEUES.events, { connection });
  const systemQueue = new Queue<SystemJobData>(QUEUES.system, { connection });

  const relay = new OutboxRelay({
    db,
    tenantId,
    registry,
    logger,
    enqueue: async (jobs) => {
      await eventsQueue.addBulk(
        jobs.map((j) => ({
          name: j.envelope.type,
          data: { handlerKey: j.handlerKey, envelope: j.envelope, payload: j.payload },
          opts: { ...jobOptions, jobId: j.jobId },
        })),
      );
    },
  });

  const eventsWorker = new Worker<EventJobData>(
    QUEUES.events,
    async (job) => {
      options.license?.assertActive('read');
      const subscription = registry.handler(job.data.handlerKey);
      if (!subscription) {
        throw new UnrecoverableError(`No handler "${job.data.handlerKey}" in this worker`);
      }
      await subscription.handler(job.data.payload, job.data.envelope);
    },
    { connection, concurrency: options.concurrency ?? 4 },
  );
  eventsWorker.on('failed', (job, err) => {
    const final = !job || job.attemptsMade >= (job.opts.attempts ?? 1);
    const detail = {
      err,
      handler: job?.data.handlerKey,
      eventId: job?.data.envelope.id,
      attempt: job?.attemptsMade,
    };
    if (final) logger.error(detail, 'Event handler failed for good; kept in the failed list');
    else logger.warn(detail, 'Event handler failed; will retry');
  });

  const systemWorker = new Worker<SystemJobData>(
    QUEUES.system,
    async (job) => {
      options.license?.assertActive('read');
      const scheduled = catalog.get(job.data.jobKey);
      if (!scheduled) throw new UnrecoverableError(`Unknown job "${job.data.jobKey}"`);
      const run = await executeJob({ db, tenantId }, scheduled, job.data.trigger, {
        requestedBy: job.data.requestedBy ?? null,
      });
      return { status: run.status, runId: run.id };
    },
    { connection, concurrency: 1 },
  );
  systemWorker.on('failed', (job, err) => {
    logger.error({ err, job: job?.data.jobKey }, 'Scheduled job failed');
  });

  // Every catalog job on its schedule; the mode (Auto/Manual) is checked at run time.
  for (const job of catalog.list()) {
    await systemQueue.upsertJobScheduler(
      schedulerId(job.key),
      { every: job.everyMs },
      { name: job.key, data: { jobKey: job.key, trigger: 'schedule' }, opts: SYSTEM_JOB_OPTIONS },
    );
  }

  // The relay loop: every interval, and straight away again after a full batch.
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const drainOnce = () => relay.drain();
  const loop = async () => {
    if (stopped) return;
    let again = false;
    try {
      const { published, failed } = await drainOnce();
      again = published + failed >= 100;
    } catch (err) {
      logger.error({ err }, 'Outbox relay pass failed');
    }
    if (!stopped)
      timer = setTimeout(() => void loop(), again ? 0 : (options.relayIntervalMs ?? 1000));
  };
  void loop();

  logger.info({ jobs: catalog.list().map((j) => j.key) }, 'erp-worker started');

  return {
    eventsQueue,
    systemQueue,
    relay,
    drainOnce,
    stop: async () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await Promise.all([eventsWorker.close(), systemWorker.close()]);
      await Promise.all([eventsQueue.close(), systemQueue.close()]);
    },
  };
}
