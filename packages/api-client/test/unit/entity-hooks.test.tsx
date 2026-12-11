// @vitest-environment jsdom
// AC (P0-09): hooks call the right endpoints and mutations invalidate the right queries.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { useCreateRecord } from '../../src/hooks/entity/useCreateRecord.js';
import { useEntityList } from '../../src/hooks/entity/useEntityList.js';
import { useEntityRecord } from '../../src/hooks/entity/useEntityRecord.js';
import { useUpdateRecord } from '../../src/hooks/entity/useUpdateRecord.js';
import { readCsrfCookie } from '../../src/http.js';
import { entityKeys } from '../../src/keys/entity.keys.js';
import { ApiClientProvider, useHttp } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, errorBody, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const ENTITY = 'real_estate.unit';
const Unit = z.object({ id: z.string(), code: z.string(), version: z.number() });
type Unit = z.infer<typeof Unit>;

/** A tiny in-memory "API" for one entity, counting list requests. */
function unitApi(initial: Unit[]) {
  const units = new Map(initial.map((u) => [u.id, { ...u }]));
  const stats = { listCalls: 0, lastListUrl: '', idempotencyKeys: [] as (string | null)[] };
  server.use(
    http.get(`${API}/e/${ENTITY}`, ({ request }) => {
      stats.listCalls += 1;
      stats.lastListUrl = request.url;
      const data = [...units.values()];
      return HttpResponse.json({ data, meta: { page: 1, pageSize: 50, total: data.length } });
    }),
    http.get(`${API}/e/${ENTITY}/:id`, ({ params }) => {
      const unit = units.get(String(params['id']));
      return unit
        ? HttpResponse.json(unit)
        : HttpResponse.json(errorBody('NOT_FOUND', 'Not found'), { status: 404 });
    }),
    http.patch(`${API}/e/${ENTITY}/:id`, async ({ params, request }) => {
      const unit = units.get(String(params['id']))!;
      const body = (await request.json()) as { version: number; code?: string };
      if (body.version !== unit.version) {
        return HttpResponse.json(errorBody('VERSION_CONFLICT', 'Changed by someone else'), {
          status: 409,
        });
      }
      Object.assign(unit, { code: body.code ?? unit.code, version: unit.version + 1 });
      return HttpResponse.json(unit);
    }),
    http.post(`${API}/e/${ENTITY}`, async ({ request }) => {
      stats.idempotencyKeys.push(request.headers.get('idempotency-key'));
      const body = (await request.json()) as { code: string };
      const unit = { id: String(units.size + 1), code: body.code, version: 1 };
      units.set(unit.id, unit);
      return HttpResponse.json(unit, { status: 201 });
    }),
  );
  return stats;
}

function setup() {
  const queryClient = createQueryClient();
  const httpClient = testClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={httpClient}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper };
}

describe('entityKeys', () => {
  it('are hierarchical and stable', () => {
    expect(entityKeys.list(ENTITY, { page: 2 })).toEqual(['entity', ENTITY, 'list', { page: 2 }]);
    expect(entityKeys.list(ENTITY, { page: 2 }).slice(0, 3)).toEqual(entityKeys.lists(ENTITY));
    expect(entityKeys.record(ENTITY, 'u1').slice(0, 3)).toEqual(entityKeys.records(ENTITY));
    expect(entityKeys.lists(ENTITY).slice(0, 2)).toEqual(entityKeys.entity(ENTITY));
  });
});

