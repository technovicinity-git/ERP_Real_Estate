// Scheduled jobs in platform settings (P1-07): each job Auto (runs on its schedule) or Manual
// (only "Run now"), set by the client admin; "Run now" queues a run for the worker. Every change
// and every "Run now" is audited. The worker checks the mode when a scheduled run comes.
import { AppError, type JobRunView, type ScheduledJobView } from '@nexus/contracts';
import {
  type JobCatalog,
  type JobMode,
  listJobRuns,
  manualRunId,
  modeOf,
  readJobModes,
  schedulerId,
  setJobModeSql,
  type SystemJobData,
} from '@nexus/core-events';
import { auditLog, type Database, tenants, users, withTenant } from '@nexus/db';
import { eq, inArray } from 'drizzle-orm';

import type { RequestMeta } from '../auth/service.js';

/** The part of BullMQ's Queue this needs (a fake in tests). */
export interface SystemQueue {
  add(name: string, data: SystemJobData, opts: { jobId: string }): Promise<unknown>;
  getJobScheduler(id: string): Promise<{ next?: number | null } | undefined>;
}

export interface JobsActor {
  tenantId: string;
  userId: string;
  meta: RequestMeta;
}

export class JobsAdmin {
  constructor(
    private readonly db: Database,
    private readonly catalog: JobCatalog,
    private readonly queue: SystemQueue,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private job(key: string) {
    const job = this.catalog.get(key);
    if (!job) throw new AppError('NOT_FOUND', 'Job not found');
    return job;
  }

  private async views(tenantId: string, runs: Awaited<ReturnType<typeof listJobRuns>>) {
    const ids = [...new Set(runs.map((r) => r.requestedBy).filter((x): x is string => !!x))];
    const people = ids.length
      ? await withTenant({ db: this.db, tenantId }, (tx) =>
          tx
            .select({ id: users.id, fullName: users.fullName })
            .from(users)
            .where(inArray(users.id, ids)),
        )
      : [];
    return runs.map((r): JobRunView => ({
      id: r.id,
      trigger: r.trigger,
      status: r.status,
      requestedBy: r.requestedBy
        ? {
            id: r.requestedBy,
            fullName: people.find((p) => p.id === r.requestedBy)?.fullName ?? '',
          }
        : null,
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      result: r.result,
      error: r.error,
    }));
  }

  async list(tenantId: string): Promise<ScheduledJobView[]> {
    const ctx = { db: this.db, tenantId };
    const modes = await readJobModes(ctx);
    return Promise.all(
      this.catalog.list().map(async (job) => {
        const [last] = await this.views(tenantId, await listJobRuns(ctx, job.key, 1));
        const scheduler = await this.queue.getJobScheduler(schedulerId(job.key));
        return {
          key: job.key,
          label: job.label,
          everyMs: job.everyMs,
          mode: modeOf(job, modes),
          defaultMode: job.defaultMode,
          lastRun: last ?? null,
          nextRunAt: scheduler?.next ? new Date(scheduler.next).toISOString() : null,
        };
      }),
    );
  }

  async runs(tenantId: string, key: string, limit: number): Promise<JobRunView[]> {
    this.job(key);
    return this.views(tenantId, await listJobRuns({ db: this.db, tenantId }, key, limit));
  }

  async setMode(actor: JobsActor, key: string, mode: JobMode): Promise<void> {
    const job = this.job(key);
    const before = modeOf(job, await readJobModes({ db: this.db, tenantId: actor.tenantId }));
    await withTenant({ db: this.db, tenantId: actor.tenantId }, async (tx) => {
      await tx
        .update(tenants)
        .set({ settings: setJobModeSql(key, mode), updatedAt: this.now() })
        .where(eq(tenants.id, actor.tenantId));
      await this.audit(tx, actor, 'settings_change', key, { mode: before }, { mode });
    });
  }

  /** Queues a run for the worker; one per job and minute (a double click runs once). */
  async runNow(actor: JobsActor, key: string): Promise<{ jobId: string }> {
    this.job(key);
    const jobId = manualRunId(key, this.now());
    await this.queue.add(
      key,
      { jobKey: key, trigger: 'manual', requestedBy: actor.userId },
      { jobId },
    );
    await withTenant({ db: this.db, tenantId: actor.tenantId }, (tx) =>
      this.audit(tx, actor, 'job_run', key, null, { trigger: 'manual', jobId }),
    );
    return { jobId };
  }

  private async audit(
    tx: Parameters<Parameters<typeof withTenant>[1]>[0],
    actor: JobsActor,
    action: 'settings_change' | 'job_run',
    key: string,
    before: unknown,
    after: unknown,
  ) {
    await tx.insert(auditLog).values({
      tenantId: actor.tenantId,
      userId: actor.userId,
      action,
      entity: 'job',
      recordId: key,
      before: before ?? null,
      after: after ?? null,
      ip: actor.meta.ip,
      userAgent: actor.meta.userAgent?.slice(0, 512) ?? null,
      requestId: actor.meta.requestId,
      at: this.now(),
    });
  }
}
