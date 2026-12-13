// Workflow engine at runtime (docs/03 §8, 07 §4.4, P2-12): transitions of metadata records,
// multi-step approvals, the approval inbox, history and coded service hooks.
//   - A transition needs `wf.<workflow>.<transition>` (with the record's row scope), the record in
//     a `from` state, its condition and (if asked) a comment.
//   - Without approval steps it applies at once: the state field changes, effects run, the
//     service hook runs, history + `core.record.changed` (action `transition`) — one transaction.
//   - With approval steps (only those whose condition holds, e.g. amount > 500,000) it becomes a
//     pending request; approvers decide step by step (`any`/`all`); the requester can't approve
//     their own request; the last approval applies the transition, a rejection ends it.
//   - SLA: each step's deadline is stored; the worker escalates overdue steps (core-workflow).
import { AppError, todayIn } from '@nexus/contracts';
import { can as canKey, type EffectivePermissions } from '@nexus/core-auth';
import { publish } from '@nexus/core-events';
import type { WorkflowDefinition } from '@nexus/core-metadata';
import {
  applicableSteps,
  availableTransitions,
  checkTransition,
  decide,
  dueAt,
  matchingApprovers,
  type RequestStep,
  stateOf,
  WorkflowRuleError,
} from '@nexus/core-workflow';
import { type RepoContext, users, workflowHistory, workflowRequests } from '@nexus/db';
import { and, asc, desc, eq, inArray, ne, sql as sqlTag } from 'drizzle-orm';
import type { Request } from 'express';

import { recordChanged, workflowSubmitted } from '../entities/events.js';
import type { EntityModel } from '../entities/model.js';
import { type EntityService, flatValues, systemRepo, toStorage } from '../entities/service.js';
import { inTransaction } from '../repo-context.js';

type Transition = WorkflowDefinition['transitions'][number];
type RequestRow = typeof workflowRequests.$inferSelect;

export interface TransitionHookContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
  /** The acting user's permission check (amount limits apply), for hooks that need more keys. */
  can?: (
    key: string,
    options?: { amount?: string; record?: Record<string, unknown> },
  ) => Promise<boolean>;
}

/** Coded business actions a transition may name (`serviceHook`), registered by modules. */
export class WorkflowHookRegistry {
  private readonly hooks = new Map<string, (ctx: TransitionHookContext) => Promise<void> | void>();

  register(key: string, hook: (ctx: TransitionHookContext) => Promise<void> | void): this {
    if (this.hooks.has(key)) throw new Error(`Workflow hook "${key}" registered twice`);
    this.hooks.set(key, hook);
    return this;
  }

  keys(): string[] {
    return [...this.hooks.keys()];
  }

  async run(key: string, ctx: TransitionHookContext) {
    const hook = this.hooks.get(key);
    if (!hook) throw new AppError('INTERNAL', `Workflow hook "${key}" is not registered`);
    await hook(ctx);
  }
}

/** Runs a transition's `effects` (automation actions, P2-13) inside the transaction. */
export type EffectRunner = (input: {
  repo: RepoContext;
  model: EntityModel;
  recordId: string;
  record: Record<string, unknown>;
  actions: Transition['effects'];
  depth: number;
}) => Promise<void>;

export interface WorkflowServiceDeps {
  entities: EntityService;
  hooks: WorkflowHookRegistry;
  effects?: EffectRunner;
  now?: () => Date;
}

const ruleError = (e: WorkflowRuleError) =>
  e.problem === 'comment_required'
    ? new AppError('VALIDATION_FAILED', e.message, {
        details: [{ path: 'comment', code: 'required', message: e.message }],
      })
    : new AppError('INVALID_STATE', e.message, {
        details: [{ path: 'transition', code: e.problem, message: e.message }],
      });

export class WorkflowService {
  private readonly now: () => Date;

