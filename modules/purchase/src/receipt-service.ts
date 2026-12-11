// Goods receipts (P6-04, 08-MODULES/purchase-inventory.md "Purchase"): what a supplier delivered
// against an approved purchase order, recorded at the warehouse or site the order delivers to.
// Lines are the order's, in the order line's unit: received, accepted and rejected (with a
// reason). Posting (workflow `pur_grn`, transition `post`):
//   - locks the order lines in a fixed order and refuses more than was ordered (plus the receipt
//     tolerance setting) — `over_receipt`;
//   - values the accepted quantity at the order's net price (discount off, VAT not included) as
//     the cumulative share of the line, so a line's receipts add up to its net amount exactly;
//   - stock items go into stock (receipt moves at that value) — or, at a project site with
//     `purchase.site_receipts_to_wip` on, straight into the project's work in progress (no
//     stock kept, P6-05); non-stock items and services are charged to the purchase expense on
//     the receiving place's cost centre;
//   - posts Dr inventory / purchase expense, Cr GRN clearing (party = supplier); supplier bills
//     clear it (bill-service.ts).
// Cancelling a posted receipt (a reason) reverses its stock and voucher, refused once billed.
import { Decimal, toBusinessDate } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';

import {
  audit,
  companyOf,
  type InventoryPort,
  notFound,
  type NumberIssuer,
  type PartyPort,
  rule,
  stamp,
  touched,
  type TransitionHookContext,
} from './purchase-service.js';
import { lineAmounts, netRate, progressOf, proportionalValue, receiptJournal } from './rules.js';
import {
  purBillLines,
  purBills,
  purGrnLines,
  purGrns,
  purOrderLines,
  purOrders,
} from './schema.js';

export const RECEIPT_ENTITY = 'purchase.grn';
export const BILL_ENTITY = 'purchase.bill';
export const RECEIPT_DOC_TYPE = 'pur.grn';
export const BILL_DOC_TYPE = 'pur.bill';

/** Posting accounts (manifest `accountMappings`; company chart template defaults). */
export const PURCHASE_MAPPINGS = {
  stock: 'inv.stock',
  clearing: 'pur.grn_clearing',
  expense: 'pur.purchase_expense',
  variance: 'pur.price_variance',
  vatInput: 'pur.vat_input',
  vds: 'pur.vds_payable',
  tds: 'pur.tds_payable',
  supplierPayable: 'pur.supplier_payable',
  contractorPayable: 'pur.contractor_payable',
  /** Declared by inventory (issues to projects); sites receiving straight into the work. */
  wip: 'inv.project_wip',
} as const;

/** Settings keys of receiving and billing. */
export const RECEIVING_SETTINGS = {
  receiptTolerance: 'purchase.receipt_tolerance_pct',
  priceTolerance: 'purchase.bill_price_tolerance_pct',
  vdsGoods: 'purchase.vds_goods_pct',
  vdsServices: 'purchase.vds_services_pct',
  tdsGoods: 'purchase.tds_goods_pct',
  tdsServices: 'purchase.tds_services_pct',
  /** Boolean: stock items received at a project site go straight into its work in progress. */
  siteToWip: 'purchase.site_receipts_to_wip',
} as const;

/** inventory's stock ledger (structural, AGENTS §3 rule 14). */
export interface StockPort {
  post(
    repo: RepoContext,
    moves: readonly {
      date: string;
      kind: 'receipt';
      warehouseId: string;
      itemId: string;
      qty: string;
      value?: string;
      costCenterId?: string | null;
      source: { entity: string; id: string; lineId?: string | null; no?: string | null };
      note?: string | null;
    }[],
  ): Promise<unknown>;
  reverse(
    repo: RepoContext,
    source: { entity: string; id: string },
    options?: { date?: string; note?: string | null },
  ): Promise<unknown>;
}

