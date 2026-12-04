// AC (P1-07): an event is published after commit only — a relay running while the business
// transaction is open sees nothing, a rolled-back event never appears. Plus fan-out per handler,
// hand-off failure → retry with backoff, parallel relays, tenant isolation, scheduled jobs in
// Auto / Manual mode with run history.
import {
  createDb,
  type DbHandle,
  jobRuns,
  newId,
  outboxEvents,
  type RepoContext,
  runMigrations,
  tenants,
  type Transaction,
  withTenant,
} from '@nexus/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { startTestDatabase, type TestDatabase } from '../../../db/test/support/postgres.js';
import { defineEvent, publish } from '../../src/events.js';
import {
  defineScheduledJob,
  executeJob,
  listJobRuns,
  readJobModes,
  setJobModeSql,
} from '../../src/jobs.js';
import { EventRegistry } from '../../src/registry.js';
import { type EventJob, OutboxRelay, relayBackoffMs } from '../../src/relay.js';

const T1 = newId();
const T2 = newId();
const USER = newId();

const unitBlocked = defineEvent(
  'real_estate.unit.blocked',
  z.object({ unitId: z.uuid(), reason: z.string().min(1) }),
);

let pg: TestDatabase;
let owner: DbHandle;
let app: DbHandle;

beforeAll(async () => {
  pg = await startTestDatabase();
  await runMigrations({ connectionString: pg.ownerUrl });
  owner = createDb({ connectionString: pg.ownerUrl });
  app = createDb({ connectionString: pg.appUrl });
  await owner.db.insert(tenants).values([
    { id: T1, code: 't1', name: 'Tenant 1' },
    { id: T2, code: 't2', name: 'Tenant 2' },
  ]);
});

afterAll(async () => {
  await app?.close();
  await owner?.close();
  await pg?.stop();
});

beforeEach(async () => {
  await owner.pool.query('delete from outbox_events; delete from job_runs');
  await owner.pool.query(`update tenants set settings = '{}'`);
});

const repoCtx = (tx: Transaction, tenantId = T1): RepoContext => ({
  tx,
  tenantId,
  companyId: null,
  companyIds: [],
  userId: USER,
  meta: { ip: null, userAgent: null, requestId: 'req-7' },
});

function relayWith(
  enqueue = vi.fn<(jobs: EventJob[]) => Promise<void>>(() => Promise.resolve()),
  registry?: EventRegistry,
) {
  const reg =
    registry ??
    new EventRegistry()
      .subscribe(unitBlocked, 'crm.notify_owner', () => Promise.resolve())
      .subscribe(unitBlocked, 'accounting.hold_deposit', () => Promise.resolve());
  return { relay: new OutboxRelay({ db: app.db, tenantId: T1, registry: reg, enqueue }), enqueue };
}

const event = (n = 1) => ({ unitId: newId(), reason: `reason ${n}` });

