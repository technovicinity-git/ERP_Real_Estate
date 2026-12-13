// Coded hooks the generic engine calls for inventory entities (`/e/:entity`, P6-01, P6-02):
//   - inventory.item: once stock has moved, the base unit and the type stay (`item_in_use`) and
//     the item is not deleted; a conversion is to another unit than the base one, more than zero
//     and listed once;
//   - inventory.uom: a unit used by an item is not deleted (`uom_in_use`);
//   - inventory.warehouse: every warehouse has a cost centre (the inventory account is kept per
//     cost centre); once stock has moved there it keeps it and is not deleted (`warehouse_in_use`);
//   - inventory.stock_opening: the number, total and voucher are set by posting; only a draft is
//     edited or deleted; lines are stock items with a quantity above zero;
//   - issues, transfers, adjustments and stock counts (P6-05): the same draft rules; values,
//     counters and the voucher are the service's; a transfer goes to another place; a count's
//     system quantities are taken by "load" and never typed in. After each save the service
//     works out base quantities, estimates and counters.
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { MOVEMENT_ENTITIES, type MovementService } from './movement-service.js';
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
  afterCreate?(ctx: EntityHookContext): Promise<void> | void;
  afterUpdate?(ctx: EntityHookContext): Promise<void> | void;
}

export const HOOK_KEYS = {
  item: 'inventory.item',
  uom: 'inventory.uom',
  warehouse: 'inventory.warehouse',
  opening: OPENING_ENTITY,
  ...MOVEMENT_ENTITIES,
} as const;

/** Workflow service hooks (`serviceHook` of the `stock_opening` transitions). */
export const WORKFLOW_HOOKS = {
  openingPost: 'inventory.opening.post',
  openingCancel: 'inventory.opening.cancel',
  issuePost: 'inventory.issue.post',
  issueCancel: 'inventory.issue.cancel',
  transferPost: 'inventory.transfer.post',
  transferCancel: 'inventory.transfer.cancel',
  adjustmentPost: 'inventory.adjustment.post',
  adjustmentCancel: 'inventory.adjustment.cancel',
  countPost: 'inventory.count.post',
  countCancel: 'inventory.count.cancel',
} as const;

/** Fields only the service sets on issues, transfers, adjustments and counts. */
const MOVEMENT_SYSTEM_FIELDS = [
  'status',
  'line_count',
  'total_value',
  'value_in',
  'value_out',
  'loaded_at',
  'uncounted_count',
  'difference_count',
  'shortage_value',
  'excess_value',
  'voucher_id',
  'posted_on',
  'cancelled_on',
  'cancel_reason',
];

