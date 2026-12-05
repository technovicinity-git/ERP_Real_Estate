// Workflow & approvals API contracts (docs/07 §4.4, 03 §8, P2-12).
import { z } from 'zod';

const I18n = z.object({ en: z.string(), bn: z.string().optional() });

export const WorkflowStateViewSchema = z.object({
  key: z.string(),
  label: I18n,
  color: z.string(),
  editable: z.boolean(),
  final: z.boolean().optional(),
});

export const ApprovalStepViewSchema = z.object({
  name: I18n,
  rule: z.enum(['any', 'all']),
  approvers: z.array(z.object({ type: z.string(), value: z.string() })),
  escalated: z.boolean(),
  slaHours: z.number().nullable(),
  decisions: z.array(
    z.object({
      userId: z.string(),
      userName: z.string().nullable(),
      decision: z.enum(['approved', 'rejected']),
      comment: z.string().nullable(),
      at: z.string(),
    }),
  ),
});

export const ApprovalRequestViewSchema = z.object({
  id: z.uuid(),
  entity: z.string(),
  entityLabel: I18n,
  recordId: z.uuid(),
  title: z.string().nullable(),
  workflow: z.string(),
  transition: z.string(),
  transitionLabel: I18n,
  fromState: z.string(),
  toState: z.string(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
  stepIndex: z.number().int(),
  steps: z.array(ApprovalStepViewSchema),
  amount: z.string().nullable(),
  requestedBy: z.uuid().nullable(),
  requesterName: z.string().nullable(),
  requestedAt: z.string(),
  dueAt: z.string().nullable(),
  /** Pending past its step's deadline (server clock). */
  overdue: z.boolean(),
  comment: z.string().nullable(),
  /** The signed-in user may approve/reject the current step. */
  canDecide: z.boolean(),
  /** The signed-in user asked for it (may cancel). */
  mine: z.boolean(),
});
export type ApprovalRequestView = z.infer<typeof ApprovalRequestViewSchema>;

export const WorkflowHistoryEntrySchema = z.object({
  id: z.uuid(),
  action: z.string(),
  transition: z.string().nullable(),
  fromState: z.string().nullable(),
  toState: z.string().nullable(),
  userId: z.uuid().nullable(),
  userName: z.string().nullable(),
  comment: z.string().nullable(),
  at: z.string(),
});
export type WorkflowHistoryEntry = z.infer<typeof WorkflowHistoryEntrySchema>;

export const RecordWorkflowResponseSchema = z.object({
  workflow: z
    .object({ key: z.string(), stateField: z.string(), states: z.array(WorkflowStateViewSchema) })
    .nullable(),
  state: z.string().nullable(),
  transitions: z.array(
    z.object({
      key: z.string(),
      label: I18n,
      to: z.string(),
      requireComment: z.boolean(),
      needsApproval: z.boolean(),
    }),
  ),
  pending: ApprovalRequestViewSchema.nullable(),
  history: z.array(WorkflowHistoryEntrySchema),
});
export type RecordWorkflowResponse = z.infer<typeof RecordWorkflowResponseSchema>;

export const TransitionRequestSchema = z.object({
  transition: z.string().regex(/^[a-z][a-z0-9_]*$/),
  comment: z.string().trim().max(2000).optional(),
});

export const TransitionResponseSchema = z.object({
  /** `done`: the state changed; `pending`: waiting for approval. */
  outcome: z.enum(['done', 'pending']),
  state: z.string(),
  request: ApprovalRequestViewSchema.nullable(),
});
export type TransitionResponse = z.infer<typeof TransitionResponseSchema>;

export const APPROVAL_LISTS = ['pending', 'mine', 'decided'] as const;
export const ApprovalsQuerySchema = z.object({ status: z.enum(APPROVAL_LISTS).default('pending') });
export const ApprovalsResponseSchema = z.object({ items: z.array(ApprovalRequestViewSchema) });
export type ApprovalsResponse = z.infer<typeof ApprovalsResponseSchema>;

export const DecideRequestSchema = z.object({ comment: z.string().trim().max(2000).optional() });
export const DecideResponseSchema = z.object({ request: ApprovalRequestViewSchema });