describe('useEntityList', () => {
  it('requests /e/:entity with paging, filter and sort and returns typed data', async () => {
    const stats = unitApi([{ id: '1', code: 'A-5', version: 1 }]);
    const { wrapper } = setup();
    const { result } = renderHook(
      () =>
        useEntityList(ENTITY, Unit, {
          page: 1,
          pageSize: 25,
          filter: { field: 'status', op: 'eq', value: 'available' },
          sort: [
            { field: 'created_at', dir: 'desc' },
            { field: 'code', dir: 'asc' },
          ],
        }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.data).toEqual([{ id: '1', code: 'A-5', version: 1 }]);
    const url = new URL(stats.lastListUrl);
    expect(url.searchParams.get('pageSize')).toBe('25');
    expect(url.searchParams.get('sort')).toBe('-created_at,code');
    expect(JSON.parse(url.searchParams.get('filter')!)).toMatchObject({ field: 'status' });
  });
});

describe('useUpdateRecord', () => {
  it('updates the record cache and refetches the mounted list (invalidation)', async () => {
    const stats = unitApi([{ id: '1', code: 'A-5', version: 1 }]);
    const { wrapper, queryClient } = setup();
    const { result } = renderHook(
      () => ({ list: useEntityList(ENTITY, Unit), update: useUpdateRecord(ENTITY, Unit) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    expect(stats.listCalls).toBe(1);

    await act(() =>
      result.current.update.mutateAsync({ id: '1', version: 1, changes: { code: 'A-5X' } }),
    );

    expect(queryClient.getQueryData(entityKeys.record(ENTITY, '1'))).toEqual({
      id: '1',
      code: 'A-5X',
      version: 2,
    });
    await waitFor(() => expect(stats.listCalls).toBe(2));
    expect(result.current.list.data?.data[0]?.code).toBe('A-5X');
  });

  it('a stale version surfaces as VERSION_CONFLICT and does not touch the caches', async () => {
    const stats = unitApi([{ id: '1', code: 'A-5', version: 3 }]);
    const { wrapper, queryClient } = setup();
    const { result } = renderHook(() => useUpdateRecord(ENTITY, Unit), { wrapper });
    await expect(
      act(() => result.current.mutateAsync({ id: '1', version: 1, changes: { code: 'x' } })),
    ).rejects.toMatchObject({ code: 'VERSION_CONFLICT', httpStatus: 409 });
    expect(queryClient.getQueryData(entityKeys.record(ENTITY, '1'))).toBeUndefined();
    expect(stats.listCalls).toBe(0);
  });
});

describe('useEntityRecord', () => {
  it('loads one record and does not run without an id', async () => {
    unitApi([{ id: '7', code: 'B-2', version: 1 }]);
    const { wrapper } = setup();
    const { result, rerender } = renderHook(({ id }) => useEntityRecord(ENTITY, id, Unit), {
      wrapper,
      initialProps: { id: null as string | null },
    });
    expect(result.current.fetchStatus).toBe('idle');
    rerender({ id: '7' });
    await waitFor(() => expect(result.current.data?.code).toBe('B-2'));
  });
});

describe('useCreateRecord', () => {
  it('invalidates lists after creating', async () => {
    const stats = unitApi([]);
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({ list: useEntityList(ENTITY, Unit), create: useCreateRecord(ENTITY, Unit) }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));
    await act(() => result.current.create.mutateAsync({ code: 'C-1' }));
    await waitFor(() => expect(stats.listCalls).toBe(2));
    expect(result.current.list.data?.data.map((u) => u.code)).toEqual(['C-1']);
  });

  it('idempotent: same key for repeated/failed submits of one action, new key after success', async () => {
    const stats = unitApi([]);
    let failNext = true;
    server.use(
      http.post(`${API}/e/${ENTITY}`, ({ request }) => {
        stats.idempotencyKeys.push(request.headers.get('idempotency-key'));
        if (failNext) {
          failNext = false;
          return HttpResponse.error(); // response lost: the server may or may not have saved it
        }
        return HttpResponse.json({ id: '1', code: 'C-1', version: 1 }, { status: 201 });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useCreateRecord(ENTITY, Unit, { idempotent: true }), {
      wrapper,
    });

    await act(() => result.current.mutateAsync({ code: 'C-1' }).catch(() => undefined));
    await act(() => result.current.mutateAsync({ code: 'C-1' })); // the user retries
    await act(() => result.current.mutateAsync({ code: 'C-2' })); // a new action

    const [first, retry, next] = stats.idempotencyKeys;
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(retry).toBe(first);
    expect(next).not.toBe(first);
  });

  it('non-idempotent creates send no key', async () => {
    const stats = unitApi([]);
    const { wrapper } = setup();
    const { result } = renderHook(() => useCreateRecord(ENTITY, Unit), { wrapper });
    await act(() => result.current.mutateAsync({ code: 'D-1' }));
    expect(stats.idempotencyKeys).toEqual([null]);
  });
});

describe('provider and CSRF cookie', () => {
  it('useHttp outside the provider throws a clear error', () => {
    expect(() => renderHook(() => useHttp())).toThrow(
      'useHttp() must be used inside <ApiClientProvider>',
    );
  });

  it('reads the nexus_csrf cookie', () => {
    document.cookie = 'other=1';
    document.cookie = 'nexus_csrf=abc%3D123';
    expect(readCsrfCookie()).toBe('abc=123');
  });
});
