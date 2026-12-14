// Feedback forwarding (P9-13): the agent hands one item a call to the control plane, signed
// like every agent POST (X-Agent-Signature over the canonical JSON of this body). The item's
// runtime id makes a repeat harmless.
import { z } from 'zod';

export const ForwardFeedbackRequestSchema = z.object({
  lid: z.string(),
  nonce: z.string(),
  ts: z.iso.datetime(),
  item: z.object({
    id: z.uuid(),
    kind: z.enum(['problem', 'idea', 'question']),
    message: z.string().min(1).max(4000),
    page: z.string().max(300),
    locale: z.enum(['en', 'bn']),
    runtimeVersion: z.string().max(40),
    userName: z.string().max(200),
    username: z.string().max(64).nullable(),
    sentAt: z.iso.datetime({ offset: true }),
    /** Base64 of at most 700 KiB. */
    screenshot: z
      .object({
        mime: z.enum(['image/png', 'image/jpeg']),
        data: z
          .string()
          .max(955_736)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/),
      })
      .nullable(),
  }),
});
export type ForwardFeedbackRequest = z.infer<typeof ForwardFeedbackRequestSchema>;
