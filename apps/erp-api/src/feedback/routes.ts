// Feedback (P9-13): POST needs only a session (a user's own note, like the bell); reading what
// was sent needs `core.feedback.read`.
import {
  FeedbackListQuerySchema,
  FeedbackListResponseSchema,
  SendFeedbackRequestSchema,
  SendFeedbackResponseSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import { requirePermission } from '../rbac/http.js';
import type { FeedbackService } from './service.js';

export function feedbackRoutes(service: FeedbackService): Router {
  const r = Router();
  const read = requirePermission('core.feedback.read');

  r.post(
    '/feedback',
    validated({ body: SendFeedbackRequestSchema }, async ({ body }, _ctx, req, res) => {
      res
        .status(201)
        .json(SendFeedbackResponseSchema.parse({ item: await service.send(req, body) }));
    }),
  );

  r.get(
    '/admin/feedback',
    read,
    validated({ query: FeedbackListQuerySchema }, async ({ query }, _ctx, req, res) => {
      res.json(FeedbackListResponseSchema.parse(await service.list(req, query)));
    }),
  );

  r.get(
    '/admin/feedback/:id/screenshot',
    read,
    validated({ params: z.object({ id: z.uuid() }) }, async ({ params }, _ctx, req, res) => {
      const shot = await service.screenshot(req, params.id);
      // Bytes the user uploaded: never sniffed as anything but the stored image type.
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, max-age=300');
      res.type(shot.mime).send(shot.bytes);
    }),
  );

  return r;
}
