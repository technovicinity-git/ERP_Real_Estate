// Automation engine (docs/03 §9, P2-13). Runs in the worker:
//   - record triggers: on `core.record.changed` (create/update/delete/transition, optional
//     transition key and fields changed);
//   - schedule triggers: every minute, automations whose cron (Asia/Dhaka) matches run for each
//     record of their entity matching the filter (e.g. installments due today → SMS);
//   - event triggers: any domain event the worker subscribes them to (payload as `event.*`).
// Each run is one transaction per record: condition → actions → an `automation_runs` row.
// Runs are idempotent per (automation, event/minute, record). Loop guard: a change caused by an
// automation carries depth + 1; at depth 3 nothing more runs (recorded as skipped).
import type { Filter } from '@nexus/contracts';
import { defineScheduledJob, type EventEnvelope } from '@nexus/core-events';
import { type Automation, condition } from '@nexus/core-metadata';
import {
  automationRuns,
  companies,
  compileFilter,
  type Database,
  type RepoContext,
  withTenant,
} from '@nexus/db';
import { and, eq, sql } from 'drizzle-orm';

import { type EntityModel, EntityModels, flatValues } from '../entity-model.js';
import type { MetadataStore } from '../metadata-store.js';
import type { RecordChanged } from '../record-events.js';
import { ActionFailedError, type ActionRunner } from './actions.js';
import type { AutomationContextRegistry } from './context.js';
import { cronMatches, dhakaParts } from './cron.js';

export const MAX_AUTOMATION_DEPTH = 3;

export interface AutomationEngineDeps {
  db: Database;
  metadata: MetadataStore;
  runner: ActionRunner;
  /** Values modules add to a run (customer phone, amounts due…; P5-17). */
  context?: AutomationContextRegistry;
  /** Values of module settings (`settings.*` in conditions); default: the package's values. */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  /** Language of automated messages. */
  locale?: (tenantId: string) => Promise<'en' | 'bn'>;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
}

export interface RunSummary {
  automation: string;
  ran: number;
  skipped: number;
  failed: number;
}

export class AutomationEngine {
  private readonly now: () => Date;

