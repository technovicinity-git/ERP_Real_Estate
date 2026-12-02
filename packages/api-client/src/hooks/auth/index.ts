// Auth hooks (07 §4.1). Login/logout clear the whole cache: data belongs to a user.
import {
  type ChangePasswordRequest,
  type LoginRequest,
  LoginResponseSchema,
  MeResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { HttpClient } from '../../http.js';
import { authKeys } from '../../keys/auth.keys.js';
import { useHttp } from '../../provider.js';

/** Makes sure the pre-login CSRF cookie exists (the login POST must echo it). */
export async function ensureCsrf(http: HttpClient): Promise<void> {
  await http.get('/auth/csrf');
}

/** The signed-in user, roles, companies and session limits. 401 → login redirect (global). */
export function useMe(options: { enabled?: boolean } = {}) {
  const http = useHttp();
  return useQuery({
    queryKey: authKeys.me(),
    queryFn: ({ signal }) => http.get('/auth/me', { schema: MeResponseSchema, signal }),
    staleTime: 60_000,
    retry: false,
    enabled: options.enabled ?? true,
  });
}

export function useLogin() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LoginRequest) => {
      await ensureCsrf(http);
      return http.post('/auth/login', { body, schema: LoginResponseSchema });
    },
    // Wrong password / locked / rate-limited are shown on the form, not as toasts.
    meta: { public: true, silent: true },
    onSuccess: () => queryClient.clear(),
  });
}

/**
 * Ends the session. Callers then leave with a full page load (`location.assign('/login…')`),
 * which drops every cached query. The cache is deliberately NOT cleared here: mounted
 * queries would refetch at once, get 401 (the cookie is gone) and trigger the
 * session-expired redirect before the caller's own navigation.
 */
export function useLogout() {
  const http = useHttp();
  return useMutation({
    mutationFn: () => http.post('/auth/logout'),
    meta: { public: true },
  });
}

export function useChangePassword() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) => http.post('/auth/password/change', { body }),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me() }),
  });
}

/** Makes a company the user's default (where new tabs start). */
export function useSwitchDefaultCompany() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (companyId: string) => http.post('/auth/switch-company', { body: { companyId } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me() }),
  });
}
