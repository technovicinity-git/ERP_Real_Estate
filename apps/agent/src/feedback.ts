// Feedback forwarding (P9-13, 14 §14): users send feedback from the account menu; erp-api keeps
// it on the client's server (status `pending`). Each agent run forwards up to `limit` pending
// items to vendor support — one signed call per item, idempotent by the item's id — and marks
// them `sent`. A refused item counts an attempt and is retried on later runs, up to
// MAX_ATTEMPTS; when the control plane can't be reached the batch stops and waits for the
// next run. Read and written with the app role inside the instance tenant (RLS applies).
import { type Database, feedback, users, withTenant } from '@nexus/db';
import type { ForwardFeedbackRequest, RuntimeLicense } from '@nexus/licensing';
import { and, asc, eq, isNull, lt, sql } from 'drizzle-orm';

import { type ControlPlaneClient, ControlPlaneError, newNonce } from './control-plane.js';

export const MAX_ATTEMPTS = 10;

export interface FeedbackDeps {
  client: Pick<ControlPlaneClient, 'forwardFeedback'>;
  license: RuntimeLicense;
  db: Database;
  tenantCode: string;
  limit?: number;
  now?: () => Date;
}

export interface ForwardResult {
  sent: number;
  failed: number;
}

export async function forwardFeedbackOnce(deps: FeedbackDeps): Promise<ForwardResult> {
  const result: ForwardResult = { sent: 0, failed: 0 };
  const lic = deps.license.license;
  if (!lic) return result;
  const now = deps.now ?? (() => new Date());
  const { rows } = await deps.db.execute<{ id: string | null }>(
    sql`select public.instance_tenant_id(${deps.tenantCode}) as id`,
  );
  const tenantId = rows[0]?.id;
  if (!tenantId) return result;
  const scope = { db: deps.db, tenantId };

  const pending = await withTenant(scope, (tx) =>
    tx
      .select({
        id: feedback.id,
        kind: feedback.kind,
        message: feedback.message,
        page: feedback.pagePath,
        locale: feedback.locale,
        runtimeVersion: feedback.runtimeVersion,
        screenshot: feedback.screenshot,
        screenshotMime: feedback.screenshotMime,
        createdAt: feedback.createdAt,
        attempts: feedback.attempts,
        fullName: users.fullName,
        username: users.username,
      })
      .from(feedback)
      .leftJoin(users, eq(users.id, feedback.createdBy))
      .where(
        and(
          eq(feedback.status, 'pending'),
          isNull(feedback.deletedAt),
          lt(feedback.attempts, MAX_ATTEMPTS),
        ),
      )
      .orderBy(asc(feedback.createdAt))
      .limit(deps.limit ?? 10),
  );

  for (const row of pending) {
    const item: ForwardFeedbackRequest['item'] = {
      id: row.id,
      kind: row.kind,
      message: row.message,
      page: row.page,
      locale: row.locale === 'bn' ? 'bn' : 'en',
      runtimeVersion: row.runtimeVersion,
      userName: row.fullName ?? row.username ?? '—',
      username: row.username ?? null,
      sentAt: row.createdAt.toISOString(),
      screenshot:
        row.screenshot && row.screenshotMime
          ? {
              mime: row.screenshotMime as 'image/png' | 'image/jpeg',
              data: row.screenshot.toString('base64'),
            }
          : null,
    };
    try {
      await deps.client.forwardFeedback(lic.instanceId, {
        lid: lic.lid,
        nonce: newNonce(),
        ts: now().toISOString(),
        item,
      });
      await withTenant(scope, (tx) =>
        tx
          .update(feedback)
          .set({ status: 'sent', sentAt: now(), lastError: null })
          .where(eq(feedback.id, row.id)),
      );
      result.sent++;
    } catch (error) {
      if (error instanceof ControlPlaneError && error.status === null) throw error;
      const message = error instanceof Error ? error.message : String(error);
      await withTenant(scope, (tx) =>
        tx
          .update(feedback)
          .set({ attempts: row.attempts + 1, lastError: message.slice(0, 500) })
          .where(eq(feedback.id, row.id)),
      );
      result.failed++;
    }
  }
  return result;
}
