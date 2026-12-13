// Agents & commissions (P5-13) and construction progress and budget (P5-14). A commission's stages
// are earned by the server (booking confirmed, sale made, collections); the UI pays earned ones.
// Recording progress can reach milestones, which dates dues: every real-estate query refreshes.
import {
  type AddProgressRequest,
  AddProgressResponseSchema,
  CommissionDetailSchema,
  ConstructionOverviewSchema,
  type PayCommissionRequest,
  type SetBudgetRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';

export const commissionKeys = {
  one: (id: string) => ['real-estate', 'commission', id] as const,
};
export const constructionKeys = {
  one: (projectId: string) => ['real-estate', 'construction', projectId] as const,
};

export function useCommission(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: commissionKeys.one(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/commissions/${id}`, { schema: CommissionDetailSchema, signal }),
    enabled: !!id,
  });
}

/** Pays one earned stage from a cash/bank account (payment voucher). */
export function usePayCommission(id: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: ({ lineId, ...body }: PayCommissionRequest & { lineId: string }) =>
      http.post(`/real-estate/commissions/${id}/lines/${lineId}/pay`, {
        body,
        schema: CommissionDetailSchema,
      }),
    onSuccess: (data) => {
      qc.setQueryData(commissionKeys.one(id), data);
      void qc.invalidateQueries({ queryKey: entityKeys.entity('real_estate.commission') });
    },
  });
}

export function useConstruction(projectId: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: constructionKeys.one(projectId ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/real-estate/projects/${projectId}/construction`, {
        schema: ConstructionOverviewSchema,
        signal,
      }),
    enabled: !!projectId,
  });
}

/** Records progress; the answer lists the milestones it reached. */
export function useAddProgress(projectId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: AddProgressRequest) =>
      http.post(`/real-estate/projects/${projectId}/progress`, {
        body,
        schema: AddProgressResponseSchema,
      }),
    onSuccess: (data) => {
      qc.setQueryData(constructionKeys.one(projectId), data.overview);
      if (data.reached.length) void qc.invalidateQueries({ queryKey: ['real-estate'] });
    },
  });
}

/** Replaces the project's construction budget by cost head. */
export function useSetBudget(projectId: string) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    meta: { silent: true },
    mutationFn: (body: SetBudgetRequest) =>
      http.put(`/real-estate/projects/${projectId}/budget`, {
        body,
        schema: ConstructionOverviewSchema,
      }),
    onSuccess: (data) => qc.setQueryData(constructionKeys.one(projectId), data),
  });
}