  constructor(private readonly deps: AutomationEngineDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private async models(tenantId: string): Promise<EntityModels> {
    const loaded = await this.deps.metadata.get(tenantId);
    return new EntityModels(loaded.metadata, loaded.hash, this.deps.metadata.modules);
  }

  /** Handler for `core.record.changed`. */
  async onRecordChanged(payload: RecordChanged, envelope: EventEnvelope): Promise<RunSummary[]> {
    const models = await this.models(envelope.tenantId);
    const matching = models.metadata.automations.filter((a) => {
      if (!a.enabled || a.trigger.type !== 'record') return false;
      const t = a.trigger;
      if (t.entity !== payload.entity || t.on !== payload.action) return false;
      if (t.transition && t.transition !== payload.transition) return false;
      if (t.fieldsChanged?.length && !t.fieldsChanged.some((f) => payload.changed.includes(f)))
        return false;
      return true;
    });
    const out: RunSummary[] = [];
    for (const automation of matching) {
      const model = models.get(payload.entity);
      out.push(
        await this.runFor(envelope.tenantId, models, model, automation, [payload.id], {
          trigger: 'record',
          eventId: envelope.id,
          depth: payload.depth,
          companyId: payload.companyId,
        }),
      );
    }
    return out;
  }

  /** Schedule triggers due this minute (worker job every minute). */
  async runScheduled(tenantId: string, at: Date = this.now()): Promise<RunSummary[]> {
    const models = await this.models(tenantId);
    const due = models.metadata.automations.filter(
      (a) => a.enabled && a.trigger.type === 'schedule' && cronMatches(a.trigger.cron, at),
    );
    const out: RunSummary[] = [];
    const companyIds = await withTenant({ db: this.deps.db, tenantId }, async (tx) =>
      (
        await tx
          .select({ id: companies.id })
          .from(companies)
          .where(eq(companies.tenantId, tenantId))
      ).map((c) => c.id),
    );
    for (const automation of due) {
      const trigger = automation.trigger as Extract<Automation['trigger'], { type: 'schedule' }>;
      const model = models.get(trigger.entity);
      const ids = await this.matchingIds(
        tenantId,
        model,
        trigger.filter,
        companyIds,
        dhakaParts(at).stamp.slice(0, 10),
      );
      out.push(
        await this.runFor(tenantId, models, model, automation, ids, {
          trigger: 'schedule',
          eventId: `schedule:${dhakaParts(at).stamp}`,
          depth: 0,
          companyId: null,
        }),
      );
    }
    return out;
  }

  /** Event triggers for a domain event (payload available as `event.*`). */
  async onEvent(
    type: string,
    payload: Record<string, unknown>,
    envelope: EventEnvelope,
  ): Promise<RunSummary[]> {
    const models = await this.models(envelope.tenantId);
    const out: RunSummary[] = [];
    for (const automation of models.metadata.automations) {
      if (
        !automation.enabled ||
        automation.trigger.type !== 'event' ||
        automation.trigger.event !== type
      )
        continue;
      out.push(await this.runEventAutomation(envelope, models, automation, payload));
    }
    return out;
  }

  // ---------------------------------------------------------------- internals

  private async matchingIds(
    tenantId: string,
    model: EntityModel,
    filter: Filter,
    companyIds: string[],
    today: string,
  ) {
    return withTenant({ db: this.deps.db, tenantId }, async (tx) => {
      const repo: RepoContext = {
        tx,
        tenantId,
        companyId: null,
        companyIds,
        userId: null,
        allCompanies: true,
      };
      const where = compileFilter(filter, (p) => model.resolve(p), { today });
      const { rows } = await model.repo.list(repo, { where, limit: 1000, noTotal: true });
      return rows.map((r) => r.id);
    });
  }

  private async runFor(
    tenantId: string,
    models: EntityModels,
    model: EntityModel,
    automation: Automation,
    ids: string[],
    run: {
      trigger: 'record' | 'schedule';
      eventId: string;
      depth: number;
      companyId: string | null;
    },
  ): Promise<RunSummary> {
    const summary: RunSummary = { automation: automation.key, ran: 0, skipped: 0, failed: 0 };
    const settings = await this.settingsOf(tenantId, models);
    const locale = (await this.deps.locale?.(tenantId)) ?? 'en';
    for (const id of ids) {
      const result = await withTenant({ db: this.deps.db, tenantId }, async (tx) => {
        // Idempotent: the same event/minute never runs an automation twice for a record.
        const [seen] = await tx
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(
            and(
              eq(automationRuns.automation, automation.key),
              eq(automationRuns.eventId, run.eventId),
              eq(automationRuns.recordId, id),
            ),
          );
        if (seen) return 'duplicate' as const;
        const companyIdsOf = await tx.execute<{ c: string | null }>(
          sql`select ${sql.raw(model.def.scope === 'company' ? '"company_id"' : 'null')} as c from ${sql.identifier(model.def.table)} where "id" = ${id}::uuid`,
        );
        const companyId = companyIdsOf.rows[0]?.c ?? run.companyId;
        const repo: RepoContext = {
          tx,
          tenantId,
          companyId,
          companyIds: companyId ? [companyId] : [],
          userId: null,
        };
        const started = this.now();
        const log = (
          status: 'success' | 'failed' | 'skipped',
          actions: unknown[],
          error: string | null,
        ) =>
          tx.insert(automationRuns).values({
            tenantId,
            automation: automation.key,
            trigger: run.trigger,
            entity: model.key,
            recordId: id,
            status,
            depth: run.depth,
            actions,
            error,
            eventId: run.eventId,
            startedAt: started,
            finishedAt: this.now(),
          });
        if (run.depth >= MAX_AUTOMATION_DEPTH) {
          await log('skipped', [], 'loop_guard: depth limit reached');
          return 'skipped' as const;
        }
        const row = await model.repo.findById(repo, id, { includeDeleted: true });
        if (!row) {
          await log('skipped', [], 'record not found');
          return 'skipped' as const;
        }
        const record = flatValues(model, row);
        const today = dhakaParts(this.now()).stamp.slice(0, 10);
        // Module facts: `facts.*` in conditions/expressions, `{{name}}` in message templates.
        const facts = (await this.deps.context?.values(model.key, repo, id, record)) ?? {};
        const extra = { ...facts, facts };
        if (
          automation.condition !== undefined &&
          !condition(automation.condition, { ...extra, ...record }, { today, settings })
        ) {
          await log('skipped', [], 'condition false');
          return 'skipped' as const;
        }
        // Actions in a savepoint: a failure rolls back their writes, the failed run is still logged.
        try {
          const results = await tx.transaction(async (inner) =>
            this.deps.runner.run(
              {
                repo: { ...repo, tx: inner },
                models,
                model,
                recordId: id,
                record,
                depth: run.depth,
                settings,
                today,
                locale,
                extra,
              },
              automation.actions,
            ),
          );
          await log('success', results, null);
          return 'ran' as const;
        } catch (error) {
          const results = error instanceof ActionFailedError ? error.results : [];
          const message = error instanceof Error ? error.message : String(error);
          await log('failed', results, message.slice(0, 1000));
          this.deps.log?.warn(
            { automation: automation.key, recordId: id, err: message },
            'Automation failed',
          );
          return 'failed' as const;
        }
      });
      if (result === 'ran') summary.ran += 1;
      else if (result === 'failed') summary.failed += 1;
      else summary.skipped += 1;
    }
    return summary;
  }

  private async runEventAutomation(
    envelope: EventEnvelope,
    models: EntityModels,
    automation: Automation,
    payload: Record<string, unknown>,
  ): Promise<RunSummary> {
    const summary: RunSummary = { automation: automation.key, ran: 0, skipped: 0, failed: 0 };
    const settings = await this.settingsOf(envelope.tenantId, models);
    const model = models.find(envelope.aggregate);
    await withTenant({ db: this.deps.db, tenantId: envelope.tenantId }, async (tx) => {
      const [seen] = await tx
        .select({ id: automationRuns.id })
        .from(automationRuns)
        .where(
          and(
            eq(automationRuns.automation, automation.key),
            eq(automationRuns.eventId, envelope.id),
          ),
        );
      if (seen || !model) {
        summary.skipped += 1;
        return;
      }
      const repo: RepoContext = {
        tx,
        tenantId: envelope.tenantId,
        companyId: envelope.companyId,
        companyIds: envelope.companyId ? [envelope.companyId] : [],
        userId: null,
      };
      const today = dhakaParts(this.now()).stamp.slice(0, 10);
      // The event's record (its aggregate) can bring values too, e.g. the payer's phone.
      const provided =
        this.deps.context && envelope.aggregateId
          ? await this.deps.context.values(model.key, repo, envelope.aggregateId, {})
          : {};
      // The event's plain values are message variables too ({{taskName}}); facts win (P5b-13).
      const extra = { ...plainValues(payload), ...provided, facts: provided, event: payload };
      // Messages in the language the event was made in (a receipt taken in Bangla), else the
      // client's.
      const locale =
        payload['locale'] === 'en' || payload['locale'] === 'bn'
          ? payload['locale']
          : ((await this.deps.locale?.(envelope.tenantId)) ?? 'en');
      const status = {
        value: 'success' as 'success' | 'failed' | 'skipped',
        results: [] as unknown[],
        error: null as string | null,
      };
      if (
        automation.condition !== undefined &&
        !condition(automation.condition, extra, { today, settings })
      ) {
        status.value = 'skipped';
        status.error = 'condition false';
      } else {
        try {
          status.results = await tx.transaction((inner) =>
            this.deps.runner.run(
              {
                repo: { ...repo, tx: inner },
                models,
                model,
                // The event's record (its aggregate): notices link to it.
                recordId: envelope.aggregateId ?? null,
                record: {},
                depth: 0,
                settings,
                today,
                locale,
                extra,
              },
              automation.actions,
            ),
          );
        } catch (error) {
          status.value = 'failed';
          status.results = error instanceof ActionFailedError ? error.results : [];
          status.error = error instanceof Error ? error.message.slice(0, 1000) : String(error);
        }
      }
      await tx.insert(automationRuns).values({
        tenantId: envelope.tenantId,
        automation: automation.key,
        trigger: 'event',
        entity: model.key,
        status: status.value,
        actions: status.results,
        error: status.error,
        eventId: envelope.id,
        finishedAt: this.now(),
      });
      if (status.value === 'success') summary.ran += 1;
      else if (status.value === 'failed') summary.failed += 1;
      else summary.skipped += 1;
    });
    return summary;
  }

  private async settingsOf(tenantId: string, models: EntityModels) {
    if (this.deps.settings) return this.deps.settings(tenantId);
    return Object.fromEntries(
      models.metadata.settings.map((s) => [
        s.key,
        models.metadata.settingValues[s.key] ?? s.default,
      ]),
    );
  }
}

/**
 * The schedule-trigger job (every minute, Auto/Manual in platform settings). Minutes the worker
 * missed (late start, a slow run) are caught up, at most the last 10.
 */
export function automationScheduleJob(
  engine: AutomationEngine | null,
  now: () => Date = () => new Date(),
) {
  let last: Date | null = null;
  return defineScheduledJob({
    key: 'automation.schedule',
    label: { en: 'Run scheduled automations', bn: 'নির্ধারিত অটোমেশন চালানো' },
    everyMs: 60_000,
    defaultMode: 'auto',
    run: async ({ tenantId }) => {
      if (!engine) return { skipped: 'engine not loaded here' };
      const end = new Date(Math.floor(now().getTime() / 60_000) * 60_000);
      const start =
        last && end.getTime() - last.getTime() <= 10 * 60_000
          ? new Date(last.getTime() + 60_000)
          : end;
      const runs: RunSummary[] = [];
      for (let t = start.getTime(); t <= end.getTime(); t += 60_000) {
        runs.push(...(await engine.runScheduled(tenantId, new Date(t))));
      }
      last = end;
      return {
        runs: runs.length,
        ran: runs.reduce((n, r) => n + r.ran, 0),
        failed: runs.reduce((n, r) => n + r.failed, 0),
      };
    },
  });
}

/** The string / number / boolean values of an event payload (message variables). */
export function plainValues(payload: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(payload).filter(
      ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
    ),
  );
}
