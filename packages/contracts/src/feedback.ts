// In-app feedback (P9-13, docs/14 §14): sent from the account menu, kept on the client's server
// and forwarded to vendor support by the agent.
import { z } from 'zod';

export const FEEDBACK_KINDS = ['problem', 'idea', 'question'] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];
export const FEEDBACK_SCREENSHOT_MIMES = ['image/png', 'image/jpeg'] as const;
/** A screenshot's size after decoding: 700 KiB keeps the request under the API's 1 MB body limit (the browser scales it down before sending). */
export const FEEDBACK_SCREENSHOT_MAX_BYTES = 716_800;

/** Base64 of at most FEEDBACK_SCREENSHOT_MAX_BYTES bytes. */
const Base64Image = z
  .string()
  .max(Math.ceil(FEEDBACK_SCREENSHOT_MAX_BYTES / 3) * 4)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Not a valid image');

export const SendFeedbackRequestSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z
    .string()
    .trim()
    .min(3, 'Write at least 3 characters')
    .max(4000, 'Keep it under 4,000 characters'),
  /** The screen it was sent from: a path inside the app, no query string. */
  page: z
    .string()
    .max(300)
    .regex(/^\/[\w\-./[\]]*$/, 'Not a page of the app'),
  screenshot: z.object({ mime: z.enum(FEEDBACK_SCREENSHOT_MIMES), data: Base64Image }).nullish(),
});
export type SendFeedbackRequest = z.input<typeof SendFeedbackRequestSchema>;

export const FeedbackItemSchema = z.object({
  id: z.uuid(),
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string(),
  page: z.string(),
  runtimeVersion: z.string(),
  hasScreenshot: z.boolean(),
  user: z.object({ id: z.uuid().nullable(), name: z.string().nullable() }),
  createdAt: z.iso.datetime({ offset: true }),
  /** `pending` until the agent has handed it to vendor support. */
  status: z.enum(['pending', 'sent']),
  sentAt: z.iso.datetime({ offset: true }).nullable(),
});
export type FeedbackItem = z.infer<typeof FeedbackItemSchema>;

export const FeedbackListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export const FeedbackListResponseSchema = z.object({
  items: z.array(FeedbackItemSchema),
  meta: z.object({ page: z.number().int(), pageSize: z.number().int(), total: z.number().int() }),
});
export type FeedbackListResponse = z.infer<typeof FeedbackListResponseSchema>;

export const SendFeedbackResponseSchema = z.object({ item: FeedbackItemSchema });
