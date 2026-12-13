// Group housing planning, funding and execution (P5b-07 … P5b-09): plan versions with the BOQ
// and budget editor, installment derivation, milestones; the joint account dashboard, deposits,
// collection grid, member ledger and reconciliation; the task board with the funding check,
// expenses and overrun cover. Every money figure comes from the server.
import {
  type AddExpenseRequest,
  CollectionGridSchema,
  type CreatePlanVersionRequest,
  type DecideOverrunRequest,
  DepositOptionsSchema,
  DepositResponseSchema,
  DerivationPreviewSchema,
  type DeriveInstallmentsRequest,
  FundingDashboardSchema,
  FundTaskResultSchema,
  MemberLedgerSchema,
  MilestoneSchema,
  PlanningOverviewSchema,
  type PlanVersionDetail,
  PlanVersionResponseSchema,
  ReconciliationListSchema,
  ReconciliationRunSchema,
  type RecordDepositRequest,
  type RequestOverrunCover,
  type SaveBoqItemRequest,
  type SaveBudgetRequest,
  type SaveMilestoneRequest,
  type SaveTaskRequest,
  TaskBoardSchema,
  TaskDetailSchema,
  type TaskMoveRequest,
  type UpdatePlanVersionRequest,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import { useHttp } from '../../provider.js';

export const planKeys = {
  all: ['group-housing', 'plan'] as const,
  overview: (projectId: string) => ['group-housing', 'plan', 'overview', projectId] as const,
  version: (id: string) => ['group-housing', 'plan', 'version', id] as const,
  funding: (projectId: string) => ['group-housing', 'plan', 'funding', projectId] as const,
  depositOptions: (projectId: string) =>
    ['group-housing', 'plan', 'deposit-options', projectId] as const,
  collection: (projectId: string, year: number) =>
    ['group-housing', 'plan', 'collection', projectId, year] as const,
  ledger: (projectId: string, rosterId: string) =>
    ['group-housing', 'plan', 'ledger', projectId, rosterId] as const,
  reconciliations: (projectId: string) =>
    ['group-housing', 'plan', 'reconciliations', projectId] as const,
  board: (projectId: string) => ['group-housing', 'plan', 'board', projectId] as const,
  task: (id: string) => ['group-housing', 'plan', 'task', id] as const,
};

type Http = ReturnType<typeof useHttp>;

/** Planning, money and tasks depend on each other: any change refreshes all of them. */
function usePlanMutation<V, R>(run: (http: Http, v: V) => Promise<R>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: () => void qc.invalidateQueries({ queryKey: planKeys.all }),
  });
}

// ---------------------------------------------------------------- planning

