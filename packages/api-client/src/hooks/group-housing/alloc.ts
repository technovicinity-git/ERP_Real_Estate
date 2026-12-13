// Group housing defaults & replacement, lottery & allocation and project closure (P5b-10,
// P5b-11): the defaulters board, the replacement wizard (server settlement preview), approval,
// refunds and the transfer checklist; the inventory check, draws (commit, run, reveal, verify,
// re-draw), the allocation register with handover, and the closure checks.
import {
  AllocationOverviewSchema,
  type ChecklistTickRequest,
  ClosureCheckSchema,
  DefaultersResponseSchema,
  DrawResponseSchema,
  type HandoverRequest,
  InventoryCheckSchema,
  type PaySettlementRefundRequest,
  type ReplacementDecision,
  type ReplacementInput,
  ReplacementPreviewSchema,
  ReplacementResponseSchema,
  VerificationSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useHttp } from '../../provider.js';
import { planKeys } from './plan.js';

export const allocKeys = {
  all: ['group-housing', 'alloc'] as const,
  defaulters: (projectId: string) => ['group-housing', 'alloc', 'defaulters', projectId] as const,
  replacement: (id: string) => ['group-housing', 'alloc', 'replacement', id] as const,
  inventory: (projectId: string) => ['group-housing', 'alloc', 'inventory', projectId] as const,
  overview: (projectId: string) => ['group-housing', 'alloc', 'overview', projectId] as const,
  draw: (id: string) => ['group-housing', 'alloc', 'draw', id] as const,
  closure: (projectId: string) => ['group-housing', 'alloc', 'closure', projectId] as const,
};

type Http = ReturnType<typeof useHttp>;

/** Replacements and allocations move money and installments: refresh funding views too. */
function useAllocMutation<V, R>(run: (http: Http, v: V) => Promise<R>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: allocKeys.all });
      void qc.invalidateQueries({ queryKey: planKeys.all });
    },
  });
}

export function useDefaulters(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.defaulters(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/defaulters`, {
        schema: DefaultersResponseSchema,
        signal,
      }),
  });
}

export function useReplacementPreview(projectId: string) {
  const http = useHttp();
  return useMutation({
    mutationFn: (body: ReplacementInput) =>
      http.post(`/group-housing/projects/${projectId}/replacements/preview`, {
        body,
        schema: ReplacementPreviewSchema,
      }),
  });
}

export function useCreateReplacement(projectId: string) {
  return useAllocMutation((http, body: ReplacementInput) =>
    http
      .post(`/group-housing/projects/${projectId}/replacements`, {
        body,
        schema: ReplacementResponseSchema,
      })
      .then((r) => r.replacement),
  );
}

export function useReplacement(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.replacement(id),
    queryFn: ({ signal }) =>
      http
        .get(`/group-housing/replacements/${id}`, { schema: ReplacementResponseSchema, signal })
        .then((r) => r.replacement),
  });
}

export function useReplacementAction(id: string) {
  return useAllocMutation(
    (http, v: ReplacementDecision & { action: 'submit' | 'approve' | 'reject' | 'cancel' }) => {
      const { action, ...body } = v;
      return http
        .post(`/group-housing/replacements/${id}/${action}`, {
          body,
          schema: ReplacementResponseSchema,
        })
        .then((r) => r.replacement);
    },
  );
}

export function usePaySettlementRefund(id: string) {
  return useAllocMutation((http, body: PaySettlementRefundRequest) =>
    http.post(`/group-housing/replacements/${id}/refunds`, {
      body,
      schema: ReplacementResponseSchema,
    }),
  );
}

export function useTickChecklist(id: string) {
  return useAllocMutation((http, body: ChecklistTickRequest) =>
    http.post(`/group-housing/replacements/${id}/checklist`, {
      body,
      schema: ReplacementResponseSchema,
    }),
  );
}

export function useInventory(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.inventory(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/inventory`, {
        schema: InventoryCheckSchema,
        signal,
      }),
  });
}

export function useAllocation(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.overview(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/allocation`, {
        schema: AllocationOverviewSchema,
        signal,
      }),
  });
}

export function useDraw(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.draw(id ?? ''),
    queryFn: ({ signal }) =>
      http
        .get(`/group-housing/draws/${id}`, { schema: DrawResponseSchema, signal })
        .then((r) => r.draw),
    enabled: Boolean(id),
  });
}

export function usePrepareDraw(projectId: string) {
  return useAllocMutation((http: Http) =>
    http
      .post(`/group-housing/projects/${projectId}/draws`, { body: {}, schema: DrawResponseSchema })
      .then((r) => r.draw),
  );
}

export function useDrawAction(id: string) {
  return useAllocMutation(
    (
      http,
      v:
        | { action: 'commit'; version: number; witnessSeatIds: string[] }
        | { action: 'run'; version: number; pool?: string | null }
        | { action: 'reveal'; version: number }
        | { action: 'redraw'; version: number; reason: string },
    ) => {
      const { action, ...body } = v;
      return http
        .post(`/group-housing/draws/${id}/${action}`, { body, schema: DrawResponseSchema })
        .then((r) => r.draw);
    },
  );
}

export function useVerifyDraw(id: string) {
  const http = useHttp();
  return useMutation({
    mutationFn: (seed?: string) =>
      http.post(`/group-housing/draws/${id}/verify`, {
        body: seed ? { seed } : {},
        schema: VerificationSchema,
      }),
  });
}

export function useHandover() {
  return useAllocMutation((http, v: HandoverRequest & { id: string }) => {
    const { id, ...body } = v;
    return http.post(`/group-housing/allocations/${id}/handover`, {
      body,
      schema: AllocationOverviewSchema,
    });
  });
}

export function useClosure(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: allocKeys.closure(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/closure`, {
        schema: ClosureCheckSchema,
        signal,
      }),
  });
}

export function useClosureAction(projectId: string) {
  return useAllocMutation((http, v: { action: 'sign-off'; note?: string } | { action: 'close' }) =>
    http.post(`/group-housing/projects/${projectId}/closure/${v.action}`, {
      body: v.action === 'close' ? { confirm: true } : { note: v.note ?? null },
      schema: ClosureCheckSchema,
    }),
  );
}
