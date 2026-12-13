// Vendor auth hooks (07 §5, P3-01): TanStack Query over the shared HTTP client, against
// control-api (/cp/v1). Components use these, never the client directly (AGENTS §2).
import { useHttp } from '@nexus/api-client';
import type { ChangePasswordRequest, MfaVerifyRequest } from '@nexus/contracts';
import {
  MfaSetupResponseSchema,
  RecoveryCodesResponseSchema,
  type VendorLoginRequest,
  VendorLoginResponseSchema,
  VendorMeResponseSchema,
  VendorMfaEnableResponseSchema,
  VendorSignedInResponseSchema,
} from '@nexus/control-contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

export const vendorKeys = {
  all: ['vendor'] as const,
  me: () => [...vendorKeys.all, 'me'] as const,
};

/** The signed-in vendor user, stage and permission keys. */
export function useVendorMe(options: { enabled?: boolean } = {}) {
  const http = useHttp();
  return useQuery({
    queryKey: vendorKeys.me(),
    queryFn: ({ signal }) => http.get('/auth/me', { schema: VendorMeResponseSchema, signal }),
    staleTime: 60_000,
    retry: false,
    enabled: options.enabled ?? true,
  });
}

/** `has(key)` over the session's permission keys (false while loading). */
export function useVendorPermissions() {
  const me = useVendorMe();
  const keys = new Set(me.data?.permissions ?? []);
  return { has: (key: string) => keys.has(key), isPending: me.isPending };
}

export function useVendorLogin() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: VendorLoginRequest) => {
      await http.get('/auth/csrf');
      return http.post('/auth/login', { body, schema: VendorLoginResponseSchema });
    },
    meta: { public: true, silent: true },
    onSuccess: () => queryClient.clear(),
  });
}

export function useVerifyMfa() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: MfaVerifyRequest) =>
      http.post('/auth/mfa/verify', { body, schema: VendorSignedInResponseSchema }),
    meta: { public: true, silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vendorKeys.me() }),
  });
}

export function useStartEnrolment() {
  const http = useHttp();
  return useMutation({
    mutationFn: () => http.post('/auth/mfa/setup', { schema: MfaSetupResponseSchema }),
    meta: { public: true, silent: true },
  });
}

export function useFinishEnrolment() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      http.post('/auth/mfa/enable', { body: { code }, schema: VendorMfaEnableResponseSchema }),
    meta: { public: true, silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vendorKeys.me() }),
  });
}

export function useRegenerateRecoveryCodes() {
  const http = useHttp();
  return useMutation({
    mutationFn: (code: string) =>
      http.post('/auth/mfa/recovery-codes', {
        body: { code },
        schema: RecoveryCodesResponseSchema,
      }),
    meta: { silent: true },
  });
}

export function useChangeVendorPassword() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ChangePasswordRequest) => http.post('/auth/password/change', { body }),
    meta: { silent: true },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: vendorKeys.me() }),
  });
}

export function useVendorLogout() {
  const http = useHttp();
  return useMutation({ mutationFn: () => http.post('/auth/logout'), meta: { public: true } });
}
