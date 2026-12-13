// @nexus/core-workflow — workflow & approval engine (docs/03 §8, P2-12).
// Pure rules (which transitions a record may take, which approval steps apply to it, who may
// approve a step, what a decision does) plus the SLA escalation job. The erp-api service runs
// them in the record's transaction; the worker runs the escalation on a schedule.
import { defineScheduledJob } from '@nexus/core-events';
import {
  condition,
  type I18nText,
  type RuleContext,
  type WorkflowDefinition,
} from '@nexus/core-metadata';
import { type Database, withTenant, workflowHistory, workflowRequests } from '@nexus/db';
import { and, eq, isNull, lt } from 'drizzle-orm';

type Transition = WorkflowDefinition['transitions'][number];
type Step = NonNullable<Transition['approval']>['steps'][number];
export type Approver = Step['approvers'][number];

export interface Decision {
  userId: string;
  decision: 'approved' | 'rejected';
  comment: string | null;
  at: string;
  /** Which approver entry this decision satisfies (rule `all`). */
  approverIndex: number;
  /** Acting for another user (delegation). */
  onBehalfOf?: string | null;
}

/** A step as stored on a request: resolved at submission, decisions appended. */
export interface RequestStep {
  name: I18nText;
  approvers: Approver[];
  rule: 'any' | 'all';
  slaHours: number | null;
  escalateTo: Approver | null;
  escalated: boolean;
  decisions: Decision[];
}

export type WorkflowProblem =
  'unknown_transition' | 'wrong_state' | 'condition_failed' | 'comment_required';

export class WorkflowRuleError extends Error {
  constructor(
    readonly problem: WorkflowProblem,
    message: string,
  ) {
    super(message);
    this.name = 'WorkflowRuleError';
  }
}

/** The record's state (its state field, or the workflow's initial state when empty). */
export function stateOf(wf: WorkflowDefinition, record: Record<string, unknown>): string {
  const value = record[wf.stateField];
  return typeof value === 'string' && wf.states.some((s) => s.key === value) ? value : wf.initial;
}

/** Transitions leaving the record's state whose condition holds (permission checked by caller). */
export function availableTransitions(
  wf: WorkflowDefinition,
  record: Record<string, unknown>,
  ctx: RuleContext,
): Transition[] {
  const state = stateOf(wf, record);
  return wf.transitions.filter(
    (t) => t.from.includes(state) && (!t.condition || condition(t.condition, record, ctx)),
  );
}

/** Checks a requested transition against state, condition and comment rules. */
export function checkTransition(
  wf: WorkflowDefinition,
  key: string,
  record: Record<string, unknown>,
  ctx: RuleContext,
  comment: string | null,
): Transition {
  const t = wf.transitions.find((x) => x.key === key);
  if (!t) throw new WorkflowRuleError('unknown_transition', `No transition "${key}"`);
  const state = stateOf(wf, record);
  if (!t.from.includes(state)) {
    throw new WorkflowRuleError('wrong_state', `"${key}" can't be done in state "${state}"`);
  }
  if (t.condition && !condition(t.condition, record, ctx)) {
    throw new WorkflowRuleError('condition_failed', `The conditions for "${key}" are not met`);
  }
  if (t.requireComment && !comment?.trim()) {
    throw new WorkflowRuleError('comment_required', 'A comment is required');
  }
  return t;
}

/** The approval steps that apply to this record (step conditions resolved now). */
export function applicableSteps(
  t: Transition,
  record: Record<string, unknown>,
  ctx: RuleContext,
): RequestStep[] {
  return (t.approval?.steps ?? [])
    .filter((s) => !s.condition || condition(s.condition, record, ctx))
    .map((s) => ({
      name: s.name,
      approvers: s.approvers,
      rule: s.rule,
      slaHours: s.slaHours ?? null,
      escalateTo: s.escalateTo ?? null,
      escalated: false,
      decisions: [],
    }));
}

export interface ApproverIdentity {
  userId: string;
  /** Holds a permission (own grant or delegated), within the record's scope. */
  can: (permission: string) => boolean;
  /** The requester's / owner's manager, when the organisation knows it. */
  managerOf?: (who: 'requester' | 'owner') => string | null;
}

