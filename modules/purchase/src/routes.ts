// Purchase action endpoints (07 §4 "Purchase", P6-03). Requisitions, quotations, statements and
// orders go through the generic `/e/:entity` API (approvals through the workflow API); these are
// the requisition's ordering card, the comparative statement (matrix and selection) and making
// purchase orders.
import {
  ComparisonSelectionInputSchema,
  ComparisonStatementSchema,
  CreatedOrdersResponseSchema,
  RequisitionOrderInputSchema,
  RequisitionProgressSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { PurchaseService } from './purchase-service.js';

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

const Id = z.object({ id: z.uuid() });

export function purchaseRoutes(service: PurchaseService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/purchase/requisitions/:id/progress',
    kit.requirePermission('pur.requisition.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.requisition.read', (repo) =>
        service.requisitionProgress(repo, params.id),
      );
      res.json(RequisitionProgressSchema.parse(out));
    }),
  );

  r.post(
    '/purchase/requisitions/:id/orders',
    kit.requirePermission('pur.order.create'),
    kit.validated(
      { params: Id, body: RequisitionOrderInputSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'pur.order.create', (repo) =>
          service.orderFromRequisition(repo, params.id, body),
        );
        res.status(201).json(CreatedOrdersResponseSchema.parse(out));
      },
    ),
  );

  r.get(
    '/purchase/comparisons/:id/statement',
    kit.requirePermission('pur.comparison.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.comparison.read', (repo) =>
        service.statement(repo, params.id),
      );
      res.json(ComparisonStatementSchema.parse(out));
    }),
  );

  r.put(
    '/purchase/comparisons/:id/selection',
    kit.requirePermission('pur.comparison.update'),
    kit.validated(
      { params: Id, body: ComparisonSelectionInputSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'pur.comparison.update', (repo) =>
          service.select(repo, params.id, body),
        );
        res.json(ComparisonStatementSchema.parse(out));
      },
    ),
  );

  r.post(
    '/purchase/comparisons/:id/orders',
    kit.requirePermission('pur.order.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.order.create', (repo) =>
        service.ordersFromComparison(repo, params.id),
      );
      res.status(201).json(CreatedOrdersResponseSchema.parse(out));
    }),
  );

  return r;
}
