// BD compliance action endpoints (07 §4 "BD compliance", P8-01, P8-03). Rates, tax profiles,
// challans and certificates go through the generic `/e/:entity` API (posting and issuing through
// the workflow API); these are the tax setup overview and loading the standard rates.
import { BdLoadStandardResponseSchema, BdOverviewSchema } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import type { z } from 'zod';

import type { BdService } from './service.js';

/** erp-api's plumbing (structural; the same shape the other modules use). */
export interface RouteKit {
  requirePermission(key: string): RequestHandler;
  validated<B extends z.ZodType, P extends z.ZodType>(
    schemas: { body?: B; params?: P },
    handler: (
      input: { body: z.infer<B>; params: z.infer<P> },
      req: Request,
      res: Response,
    ) => Promise<void>,
  ): RequestHandler;
  transaction<T>(
    req: Request,
    permission: string | null,
    fn: (repo: RepoContext) => Promise<T>,
  ): Promise<T>;
}

export function bdRoutes(bd: BdService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/bd/overview',
    kit.requirePermission('bd.vat_rate.read'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'bd.vat_rate.read', (repo) => bd.overview(repo));
      res.json(BdOverviewSchema.parse(out));
    }),
  );

  r.post(
    '/bd/rates/load-standard',
    kit.requirePermission('bd.vat_rate.create'),
    kit.validated({}, async (_input, req, res) => {
      const out = await kit.transaction(req, 'bd.vat_rate.create', (repo) => bd.loadStandard(repo));
      res.json(BdLoadStandardResponseSchema.parse(out));
    }),
  );

  return r;
}