describe('AC: published after commit only', () => {
  it('nothing is handed over while the transaction is open; everything after commit', async () => {
    const { relay, enqueue } = relayWith();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let id = '';
    const business = withTenant({ db: app.db, tenantId: T1 }, async (tx) => {
      id = await publish(repoCtx(tx), unitBlocked, event(), {
        aggregate: 're.unit',
        aggregateId: 'U-1',
      });
      await gate; // the business transaction stays open…
    });
    await vi.waitFor(() => expect(id).not.toBe(''));
    expect(await relay.drain()).toEqual({ published: 0, failed: 0 }); // …so the relay sees nothing
    expect(enqueue).not.toHaveBeenCalled();
    release();
    await business;
    expect(await relay.drain()).toEqual({ published: 1, failed: 0 });
    const jobs = enqueue.mock.calls[0]![0];
    expect(jobs.map((j) => j.jobId).sort()).toEqual(
      [`${id}--accounting.hold_deposit`, `${id}--crm.notify_owner`].sort(),
    );
    expect(jobs[0]!.envelope).toMatchObject({
      id,
      type: 'real_estate.unit.blocked',
      tenantId: T1,
      aggregate: 're.unit',
      aggregateId: 'U-1',
      actorId: USER,
      requestId: 'req-7',
    });
    const [row] = await owner.db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row?.publishedAt).toBeInstanceOf(Date);
    expect(await relay.drain()).toEqual({ published: 0, failed: 0 }); // handed over once
  });

  it('a rolled-back transaction never publishes its event', async () => {
    const { relay, enqueue } = relayWith();
    await expect(
      withTenant({ db: app.db, tenantId: T1 }, async (tx) => {
        await publish(repoCtx(tx), unitBlocked, event(), {
          aggregate: 're.unit',
          aggregateId: 'U-2',
        });
        throw new Error('business rule failed');
      }),
    ).rejects.toThrow('business rule failed');
    expect(await relay.drain()).toEqual({ published: 0, failed: 0 });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await owner.db.select().from(outboxEvents)).toEqual([]);
  });

  it('an invalid payload fails the business write, not a handler later', async () => {
    await expect(
      withTenant({ db: app.db, tenantId: T1 }, (tx) =>
        publish(
          repoCtx(tx),
          unitBlocked,
          { unitId: 'nope', reason: '' },
          {
            aggregate: 're.unit',
            aggregateId: 'U-3',
          },
        ),
      ),
    ).rejects.toMatchObject({ code: 'INTERNAL' });
  });
});

