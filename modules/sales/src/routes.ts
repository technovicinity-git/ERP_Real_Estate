// Sales action endpoints (07 §4 "Sales", P7-06). Price lists, quotations, invoices, credit notes
// and receipts go through the generic `/e/:entity` API (posting and approvals through the
// workflow API); these are the invoice's settlement card, a receipt's or credit note's
// allocation card, allocating what is left after posting, and the customer statement.
import {
  AppError,
  CustomerStatementQuerySchema,
  CustomerStatementSchema,
  SalesAllocateInputSchema,
  SalesAllocationCardSchema,
  SalesInvoiceSettlementSchema,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { SettlementService } from './settlement-service.js';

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

function query<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new AppError('VALIDATION_FAILED', 'Invalid query', {
      details: parsed.error.issues.map((i) => ({
        path: i.path.join('.'),
        code: i.code,
        message: i.message,
      })),
    });
  return parsed.data;
}

export function salesRoutes(settlement: SettlementService, kit: RouteKit): Router {
  const r = Router();

  r.get(
    '/sales/invoices/:id/settlement',
    kit.requirePermission('sal.invoice.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'sal.invoice.read', (repo) =>
        settlement.invoiceSettlement(repo, params.id),
      );
      res.json(SalesInvoiceSettlementSchema.parse(out));
    }),
  );

  for (const [path, kind, entity] of [
    ['receipts', 'receipt', 'sal.receipt'],
    ['credit-notes', 'credit_note', 'sal.credit_note'],
  ] as const) {
    r.get(
      `/sales/${path}/:id/allocations`,
      kit.requirePermission(`${entity}.read`),
      kit.validated({ params: Id }, async ({ params }, req, res) => {
        const out = await kit.transaction(req, `${entity}.read`, (repo) =>
          settlement.allocationCard(repo, kind, params.id),
        );
        res.json(SalesAllocationCardSchema.parse(out));
      }),
    );
    r.post(
      `/sales/${path}/:id/allocate`,
      kit.requirePermission(`${entity}.allocate`),
      kit.validated(
        { params: Id, body: SalesAllocateInputSchema },
        async ({ params, body }, req, res) => {
          const out = await kit.transaction(req, `${entity}.allocate`, (repo) =>
            settlement.allocate(repo, kind, params.id, body),
          );
          res.json(SalesAllocationCardSchema.parse(out));
        },
      ),
    );
  }

  r.get(
    '/sales/customers/:id/statement',
    kit.requirePermission('sal.statement.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const q = query(CustomerStatementQuerySchema, req.query);
      const out = await kit.transaction(req, 'sal.statement.read', (repo) =>
        settlement.statement(repo, params.id, q.from, q.to),
      );
      res.json(CustomerStatementSchema.parse(out));
    }),
  );

  return r;
}
