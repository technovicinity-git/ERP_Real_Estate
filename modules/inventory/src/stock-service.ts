// The stock ledger (08-MODULES/purchase-inventory.md "Inventory", P6-02). Every document that
// moves stock — opening stock, GRNs, issues to projects, transfers, adjustments and stock
// counts (P6-04, P6-05) — calls `post` inside its own transaction: each move locks its
// warehouse balance row (in a fixed order, so two documents never deadlock), is valued at the
// weighted average (valuation.ts), is written to the immutable ledger with the balance after it,
// and updates the balance. Corrections are reversing moves (`reverse`), never edits.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';

import {
  invItems,
  invItemUoms,
  invStockBalances,
  invStockMoves,
  invUoms,
  invWarehouses,
} from './schema.js';
import {
  applyIn,
  applyOut,
  applyReversal,
  averageCost,
  type Balance,
  toBase,
  valueAtAverage,
} from './valuation.js';

export const IN_KINDS = [
  'opening',
  'receipt',
  'transfer_in',
  'adjustment_in',
  'return_in',
] as const;
export const OUT_KINDS = ['issue', 'transfer_out', 'adjustment_out', 'return_out'] as const;
export type MoveKind = (typeof IN_KINDS)[number] | (typeof OUT_KINDS)[number];

export interface MoveInput {
  date: string;
  kind: MoveKind;
  warehouseId: string;
  itemId: string;
  /** Base-unit quantity, more than zero (the kind gives the direction). */
  qty: string;
  /** The value received (in-kinds only); out-kinds are valued at the average. */
  value?: string;
  /** In-kinds without a value: taken in at the balance's current average (`rate_required` if empty). */
  atAverage?: boolean;
  /**
   * In-kinds: the value of an earlier move of the same `post` call (its index) — a transfer's
   * arrival at what left the source. All rows are locked first, so transfers never deadlock.
   */
  sameValueAs?: number;
  /** Where a refused move is reported (`lines[2].qty`). */
  path?: string;
  costCenterId?: string | null;
  source: { entity: string; id: string; lineId?: string | null; no?: string | null };
  note?: string | null;
}

export interface PostedMove {
  id: string;
  itemId: string;
  warehouseId: string;
  kind: MoveKind;
  qty: string;
  value: string;
  qtyAfter: string;
  valueAfter: string;
  costCenterId: string | null;
}

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

export function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

/** Runs a valuation rule, reporting its refusal at `path` (a document line). */
function atPath<T>(path: string | undefined, fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (path && e instanceof AppError && e.rule) throw rule(e.rule, e.message, path);
    throw e;
  }
}

const isIn = (kind: MoveKind) => (IN_KINDS as readonly string[]).includes(kind);
const keyOf = (m: { warehouseId: string; itemId: string }) => `${m.warehouseId}:${m.itemId}`;

