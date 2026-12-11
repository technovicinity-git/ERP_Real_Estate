// Purchase action endpoints (07 §4 "Purchase", P6-03). Requisitions, quotations, statements and
// orders go through the generic `/e/:entity` API (approvals through the workflow API); these are
// the requisition's ordering card, the comparative statement (matrix and selection) and making
// purchase orders; P6-04: the order's receiving card, a goods receipt or supplier bill made from
// an order, and a bill's match and journal. P6-06: a work order's card, a running bill or an
// advance made from it, and a running bill's measurement with the journal it posts.
import {
  BillFromOrderInputSchema,
  BillMatchSchema,
  ComparisonSelectionInputSchema,
  ComparisonStatementSchema,
  ContractorAdvanceInputSchema,
  CreatedDocumentSchema,
  CreatedOrdersResponseSchema,
  OrderReceivingSchema,
  RequisitionOrderInputSchema,
  RequisitionProgressSchema,
  RunningBillMeasureSchema,
  WorkOrderProgressSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { BillService } from './bill-service.js';
import type { PurchaseService } from './purchase-service.js';
import type { ReceiptService } from './receipt-service.js';
import type { WorkOrderService } from './work-order-service.js';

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
  work?: WorkOrderService,
): Router {
  const r = Router();
  if (work) workOrderRoutes(r, kit, work);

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

function workOrderRoutes(r: Router, kit: RouteKit, work: WorkOrderService) {
  r.get(
    '/purchase/work-orders/:id/progress',
    kit.requirePermission('pur.work_order.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.work_order.read', (repo) =>
        work.progress(repo, params.id),
      );
      res.json(WorkOrderProgressSchema.parse(out));
    }),
  );

  r.post(
    '/purchase/work-orders/:id/running-bills',
    kit.requirePermission('pur.running_bill.create'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.running_bill.create', (repo) =>
        work.createRunningBill(repo, params.id),
      );
      res.status(201).json(CreatedDocumentSchema.parse(out));
    }),
  );

  r.post(
    '/purchase/work-orders/:id/advances',
    kit.requirePermission('pur.contractor_advance.create'),
    kit.validated(
      { params: Id, body: ContractorAdvanceInputSchema },
      async ({ params, body }, req, res) => {
        const out = await kit.transaction(req, 'pur.contractor_advance.create', (repo) =>
          work.createAdvance(repo, params.id, body),
        );
        res.status(201).json(CreatedDocumentSchema.parse(out));
      },
    ),
  );

  r.get(
    '/purchase/running-bills/:id/measurement',
    kit.requirePermission('pur.running_bill.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'pur.running_bill.read', (repo) =>
        work.measurement(repo, params.id),
      );
      res.json(RunningBillMeasureSchema.parse(out));
    }),
  );
}
