// AC (P1-07) end to end with real PostgreSQL, Valkey and BullMQ: a committed event reaches its
// handlers; a handler that fails is retried (on its own — its siblings aren't affected); one that
// always fails ends in the failed list; duplicates are dropped; scheduled jobs register and
// honour Auto / Manual.
import {
  defineEvent,
  defineScheduledJob,
  EventRegistry,
  JobCatalog,
  publish,
  QUEUES,
  schedulerId,
  setJobModeSql,
} from '@nexus/core-events';
import {
  createDb,
  type DbHandle,
  jobRuns,
  newId,
  runMigrations,
  tenants,
  withTenant,
} from '@nexus/db';
import type { Job } from 'bullmq';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import {
  startTestDatabase,
  type TestDatabase,
} from '../../../../packages/db/test/support/postgres.js';
import { type RunningWorker, startWorker } from '../../src/worker.js';

const TENANT = newId();
const blocked = defineEvent('real_estate.unit.blocked', z.object({ unitId: z.string() }));

let pg: TestDatabase;
let valkey: StartedTestContainer;
let owner: DbHandle;
let app: DbHandle;
let worker: RunningWorker;
const logs: { level: number; msg: string }[] = [];

const calls = { ok: 0, flaky: 0, broken: 0 };
const seen: string[] = [];
const runCleanup = vi.fn(() => Promise.resolve({ cleaned: 3 }));

beforeAll(async () => {
  [pg, valkey] = await Promise.all([
    startTestDatabase(),
    new GenericContainer('valkey/valkey:8.1')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forLogMessage(/Ready to accept connections/))
      .start(),
  ]);
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  app = createDb({ connectionString: pg.appUrl });
  await owner.db.insert(tenants).values({ id: TENANT, code: 'demo', name: 'Demo' });

  const registry = new EventRegistry()
    .subscribe(blocked, 'crm.notify_owner', (payload, envelope) => {
      calls.ok += 1;
      seen.push(`${envelope.id}:${payload.unitId}`);
      return Promise.resolve();
    })
    .subscribe(blocked, 'accounting.hold_deposit', () => {
      calls.flaky += 1;
      return calls.flaky < 3 ? Promise.reject(new Error('ledger busy')) : Promise.resolve();
    })
    .subscribe(blocked, 'reports.refresh', () => {
      calls.broken += 1;
      return Promise.reject(new Error('always broken'));
    });
  const catalog = new JobCatalog().add(
    defineScheduledJob({
      key: 'test.cleanup',
      label: { en: 'Clean up', bn: 'পরিষ্কার' },
      everyMs: 3_600_000,
      defaultMode: 'auto',
      run: runCleanup,
    }),
  );
  const logger = pino(
    { level: 'info' },
    { write: (line: string) => void logs.push(JSON.parse(line) as { level: number; msg: string }) },
  );
  worker = await startWorker({
    db: app.db,
    tenantId: TENANT,
    connection: {
      host: valkey.getHost(),
      port: valkey.getMappedPort(6379),
      maxRetriesPerRequest: null,
    },
    registry,
    catalog,
    logger,
    relayIntervalMs: 100,
    // Fast retries for the test: 3 tries, 50 ms apart.
    eventJobOptions: { attempts: 3, backoff: { type: 'fixed', delay: 50 } },
  });
});

afterAll(async () => {
  await worker?.stop();
  await app?.close();
  await owner?.close();
  await Promise.all([pg?.stop(), valkey?.stop()]);
});

async function waitForState(id: string, states: string[]): Promise<Job> {
  let job: Job | undefined;
  await vi.waitFor(
    async () => {
      job = await worker.eventsQueue.getJob(id);
      expect(states).toContain(await job?.getState());
    },
    { timeout: 20_000, interval: 100 },
  );
  return job!;
}

describe('events end to end', () => {
  let eventId = '';

  it('a committed event reaches every handler; retries run per handler', async () => {
    eventId = await withTenant({ db: app.db, tenantId: TENANT }, (tx) =>
      publish(
        { tx, tenantId: TENANT, companyId: null, companyIds: [], userId: null },
        blocked,
        { unitId: 'U-9' },
        { aggregate: 're.unit', aggregateId: 'U-9' },
      ),
    );
    const ok = await waitForState(`${eventId}--crm.notify_owner`, ['completed']);
    expect(ok.attemptsMade).toBe(1);
    expect(seen).toEqual([`${eventId}:U-9`]);

    // AC retry: failed twice, then succeeded on the third try.
    const flaky = await waitForState(`${eventId}--accounting.hold_deposit`, ['completed']);
    expect(flaky.attemptsMade).toBe(3);
    expect(calls.flaky).toBe(3);

    // Always failing: ends in the failed list after the last try, logged as final.
    const broken = await waitForState(`${eventId}--reports.refresh`, ['failed']);
    expect(broken.attemptsMade).toBe(3);
    expect(broken.failedReason).toBe('always broken');
    expect(calls.broken).toBe(3);
    await vi.waitFor(
      () => expect(logs.some((l) => l.msg.startsWith('Event handler failed for good'))).toBe(true),
      { timeout: 10_000 },
    );

    // The sibling handler ran exactly once despite the others' retries.
    expect(calls.ok).toBe(1);
  });

  it('handing the same job over again is dropped (job id per event and handler)', async () => {
    await worker.eventsQueue.add(
      blocked.type,
      { handlerKey: 'crm.notify_owner', envelope: {} as never, payload: { unitId: 'U-9' } },
      { jobId: `${eventId}--crm.notify_owner` },
    );
    await new Promise((r) => setTimeout(r, 500));
    expect(calls.ok).toBe(1);
  });
});

describe('scheduled jobs', () => {
  it('every catalog job is registered with its schedule', async () => {
    const schedulers = await worker.systemQueue.getJobSchedulers();
    expect(schedulers.map((s) => s.key)).toContain(schedulerId('test.cleanup'));
    expect(schedulers.find((s) => s.key === schedulerId('test.cleanup'))?.every).toBe(3_600_000);
  });

  it('Run now runs; a scheduled run in Manual mode is skipped', async () => {
    runCleanup.mockClear();
    await worker.systemQueue.add('test.cleanup', {
      jobKey: 'test.cleanup',
      trigger: 'manual',
      requestedBy: null,
    });
    await vi.waitFor(() => expect(runCleanup).toHaveBeenCalledOnce(), { timeout: 10_000 });

    await withTenant({ db: app.db, tenantId: TENANT }, (tx) =>
      tx
        .update(tenants)
        .set({ settings: setJobModeSql('test.cleanup', 'manual') })
        .where(eq(tenants.id, TENANT)),
    );
    await worker.systemQueue.add('test.cleanup', { jobKey: 'test.cleanup', trigger: 'schedule' });
    await vi.waitFor(
      async () => {
        const runs = await owner.db
          .select()
          .from(jobRuns)
          .where(eq(jobRuns.jobKey, 'test.cleanup'));
        expect(runs.map((r) => r.status).sort()).toContain('skipped_manual');
      },
      { timeout: 10_000 },
    );
    expect(runCleanup).toHaveBeenCalledOnce();
    expect(QUEUES.system).toBe('nexus-system');
  });
});
