// Workflow & approvals routes (docs/07 §4.3 `/e/:entity/:id/transition`, §4.4, P2-12).
import {
  ApprovalsQuerySchema,
  ApprovalsResponseSchema,
  DecideRequestSchema,
  DecideResponseSchema,
  EntityKeyParam,
  RecordWorkflowResponseSchema,
  TransitionRequestSchema,
  TransitionResponseSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { WorkflowService } from './service.js';

const RecordParams = z.object({ entity: EntityKeyParam, id: z.uuid() });
const IdParams = z.object({ id: z.uuid() });

export function workflowRoutes(service: WorkflowService): Router {
  const r = Router();

  r.get(
    '/e/:entity/:id/workflow',
    validated({ params: RecordParams }, async ({ params }, _ctx, req, res) => {
      res.json(
        RecordWorkflowResponseSchema.parse(await service.forRecord(req, params.entity, params.id)),
      );
    }),
  );

  r.post(
    '/e/:entity/:id/transition',
    validated(
      { params: RecordParams, body: TransitionRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const result = await service.transition(
          req,
          params.entity,
          params.id,
          body.transition,
          body.comment ?? null,
        );
        res
          .status(result.outcome === 'pending' ? 202 : 200)
          .json(TransitionResponseSchema.parse(result));
      },
    ),
  );

  r.get(
    '/approvals',
    validated({ query: ApprovalsQuerySchema }, async ({ query }, _ctx, req, res) => {
      res.json(ApprovalsResponseSchema.parse({ items: await service.inbox(req, query.status) }));
    }),
  );

  for (const [path, decision] of [
    ['/approvals/:id/approve', 'approved'],
    ['/approvals/:id/reject', 'rejected'],
  ] as const) {
    r.post(
      path,
      validated(
        { params: IdParams, body: DecideRequestSchema },
        async ({ params, body }, _ctx, req, res) => {
          const request = await service.decideRequest(
            req,
            params.id,
            decision,
            body.comment ?? null,
          );
          res.json(DecideResponseSchema.parse({ request }));
        },
      ),
    );
  }

  r.post(
    '/approvals/:id/cancel',
    validated({ params: IdParams }, async ({ params }, _ctx, req, res) => {
      res.json(DecideResponseSchema.parse({ request: await service.cancel(req, params.id) }));
    }),
  );

  return r;
}
