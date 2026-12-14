// Support inbox (P9-13): feedback forwarded by the client installations' agents.
import { z } from 'zod';

export const SUPPORT_FEEDBACK_STATUSES = ['new', 'read', 'done'] as const;
export type SupportFeedbackStatus = (typeof SUPPORT_FEEDBACK_STATUSES)[number];

export const SupportFeedbackItemSchema = z.object({
  id: z.uuid(),
  client: z.object({ id: z.uuid(), name: z.string() }),
  instance: z.object({ id: z.uuid(), name: z.string() }),
  kind: z.enum(['problem', 'idea', 'question']),
  message: z.string(),
  page: z.string(),
  locale: z.string(),
  runtimeVersion: z.string(),
  userName: z.string(),
  hasScreenshot: z.boolean(),
  sentAt: z.iso.datetime({ offset: true }),
  receivedAt: z.iso.datetime({ offset: true }),
  status: z.enum(SUPPORT_FEEDBACK_STATUSES),
});
export type SupportFeedbackItem = z.infer<typeof SupportFeedbackItemSchema>;

export const SupportFeedbackQuerySchema = z.object({
  status: z.enum(SUPPORT_FEEDBACK_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const SupportFeedbackListSchema = z.object({
  items: z.array(SupportFeedbackItemSchema),
  meta: z.object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    /** Not yet read, whatever the filter (the menu badge). */
    unread: z.number().int(),
  }),
});
export type SupportFeedbackList = z.infer<typeof SupportFeedbackListSchema>;

export const UpdateSupportFeedbackSchema = z.object({ status: z.enum(SUPPORT_FEEDBACK_STATUSES) });
