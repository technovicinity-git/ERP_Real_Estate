// Automation actions (docs/03 §9 `Action`, P2-13), run inside the caller's transaction — by
// automations (worker) and by workflow transition `effects` (API). Each action reports a result;
// a failing action fails the run (and rolls back its transaction).
//   set_field / create_record: written through the entity's repository (audit) and announced
//     with `core.record.changed` at depth + 1 (the loop guard counts these);
//   send_sms / send_email: queued through the client's providers (message log, outbox);
//   notify: in-app notification to users from an expression;
//   webhook: an outbox event; the worker POSTs it, HMAC-signed with a secret named by reference;
//   run_hook: a coded action registered by a module.
import { createHash, createHmac } from 'node:crypto';

import { AppError } from '@nexus/contracts';
import { defineEvent, publish } from '@nexus/core-events';
import {
  type Action,
  evaluate,
  exprContext,
  type ExprValue,
  FieldProblems,
  normalizeFieldValue,
  toJsonValue,
} from '@nexus/core-metadata';
import type { RepoContext } from '@nexus/db';
import { z } from 'zod';

import {
  type EntityModel,
  type EntityModels,
  flatValues,
  systemRepo,
  toStorage,
} from '../entity-model.js';
import type { MessagingService } from '../messaging-service.js';
import type { NotificationService } from '../notification-service.js';
import { recordChanged } from '../record-events.js';

export interface ActionContext {
  repo: RepoContext;
  models: EntityModels;
  model: EntityModel;
  /** The record the automation runs for (null for event triggers without a record). */
  recordId: string | null;
  record: Record<string, unknown>;
  /** Automation-caused chain depth of the change that triggered this (loop guard). */
  depth: number;
  settings?: Record<string, unknown>;
  today: string;
  /** Language of messages; Bangla-first clients set it in platform settings. */
  locale?: 'en' | 'bn';
  /** Extra variables (event payloads: `event.*`). */
  extra?: Record<string, unknown>;
}

export interface ActionResult {
  type: Action['type'];
  ok: boolean;
  detail?: string;
}

export type AutomationHook = (input: {
  repo: RepoContext;
  entity: string;
  recordId: string | null;
  record: Record<string, unknown>;
  params: Record<string, unknown>;
}) => Promise<void> | void;

export class AutomationHookRegistry {
  private readonly hooks = new Map<string, AutomationHook>();
  register(key: string, hook: AutomationHook): this {
    if (this.hooks.has(key)) throw new Error(`Automation hook "${key}" registered twice`);
    this.hooks.set(key, hook);
    return this;
  }
  get(key: string): AutomationHook | undefined {
    return this.hooks.get(key);
  }
}

/** Outbox event of a webhook action; the worker delivers it (`webhookHandler`). */
export const webhookRequested = defineEvent(
  'core.webhook.requested',
  z.object({
    url: z.url({ protocol: /^https$/ }),
    secretRef: z.string(),
    payload: z.unknown(),
    automation: z.string().nullable(),
  }),
);

export interface ActionRunnerDeps {
  messaging: MessagingService;
  notifications: NotificationService;
  hooks?: AutomationHookRegistry;
}

const vars = (ctx: ActionContext, record: Record<string, unknown>) =>
  ({
    ...exprContext({
      record,
      parent: null,
      user: null,
      company: { id: ctx.repo.companyId },
      settings: ctx.settings ?? null,
      today: ctx.today,
    } as unknown as Parameters<typeof exprContext>[0]),
    ...(ctx.extra ?? {}),
  }) as ExprValue;

const value = (expr: unknown, ctx: ActionContext, record: Record<string, unknown>) =>
  toJsonValue(evaluate(expr, vars(ctx, record), { trusted: true }));

/** Template variables: the record's values as text (money keeps its scale). */
function templateVars(record: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...record, ...extra })) {
    if (v === null || v === undefined) continue;
    out[k] =
      typeof v === 'string'
        ? v
        : typeof v === 'number' || typeof v === 'boolean'
          ? String(v)
          : JSON.stringify(v);
  }
  return out;
}

export class ActionRunner {
  constructor(private readonly deps: ActionRunnerDeps) {}

  async run(ctx: ActionContext, actions: readonly Action[]): Promise<ActionResult[]> {
    const results: ActionResult[] = [];
    let record = { ...ctx.record };
    for (const action of actions) {
      try {
        const detail = await this.one(ctx, action, record, (next) => (record = next));
        results.push({ type: action.type, ok: true, ...(detail ? { detail } : {}) });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        results.push({ type: action.type, ok: false, detail: message.slice(0, 500) });
        throw new ActionFailedError(results, message);
      }
    }
    return results;
  }

