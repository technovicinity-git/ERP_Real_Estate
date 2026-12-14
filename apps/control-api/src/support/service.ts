// Support inbox (P9-13, docs/14 §14): feedback the users of client installations send from the
// app, forwarded by each installation's agent (signed, one item a call, idempotent by the
// runtime's row id). Vendor support reads it (`cp.support.read`) and marks it read or done
// (`cp.support.write`, audited).
import { AppError } from '@nexus/contracts';
import {
  type SupportFeedbackList,
  SupportFeedbackQuerySchema,
  type SupportFeedbackStatus,
} from '@nexus/control-contracts';
import type { ForwardFeedbackRequest } from '@nexus/licensing';
import { and, count, desc, eq } from 'drizzle-orm';
import type { z } from 'zod';

import { type Actor, audit } from '../audit.js';
import type { ControlDb } from '../db/client.js';
import { clients, instances, supportFeedback } from '../db/schema.js';

export class SupportService {
  constructor(
    private readonly db: ControlDb,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Stores a forwarded item once; a repeat of the same runtime id is a no-op. */
  async receive(instanceId: string, item: ForwardFeedbackRequest['item']): Promise<void> {
    await this.db
      .insert(supportFeedback)
      .values({
        instanceId,
        remoteId: item.id,
        kind: item.kind,
        message: item.message,
        page: item.page,
        locale: item.locale,
        runtimeVersion: item.runtimeVersion,
        userName: item.userName,
        username: item.username,
        screenshot: item.screenshot ? Buffer.from(item.screenshot.data, 'base64') : null,
        screenshotMime: item.screenshot?.mime ?? null,
        sentAt: new Date(item.sentAt),
        receivedAt: this.now(),
      })
      .onConflictDoNothing({ target: [supportFeedback.instanceId, supportFeedback.remoteId] });
  }

  async list(query: z.input<typeof SupportFeedbackQuerySchema>): Promise<SupportFeedbackList> {
    const q = SupportFeedbackQuerySchema.parse(query);
    const where = q.status ? eq(supportFeedback.status, q.status) : undefined;
    const [rows, [total], [unread]] = await Promise.all([
      this.db
        .select({
          id: supportFeedback.id,
          clientId: clients.id,
          clientName: clients.name,
          instanceId: instances.id,
          instanceName: instances.name,
          kind: supportFeedback.kind,
          message: supportFeedback.message,
          page: supportFeedback.page,
          locale: supportFeedback.locale,
          runtimeVersion: supportFeedback.runtimeVersion,
          userName: supportFeedback.userName,
          screenshotMime: supportFeedback.screenshotMime,
          sentAt: supportFeedback.sentAt,
          receivedAt: supportFeedback.receivedAt,
          status: supportFeedback.status,
        })
        .from(supportFeedback)
        .innerJoin(instances, eq(instances.id, supportFeedback.instanceId))
        .innerJoin(clients, eq(clients.id, instances.clientId))
        .where(where)
        .orderBy(desc(supportFeedback.receivedAt), desc(supportFeedback.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize),
      this.db.select({ n: count() }).from(supportFeedback).where(where),
      this.db.select({ n: count() }).from(supportFeedback).where(eq(supportFeedback.status, 'new')),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        client: { id: r.clientId, name: r.clientName },
        instance: { id: r.instanceId, name: r.instanceName },
        kind: r.kind as 'problem' | 'idea' | 'question',
        message: r.message,
        page: r.page,
        locale: r.locale,
        runtimeVersion: r.runtimeVersion,
        userName: r.userName,
        hasScreenshot: r.screenshotMime !== null,
        sentAt: r.sentAt.toISOString(),
        receivedAt: r.receivedAt.toISOString(),
        status: r.status as SupportFeedbackStatus,
      })),
      meta: { page: q.page, pageSize: q.pageSize, total: total?.n ?? 0, unread: unread?.n ?? 0 },
    };
  }

  async screenshot(id: string): Promise<{ mime: string; bytes: Buffer }> {
    const [row] = await this.db
      .select({ mime: supportFeedback.screenshotMime, bytes: supportFeedback.screenshot })
      .from(supportFeedback)
      .where(eq(supportFeedback.id, id));
    if (!row?.mime || !row.bytes) throw new AppError('NOT_FOUND', 'No screenshot');
    return { mime: row.mime, bytes: row.bytes };
  }

  async setStatus(id: string, status: SupportFeedbackStatus, actor: Actor): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: supportFeedback.status })
        .from(supportFeedback)
        .where(eq(supportFeedback.id, id))
        .for('update');
      if (!row) throw new AppError('NOT_FOUND', 'Feedback not found');
      if (row.status === status) return;
      const at = this.now();
      await tx
        .update(supportFeedback)
        .set({ status, statusBy: actor.userId, statusAt: at })
        .where(and(eq(supportFeedback.id, id)));
      await audit(
        tx,
        actor,
        {
          action: 'update',
          entity: 'support_feedback',
          entityId: id,
          before: { status: row.status },
          after: { status },
        },
        at,
      );
    });
  }
}
