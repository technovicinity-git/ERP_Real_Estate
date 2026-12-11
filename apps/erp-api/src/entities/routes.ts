// Generic entity routes (docs/07 §4.3, P2-07): /e/:entity … for every metadata entity.
// Permissions are checked per action inside EntityService (they depend on the entity).
import {
  CommentListResponseSchema,
  CreateCommentRequestSchema,
  EntityCreateRequestSchema,
  EntityKeyParam,
  EntityListQuerySchema,
  EntityListResponseSchema,
  EntityResponseSchema,
  EntityUpdateRequestSchema,
  EntityVersionQuerySchema,
  LookupQuerySchema,
  LookupResponseSchema,
  RecordHistoryResponseSchema,
} from '@nexus/contracts';
import { AppError } from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { CommentService } from './comments.js';
import type { EntityService } from './service.js';

const EntityParams = z.object({ entity: EntityKeyParam });
const RecordParams = z.object({ entity: EntityKeyParam, id: z.uuid() });
const CommentParams = RecordParams.extend({ commentId: z.uuid() });
const GetQuery = z.object({
  include: z.string().max(200).optional(),
  includeDeleted: z.enum(['true', 'false']).optional(),
});

export function entityRoutes(service: EntityService, comments: CommentService): Router {
  const r = Router();
  const noViewAsWrites = (ctx: { viewAs: unknown }) => {
    if (ctx.viewAs) throw new AppError('FORBIDDEN', 'View-as sessions are read-only');
  };

  r.get(
    '/e/:entity/lookup',
    validated(
      { params: EntityParams, query: LookupQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        const data = await service.lookup(req, params.entity, query.q, query.limit);
        res.json(LookupResponseSchema.parse({ data }));
      },
    ),
  );

  r.get(
    '/e/:entity',
    validated(
      { params: EntityParams, query: EntityListQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        const result = await service.list(req, params.entity, {
          page: query.page,
          pageSize: query.pageSize,
          ...(query.filter ? { filter: query.filter } : {}),
          ...(query.sort ? { sort: query.sort } : {}),
          ...(query.q ? { q: query.q } : {}),
          ...(query.includeDeleted ? { includeDeleted: true } : {}),
        });
        res.json(EntityListResponseSchema.parse(result));
      },
    ),
  );

  r.post(
    '/e/:entity',
    validated(
      { params: EntityParams, body: EntityCreateRequestSchema },
      async ({ params, body }, ctx, req, res) => {
        noViewAsWrites(ctx);
        const data = await service.create(req, params.entity, body);
        res.status(201).json(EntityResponseSchema.parse({ data }));
      },
    ),
  );

  r.get(
    '/e/:entity/:id',
    validated(
      { params: RecordParams, query: GetQuery },
      async ({ params, query }, _ctx, req, res) => {
        const result = await service.get(req, params.entity, params.id, {
          includeChildren: query.include !== 'none',
          includeDeleted: query.includeDeleted === 'true',
        });
        res.json(EntityResponseSchema.parse(result));
      },
    ),
  );

  r.patch(
    '/e/:entity/:id',
    validated(
      { params: RecordParams, body: EntityUpdateRequestSchema },
      async ({ params, body }, ctx, req, res) => {
        noViewAsWrites(ctx);
        const { version, ...changes } = body;
        const data = await service.update(req, params.entity, params.id, version, changes);
        res.json(EntityResponseSchema.parse({ data }));
      },
    ),
  );

  r.delete(
    '/e/:entity/:id',
    validated(
      { params: RecordParams, query: EntityVersionQuerySchema },
      async ({ params, query }, ctx, req, res) => {
        noViewAsWrites(ctx);
        await service.remove(req, params.entity, params.id, query.version);
        res.status(204).end();
      },
    ),
  );

  r.post(
    '/e/:entity/:id/restore',
    validated(
      { params: RecordParams, body: z.object({ version: z.number().int().min(1) }) },
      async ({ params, body }, ctx, req, res) => {
        noViewAsWrites(ctx);
        const data = await service.restore(req, params.entity, params.id, body.version);
        res.json(EntityResponseSchema.parse({ data }));
      },
    ),
  );

  r.get(
    '/e/:entity/:id/history',
    validated({ params: RecordParams }, async ({ params }, _ctx, req, res) => {
      const data = await service.history(req, params.entity, params.id);
      res.json(RecordHistoryResponseSchema.parse({ data }));
    }),
  );

  r.get(
    '/e/:entity/:id/comments',
    validated({ params: RecordParams }, async ({ params }, _ctx, req, res) => {
      const data = await comments.list(req, params.entity, params.id);
      res.json(CommentListResponseSchema.parse({ data }));
    }),
  );

  r.post(
    '/e/:entity/:id/comments',
    validated(
      { params: RecordParams, body: CreateCommentRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        const data = await comments.add(req, params.entity, params.id, body.body);
        res.status(201).json(CommentListResponseSchema.parse({ data }));
      },
    ),
  );

  r.delete(
    '/e/:entity/:id/comments/:commentId',
    validated(
      { params: CommentParams, query: EntityVersionQuerySchema },
      async ({ params, query }, _ctx, req, res) => {
        await comments.remove(req, params.entity, params.id, params.commentId, query.version);
        res.status(204).end();
      },
    ),
  );

  return r;
}
