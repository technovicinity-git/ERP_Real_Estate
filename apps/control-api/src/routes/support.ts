// Support inbox API (P9-13, docs/07 §5): feedback forwarded by client installations.
import {
  SupportFeedbackListSchema,
  SupportFeedbackQuerySchema,
  UpdateSupportFeedbackSchema,
} from '@nexus/control-contracts';
import { Router } from 'express';
import { z } from 'zod';

import { actorOf } from '../audit.js';
import { requirePermission } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import type { SupportService } from '../support/service.js';

const Id = z.object({ id: z.uuid() });

export function supportRoutes(support: SupportService): Router {
  const r = Router();
  const read = requirePermission('cp.support.read');
  const write = requirePermission('cp.support.write');

  r.get(
    '/support/feedback',
    read,
    validated({ query: SupportFeedbackQuerySchema }, async ({ query }, _req, res) => {
      res.json(SupportFeedbackListSchema.parse(await support.list(query)));
    }),
  );
  r.get(
    '/support/feedback/:id/screenshot',
    read,
    validated({ params: Id }, async ({ params }, _req, res) => {
      const shot = await support.screenshot(params.id);
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Cache-Control', 'private, max-age=300');
      res.type(shot.mime).send(shot.bytes);
    }),
  );
  r.patch(
    '/support/feedback/:id',
    write,
    validated(
      { params: Id, body: UpdateSupportFeedbackSchema },
      async ({ params, body }, req, res) => {
        await support.setStatus(params.id, body.status, actorOf(req));
        res.status(204).end();
      },
    ),
  );
  return r;
}
