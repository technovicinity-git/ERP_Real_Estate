// Console data hooks (P3-02/P3-02b/P3-04): TanStack Query over control-api. Components use these,
// never the HTTP client (AGENTS §2). Keys come from `cpKeys`; mutations refresh what they change.
import { useHttp } from '@nexus/api-client';
import {
  AlertSchema,
  CatalogResponseSchema,
  type ClientInput,
  ClientListResponseSchema,
  ClientResponseSchema,
  InstanceActivityResponseSchema,
  type InstanceInput,
  InstanceListResponseSchema,
  InstanceResponseSchema,
  InstanceSchema,
  IssueLicenseResponseSchema,
  IssueRegistryTokenResponseSchema,
  LicenseListResponseSchema,
  LicenseResponseSchema,
  RegistryTokenListResponseSchema,
  RegistryTokenResponseSchema,
  SelectionImpactResponseSchema,
  type SubscriptionInput,
  SubscriptionListResponseSchema,
  SubscriptionResponseSchema,
} from '@nexus/control-contracts';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

export const cpKeys = {
  all: ['cp'] as const,
  clients: (params: object) => ['cp', 'clients', params] as const,
  client: (id: string) => ['cp', 'client', id] as const,
  instances: (clientId: string) => ['cp', 'client', clientId, 'instances'] as const,
  subscriptions: (clientId: string) => ['cp', 'client', clientId, 'subscriptions'] as const,
  subscription: (id: string) => ['cp', 'subscription', id] as const,
  instance: (id: string) => ['cp', 'instance', id] as const,
  licenses: (instanceId: string) => ['cp', 'instance', instanceId, 'licenses'] as const,
  activity: (instanceId: string) => ['cp', 'instance', instanceId, 'activity'] as const,
  catalog: () => ['cp', 'catalog'] as const,
  alerts: () => ['cp', 'alerts'] as const,
  /** Registry tokens of an instance, or the publisher tokens (`null`). */
  registryTokens: (instanceId: string | null) =>
    ['cp', 'registry-tokens', instanceId ?? 'publisher'] as const,
};

// ------------------------------------------------------------------ clients

export function useClients(params: { page: number; q: string; status?: string | undefined }) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.clients(params),
    queryFn: ({ signal }) =>
      http.get('/clients', {
        query: {
          page: String(params.page),
          pageSize: '25',
          ...(params.q ? { q: params.q } : {}),
          ...(params.status ? { status: params.status } : {}),
        },
        schema: ClientListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

export function useClient(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.client(id),
    queryFn: ({ signal }) =>
      http.get(`/clients/${id}`, { schema: ClientResponseSchema, signal }).then((r) => r.client),
  });
}

export function useSaveClient(id?: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: ClientInput & { version?: number }) =>
      (id
        ? http.patch(`/clients/${id}`, { body: input, schema: ClientResponseSchema })
        : http.post('/clients', { body: input, schema: ClientResponseSchema })
      ).then((r) => r.client),
    onSuccess: (client) => {
      qc.setQueryData(cpKeys.client(client.id), client);
      void qc.invalidateQueries({ queryKey: ['cp', 'clients'] });
    },
  });
}

// ---------------------------------------------------------------- instances

export function useInstances(clientId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.instances(clientId),
    queryFn: ({ signal }) =>
      http
        .get(`/clients/${clientId}/instances`, { schema: InstanceListResponseSchema, signal })
        .then((r) => r.data),
  });
}

export function useCreateInstance(clientId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: InstanceInput) =>
      http
        .post(`/clients/${clientId}/instances`, {
          body: input,
          schema: z.object({ instance: InstanceSchema }),
        })
        .then((r) => r.instance),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cpKeys.instances(clientId) });
      void qc.invalidateQueries({ queryKey: cpKeys.client(clientId) });
    },
  });
}

export function useInstance(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.instance(id),
    queryFn: ({ signal }) =>
      http.get(`/instances/${id}`, { schema: InstanceResponseSchema, signal }),
  });
}

// ------------------------------------------------------------ subscriptions

export function useSubscriptions(clientId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.subscriptions(clientId),
    queryFn: ({ signal }) =>
      http
        .get(`/clients/${clientId}/subscriptions`, {
          schema: SubscriptionListResponseSchema,
          signal,
        })
        .then((r) => r.data),
  });
}

export function useSubscription(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.subscription(id ?? ''),
    queryFn: ({ signal }) =>
      http
        .get(`/subscriptions/${id!}`, { schema: SubscriptionResponseSchema, signal })
        .then((r) => r.subscription),
    enabled: Boolean(id),
  });
}

export function useSaveSubscription(clientId: string, id: string | null) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ input, version }: { input: SubscriptionInput; version?: number }) =>
      (id
        ? http.put(`/subscriptions/${id}`, {
            body: { version, subscription: input },
            schema: SubscriptionResponseSchema,
          })
        : http.post(`/clients/${clientId}/subscriptions`, {
            body: input,
            schema: SubscriptionResponseSchema,
          })
      ).then((r) => r.subscription),
    onSuccess: (sub) => {
      qc.setQueryData(cpKeys.subscription(sub.id), sub);
      void qc.invalidateQueries({ queryKey: cpKeys.subscriptions(clientId) });
    },
  });
}