/** accounting's public service (structural). */
export interface AccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal';
      postingDate: string;
      narration?: string | null;
      partyId?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: {
        accountId: string;
        partyId?: string | null;
        costCenterId?: string | null;
        debit?: string | null;
        credit?: string | null;
        narration?: string | null;
      }[];
    },
  ): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
  accountNames(
    repo: RepoContext,
    ids: readonly string[],
  ): Promise<Map<string, { code: string; name: string; nameBn: string | null }>>;
}

export interface ReceivingDeps {
  inventory: InventoryPort;
  stock: StockPort;
  accounting: AccountingPort;
  parties: PartyPort;
  numbering: NumberIssuer;
  /** Settings in force for a tenant. */
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

/** A percentage setting (0–100), else the fallback. */
export function pctSetting(value: unknown, fallback = '0'): string {
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  try {
    const d = new Decimal(raw || fallback);
    return d.isFinite() && d.gte(0) && d.lte(100) ? d.toFixed(2) : new Decimal(fallback).toFixed(2);
  } catch {
    return new Decimal(fallback).toFixed(2);
  }
}

type OrderLine = typeof purOrderLines.$inferSelect;

/** A number field of a saved row as text (absent or not a number → 0). */
const numText = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '0');

/** Shared reads of the receiving side (receipts and bills). */
export class ReceivingBase {
  protected readonly now: () => Date;

