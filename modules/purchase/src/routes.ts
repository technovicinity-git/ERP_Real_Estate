// Purchase action endpoints (07 §4 "Purchase", P6-03). Requisitions, quotations, statements and
// orders go through the generic `/e/:entity` API (approvals through the workflow API); these are
// the requisition's ordering card, the comparative statement (matrix and selection) and making
// purchase orders; P6-04: the order's receiving card, a goods receipt or supplier bill made from
// an order, and a bill's match and journal.
import {
  BillFromOrderInputSchema,
  BillMatchSchema,
  ComparisonSelectionInputSchema,
  ComparisonStatementSchema,
  CreatedDocumentSchema,
  CreatedOrdersResponseSchema,
  OrderReceivingSchema,
  RequisitionOrderInputSchema,
  RequisitionProgressSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { BillService } from './bill-service.js';
import type { PurchaseService } from './purchase-service.js';
import type { ReceiptService } from './receipt-service.js';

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

export function purchaseRoutes(
  service: PurchaseService,
  kit: RouteKit,
  receiving?: { receipts: ReceiptService; bills: BillService },
): Router {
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

  if (!receiving) return r;
  const { receipts, bills } = receiving;

  r.get(
    '/purchase/orders/:id/receiving',
    kit.requirePermission('pur.order.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.order.read', (repo) =>
        receipts.orderReceiving(repo, params.id),
      );
      res.json(OrderReceivingSchema.parse(out));
    }),
  );

  r.post(
    '/purchase/orders/:id/receipts',
    kit.requirePermission('pur.grn.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.grn.create', (repo) =>
        receipts.createForOrder(repo, params.id),
      );
      res.status(201).json(CreatedDocumentSchema.parse(out));
    }),
  );

  r.post(
    '/purchase/orders/:id/bills',
    kit.requirePermission('pur.bill.create'),
    kit.validated(
      { params: Id, body: BillFromOrderInputSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'pur.bill.create', (repo) =>
          bills.createForOrder(repo, params.id, body),
        );
        res.status(201).json(CreatedDocumentSchema.parse(out));
      },
    ),
  );

  r.get(
    '/purchase/bills/:id/match',
    kit.requirePermission('pur.bill.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.bill.read', (repo) =>
        bills.match(repo, params.id),
      );
      res.json(BillMatchSchema.parse(out));
    }),
  );

  return r;
}
