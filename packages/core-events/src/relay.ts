// Outbox relay (docs/02 §3, P1-07): moves committed events from `outbox_events` to the queue.
// Due rows are claimed `FOR UPDATE SKIP LOCKED` (parallel relays never take the same rows),
// handed over as one job per subscribed handler with id `<eventId>--<handlerKey>` (handing over
// twice after a crash is harmless — the queue drops the duplicate), then marked published, all
// in one transaction. A failed hand-off leaves the row unpublished with a backoff.
import { type Database, outboxEvents, withTenant } from '@nexus/db';
import { and, asc, eq, isNull, lte, sql } from 'drizzle-orm';

import type { EventEnvelope } from './events.js';
import type { EventRegistry } from './registry.js';

export interface EventJob {
  /** `<eventId>--<handlerKey>` — unique, so a re-enqueue is a no-op. */
  jobId: string;
  handlerKey: string;
  envelope: EventEnvelope;
  payload: unknown;
}

export type Enqueue = (jobs: EventJob[]) => Promise<void>;

export interface RelayLogger {
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface OutboxRelayOptions {
  db: Database;
  tenantId: string;
  registry: EventRegistry;
  enqueue: Enqueue;
  logger?: RelayLogger;
  batchSize?: number;
  /** After this many failed hand-offs an event is parked (retried only every max backoff). */
  maxAttempts?: number;
  now?: () => Date;
}

const MAX_BACKOFF_MS = 5 * 60_000;

/** 1 s, 2 s, 4 s … capped at 5 min. */
export function relayBackoffMs(attempts: number): number {
  return Math.min(1000 * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_MS);
}

export class OutboxRelay {
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private readonly now: () => Date;

  constructor(private readonly options: OutboxRelayOptions) {
    this.batchSize = options.batchSize ?? 100;
    this.maxAttempts = options.maxAttempts ?? 10;
    this.now = options.now ?? (() => new Date());
  }

  /** One pass: hands over every due event (up to the batch size). */
  async drain(): Promise<{ published: number; failed: number }> {
    const { db, tenantId, registry, enqueue, logger } = this.options;
    let published = 0;
    let failed = 0;
    await withTenant({ db, tenantId }, async (tx) => {
      const now = this.now();
      const rows = await tx
        .select()
        .from(outboxEvents)
        .where(and(isNull(outboxEvents.publishedAt), lte(outboxEvents.nextAttemptAt, now)))
        .orderBy(asc(outboxEvents.id))
        .limit(this.batchSize)
        .for('update', { skipLocked: true });
      for (const row of rows) {
        try {
          const definition = registry.definition(row.eventType);
          const handlers = registry.handlersFor(row.eventType);
          let payload: unknown = row.payload;
          if (definition && handlers.length) {
            const parsed = definition.schema.safeParse(row.payload);
            if (!parsed.success) throw new Error(`Payload no longer matches ${row.eventType}`);
            payload = parsed.data;
          }
          const envelope: EventEnvelope = {
            id: row.id,
            type: row.eventType,
            tenantId: row.tenantId,
            companyId: row.companyId,
            aggregate: row.aggregate,
            aggregateId: row.aggregateId,
            actorId: row.actorId,
            requestId: row.requestId,
            occurredAt: row.createdAt.toISOString(),
          };
          if (handlers.length) {
            await enqueue(
              handlers.map((handlerKey) => ({
                jobId: `${row.id}--${handlerKey}`,
                handlerKey,
                envelope,
                payload,
              })),
            );
          }
          await tx
            .update(outboxEvents)
            .set({ publishedAt: now, lastError: null })
            .where(eq(outboxEvents.id, row.id));
          published += 1;
        } catch (err) {
          failed += 1;
          const attempts = row.attempts + 1;
          const delay = attempts >= this.maxAttempts ? MAX_BACKOFF_MS : relayBackoffMs(attempts);
          await tx
            .update(outboxEvents)
            .set({
              attempts: sql`${outboxEvents.attempts} + 1`,
              lastError: (err instanceof Error ? err.message : String(err)).slice(0, 2000),
              nextAttemptAt: new Date(now.getTime() + delay),
            })
            .where(eq(outboxEvents.id, row.id));
          const detail = { err, eventId: row.id, type: row.eventType, attempts };
          if (attempts >= this.maxAttempts) logger?.error(detail, 'Outbox hand-off failed; parked');
          else logger?.warn(detail, 'Outbox hand-off failed; will retry');
        }
      }
    });
    return { published, failed };
  }
}
