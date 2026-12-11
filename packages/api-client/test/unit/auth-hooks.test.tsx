/** @vitest-environment jsdom */
// P1-02: auth hooks — login fetches the CSRF cookie first, a wrong password is NOT treated as
// an expired session (no redirect loop on the login page), /me 401 is, logout clears data.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  useCan,
  useEnableMfa,
  useForgotPassword,
  useLogin,
  useLogout,
  useMe,
  usePermissions,
  useResetPassword,
  useVerifyMfa,
} from '../../src/hooks/auth/index.js';
import { authKeys } from '../../src/keys/auth.keys.js';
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
  mfaEnabled: false,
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
        return HttpResponse.json({ mfaRequired: false, user: USER, mustChangePassword: false });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useLogin(), { wrapper });
    await act(() => result.current.mutateAsync({ username: 'salma', password: 'pw-1234567' }));
    expect(calls).toEqual(['csrf', 'login:{"username":"salma","password":"pw-1234567"}']);
    await waitFor(() =>
      expect(result.current.data).toMatchObject({
        mfaRequired: false,
        user: { username: 'salma' },
      }),
    );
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
          mfa: { enabled: false, recoveryCodesRemaining: 0 },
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

describe('MFA and password reset (P1-03)', () => {
  it('login can answer "code due" — just the flag', async () => {
    server.use(
      http.get(`${API}/auth/csrf`, () => new HttpResponse(null, { status: 204 })),
      http.post(`${API}/auth/login`, () => HttpResponse.json({ mfaRequired: true })),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useLogin(), { wrapper });
    const res = await act(() => result.current.mutateAsync({ username: 'a', password: 'b' }));
    expect(res).toEqual({ mfaRequired: true });
  });

  it('a wrong code is an answer for the form; a correct one returns the user', async () => {
    let attempt = 0;
    server.use(
      http.post(`${API}/auth/mfa/verify`, () =>
        ++attempt === 1
          ? HttpResponse.json(errorBody('VALIDATION_FAILED', 'The code is incorrect'), {
              status: 400,
            })
          : HttpResponse.json({ mfaRequired: false, user: USER, mustChangePassword: false }),
      ),
    );
    const { wrapper, onSessionExpired, onUnexpectedError } = setup();
    const { result } = renderHook(() => useVerifyMfa(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ code: '000000' }).catch(() => undefined);
    });
    await waitFor(() => expect(result.current.error).toMatchObject({ code: 'VALIDATION_FAILED' }));
    const ok = await act(() => result.current.mutateAsync({ code: '123456' }));
    expect(ok).toMatchObject({ mfaRequired: false, user: { username: 'salma' } });
    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it('MFA_REQUIRED from an app page counts as a session error (→ the code step)', async () => {
    server.use(
      http.get(`${API}/auth/me`, () =>
        HttpResponse.json(errorBody('MFA_REQUIRED', 'Enter the code'), { status: 401 }),
      ),
    );
    const { wrapper, onSessionExpired } = setup();
    renderHook(() => useMe(), { wrapper });
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(onSessionExpired.mock.calls[0]![0]).toMatchObject({ code: 'MFA_REQUIRED' });
  });

  it('enabling MFA returns the recovery codes and refreshes /me', async () => {
    server.use(
      http.post(`${API}/auth/mfa/enable`, () =>
        HttpResponse.json({ recoveryCodes: ['abcde-fghjk'] }),
      ),
    );
    const { wrapper, queryClient } = setup();
    queryClient.setQueryData(authKeys.me(), { stale: true });
    const { result } = renderHook(() => useEnableMfa(), { wrapper });
    const res = await act(() => result.current.mutateAsync('123456'));
    expect(res.recoveryCodes).toEqual(['abcde-fghjk']);
    expect(queryClient.getQueryState(authKeys.me())?.isInvalidated).toBe(true);
  });

  it('forgot and reset fetch the CSRF cookie first; a 202 without a body is fine', async () => {
    const calls: string[] = [];
    server.use(
      http.get(`${API}/auth/csrf`, () => {
        calls.push('csrf');
        return new HttpResponse(null, { status: 204 });
      }),
      http.post(`${API}/auth/password/forgot`, async ({ request }) => {
        calls.push(`forgot:${JSON.stringify(await request.json())}`);
        return new HttpResponse(null, { status: 202 });
      }),
      http.post(`${API}/auth/password/reset`, () => {
        calls.push('reset');
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({ forgot: useForgotPassword(), reset: useResetPassword() }),
      {
        wrapper,
      },
    );
    await act(() => result.current.forgot.mutateAsync({ email: 'a@b.test' }));
    await act(() =>
      result.current.reset.mutateAsync({ email: 'a@b.test', code: '123456', newPassword: 'x' }),
    );
    expect(calls).toEqual(['csrf', 'forgot:{"email":"a@b.test"}', 'csrf', 'reset']);
  });
});

describe('usePermissions / useCan (P1-04)', () => {
  it('not ready and nothing allowed until /auth/me answers; then exactly its keys', async () => {
    let answer: (() => void) | undefined;
    server.use(
      http.get(`${API}/auth/me`, async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return HttpResponse.json({
          user: USER,
          isSuperAdmin: false,
          roles: [],
          companies: [],
          defaultCompanyId: null,
          permissions: ['re.unit.read', 'menu.re.units'],
          mfa: { enabled: false, recoveryCodesRemaining: 0 },
          session: { expiresAt: '2026-12-02T16:00:00.000Z', idleTimeoutMinutes: 30 },
        });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({
        perms: usePermissions(),
        canRead: useCan('re.unit.read'),
        canBlock: useCan('re.unit.block'),
      }),
      { wrapper },
    );
    expect(result.current.perms.ready).toBe(false);
    expect(result.current.canRead).toBe(false);
    await waitFor(() => expect(answer).toBeDefined());
    answer!();
    await waitFor(() => expect(result.current.perms.ready).toBe(true));
    expect(result.current.canRead).toBe(true);
    expect(result.current.canBlock).toBe(false);
    expect(result.current.perms.has('menu.re.units')).toBe(true);
  });
});