export function usePlanningOverview(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.overview(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/planning`, {
        schema: PlanningOverviewSchema,
        signal,
      }),
  });
}

export function usePlanVersion(id: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.version(id),
    queryFn: ({ signal }) =>
      http
        .get(`/group-housing/plan-versions/${id}`, { schema: PlanVersionResponseSchema, signal })
        .then((r) => r.plan),
  });
}

export function useCreatePlanVersion(projectId: string) {
  return usePlanMutation((http, body: CreatePlanVersionRequest) =>
    http
      .post(`/group-housing/projects/${projectId}/plan-versions`, {
        body,
        schema: PlanVersionResponseSchema,
      })
      .then((r) => r.plan),
  );
}

/** Plan editor changes answer with the whole version: it replaces the cached one at once. */
function usePlanEdit<V>(id: string, run: (http: Http, v: V) => Promise<PlanVersionDetail>) {
  const http = useHttp();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => run(http, v),
    onSuccess: (plan) => {
      qc.setQueryData(planKeys.version(id), plan);
      void qc.invalidateQueries({ queryKey: ['group-housing', 'plan', 'overview'] });
    },
  });
}
const planOf = (p: Promise<{ plan: PlanVersionDetail }>) => p.then((r) => r.plan);

export function useUpdatePlanVersion(id: string) {
  return usePlanEdit(id, (http, body: UpdatePlanVersionRequest) =>
    planOf(
      http.patch(`/group-housing/plan-versions/${id}`, { body, schema: PlanVersionResponseSchema }),
    ),
  );
}
export function useSaveBoqItem(id: string) {
  return usePlanEdit(id, (http, body: SaveBoqItemRequest) =>
    planOf(
      http.post(`/group-housing/plan-versions/${id}/items`, {
        body,
        schema: PlanVersionResponseSchema,
      }),
    ),
  );
}
export function useDeleteBoqItem(id: string) {
  return usePlanEdit(id, (http, v: { itemId: string; version: number }) =>
    planOf(
      http.post(`/group-housing/plan-versions/${id}/items/${v.itemId}/delete`, {
        body: { version: v.version },
        schema: PlanVersionResponseSchema,
      }),
    ),
  );
}
export function useSaveBudget(id: string) {
  return usePlanEdit(id, (http, body: SaveBudgetRequest) =>
    planOf(
      http.post(`/group-housing/plan-versions/${id}/budget`, {
        body,
        schema: PlanVersionResponseSchema,
      }),
    ),
  );
}
export function useCopyPlanBase(id: string) {
  return usePlanEdit(id, (http: Http) =>
    planOf(
      http.post(`/group-housing/plan-versions/${id}/copy-base`, {
        body: {},
        schema: PlanVersionResponseSchema,
      }),
    ),
  );
}
export function usePlanTransition(id: string) {
  return usePlanEdit(
    id,
    (
      http,
      v: {
        action: 'submit' | 'approve' | 'reject';
        version: number;
        comment?: string;
        changeReason?: string;
      },
    ) =>
      planOf(
        http.post(`/group-housing/plan-versions/${id}/${v.action}`, {
          body:
            v.action === 'submit'
              ? { version: v.version, changeReason: v.changeReason ?? null }
              : { version: v.version, comment: v.comment ?? null },
          schema: PlanVersionResponseSchema,
        }),
      ),
  );
}

export function useDerivationPreview(projectId: string) {
  const http = useHttp();
  return useMutation({
    mutationFn: (body: DeriveInstallmentsRequest) =>
      http.post(`/group-housing/projects/${projectId}/installment-plan/preview`, {
        body,
        schema: DerivationPreviewSchema,
      }),
  });
}
export function useDeriveInstallments(projectId: string) {
  return usePlanMutation((http, body: DeriveInstallmentsRequest) =>
    http.post(`/group-housing/projects/${projectId}/installment-plan`, {
      body,
      schema: PlanningOverviewSchema,
    }),
  );
}

const MilestonesSchema = z.object({ items: z.array(MilestoneSchema) });
export function useSaveMilestone(projectId: string) {
  return usePlanMutation((http, v: SaveMilestoneRequest & { id?: string | null }) =>
    http.post(`/group-housing/projects/${projectId}/milestones${v.id ? `/${v.id}` : ''}`, {
      body: { ...v, id: undefined },
      schema: MilestonesSchema,
    }),
  );
}
export function useDeleteMilestone(projectId: string) {
  return usePlanMutation((http, id: string) =>
    http.post(`/group-housing/projects/${projectId}/milestones/${id}/delete`, {
      body: {},
      schema: MilestonesSchema,
    }),
  );
}

// ---------------------------------------------------------------- funding

export function useFundingDashboard(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.funding(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/funding`, {
        schema: FundingDashboardSchema,
        signal,
      }),
    // The wireframe's auto-refresh while the dashboard is visible.
    refetchInterval: 5 * 60 * 1000,
  });
}

