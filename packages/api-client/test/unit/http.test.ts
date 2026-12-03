// AC (P0-09): headers are set and errors are mapped (docs/07 §1–2).
import { delay, http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ApiError, isUnexpectedError, NetworkError } from '../../src/errors.js';
import { toQueryString } from '../../src/http.js';
import { API, errorBody, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

/** Captures the last request a handler saw. */
function capture(method: 'get' | 'post' | 'patch' | 'delete', path: string, status = 200) {
  const seen: { request?: Request; body?: unknown } = {};
  server.use(
    http[method](`${API}${path}`, async ({ request }) => {
      seen.request = request.clone();
      seen.body = request.headers.get('content-type') ? await request.json() : undefined;
      return status === 204
        ? new HttpResponse(null, { status })
        : HttpResponse.json({ ok: true }, { status });
    }),
  );
  return seen;
}

async function caught(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected the request to fail');
}

describe('request headers', () => {
  it('sends Accept, Accept-Language and X-Company-Id from the current context', async () => {
    const seen = capture('get', '/ping');
    const context = { companyId: '0190f5a2-0000-7000-8000-000000000001', locale: 'bn' };
    await testClient({ context }).get('/ping');
    expect(seen.request?.headers.get('accept')).toBe('application/json');
    expect(seen.request?.headers.get('accept-language')).toBe('bn');
    expect(seen.request?.headers.get('x-company-id')).toBe(context.companyId);
  });

  it('reads the context on every request (company/language switch applies immediately)', async () => {
    const seen = capture('get', '/ping');
    const context = { companyId: null as string | null, locale: 'en' };
    const client = testClient({ context });
    await client.get('/ping');
    expect(seen.request?.headers.get('x-company-id')).toBeNull();
    context.companyId = 'c-2';
    context.locale = 'bn';
    await client.get('/ping');
    expect(seen.request?.headers.get('x-company-id')).toBe('c-2');
    expect(seen.request?.headers.get('accept-language')).toBe('bn');
  });

  it.each(['post', 'patch', 'delete'] as const)('%s sends X-CSRF-Token', async (method) => {
    const seen = capture(method, '/thing');
    await testClient()[method]('/thing', { body: { a: 1 } });
    expect(seen.request?.headers.get('x-csrf-token')).toBe('csrf-test-token');
  });

  it('GET never sends the CSRF token', async () => {
    const seen = capture('get', '/thing');
    await testClient().get('/thing');
    expect(seen.request?.headers.get('x-csrf-token')).toBeNull();
  });

  it('sends a JSON body with Content-Type, and Idempotency-Key only when given', async () => {
    const seen = capture('post', '/collections');
    await testClient().post('/collections', {
      body: { amount: '125000.00' },
      idempotencyKey: 'key-1',
    });
    expect(seen.request?.headers.get('content-type')).toBe('application/json');
    expect(seen.body).toEqual({ amount: '125000.00' });
    expect(seen.request?.headers.get('idempotency-key')).toBe('key-1');

    await testClient().post('/collections', { body: {} });
    expect(seen.request?.headers.get('idempotency-key')).toBeNull();
  });

  it('serializes query parameters (07 §1/§3)', async () => {
    const seen = capture('get', '/e/real_estate.unit');
    await testClient().get('/e/real_estate.unit', {
      query: {
        page: 2,
        filter: { field: 'status', op: 'eq', value: 'available' },
        ids: ['a', 'b'],
        q: undefined,
        x: null,
        active: true,
      },
    });
    const url = new URL(seen.request!.url);
    expect(url.searchParams.get('page')).toBe('2');
    expect(JSON.parse(url.searchParams.get('filter')!)).toEqual({
      field: 'status',
      op: 'eq',
      value: 'available',
    });
    expect(url.searchParams.getAll('ids')).toEqual(['a', 'b']);
    expect(url.searchParams.has('q')).toBe(false);
    expect(url.searchParams.has('x')).toBe(false);
    expect(url.searchParams.get('active')).toBe('true');
  });

  it('toQueryString returns nothing for empty queries', () => {
    expect(toQueryString(undefined)).toBe('');
    expect(toQueryString({ a: undefined })).toBe('');
  });
});

describe('responses', () => {
  const Unit = z.object({ id: z.string(), code: z.string() });

  it('parses and types the body with the schema', async () => {
    server.use(
      http.get(`${API}/units/1`, () => HttpResponse.json({ id: '1', code: 'A-5', extra: 1 })),
    );
    const unit = await testClient().get('/units/1', { schema: Unit });
    expect(unit).toEqual({ id: '1', code: 'A-5' });
  });

  it('a body that does not match the schema is an INTERNAL ApiError (contract mismatch)', async () => {
    server.use(
      http.get(`${API}/units/1`, () =>
        HttpResponse.json({ id: 1 }, { headers: { 'x-request-id': 'req_bad' } }),
      ),
    );
    const error = await caught(testClient().get('/units/1', { schema: Unit }));
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: 'INTERNAL',
      message: 'Unexpected response from server',
      requestId: 'req_bad',
    });
  });

  it('204 resolves to undefined', async () => {
    capture('delete', '/units/1', 204);
    expect(await testClient().delete('/units/1')).toBeUndefined();
  });
});

