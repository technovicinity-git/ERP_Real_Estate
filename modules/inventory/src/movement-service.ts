// Issues, transfers, adjustments and stock counts (P6-05, 08-MODULES/purchase-inventory.md
// "Inventory"). Each is a document with lines, numbered when created (entity `numberSeries`),
// edited only as a draft and posted through its workflow:
//   - issue to a project (`inventory.stock_issue`, post): stock out of a warehouse or site at the
//     weighted average onto a cost centre — Dr project WIP / Cr inventory;
//   - transfer (`inventory.stock_transfer`, post): out of one place and into another of the
//     company at the same value (one step, no goods in transit) — a voucher only between cost
//     centres;
//   - adjustment (`inventory.stock_adjustment`, submit → approval): stock found (in at the rate
//     given, else the average) or lost, damaged, expired (out at the average) — against the
//     stock adjustment account;
//   - stock count (`inventory.stock_count`, submit → approval): "load" takes what the system holds
//     (base unit), people enter what they counted; the differences go in or out like an
//     adjustment.
// Approved documents post on the day of approval: their own date is when it happened, and a
// back-dated move would re-value stock already used since. Drafts show estimates at the current
// average; posting values every move under the balance row lock. Cancelling (a reason) reverses
// the moves and the voucher — refused once stock that came in has been used (`stock_used`).
import { AppError, Decimal } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

import {
  adjustmentJournal,
  countDifference,
  issueJournal,
  type JournalLine,
  total,
  transferJournal,
} from './movement-rules.js';
import { type AccountingPort, audit, type TransitionHookContext } from './opening-service.js';
import {
  invItems,
  invStockAdjustmentLines,
  invStockAdjustments,
  invStockBalances,
  invStockCountLines,
  invStockCounts,
  invStockIssueLines,
  invStockIssues,
  invStockTransferLines,
  invStockTransfers,
} from './schema.js';
import { companyOf, type MoveInput, type PostedMove, type StockService } from './stock-service.js';
import { lineValue } from './valuation.js';

export const MOVEMENT_ENTITIES = {
  issue: 'inventory.stock_issue',
  transfer: 'inventory.stock_transfer',
  adjustment: 'inventory.stock_adjustment',
  count: 'inventory.stock_count',
} as const;

export const MOVEMENT_DOC_TYPES = {
  issue: 'inv.issue',
  transfer: 'inv.transfer',
  adjustment: 'inv.adjustment',
  count: 'inv.count',
} as const;

/** Posting accounts (manifest `accountMappings`; company chart template defaults). */
export const MOVEMENT_MAPPINGS = {
  stock: 'inv.stock',
  wip: 'inv.project_wip',
  adjustment: 'inv.stock_adjustment',
} as const;

export const ADJUSTMENT_REASONS = [
  'damage',
  'loss',
  'expiry',
  'found',
  'correction',
  'other',
] as const;

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });

/** Rules of the stock service at a line's field. */
async function at<T>(path: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError && e.rule && !e.details?.length) throw rule(e.rule, e.message, path);
    throw e;
  }
}

const abs = (v: string) => new Decimal(v).abs().toFixed(2);

interface QtyLine {
  id: string;
  itemId: string;
  uomId: string | null;
  qty: string;
}

export class MovementService {
  constructor(
    private readonly stock: StockService,
    private readonly deps: { accounting: AccountingPort },
  ) {}

  // ---------------------------------------------------------------- shared

  /** A stock item line in base units (`not_stock_item`, `unit_not_set`, `whole_units`). */
  private async base(repo: RepoContext, l: QtyLine, path: string) {
    const item = await at(`${path}.item_id`, () => this.stock.stockItem(repo, l.itemId));
    const { baseQty } = await at(`${path}.uom_id`, () =>
      this.stock.quantity(repo, item, l.uomId, l.qty, `${path}.qty`),
    );
    return { item, baseQty };
  }

  /** Lines in base units, each item once (`duplicate_item`). */
  private async baseLines<L extends QtyLine>(repo: RepoContext, lines: readonly L[]) {
    const seen = new Set<string>();
    const out: (L & { baseQty: string; code: string })[] = [];
    for (const [i, l] of lines.entries()) {
      const path = `lines[${i}]`;
      const { item, baseQty } = await this.base(repo, l, path);
      if (seen.has(item.id))
        throw rule('duplicate_item', `${item.code} is on more than one line`, `${path}.item_id`);
      seen.add(item.id);
      out.push({ ...l, baseQty, code: item.code });
    }
    return out;
  }