export function useDepositOptions(projectId: string, enabled = true) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.depositOptions(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/deposits/options`, {
        schema: DepositOptionsSchema,
        signal,
      }),
    enabled,
  });
}

export function useRecordDeposit(projectId: string) {
  return usePlanMutation((http, body: RecordDepositRequest) =>
    http
      .post(`/group-housing/projects/${projectId}/deposits`, {
        body,
        schema: DepositResponseSchema,
      })
      .then((r) => r.deposit),
  );
}
export function useCancelDeposit() {
  return usePlanMutation((http, v: { id: string; reason: string }) =>
    http.post(`/group-housing/deposits/${v.id}/cancel`, {
      body: { reason: v.reason },
      schema: DepositResponseSchema,
    }),
  );
}

export function useCollectionGrid(projectId: string, year: number) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.collection(projectId, year),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/collection?year=${year}`, {
        schema: CollectionGridSchema,
        signal,
      }),
  });
}

export function useMemberLedger(projectId: string, rosterId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.ledger(projectId, rosterId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/ledger/${rosterId}`, {
        schema: MemberLedgerSchema,
        signal,
      }),
  });
}

export function useReconciliations(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.reconciliations(projectId),
    queryFn: ({ signal }) =>
      http
        .get(`/group-housing/projects/${projectId}/reconciliations`, {
          schema: ReconciliationListSchema,
          signal,
        })
        .then((r) => r.items),
  });
}
export function useRunReconciliation(projectId: string) {
  return usePlanMutation((http: Http) =>
    http.post(`/group-housing/projects/${projectId}/reconcile`, {
      body: {},
      schema: ReconciliationRunSchema,
    }),
  );
}

// ---------------------------------------------------------------- execution

export function useTaskBoard(projectId: string) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.board(projectId),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/projects/${projectId}/board`, { schema: TaskBoardSchema, signal }),
  });
}
export function useTask(id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: planKeys.task(id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`/group-housing/tasks/${id}`, { schema: TaskDetailSchema, signal }),
    enabled: Boolean(id),
  });
}
export function useSaveTask(projectId: string) {
  return usePlanMutation((http, v: SaveTaskRequest & { id?: string | null }) => {
    const { id, ...body } = v;
    return id
      ? http.patch(`/group-housing/tasks/${id}`, { body, schema: TaskDetailSchema })
      : http.post(`/group-housing/projects/${projectId}/tasks`, { body, schema: TaskDetailSchema });
  });
}
export function useFundTask() {
  return usePlanMutation((http, v: { id: string; version: number }) =>
    http.post(`/group-housing/tasks/${v.id}/fund`, {
      body: { version: v.version },
      schema: FundTaskResultSchema,
    }),
  );
}
export function useMoveTask() {
  return usePlanMutation(
    (
      http,
      v: TaskMoveRequest & { id: string; move: 'start' | 'complete' | 'unfund' | 'cancel' },
    ) => {
      const { id, move, ...body } = v;
      return http.post(`/group-housing/tasks/${id}/${move}`, { body, schema: TaskDetailSchema });
    },
  );
}
export function useAddExpense(taskId: string) {
  return usePlanMutation((http, body: AddExpenseRequest) =>
    http.post(`/group-housing/tasks/${taskId}/expenses`, { body, schema: TaskDetailSchema }),
  );
}
export function useCancelExpense(taskId: string) {
  return usePlanMutation((http, v: { expenseId: string; reason: string }) =>
    http.post(`/group-housing/tasks/${taskId}/expenses/${v.expenseId}/cancel`, {
      body: { reason: v.reason },
      schema: TaskDetailSchema,
    }),
  );
}
export function useRequestCover(taskId: string) {
  return usePlanMutation((http, body: RequestOverrunCover) =>
    http.post(`/group-housing/tasks/${taskId}/overrun`, { body, schema: TaskDetailSchema }),
  );
}
export function useDecideCover() {
  return usePlanMutation(
    (http, v: DecideOverrunRequest & { id: string; decision: 'approve' | 'reject' }) => {
      const { id, decision, ...body } = v;
      return http.post(`/group-housing/overruns/${id}/${decision}`, {
        body,
        schema: TaskDetailSchema,
      });
    },
  );
}
