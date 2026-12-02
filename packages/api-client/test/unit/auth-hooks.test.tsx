/** @vitest-environment jsdom */
// P1-02: auth hooks — login fetches the CSRF cookie first, a wrong password is NOT treated as
// an expired session (no redirect loop on the login page), /me 401 is, logout clears data.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useLogin, useLogout, useMe } from '../../src/hooks/auth/index.js';
import { ApiClientProvider } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, errorBody, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const USER = {
  id: '0190f5a2-0000-7000-8000-000000000001',
  username: 'salma',
  fullName: 'Salma Begum',
  email: null,
  locale: 'bn',
  tz: 'Asia/Dhaka',
  mustChangePassword: false,
};

function setup() {
  const onSessionExpired = vi.fn();
  const onUnexpectedError = vi.fn();
  const queryClient = createQueryClient({ onSessionExpired, onUnexpectedError });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={testClient()}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper, onSessionExpired, onUnexpectedError };
}

describe('useLogin', () => {
  it('gets the CSRF cookie, then posts the credentials', async () => {
    const calls: string[] = [];
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        calls.push('csrf');
        return new HttpResponse(null, { status: 204 });
      }),
      http.post(`${API}/auth/login`, async ({ request }) => {
        calls.push(`login:${JSON.stringify(await request.json())}`);
        return HttpResponse.json({ user: USER, mustChangePassword: false });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useLogin(), { wrapper });
    await act(() => result.current.mutateAsync({ username: 'salma', password: 'pw-1234567' }));
    expect(calls).toEqual(['csrf', 'login:{"username":"salma","password":"pw-1234567"}']);
    await waitFor(() => expect(result.current.data?.user.username).toBe('salma'));
  });

  it('a wrong password is an answer for the form — not an expired session, not a toast', async () => {
    server.use(
      http.get(`${API}/auth/csrf`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${API}/auth/login`, () =>
        HttpResponse.json(errorBody('UNAUTHENTICATED', 'Invalid username or password'), {
          status: 401,
        }),
      ),
    );
    const { wrapper, onSessionExpired, onUnexpectedError } = setup();
    const { result } = renderHook(() => useLogin(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ username: 'x', password: 'y' }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.error).toMatchObject({ code: 'UNAUTHENTICATED' }));
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });
});

describe('useMe', () => {
  it('returns the signed-in user', async () => {
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json({
          user: USER,
          isSuperAdmin: false,
          roles: [],
          companies: [],
          defaultCompanyId: null,
          permissions: [],
          session: { expiresAt: '2026-12-02T16:00:00.000Z', idleTimeoutMinutes: 30 },
        }),
      ),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.user.fullName).toBe('Salma Begum');
  });

  it('a 401 on /me means the session is gone → onSessionExpired (login redirect)', async () => {
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(errorBody('SESSION_EXPIRED', 'Your session has ended'), { status: 401 }),
      ),
    );
    const { wrapper, onSessionExpired } = setup();
    renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(onSessionExpired.mock.calls[0]![0]).toMatchObject({ code: 'SESSION_EXPIRED' });
  });
});

describe('useLogout', () => {
  it('ends the session without refetching anything (no 401 → no competing redirect)', async () => {
    let meCalls = 0;
    server.use(
      http.post(`${API}/auth/logout`, () => new HttpResponse(null, { status: 204 })),
      http.get(`${API}/auth/me`, () => {
        meCalls++;
        return HttpResponse.json(errorBody('UNAUTHENTICATED', 'Sign in'), { status: 401 });
      }),
    );
    const { wrapper, onSessionExpired } = setup();
    const { result } = renderHook(() => ({ logout: useLogout(), me: useMe({ enabled: false }) }), {
      wrapper,
    });
    await act(() => result.current.logout.mutateAsync());
    expect(meCalls).toBe(0);
    expect(onSessionExpired).not.toHaveBeenCalled();
  });
});