  private async accounts(repo: RepoContext) {
    const a = this.deps.accounting;
    return {
      stock: await a.mapping(repo, MOVEMENT_MAPPINGS.stock),
      wip: await a.mapping(repo, MOVEMENT_MAPPINGS.wip),
      adjustment: await a.mapping(repo, MOVEMENT_MAPPINGS.adjustment),
    };
  }

  private async voucher(
    repo: RepoContext,
    input: { date: string; narration: string; entity: string; id: string; lines: JournalLine[] },
  ): Promise<string | null> {
    if (!input.lines.length) return null;
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: input.date,
      narration: input.narration,
      sourceEntity: input.entity,
      sourceId: input.id,
      lines: input.lines,
    });
    return v.voucherId;
  }

  private reason(ctx: TransitionHookContext, what: string) {
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', `Say why the ${what} is cancelled`, 'comment');
    return reason;
  }

  /** Reverses the moves and the voucher of a posted document. */
  private async undo(
    repo: RepoContext,
    entity: string,
    doc: { id: string; voucherId: string | null },
    reason: string,
  ) {
    const today = this.stock.today();
    await this.stock.reverse(repo, { entity, id: doc.id }, { date: today, note: reason });
    if (doc.voucherId) await this.deps.accounting.reverse(repo, doc.voucherId, reason);
    return today;
  }

  // ---------------------------------------------------------------- issue to a project

  private async issueRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(invStockIssues)
      .where(and(eq(invStockIssues.id, id), isNull(invStockIssues.deletedAt)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Stock issue not found');
    return row;
  }

  private issueLines(repo: RepoContext, issueId: string) {
    return repo.tx
      .select()
      .from(invStockIssueLines)
      .where(and(eq(invStockIssueLines.issueId, issueId), isNull(invStockIssueLines.deletedAt)))
      .orderBy(asc(invStockIssueLines.createdAt), asc(invStockIssueLines.id));
  }

  /** A draft's base quantities, estimated values and count; the project defaults to the place's. */
  async recomputeIssue(repo: RepoContext, id: string) {
    const doc = await this.issueRow(repo, id);
    if (doc.status !== 'draft') return;
    const warehouse = await this.stock.warehouse(repo, doc.warehouseId);
    const lines = await this.baseLines(repo, await this.issueLines(repo, id));
    const values: string[] = [];
    for (const l of lines) {
      const value = await this.stock.estimate(repo, warehouse.id, l.itemId, l.baseQty);
      if (value) values.push(value);
      await repo.tx
        .update(invStockIssueLines)
        .set({ baseQty: l.baseQty, value })
        .where(eq(invStockIssueLines.id, l.id));
    }
    await repo.tx
      .update(invStockIssues)
      .set({
        lineCount: lines.length,
        totalValue: total(values),
        costCenterId: doc.costCenterId ?? warehouse.costCenterId,
      })
      .where(eq(invStockIssues.id, id));
  }

  /** Workflow hook `inventory.issue.post`. */
  async postIssue(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.issueRow(repo, ctx.recordId, true);
    if (doc.postedOn) throw rule('already_posted', `${doc.docNo ?? 'The issue'} is already posted`);
    const warehouse = await this.stock.warehouse(repo, doc.warehouseId, { active: false });
    const project = doc.costCenterId ?? warehouse.costCenterId;
    const lines = await this.baseLines(repo, await this.issueLines(repo, doc.id));
    if (!lines.length) throw rule('no_lines', 'Add what is issued', 'lines');
    const docNo = doc.docNo ?? '';
    const moves = await this.stock.post(
      repo,
      lines.map((l, i) => ({
        date: doc.issueDate,
        kind: 'issue' as const,
        warehouseId: warehouse.id,
        itemId: l.itemId,
        qty: l.baseQty,
        costCenterId: project,
        source: { entity: MOVEMENT_ENTITIES.issue, id: doc.id, lineId: l.id, no: docNo },
        path: `lines[${i}].qty`,
      })),
    );
    await this.saveLineValues(repo, invStockIssueLines, lines, moves);
    const value = total(moves.map((m) => abs(m.value)));
    const narration = `Stock issue ${docNo} · ${warehouse.code}`;
    const accounts = await this.accounts(repo);
    const voucherId = await this.voucher(repo, {
      date: doc.issueDate,
      narration,
      entity: MOVEMENT_ENTITIES.issue,
      id: doc.id,
      lines: issueJournal({
        accounts,
        warehouseCostCenterId: warehouse.costCenterId,
        projectCostCenterId: project,
        value,
        narration,
      }),
    });
    await repo.tx
      .update(invStockIssues)
      .set({ totalValue: value, voucherId, postedOn: this.stock.today(), costCenterId: project })
      .where(eq(invStockIssues.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.issue, doc.id, {
      to: 'posted',
      docNo,
      total: value,
    });
  }

  /** Workflow hook `inventory.issue.cancel`: the stock comes back, the voucher is reversed. */
  async cancelIssue(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.issueRow(repo, ctx.recordId, true);
    if (!doc.postedOn || doc.cancelledOn) return;
    const reason = this.reason(ctx, 'issue');
    const today = await this.undo(repo, MOVEMENT_ENTITIES.issue, doc, reason);
    await repo.tx
      .update(invStockIssues)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(invStockIssues.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.issue, doc.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- transfer

  private async transferRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(invStockTransfers)
      .where(and(eq(invStockTransfers.id, id), isNull(invStockTransfers.deletedAt)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Stock transfer not found');
    return row;
  }

  private transferLines(repo: RepoContext, transferId: string) {
    return repo.tx
      .select()
      .from(invStockTransferLines)
      .where(
        and(
          eq(invStockTransferLines.transferId, transferId),
          isNull(invStockTransferLines.deletedAt),
        ),
      )
      .orderBy(asc(invStockTransferLines.createdAt), asc(invStockTransferLines.id));
  }

  /** Two places of this company, not the same one (`same_place`). */
  async transferPlaces(repo: RepoContext, fromId: string, toId: string) {
    if (fromId === toId)
      throw rule('same_place', 'Transfer to another warehouse or site', 'to_warehouse_id');
    const from = await at('from_warehouse_id', () => this.stock.warehouse(repo, fromId));
    const to = await at('to_warehouse_id', () => this.stock.warehouse(repo, toId));
    return { from, to };
  }

  async recomputeTransfer(repo: RepoContext, id: string) {
    const doc = await this.transferRow(repo, id);
    if (doc.status !== 'draft') return;
    const { from } = await this.transferPlaces(repo, doc.fromWarehouseId, doc.toWarehouseId);
    const lines = await this.baseLines(repo, await this.transferLines(repo, id));
    const values: string[] = [];
    for (const l of lines) {
      const value = await this.stock.estimate(repo, from.id, l.itemId, l.baseQty);
      if (value) values.push(value);
      await repo.tx
        .update(invStockTransferLines)
        .set({ baseQty: l.baseQty, value })
        .where(eq(invStockTransferLines.id, l.id));
    }
    await repo.tx
      .update(invStockTransfers)
      .set({ lineCount: lines.length, totalValue: total(values) })
      .where(eq(invStockTransfers.id, id));
  }

  /** Workflow hook `inventory.transfer.post`: out of one place, in at the same value. */
  async postTransfer(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.transferRow(repo, ctx.recordId, true);
    if (doc.postedOn)
      throw rule('already_posted', `${doc.docNo ?? 'The transfer'} is already posted`);
    const { from, to } = await this.transferPlaces(repo, doc.fromWarehouseId, doc.toWarehouseId);
    const lines = await this.baseLines(repo, await this.transferLines(repo, doc.id));
    if (!lines.length) throw rule('no_lines', 'Add what is transferred', 'lines');
    const docNo = doc.docNo ?? '';
    const source = (lineId: string) => ({
      entity: MOVEMENT_ENTITIES.transfer,
      id: doc.id,
      lineId,
      no: docNo,
    });
    const moves: MoveInput[] = [];
    for (const [i, l] of lines.entries()) {
      moves.push({
        date: doc.transferDate,
        kind: 'transfer_out',
        warehouseId: from.id,
        itemId: l.itemId,
        qty: l.baseQty,
        costCenterId: from.costCenterId,
        source: source(l.id),
        path: `lines[${i}].qty`,
      });
      moves.push({
        date: doc.transferDate,
        kind: 'transfer_in',
        warehouseId: to.id,
        itemId: l.itemId,
        qty: l.baseQty,
        sameValueAs: moves.length - 1,
        costCenterId: to.costCenterId,
        source: source(l.id),
        path: `lines[${i}].qty`,
      });
    }
    const posted = await this.stock.post(repo, moves);
    const outs = posted.filter((m) => m.kind === 'transfer_out');
    await this.saveLineValues(repo, invStockTransferLines, lines, outs);
    const value = total(outs.map((m) => abs(m.value)));
    const narration = `Stock transfer ${docNo} · ${from.code} → ${to.code}`;
    const voucherId = await this.voucher(repo, {
      date: doc.transferDate,
      narration,
      entity: MOVEMENT_ENTITIES.transfer,
      id: doc.id,
      lines: transferJournal({
        stockAccount: await this.deps.accounting.mapping(repo, MOVEMENT_MAPPINGS.stock),
        fromCostCenterId: from.costCenterId,
        toCostCenterId: to.costCenterId,
        value,
        narration,
      }),
    });
    await repo.tx
      .update(invStockTransfers)
      .set({ totalValue: value, voucherId, postedOn: this.stock.today() })
      .where(eq(invStockTransfers.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.transfer, doc.id, {
      to: 'posted',
      docNo,
      total: value,
    });
  }

  /** Workflow hook `inventory.transfer.cancel`: refused once the stock was used at the destination. */
  async cancelTransfer(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.transferRow(repo, ctx.recordId, true);
    if (!doc.postedOn || doc.cancelledOn) return;
    const reason = this.reason(ctx, 'transfer');
    const today = await this.undo(repo, MOVEMENT_ENTITIES.transfer, doc, reason);
    await repo.tx
      .update(invStockTransfers)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(invStockTransfers.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.transfer, doc.id, {
      to: 'cancelled',
      reason,
    });
  }

  // ---------------------------------------------------------------- adjustment

  private async adjustmentRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(invStockAdjustments)
      .where(and(eq(invStockAdjustments.id, id), isNull(invStockAdjustments.deletedAt)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Stock adjustment not found');
    return row;
  }

  private adjustmentLines(repo: RepoContext, adjustmentId: string) {
    return repo.tx
      .select()
      .from(invStockAdjustmentLines)
      .where(
        and(
          eq(invStockAdjustmentLines.adjustmentId, adjustmentId),
          isNull(invStockAdjustmentLines.deletedAt),
        ),
      )
      .orderBy(asc(invStockAdjustmentLines.createdAt), asc(invStockAdjustmentLines.id));
  }

  async recomputeAdjustment(repo: RepoContext, id: string) {
    const doc = await this.adjustmentRow(repo, id);
    if (doc.status !== 'draft') return;
    const warehouse = await this.stock.warehouse(repo, doc.warehouseId);
    const lines = await this.adjustmentBaseLines(repo, await this.adjustmentLines(repo, id));
    const ins: string[] = [];
    const outs: string[] = [];
    for (const l of lines) {
      const value =
        l.direction === 'in' && l.rate !== null
          ? lineValue(l.qty, l.rate)
          : await this.stock.estimate(repo, warehouse.id, l.itemId, l.baseQty);
      if (value) (l.direction === 'in' ? ins : outs).push(value);
      await repo.tx
        .update(invStockAdjustmentLines)
        .set({ baseQty: l.baseQty, value })
        .where(eq(invStockAdjustmentLines.id, l.id));
    }
    await repo.tx
      .update(invStockAdjustments)
      .set({ lineCount: lines.length, valueIn: total(ins), valueOut: total(outs) })
      .where(eq(invStockAdjustments.id, id));
  }

  /** Each item once per direction (an item may be both found and damaged). */
  private async adjustmentBaseLines<L extends QtyLine & { direction: string; rate: string | null }>(
    repo: RepoContext,
    lines: readonly L[],
  ) {
    const seen = new Set<string>();
    const out: (L & { baseQty: string })[] = [];
    for (const [i, l] of lines.entries()) {
      const path = `lines[${i}]`;
      const { item, baseQty } = await this.base(repo, l, path);
      const key = `${item.id}:${l.direction}`;
      if (seen.has(key))
        throw rule('duplicate_item', `${item.code} is on more than one line`, `${path}.item_id`);
      seen.add(key);
      if (l.direction === 'out' && l.rate !== null)
        throw rule(
          'rate_not_for_out',
          'Stock going out is valued at its average cost: leave the rate empty',
          `${path}.rate`,
        );
      out.push({ ...l, baseQty });
    }
    return out;
  }

  /** Workflow hook `inventory.adjustment.post` (after approval), dated the day it is approved. */
  async postAdjustment(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.adjustmentRow(repo, ctx.recordId, true);
    if (doc.postedOn)
      throw rule('already_posted', `${doc.docNo ?? 'The adjustment'} is already posted`);
    const warehouse = await this.stock.warehouse(repo, doc.warehouseId, { active: false });
    const lines = await this.adjustmentBaseLines(repo, await this.adjustmentLines(repo, doc.id));
    if (!lines.length) throw rule('no_lines', 'Add what is adjusted', 'lines');
    const date = this.stock.today();
    const docNo = doc.docNo ?? '';
    const moves = await this.stock.post(
      repo,
      lines.map((l, i) => ({
        date,
        kind: l.direction === 'in' ? ('adjustment_in' as const) : ('adjustment_out' as const),
        warehouseId: warehouse.id,
        itemId: l.itemId,
        qty: l.baseQty,
        ...(l.direction === 'in'
          ? l.rate !== null
            ? { value: lineValue(l.qty, l.rate) }
            : { atAverage: true }
          : {}),
        costCenterId: warehouse.costCenterId,
        source: { entity: MOVEMENT_ENTITIES.adjustment, id: doc.id, lineId: l.id, no: docNo },
        note: doc.reason,
        path: `lines[${i}].${l.direction === 'in' && l.rate === null ? 'rate' : 'qty'}`,
      })),
    );
    await this.saveLineValues(repo, invStockAdjustmentLines, lines, moves);
    const valueIn = total(moves.filter((m) => m.kind === 'adjustment_in').map((m) => m.value));
    const valueOut = total(
      moves.filter((m) => m.kind === 'adjustment_out').map((m) => abs(m.value)),
    );
    const narration = `Stock adjustment ${docNo} · ${warehouse.code} · ${doc.reason}`;
    const accounts = await this.accounts(repo);
    const voucherId = await this.voucher(repo, {
      date,
      narration,
      entity: MOVEMENT_ENTITIES.adjustment,
      id: doc.id,
      lines: adjustmentJournal({
        accounts,
        costCenterId: warehouse.costCenterId,
        valueIn,
        valueOut,
        narration,
      }),
    });
    await repo.tx
      .update(invStockAdjustments)
      .set({ valueIn, valueOut, voucherId, postedOn: date })
      .where(eq(invStockAdjustments.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.adjustment, doc.id, {
      to: 'posted',
      docNo,
      valueIn,
      valueOut,
    });
  }

  async cancelAdjustment(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.adjustmentRow(repo, ctx.recordId, true);
    if (!doc.postedOn || doc.cancelledOn) return;
    const reason = this.reason(ctx, 'adjustment');
    const today = await this.undo(repo, MOVEMENT_ENTITIES.adjustment, doc, reason);
    await repo.tx
      .update(invStockAdjustments)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(invStockAdjustments.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.adjustment, doc.id, {
      to: 'cancelled',
      reason,
    });
  }

  // ---------------------------------------------------------------- stock count

  private async countRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(invStockCounts)
      .where(and(eq(invStockCounts.id, id), isNull(invStockCounts.deletedAt)));
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Stock count not found');
    return row;
  }

  countLines(repo: RepoContext, countId: string) {
    return repo.tx
      .select()
      .from(invStockCountLines)
      .where(and(eq(invStockCountLines.countId, countId), isNull(invStockCountLines.deletedAt)))
      .orderBy(asc(invStockCountLines.createdAt), asc(invStockCountLines.id));
  }

  /**
   * "Load": every item the warehouse holds (of the category, when one is chosen) with what the
   * system holds now. Lines already there keep what was counted; their system quantity is taken
   * again, so the count compares with the stock when it was loaded.
   */
  async loadCount(repo: RepoContext, id: string) {
    const doc = await this.countRow(repo, id, true);
    if (doc.status !== 'draft') throw rule('count_not_draft', 'Only a draft count is loaded');
    await this.stock.warehouse(repo, doc.warehouseId);
    const held = await repo.tx
      .select({ itemId: invStockBalances.itemId, qty: invStockBalances.qty })
      .from(invStockBalances)
      .innerJoin(invItems, eq(invItems.id, invStockBalances.itemId))
      .where(
        and(
          eq(invStockBalances.warehouseId, doc.warehouseId),
          eq(invStockBalances.companyId, companyOf(repo)),
          doc.categoryId ? eq(invItems.categoryId, doc.categoryId) : undefined,
        ),
      )
      .orderBy(asc(invItems.code));
    const existing = new Map((await this.countLines(repo, id)).map((l) => [l.itemId, l]));
    let added = 0;
    for (const h of held) {
      if (new Decimal(h.qty).lte(0) && !existing.has(h.itemId)) continue;
      const line = existing.get(h.itemId);
      if (line) {
        await repo.tx
          .update(invStockCountLines)
          .set({ systemQty: h.qty })
          .where(eq(invStockCountLines.id, line.id));
        continue;
      }
      await repo.tx.insert(invStockCountLines).values({
        id: newId(),
        tenantId: repo.tenantId,
        companyId: companyOf(repo),
        createdBy: repo.userId,
        updatedBy: repo.userId,
        countId: id,
        itemId: h.itemId,
        systemQty: h.qty,
      });
      added++;
    }
    // Lines of items the warehouse no longer has any record of: the system holds nothing.
    const heldIds = new Set(held.map((h) => h.itemId));
    for (const l of existing.values())
      if (!heldIds.has(l.itemId))
        await repo.tx
          .update(invStockCountLines)
          .set({ systemQty: '0.0000' })
          .where(eq(invStockCountLines.id, l.id));
    await repo.tx
      .update(invStockCounts)
      .set({ loadedAt: new Date() })
      .where(eq(invStockCounts.id, id));
    await this.recomputeCount(repo, id);
    await audit(repo, 'update', MOVEMENT_ENTITIES.count, id, { loaded: true, added });
    const lines = await this.countLines(repo, id);
    return { added, lines: lines.length };
  }

  /** Differences, estimated values and counters of a draft; new lines take the system's quantity. */
  async recomputeCount(repo: RepoContext, id: string) {
    const doc = await this.countRow(repo, id);
    if (doc.status !== 'draft') return;
    const lines = await this.countLines(repo, id);
    const seen = new Set<string>();
    let uncounted = 0;
    let differences = 0;
    const shortages: string[] = [];
    const excesses: string[] = [];
    for (const [i, l] of lines.entries()) {
      const path = `lines[${i}]`;
      const item = await at(`${path}.item_id`, () => this.stock.stockItem(repo, l.itemId));
      if (seen.has(item.id))
        throw rule('duplicate_item', `${item.code} is on more than one line`, `${path}.item_id`);
      seen.add(item.id);
      const systemQty =
        l.systemQty ?? (await this.stock.balance(repo, doc.warehouseId, l.itemId)).qty;
      const diff = countDifference(systemQty, l.countedQty);
      if (diff === null) uncounted++;
      let value: string | null = null;
      if (diff !== null && !new Decimal(diff).isZero()) {
        differences++;
        const qty = new Decimal(diff).abs().toFixed(4);
        value =
          new Decimal(diff).gt(0) && l.rate !== null
            ? lineValue(qty, l.rate)
            : await this.stock.estimate(repo, doc.warehouseId, l.itemId, qty);
        if (value) (new Decimal(diff).gt(0) ? excesses : shortages).push(value);
      }
      await repo.tx
        .update(invStockCountLines)
        .set({ systemQty, differenceQty: diff, value })
        .where(eq(invStockCountLines.id, l.id));
    }
    await repo.tx
      .update(invStockCounts)
      .set({
        lineCount: lines.length,
        uncountedCount: uncounted,
        differenceCount: differences,
        shortageValue: total(shortages),
        excessValue: total(excesses),
      })
      .where(eq(invStockCounts.id, id));
  }

  /** Workflow hook `inventory.count.post` (after approval): the differences in and out. */
  async postCount(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.countRow(repo, ctx.recordId, true);
    if (doc.postedOn) throw rule('already_posted', `${doc.docNo ?? 'The count'} is already posted`);
    const warehouse = await this.stock.warehouse(repo, doc.warehouseId, { active: false });
    const lines = await this.countLines(repo, doc.id);
    if (!lines.length) throw rule('no_lines', 'Load or add the items counted', 'lines');
    const date = this.stock.today();
    const docNo = doc.docNo ?? '';
    const moves: MoveInput[] = [];
    const moved: typeof lines = [];
    for (const [i, l] of lines.entries()) {
      const diff = countDifference(l.systemQty, l.countedQty);
      if (diff === null)
        throw rule(
          'not_counted',
          'Enter what was counted, or remove the line',
          `lines[${i}].counted_qty`,
        );
      const d = new Decimal(diff);
      if (d.isZero()) continue;
      const excess = d.gt(0);
      moves.push({
        date,
        kind: excess ? 'adjustment_in' : 'adjustment_out',
        warehouseId: warehouse.id,
        itemId: l.itemId,
        qty: d.abs().toFixed(4),
        ...(excess
          ? l.rate !== null
            ? { value: lineValue(d.abs(), l.rate) }
            : { atAverage: true }
          : {}),
        costCenterId: warehouse.costCenterId,
        source: { entity: MOVEMENT_ENTITIES.count, id: doc.id, lineId: l.id, no: docNo },
        note: 'stock count',
        path: `lines[${i}].${excess && l.rate === null ? 'rate' : 'counted_qty'}`,
      });
      moved.push(l);
    }
    const posted = moves.length ? await this.stock.post(repo, moves) : [];
    for (const [i, m] of posted.entries())
      await repo.tx
        .update(invStockCountLines)
        .set({ value: abs(m.value) })
        .where(eq(invStockCountLines.id, moved[i]!.id));
    const excessValue = total(posted.filter((m) => m.kind === 'adjustment_in').map((m) => m.value));
    const shortageValue = total(
      posted.filter((m) => m.kind === 'adjustment_out').map((m) => abs(m.value)),
    );
    const narration = `Stock count ${docNo} · ${warehouse.code}`;
    const accounts = await this.accounts(repo);
    const voucherId = await this.voucher(repo, {
      date,
      narration,
      entity: MOVEMENT_ENTITIES.count,
      id: doc.id,
      lines: adjustmentJournal({
        accounts,
        costCenterId: warehouse.costCenterId,
        valueIn: excessValue,
        valueOut: shortageValue,
        narration,
      }),
    });
    await repo.tx
      .update(invStockCounts)
      .set({ shortageValue, excessValue, voucherId, postedOn: date })
      .where(eq(invStockCounts.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.count, doc.id, {
      to: 'posted',
      docNo,
      shortageValue,
      excessValue,
    });
  }

  async cancelCount(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const doc = await this.countRow(repo, ctx.recordId, true);
    if (!doc.postedOn || doc.cancelledOn) return;
    const reason = this.reason(ctx, 'count');
    const today = await this.undo(repo, MOVEMENT_ENTITIES.count, doc, reason);
    await repo.tx
      .update(invStockCounts)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(invStockCounts.id, doc.id));
    await audit(repo, 'transition', MOVEMENT_ENTITIES.count, doc.id, {
      to: 'cancelled',
      reason,
    });
  }

  /** What each count line held when loaded (the hook refuses a client changing it). */
  async countSnapshot(repo: RepoContext, id: string) {
    return new Map((await this.countLines(repo, id)).map((l) => [l.id, l.systemQty]));
  }

  // ---------------------------------------------------------------- helpers

  /** Posted base quantities and values back onto the lines (moves are in line order). */
  private async saveLineValues(
    repo: RepoContext,
    table:
      typeof invStockIssueLines | typeof invStockTransferLines | typeof invStockAdjustmentLines,
    lines: readonly { id: string; baseQty: string }[],
    moves: readonly PostedMove[],
  ) {
    for (const [i, l] of lines.entries())
      await repo.tx
        .update(table)
        .set({ baseQty: l.baseQty, value: abs(moves[i]!.value) })
        .where(eq(table.id, l.id));
  }
}
