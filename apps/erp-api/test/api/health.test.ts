// AC (P0-05): liveness and readiness (docs/02 §9, docs/07 §4.9).
import { createDb, type DbHandle } from '@nexus/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dbCheck } from '../../src/checks.js';
import { Readiness } from '../../src/health.js';
import { buildTestApp } from '../support/app.js';

const ok = () => Promise.resolve();
const failing = () => Promise.reject(new Error('connection refused'));
const never = () => new Promise<void>(() => undefined);

describe('GET /healthz', () => {
  it('returns 200 even when dependencies are down', async () => {
    const { app } = buildTestApp({ readiness: new Readiness().register('db', failing) });
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('ignores invalid request headers (probes must always work)', async () => {
    const { app } = buildTestApp();
    const res = await request(app).get('/healthz').set('X-Company-Id', 'not-a-uuid');
    expect(res.status).toBe(200);
  });
});

describe('GET /readyz', () => {
  it('returns 200 when every check passes', async () => {
    const readiness = new Readiness().register('db', ok).register('cache', ok);
    const res = await request(buildTestApp({ readiness }).app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ready', checks: { db: 'ok', cache: 'ok' } });
  });

  it('returns 503 when a check fails, without exposing the error', async () => {
    const readiness = new Readiness().register('db', failing).register('cache', ok);
    const { app, logs } = buildTestApp({ readiness });
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'not_ready', checks: { db: 'fail', cache: 'ok' } });
    expect(JSON.stringify(res.body)).not.toContain('refused');
    expect(logs.some((l) => l.msg === 'Readiness check failed' && l['check'] === 'db')).toBe(true);
  });

  it('treats a throwing check as failed', async () => {
    const readiness = new Readiness().register('db', () => {
      throw new Error('sync');
    });
    expect((await request(buildTestApp({ readiness }).app).get('/readyz')).status).toBe(503);
  });

  it('fails a check that exceeds the timeout', async () => {
    const readiness = new Readiness(50).register('db', never);
    const started = Date.now();
    const res = await request(buildTestApp({ readiness }).app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty('checks', { db: 'fail' });
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it('returns 503 while shutting down', async () => {
    const readiness = new Readiness().register('db', ok);
    const { app } = buildTestApp({ readiness });
    readiness.markShuttingDown();
    const res = await request(app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'not_ready', reason: 'shutting_down', checks: {} });
  });

  it('keeps probes out of the access log', async () => {
    const { app, logs } = buildTestApp();
    await request(app).get('/healthz');
    await request(app).get('/readyz');
    await request(app).get('/api/v1/other');
    const accessLines = logs.filter(
      (l) => l.msg === 'request completed' || l.msg === 'request errored',
    );
    const urls = accessLines.map((l) => (l['req'] as { url: string }).url);
    expect(urls).toEqual(['/api/v1/other']);
  });
});

describe('dbCheck against real PostgreSQL', () => {
  let container: StartedPostgreSqlContainer;
  let live: DbHandle;
  let dead: DbHandle;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16.16').start();
    live = createDb({ connectionString: container.getConnectionUri() });
    dead = createDb({ connectionString: 'postgres://nobody:nothing@127.0.0.1:1/none' });
  });

  afterAll(async () => {
    await live?.close();
    await dead?.close();
    await container?.stop();
  });

  it('is ok when the database answers', async () => {
    const readiness = new Readiness().register('db', dbCheck(live.pool));
    const res = await request(buildTestApp({ readiness }).app).get('/readyz');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('checks', { db: 'ok' });
  });

  it('fails when the database is unreachable', async () => {
    const readiness = new Readiness().register('db', dbCheck(dead.pool));
    const res = await request(buildTestApp({ readiness }).app).get('/readyz');
    expect(res.status).toBe(503);
    expect(res.body).toHaveProperty('checks', { db: 'fail' });
  });
});
