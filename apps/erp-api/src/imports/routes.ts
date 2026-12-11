// Import wizard routes (docs/07 §4.3, P2-17). Registered before the generic entity routes.
import {
  EntityImportPreviewRequestSchema,
  EntityImportPreviewResponseSchema,
  EntityImportRequestSchema,
  EntityImportResponseSchema,
  EntityKeyParam,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { ImportService } from './service.js';

const EntityParams = z.object({ entity: EntityKeyParam });

export function importRoutes(service: ImportService): Router {
  const r = Router();

  r.post(
    '/e/:entity/import/preview',
    validated(
      { params: EntityParams, body: EntityImportPreviewRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        res.json(
          EntityImportPreviewResponseSchema.parse(
            await service.preview(req, params.entity, body.fileId),
          ),
        );
      },
    ),
  );

  r.post(
    '/e/:entity/import',
    validated(
      { params: EntityParams, body: EntityImportRequestSchema },
      async ({ params, body }, _ctx, req, res) => {
        res
          .status(202)
          .json(EntityImportResponseSchema.parse(await service.start(req, params.entity, body)));
      },
    ),
  );

  return r;
}
