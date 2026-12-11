// The signed-in user's notifications (the bell, P1-10). Only their own — no permission key
// beyond being signed in.
import {
  AppError,
  MarkReadRequestSchema,
  NotificationsQuerySchema,
  NotificationsResponseSchema,
  UnreadCountResponseSchema,
} from '@nexus/contracts';
import { type Request, Router } from 'express';

import { validated } from '../middleware/validate.js';
import type { NotificationService } from './notification-service.js';

function who(req: Request) {
  const { tenantId, user } = req.ctx;
  if (!tenantId || !user) throw new AppError('UNAUTHENTICATED', 'Sign in to continue');
  return { tenantId, userId: user.id };
}

export function notificationRoutes(service: NotificationService): Router {
  const r = Router();

  r.get(
    '/notifications',
    validated({ query: NotificationsQuerySchema }, async ({ query }, _ctx, req, res) => {
      const { tenantId, userId } = who(req);
      res.json(NotificationsResponseSchema.parse(await service.list(tenantId, userId, query)));
    }),
  );

  r.get('/notifications/unread-count', async (req, res) => {
    const { tenantId, userId } = who(req);
    res.json(UnreadCountResponseSchema.parse({ unread: await service.unread(tenantId, userId) }));
  });

  r.post(
    '/notifications/read',
    validated({ body: MarkReadRequestSchema }, async ({ body }, _ctx, req, res) => {
      const { tenantId, userId } = who(req);
      res.json(
        UnreadCountResponseSchema.parse({ unread: await service.markRead(tenantId, userId, body) }),
      );
    }),
  );

  return r;
}
