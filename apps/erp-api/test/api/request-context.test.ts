// Request id, ctx, validation helpers and log hygiene.
import { PageQuery } from '@nexus/contracts';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { parseLocale } from '../../src/context.js';
import { REDACTED } from '../../src/logger.js';
import { validated } from '../../src/middleware/validate.js';
import { buildTestApp, expectError } from '../support/app.js';

const COMPANY = '0190f5a2-1c2b-7d3e-8f40-123456789abc';

const { app, logs } = buildTestApp({
  registerRoutes: (router) => {
    router.get('/probe/ctx', async (req, res) => {
      const { requestId, locale, tz, companyId, tenantId, user, branchIds } = req.ctx;
      res.json({
        requestId,
        locale,
        tz,
        companyId,
        tenantId,
        user,
        branchIds,
        perms: (await req.ctx.access()) === null ? 0 : 1,
      });
    });
    router.get(
      '/probe/units/:projectId',
      validated(
        { params: z.object({ projectId: z.uuid() }), query: PageQuery },
        ({ params, query }, _ctx, _req, res) => {
          // Types flow from the schemas: params.projectId is string, query.page is number.
          const page: number = query.page;
          res.json({ projectId: params.projectId, page, pageSize: query.pageSize });
        },
      ),
    );
    router.post('/probe/log', (req, res) => {
      req.ctx.log.info({ body: req.body as unknown }, 'probe body');
      res.status(204).end();
    });
  },
});

describe('request id', () => {
  it('generates req_<32 hex> ids, unique per request, echoed in X-Request-Id', async () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const res = await request(app).get('/probe/none');
      expect(res.headers['x-request-id']).toMatch(/^req_[0-9a-f]{32}$/);
      ids.add(res.headers['x-request-id'] as string);
    }
    expect(ids.size).toBe(5);
  });

  it('reuses a safe incoming X-Request-Id (e.g. from the proxy)', async () => {
    const res = await request(app).get('/api/v1/probe/ctx').set('X-Request-Id', 'edge-1234abcd');
    expect(res.headers['x-request-id']).toBe('edge-1234abcd');
    expect(res.body).toHaveProperty('requestId', 'edge-1234abcd');
  });

  it.each(['<script>alert(1)</script>', 'short', 'x'.repeat(65), 'a b c d e f g h'])(
    'replaces an unsafe incoming id %j',
    async (incoming) => {
      const res = await request(app).get('/api/v1/probe/ctx').set('X-Request-Id', incoming);
      expect(res.headers['x-request-id']).toMatch(/^req_[0-9a-f]{32}$/);
    },
  );
});

describe('ctx', () => {
  it('has request-level fields now and empty auth fields until P1-02', async () => {
    const res = await request(app).get('/api/v1/probe/ctx');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      locale: 'en',
      tz: 'Asia/Dhaka',
      companyId: null,
      tenantId: null,
      user: null,
      branchIds: [],
      perms: 0,
    });
  });

  it.each([
    ['bn', 'bn'],
    ['bn-BD,en;q=0.8', 'bn'],
    ['BN', 'bn'],
    ['en-US', 'en'],
    ['fr', 'en'],
  ])('Accept-Language %j → %s', async (header, locale) => {
    const res = await request(app).get('/api/v1/probe/ctx').set('Accept-Language', header);
    expect(res.body).toHaveProperty('locale', locale);
  });

  it('defaults to en without Accept-Language', () => {
    expect(parseLocale(undefined)).toBe('en');
  });

  it('takes the company from X-Company-Id', async () => {
    const res = await request(app).get('/api/v1/probe/ctx').set('X-Company-Id', COMPANY);
    expect(res.body).toHaveProperty('companyId', COMPANY);
  });

  it('rejects a malformed X-Company-Id with 400 BAD_REQUEST', async () => {
    const res = await request(app).get('/api/v1/probe/ctx').set('X-Company-Id', "1' or '1'='1");
    expectError(res, 400, 'BAD_REQUEST');
  });
});

describe('validated()', () => {
  it('coerces query strings and passes typed params', async () => {
    const res = await request(app).get(`/api/v1/probe/units/${COMPANY}?page=2&pageSize=25`);
    expect(res.body).toEqual({ projectId: COMPANY, page: 2, pageSize: 25 });
  });

  it('applies schema defaults', async () => {
    const res = await request(app).get(`/api/v1/probe/units/${COMPANY}`);
    expect(res.body).toMatchObject({ page: 1, pageSize: 50 });
  });

  it('reports params and query problems together with prefixed paths', async () => {
    const res = await request(app).get('/api/v1/probe/units/not-a-uuid?pageSize=500');
    const error = expectError(res, 400, 'VALIDATION_FAILED');
    expect(error.details?.map((d) => d.path).sort()).toEqual([
      'params.projectId',
      'query.pageSize',
    ]);
  });
});

describe('logging', () => {
  it('tags the access log and ctx.log lines with the request id', async () => {
    const res = await request(app).post('/api/v1/probe/log').send({ unit: 'A-5' });
    const id = res.headers['x-request-id'];
    const lines = logs.filter((l) => l['requestId'] === id);
    expect(lines.map((l) => l.msg)).toEqual(
      expect.arrayContaining(['probe body', 'request completed']),
    );
  });

  it('redacts credentials in headers and sensitive fields in bodies', async () => {
    const res = await request(app)
      .post('/api/v1/probe/log')
      .set('Authorization', 'Bearer super-secret-key')
      .set('Cookie', 'sid=abc123')
      .send({ username: 'rahim', password: 'hunter2', customer: { nid: '1990123456789' } });
    const id = res.headers['x-request-id'];
    const text = JSON.stringify(logs.filter((l) => l['requestId'] === id));
    expect(text).not.toContain('super-secret-key');
    expect(text).not.toContain('abc123');
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('1990123456789');
    expect(text).toContain(REDACTED);
    expect(text).toContain('rahim'); // non-sensitive data is kept
  });
});
