// Scheduled jobs (docs/02 §2 `jobs`, P1-07): each has a stable key, a label, how often it runs
// and a default mode. The client admin sets each job to **Auto** (runs on its schedule) or
// **Manual** (runs only on "Run now") in platform settings — `tenants.settings.jobs.<key>.mode`.
// Every run, and every scheduled run skipped in Manual mode, is recorded in `job_runs`.
import {
  type Database,
  jobRuns,
  type JobRunStatus,
  type JobTrigger,
  tenants,
  withTenant,
} from '@nexus/db';
import { desc, eq, sql } from 'drizzle-orm';

export const JOB_MODES = ['auto', 'manual'] as const;
export type JobMode = (typeof JOB_MODES)[number];

export const JOB_KEY = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

export interface JobContext {
  db: Database;
  tenantId: string;
}

export interface ScheduledJob {
  readonly key: string;
  readonly label: { en: string; bn: string };
  /** Interval between scheduled runs. */
  readonly everyMs: number;
  readonly defaultMode: JobMode;
  /** The work; returns a small JSON result for the run history. */
  readonly run: (ctx: JobContext) => Promise<Record<string, unknown> | void>;
}

export function defineScheduledJob(job: ScheduledJob): ScheduledJob {
  if (!JOB_KEY.test(job.key)) throw new Error(`Job key "${job.key}" must be dotted lower-case`);
  if (!(job.everyMs >= 60_000)) throw new Error(`Job "${job.key}" must run at most once a minute`);
  return job;
}

/** The jobs of this installation: system jobs plus the given (module) jobs. */
export function createJobCatalog(jobs: readonly ScheduledJob[] = []): JobCatalog {
  const catalog = new JobCatalog();
  for (const job of jobs) catalog.add(job);
  return catalog;
}

export class JobCatalog {
  private readonly jobs = new Map<string, ScheduledJob>();

  add(job: ScheduledJob): this {
    if (this.jobs.has(job.key)) throw new Error(`Job "${job.key}" is registered twice`);
    this.jobs.set(job.key, job);
    return this;
  }

  get(key: string): ScheduledJob | undefined {
    return this.jobs.get(key);
  }

  list(): ScheduledJob[] {
    return [...this.jobs.values()];
  }
}

type JobSettings = Record<string, { mode?: unknown } | undefined>;

/** The modes set in platform settings (only keys someone changed). */
export async function readJobModes(ctx: JobContext): Promise<Record<string, JobMode>> {
  const [row] = await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (tx) =>
    tx.select({ settings: tenants.settings }).from(tenants).where(eq(tenants.id, ctx.tenantId)),
  );
  const jobs = (row?.settings.jobs ?? {}) as JobSettings;
  const out: Record<string, JobMode> = {};
  for (const [key, value] of Object.entries(jobs)) {
    if (value?.mode === 'auto' || value?.mode === 'manual') out[key] = value.mode;
  }
  return out;
}

export function modeOf(job: ScheduledJob, modes: Record<string, JobMode>): JobMode {
  return modes[job.key] ?? job.defaultMode;
}

/** Writes `settings.jobs.<key>.mode` (inside the caller's transaction — erp-api audits it). */
export function setJobModeSql(key: string, mode: JobMode) {
  return sql`jsonb_set(
    jsonb_set(${tenants.settings}, '{jobs}', coalesce(${tenants.settings} -> 'jobs', '{}'::jsonb)),
    ${sql.raw(`'{jobs,${key.replace(/[^a-z0-9_.]/g, '')}}'`)},
    coalesce(${tenants.settings} -> 'jobs' -> ${key}, '{}'::jsonb) || ${JSON.stringify({ mode })}::jsonb
  )`;
}

export interface JobRunRecord {
  id: string;
  jobKey: string;
  trigger: JobTrigger;
  status: JobRunStatus;
  requestedBy: string | null;
  startedAt: Date;
  finishedAt: Date | null;
  result: unknown;
  error: string | null;
}

/**
 * Runs `job` for one trigger, honouring its mode: a scheduled run of a Manual job is skipped
 * (and recorded as `skipped_manual`); "Run now" always runs. Errors are recorded and re-thrown
 * so the queue can retry / report them.
 */
export async function executeJob(
  ctx: JobContext,
  job: ScheduledJob,
  trigger: JobTrigger,
  options: { requestedBy?: string | null; modes?: Record<string, JobMode> } = {},
): Promise<JobRunRecord> {
  const tx = <T>(fn: Parameters<typeof withTenant<T>>[1]) =>
    withTenant({ db: ctx.db, tenantId: ctx.tenantId }, fn);
  const modes = options.modes ?? (await readJobModes(ctx));
  const skip = trigger === 'schedule' && modeOf(job, modes) === 'manual';
  const [started] = await tx((t) =>
    t
      .insert(jobRuns)
      .values({
        tenantId: ctx.tenantId,
        jobKey: job.key,
        trigger,
        status: skip ? 'skipped_manual' : 'running',
        requestedBy: options.requestedBy ?? null,
        ...(skip ? { finishedAt: new Date() } : {}),
      })
      .returning(),
  );
  if (skip) return started as JobRunRecord;
  try {
    const result = (await job.run(ctx)) ?? null;
    const [done] = await tx((t) =>
      t
        .update(jobRuns)
        .set({ status: 'ok', finishedAt: new Date(), result })
        .where(eq(jobRuns.id, started!.id))
        .returning(),
    );
    return done as JobRunRecord;
  } catch (err) {
    await tx((t) =>
      t
        .update(jobRuns)
        .set({
          status: 'failed',
          finishedAt: new Date(),
          error: (err instanceof Error ? err.message : String(err)).slice(0, 2000),
        })
        .where(eq(jobRuns.id, started!.id)),
    );
    throw err;
  }
}

/** The newest runs of a job (run history). */
export async function listJobRuns(
  ctx: JobContext,
  key: string,
  limit = 20,
): Promise<JobRunRecord[]> {
  return await withTenant({ db: ctx.db, tenantId: ctx.tenantId }, (t) =>
    t
      .select()
      .from(jobRuns)
      .where(eq(jobRuns.jobKey, key))
      .orderBy(desc(jobRuns.startedAt))
      .limit(Math.min(limit, 200)),
  );
}
