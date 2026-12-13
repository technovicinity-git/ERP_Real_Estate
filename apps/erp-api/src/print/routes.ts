// Print & jobs routes (docs/07 §4.5, P2-14).
import {
  EntityKeyParam,
  JobResponseSchema,
  PrintRequestSchema,
  PrintResponseSchema,
  PrintTemplatesQuerySchema,
  PrintTemplatesResponseSchema,
} from '@nexus/contracts';
import { Router } from 'express';
import { z } from 'zod';

import { validated } from '../middleware/validate.js';
import type { PrintService } from './service.js';

export function printRoutes(service: PrintService): Router {
  const r = Router();

  r.get(
    '/print/templates',
    validated({ query: PrintTemplatesQuerySchema }, async ({ query }, _ctx, req, res) => {
      res.json(PrintTemplatesResponseSchema.parse(await service.templates(req, query.entity)));
    }),
  );

  r.get(
    '/print/:template/:entity/:id/preview',
    validated(
      {
        params: z.object({
          template: z.string().regex(/^[a-z][a-z0-9_.]*$/),
          entity: EntityKeyParam,
          id: z.uuid(),
        }),
        query: z.object({ locale: z.enum(['en', 'bn']).optional() }),
      },
      async ({ params, query }, _ctx, req, res) => {
        const html = await service.preview(
          req,
          params.template,
          params.entity,
          params.id,
          query.locale,
        );
        // The preview is a document of our own: no scripts even if a template were to sneak one in.
        res.setHeader(
          'Content-Security-Policy',
          "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:",
        );
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.type('html').send(html);
      },
    ),
  );

  r.post(
    '/print',
    validated({ body: PrintRequestSchema }, async ({ body }, _ctx, req, res) => {
      const result = await service.request(req, body);
      res.status(result.status === 'queued' ? 202 : 200).json(PrintResponseSchema.parse(result));
    }),
  );

  r.get(
    '/jobs/:id',
    validated({ params: z.object({ id: z.uuid() }) }, async ({ params }, _ctx, req, res) => {
      res.json(JobResponseSchema.parse({ job: await service.job(req, params.id) }));
    }),
  );

  return r;
}
