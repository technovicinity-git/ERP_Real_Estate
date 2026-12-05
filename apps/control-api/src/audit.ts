// Who acts, and the audit row every Control Plane mutation writes in its transaction (04 §7:
// "full audit of every license action"; AGENTS rule 4).
import { AppError } from '@nexus/contracts';
import type { Request } from 'express';

import { requestMeta } from './auth/http.js';
import type { RequestMeta } from './auth/service.js';
import type { ControlTx } from './db/client.js';
import { auditLog } from './db/schema.js';

export interface Actor {
  userId: string | null;
  meta: RequestMeta;
}

export function actorOf(req: Request): Actor {
  return { userId: req.vendor?.userId ?? null, meta: requestMeta(req) };
}

export async function audit(
  tx: ControlTx,
  actor: Actor,
  entry: {
    action: string;
    entity: string;
    entityId: string;
    before?: Record<string, unknown> | null;
    after?: Record<string, unknown> | null;
  },
  at = new Date(),
): Promise<void> {
  await tx.insert(auditLog).values({
    actorId: actor.userId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ip: actor.meta.ip,
    userAgent: actor.meta.userAgent?.slice(0, 512) ?? null,
    requestId: actor.meta.requestId,
    at,
  });
}

export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

export const stale = (current: number) =>
  new AppError('VERSION_CONFLICT', 'Someone else changed this. Reload and try again.', {
    details: [{ path: 'version', code: 'stale', message: `currentVersion=${current}` }],
  });

/** Only the fields that changed (for audit `before`/`after`). */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>) {
  const b: Record<string, unknown> = {};
  const a: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(after)) {
    if (v === undefined || JSON.stringify(before[k]) === JSON.stringify(v)) continue;
    b[k] = before[k] ?? null;
    a[k] = v;
  }
  return { before: b, after: a };
}

/** Unique-violation → DUPLICATE on `path`. */
export function duplicateOn(error: unknown, path: string, message: string): never {
  let cur: unknown = error;
  for (let i = 0; i < 5 && cur; i++) {
    if ((cur as { code?: string }).code === '23505')
      throw new AppError('DUPLICATE', message, { details: [{ path, code: 'duplicate', message }] });
    cur = (cur as { cause?: unknown }).cause;
  }
  throw error;
}
