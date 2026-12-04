// In-app notifications (the bell, 06 `notifications`, P1-10). Created inside the transaction of
// what they are about, written in both languages from an `in_app` message template; each user
// sees and marks only their own.
import {
  AppError,
  type MarkReadRequest,
  type NotificationsResponse,
  type NotificationView,
} from '@nexus/contracts';
import type { TemplateVars } from '@nexus/core-messaging';
import { type Database, notifications, type Transaction, withTenant } from '@nexus/db';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { MessagingService } from '../messaging/messaging-service.js';

export interface NotifyInput {
  userIds: readonly string[];
  template: string;
  vars: TemplateVars;
  link?: string | null;
  entity?: string | null;
  recordId?: string | null;
}

function encodeCursor(at: string, id: string) {
  return Buffer.from(`${at}|${id}`, 'utf8').toString('base64url');
}
function decodeCursor(cursor: string) {
  const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  if (!at || !id || !z.uuid().safeParse(id).success) {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor', {
      details: [{ path: 'query.cursor', code: 'invalid', message: 'Invalid cursor' }],
    });
  }
  return { at, id };
}

export class NotificationService {
  constructor(
    readonly db: Database,
    private readonly messaging: MessagingService,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** For RbacAdminService: tells the requester whether their held change was approved. */
  changeDecisionNotifier() {
    return (
      tenantId: string,
      input: { userId: string; changeId: string; keys: string; by: string } & (
        { approved: true } | { approved: false; reason: string }
      ),
    ) =>
      withTenant({ db: this.db, tenantId }, (tx) =>
        this.notify(tx, tenantId, {
          userIds: [input.userId],
          template: input.approved ? 'core.access_change_approved' : 'core.access_change_rejected',
          vars: input.approved
            ? { keys: input.keys, by: input.by }
            : { keys: input.keys, by: input.by, reason: input.reason },
          link: '/admin/approvals',
          entity: 'core.rbac_change',
          recordId: input.changeId,
        }),
      );
  }

  /** Notifies users in the caller's transaction (title/body from the template, EN + BN). */
  async notify(tx: Transaction, tenantId: string, input: NotifyInput): Promise<void> {
    const userIds = [...new Set(input.userIds)];
    if (!userIds.length) return;
    const en = await this.messaging.compose(tx, input.template, 'in_app', 'en', input.vars);
    const bn = await this.messaging.compose(tx, input.template, 'in_app', 'bn', input.vars);
    await tx.insert(notifications).values(
      userIds.map((userId) => ({
        tenantId,
        userId,
        kind: input.template,
        title: { en: en.subject ?? en.text, bn: bn.subject ?? bn.text },
        body: { en: en.text, bn: bn.text },
        link: input.link ?? null,
        entity: input.entity ?? null,
        recordId: input.recordId ?? null,
        createdAt: this.now(),
      })),
    );
  }

  async list(
    tenantId: string,
    userId: string,
    query: { unread?: boolean | undefined; cursor?: string | undefined; limit: number },
  ): Promise<NotificationsResponse> {
    const cursor = query.cursor ? decodeCursor(query.cursor) : null;
    return withTenant({ db: this.db, tenantId }, async (tx) => {
      const rows = await tx
        .select({ row: notifications, cursorAt: sql<string>`${notifications.createdAt}::text` })
        .from(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            query.unread ? isNull(notifications.readAt) : undefined,
            cursor
              ? sql`(${notifications.createdAt}, ${notifications.id}) < (${cursor.at}::timestamptz, ${cursor.id}::uuid)`
              : undefined,
          ),
        )
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(query.limit + 1);
      const page = rows.slice(0, query.limit);
      const last = page.at(-1);
      return {
        items: page.map(({ row }) => view(row)),
        nextCursor:
          rows.length > query.limit && last ? encodeCursor(last.cursorAt, last.row.id) : null,
        unread: await this.unreadIn(tx, userId),
      };
    });
  }

  async unread(tenantId: string, userId: string): Promise<number> {
    return withTenant({ db: this.db, tenantId }, (tx) => this.unreadIn(tx, userId));
  }

  private async unreadIn(tx: Transaction, userId: string): Promise<number> {
    const [row] = await tx
      .select({ n: count() })
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    return row?.n ?? 0;
  }

  /** Marks the user's own notifications read (others' ids are ignored). Returns the unread count. */
  async markRead(tenantId: string, userId: string, input: MarkReadRequest): Promise<number> {
    return withTenant({ db: this.db, tenantId }, async (tx) => {
      await tx
        .update(notifications)
        .set({ readAt: this.now() })
        .where(
          and(
            eq(notifications.userId, userId),
            isNull(notifications.readAt),
            'ids' in input ? inArray(notifications.id, input.ids) : undefined,
          ),
        );
      return this.unreadIn(tx, userId);
    });
  }
}

function view(row: typeof notifications.$inferSelect): NotificationView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    link: row.link,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
  };
}
