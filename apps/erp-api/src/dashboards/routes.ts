// Dashboard routes (docs/07 §4.5, P2-16).
import {
  DashboardDataResponseSchema,
  DashboardListResponseSchema,
  DashboardQuerySchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { DashboardService } from './service.js';

export function dashboardRoutes(service: DashboardService): Router {
  const r = Router();
  r.get('/dashboards', async (req, res) => {
    res.json(DashboardListResponseSchema.parse(await service.list(req)));
  });
  r.get(
    '/dashboards/:key',
    validated(
      {
        params: z.object({ key: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/) }),
        query: DashboardQuerySchema,
      },
      async ({ params, query }, _ctx, req, res) => {
        res.setHeader('Cache-Control', 'private, no-cache');
        res.json(DashboardDataResponseSchema.parse(await service.data(req, params.key, query)));
      },
    ),
  );
  return r;
}
