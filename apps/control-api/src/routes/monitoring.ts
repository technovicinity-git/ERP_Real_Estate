// Releases and monitoring API (docs/04 §5–6, 07 §5; P3-14).
import {
  CreateReleaseRequestSchema,
  EvaluateResponseSchema,
  MonitoringOverviewSchema,
  ReleaseListResponseSchema,
  ReleaseResponseSchema,
  YankReleaseRequestSchema,
} from '@nexus/control-contracts';
import { Router } from 'express';
import { z } from 'zod';

import { actorOf } from '../audit.js';
import { requirePermission } from '../auth/http.js';
import { validated } from '../middleware/validate.js';
import type { MonitoringService } from '../monitoring/service.js';
import type { ReleaseService } from '../releases/service.js';

const Id = z.object({ id: z.uuid() });
const CreateBody = CreateReleaseRequestSchema.extend({
  /** The manifests of that build (CI); optional for this server's own version. */
  manifests: z.array(z.record(z.string(), z.unknown())).max(100).optional(),
});

export function monitoringRoutes(releases: ReleaseService, monitoring: MonitoringService): Router {
  const r = Router();
  const read = requirePermission('cp.release.read');
  const write = requirePermission('cp.release.write');

  r.get('/releases', read, async (_req, res) => {
    res.json(ReleaseListResponseSchema.parse({ data: await releases.list() }));
  });
  r.post(
    '/releases',
    write,
    validated({ body: CreateBody }, async ({ body }, req, res) => {
      res
        .status(201)
        .json(ReleaseResponseSchema.parse({ release: await releases.create(body, actorOf(req)) }));
    }),
  );
  r.post(
    '/releases/:id/publish',
    write,
    validated({ params: Id }, async ({ params }, req, res) => {
      res.json(
        ReleaseResponseSchema.parse({ release: await releases.publish(params.id, actorOf(req)) }),
      );
    }),
  );
  r.post(
    '/releases/:id/yank',
    write,
    validated(
      { params: Id, body: YankReleaseRequestSchema },
      async ({ params, body }, req, res) => {
        res.json(
          ReleaseResponseSchema.parse({
            release: await releases.yank(params.id, body.reason, actorOf(req)),
          }),
        );
      },
    ),
  );

  r.get('/monitoring', requirePermission('cp.monitoring.read'), async (_req, res) => {
    res.json(MonitoringOverviewSchema.parse(await monitoring.overview()));
  });
  r.post('/monitoring/evaluate', requirePermission('cp.monitoring.read'), async (_req, res) => {
    res.json(EvaluateResponseSchema.parse(await monitoring.evaluate()));
  });
  return r;
}
