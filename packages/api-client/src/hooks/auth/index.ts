// Auth hooks (07 §4.1). Login/logout clear the whole cache: data belongs to a user.
import {
  type ChangePasswordRequest,
  type ForgotPasswordRequest,
  type LoginRequest,
  LoginResponseSchema,
  MeResponseSchema,
  type MfaDisableRequest,
  MfaSetupResponseSchema,
  type MfaVerifyRequest,
  RecoveryCodesResponseSchema,
  type ResetPasswordRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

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

export interface Permissions {
  /** False until /auth/me has answered: show skeletons, not a guess. */
  ready: boolean;
  /** The user holds this permission key in the current company (09 §2). */
  has: (key: string) => boolean;
}

/**
 * The signed-in user's permission keys in the tab's company (from /auth/me). For showing or
 * hiding UI only — the API checks every request itself. Never check role names (rule 12).
 */
export function usePermissions(): Permissions {
  const me = useMe();
  const keys = me.data?.permissions;
  return useMemo(() => {
    const set = new Set(keys ?? []);
    return { ready: keys !== undefined, has: (key: string) => set.has(key) };
  }, [keys]);
}

/** `true` when the user holds `key` (false while loading). */
export function useCan(key: string): boolean {
  return usePermissions().has(key);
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
 * View as user (09 §2.6 #8, P1-04c). Starting or stopping changes whose data every screen
 * shows, so callers leave with a full page load to `/` (no stale data of the other person);
 * like logout, the cache isn't cleared here so nothing refetches before the navigation.
 */
export function useStartViewAs() {
  const http = useHttp();
  return useMutation({
    mutationFn: (userId: string) => http.post('/auth/view-as', { body: { userId } }),
    meta: { silent: true },
  });
}

export function useStopViewAs() {
  const http = useHttp();
  return useMutation({ mutationFn: () => http.post('/auth/view-as/stop') });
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

// ------------------------------------------------------------------ MFA (P1-03)

/**
 * Second sign-in step: a code from the authenticator app, or a recovery code. Wrong code /
 * locked are answers for the form; a 401 here means the pending step expired (the form
 * sends the user back to sign in).
 */
export function useVerifyMfa() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MfaVerifyRequest) =>
      http.post('/auth/mfa/verify', { body, schema: LoginResponseSchema }),
    meta: { public: true, silent: true },
    onSuccess: () => queryClient.clear(),
  });
}

/** Starts MFA setup: a new secret + otpauth URI (shown as a QR code). */
export function useStartMfaSetup() {
  const http = useHttp();
  return useMutation({
    mutationFn: () => http.post('/auth/mfa/setup', { schema: MfaSetupResponseSchema }),
  });
}

/** Confirms setup with a code; returns the recovery codes (shown once). */
export function useEnableMfa() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      http.post('/auth/mfa/enable', { body: { code }, schema: RecoveryCodesResponseSchema }),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me() }),
  });
}

/** Replaces the recovery codes (needs a current code); returns the new ones. */
export function useRegenerateRecoveryCodes() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      http.post('/auth/mfa/recovery-codes', {
        body: { code },
        schema: RecoveryCodesResponseSchema,
      }),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me() }),
  });
}

/** Turns MFA off (password + a code). */
export function useDisableMfa() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MfaDisableRequest) => http.post('/auth/mfa/disable', { body }),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: authKeys.me() }),
  });
}

// ------------------------------------------------------- password reset (P1-03)

/** Asks for a reset code by e-mail. Always "accepted": the answer never reveals accounts. */
export function useForgotPassword() {
  const http = useHttp();
  return useMutation({
    mutationFn: async (body: ForgotPasswordRequest) => {
      await ensureCsrf(http);
      await http.post('/auth/password/forgot', { body });
    },
    meta: { public: true, silent: true },
  });
}

/** Sets a new password with the e-mailed code. Signs out everywhere; does not sign in. */
export function useResetPassword() {
  const http = useHttp();
  return useMutation({
    mutationFn: async (body: ResetPasswordRequest) => {
      await ensureCsrf(http);
      await http.post('/auth/password/reset', { body });
    },
    meta: { public: true, silent: true },
  });
}