export class StockService {
  private readonly now: () => Date;

  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date());
  }

  today(): string {
    return toBusinessDate(this.now());
  }

  // ---------------------------------------------------------------- masters

  /** A stock item (live), or `not_stock_item` for non-stock items and services. */
  async stockItem(repo: RepoContext, itemId: string, options: { active?: boolean } = {}) {
    const [item] = await repo.tx
      .select()
      .from(invItems)
      .where(and(eq(invItems.id, itemId), isNull(invItems.deletedAt)));
    if (!item) throw notFound('Item');
    if (item.itemType !== 'stock')
      throw rule('not_stock_item', `${item.code} is not kept in stock`, 'item_id');
    if (options.active !== false && !item.active)
      throw rule('item_inactive', `${item.code} is not active`, 'item_id');
    return item;
  }

  /** Any live item — stock, non-stock or service (purchase buys all three). */
  async item(repo: RepoContext, itemId: string, options: { active?: boolean } = {}) {
    const [item] = await repo.tx
      .select()
      .from(invItems)
      .where(and(eq(invItems.id, itemId), isNull(invItems.deletedAt)));
    if (!item) throw notFound('Item');
    if (options.active !== false && !item.active)
      throw rule('item_inactive', `${item.code} is not active`, 'item_id');
    return item;
  }

  /**
   * `qty` of the item in `uomId` (empty = base unit) as base units, refusing fractions of a
   * whole-only unit (`whole_units`) and units the item has no conversion for (`unit_not_set`).
   */
  async quantity(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
    qty: string,
    path = 'qty',
  ): Promise<{ baseQty: string; factor: string; uom: string }> {
    const unit = await this.unit(repo, item, uomId);
    if (unit.wholeOnly && !new Decimal(qty).isInteger())
      throw rule('whole_units', `${unit.code} is counted in whole units`, path);
    return { baseQty: toBase(qty, unit.factor), factor: unit.factor, uom: unit.code };
  }

  /** A warehouse or site of this company. */
  async warehouse(repo: RepoContext, id: string, options: { active?: boolean } = {}) {
    const [w] = await repo.tx
      .select()
      .from(invWarehouses)
      .where(
        and(
          eq(invWarehouses.id, id),
          eq(invWarehouses.companyId, companyOf(repo)),
          isNull(invWarehouses.deletedAt),
        ),
      );
    if (!w) throw notFound('Warehouse');
    if (options.active !== false && !w.active)
      throw rule('warehouse_inactive', `${w.name} is not active`, 'warehouse_id');
    return w;
  }

  /**
   * Base units in one `uomId` of the item (1 for the base unit or none); `unit_not_set` when the
   * item has no conversion for that unit. Also says whether quantities must be whole.
   */
  async unit(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
  ): Promise<{ factor: string; wholeOnly: boolean; code: string }> {
    const id = uomId ?? item.baseUomId;
    const [u] = await repo.tx
      .select({ code: invUoms.code, wholeOnly: invUoms.wholeOnly })
      .from(invUoms)
      .where(eq(invUoms.id, id));
    if (!u) throw notFound('Unit');
    if (id === item.baseUomId) return { factor: '1', ...u };
    const [conv] = await repo.tx
      .select({ factor: invItemUoms.factor })
      .from(invItemUoms)
      .where(
        and(
          eq(invItemUoms.itemId, item.id),
          eq(invItemUoms.uomId, id),
          isNull(invItemUoms.deletedAt),
        ),
      );
    if (!conv)
      throw rule(
        'unit_not_set',
        `${item.code} has no conversion for ${u.code}: add it on the item`,
        'uom_id',
      );
    return { factor: conv.factor, ...u };
  }

  /** A unit of measure (live): code, names, whole-only (P6-06: work order BOQ lines). */
  async uom(repo: RepoContext, id: string, options: { active?: boolean } = {}) {
    const [u] = await repo.tx
      .select({
        id: invUoms.id,
        code: invUoms.code,
        name: invUoms.name,
        nameBn: invUoms.nameBn,
        wholeOnly: invUoms.wholeOnly,
        active: invUoms.active,
      })
      .from(invUoms)
      .where(and(eq(invUoms.id, id), isNull(invUoms.deletedAt)));
    if (!u) throw notFound('Unit');
    if (options.active !== false && !u.active)
      throw rule('uom_inactive', `${u.code} is not active`, 'uom_id');
    return u;
  }

  /** Whether any move was ever made for the item (or in the warehouse). */
  async hasMoves(repo: RepoContext, where: { itemId?: string; warehouseId?: string }) {
    const [row] = await repo.tx
      .select({ id: invStockMoves.id })
      .from(invStockMoves)
      .where(
        and(
          where.itemId ? eq(invStockMoves.itemId, where.itemId) : undefined,
          where.warehouseId ? eq(invStockMoves.warehouseId, where.warehouseId) : undefined,
        ),
      )
      .limit(1);
    return Boolean(row);
  }

  // ---------------------------------------------------------------- balances

  /** Locks (creating if needed) the balance row of a warehouse and item. */
  private async lock(repo: RepoContext, warehouseId: string, itemId: string) {
    const companyId = companyOf(repo);
    await repo.tx
      .insert(invStockBalances)
      .values({
        id: newId(),
        tenantId: repo.tenantId,
        companyId,
        createdBy: repo.userId,
        updatedBy: repo.userId,
        warehouseId,
        itemId,
      })
      .onConflictDoNothing();
    const [row] = await repo.tx
      .select()
      .from(invStockBalances)
      .where(
        and(eq(invStockBalances.warehouseId, warehouseId), eq(invStockBalances.itemId, itemId)),
      )
      .for('update');
    return row!;
  }

  async balance(repo: RepoContext, warehouseId: string, itemId: string): Promise<Balance> {
    const [row] = await repo.tx
      .select({ qty: invStockBalances.qty, value: invStockBalances.value })
      .from(invStockBalances)
      .where(
        and(eq(invStockBalances.warehouseId, warehouseId), eq(invStockBalances.itemId, itemId)),
      );
    return row ? { qty: row.qty, value: row.value } : { qty: '0.0000', value: '0.00' };
  }

  /**
   * What `baseQty` of the item is worth here now (the average, to the paisa; null with nothing
   * on hand) — the estimate a draft shows; posting values under the row lock.
   */
  async estimate(repo: RepoContext, warehouseId: string, itemId: string, baseQty: string) {
    const b = await this.balance(repo, warehouseId, itemId);
    if (new Decimal(b.qty).lte(0)) return null;
    return new Decimal(baseQty).eq(b.qty)
      ? new Decimal(b.value).toFixed(2)
      : valueAtAverage(b, baseQty);
  }

  // ---------------------------------------------------------------- posting

  /**
   * Posts moves in the given order (lines of one document). Balance rows are locked first in a
   * fixed order; a move may not be dated before the last move of its item in that warehouse
   * (`backdated_move`), so running balances stay exact.
   */
  async post(repo: RepoContext, moves: readonly MoveInput[]): Promise<PostedMove[]> {
    const companyId = companyOf(repo);
    const keys = [...new Set(moves.map(keyOf))].sort();
    const balances = new Map<string, Awaited<ReturnType<StockService['lock']>>>();
    for (const k of keys) {
      const [w, i] = k.split(':') as [string, string];
      balances.set(k, await this.lock(repo, w, i));
    }
    const out: PostedMove[] = [];
    for (const m of moves) {
      const b = balances.get(keyOf(m))!;
      if (b.lastMoveDate && m.date < b.lastMoveDate)
        throw rule(
          'backdated_move',
          `The last movement of this item here is on ${b.lastMoveDate}: date this on or after it`,
          m.path ?? 'date',
        );
      const current = { qty: b.qty, value: b.value };
      const applied = atPath(m.path, () =>
        isIn(m.kind)
          ? applyIn(
              current,
              m.qty,
              m.sameValueAs !== undefined
                ? new Decimal(out[m.sameValueAs]!.value).abs().toFixed(2)
                : (m.value ?? (m.atAverage ? valueAtAverage(current, m.qty) : '0')),
            )
          : applyOut(current, m.qty),
      );
      const posted = await this.write(repo, companyId, m, applied, null);
      b.qty = applied.after.qty;
      b.value = applied.after.value;
      b.lastMoveDate = m.date;
      out.push(posted);
    }
    await this.save(repo, balances);
    return out;
  }

  /**
   * Reverses every live move of a source document (newest first) at the moves' own values,
   * dated `date` (default today, never before the item's last move). Returns the reversing moves.
   */
  async reverse(
    repo: RepoContext,
    source: { entity: string; id: string },
    options: { date?: string; note?: string | null } = {},
  ): Promise<PostedMove[]> {
    const companyId = companyOf(repo);
    const reversed = sql`exists (select 1 from inv_stock_moves r where r.reverses_id = ${invStockMoves.id})`;
    const live = await repo.tx
      .select()
      .from(invStockMoves)
      .where(
        and(
          eq(invStockMoves.sourceEntity, source.entity),
          eq(invStockMoves.sourceId, source.id),
          isNull(invStockMoves.reversesId),
          sql`not ${reversed}`,
        ),
      )
      .orderBy(desc(invStockMoves.seq));
    if (!live.length) return [];
    const keys = [...new Set(live.map(keyOf))].sort();
    const balances = new Map<string, Awaited<ReturnType<StockService['lock']>>>();
    for (const k of keys) {
      const [w, i] = k.split(':') as [string, string];
      balances.set(k, await this.lock(repo, w, i));
    }
    const out: PostedMove[] = [];
    for (const m of live) {
      const b = balances.get(keyOf(m))!;
      let date = options.date ?? this.today();
      if (b.lastMoveDate && date < b.lastMoveDate) date = b.lastMoveDate;
      const applied = applyReversal({ qty: b.qty, value: b.value }, m);
      const posted = await this.write(
        repo,
        companyId,
        {
          date,
          kind: m.kind as MoveKind,
          warehouseId: m.warehouseId,
          itemId: m.itemId,
          qty: applied.qty,
          costCenterId: m.costCenterId,
          source: {
            entity: m.sourceEntity,
            id: m.sourceId,
            lineId: m.sourceLineId,
            no: m.sourceNo,
          },
          note: options.note ?? null,
        },
        applied,
        m.id,
      );
      b.qty = applied.after.qty;
      b.value = applied.after.value;
      b.lastMoveDate = date;
      out.push(posted);
    }
    await this.save(repo, balances);
    return out;
  }

  private async write(
    repo: RepoContext,
    companyId: string,
    m: MoveInput,
    applied: ReturnType<typeof applyIn>,
    reversesId: string | null,
  ): Promise<PostedMove> {
    const id = newId();
    await repo.tx.insert(invStockMoves).values({
      id,
      tenantId: repo.tenantId,
      companyId,
      createdBy: repo.userId,
      updatedBy: repo.userId,
      moveDate: m.date,
      kind: m.kind,
      warehouseId: m.warehouseId,
      itemId: m.itemId,
      qty: applied.qty,
      value: applied.value,
      qtyAfter: applied.after.qty,
      valueAfter: applied.after.value,
      costCenterId: m.costCenterId ?? null,
      sourceEntity: m.source.entity,
      sourceId: m.source.id,
      sourceLineId: m.source.lineId ?? null,
      sourceNo: m.source.no ?? null,
      reversesId,
      note: m.note ?? null,
    });
    return {
      id,
      itemId: m.itemId,
      warehouseId: m.warehouseId,
      kind: m.kind,
      qty: applied.qty,
      value: applied.value,
      qtyAfter: applied.after.qty,
      valueAfter: applied.after.value,
      costCenterId: m.costCenterId ?? null,
    };
  }

  private async save(
    repo: RepoContext,
    balances: Map<string, Awaited<ReturnType<StockService['lock']>>>,
  ) {
    const now = this.now();
    for (const b of balances.values())
      await repo.tx
        .update(invStockBalances)
        .set({
          qty: b.qty,
          value: b.value,
          lastMoveDate: b.lastMoveDate,
          version: sql`${invStockBalances.version} + 1`,
          updatedAt: now,
          updatedBy: repo.userId,
        })
        .where(eq(invStockBalances.id, b.id));
  }

  // ---------------------------------------------------------------- reads

  /** What each warehouse of this company holds of an item, with the latest moves. */
  async itemStock(repo: RepoContext, itemId: string) {
    const companyId = companyOf(repo);
    const [item] = await repo.tx
      .select({
        id: invItems.id,
        code: invItems.code,
        name: invItems.name,
        itemType: invItems.itemType,
        reorderLevel: invItems.reorderLevel,
        uom: invUoms.code,
      })
      .from(invItems)
      .innerJoin(invUoms, eq(invUoms.id, invItems.baseUomId))
      .where(and(eq(invItems.id, itemId), isNull(invItems.deletedAt)));
    if (!item) throw notFound('Item');
    const rows = await repo.tx
      .select({
        warehouseId: invStockBalances.warehouseId,
        code: invWarehouses.code,
        name: invWarehouses.name,
        kind: invWarehouses.kind,
        qty: invStockBalances.qty,
        value: invStockBalances.value,
        lastMoveDate: invStockBalances.lastMoveDate,
      })
      .from(invStockBalances)
      .innerJoin(invWarehouses, eq(invWarehouses.id, invStockBalances.warehouseId))
      .where(and(eq(invStockBalances.itemId, itemId), eq(invStockBalances.companyId, companyId)))
      .orderBy(asc(invWarehouses.code));
    const moves = await repo.tx
      .select({
        id: invStockMoves.id,
        date: invStockMoves.moveDate,
        kind: invStockMoves.kind,
        warehouse: invWarehouses.code,
        qty: invStockMoves.qty,
        value: invStockMoves.value,
        qtyAfter: invStockMoves.qtyAfter,
        sourceNo: invStockMoves.sourceNo,
        reversal: sql<boolean>`${invStockMoves.reversesId} is not null`,
      })
      .from(invStockMoves)
      .innerJoin(invWarehouses, eq(invWarehouses.id, invStockMoves.warehouseId))
      .where(and(eq(invStockMoves.itemId, itemId), eq(invStockMoves.companyId, companyId)))
      .orderBy(desc(invStockMoves.seq))
      .limit(10);
    const qty = rows.reduce((s, r) => s.add(r.qty), new Decimal(0));
    const value = rows.reduce((s, r) => s.add(r.value), new Decimal(0));
    const total = { qty: qty.toFixed(4), value: value.toFixed(2) };
    return {
      item: { ...item, stocked: item.itemType === 'stock' },
      warehouses: rows.map((r) => ({ ...r, avgCost: averageCost(r) })),
      total: {
        ...total,
        avgCost: averageCost(total),
        belowReorder: item.reorderLevel !== null && qty.lte(item.reorderLevel),
      },
      moves,
    };
  }
}
