// In-app feedback (P9-13, docs/14 §14). A signed-in office user sends a note — and, if they
// choose, a screenshot — from the account menu; it is stored here (audited, in the tenant) and
// the agent forwards it to vendor support (apps/agent/src/feedback.ts). The client can turn it
// off with the flag `core_admin.feedback`; its admins read what was sent (`core.feedback.read`).
import {
  AppError,
  FEEDBACK_SCREENSHOT_MAX_BYTES,
  type FeedbackItem,
  FeedbackListQuerySchema,
  type FeedbackListResponse,
  type SendFeedbackRequest,
  SendFeedbackRequestSchema,
} from '@nexus/contracts';
import { type Database, defineRepository, feedback, users } from '@nexus/db';
import { RUNTIME_VERSION } from '@nexus/engine';
import { and, count, desc, eq, isNull } from 'drizzle-orm';
import type { Request } from 'express';
import type { z } from 'zod';

import { inTransaction } from '../repo-context.js';

export const FEEDBACK_FLAG = 'core_admin.feedback';

const repo = defineRepository({
  table: feedback,
  entity: 'core.feedback',
  // The audit trail records that a screenshot was sent, not its bytes.
  redactColumns: ['screenshot'],
});

export interface FeedbackServiceDeps {
  db: Database;
  /** Feature flag values in force for a tenant (SettingsService.flags). */
  flags: (tenantId: string) => Promise<Record<string, boolean>>;
}

type Row = typeof feedback.$inferSelect;

type ItemRow = Pick<
  Row,
  | 'id'
  | 'kind'
  | 'message'
  | 'pagePath'
  | 'runtimeVersion'
  | 'createdBy'
  | 'createdAt'
  | 'status'
  | 'sentAt'
> & { hasScreenshot: boolean };

function itemOf(row: ItemRow, name: string | null) {
  return {
    id: row.id,
    kind: row.kind,
    message: row.message,
    page: row.pagePath,
    runtimeVersion: row.runtimeVersion,
    hasScreenshot: row.hasScreenshot,
    user: { id: row.createdBy, name },
    createdAt: row.createdAt.toISOString(),
    status: row.status,
    sentAt: row.sentAt?.toISOString() ?? null,
  } satisfies FeedbackItem;
}

/** The PNG and JPEG signatures: the bytes must be the image the request says they are. */
function isImage(bytes: Buffer, mime: string) {
  if (mime === 'image/png')
    return bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export class FeedbackService {
  constructor(private readonly deps: FeedbackServiceDeps) {}

  async send(req: Request, input: SendFeedbackRequest): Promise<FeedbackItem> {
    const body = SendFeedbackRequestSchema.parse(input);
    const { tenantId, user } = req.ctx;
    if (!tenantId || !user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
    // Portal members never reach this route, and view-as sessions can't write (auth middleware).
    if ((await this.deps.flags(tenantId))[FEEDBACK_FLAG] === false)
      throw new AppError('FORBIDDEN', 'Sending feedback is turned off on this installation');
    let screenshot: Buffer | null = null;
    if (body.screenshot) {
      screenshot = Buffer.from(body.screenshot.data, 'base64');
      if (screenshot.length > FEEDBACK_SCREENSHOT_MAX_BYTES)
        throw new AppError('VALIDATION_FAILED', 'The screenshot is too large');
      if (!isImage(screenshot, body.screenshot.mime))
        throw new AppError('VALIDATION_FAILED', 'The screenshot is not a PNG or JPEG image');
    }
    return inTransaction(req, this.deps.db, {}, async (ctx) => {
      const row = await repo.insert(ctx, {
        kind: body.kind,
        message: body.message,
        pagePath: body.page,
        locale: req.ctx.locale,
        runtimeVersion: RUNTIME_VERSION,
        screenshot,
        screenshotMime: screenshot ? (body.screenshot?.mime ?? null) : null,
      });
      return itemOf({ ...row, hasScreenshot: !!screenshot }, user.username);
    });
  }

  async list(req: Request, query: z.input<typeof FeedbackListQuerySchema>) {
    const q = FeedbackListQuerySchema.parse(query);
    return inTransaction(req, this.deps.db, {}, async (ctx): Promise<FeedbackListResponse> => {
      const live = and(eq(feedback.tenantId, ctx.tenantId), isNull(feedback.deletedAt));
      const [rows, [total]] = await Promise.all([
        ctx.tx
          .select({
            id: feedback.id,
            kind: feedback.kind,
            message: feedback.message,
            pagePath: feedback.pagePath,
            runtimeVersion: feedback.runtimeVersion,
            screenshotMime: feedback.screenshotMime,
            createdBy: feedback.createdBy,
            createdAt: feedback.createdAt,
            status: feedback.status,
            sentAt: feedback.sentAt,
            name: users.fullName,
          })
          .from(feedback)
          .leftJoin(users, eq(users.id, feedback.createdBy))
          .where(live)
          .orderBy(desc(feedback.createdAt), desc(feedback.id))
          .limit(q.pageSize)
          .offset((q.page - 1) * q.pageSize),
        ctx.tx.select({ n: count() }).from(feedback).where(live),
      ]);
      return {
        items: rows.map((r) => itemOf({ ...r, hasScreenshot: r.screenshotMime !== null }, r.name)),
        meta: { page: q.page, pageSize: q.pageSize, total: total?.n ?? 0 },
      };
    });
  }

  async screenshot(req: Request, id: string): Promise<{ mime: string; bytes: Buffer }> {
    return inTransaction(req, this.deps.db, {}, async (ctx) => {
      const [row] = await ctx.tx
        .select({ mime: feedback.screenshotMime, bytes: feedback.screenshot })
        .from(feedback)
        .where(
          and(eq(feedback.id, id), eq(feedback.tenantId, ctx.tenantId), isNull(feedback.deletedAt)),
        );
      if (!row?.mime || !row.bytes) throw new AppError('NOT_FOUND', 'No screenshot');
      return { mime: row.mime, bytes: row.bytes };
    });
  }
}