const sameQty = (a: unknown, b: unknown) => {
  const empty = (v: unknown) => v === null || v === undefined || v === '';
  if (empty(a) || empty(b)) return empty(a) && empty(b);
  return new Decimal(a as string).eq(new Decimal(b as string));
};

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
  movements?: MovementService,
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

  async function checkStockLines(ctx: EntityHookContext) {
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
      await checkStockLines(ctx);
    },
    async beforeUpdate(ctx) {
      const system = ctx.changed.find((k) => OPENING_SYSTEM_FIELDS.includes(k));
      if (system) throw fieldError(system, 'read_only', 'Set when the opening stock is posted');
      if (ctx.previous?.['status'] !== 'draft')
        throw rule('opening_not_draft', 'Posted opening stock is not edited: cancel it instead');
      await checkStockLines(ctx);
    },
    beforeDelete(ctx) {
      if (ctx.previous?.['status'] !== 'draft')
        throw rule('opening_not_draft', 'Only a draft is deleted: cancel posted opening stock');
    },
  };

  /** The draft rules shared by the P6-05 documents; `recompute` runs after every save. */
  function movementDoc(
    what: string,
    code: string,
    recompute: (repo: RepoContext, id: string) => Promise<void>,
    extra: { check?: (ctx: EntityHookContext) => Promise<void> } = {},
  ): EntityHookSet {
    return {
      async beforeCreate(ctx) {
        for (const k of MOVEMENT_SYSTEM_FIELDS)
          if (k !== 'status' && ctx.record[k] !== undefined && ctx.record[k] !== null)
            throw fieldError(k, 'read_only', 'This is set by the system');
        await checkStockLines(ctx);
        await extra.check?.(ctx);
      },
      async beforeUpdate(ctx) {
        const system = ctx.changed.find(
          (k) => k === 'doc_no' || MOVEMENT_SYSTEM_FIELDS.includes(k),
        );
        if (system) throw fieldError(system, 'read_only', 'This is set by the system');
        if (ctx.previous?.['status'] !== 'draft')
          throw rule(code, `Only a draft ${what} is changed: cancel a posted one instead`);
        await checkStockLines(ctx);
        await extra.check?.(ctx);
      },
      beforeDelete(ctx) {
        if (ctx.previous?.['status'] !== 'draft')
          throw rule(code, `Only a draft ${what} is deleted: cancel a posted one instead`);
      },
      async afterCreate(ctx) {
        const id = idOf(ctx);
        if (id) await recompute(ctx.repo, id);
      },
      async afterUpdate(ctx) {
        const id = idOf(ctx);
        if (id) await recompute(ctx.repo, id);
      },
    };
  }

  const movementHooks: Record<string, EntityHookSet> = movements
    ? {
        [HOOK_KEYS.issue]: movementDoc('issue', 'issue_not_draft', (r, id) =>
          movements.recomputeIssue(r, id),
        ),
        [HOOK_KEYS.transfer]: movementDoc(
          'transfer',
          'transfer_not_draft',
          (r, id) => movements.recomputeTransfer(r, id),
          {
            async check(ctx) {
              const from = str(value(ctx, 'from_warehouse_id'));
              const to = str(value(ctx, 'to_warehouse_id'));
              if (from && to) await movements.transferPlaces(ctx.repo, from, to);
            },
          },
        ),
        [HOOK_KEYS.adjustment]: movementDoc('adjustment', 'adjustment_not_draft', (r, id) =>
          movements.recomputeAdjustment(r, id),
        ),
        [HOOK_KEYS.count]: movementDoc(
          'count',
          'count_not_draft',
          (r, id) => movements.recomputeCount(r, id),
          {
            // What the system held is taken by "load" (or when a line is added), never typed.
            async check(ctx) {
              const rows = ctx.children?.['lines'];
              if (!rows) return;
              const id = str(ctx.previous?.['id']);
              const held = id ? await movements.countSnapshot(ctx.repo, id) : new Map();
              rows.forEach((r, i) => {
                if (!('system_qty' in r)) return;
                const lineId = str(r['id']);
                const ok =
                  lineId && held.has(lineId)
                    ? sameQty(r['system_qty'], held.get(lineId))
                    : sameQty(r['system_qty'], null);
                if (!ok)
                  throw fieldError(
                    `lines[${i}].system_qty`,
                    'read_only',
                    'What the system holds is taken when the count is loaded',
                  );
              });
            },
          },
        ),
      }
    : {};

  return {
    entityHooks: {
      [HOOK_KEYS.item]: item,
      [HOOK_KEYS.uom]: uom,
      [HOOK_KEYS.warehouse]: warehouse,
      [HOOK_KEYS.opening]: opening,
      ...movementHooks,
    },
    workflowHooks: {
      ...(openings
        ? {
            [WORKFLOW_HOOKS.openingPost]: (ctx: TransitionHookContext) => openings.onPost(ctx),
            [WORKFLOW_HOOKS.openingCancel]: (ctx: TransitionHookContext) => openings.onCancel(ctx),
          }
        : {}),
      ...(movements
        ? {
            [WORKFLOW_HOOKS.issuePost]: (ctx: TransitionHookContext) => movements.postIssue(ctx),
            [WORKFLOW_HOOKS.issueCancel]: (ctx: TransitionHookContext) =>
              movements.cancelIssue(ctx),
            [WORKFLOW_HOOKS.transferPost]: (ctx: TransitionHookContext) =>
              movements.postTransfer(ctx),
            [WORKFLOW_HOOKS.transferCancel]: (ctx: TransitionHookContext) =>
              movements.cancelTransfer(ctx),
            [WORKFLOW_HOOKS.adjustmentPost]: (ctx: TransitionHookContext) =>
              movements.postAdjustment(ctx),
            [WORKFLOW_HOOKS.adjustmentCancel]: (ctx: TransitionHookContext) =>
              movements.cancelAdjustment(ctx),
            [WORKFLOW_HOOKS.countPost]: (ctx: TransitionHookContext) => movements.postCount(ctx),
            [WORKFLOW_HOOKS.countCancel]: (ctx: TransitionHookContext) =>
              movements.cancelCount(ctx),
          }
        : {}),
    },
  };
}