describe('error mapping (07 §2)', () => {
  it.each([
    [
      400,
      'VALIDATION_FAILED',
      { details: [{ path: 'lines[1].amount', code: 'too_small', message: 'Must be > 0' }] },
    ],
    [401, 'SESSION_EXPIRED', {}],
    [403, 'FORBIDDEN', {}],
    [404, 'NOT_FOUND', {}],
    [409, 'VERSION_CONFLICT', {}],
    [422, 'BUSINESS_RULE', { rule: 'period_locked' }],
    [429, 'RATE_LIMITED', {}],
    [500, 'INTERNAL', {}],
  ])(
    'HTTP %i %s → ApiError with code, details, rule and requestId',
    async (status, code, extra) => {
      server.use(
        http.get(`${API}/x`, () =>
          HttpResponse.json(errorBody(code, `msg ${code}`, extra), { status }),
        ),
      );
      const error = (await caught(testClient().get('/x'))) as ApiError;
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({
        code,
        httpStatus: status,
        requestId: 'req_test123',
        message: `msg ${code}`,
      });
      if ('details' in extra) expect(error.details?.[0]?.path).toBe('lines[1].amount');
      if ('rule' in extra) expect(error.rule).toBe('period_locked');
    },
  );

  it('a non-JSON error (proxy HTML 502) becomes INTERNAL with the header request id', async () => {
    server.use(
      http.get(
        `${API}/x`,
        () =>
          new HttpResponse('<html>Bad Gateway</html>', {
            status: 502,
            headers: { 'content-type': 'text/html', 'x-request-id': 'req_proxy' },
          }),
      ),
    );
    const error = (await caught(testClient().get('/x'))) as ApiError;
    expect(error).toMatchObject({ code: 'INTERNAL', httpStatus: 502, requestId: 'req_proxy' });
    expect(isUnexpectedError(error)).toBe(true);
  });

  it('no response at all is a NetworkError("offline")', async () => {
    server.use(http.get(`${API}/x`, () => HttpResponse.error()));
    const error = await caught(testClient().get('/x'));
    expect(error).toBeInstanceOf(NetworkError);
    expect(error).toMatchObject({ kind: 'offline' });
  });

  it('a slow response past the timeout is a NetworkError("timeout")', async () => {
    server.use(
      http.get(`${API}/x`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const error = await caught(testClient({ timeoutMs: 50 }).get('/x'));
    expect(error).toMatchObject({ name: 'NetworkError', kind: 'timeout' });
  });

  it('a caller abort is passed through, not turned into a NetworkError', async () => {
    server.use(
      http.get(`${API}/x`, async () => {
        await delay('infinite');
        return HttpResponse.json({});
      }),
    );
    const controller = new AbortController();
    const pending = testClient().get('/x', { signal: controller.signal });
    controller.abort();
    const error = await caught(pending);
    expect(error).not.toBeInstanceOf(NetworkError);
    expect((error as Error).name).toBe('AbortError');
  });
});

describe('Retry-After', () => {
  it('is exposed as retryAfterSeconds on the ApiError (lockout / rate limit)', async () => {
    server.use(
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(errorBody('ACCOUNT_LOCKED', 'Locked'), {
          status: 403,
          headers: { 'Retry-After': '840' },
        }),
      ),
    );
    const error = (await caught(testClient().post('/auth/login', { body: {} }))) as ApiError;
    expect(error).toMatchObject({ code: 'ACCOUNT_LOCKED', retryAfterSeconds: 840 });
  });
});

describe('isUnexpectedError', () => {
  it('is true for network/5xx/INTERNAL/rate limit, false for user-facing 4xx', () => {
    const e = (
      code: 'INTERNAL' | 'VALIDATION_FAILED' | 'BUSINESS_RULE' | 'FORBIDDEN' | 'RATE_LIMITED',
      s: number,
    ) => new ApiError(code, 'm', { httpStatus: s });
    expect(isUnexpectedError(new NetworkError('offline'))).toBe(true);
    expect(isUnexpectedError(e('INTERNAL', 500))).toBe(true);
    expect(isUnexpectedError(e('RATE_LIMITED', 429))).toBe(true);
    expect(isUnexpectedError(e('VALIDATION_FAILED', 400))).toBe(false);
    expect(isUnexpectedError(e('BUSINESS_RULE', 422))).toBe(false);
    expect(isUnexpectedError(e('FORBIDDEN', 403))).toBe(false);
    expect(isUnexpectedError(new TypeError('bug'))).toBe(true);
  });
});

describe('test harness', () => {
  it('an unmocked request is blocked by MSW, never sent to the real network', async () => {
    const error = await caught(testClient().get('/no-handler-for-this'));
    expect(error).toBeInstanceOf(NetworkError);
    // Proves MSW refused it ("error" strategy) — a real network attempt would fail differently.
    const cause = (error as { cause?: { cause?: { message?: string } } }).cause?.cause?.message;
    expect(cause).toContain('[MSW]');
    expect(cause).toContain('"error" strategy');
  });
});

describe('files (P1-04c)', () => {
  it('uploads a file as-is with its own Content-Type', async () => {
    const seen: { type?: string | null; text?: string } = {};
    server.use(
      http.post(`${API}/upload`, async ({ request }) => {
        seen.type = request.headers.get('content-type');
        seen.text = await request.text();
        return HttpResponse.json({ ok: true });
      }),
    );
    const file = new Blob(['{"a":1}'], { type: 'application/json' });
    await testClient().post('/upload', { file });
    expect(seen).toEqual({ type: 'application/json', text: '{"a":1}' });
    const bare = new Blob(['x']);
    await testClient().post('/upload', { file: bare });
    expect(seen.type).toBe('application/octet-stream');
  });

  it('returns a Blob for downloads', async () => {
    server.use(
      http.get(
        `${API}/file`,
        () => new HttpResponse('hello', { headers: { 'Content-Type': 'text/plain' } }),
      ),
    );
    const blob = (await testClient().get('/file', { responseType: 'blob' })) as Blob;
    expect(await blob.text()).toBe('hello');
  });
});