  private async one(
    ctx: ActionContext,
    action: Action,
    record: Record<string, unknown>,
    setRecord: (r: Record<string, unknown>) => void,
  ): Promise<string | void> {
    const sys = systemRepo(ctx.repo);
    switch (action.type) {
      case 'set_field': {
        if (!ctx.recordId) throw new Error('set_field needs a record');
        const field = ctx.model.field(action.field);
        if (!field) throw new Error(`No field "${action.field}"`);
        const problems = new FieldProblems();
        const next = normalizeFieldValue(
          field,
          value(action.value, ctx, record),
          action.field,
          problems,
        );
        if (problems.any) throw new Error(problems.details[0]!.message);
        const current = await ctx.model.repo.getById(sys, ctx.recordId);
        await ctx.model.repo.update(
          sys,
          ctx.recordId,
          current.version,
          toStorage(ctx.model, { [action.field]: next }, true),
        );
        setRecord({ ...record, [action.field]: next });
        await this.announce(ctx, ctx.model, ctx.recordId, 'update', [action.field]);
        return `${action.field} set`;
      }
      case 'create_record': {
        const target = ctx.models.get(action.entity);
        const problems = new FieldProblems();
        const values: Record<string, unknown> = {};
        for (const [key, expr] of Object.entries(action.values)) {
          const field = target.field(key);
          if (!field) throw new Error(`${action.entity} has no field "${key}"`);
          values[key] = normalizeFieldValue(field, value(expr, ctx, record), key, problems);
        }
        if (problems.any) throw new Error(problems.details[0]!.message);
        const row = await target.repo.insert(sys, toStorage(target, values));
        await this.announce(ctx, target, row.id, 'create', Object.keys(values));
        return `created ${row.id}`;
      }
      case 'send_sms':
      case 'send_email': {
        const to = value(action.to, ctx, record);
        if (typeof to !== 'string' || !to.trim()) throw new Error('No recipient');
        const id = await this.deps.messaging.queue(sys, {
          channel: action.type === 'send_sms' ? 'sms' : 'email',
          to,
          template: action.template,
          vars: templateVars(record, ctx.extra),
          locale: ctx.locale ?? 'en',
          entity: ctx.model.key,
          recordId: ctx.recordId,
        });
        return `queued ${id}`;
      }
      case 'notify': {
        const users = value(action.users, ctx, record);
        const ids = (Array.isArray(users) ? users : [users]).filter(
          (u): u is string => typeof u === 'string' && /^[0-9a-f-]{36}$/i.test(u),
        );
        if (!ids.length) return 'nobody to notify';
        await this.deps.notifications.notify(sys.tx, sys.tenantId, {
          userIds: ids,
          template: action.template ?? 'core.automation_notice',
          vars: action.template
            ? templateVars(record, ctx.extra)
            : {
                message_en: action.message?.en ?? '',
                message_bn: action.message?.bn ?? action.message?.en ?? '',
              },
          link: ctx.recordId ? `/e/${ctx.model.key.replace('.', '/')}/${ctx.recordId}` : null,
          entity: ctx.model.key,
          recordId: ctx.recordId,
        });
        return `${ids.length} notified`;
      }
      case 'webhook': {
        const payload = value(action.payload, ctx, record);
        const id = await publish(
          sys,
          webhookRequested,
          { url: action.url, secretRef: action.secretRef, payload, automation: null },
          {
            aggregate: ctx.model.key,
            aggregateId: ctx.recordId ?? ctx.repo.tenantId,
          },
        );
        return `webhook ${id}`;
      }
      case 'run_hook': {
        const hook = this.deps.hooks?.get(action.hook);
        if (!hook)
          throw new AppError('INTERNAL', `Automation hook "${action.hook}" is not registered`);
        await hook({
          repo: ctx.repo,
          entity: ctx.model.key,
          recordId: ctx.recordId,
          record,
          params: action.params ?? {},
        });
        if (ctx.recordId) {
          const fresh = await ctx.model.repo.findById(sys, ctx.recordId);
          if (fresh) setRecord(flatValues(ctx.model, fresh));
        }
        return undefined;
      }
    }
  }

  private async announce(
    ctx: ActionContext,
    model: EntityModel,
    id: string,
    action: 'create' | 'update',
    changed: string[],
  ) {
    await publish(
      systemRepo(ctx.repo),
      recordChanged,
      {
        entity: model.key,
        id,
        action,
        changed,
        depth: ctx.depth + 1,
        userId: null,
        companyId: ctx.repo.companyId,
      },
      { aggregate: model.key, aggregateId: id },
    );
  }
}

export class ActionFailedError extends Error {
  constructor(
    readonly results: ActionResult[],
    message: string,
  ) {
    super(message);
    this.name = 'ActionFailedError';
  }
}

// ------------------------------------------------------------------ webhook delivery

/** `NEXUS_WEBHOOK_SECRET_<REF>` (dots → underscores, upper case). */
export function webhookSecretFromEnv(
  ref: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  return env[`NEXUS_WEBHOOK_SECRET_${ref.replace(/\./g, '_').toUpperCase()}`];
}

/**
 * POSTs a webhook (worker handler, retried by BullMQ on failure): JSON body, `X-Nexus-Event-Id`,
 * `X-Nexus-Timestamp`, `X-Nexus-Signature: sha256=<hmac(secret, timestamp + "." + body)>`.
 */
export function webhookHandler(
  deps: {
    secret?: (ref: string) => string | undefined;
    fetch?: typeof fetch;
    now?: () => Date;
  } = {},
) {
  return async (payload: z.output<typeof webhookRequested.schema>, envelope: { id: string }) => {
    const secret = (deps.secret ?? webhookSecretFromEnv)(payload.secretRef);
    if (!secret) throw new Error(`Webhook secret "${payload.secretRef}" is not configured`);
    const body = JSON.stringify(payload.payload ?? null);
    const timestamp = String(Math.floor((deps.now?.() ?? new Date()).getTime() / 1000));
    const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
    const res = await (deps.fetch ?? fetch)(payload.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-nexus-event-id': envelope.id,
        'x-nexus-timestamp': timestamp,
        'x-nexus-signature': `sha256=${signature}`,
        'x-nexus-body-sha256': createHash('sha256').update(body).digest('hex'),
      },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Webhook answered ${res.status}`);
  };
}