describe('relay', () => {
  const publishOne = (tenantId = T1, n = 1) =>
    withTenant({ db: app.db, tenantId }, (tx) =>
      publish(repoCtx(tx, tenantId), unitBlocked, event(n), {
        aggregate: 're.unit',
        aggregateId: `U-${n}`,
      }),
    );

  it('an event without subscribers is simply marked published', async () => {
    const enqueue = vi.fn(() => Promise.resolve());
    const { relay } = relayWith(enqueue, new EventRegistry());
    const id = await publishOne();
    expect(await relay.drain()).toEqual({ published: 1, failed: 0 });
    expect(enqueue).not.toHaveBeenCalled();
    const [row] = await owner.db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
    expect(row?.publishedAt).not.toBeNull();
  });

  it('a failed hand-off stays unpublished with a backoff, then goes through', async () => {
    let fail = true;
    const enqueue = vi.fn(() =>
      fail ? Promise.reject(new Error('valkey down')) : Promise.resolve(),
    );
    const now = { t: new Date('2026-12-04T06:00:00Z') };
    const reg = new EventRegistry().subscribe(unitBlocked, 'crm.notify_owner', () =>
      Promise.resolve(),
    );
    const relay = new OutboxRelay({
      db: app.db,
      tenantId: T1,
      registry: reg,
      enqueue,
      now: () => now.t,
    });
    await owner.pool.query(
      `alter table outbox_events alter column next_attempt_at set default '2026-12-04T05:00:00Z'`,
    );
    try {
      const id = await publishOne();
      expect(await relay.drain()).toEqual({ published: 0, failed: 1 });
      const [row] = await owner.db.select().from(outboxEvents).where(eq(outboxEvents.id, id));
      expect(row).toMatchObject({ publishedAt: null, attempts: 1, lastError: 'valkey down' });
      expect(row!.nextAttemptAt.getTime()).toBe(now.t.getTime() + relayBackoffMs(1));
      // Not due yet: left alone.
      expect(await relay.drain()).toEqual({ published: 0, failed: 0 });
      fail = false;
      now.t = new Date(now.t.getTime() + 5_000);
      expect(await relay.drain()).toEqual({ published: 1, failed: 0 });
    } finally {
      await owner.pool.query(
        `alter table outbox_events alter column next_attempt_at set default now()`,
      );
    }
  });

  it('two relays in parallel never hand over the same event twice', async () => {
    for (let n = 0; n < 30; n++) await publishOne(T1, n);
    const seen: string[] = [];
    const enqueue = vi.fn(async (jobs: EventJob[]) => {
      await new Promise((r) => setTimeout(r, 2));
      seen.push(...jobs.map((j) => j.jobId));
    });
    const a = relayWith(enqueue).relay;
    const b = relayWith(enqueue).relay;
    const results = await Promise.all([a.drain(), b.drain(), a.drain(), b.drain()]);
    expect(results.reduce((n, r) => n + r.published, 0)).toBe(30);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toHaveLength(60); // 30 events × 2 handlers
  });

  it('another tenant’s events are invisible to this tenant’s relay', async () => {
    await publishOne(T2);
    const { relay, enqueue } = relayWith();
    expect(await relay.drain()).toEqual({ published: 0, failed: 0 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('backoff doubles and is capped at 5 minutes', () => {
    expect([1, 2, 3, 10, 30].map(relayBackoffMs)).toEqual([1000, 2000, 4000, 300_000, 300_000]);
  });
});

describe('scheduled jobs: Auto / Manual', () => {
  const ctx = () => ({ db: app.db, tenantId: T1 });
  const run = vi.fn(() => Promise.resolve({ done: 1 }));
  const job = defineScheduledJob({
    key: 'test.cleanup',
    label: { en: 'Clean up', bn: 'পরিষ্কার' },
    everyMs: 3_600_000,
    defaultMode: 'auto',
    run,
  });

  it('auto: scheduled runs run and are recorded', async () => {
    run.mockClear();
    const record = await executeJob(ctx(), job, 'schedule');
    expect(record).toMatchObject({ status: 'ok', trigger: 'schedule', result: { done: 1 } });
    expect(run).toHaveBeenCalledOnce();
  });

  it('manual: scheduled runs are skipped (recorded); Run now still runs', async () => {
    run.mockClear();
    await owner.db.update(tenants).set({ settings: {} }).where(eq(tenants.id, T1));
    await withTenant({ db: app.db, tenantId: T1 }, (tx) =>
      tx
        .update(tenants)
        .set({ settings: setJobModeSql('test.cleanup', 'manual') })
        .where(eq(tenants.id, T1)),
    );
    expect(await readJobModes(ctx())).toEqual({ 'test.cleanup': 'manual' });
    expect((await executeJob(ctx(), job, 'schedule')).status).toBe('skipped_manual');
    expect(run).not.toHaveBeenCalled();
    const manual = await executeJob(ctx(), job, 'manual', { requestedBy: USER });
    expect(manual).toMatchObject({ status: 'ok', trigger: 'manual', requestedBy: USER });
    expect(run).toHaveBeenCalledOnce();
    const history = await listJobRuns(ctx(), 'test.cleanup');
    expect(history.map((h) => h.status)).toEqual(['ok', 'skipped_manual']);
  });

  it('a failing job is recorded as failed and the error re-thrown', async () => {
    const broken = defineScheduledJob({
      ...job,
      key: 'test.broken',
      run: () => Promise.reject(new Error('disk full')),
    });
    await expect(executeJob(ctx(), broken, 'schedule')).rejects.toThrow('disk full');
    const [row] = await owner.db.select().from(jobRuns).where(eq(jobRuns.jobKey, 'test.broken'));
    expect(row).toMatchObject({ status: 'failed', error: 'disk full' });
    expect(row?.finishedAt).toBeInstanceOf(Date);
  });

  it('rejects bad job and event definitions', () => {
    expect(() => defineScheduledJob({ ...job, key: 'Bad' })).toThrow();
    expect(() => defineScheduledJob({ ...job, everyMs: 1000 })).toThrow();
    expect(() => defineEvent('nope', z.object({}))).toThrow();
    const reg = new EventRegistry().subscribe(unitBlocked, 'crm.a', () => Promise.resolve());
    expect(() => reg.subscribe(unitBlocked, 'crm.a', () => Promise.resolve())).toThrow();
    expect(() =>
      reg.subscribe(defineEvent('real_estate.unit.blocked', z.object({})), 'crm.b', () =>
        Promise.resolve(),
      ),
    ).toThrow();
    expect(reg.handlersFor('real_estate.unit.blocked')).toEqual(['crm.a']);
  });
});