/** Which approver entries of a step this user satisfies (escalation adds `escalateTo`). */
export function matchingApprovers(
  step: RequestStep,
  me: ApproverIdentity,
  record: Record<string, unknown>,
): number[] {
  const entries =
    step.escalated && step.escalateTo ? [...step.approvers, step.escalateTo] : step.approvers;
  const out: number[] = [];
  entries.forEach((a, i) => {
    const ok =
      a.type === 'permission'
        ? me.can(a.value)
        : a.type === 'user'
          ? a.value === me.userId
          : a.type === 'field'
            ? record[a.value] === me.userId
            : (me.managerOf?.(a.value) ?? null) === me.userId;
    // Index `approvers.length` = the escalation approver.
    if (ok) out.push(i);
  });
  return out;
}

/** Is the step complete? `any`: one approval; `all`: every approver entry approved. */
export function stepComplete(step: RequestStep): boolean {
  const approvals = step.decisions.filter((d) => d.decision === 'approved');
  if (step.rule === 'any') return approvals.length > 0;
  const satisfied = new Set(approvals.map((d) => d.approverIndex));
  // An escalation approver stands in for the whole step.
  if (step.escalated && approvals.some((d) => d.approverIndex >= step.approvers.length))
    return true;
  return step.approvers.every((_, i) => satisfied.has(i));
}

export type DecisionOutcome =
  { status: 'pending'; stepIndex: number } | { status: 'approved' } | { status: 'rejected' };

/**
 * Applies one decision. A rejection ends the request; an approval completes the step when its
 * rule is met and moves to the next step; after the last step the request is approved.
 * The same user can't decide twice in one step.
 */
export function decide(
  steps: RequestStep[],
  stepIndex: number,
  decision: Decision,
): { steps: RequestStep[]; outcome: DecisionOutcome } {
  const next = steps.map((s) => ({ ...s, decisions: [...s.decisions] }));
  const step = next[stepIndex];
  if (!step) throw new Error('No such step');
  if (step.decisions.some((d) => d.userId === decision.userId)) {
    throw new WorkflowRuleError('wrong_state', 'You already decided this step');
  }
  step.decisions.push(decision);
  if (decision.decision === 'rejected') return { steps: next, outcome: { status: 'rejected' } };
  if (!stepComplete(step)) return { steps: next, outcome: { status: 'pending', stepIndex } };
  return stepIndex + 1 < next.length
    ? { steps: next, outcome: { status: 'pending', stepIndex: stepIndex + 1 } }
    : { steps: next, outcome: { status: 'approved' } };
}

/** When the current step is due (its SLA from `from`), or null without an SLA. */
export function dueAt(step: RequestStep | undefined, from: Date): Date | null {
  return step?.slaHours ? new Date(from.getTime() + step.slaHours * 3_600_000) : null;
}

/**
 * SLA escalation (worker job, P2-12): pending requests past their step's deadline whose step
 * names an `escalateTo` get it added as an approver; recorded in the workflow history.
 */
export async function escalateOverdue(
  db: Database,
  tenantId: string,
  now = new Date(),
): Promise<number> {
  return withTenant({ db, tenantId }, async (tx) => {
    const overdue = await tx
      .select()
      .from(workflowRequests)
      .where(
        and(
          eq(workflowRequests.tenantId, tenantId),
          eq(workflowRequests.status, 'pending'),
          lt(workflowRequests.dueAt, now),
          isNull(workflowRequests.escalatedAt),
        ),
      )
      .for('update', { skipLocked: true })
      .limit(500);
    let count = 0;
    for (const r of overdue) {
      const steps = r.steps as RequestStep[];
      const step = steps[r.stepIndex];
      if (!step?.escalateTo) continue;
      steps[r.stepIndex] = { ...step, escalated: true };
      await tx
        .update(workflowRequests)
        .set({ steps, escalatedAt: now, version: r.version + 1 })
        .where(eq(workflowRequests.id, r.id));
      await tx.insert(workflowHistory).values({
        tenantId,
        companyId: r.companyId,
        entity: r.entity,
        recordId: r.recordId,
        workflow: r.workflow,
        transition: r.transition,
        fromState: r.fromState,
        toState: r.toState,
        action: 'escalated',
        requestId: r.id,
        at: now,
      });
      count += 1;
    }
    return count;
  });
}

/** Every 15 minutes: escalate overdue approval steps (Auto/Manual per platform settings). */
export const workflowEscalationJob = defineScheduledJob({
  key: 'workflow.escalate',
  label: { en: 'Escalate overdue approvals', bn: 'মেয়াদোত্তীর্ণ অনুমোদন এস্কেলেট করা' },
  everyMs: 15 * 60 * 1000,
  defaultMode: 'auto',
  run: async ({ db, tenantId }) => ({ escalated: await escalateOverdue(db, tenantId) }),
});
