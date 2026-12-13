/** @vitest-environment jsdom */
// P1-04b: admin hooks — writes return SoD warnings and refresh the role and /auth/me; a SoD
// block (422) is an answer for the screen (no toast); unassign sends role/company as query.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useSetRolePermissions, useUnassignRole } from '../../src/hooks/admin/index.js';
import { adminKeys } from '../../src/keys/admin.keys.js';
import { authKeys } from '../../src/keys/auth.keys.js';
import { ApiClientProvider } from '../../src/provider.js';
import { createQueryClient } from '../../src/query-client.js';
import { API, errorBody, server, setupMswServer, testClient } from '../support/api.js';

setupMswServer();

const ROLE = '0190f5a2-0000-7000-8000-0000000000a1';
const USER = '0190f5a2-0000-7000-8000-0000000000b2';

function setup() {
  const onUnexpectedError = vi.fn();
  const queryClient = createQueryClient({ onUnexpectedError });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <ApiClientProvider http={testClient()}>{children}</ApiClientProvider>
    </QueryClientProvider>
  );
  return { queryClient, wrapper, onUnexpectedError };
}

describe('admin hooks', () => {
  it('saving role permissions returns SoD warnings and refreshes the role and /auth/me', async () => {
    server.use(
      http.put(`${API}/admin/roles/${ROLE}/permissions`, () =>
        HttpResponse.json({
          warnings: [
            {
              ruleId: '0190f5a2-0000-7000-8000-0000000000c3',
              name: { en: 'Create vs cancel' },
              permissionA: 're.collection.cancel',
              permissionB: 're.collection.create',
            },
          ],
        }),
      ),
    );
    const { wrapper, queryClient } = setup();
    queryClient.setQueryData(adminKeys.role(ROLE), { stale: true });
    queryClient.setQueryData(authKeys.me(), { stale: true });
    const { result } = renderHook(() => useSetRolePermissions(ROLE), { wrapper });
    const res = await act(() =>
      result.current.mutateAsync([{ key: 're.collection.create', scope: 'company' }]),
    );
    expect(res.warnings[0]?.permissionB).toBe('re.collection.create');
    await waitFor(() =>
      expect(queryClient.getQueryState(adminKeys.role(ROLE))?.isInvalidated).toBe(true),
    );
    expect(queryClient.getQueryState(authKeys.me())?.isInvalidated).toBe(true);
  });

  it('a SoD block (422) is for the screen to explain — no global toast', async () => {
    server.use(
      http.put(`${API}/admin/roles/${ROLE}/permissions`, () =>
        HttpResponse.json(
          {
            error: {
              ...errorBody('BUSINESS_RULE', 'Conflicting permissions').error,
              rule: 'sod_conflict',
            },
          },
          { status: 422 },
        ),
      ),
    );
    const { wrapper, onUnexpectedError } = setup();
    const { result } = renderHook(() => useSetRolePermissions(ROLE), { wrapper });
    await act(async () => {
      await result.current.mutateAsync([]).catch(() => undefined);
    });
    await waitFor(() =>
      expect(result.current.error).toMatchObject({ code: 'BUSINESS_RULE', rule: 'sod_conflict' }),
    );
    expect(onUnexpectedError).not.toHaveBeenCalled();
  });

  it('unassign sends the role and company (or "all") as query parameters', async () => {
    const seen: string[] = [];
    server.use(
      http.delete(`${API}/admin/users/${USER}/roles`, ({ request }) => {
        seen.push(new URL(request.url).search);
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useUnassignRole(USER), { wrapper });
    await act(() => result.current.mutateAsync({ roleId: ROLE, companyId: null }));
    expect(seen).toEqual([`?roleId=${ROLE}&companyId=all`]);
  });
});
