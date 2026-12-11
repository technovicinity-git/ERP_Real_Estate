// P1-07 platform settings for scheduled jobs: list (mode, last run, next run), set Auto/Manual
// (audited), "Run now" (queued for the worker, audited), run history — all behind
// core.system.jobs.
import { JobRunsResponseSchema, JobsResponseSchema } from '@nexus/contracts';
import {
  createJobCatalog,
  defineScheduledJob,
  executeJob,
  type SystemJobData,
} from '@nexus/core-events';
import { auditLog, users } from '@nexus/db';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { JobsAdmin, type SystemQueue } from '../../src/admin/jobs.js';
import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

let world: AuthWorld;
const cleanup = defineScheduledJob({
  key: 'test.cleanup',
  label: { en: 'Clean up', bn: 'পরিষ্কার' },
  everyMs: 3_600_000,
  defaultMode: 'auto',
  run: () => Promise.resolve({ cleaned: 2 }),
});
const catalog = createJobCatalog([cleanup]);
const added: { name: string; data: SystemJobData; opts: { jobId: string } }[] = [];
const queue: SystemQueue = {
  add: vi.fn((name: string, data: SystemJobData, opts: { jobId: string }) => {
    added.push({ name, data, opts });
    return Promise.resolve({});
  }),
  getJobScheduler: vi.fn(() => Promise.resolve({ next: Date.parse('2026-12-02T05:00:00Z') })),
};

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, world.adminId));
});

afterAll(async () => {
  await world?.close();
});

async function signIn(who: { username: string; password: string }, ip: string) {
  const jobs = new JobsAdmin(world.app.db, catalog, queue, () => world.clock.now);
  const { app } = await buildAuthApp(world, { jobs });
  const b = new Browser(app);
  b.ip = ip;
  expect((await b.login(who.username, who.password)).status).toBe(200);
  return b;
}

const audits = (action: 'settings_change' | 'job_run') =>
  world.owner.db
    .select()
    .from(auditLog)
    .where(and(eq(auditLog.action, action), eq(auditLog.entity, 'job')));

describe('/admin/jobs', () => {
  it('needs core.system.jobs', async () => {
    const salma = await signIn(SALES, '203.0.113.8');
    expectError(await salma.get('/admin/jobs'), 403, 'FORBIDDEN');
    expectError(await salma.post('/admin/jobs/test.cleanup/run'), 403, 'FORBIDDEN');
  });

  it('lists each job with its mode (default Auto), last run and next run', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const res = await admin.get('/admin/jobs');
    expect(res.body).toEqual({
      items: [
        {
          key: 'test.cleanup',
          label: { en: 'Clean up', bn: 'পরিষ্কার' },
          everyMs: 3_600_000,
          mode: 'auto',
          defaultMode: 'auto',
          lastRun: null,
          nextRunAt: '2026-12-02T05:00:00.000Z',
        },
      ],
    });
  });

  it('Auto ↔ Manual from platform settings, audited', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    expect((await admin.put('/admin/jobs/test.cleanup/mode', { mode: 'manual' })).status).toBe(204);
    expect(JobsResponseSchema.parse((await admin.get('/admin/jobs')).body).items[0]!.mode).toBe(
      'manual',
    );
    const [change] = await audits('settings_change');
    expect(change).toMatchObject({
      userId: world.adminId,
      recordId: 'test.cleanup',
      before: { mode: 'auto' },
      after: { mode: 'manual' },
    });
    // In Manual, a scheduled run is skipped (the worker checks the same setting).
    const skipped = await executeJob(
      { db: world.app.db, tenantId: world.tenantId },
      cleanup,
      'schedule',
    );
    expect(skipped.status).toBe('skipped_manual');
    expect((await admin.put('/admin/jobs/test.cleanup/mode', { mode: 'auto' })).status).toBe(204);
    expectError(
      await admin.put('/admin/jobs/test.cleanup/mode', { mode: 'sometimes' }),
      400,
      'VALIDATION_FAILED',
    );
    expectError(await admin.put('/admin/jobs/nope.job/mode', { mode: 'auto' }), 404, 'NOT_FOUND');
  });

  it('Run now queues a manual run for the worker (one per minute), audited', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    const res = await admin.post('/admin/jobs/test.cleanup/run');
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ queued: true, jobId: 'manual--test.cleanup--2026-12-02T0400' });
    expect(added.at(-1)).toEqual({
      name: 'test.cleanup',
      data: { jobKey: 'test.cleanup', trigger: 'manual', requestedBy: world.adminId },
      opts: { jobId: 'manual--test.cleanup--2026-12-02T0400' },
    });
    const [audit] = await audits('job_run');
    expect(audit).toMatchObject({ userId: world.adminId, recordId: 'test.cleanup' });
    expectError(await admin.post('/admin/jobs/nope.job/run'), 404, 'NOT_FOUND');
  });

  it('run history, newest first, with who asked', async () => {
    const admin = await signIn(ADMIN, '203.0.113.7');
    await executeJob({ db: world.app.db, tenantId: world.tenantId }, cleanup, 'manual', {
      requestedBy: world.adminId,
    });
    const runs = JobRunsResponseSchema.parse(
      (await admin.get('/admin/jobs/test.cleanup/runs?limit=5')).body,
    ).items;
    expect(runs[0]).toMatchObject({
      trigger: 'manual',
      status: 'ok',
      result: { cleaned: 2 },
      requestedBy: { id: world.adminId, fullName: 'System Administrator' },
    });
    expect(runs.map((r) => r.status)).toContain('skipped_manual');
    expect(
      JobsResponseSchema.parse((await admin.get('/admin/jobs')).body).items[0]!.lastRun?.status,
    ).toBe('ok');
  });
});
