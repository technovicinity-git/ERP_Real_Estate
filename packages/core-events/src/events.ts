// Domain events (docs/02 §3, P1-07): typed definitions and `publish`, which writes the event to
// the outbox IN THE CALLER'S TRANSACTION. The relay only sees committed rows, so an event is
// delivered only if the business change committed — and never for a rolled-back one.
import { AppError } from '@nexus/contracts';
import { outboxEvents, type RepoContext } from '@nexus/db';
import type { z } from 'zod';

/** `real_estate.collection.received`: lower-case dotted segments. */
export const EVENT_TYPE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){2,}$/;

export interface EventDefinition<S extends z.ZodType = z.ZodType> {
  readonly type: string;
  readonly schema: S;
}

export type EventPayload<E extends EventDefinition> = z.output<E['schema']>;

/** What every handler receives with the payload. */
export interface EventEnvelope {
  id: string;
  type: string;
  tenantId: string;
  companyId: string | null;
  aggregate: string;
  aggregateId: string;
  actorId: string | null;
  requestId: string | null;
  occurredAt: string;
}

export function defineEvent<S extends z.ZodType>(type: string, schema: S): EventDefinition<S> {
  if (!EVENT_TYPE.test(type)) {
    throw new Error(`Event type "${type}" must look like <module>.<entity>.<what_happened>`);
  }
  return { type, schema };
}

/**
 * Records `event` for delivery after the caller's transaction commits. The payload is checked
 * against the event's schema now (a bad payload fails the business write, not a handler later).
 * Returns the event id (handlers use it to be idempotent).
 */
export async function publish<E extends EventDefinition>(
  ctx: RepoContext,
  event: E,
  payload: z.input<E['schema']>,
  target: { aggregate: string; aggregateId: string },
): Promise<string> {
  const parsed = event.schema.safeParse(payload);
  if (!parsed.success) {
    throw new AppError('INTERNAL', `Invalid payload for event ${event.type}`, {
      cause: parsed.error,
    });
  }
  const [row] = await ctx.tx
    .insert(outboxEvents)
    .values({
      tenantId: ctx.tenantId,
      companyId: ctx.companyId,
      eventType: event.type,
      aggregate: target.aggregate,
      aggregateId: target.aggregateId,
      payload: parsed.data as Record<string, unknown>,
      actorId: ctx.userId,
      requestId: ctx.meta?.requestId ?? null,
    })
    .returning({ id: outboxEvents.id });
  return row!.id;
}
