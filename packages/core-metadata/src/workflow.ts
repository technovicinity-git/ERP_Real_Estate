// Workflows and approvals (docs/03 §8, P2-01). Transition permission is implicit:
// `wf.<workflow key>.<transition key>` (09 §2.1). Checks: states and transitions are unique,
// `initial` and every from/to are declared states, every state is reachable from `initial`, a
// final state has no way out.
import { z } from 'zod';

import { ActionSchema } from './action.js';
import { ExprSchema } from './expr.js';
import { I18nTextSchema } from './i18n-text.js';
import {
  CodeRefSchema,
  ColorSchema,
  EntityKeySchema,
  FieldKeySchema,
  ObjectKeySchema,
  uniqueBy,
} from './keys.js';
import { PermissionKeySchema } from './permissions.js';

const LocalKey = z.string().regex(/^[a-z][a-z0-9_]*$/);

/** Who approves: any holder of a permission (within record scope), a user, a user field, or the requester's manager. */
export const ApproverSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('permission'), value: PermissionKeySchema }),
  z.strictObject({ type: z.literal('user'), value: z.uuid() }),
  z.strictObject({ type: z.literal('field'), value: FieldKeySchema }),
  z.strictObject({ type: z.literal('manager_of'), value: z.enum(['requester', 'owner']) }),
]);

export const ApprovalStepSchema = z
  .object({
    name: I18nTextSchema,
    approvers: z.array(ApproverSchema).min(1).max(10),
    rule: z.enum(['any', 'all']),
    /** Step applies only when true (e.g. amount > 500000). */
    condition: ExprSchema.optional(),
    slaHours: z
      .number()
      .int()
      .min(1)
      .max(24 * 60)
      .optional(),
    escalateTo: ApproverSchema.optional(),
  })
  .refine((s) => !s.escalateTo || s.slaHours !== undefined, {
    path: ['escalateTo'],
    message: 'Escalation needs slaHours',
  });

export const WorkflowStateSchema = z.object({
  key: LocalKey,
  label: I18nTextSchema,
  color: ColorSchema,
  /** The record can be edited in this state. */
  editable: z.boolean(),
  final: z.boolean().optional(),
});

export const TransitionSchema = z.object({
  key: LocalKey,
  from: z.array(LocalKey).min(1),
  to: LocalKey,
  label: I18nTextSchema,
  condition: ExprSchema.optional(),
  requireComment: z.boolean().optional(),
  approval: z.object({ steps: z.array(ApprovalStepSchema).min(1).max(10) }).optional(),
  effects: z.array(ActionSchema).max(20).default([]),
  /** Coded business action registered by a module (`real_estate.booking.confirm`). */
  serviceHook: CodeRefSchema.optional(),
  /**
   * While the approval is pending the record shows this state (`pending_approval`); approval
   * applies the transition from it, rejection or cancellation restores the `from` state.
   */
  pendingState: LocalKey.optional(),
});

export const WorkflowDefinitionSchema = z
  .object({
    key: ObjectKeySchema,
    entity: EntityKeySchema,
    stateField: FieldKeySchema,
    states: z.array(WorkflowStateSchema).min(2).max(50),
    initial: LocalKey,
    transitions: z.array(TransitionSchema).min(1).max(100),
  })
  .superRefine((wf, ctx) => {
    uniqueBy(wf.states, (s) => s.key, ctx, ['states'], 'state');
    uniqueBy(wf.transitions, (t) => t.key, ctx, ['transitions'], 'transition');
    const states = new Map(wf.states.map((s) => [s.key, s]));
    if (!states.has(wf.initial)) {
      ctx.addIssue({ code: 'custom', path: ['initial'], message: `No state "${wf.initial}"` });
      return;
    }
    wf.transitions.forEach((t, i) => {
      t.from.forEach((f, j) => {
        if (!states.has(f))
          ctx.addIssue({
            code: 'custom',
            path: ['transitions', i, 'from', j],
            message: `No state "${f}"`,
          });
        else if (states.get(f)!.final) {
          ctx.addIssue({
            code: 'custom',
            path: ['transitions', i, 'from', j],
            message: `"${f}" is final: nothing leaves it`,
          });
        }
      });
      if (!states.has(t.to))
        ctx.addIssue({
          code: 'custom',
          path: ['transitions', i, 'to'],
          message: `No state "${t.to}"`,
        });
      if (t.pendingState !== undefined) {
        const p = states.get(t.pendingState);
        const message = !p
          ? `No state "${t.pendingState}"`
          : p.final
            ? `"${t.pendingState}" is final: it can't wait for an approval`
            : !t.approval
              ? 'A pending state needs approval steps'
              : null;
        if (message)
          ctx.addIssue({ code: 'custom', path: ['transitions', i, 'pendingState'], message });
      }
    });
    // Reachability from the initial state.
    const reached = new Set([wf.initial]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const t of wf.transitions) {
        if (!t.from.some((f) => reached.has(f))) continue;
        for (const s of [t.to, t.pendingState]) {
          if (s !== undefined && !reached.has(s)) {
            reached.add(s);
            grew = true;
          }
        }
      }
    }
    wf.states.forEach((s, i) => {
      if (!reached.has(s.key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['states', i],
          message: `State "${s.key}" cannot be reached from "${wf.initial}"`,
        });
      }
    });
  });
export type WorkflowDefinition = z.infer<typeof WorkflowDefinitionSchema>;
export type WorkflowDefinitionInput = z.input<typeof WorkflowDefinitionSchema>;

/** The implicit permission of a transition (09 §2.1). */
export const transitionPermission = (workflowKey: string, transitionKey: string) =>
  `wf.${workflowKey}.${transitionKey}`;
