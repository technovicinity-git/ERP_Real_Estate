// AC (P0-05): every failure is returned in the 07 §2 error format.
import { AppError, MoneyString } from '@nexus/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { validated } from '../../src/middleware/validate.js';
import { buildTestApp, expectError } from '../support/app.js';

const SECRET = 'relation "secret_table" does not exist';

const { app, logs } = buildTestApp({
  registerRoutes: (router) => {
    router.post(
      '/probe/lines',
      validated(
        { body: z.object({ lines: z.array(z.object({ amount: MoneyString })).min(1) }) },
        ({ body }, _ctx, _req, res) => {
          res.json({ count: body.lines.length });
        },
      ),
    );
    router.get('/probe/business', () => {
      throw new AppError('BUSINESS_RULE', 'The period is locked', { rule: 'period_locked' });
    });
    router.get('/probe/conflict', () => {
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this record');
    });
    router.get('/probe/crash', () => {
      throw new Error(SECRET);
    });
    router.get('/probe/async-crash', async () => {
      await Promise.resolve();
      throw new Error(SECRET);
    });
    router.get('/probe/zod', () => {
      z.object({ name: z.string() }).parse({ name: 1 });
    });
  },
});

describe('error responses (07 §2)', () => {
  it('unknown route → 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');
    expect(expectError(res, 404, 'NOT_FOUND').message).toBe('Route not found');
  });

  it('unknown route outside /api/v1 → 404 JSON too', async () => {
    expectError(await request(app).get('/favicon.ico'), 404, 'NOT_FOUND');
  });

  it('malformed JSON → 400 BAD_REQUEST', async () => {
    const res = await request(app)
      .post('/api/v1/probe/lines')
      .set('Content-Type', 'application/json')
      .send('{"lines": [');
    expect(expectError(res, 400, 'BAD_REQUEST').message).toBe('Malformed JSON body');
  });

  it('body over 1 MB → 400 BAD_REQUEST', async () => {
    const res = await request(app)
      .post('/api/v1/probe/lines')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ lines: [], pad: 'x'.repeat(1_100_000) }));
    expect(expectError(res, 400, 'BAD_REQUEST').message).toBe('Request body too large');
  });

  it('invalid input → 400 VALIDATION_FAILED with 07-style paths', async () => {
    const res = await request(app)
      .post('/api/v1/probe/lines')
      .send({ lines: [{ amount: '100.00' }, { amount: '1.234' }] });
    const error = expectError(res, 400, 'VALIDATION_FAILED');
    expect(error.details?.map((d) => d.path)).toEqual(['lines[1].amount']);
  });

  it('valid input reaches the handler', async () => {
    const res = await request(app)
      .post('/api/v1/probe/lines')
      .send({ lines: [{ amount: '1.00' }] });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ count: 1 });
  });

  it('a ZodError thrown by a service → 400 VALIDATION_FAILED', async () => {
    const error = expectError(
      await request(app).get('/api/v1/probe/zod'),
      400,
      'VALIDATION_FAILED',
    );
    expect(error.details?.[0]?.path).toBe('name');
  });

  it('AppError BUSINESS_RULE → 422 with rule', async () => {
    const error = expectError(
      await request(app).get('/api/v1/probe/business'),
      422,
      'BUSINESS_RULE',
    );
    expect(error).toMatchObject({ message: 'The period is locked', rule: 'period_locked' });
  });

  it('AppError VERSION_CONFLICT → 409', async () => {
    expectError(await request(app).get('/api/v1/probe/conflict'), 409, 'VERSION_CONFLICT');
  });

  it.each(['/api/v1/probe/crash', '/api/v1/probe/async-crash'])(
    'unexpected error (%s) → 500 INTERNAL without leaking internals',
    async (path) => {
      const res = await request(app).get(path);
      const error = expectError(res, 500, 'INTERNAL');
      expect(error.message).toBe('Internal server error');
      expect(JSON.stringify(res.body)).not.toContain('secret_table');
      expect(JSON.stringify(res.body)).not.toMatch(/at .+\.ts:\d+/); // no stack frames

      // …but the stack is in the error log, tied to the request.
      const logged = logs.find(
        (l) => l.msg === 'Unhandled error' && l['requestId'] === res.headers['x-request-id'],
      );
      expect(logged?.level).toBe(50);
      expect(JSON.stringify(logged?.['err'])).toContain('secret_table');
      expect((logged?.['err'] as { stack?: string }).stack).toMatch(/at /);
    },
  );

  it('4xx errors are logged as warnings without a stack', async () => {
    const res = await request(app).get('/api/v1/probe/conflict');
    const logged = logs.find(
      (l) =>
        l.msg === 'Someone else changed this record' &&
        l['requestId'] === res.headers['x-request-id'],
    );
    expect(logged?.level).toBe(40);
    expect(logged).not.toHaveProperty('err');
  });
});
