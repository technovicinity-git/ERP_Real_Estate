// Member portal (P5b-12): the member's own home, installments (+ ledger), receipts, apartment,
// project progress and account; accepting the invitation; and the office's portal access of a
// member (invite / resend, disable).
import {
  type AcceptInvitationRequest,
  AcceptInvitationResponseSchema,
  PortalAccessSchema,
  PortalAccountSchema,
  PortalApartmentSchema,
  PortalHomeSchema,
  PortalInstallmentsSchema,
  PortalInviteResponseSchema,
  PortalProgressSchema,
  PortalReceiptSchema,
  type UpdatePortalAccountRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';
import { ensureCsrf } from '../auth/index.js';

export const portalKeys = {
  all: ['portal'] as const,
  home: () => ['portal', 'home'] as const,
  installments: () => ['portal', 'installments'] as const,
  receipt: (id: string) => ['portal', 'receipt', id] as const,
  apartment: () => ['portal', 'apartment'] as const,
  progress: () => ['portal', 'progress'] as const,
  account: () => ['portal', 'account'] as const,
  access: (memberId: string) => ['portal', 'access', memberId] as const,
};

const P = '/group-housing/portal';

export function usePortalHome() {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.home(),
    queryFn: ({ signal }) => http.get(`${P}/home`, { schema: PortalHomeSchema, signal }),
  });
}
export function usePortalInstallments() {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.installments(),
    queryFn: ({ signal }) =>
      http.get(`${P}/installments`, { schema: PortalInstallmentsSchema, signal }),
  });
}
export function usePortalReceipt(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.receipt(id),
    queryFn: ({ signal }) =>
      http.get(`${P}/receipts/${id}`, { schema: PortalReceiptSchema, signal }),
  });
}
export function usePortalApartment() {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.apartment(),
    queryFn: ({ signal }) => http.get(`${P}/apartment`, { schema: PortalApartmentSchema, signal }),
  });
}
export function usePortalProgress() {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.progress(),
    queryFn: ({ signal }) => http.get(`${P}/progress`, { schema: PortalProgressSchema, signal }),
  });
}
export function usePortalAccount() {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.account(),
    queryFn: ({ signal }) => http.get(`${P}/account`, { schema: PortalAccountSchema, signal }),
  });
}
export function useUpdatePortalAccount() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdatePortalAccountRequest) =>
      http.patch(`${P}/account`, { body, schema: PortalAccountSchema }),
    onSuccess: (account) => qc.setQueryData(portalKeys.account(), account),
  });
}

/** Sets the first password from the invitation link; returns the username to sign in with. */
export function useAcceptInvitation() {
  const http = useHttp();
  return useMutation({
    mutationFn: async (body: AcceptInvitationRequest) => {
      await ensureCsrf(http);
      return http.post('/auth/invitation/accept', { body, schema: AcceptInvitationResponseSchema });
    },
    meta: { public: true, silent: true },
  });
}

// ---------------------------------------------------------------- office side

export function usePortalAccess(memberId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: portalKeys.access(memberId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/members/${memberId}/portal`, { schema: PortalAccessSchema, signal }),
    enabled: Boolean(memberId),
  });
}
export function useInvitePortal(memberId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post(`/group-housing/members/${memberId}/portal/invite`, {
        body: {},
        schema: PortalInviteResponseSchema,
      }),
    onSuccess: (out) => qc.setQueryData(portalKeys.access(memberId), out.access),
  });
}
export function useDisablePortal(memberId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      http.post(`/group-housing/members/${memberId}/portal/disable`, {
        body: {},
        schema: PortalAccessSchema,
      }),
    onSuccess: (access) => qc.setQueryData(portalKeys.access(memberId), access),
  });
}