  constructor(private readonly deps: WorkflowServiceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private async context(req: Request, entityKey: string) {
    const tenantId = req.ctx.tenantId;
    if (!tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const models = await this.deps.entities.models(tenantId);
    const model = models.get(entityKey);
    const wf = model.def.workflow
      ? models.metadata.workflows.find((w) => w.key === model.def.workflow)
      : undefined;
    return { models, model, wf };
  }

  private readKey(model: EntityModel) {
    return model.permissionKeys('read')[0]!;
  }

  /** Expression variables of conditions: today, user, company and the setting values. */
  private async ruleCtx(req: Request) {
    const base = await this.deps.entities.exprBase(req);
    return {
      today: todayIn(),
      user: req.ctx.user ? { id: req.ctx.user.id } : null,
      company: { id: req.ctx.companyId },
      settings: base.settings,
    };
  }

  /** The acting user's permission check, for service hooks (amount limits apply). */
  private hookCan(req: Request): NonNullable<TransitionHookContext['can']> {
    return (key, options) => req.ctx.can(key, options ?? {});
  }

  /** State, the transitions the user may take now, the pending approval, history. */
  async forRecord(req: Request, entityKey: string, id: string) {
    const { model, wf } = await this.context(req, entityKey);
    if (!(await req.ctx.can(this.readKey(model))))
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    const access = await req.ctx.access();
    const ruleCtx = await this.ruleCtx(req);
    return inTransaction(
      req,
      this.deps.entities.db,
      { permission: this.readKey(model) },
      async (repo) => {
        const row = await model.repo.getById(repo, id);
        const record = flatValues(model, row);
        if (!wf)
          return { workflow: null, state: null, transitions: [], pending: null, history: [] };
        const [pending] = await repo.tx
          .select()
          .from(workflowRequests)
          .where(
            and(
              eq(workflowRequests.entity, entityKey),
              eq(workflowRequests.recordId, id),
              eq(workflowRequests.status, 'pending'),
            ),
          );
        const readonly = (await this.deps.entities.models(req.ctx.tenantId!)).isReadonly(entityKey);
        const transitions =
          pending || readonly
            ? []
            : availableTransitions(wf, record, ruleCtx).filter((t) =>
                access
                  ? canKey(access, `wf.${wf.key}.${t.key}`, { ignoreLimits: true }).allowed
                  : false,
              );
        return {
          workflow: { key: wf.key, stateField: wf.stateField, states: wf.states },
          state: stateOf(wf, record),
          transitions: transitions.map((t) => ({
            key: t.key,
            label: t.label,
            to: t.to,
            requireComment: t.requireComment ?? false,
            needsApproval: Boolean(t.approval?.steps.length),
          })),
          pending: pending ? (await this.views(repo, [pending], req, access))[0]! : null,
          history: await this.history(repo, entityKey, id),
        };
      },
    );
  }

  /** Request a transition: applies now, or opens an approval request. */
  async transition(
    req: Request,
    entityKey: string,
    id: string,
    key: string,
    comment: string | null,
  ) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
    const { models, model, wf } = await this.context(req, entityKey);
    if (!wf) throw new AppError('INVALID_STATE', `${entityKey} has no workflow`);
    if (models.isReadonly(entityKey))
      throw new AppError('LICENSE_READONLY', 'This data is read-only');
    const permission = `wf.${wf.key}.${key}`;
    // No grant at all → 403 (not a 404 from the empty row scope); limits are checked below.
    if (!(await req.ctx.can(permission, { ignoreLimits: true }))) {
      throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
    }
    const access = await req.ctx.access();
    const ruleCtx = await this.ruleCtx(req);
    return inTransaction(req, this.deps.entities.db, { permission }, async (repo) => {
      const row = await model.repo.getById(repo, id); // row scope of the transition key
      await repo.tx.execute(sqlLock(model.def.table, id)); // serialize transitions of one record
      const record = flatValues(model, row);
      const amount = typeof record['amount'] === 'string' ? record['amount'] : undefined;
      if (!(await req.ctx.can(permission, { record, ...(amount ? { amount } : {}) }))) {
        throw new AppError('FORBIDDEN', 'You don’t have permission to do this');
      }
      const [open] = await repo.tx
        .select({ id: workflowRequests.id })
        .from(workflowRequests)
        .where(
          and(
            eq(workflowRequests.entity, entityKey),
            eq(workflowRequests.recordId, id),
            eq(workflowRequests.status, 'pending'),
          ),
        );
      if (open) {
        throw new AppError('INVALID_STATE', 'An approval is already pending for this record', {
          details: [{ path: 'transition', code: 'approval_pending', message: open.id }],
        });
      }
      let t: Transition;
      try {
        t = checkTransition(wf, key, record, ruleCtx, comment);
      } catch (e) {
        if (e instanceof WorkflowRuleError) throw ruleError(e);
        throw e;
      }
      const from = stateOf(wf, record);
      const steps = applicableSteps(t, record, ruleCtx);
      if (!steps.length) {
        await this.apply(
          repo,
          model,
          wf,
          t,
          row.id,
          record,
          from,
          comment,
          null,
          this.hookCan(req),
        );
        return { outcome: 'done' as const, state: t.to, request: null };
      }
      const now = this.now();
      const [created] = await repo.tx
        .insert(workflowRequests)
        .values({
          tenantId: repo.tenantId,
          companyId: (row['company_id'] as string | undefined) ?? null,
          entity: entityKey,
          recordId: id,
          workflow: wf.key,
          transition: t.key,
          fromState: from,
          toState: t.to,
          status: 'pending',
          stepIndex: 0,
          steps,
          title: titleOf(model, record),
          amount: amount ?? null,
          requestedBy: repo.userId,
          requestedAt: now,
          comment,
          dueAt: dueAt(steps[0], now),
        })
        .returning();
      await this.log(repo, created!, 'submitted', comment);
      if (t.pendingState) await this.setState(repo, model, wf, row.id, t.pendingState);
      // Automations may tell the approvers (P5-17).
      await publish(
        repo,
        workflowSubmitted,
        {
          requestId: created!.id,
          entity: entityKey,
          recordId: id,
          workflow: wf.key,
          transition: t.key,
          amount: created!.amount ?? null,
          requestedBy: repo.userId,
          companyId: created!.companyId ?? null,
        },
        { aggregate: entityKey, aggregateId: id },
      );
      return {
        outcome: 'pending' as const,
        state: t.pendingState ?? from,
        request: (await this.views(repo, [created!], req, access))[0]!,
      };
    });
  }

  /** The state change itself, with effects and the service hook (same transaction). */
  private async apply(
    repo: RepoContext,
    model: EntityModel,
    wf: WorkflowDefinition,
    t: Transition,
    recordId: string,
    record: Record<string, unknown>,
    from: string,
    comment: string | null,
    request: RequestRow | null,
    can: TransitionHookContext['can'],
  ) {
    const sys = systemRepo(repo);
    const current = await model.repo.getById(sys, recordId);
    // The transition permission was checked: the state field is written by the engine itself.
    await model.repo.update(
      sys,
      recordId,
      current.version,
      toStorage(model, { [wf.stateField]: t.to }, true),
    );
    const after = { ...record, [wf.stateField]: t.to };
    if (t.effects.length && this.deps.effects) {
      await this.deps.effects({
        repo,
        model,
        recordId,
        record: after,
        actions: t.effects,
        depth: 0,
      });
    }
    if (t.serviceHook) {
      await this.deps.hooks.run(t.serviceHook, {
        repo,
        entity: model.key,
        recordId,
        record: after,
        workflow: wf.key,
        transition: t.key,
        comment,
        ...(can ? { can } : {}),
      });
    }
    await repo.tx.insert(workflowHistory).values({
      tenantId: repo.tenantId,
      companyId: (current['company_id'] as string | undefined) ?? null,
      entity: model.key,
      recordId,
      workflow: wf.key,
      transition: t.key,
      fromState: from,
      toState: t.to,
      action: 'transition',
      userId: repo.userId,
      comment,
      requestId: request?.id ?? null,
      at: this.now(),
    });
    await publish(
      repo,
      recordChanged,
      {
        entity: model.key,
        id: recordId,
        action: 'transition',
        changed: [wf.stateField],
        transition: t.key,
        depth: 0,
        userId: repo.userId,
        companyId: repo.companyId,
      },
      { aggregate: model.key, aggregateId: recordId },
    );
  }

  // ---------------------------------------------------------------- approvals

  /** The approval inbox: what waits for me (`pending`), what I asked (`mine`), what I decided. */
  async inbox(req: Request, list: 'pending' | 'mine' | 'decided') {
    const userId = req.ctx.user?.id;
    if (!userId || !req.ctx.tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const access = await req.ctx.access();
    return inTransaction(req, this.deps.entities.db, {}, async (repo) => {
      const base = eq(workflowRequests.tenantId, repo.tenantId);
      const rows =
        list === 'mine'
          ? await repo.tx
              .select()
              .from(workflowRequests)
              .where(and(base, eq(workflowRequests.requestedBy, userId)))
              .orderBy(desc(workflowRequests.requestedAt))
              .limit(200)
          : list === 'pending'
            ? await repo.tx
                .select()
                .from(workflowRequests)
                .where(
                  and(
                    base,
                    eq(workflowRequests.status, 'pending'),
                    ne(workflowRequests.requestedBy, userId),
                  ),
                )
                .orderBy(asc(workflowRequests.dueAt), asc(workflowRequests.requestedAt))
                .limit(500)
            : await repo.tx
                .select()
                .from(workflowRequests)
                .where(and(base, ne(workflowRequests.status, 'pending')))
                .orderBy(desc(workflowRequests.decidedAt))
                .limit(500);
      const views = await this.views(repo, rows, req, access);
      if (list === 'pending') return views.filter((v) => v.canDecide);
      if (list === 'decided')
        return views
          .filter((v) => v.steps.some((s) => s.decisions.some((d) => d.userId === userId)))
          .slice(0, 200);
      return views;
    });
  }

  async decideRequest(
    req: Request,
    requestId: string,
    decision: 'approved' | 'rejected',
    comment: string | null,
  ) {
    if (req.ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
    const userId = req.ctx.user?.id;
    if (!userId || !req.ctx.tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    if (decision === 'rejected' && !comment?.trim()) {
      throw new AppError('VALIDATION_FAILED', 'Say why you reject it', {
        details: [{ path: 'comment', code: 'required', message: 'Required' }],
      });
    }
    const access = await req.ctx.access();
    const models = await this.deps.entities.models(req.ctx.tenantId);
    return inTransaction(req, this.deps.entities.db, {}, async (repo) => {
      const [row] = await repo.tx
        .select()
        .from(workflowRequests)
        .where(eq(workflowRequests.id, requestId))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 'Approval not found');
      if (row.status !== 'pending')
        throw new AppError('INVALID_STATE', 'This approval is already decided');
      if (row.requestedBy === userId) {
        throw new AppError('FORBIDDEN', 'You can’t approve your own request');
      }
      const model = models.get(row.entity);
      const wf = models.metadata.workflows.find((w) => w.key === row.workflow);
      const t = wf?.transitions.find((x) => x.key === row.transition);
      if (!wf || !t)
        throw new AppError('INVALID_STATE', 'The workflow of this approval no longer exists');
      const recordRow = await model.repo.getById(systemRepo(repo), row.recordId);
      const record = flatValues(model, recordRow);
      const steps = row.steps as RequestStep[];
      const step = steps[row.stepIndex]!;
      const matches = matchingApprovers(step, this.identity(access, userId, record), record);
      if (!matches.length) throw new AppError('FORBIDDEN', 'You are not an approver of this step');
      const approverIndex =
        step.rule === 'all'
          ? (matches.find((i) => !step.decisions.some((d) => d.approverIndex === i)) ?? matches[0]!)
          : matches[0]!;
      const now = this.now();
      let result;
      try {
        result = decide(steps, row.stepIndex, {
          userId,
          decision,
          comment,
          at: now.toISOString(),
          approverIndex,
        });
      } catch (e) {
        if (e instanceof WorkflowRuleError) throw ruleError(e);
        throw e;
      }
      const { outcome } = result;
      const next = {
        steps: result.steps,
        version: row.version + 1,
        ...(outcome.status === 'pending'
          ? {
              stepIndex: outcome.stepIndex,
              ...(outcome.stepIndex !== row.stepIndex
                ? { dueAt: dueAt(result.steps[outcome.stepIndex], now), escalatedAt: null }
                : {}),
            }
          : { status: outcome.status, decidedAt: now }),
      };
      const [updated] = await repo.tx
        .update(workflowRequests)
        .set(next)
        .where(eq(workflowRequests.id, row.id))
        .returning();
      await this.log(repo, updated!, decision, comment);
      const state = stateOf(wf, record);
      if (outcome.status === 'rejected' && t.pendingState && state === t.pendingState) {
        await this.setState(repo, model, wf, row.recordId, row.fromState);
      }
      if (outcome.status === 'approved') {
        if (state !== row.fromState && state !== t.pendingState) {
          throw new AppError(
            'INVALID_STATE',
            'The record changed state since the request; ask again',
          );
        }
        // Applied on behalf of the requester; the approver is in the history.
        await this.apply(
          repo,
          model,
          wf,
          t,
          row.recordId,
          record,
          row.fromState,
          row.comment,
          updated!,
          this.hookCan(req),
        );
      }
      return (await this.views(repo, [updated!], req, access))[0]!;
    });
  }

  async cancel(req: Request, requestId: string) {
    const userId = req.ctx.user?.id;
    if (!userId || !req.ctx.tenantId) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    const models = await this.deps.entities.models(req.ctx.tenantId);
    return inTransaction(req, this.deps.entities.db, {}, async (repo) => {
      const [row] = await repo.tx
        .select()
        .from(workflowRequests)
        .where(eq(workflowRequests.id, requestId))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 'Approval not found');
      if (row.requestedBy !== userId)
        throw new AppError('FORBIDDEN', 'Only the requester can cancel it');
      if (row.status !== 'pending')
        throw new AppError('INVALID_STATE', 'This approval is already decided');
      const [updated] = await repo.tx
        .update(workflowRequests)
        .set({ status: 'cancelled', decidedAt: this.now(), version: row.version + 1 })
        .where(eq(workflowRequests.id, row.id))
        .returning();
      await this.log(repo, updated!, 'cancelled', null);
      await this.restorePending(repo, models, row);
      return (await this.views(repo, [updated!], req, await req.ctx.access()))[0]!;
    });
  }

  // ---------------------------------------------------------------- helpers

  /** Writes the state field directly (pending state of an approval; entity hooks don't run). */
  private async setState(
    repo: RepoContext,
    model: EntityModel,
    wf: WorkflowDefinition,
    recordId: string,
    state: string,
  ) {
    const sys = systemRepo(repo);
    const current = await model.repo.getById(sys, recordId);
    await model.repo.update(
      sys,
      recordId,
      current.version,
      toStorage(model, { [wf.stateField]: state }, true),
    );
  }

  /** A cancelled request of a transition with a pending state puts the record back. */
  private async restorePending(
    repo: RepoContext,
    models: Awaited<ReturnType<WorkflowServiceDeps['entities']['models']>>,
    row: RequestRow,
  ) {
    const wf = models.metadata.workflows.find((w) => w.key === row.workflow);
    const t = wf?.transitions.find((x) => x.key === row.transition);
    if (!wf || !t?.pendingState) return;
    const model = models.get(row.entity);
    const record = flatValues(model, await model.repo.getById(systemRepo(repo), row.recordId));
    if (stateOf(wf, record) === t.pendingState)
      await this.setState(repo, model, wf, row.recordId, row.fromState);
  }

  private identity(
    access: EffectivePermissions | null,
    userId: string,
    record: Record<string, unknown>,
  ) {
    const amount = typeof record['amount'] === 'string' ? record['amount'] : undefined;
    return {
      userId,
      // Approval limits apply (e.g. approve up to 500,000): the record's amount is checked.
      can: (key: string) =>
        access ? canKey(access, key, { ...(amount ? { amount } : {}) }).allowed : false,
    };
  }

  private async log(repo: RepoContext, row: RequestRow, action: string, comment: string | null) {
    await repo.tx.insert(workflowHistory).values({
      tenantId: repo.tenantId,
      companyId: row.companyId,
      entity: row.entity,
      recordId: row.recordId,
      workflow: row.workflow,
      transition: row.transition,
      fromState: row.fromState,
      toState: row.toState,
      action,
      userId: repo.userId,
      comment,
      requestId: row.id,
      at: this.now(),
    });
  }

  private async history(repo: RepoContext, entity: string, id: string) {
    const rows = await repo.tx
      .select({
        id: workflowHistory.id,
        action: workflowHistory.action,
        transition: workflowHistory.transition,
        fromState: workflowHistory.fromState,
        toState: workflowHistory.toState,
        userId: workflowHistory.userId,
        userName: users.fullName,
        comment: workflowHistory.comment,
        at: workflowHistory.at,
      })
      .from(workflowHistory)
      .leftJoin(users, eq(users.id, workflowHistory.userId))
      .where(and(eq(workflowHistory.entity, entity), eq(workflowHistory.recordId, id)))
      .orderBy(desc(workflowHistory.at))
      .limit(200);
    return rows.map((r) => ({ ...r, at: r.at.toISOString() }));
  }

  private async views(
    repo: RepoContext,
    rows: RequestRow[],
    req: Request,
    access: EffectivePermissions | null,
  ) {
    if (!rows.length) return [];
    const userId = req.ctx.user?.id ?? '';
    const models = await this.deps.entities.models(repo.tenantId);
    const ids = new Set<string>();
    for (const r of rows) {
      if (r.requestedBy) ids.add(r.requestedBy);
      for (const s of r.steps as RequestStep[]) for (const d of s.decisions) ids.add(d.userId);
    }
    const names = new Map(
      ids.size
        ? (
            await repo.tx
              .select({ id: users.id, name: users.fullName })
              .from(users)
              .where(inArray(users.id, [...ids]))
          ).map((u) => [u.id, u.name])
        : [],
    );
    const out = [];
    for (const r of rows) {
      const model = models.find(r.entity);
      const wf = models.metadata.workflows.find((w) => w.key === r.workflow);
      const t = wf?.transitions.find((x) => x.key === r.transition);
      const steps = r.steps as RequestStep[];
      let canDecide = false;
      if (r.status === 'pending' && model && r.requestedBy !== userId) {
        const step = steps[r.stepIndex];
        if (step && !step.decisions.some((d) => d.userId === userId)) {
          const rec = await model.repo.findById(systemRepo(repo), r.recordId);
          canDecide = rec
            ? matchingApprovers(
                step,
                this.identity(access, userId, flatValues(model, rec)),
                flatValues(model, rec),
              ).length > 0
            : false;
        }
      }
      out.push({
        id: r.id,
        entity: r.entity,
        entityLabel: model?.def.label ?? { en: r.entity },
        recordId: r.recordId,
        title: r.title,
        workflow: r.workflow,
        transition: r.transition,
        transitionLabel: t?.label ?? { en: r.transition },
        fromState: r.fromState,
        toState: r.toState,
        status: r.status,
        stepIndex: r.stepIndex,
        steps: steps.map((s) => ({
          name: s.name,
          rule: s.rule,
          approvers: s.approvers.map((a) => ({ type: a.type, value: a.value })),
          escalated: s.escalated,
          slaHours: s.slaHours,
          decisions: s.decisions.map((d) => ({
            userId: d.userId,
            userName: names.get(d.userId) ?? null,
            decision: d.decision,
            comment: d.comment,
            at: d.at,
          })),
        })),
        amount: r.amount,
        requestedBy: r.requestedBy,
        requesterName: r.requestedBy ? (names.get(r.requestedBy) ?? null) : null,
        requestedAt: r.requestedAt.toISOString(),
        dueAt: r.dueAt?.toISOString() ?? null,
        overdue:
          r.status === 'pending' && r.dueAt !== null && r.dueAt.getTime() < this.now().getTime(),
        comment: r.comment,
        canDecide,
        mine: r.requestedBy === userId,
      });
    }
    return out;
  }
}

function titleOf(model: EntityModel, record: Record<string, unknown>): string | null {
  const v = record[model.def.titleField];
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
}

/** A transaction-scoped advisory lock on (table, record): transitions of one record queue up. */
function sqlLock(table: string, id: string) {
  return sqlTag`select pg_advisory_xact_lock(hashtext(${`${table}:${id}`}))`;
}
