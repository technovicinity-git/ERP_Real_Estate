// Inventory action endpoints (07 §4 "Inventory", P6-01, P6-02). Items, units, warehouses and
// opening stock, issues, transfers, adjustments and counts go through the generic `/e/:entity`
// API (posting through the workflow API); these are the item's stock card and loading a stock
// count with what its warehouse holds (P6-05).
import { CountLoadResponseSchema, ItemStockResponseSchema } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';

import type { MovementService } from './movement-service.js';
import type { StockService } from './stock-service.js';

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

export function inventoryRoutes(
  stock: StockService,
  kit: RouteKit,
  movements?: MovementService,
): Router {
  const r = Router();

  r.get(
    '/inventory/items/:id/stock',
    kit.requirePermission('inv.stock.read'),
    kit.validated({ params: Id }, async ({ params }, req, res) => {
      const out = await kit.transaction(req, 'inv.stock.read', (repo) =>
        stock.itemStock(repo, params.id),
      );
      res.json(ItemStockResponseSchema.parse(out));
    }),
  );

  if (movements)
    r.post(
      '/inventory/counts/:id/load',
      kit.requirePermission('inv.count.update'),
      kit.validated({ params: Id }, async ({ params }, req, res) => {
        const out = await kit.transaction(req, 'inv.count.update', (repo) =>
          movements.loadCount(repo, params.id),
        );
        res.json(CountLoadResponseSchema.parse(out));
      }),
    );

  return r;
}
