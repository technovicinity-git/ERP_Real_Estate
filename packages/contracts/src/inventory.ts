// Inventory (08-MODULES/purchase-inventory.md "Inventory"; P6-01, P6-02): the item's stock card —
// what each warehouse or site holds (base unit, weighted-average cost, value) and the latest
// movements. Items, units, warehouses and opening stock use the generic entity API.
import { z } from 'zod';

/** Decimal as text (quantities 4 dp, values 2 dp, costs 6 dp). */
const Dec = z.string();

export const STOCK_MOVE_KINDS = [
  'opening',
  'receipt',
  'issue',
  'transfer_in',
  'transfer_out',
  'adjustment_in',
  'adjustment_out',
  'return_in',
  'return_out',
] as const;
export type StockMoveKind = (typeof STOCK_MOVE_KINDS)[number];

export const ItemStockResponseSchema = z.object({
  item: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    uom: z.string(),
    stocked: z.boolean(),
    reorderLevel: Dec.nullable(),
  }),
  warehouses: z.array(
    z.object({
      warehouseId: z.uuid(),
      code: z.string(),
      name: z.string(),
      kind: z.enum(['warehouse', 'site']),
      qty: Dec,
      value: Dec,
      avgCost: Dec,
      lastMoveDate: z.string().nullable(),
    }),
  ),
  total: z.object({ qty: Dec, value: Dec, avgCost: Dec, belowReorder: z.boolean() }),
  moves: z.array(
    z.object({
      id: z.uuid(),
      date: z.string(),
      kind: z.enum(STOCK_MOVE_KINDS),
      warehouse: z.string(),
      qty: Dec,
      value: Dec,
      qtyAfter: Dec,
      sourceNo: z.string().nullable(),
      reversal: z.boolean(),
    }),
  ),
});
export type ItemStockResponse = z.infer<typeof ItemStockResponseSchema>;

/** `POST /inventory/counts/:id/load` (P6-05): items added to the count and its lines now. */
export const CountLoadResponseSchema = z.object({
  added: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
});
export type CountLoadResponse = z.infer<typeof CountLoadResponseSchema>;