  constructor(protected readonly deps: ReceivingDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  today(): string {
    return toBusinessDate(this.now());
  }

  protected async setting(repo: RepoContext, key: string, fallback = '0') {
    const values = (await this.deps.settings?.(repo.tenantId)) ?? {};
    return pctSetting(values[key], fallback);
  }

  /** A yes/no setting (false unless set to true). */
  protected async flag(repo: RepoContext, key: string) {
    const values = (await this.deps.settings?.(repo.tenantId)) ?? {};
    return values[key] === true || values[key] === 'true';
  }

  protected async orderRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purOrders)
      .where(
        and(
          eq(purOrders.id, id),
          eq(purOrders.companyId, companyOf(repo)),
          isNull(purOrders.deletedAt),
        ),
      );
    const [o] = lock ? await q.for('update') : await q;
    if (!o) throw notFound('Purchase order');
    return o;
  }

  protected async orderLines(repo: RepoContext, orderId: string) {
    return repo.tx
      .select()
      .from(purOrderLines)
      .where(and(eq(purOrderLines.orderId, orderId), isNull(purOrderLines.deletedAt)))
      .orderBy(asc(purOrderLines.createdAt), asc(purOrderLines.id));
  }

  /** Order lines locked for update in id order (no deadlocks between documents). */
  protected async lockOrderLines(repo: RepoContext, ids: readonly string[]) {
    const out = new Map<string, OrderLine>();
    for (const id of [...new Set(ids)].sort()) {
      const [l] = await repo.tx
        .select()
        .from(purOrderLines)
        .where(and(eq(purOrderLines.id, id), isNull(purOrderLines.deletedAt)))
        .for('update');
      if (!l) throw notFound('Order line');
      out.set(id, l);
    }
    return out;
  }

  /** The order line's item and how many base units one of its unit is. */
  protected async lineUnit(repo: RepoContext, l: { itemId: string; uomId: string | null }) {
    const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
    const unit = await this.deps.inventory.unit(repo, item, l.uomId);
    return { item, unit };
  }

  /** The order line's net amount (gross less discount, before VAT). */
  protected orderNet(l: OrderLine) {
    const a = lineAmounts({ qty: l.qty, rate: l.rate, discountPct: l.discountPct });
    return new Decimal(a.gross).sub(a.discount).toFixed(2);
  }

  /** Order line ids with a posted receipt line (they are billed through receipts only). */
  protected async receivedLineIds(repo: RepoContext, orderLineIds: readonly string[]) {
    if (!orderLineIds.length) return new Set<string>();
    const rows = await repo.tx
      .select({ id: purGrnLines.orderLineId })
      .from(purGrnLines)
      .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
      .where(
        and(
          inArray(purGrnLines.orderLineId, [...orderLineIds]),
          isNull(purGrnLines.deletedAt),
          isNull(purGrns.deletedAt),
          eq(purGrns.status, 'posted'),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** Order line ids billed without a receipt on a bill that is not cancelled. */
  protected async directlyBilledLineIds(repo: RepoContext, orderLineIds: readonly string[]) {
    if (!orderLineIds.length) return new Set<string>();
    const rows = await repo.tx
      .select({ id: purBillLines.orderLineId })
      .from(purBillLines)
      .innerJoin(purBills, eq(purBills.id, purBillLines.billId))
      .where(
        and(
          inArray(purBillLines.orderLineId, [...orderLineIds]),
          isNull(purBillLines.grnLineId),
          isNull(purBillLines.deletedAt),
          isNull(purBills.deletedAt),
          ne(purBills.status, 'cancelled'),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  /** Receipt and billing progress of the order (after a receipt or bill posts or is cancelled). */
  protected async refreshOrderProgress(repo: RepoContext, orderId: string) {
    const lines = await this.orderLines(repo, orderId);
    // Services and non-stock items billed without a receipt count as delivered when billed.
    const direct = await this.directlyBilledLineIds(
      repo,
      lines.map((l) => l.id),
    );
    const receiptStatus = progressOf(
      lines.map((l) => ({
        target: l.baseQty,
        done: direct.has(l.id) ? l.billedQty : l.receivedQty,
      })),
      ['none', 'partial', 'received'] as const,
    );
    const billStatus = progressOf(
      lines.map((l) => ({ target: l.baseQty, done: l.billedQty })),
      ['none', 'partial', 'billed'] as const,
    );
    await repo.tx
      .update(purOrders)
      .set({ receiptStatus, billStatus, ...touched(repo) })
      .where(eq(purOrders.id, orderId));
  }
}

export class ReceiptService extends ReceivingBase {
  private async grnRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purGrns)
      .where(
        and(eq(purGrns.id, id), eq(purGrns.companyId, companyOf(repo)), isNull(purGrns.deletedAt)),
      );
    const [g] = lock ? await q.for('update') : await q;
    if (!g) throw notFound('Goods receipt');
    return g;
  }

  private async grnLines(repo: RepoContext, grnId: string) {
    return repo.tx
      .select()
      .from(purGrnLines)
      .where(and(eq(purGrnLines.grnId, grnId), isNull(purGrnLines.deletedAt)))
      .orderBy(asc(purGrnLines.createdAt), asc(purGrnLines.id));
  }

  /** An approved order goods can be received on (`order_not_open`). */
  async openOrder(repo: RepoContext, orderId: string, path = 'order_id') {
    const o = await this.orderRow(repo, orderId);
    if (o.status !== 'approved')
      throw rule(
        'order_not_open',
        `${o.docNo ?? 'The purchase order'} is not approved and open for receiving`,
        path,
      );
    return o;
  }

  /** What is still to come per order line, in the line's unit (lines billed directly excluded). */
  private async openLines(repo: RepoContext, orderId: string) {
    const lines = await this.orderLines(repo, orderId);
    const direct = await this.directlyBilledLineIds(
      repo,
      lines.map((l) => l.id),
    );
    const out: { line: OrderLine; qty: string }[] = [];
    for (const l of lines) {
      if (direct.has(l.id)) continue;
      const left = new Decimal(l.baseQty ?? 0).sub(l.receivedQty);
      if (left.lte(0)) continue;
      const { unit } = await this.lineUnit(repo, l);
      const qty = left.div(unit.factor).toDecimalPlaces(4, Decimal.ROUND_DOWN);
      if (qty.gt(0)) out.push({ line: l, qty: qty.toFixed(4) });
    }
    return out;
  }

  /** A draft receipt of what is still to come on an approved order (07 §4.u3). */
  async createForOrder(repo: RepoContext, orderId: string) {
    const o = await this.openOrder(repo, orderId);
    const open = await this.openLines(repo, o.id);
    if (!open.length) throw rule('nothing_to_receive', 'Everything on this order has arrived');
    const id = newId();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: RECEIPT_DOC_TYPE,
        date: this.today(),
      })
    ).number;
    await repo.tx.insert(purGrns).values({
      id,
      ...stamp(repo),
      docNo,
      grnDate: this.today(),
      orderId: o.id,
      supplierId: o.supplierId,
      warehouseId: o.warehouseId,
    });
    await this.insertLines(repo, id, open);
    await this.recompute(repo, id);
    await audit(repo, 'create', RECEIPT_ENTITY, id, { docNo, orderId: o.id });
    return { id, docNo };
  }

  private async insertLines(
    repo: RepoContext,
    grnId: string,
    open: readonly { line: OrderLine; qty: string }[],
  ) {
    if (!open.length) return;
    await repo.tx.insert(purGrnLines).values(
      open.map(({ line, qty }) => ({
        id: newId(),
        ...stamp(repo),
        grnId,
        orderLineId: line.id,
        itemId: line.itemId,
        uomId: line.uomId,
        receivedQty: qty,
        acceptedQty: qty,
      })),
    );
  }

  /** A receipt saved through the generic form: the order's supplier and place; lines if none. */
  async afterCreate(repo: RepoContext, grnId: string) {
    const g = await this.grnRow(repo, grnId);
    const o = await this.orderRow(repo, g.orderId);
    await repo.tx
      .update(purGrns)
      .set({ supplierId: o.supplierId, warehouseId: o.warehouseId })
      .where(eq(purGrns.id, g.id));
    if (!(await this.grnLines(repo, g.id)).length)
      await this.insertLines(repo, g.id, await this.openLines(repo, o.id));
    await this.recompute(repo, g.id);
  }

  /**
   * Lines as saved by a user: each an order line of the receipt's order, once; accepted no
   * more than received; a reason for what was rejected.
   */
  async checkLines(repo: RepoContext, orderId: string, rows: readonly Record<string, unknown>[]) {
    const lines = new Set((await this.orderLines(repo, orderId)).map((l) => l.id));
    const seen = new Set<string>();
    for (const [i, row] of rows.entries()) {
      const at = `lines[${i}]`;
      const lineId = typeof row['order_line_id'] === 'string' ? row['order_line_id'] : null;
      if (!lineId)
        throw rule(
          'order_line_required',
          'Each line is a line of the order',
          `${at}.order_line_id`,
        );
      if (!lines.has(lineId))
        throw rule(
          'line_not_in_order',
          'This line is not on the purchase order',
          `${at}.order_line_id`,
        );
      if (seen.has(lineId))
        throw rule(
          'duplicate_line',
          'This order line is on the receipt twice',
          `${at}.order_line_id`,
        );
      seen.add(lineId);
      const received = new Decimal(numText(row['received_qty']));
      const accepted = new Decimal(numText(row['accepted_qty']));
      if (accepted.gt(received))
        throw rule(
          'accepted_over_received',
          'Accept no more than was received',
          `${at}.accepted_qty`,
        );
      const reason =
        typeof row['rejection_reason'] === 'string' ? row['rejection_reason'].trim() : '';
      if (accepted.lt(received) && !reason)
        throw rule(
          'rejection_reason_required',
          'Say why part of the delivery was rejected',
          `${at}.rejection_reason`,
        );
    }
  }

  /** Item, unit, rejected and base quantities, cost and the value preview (after every save). */
  async recompute(repo: RepoContext, grnId: string) {
    const g = await this.grnRow(repo, grnId);
    const lines = await this.grnLines(repo, g.id);
    const orderLines = new Map((await this.orderLines(repo, g.orderId)).map((l) => [l.id, l]));
    let total = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const ol = orderLines.get(l.orderLineId);
      if (!ol)
        throw rule('line_not_in_order', 'This line is not on the purchase order', `lines[${i}]`);
      const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
      const { baseQty } = await this.deps.inventory.quantity(
        repo,
        item,
        ol.uomId,
        l.acceptedQty,
        `lines[${i}].accepted_qty`,
      );
      await this.deps.inventory.quantity(
        repo,
        item,
        ol.uomId,
        l.receivedQty,
        `lines[${i}].received_qty`,
      );
      // Posted values are fixed; drafts show what posting now would give.
      const value =
        g.status === 'draft'
          ? proportionalValue({
              total: this.orderNet(ol),
              qty: ol.baseQty ?? 0,
              done: ol.receivedQty,
              doneValue: ol.receivedValue,
              take: baseQty,
            })
          : (l.value ?? '0.00');
      total = total.add(value);
      await repo.tx
        .update(purGrnLines)
        .set({
          itemId: ol.itemId,
          uomId: ol.uomId,
          rejectedQty: new Decimal(l.receivedQty).sub(l.acceptedQty).toFixed(4),
          baseQty,
          unitCost: netRate(ol.rate, ol.discountPct).toFixed(4),
          value,
        })
        .where(eq(purGrnLines.id, l.id));
    }
    await repo.tx
      .update(purGrns)
      .set({ lineCount: lines.length, totalValue: total.toFixed(2) })
      .where(eq(purGrns.id, g.id));
  }

  /** Workflow hook `purchase.grn.post`: stock in, Dr inventory / expense, Cr GRN clearing. */
  async onPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const g = await this.grnRow(repo, ctx.recordId, true);
    if (g.postedOn) throw rule('already_posted', `${g.docNo ?? 'The receipt'} is already posted`);
    const o = await this.orderRow(repo, g.orderId, true);
    if (o.status !== 'approved')
      throw rule(
        'order_not_open',
        `${o.docNo ?? 'The purchase order'} is not approved and open for receiving`,
      );
    const lines = await this.grnLines(repo, g.id);
    if (!lines.length) throw rule('no_lines', 'Add what was received', 'lines');
    const warehouse = await this.deps.inventory.warehouse(repo, o.warehouseId, { active: false });
    const tolerance = await this.setting(repo, RECEIVING_SETTINGS.receiptTolerance);
    // A site receiving straight into its work keeps no stock: Dr project WIP instead.
    const toWip =
      warehouse.kind === 'site' && (await this.flag(repo, RECEIVING_SETTINGS.siteToWip));
    const locked = await this.lockOrderLines(
      repo,
      lines.map((l) => l.orderLineId),
    );
    const direct = await this.directlyBilledLineIds(repo, [...locked.keys()]);
    const docNo = g.docNo ?? '';
    const date = g.grnDate;
    const moves = [];
    const journal: { stocked: boolean; value: string; toWip: boolean }[] = [];
    let total = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const ol = locked.get(l.orderLineId)!;
      const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
      if (direct.has(ol.id))
        throw rule(
          'billed_without_receipt',
          `${item.code} was billed without a receipt on this order: it is not received again`,
          `lines[${i}]`,
        );
      const { baseQty } = await this.deps.inventory.quantity(
        repo,
        item,
        ol.uomId,
        l.acceptedQty,
        `lines[${i}].accepted_qty`,
      );
      const ordered = new Decimal(ol.baseQty ?? 0);
      const limit = ordered.mul(new Decimal(100).add(tolerance)).div(100);
      const after = new Decimal(ol.receivedQty).add(baseQty);
      if (after.gt(limit))
        throw rule(
          'over_receipt',
          `${item.code}: only ${Decimal.max(limit.sub(ol.receivedQty), 0).toFixed(4)} (base unit) is left to receive on ${o.docNo ?? 'the order'}`,
          `lines[${i}].accepted_qty`,
        );
      const value = proportionalValue({
        total: this.orderNet(ol),
        qty: ordered,
        done: ol.receivedQty,
        doneValue: ol.receivedValue,
        take: baseQty,
      });
      ol.receivedQty = after.toFixed(4);
      ol.receivedValue = new Decimal(ol.receivedValue).add(value).toFixed(2);
      await repo.tx
        .update(purOrderLines)
        .set({ receivedQty: ol.receivedQty, receivedValue: ol.receivedValue })
        .where(eq(purOrderLines.id, ol.id));
      await repo.tx
        .update(purGrnLines)
        .set({
          itemId: ol.itemId,
          uomId: ol.uomId,
          baseQty,
          value,
          unitCost: netRate(ol.rate, ol.discountPct).toFixed(4),
          toWip: item.itemType === 'stock' && toWip,
        })
        .where(eq(purGrnLines.id, l.id));
      total = total.add(value);
      if (new Decimal(baseQty).lte(0)) continue;
      const stocked = item.itemType === 'stock';
      journal.push({ stocked, value, toWip: stocked && toWip });
      if (stocked && !toWip)
        moves.push({
          date,
          kind: 'receipt' as const,
          warehouseId: warehouse.id,
          itemId: item.id,
          qty: baseQty,
          value,
          costCenterId: warehouse.costCenterId,
          source: { entity: RECEIPT_ENTITY, id: g.id, lineId: l.id, no: docNo },
        });
    }
    if (moves.length) await this.deps.stock.post(repo, moves);
    let voucherId: string | null = null;
    if (total.gt(0)) {
      const a = this.deps.accounting;
      const narration = `Goods received ${docNo} · ${o.docNo ?? ''}`.trim();
      const v = await a.post(repo, {
        voucherType: 'journal',
        postingDate: date,
        narration,
        partyId: o.supplierId,
        sourceEntity: RECEIPT_ENTITY,
        sourceId: g.id,
        lines: receiptJournal({
          accounts: {
            stock: await a.mapping(repo, PURCHASE_MAPPINGS.stock),
            expense: await a.mapping(repo, PURCHASE_MAPPINGS.expense),
            clearing: await a.mapping(repo, PURCHASE_MAPPINGS.clearing),
            ...(toWip ? { wip: await a.mapping(repo, PURCHASE_MAPPINGS.wip) } : {}),
          },
          costCenterId: warehouse.costCenterId,
          supplierId: o.supplierId,
          narration,
          lines: journal,
        }),
      });
      voucherId = v.voucherId;
    }
    await repo.tx
      .update(purGrns)
      .set({
        supplierId: o.supplierId,
        warehouseId: o.warehouseId,
        totalValue: total.toFixed(2),
        voucherId,
        postedOn: this.today(),
      })
      .where(eq(purGrns.id, g.id));
    await this.refreshOrderProgress(repo, o.id);
    await audit(repo, 'transition', RECEIPT_ENTITY, g.id, {
      to: 'posted',
      docNo,
      total: total.toFixed(2),
    });
  }

  /** Workflow hook `purchase.grn.cancel` (a reason): a posted receipt is reversed if unbilled. */
  async onCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const g = await this.grnRow(repo, ctx.recordId, true);
    if (!g.postedOn || g.cancelledOn) return;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the receipt is cancelled', 'comment');
    const lines = await this.grnLines(repo, g.id);
    const [billed] = await repo.tx
      .select({ docNo: purBills.docNo })
      .from(purBillLines)
      .innerJoin(purBills, eq(purBills.id, purBillLines.billId))
      .where(
        and(
          inArray(
            purBillLines.grnLineId,
            lines.map((l) => l.id),
          ),
          isNull(purBillLines.deletedAt),
          isNull(purBills.deletedAt),
          ne(purBills.status, 'cancelled'),
        ),
      )
      .limit(1);
    if (billed)
      throw rule(
        'receipt_billed',
        `Supplier bill ${billed.docNo ?? '—'} uses this receipt: cancel the bill first`,
      );
    const today = this.today();
    await this.deps.stock.reverse(
      repo,
      { entity: RECEIPT_ENTITY, id: g.id },
      { date: today, note: reason },
    );
    if (g.voucherId) await this.deps.accounting.reverse(repo, g.voucherId, reason);
    const locked = await this.lockOrderLines(
      repo,
      lines.map((l) => l.orderLineId),
    );
    for (const l of lines) {
      const ol = locked.get(l.orderLineId)!;
      ol.receivedQty = Decimal.max(new Decimal(ol.receivedQty).sub(l.baseQty ?? 0), 0).toFixed(4);
      ol.receivedValue = Decimal.max(new Decimal(ol.receivedValue).sub(l.value ?? 0), 0).toFixed(2);
      await repo.tx
        .update(purOrderLines)
        .set({ receivedQty: ol.receivedQty, receivedValue: ol.receivedValue })
        .where(eq(purOrderLines.id, ol.id));
    }
    await repo.tx
      .update(purGrns)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(purGrns.id, g.id));
    await this.refreshOrderProgress(repo, g.orderId);
    await audit(repo, 'transition', RECEIPT_ENTITY, g.id, { to: 'cancelled', reason });
  }

  /** The order's receiving card: per line ordered, received, billed; its receipts and bills. */
  async orderReceiving(repo: RepoContext, orderId: string) {
    const o = await this.orderRow(repo, orderId);
    const supplier = await this.deps.parties.party(repo, o.supplierId);
    const lines = await this.orderLines(repo, o.id);
    const received = await this.receivedLineIds(
      repo,
      lines.map((l) => l.id),
    );
    const direct = await this.directlyBilledLineIds(
      repo,
      lines.map((l) => l.id),
    );
    const out = [];
    let canReceive = false;
    let canBill = false;
    for (const l of lines) {
      const { item, unit } = await this.lineUnit(repo, l);
      const inUnit = (base: string | null) =>
        new Decimal(base ?? 0).div(unit.factor).toDecimalPlaces(4).toFixed(4);
      const toReceive = Decimal.max(new Decimal(l.baseQty ?? 0).sub(l.receivedQty), 0);
      const toBill = Decimal.max(new Decimal(l.baseQty ?? 0).sub(l.billedQty), 0);
      if (toReceive.gt(0) && !direct.has(l.id)) canReceive = true;
      // Billable: received and not billed, or (no stock, nothing received) still unbilled.
      if (new Decimal(l.receivedQty).gt(l.billedQty)) canBill = true;
      if (item.itemType !== 'stock' && !received.has(l.id) && toBill.gt(0)) canBill = true;
      out.push({
        id: l.id,
        itemCode: item.code,
        itemName: item.name,
        stocked: item.itemType === 'stock',
        uom: unit.code,
        ordered: l.qty,
        received: inUnit(l.receivedQty),
        billed: inUnit(l.billedQty),
        toReceive: inUnit(toReceive.toFixed(4)),
      });
    }
    const receipts = await repo.tx
      .select()
      .from(purGrns)
      .where(and(eq(purGrns.orderId, o.id), isNull(purGrns.deletedAt)))
      .orderBy(asc(purGrns.createdAt));
    const bills = await repo.tx
      .select()
      .from(purBills)
      .where(and(eq(purBills.orderId, o.id), isNull(purBills.deletedAt)))
      .orderBy(asc(purBills.createdAt));
    return {
      order: {
        id: o.id,
        docNo: o.docNo,
        status: o.status,
        receiptStatus: o.receiptStatus,
        billStatus: o.billStatus,
        supplier: supplier?.name ?? '',
      },
      lines: out,
      receipts: receipts.map((g) => ({
        id: g.id,
        docNo: g.docNo,
        date: g.grnDate,
        challanNo: g.challanNo,
        status: g.status,
        value: g.totalValue,
      })),
      bills: bills.map((b) => ({
        id: b.id,
        docNo: b.docNo,
        supplierInvoiceNo: b.supplierInvoiceNo,
        date: b.billDate,
        status: b.status,
        payable: b.payable,
      })),
      canReceive: canReceive && o.status === 'approved',
      canBill: canBill && (o.status === 'approved' || o.status === 'closed'),
    };
  }
}
