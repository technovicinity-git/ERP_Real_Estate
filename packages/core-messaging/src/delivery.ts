// Delivering a logged message (P1-10) — used by the worker (queued messages, retried) and by
// erp-api (password reset and test sends, at once). The message row is the source of truth:
//   1. claim it (`queued|sending` → `sending`, attempts + 1) in a short transaction;
//   2. send through the client's enabled providers in priority order (failover), outside any
//      transaction — a gateway can take seconds;
//   3. record the outcome: `sent` (provider, its reference), or back to `queued` with the error
//      (the worker retries with backoff) until MAX_DELIVERY_ATTEMPTS, then `failed`.
// A row already `sent` or `failed` is left alone, so a repeated job is harmless.
import { defineEvent } from '@nexus/core-events';
import {
  type Database,
  integrationProviders,
  messageLog,
  type Transaction,
  withTenant,
} from '@nexus/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { OutgoingMessage, ProviderAdapter } from './adapter.js';
import { type AdapterDeps, createAdapter, deliverWithFailover } from './providers.js';
import type { IntegrationSecretBox } from './secrets.js';

/** Published (outbox) when a message is queued; the worker's `core.deliver_message` sends it. */
export const messageQueued = defineEvent('core.message.queued', z.object({ messageId: z.uuid() }));

export const DELIVER_HANDLER_KEY = 'core.deliver_message';
export const MAX_DELIVERY_ATTEMPTS = 3;

export interface DeliveryDeps {
  secrets: IntegrationSecretBox;
  /** E-mail when the client has no enabled e-mail provider: the server's SMTP (env). */
  emailFallback?: ProviderAdapter | null;
  adapters?: AdapterDeps;
  now?: () => Date;
  /** Reads an attachment's bytes (file storage); without it attachments can't be sent. */
  loadFile?: (fileId: string) => Promise<Buffer>;
}

export const FALLBACK_PROVIDER_ID = 'server-smtp';

/** The client's enabled providers for a channel as adapters, in failover order. */
export async function loadAdapters(
  tx: Transaction,
  tenantId: string,
  channel: 'email' | 'sms',
  deps: DeliveryDeps,
  onlyId?: string,
): Promise<{ id: string; adapter: ProviderAdapter }[]> {
  const rows = await tx
    .select()
    .from(integrationProviders)
    .where(
      and(
        eq(integrationProviders.channel, channel),
        isNull(integrationProviders.deletedAt),
        onlyId ? eq(integrationProviders.id, onlyId) : eq(integrationProviders.enabled, true),
      ),
    )
    .orderBy(asc(integrationProviders.priority), asc(integrationProviders.createdAt));
  return rows.map((row) => ({
    id: row.id,
    adapter: createAdapter(
      {
        id: row.id,
        kind: row.kind,
        config: row.config,
        secrets: deps.secrets.open(tenantId, row.id, row.secretsEnc),
      },
      deps.adapters,
    ),
  }));
}

export interface DeliveryOutcome {
  status: 'sent' | 'queued' | 'failed' | 'skipped';
  attempts: number;
  error: string | null;
  providerId: string | null;
  providerRef: string | null;
  /** The last provider answer (status, snippet) — for test sends. */
  last: { status: number | null; response: string | null; durationMs: number } | null;
}

/**
 * Delivers one logged message. `final` makes a failure final at once (no retry) — for sends the
 * caller waits on. Only the providers are tried (`onlyProviderId`: a single one, for tests).
 */
export async function deliverMessage(
  db: Database,
  tenantId: string,
  messageId: string,
  deps: DeliveryDeps,
  options: { final?: boolean; onlyProviderId?: string } = {},
): Promise<DeliveryOutcome> {
  const now = deps.now ?? (() => new Date());
  const claimed = await withTenant({ db, tenantId }, async (tx) => {
    const [row] = await tx
      .update(messageLog)
      .set({ status: 'sending', attempts: sql`${messageLog.attempts} + 1` })
      .where(and(eq(messageLog.id, messageId), inArray(messageLog.status, ['queued', 'sending'])))
      .returning();
    if (!row) return null;
    const providers = await loadAdapters(tx, tenantId, row.channel, deps, options.onlyProviderId);
    return { row, providers };
  });
  if (!claimed) {
    return {
      status: 'skipped',
      attempts: 0,
      error: null,
      providerId: null,
      providerRef: null,
      last: null,
    };
  }
  const { row } = claimed;
  let providers = claimed.providers;
  if (
    !providers.length &&
    row.channel === 'email' &&
    deps.emailFallback &&
    !options.onlyProviderId
  ) {
    providers = [{ id: FALLBACK_PROVIDER_ID, adapter: deps.emailFallback }];
  }

  const message: OutgoingMessage = {
    channel: row.channel,
    to: row.toAddr,
    subject: row.subject,
    text: row.body,
    html: row.html,
    messageId: row.id,
    ...(row.attachments.length && deps.loadFile
      ? {
          attachments: await Promise.all(
            row.attachments.map(async (a) => ({
              name: a.name,
              mime: a.mime,
              content: await deps.loadFile!(a.fileId),
            })),
          ),
        }
      : {}),
  };
  const result = providers.length
    ? await deliverWithFailover(providers, message)
    : { ok: false, providerId: null, providerRef: null, attempts: [], error: 'no_provider' };
  const lastAttempt = result.attempts.at(-1);
  const providerId =
    result.providerId && result.providerId !== FALLBACK_PROVIDER_ID ? result.providerId : null;
  const giveUp =
    options.final || row.attempts >= MAX_DELIVERY_ATTEMPTS || result.error === 'no_provider';
  const status: DeliveryOutcome['status'] = result.ok ? 'sent' : giveUp ? 'failed' : 'queued';
  const error = result.ok ? null : (result.error ?? 'failed').slice(0, 1000);

  await withTenant({ db, tenantId }, (tx) =>
    tx
      .update(messageLog)
      .set({
        status,
        providerId,
        providerRef: result.providerRef,
        error,
        sentAt: result.ok ? now() : null,
        nextAttemptAt:
          status === 'queued' ? new Date(now().getTime() + retryDelayMs(row.attempts)) : null,
      })
      .where(eq(messageLog.id, messageId)),
  );
  return {
    status,
    attempts: row.attempts,
    error,
    providerId,
    providerRef: result.providerRef,
    last: lastAttempt
      ? {
          status: lastAttempt.status ?? null,
          response: lastAttempt.response ?? null,
          durationMs: lastAttempt.durationMs,
        }
      : null,
  };
}

/** Informational (the worker's queue does the waiting): 1 min, 5 min, … */
export function retryDelayMs(attempts: number): number {
  return attempts <= 1 ? 60_000 : 5 * 60_000;
}

/** Thrown by the worker handler so the queue retries the message later. */
export class RetryLaterError extends Error {
  constructor(messageId: string, reason: string | null) {
    super(`Message ${messageId} not delivered yet: ${reason ?? 'unknown'}`);
    this.name = 'RetryLaterError';
  }
}

/** The worker's event handler: deliver; ask the queue to retry while attempts remain. */
export function deliverMessageHandler(db: Database, deps: DeliveryDeps) {
  return async (payload: { messageId: string }, envelope: { tenantId: string }) => {
    const outcome = await deliverMessage(db, envelope.tenantId, payload.messageId, deps);
    if (outcome.status === 'queued') throw new RetryLaterError(payload.messageId, outcome.error);
  };
}