// ------------------------------------------------------------------ catalog

export function useCatalog() {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.catalog(),
    queryFn: ({ signal }) => http.get('/catalog', { schema: CatalogResponseSchema, signal }),
    staleTime: 5 * 60_000,
  });
}

export function useSetCatalogPrice() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({
      key,
      priceMonthly,
      active,
    }: {
      key: string;
      priceMonthly: string | null;
      active: boolean;
    }) =>
      http.put(`/catalog/${key}`, {
        body: { priceMonthly, active },
        schema: CatalogResponseSchema,
      }),
    onSuccess: (catalog) => qc.setQueryData(cpKeys.catalog(), catalog),
  });
}

/** What disappears when `remove` is deselected (the 04 §3.3 panel). */
export function useRemovalImpact(remove: readonly string[]) {
  const http = useHttp();
  const sorted = [...remove].sort();
  return useQuery({
    queryKey: ['cp', 'impact', sorted],
    queryFn: ({ signal }) =>
      http.post('/catalog/impact', {
        body: { selection: { modules: [], features: [] }, remove: sorted },
        schema: SelectionImpactResponseSchema,
        signal,
      }),
    enabled: sorted.length > 0,
    staleTime: 5 * 60_000,
    meta: { silent: true },
  });
}

// ------------------------------------------------------------------ licenses

export function useLicenses(instanceId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.licenses(instanceId),
    queryFn: ({ signal }) =>
      http
        .get(`/instances/${instanceId}/licenses`, { schema: LicenseListResponseSchema, signal })
        .then((r) => r.data),
  });
}

export function useInstanceActivity(instanceId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.activity(instanceId),
    queryFn: ({ signal }) =>
      http.get(`/instances/${instanceId}/activity`, {
        schema: InstanceActivityResponseSchema,
        signal,
      }),
  });
}

function useLicenseMutation<T>(instanceId: string, fn: (input: T) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: cpKeys.licenses(instanceId) });
      void qc.invalidateQueries({ queryKey: cpKeys.activity(instanceId) });
    },
  });
}

export function useIssueLicense(instanceId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (input: { subscriptionId: string; expiresOn?: string }) =>
      http.post(`/instances/${instanceId}/licenses`, {
        body: input,
        schema: IssueLicenseResponseSchema,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: cpKeys.licenses(instanceId) }),
  });
}

export function useRenewLicense(instanceId: string) {
  const http = useHttp();
  return useLicenseMutation(instanceId, (id: string) =>
    http.post(`/licenses/${id}/renew`, { body: {}, schema: IssueLicenseResponseSchema }),
  );
}

export function useRevokeLicense(instanceId: string) {
  const http = useHttp();
  return useLicenseMutation(instanceId, ({ id, reason }: { id: string; reason: string }) =>
    http.post(`/licenses/${id}/revoke`, { body: { reason }, schema: LicenseResponseSchema }),
  );
}

export function useAllowReactivation(instanceId: string) {
  const http = useHttp();
  return useLicenseMutation(instanceId, (id: string) =>
    http.post(`/licenses/${id}/allow-reactivation`, { schema: LicenseResponseSchema }),
  );
}

// ------------------------------------------------------------------ alerts

export function useAlerts() {
  const http = useHttp();
  return useQuery({
    queryKey: cpKeys.alerts(),
    queryFn: ({ signal }) =>
      http
        .get('/alerts', { schema: z.object({ data: z.array(AlertSchema) }), signal })
        .then((r) => r.data),
  });
}

export function useResolveAlert() {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (id: string) =>
      http.post(`/alerts/${id}/resolve`, { schema: z.object({ alert: AlertSchema }) }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['cp'] }),
  });
}

// ------------------------------------------------------------------ registry access (P9-04)

/** Pull tokens of an instance, or (`null`) the CI publisher tokens. */
export function useRegistryTokens(instanceId: string | null, enabled = true) {
  const http = useHttp();
  return useQuery({
    enabled,
    queryKey: cpKeys.registryTokens(instanceId),
    queryFn: ({ signal }) =>
      http
        .get(instanceId ? `/instances/${instanceId}/registry-tokens` : '/registry-tokens', {
          schema: RegistryTokenListResponseSchema,
          signal,
        })
        .then((r) => r.data),
  });
}

export function useIssueRegistryToken(instanceId: string | null) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (label: string) =>
      http.post(instanceId ? `/instances/${instanceId}/registry-tokens` : '/registry-tokens', {
        body: { label },
        schema: IssueRegistryTokenResponseSchema,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: cpKeys.registryTokens(instanceId) }),
  });
}

export function useRevokeRegistryToken(instanceId: string | null) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      http.post(`/registry-tokens/${id}/revoke`, {
        body: { reason },
        schema: RegistryTokenResponseSchema,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: cpKeys.registryTokens(instanceId) }),
  });
}
