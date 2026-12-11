// QueryClient defaults (docs/11 §3.3 rules 5 & 7): retry policy, global error handling.
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';

import { createQueryClient, STALE_TIME } from '../../src/query-client.js';
import { API, errorBody, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

function countingHandler(status: number, code = 'INTERNAL') {
  const calls = { n: 0 };
  server.use(
    http.get(`${API}/x`, () => {
      calls.n += 1;
      return HttpResponse.json(errorBody(code, 'm'), { status });
    }),
  );
  return calls;
}

const fetchX = (client: ReturnType<typeof createQueryClient>, meta?: { silent?: boolean }) =>
  client
    .fetchQuery({
      queryKey: ['x', Math.random()],
      queryFn: () => testClient().get('/x'),
      ...(meta ? { meta } : {}),
    })
    .catch(() => undefined);

describe('retry policy', () => {
  it('does not retry a 4xx (asking again will not change the answer)', async () => {
    const calls = countingHandler(422, 'BUSINESS_RULE');
    await fetchX(createQueryClient());
    expect(calls.n).toBe(1);
  });

  it('retries a 5xx once', async () => {
    const calls = countingHandler(500);
    await fetchX(createQueryClient());
    expect(calls.n).toBe(2);
  });

  it('never retries mutations', async () => {
    let n = 0;
    server.use(
      http.post(
        `${API}/x`,
        () => ((n += 1), HttpResponse.json(errorBody('INTERNAL', 'm'), { status: 500 })),
      ),
    );
    const client = createQueryClient();
    await client
      .getMutationCache()
      .build(client, { mutationFn: () => testClient().post('/x') })
      .execute(undefined)
      .catch(() => undefined);
    expect(n).toBe(1);
  });

  it('uses the documented stale times', () => {
    expect(createQueryClient().getDefaultOptions().queries?.staleTime).toBe(STALE_TIME.list);
    expect(STALE_TIME.metadata).toBe(300_000);
  });
});

describe('global error handling', () => {
  it('reports unexpected errors (5xx) to onUnexpectedError', async () => {
    countingHandler(500);
    const onUnexpectedError = vi.fn();
    await fetchX(createQueryClient({ onUnexpectedError }));
    expect(onUnexpectedError).toHaveBeenCalledOnce();
    expect(onUnexpectedError.mock.calls[0]?.[0]).toMatchObject({
      code: 'INTERNAL',
      requestId: 'req_test123',
    });
  });

  it('reports network failures', async () => {
    server.use(http.get(`${API}/x`, () => HttpResponse.error()));
    const onUnexpectedError = vi.fn();
    await fetchX(createQueryClient({ onUnexpectedError }));
    expect(onUnexpectedError).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'NetworkError' }),
    );
  });

  it.each([
    [400, 'VALIDATION_FAILED'],
    [409, 'VERSION_CONFLICT'],
    [422, 'BUSINESS_RULE'],
    [403, 'FORBIDDEN'],
  ])('does NOT toast %i %s — the screen shows it', async (status, code) => {
    countingHandler(status, code);
    const onUnexpectedError = vi.fn();
    await fetchX(createQueryClient({ onUnexpectedError }));
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it('respects meta.silent', async () => {
    countingHandler(500);
    const onUnexpectedError = vi.fn();
    await fetchX(createQueryClient({ onUnexpectedError }), { silent: true });
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it.each(['SESSION_EXPIRED', 'UNAUTHENTICATED'])(
    '401 %s goes to onSessionExpired, not a toast',
    async (code) => {
      countingHandler(401, code);
      const onUnexpectedError = vi.fn();
      const onSessionExpired = vi.fn();
      await fetchX(createQueryClient({ onUnexpectedError, onSessionExpired }));
      expect(onSessionExpired).toHaveBeenCalledOnce();
      expect(onUnexpectedError).not.toHaveBeenCalled();
    },
  );

  it('403 VIEW_AS_ENDED goes to onViewAsEnded (P1-04c), not a toast', async () => {
    countingHandler(403, 'VIEW_AS_ENDED');
    const onUnexpectedError = vi.fn();
    const onViewAsEnded = vi.fn();
    await fetchX(createQueryClient({ onUnexpectedError, onViewAsEnded }));
    expect(onViewAsEnded).toHaveBeenCalledOnce();
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it('mutation errors go through the same rules', async () => {
    server.use(
      http.post(`${API}/x`, () => HttpResponse.json(errorBody('INTERNAL', 'm'), { status: 500 })),
    );
    const onUnexpectedError = vi.fn();
    const client = createQueryClient({ onUnexpectedError });
    await client
      .getMutationCache()
      .build(client, { mutationFn: () => testClient().post('/x') })
      .execute(undefined)
      .catch(() => undefined);
    expect(onUnexpectedError).toHaveBeenCalledOnce();
  });
});
