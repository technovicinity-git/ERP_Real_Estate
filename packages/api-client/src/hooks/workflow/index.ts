// Workflow & approvals (07 §4.4, P2-12): a record's workflow state and transitions, the
// approval inbox, decisions. A transition or decision refreshes the record, its lists and the
// inbox.
import {
  ApprovalsResponseSchema,
  DecideResponseSchema,
  RecordWorkflowResponseSchema,
  TransitionResponseSchema,
} from '@nexus/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { entityKeys } from '../../keys/entity.keys.js';
import { useHttp } from '../../provider.js';
import { entityPath } from '../entity/list-query.js';

export const workflowKeys = {
  all: ['workflow'] as const,
  record: (entity: string, id: string) => [...workflowKeys.all, 'record', entity, id] as const,
  approvals: (status: string) => [...workflowKeys.all, 'approvals', status] as const,
};

/** Rule problems (comment required, wrong state) are shown by the screen. */
const SCREEN_HANDLES = { silent: true } as const;

export function useRecordWorkflow(entity: string, id: string | null) {
  const http = useHttp();
  return useQuery({
    queryKey: workflowKeys.record(entity, id ?? ''),
    queryFn: ({ signal }) =>
      http.get(`${entityPath(entity, id ?? '')}/workflow`, {
        schema: RecordWorkflowResponseSchema,
        signal,
      }),
    enabled: Boolean(id),
  });
}

export function useTransition(entity: string, id: string) {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: (input: { transition: string; comment?: string }) =>
      http.post(`${entityPath(entity, id)}/transition`, {
        body: input,
        schema: TransitionResponseSchema,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workflowKeys.all }),
        queryClient.invalidateQueries({ queryKey: entityKeys.entity(entity) }),
      ]);
    },
  });
}

export function useApprovals(status: 'pending' | 'mine' | 'decided') {
  const http = useHttp();
  return useQuery({
    queryKey: workflowKeys.approvals(status),
    queryFn: ({ signal }) =>
      http.get('/approvals', { query: { status }, schema: ApprovalsResponseSchema, signal }),
  });
}

export function useDecideApproval() {
  const http = useHttp();
  const queryClient = useQueryClient();
  return useMutation({
    meta: SCREEN_HANDLES,
    mutationFn: ({
      id,
      decision,
      comment,
    }: {
      id: string;
      decision: 'approve' | 'reject' | 'cancel';
      comment?: string;
    }) =>
      http.post(`/approvals/${encodeURIComponent(id)}/${decision}`, {
        body: decision === 'cancel' ? {} : { ...(comment ? { comment } : {}) },
        schema: DecideResponseSchema,
      }),
    onSuccess: async ({ request }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: workflowKeys.all }),
        queryClient.invalidateQueries({ queryKey: entityKeys.entity(request.entity) }),
      ]);
    },
  });
}
