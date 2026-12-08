// Coded hooks the generic engine calls for inventory entities (`/e/:entity`, P6-01, P6-02):
//   - inventory.item: once stock has moved, the base unit and the type stay (`item_in_use`) and
//     the item is not deleted; a conversion is to another unit than the base one, more than zero
//     and listed once;
//   - inventory.uom: a unit used by an item is not deleted (`uom_in_use`);
//   - inventory.warehouse: every warehouse has a cost centre (the inventory account is kept per
//     cost centre); once stock has moved there it keeps it and is not deleted (`warehouse_in_use`);
//   - inventory.stock_opening: the number, total and voucher are set by posting; only a draft is
//     edited or deleted; lines are stock items with a quantity above zero.
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import {
  OPENING_ENTITY,
  type OpeningService,
  type TransitionHookContext,
} from './opening-service.js';
import { invItems } from './schema.js';
import type { StockService } from './stock-service.js';

export interface EntityHookContext {
  repo: RepoContext;
  entity: { key: string };
  record: Record<string, unknown>;
  previous: Record<string, unknown> | null;
  changed: string[];
  children?: Record<string, Record<string, unknown>[]>;
}

export interface EntityHookSet {
  beforeCreate?(ctx: EntityHookContext): Promise<void> | void;
  beforeUpdate?(ctx: EntityHookContext): Promise<void> | void;
  beforeDelete?(ctx: EntityHookContext): Promise<void> | void;
}

export const HOOK_KEYS = {
  item: 'inventory.item',
  uom: 'inventory.uom',
  warehouse: 'inventory.warehouse',
  opening: OPENING_ENTITY,
} as const;

/** Workflow service hooks (`serviceHook` of the `stock_opening` transitions). */
export const WORKFLOW_HOOKS = {
  openingPost: 'inventory.opening.post',
  openingCancel: 'inventory.opening.cancel',
} as const;

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const idOf = (ctx: EntityHookContext) => str(ctx.previous?.['id']) ?? str(ctx.record['id']);

/** Fields only posting sets on opening stock. */
const OPENING_SYSTEM_FIELDS = [
  'doc_no',
  'status',
  'total_value',
  'voucher_id',
  'posted_on',
  'cancelled_on',
  'cancel_reason',
];

export function inventoryHooks(
  stock: StockService,
  openings?: OpeningService,
): {
  entityHooks: Record<string, EntityHookSet>;
  workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>>;
} {
  function checkConversions(ctx: EntityHookContext) {
    const rows = ctx.children?.['conversions'];
    if (!rows) return;
    const base = str(value(ctx, 'base_uom_id'));
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const uom = str(r['uom_id']);
      if (uom && uom === base)
        throw fieldError(
          `conversions[${i}].uom_id`,
          'same_as_base',
          'This is the base unit: list other units here',
        );
      if (uom && seen.has(uom))
        throw fieldError(`conversions[${i}].uom_id`, 'duplicate', 'This unit is listed twice');
      if (uom) seen.add(uom);
      const factor = r['factor'];
      if ((typeof factor === 'string' || typeof factor === 'number') && new Decimal(factor).lte(0))
        throw fieldError(`conversions[${i}].factor`, 'min', 'More than zero');
    });
  }

  const item: EntityHookSet = {
    beforeCreate(ctx) {
      checkConversions(ctx);
    },
    async beforeUpdate(ctx) {
      checkConversions(ctx);
      const locked = ['base_uom_id', 'item_type'].find((k) => ctx.changed.includes(k));
      const id = idOf(ctx);
      if (locked && id && (await stock.hasMoves(ctx.repo, { itemId: id })))
        throw rule(
          'item_in_use',
          'Stock of this item has moved: its base unit and type stay as they are',
          locked,
        );
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (id && (await stock.hasMoves(ctx.repo, { itemId: id })))
        throw rule('item_in_use', 'Stock of this item has moved: make it inactive instead');
    },
  };

  const uom: EntityHookSet = {
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (!id) return;
      const [used] = await ctx.repo.tx
        .select({ id: invItems.id })
        .from(invItems)
        .where(and(eq(invItems.baseUomId, id), isNull(invItems.deletedAt)))
        .limit(1);
      if (used) throw rule('uom_in_use', 'Items are kept in this unit: make it inactive instead');
    },
  };

  const warehouse: EntityHookSet = {
    async beforeUpdate(ctx) {
      // Past moves carry the old cost centre: once stock moved, it stays.
      const id = idOf(ctx);
      if (
        ctx.changed.includes('cost_center_id') &&
        id &&
        (await stock.hasMoves(ctx.repo, { warehouseId: id }))
      )
        throw rule(
          'warehouse_in_use',
          'Stock has moved here: its cost centre stays as it is',
          'cost_center_id',
        );
    },
    async beforeDelete(ctx) {
      const id = idOf(ctx);
      if (id && (await stock.hasMoves(ctx.repo, { warehouseId: id })))
        throw rule('warehouse_in_use', 'Stock has moved here: make it inactive instead');
    },
  };

  async function checkOpeningLines(ctx: EntityHookContext) {
    const rows = ctx.children?.['lines'];
    if (!rows) return;
    for (const [i, r] of rows.entries()) {
      const itemId = str(r['item_id']);
      if (!itemId) continue;
      const [it] = await ctx.repo.tx
        .select({ code: invItems.code, itemType: invItems.itemType })
        .from(invItems)
        .where(and(eq(invItems.id, itemId), isNull(invItems.deletedAt)));
      if (it && it.itemType !== 'stock')
        throw fieldError(
          `lines[${i}].item_id`,
          'not_stock_item',
          `${it.code} is not kept in stock`,
        );
    }
  }

  const opening: EntityHookSet = {
    async beforeCreate(ctx) {
      for (const k of OPENING_SYSTEM_FIELDS)
        if (k !== 'status' && ctx.record[k] !== undefined && ctx.record[k] !== null)
          throw fieldError(k, 'read_only', 'Set when the opening stock is posted');
      await checkOpeningLines(ctx);
    },
    async beforeUpdate(ctx) {
      const system = ctx.changed.find((k) => OPENING_SYSTEM_FIELDS.includes(k));
      if (system) throw fieldError(system, 'read_only', 'Set when the opening stock is posted');
      if (ctx.previous?.['status'] !== 'draft')
        throw rule('opening_not_draft', 'Posted opening stock is not edited: cancel it instead');
      await checkOpeningLines(ctx);
    },
    beforeDelete(ctx) {
      if (ctx.previous?.['status'] !== 'draft')
        throw rule('opening_not_draft', 'Only a draft is deleted: cancel posted opening stock');
    },
  };

  return {
    entityHooks: {
      [HOOK_KEYS.item]: item,
      [HOOK_KEYS.uom]: uom,
      [HOOK_KEYS.warehouse]: warehouse,
      [HOOK_KEYS.opening]: opening,
    },
    workflowHooks: openings
      ? {
          [WORKFLOW_HOOKS.openingPost]: (ctx) => openings.onPost(ctx),
          [WORKFLOW_HOOKS.openingCancel]: (ctx) => openings.onCancel(ctx),
        }
      : {},
  };
}
