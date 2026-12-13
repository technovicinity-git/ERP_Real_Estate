// Purchase service (P6-03, 08-MODULES/purchase-inventory.md "Purchase"):
//   requisition (warehouse or site, lines of item / unit / quantity / estimated rate)
//     → approval (workflow `pur_requisition`)
//     → suppliers' quotations against it (lines filled from the requisition)
//     → comparative statement: one quotation line picked per requisition line — the lowest landed
//       price, or another with a reason — approved through `pur_comparison`
//     → purchase orders, one per chosen supplier (or straight from a requisition without
//       quotations) → approval by amount (`pur_order`) → P6-04 receipts.
// Requisition lines keep what approved orders took (base unit) under a row lock, so nothing is
// ordered twice; cancelling or short-closing an order gives the rest back. Derived values (base
// quantities, amounts, totals) are recomputed from the stored lines after every save.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { auditLog, newId, type RepoContext, type Transaction } from '@nexus/db';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { lineAmounts, lowestOffers, orderStatusOf, remaining, totals } from './rules.js';
import {
  purComparisonLines,
  purComparisons,
  purOrderLines,
  purOrders,
  purQuotationLines,
  purQuotations,
  purRequisitionLines,
  purRequisitions,
} from './schema.js';

export const ENTITIES = {
  requisition: 'purchase.requisition',
  quotation: 'purchase.quotation',
  comparison: 'purchase.comparison',
  order: 'purchase.order',
  receipt: 'purchase.grn',
  bill: 'purchase.bill',
} as const;

export const DOC_TYPES = {
  requisition: 'pur.requisition',
  quotation: 'pur.quotation',
  comparison: 'pur.comparison',
  order: 'pur.order',
  receipt: 'pur.grn',
  bill: 'pur.bill',
} as const;

/** Party types that may quote and receive orders. */
export const SUPPLIER_TYPES = ['supplier', 'contractor'] as const;

const LIVE_ORDER = ['draft', 'pending_approval', 'approved', 'partially_received', 'received'];
const LIVE_COMPARISON = ['draft', 'pending_approval', 'approved'];

/** inventory's public stock service (structural, AGENTS §3 rule 14). */
export interface InventoryPort {
  item(
    repo: RepoContext,
    itemId: string,
    options?: { active?: boolean },
  ): Promise<{
    id: string;
    code: string;
    name: string;
    baseUomId: string;
    active: boolean;
    /** stock · non_stock · service */
    itemType: string;
  }>;
  quantity(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
    qty: string,
    path?: string,
  ): Promise<{ baseQty: string; factor: string; uom: string }>;
  unit(
    repo: RepoContext,
    item: { id: string; code: string; baseUomId: string },
    uomId: string | null | undefined,
  ): Promise<{ factor: string; wholeOnly: boolean; code: string }>;
  warehouse(
    repo: RepoContext,
    id: string,
    options?: { active?: boolean },
  ): Promise<{
    id: string;
    code: string;
    name: string;
    address: string | null;
    active: boolean;
    costCenterId: string;
    /** warehouse · site */
    kind: string;
  }>;
}

/** core_admin's public party lookup (structural). */
export interface PartyPort {
  party(
    repo: RepoContext,
    id: string,
  ): Promise<{
    id: string;
    code: string;
    name: string;
    nameBn: string | null;
    partyType: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    tin: string | null;
    bin: string | null;
    active: boolean;
  } | null>;
}

export interface NumberIssuer {
  next(
    tx: Transaction,
    input: { companyId: string; docType: string; date?: string },
  ): Promise<{ number: string }>;
}

export interface TransitionHookContext {
  repo: RepoContext;
  entity: string;
  recordId: string;
  record: Record<string, unknown>;
  workflow: string;
  transition: string;
  comment: string | null;
}

export const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
export const notFound = (what: string) => new AppError('NOT_FOUND', `${what} not found`);

export function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

export async function audit(
  repo: RepoContext,
  action: 'create' | 'update' | 'transition',
  entity: string,
  recordId: string,
  after: Record<string, unknown>,
) {
  await repo.tx.insert(auditLog).values({
    tenantId: repo.tenantId,
    companyId: repo.companyId,
    userId: repo.userId,
    action,
    entity,
    recordId,
    before: null,
    after,
    diff: null,
    ip: repo.meta?.ip ?? null,
    userAgent: repo.meta?.userAgent?.slice(0, 512) ?? null,
    requestId: repo.meta?.requestId ?? null,
  });
}

export const stamp = (repo: RepoContext) => ({
  tenantId: repo.tenantId,
  companyId: companyOf(repo),
  createdBy: repo.userId,
  updatedBy: repo.userId,
});
export const touched = (repo: RepoContext) => ({ updatedAt: new Date(), updatedBy: repo.userId });

const addDays = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export class PurchaseService {
  private readonly now: () => Date;

  constructor(
    private readonly deps: {
      inventory: InventoryPort;
      parties: PartyPort;
      numbering: NumberIssuer;
      now?: () => Date;
    },
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today(): string {
    return toBusinessDate(this.now());
  }

  // ---------------------------------------------------------------- shared checks

  /** A live, active supplier or contractor. */
  async supplier(repo: RepoContext, id: string, path = 'supplier_id') {
    const p = await this.deps.parties.party(repo, id);
    if (!p) throw notFound('Supplier');
    if (!(SUPPLIER_TYPES as readonly string[]).includes(p.partyType))
      throw rule('not_supplier', `${p.name} is not a supplier or contractor`, path);
    if (!p.active) throw rule('supplier_inactive', `${p.name} is not active`, path);
    return p;
  }

  warehouse(repo: RepoContext, id: string) {
    return this.deps.inventory.warehouse(repo, id);
  }

  private async requisitionRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purRequisitions)
      .where(
        and(
          eq(purRequisitions.id, id),
          eq(purRequisitions.companyId, companyOf(repo)),
          isNull(purRequisitions.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound('Requisition');
    return r;
  }

  /** An approved requisition (quotations, statements and orders are made against one). */
  async openRequisition(repo: RepoContext, id: string, path = 'requisition_id') {
    const r = await this.requisitionRow(repo, id);
    if (r.status !== 'approved')
      throw rule(
        'requisition_not_open',
        `${r.docNo ?? 'The requisition'} is not approved and open for ordering`,
        path,
      );
    return r;
  }

  private async requisitionLines(repo: RepoContext, requisitionId: string) {
    return repo.tx
      .select()
      .from(purRequisitionLines)
      .where(
        and(
          eq(purRequisitionLines.requisitionId, requisitionId),
          isNull(purRequisitionLines.deletedAt),
        ),
      )
      .orderBy(asc(purRequisitionLines.createdAt), asc(purRequisitionLines.id));
  }

  // ---------------------------------------------------------------- requisitions

  /** Base quantities, estimated amounts, the count and estimated total (after every save). */
  async recomputeRequisition(repo: RepoContext, id: string) {
    const lines = await this.requisitionLines(repo, id);
    let total = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const item = await this.deps.inventory.item(repo, l.itemId);
      const { baseQty } = await this.deps.inventory.quantity(
        repo,
        item,
        l.uomId,
        l.qty,
        `lines[${i}].qty`,
      );
      const estAmount =
        l.estRate === null ? null : lineAmounts({ qty: l.qty, rate: l.estRate }).amount;
      if (estAmount) total = total.add(estAmount);
      await repo.tx
        .update(purRequisitionLines)
        .set({ baseQty, estAmount })
        .where(eq(purRequisitionLines.id, l.id));
    }
    await repo.tx
      .update(purRequisitions)
      .set({ lineCount: lines.length, estimatedTotal: total.toFixed(2) })
      .where(eq(purRequisitions.id, id));
  }

  /** Lines of a requisition: items listed once. */
  checkRequisitionLines(rows: readonly Record<string, unknown>[]) {
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const item = typeof r['item_id'] === 'string' ? r['item_id'] : null;
      if (!item) return;
      if (seen.has(item))
        throw rule(
          'duplicate_item',
          'This item is already on the requisition',
          `lines[${i}].item_id`,
        );
      seen.add(item);
    });
  }

  /** Workflow hook `purchase.requisition.submit` (runs when approved). */
  async onRequisitionApproved(ctx: TransitionHookContext) {
    const r = await this.requisitionRow(ctx.repo, ctx.recordId, true);
    if (r.lineCount < 1) throw rule('no_lines', 'Add the items needed');
    await ctx.repo.tx
      .update(purRequisitions)
      .set({ approvedOn: this.today() })
      .where(eq(purRequisitions.id, r.id));
  }

  /** Workflow hook `purchase.requisition.cancel`. */
  async onRequisitionCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const r = await this.requisitionRow(repo, ctx.recordId, true);
    const [cs] = await repo.tx
      .select({ docNo: purComparisons.docNo })
      .from(purComparisons)
      .where(
        and(
          eq(purComparisons.requisitionId, r.id),
          isNull(purComparisons.deletedAt),
          inArray(purComparisons.status, LIVE_COMPARISON),
        ),
      )
      .limit(1);
    if (cs)
      throw rule(
        'requisition_in_comparison',
        `Comparative statement ${cs.docNo ?? ''} is open for this requisition: cancel it first`,
      );
    const [po] = await this.ordersOfRequisition(repo, r.id, LIVE_ORDER);
    if (po)
      throw rule(
        'requisition_ordered',
        `Purchase order ${po.docNo ?? ''} is made from this requisition: cancel it first, or close the requisition`,
      );
  }

  private async ordersOfRequisition(repo: RepoContext, requisitionId: string, statuses: string[]) {
    return repo.tx
      .selectDistinct({
        id: purOrders.id,
        docNo: purOrders.docNo,
        supplierId: purOrders.supplierId,
        status: purOrders.status,
        total: purOrders.total,
        createdAt: purOrders.createdAt,
      })
      .from(purOrders)
      .innerJoin(purOrderLines, eq(purOrderLines.orderId, purOrders.id))
      .innerJoin(purRequisitionLines, eq(purRequisitionLines.id, purOrderLines.requisitionLineId))
      .where(
        and(
          eq(purRequisitionLines.requisitionId, requisitionId),
          isNull(purOrders.deletedAt),
          isNull(purOrderLines.deletedAt),
          inArray(purOrders.status, statuses),
        ),
      )
      .orderBy(asc(purOrders.createdAt));
  }

  private async orderRefs(
    repo: RepoContext,
    rows: { id: string; docNo: string | null; supplierId: string; status: string; total: string }[],
  ) {
    const out = [];
    for (const o of rows) {
      const p = await this.deps.parties.party(repo, o.supplierId);
      out.push({
        id: o.id,
        docNo: o.docNo,
        supplier: p?.name ?? '',
        status: o.status as 'draft',
        total: o.total,
      });
    }
    return out;
  }

  /** The requisition card: lines ordered so far, quotations, the statement and the orders. */
  async requisitionProgress(repo: RepoContext, id: string) {
    const r = await this.requisitionRow(repo, id);
    const lines = [];
    for (const l of await this.requisitionLines(repo, id)) {
      const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
      const base = await this.deps.inventory.unit(repo, item, null);
      lines.push({
        id: l.id,
        itemCode: item.code,
        itemName: item.name,
        uom: base.code,
        requested: l.baseQty ?? '0.0000',
        ordered: l.orderedQty,
        remaining: remaining(l.baseQty, l.orderedQty),
      });
    }
    const quotations = [];
    for (const q of await repo.tx
      .select()
      .from(purQuotations)
      .where(and(eq(purQuotations.requisitionId, id), isNull(purQuotations.deletedAt)))
      .orderBy(asc(purQuotations.createdAt))) {
      const p = await this.deps.parties.party(repo, q.supplierId);
      quotations.push({ id: q.id, docNo: q.docNo, supplier: p?.name ?? '', total: q.total });
    }
    const [cs] = await repo.tx
      .select({ id: purComparisons.id, docNo: purComparisons.docNo, status: purComparisons.status })
      .from(purComparisons)
      .where(
        and(
          eq(purComparisons.requisitionId, id),
          isNull(purComparisons.deletedAt),
          ne(purComparisons.status, 'cancelled'),
        ),
      )
      .limit(1);
    return {
      requisition: {
        id: r.id,
        docNo: r.docNo,
        status: r.status as 'draft',
        orderStatus: r.orderStatus as 'none',
      },
      lines,
      quotations,
      comparison: cs ? { ...cs, status: cs.status as 'draft' } : null,
      orders: await this.orderRefs(repo, await this.ordersOfRequisition(repo, id, LIVE_ORDER)),
    };
  }

  /** Re-derives a requisition's ordering progress (after ordered quantities change). */
  private async refreshOrderStatus(repo: RepoContext, requisitionId: string) {
    const lines = await this.requisitionLines(repo, requisitionId);
    await repo.tx
      .update(purRequisitions)
      .set({ orderStatus: orderStatusOf(lines) })
      .where(eq(purRequisitions.id, requisitionId));
  }

  // ---------------------------------------------------------------- quotations

  private async quotationRow(repo: RepoContext, id: string) {
    const [q] = await repo.tx
      .select()
      .from(purQuotations)
      .where(
        and(
          eq(purQuotations.id, id),
          eq(purQuotations.companyId, companyOf(repo)),
          isNull(purQuotations.deletedAt),
        ),
      );
    if (!q) throw notFound('Quotation');
    return q;
  }

  /**
   * A quotation picked on a statement waiting for or past approval stays as it is; one picked on
   * any open statement (a draft too) is not deleted.
   */
  async assertQuotationEditable(repo: RepoContext, quotationId: string, deleting = false) {
    const [used] = await repo.tx
      .select({ docNo: purComparisons.docNo })
      .from(purComparisonLines)
      .innerJoin(purComparisons, eq(purComparisons.id, purComparisonLines.comparisonId))
      .where(
        and(
          eq(purComparisonLines.quotationId, quotationId),
          isNull(purComparisonLines.deletedAt),
          isNull(purComparisons.deletedAt),
          inArray(
            purComparisons.status,
            deleting ? LIVE_COMPARISON : ['pending_approval', 'approved'],
          ),
        ),
      )
      .limit(1);
    if (used)
      throw rule(
        'quotation_locked',
        `Comparative statement ${used.docNo ?? ''} uses this quotation: it stays as it is`,
      );
  }

  /** Quotation lines are lines of its requisition, each once. */
  async checkQuotationLines(
    repo: RepoContext,
    requisitionId: string,
    rows: readonly Record<string, unknown>[],
  ) {
    const ids = new Set((await this.requisitionLines(repo, requisitionId)).map((l) => l.id));
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const line = typeof r['requisition_line_id'] === 'string' ? r['requisition_line_id'] : null;
      const path = `lines[${i}].requisition_line_id`;
      if (!line) throw rule('line_not_in_requisition', 'Pick a line of the requisition', path);
      if (!ids.has(line))
        throw rule('line_not_in_requisition', 'This line is not on the requisition', path);
      if (seen.has(line)) throw rule('duplicate_line', 'This line is quoted twice', path);
      seen.add(line);
    });
  }

  /** A new quotation without lines gets one line per requisition line (rates to fill in). */
  async fillQuotationLines(repo: RepoContext, quotationId: string) {
    const q = await this.quotationRow(repo, quotationId);
    const [has] = await repo.tx
      .select({ id: purQuotationLines.id })
      .from(purQuotationLines)
      .where(and(eq(purQuotationLines.quotationId, q.id), isNull(purQuotationLines.deletedAt)))
      .limit(1);
    if (has) return;
    const lines = await this.requisitionLines(repo, q.requisitionId);
    if (lines.length)
      await repo.tx.insert(purQuotationLines).values(
        lines.map((l) => ({
          id: newId(),
          ...stamp(repo),
          quotationId: q.id,
          requisitionLineId: l.id,
          itemId: l.itemId,
          uomId: l.uomId,
          qty: l.qty,
        })),
      );
  }

  /** Item and unit from the requisition line, amounts and the total (after every save). */
  async recomputeQuotation(repo: RepoContext, id: string) {
    const lines = await repo.tx
      .select({
        id: purQuotationLines.id,
        qty: purQuotationLines.qty,
        rate: purQuotationLines.rate,
        vatPct: purQuotationLines.vatPct,
        itemId: purRequisitionLines.itemId,
        uomId: purRequisitionLines.uomId,
      })
      .from(purQuotationLines)
      .innerJoin(
        purRequisitionLines,
        eq(purRequisitionLines.id, purQuotationLines.requisitionLineId),
      )
      .where(and(eq(purQuotationLines.quotationId, id), isNull(purQuotationLines.deletedAt)));
    let total = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
      await this.deps.inventory.quantity(repo, item, l.uomId, l.qty, `lines[${i}].qty`);
      const amount =
        l.rate === null ? null : lineAmounts({ qty: l.qty, rate: l.rate, vatPct: l.vatPct }).amount;
      if (amount) total = total.add(amount);
      await repo.tx
        .update(purQuotationLines)
        .set({ itemId: l.itemId, uomId: l.uomId, amount })
        .where(eq(purQuotationLines.id, l.id));
    }
    await repo.tx
      .update(purQuotations)
      .set({ total: total.toFixed(2) })
      .where(eq(purQuotations.id, id));
  }

  // ---------------------------------------------------------------- comparative statements

  private async comparisonRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purComparisons)
      .where(
        and(
          eq(purComparisons.id, id),
          eq(purComparisons.companyId, companyOf(repo)),
          isNull(purComparisons.deletedAt),
        ),
      );
    const [c] = lock ? await q.for('update') : await q;
    if (!c) throw notFound('Comparative statement');
    return c;
  }

  /** One open statement per requisition. */
  async assertNoOpenComparison(repo: RepoContext, requisitionId: string) {
    const [cs] = await repo.tx
      .select({ docNo: purComparisons.docNo })
      .from(purComparisons)
      .where(
        and(
          eq(purComparisons.requisitionId, requisitionId),
          isNull(purComparisons.deletedAt),
          ne(purComparisons.status, 'cancelled'),
        ),
      )
      .limit(1);
    if (cs)
      throw rule(
        'comparison_exists',
        `Comparative statement ${cs.docNo ?? ''} is already made for this requisition`,
        'requisition_id',
      );
  }

  private async quotationsOf(repo: RepoContext, requisitionId: string) {
    return repo.tx
      .select()
      .from(purQuotations)
      .where(and(eq(purQuotations.requisitionId, requisitionId), isNull(purQuotations.deletedAt)))
      .orderBy(asc(purQuotations.total), asc(purQuotations.createdAt));
  }

  /** The matrix: requisition lines × quotations, the lowest offers and the current selection. */
  async statement(repo: RepoContext, id: string) {
    const c = await this.comparisonRow(repo, id);
    const r = await this.requisitionRow(repo, c.requisitionId);
    const quotations = await this.quotationsOf(repo, c.requisitionId);
    const expired = (validUntil: string | null) => validUntil !== null && validUntil < c.csDate;
    const suppliers = [];
    for (const q of quotations) {
      const p = await this.deps.parties.party(repo, q.supplierId);
      suppliers.push({
        quotationId: q.id,
        docNo: q.docNo,
        supplierId: q.supplierId,
        supplier: p?.name ?? '',
        validUntil: q.validUntil,
        expired: expired(q.validUntil),
        deliveryDays: q.deliveryDays,
        paymentTerms: q.paymentTerms,
        total: q.total,
      });
    }
    const qLines = quotations.length
      ? await repo.tx
          .select()
          .from(purQuotationLines)
          .where(
            and(
              inArray(
                purQuotationLines.quotationId,
                quotations.map((q) => q.id),
              ),
              isNull(purQuotationLines.deletedAt),
            ),
          )
      : [];
    const selected = await repo.tx
      .select()
      .from(purComparisonLines)
      .where(and(eq(purComparisonLines.comparisonId, c.id), isNull(purComparisonLines.deletedAt)));
    const expiredOf = new Map(quotations.map((q) => [q.id, expired(q.validUntil)]));
    const lines = [];
    for (const l of await this.requisitionLines(repo, c.requisitionId)) {
      const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
      const unit = await this.deps.inventory.unit(repo, item, l.uomId);
      const offers = quotations.flatMap((q) =>
        qLines
          .filter((x) => x.quotationId === q.id && x.requisitionLineId === l.id)
          .map((x) => ({
            quotationId: q.id,
            quotationLineId: x.id,
            qty: x.qty,
            rate: x.rate,
            vatPct: x.vatPct,
            amount: x.amount,
            brand: x.brand,
          })),
      );
      const lowest = lowestOffers(
        offers.map((o) => ({ ...o, expired: expiredOf.get(o.quotationId) ?? false })),
      );
      const pick = selected.find((s) => s.requisitionLineId === l.id);
      lines.push({
        requisitionLineId: l.id,
        itemCode: item.code,
        itemName: item.name,
        uom: unit.code,
        qty: l.qty,
        offers: offers.map((o) => ({ ...o, lowest: lowest.has(o.quotationLineId) })),
        selected: pick ? { quotationLineId: pick.quotationLineId, reason: pick.reason } : null,
      });
    }
    const orders = await repo.tx
      .select()
      .from(purOrders)
      .where(
        and(
          eq(purOrders.comparisonId, c.id),
          isNull(purOrders.deletedAt),
          inArray(purOrders.status, LIVE_ORDER),
        ),
      )
      .orderBy(asc(purOrders.createdAt));
    return {
      comparison: {
        id: c.id,
        docNo: c.docNo,
        status: c.status as 'draft',
        csDate: c.csDate,
        version: c.version,
        editable: c.status === 'draft',
        requisitionId: r.id,
        requisitionNo: r.docNo,
        selectedTotal: c.selectedTotal,
      },
      suppliers,
      lines,
      orders: await this.orderRefs(repo, orders),
    };
  }

  /** Saves the pick per requisition line (draft statements only; not the lowest → a reason). */
  async select(
    repo: RepoContext,
    id: string,
    input: {
      version: number;
      lines: {
        requisitionLineId: string;
        quotationLineId: string | null;
        reason?: string | null | undefined;
      }[];
    },
  ) {
    const c = await this.comparisonRow(repo, id, true);
    if (c.version !== input.version)
      throw new AppError(
        'VERSION_CONFLICT',
        'Someone else changed this statement. Reload it and try again.',
      );
    if (c.status !== 'draft')
      throw rule('comparison_not_draft', 'Only a draft statement’s selection is changed');
    const view = await this.statement(repo, id);
    const supplierOf = new Map(view.suppliers.map((s) => [s.quotationId, s]));
    const rows: (typeof purComparisonLines.$inferInsert)[] = [];
    let total = new Decimal(0);
    const seen = new Set<string>();
    for (const [i, pick] of input.lines.entries()) {
      const path = `lines[${i}].quotationLineId`;
      const line = view.lines.find((l) => l.requisitionLineId === pick.requisitionLineId);
      if (!line) throw rule('line_not_in_requisition', 'This line is not on the requisition', path);
      if (seen.has(line.requisitionLineId))
        throw rule('duplicate_line', 'This line is picked twice', path);
      seen.add(line.requisitionLineId);
      if (pick.quotationLineId === null) continue;
      const offer = line.offers.find((o) => o.quotationLineId === pick.quotationLineId);
      if (!offer) throw rule('offer_not_found', 'This offer is not for this line', path);
      const supplier = supplierOf.get(offer.quotationId)!;
      if (offer.rate === null)
        throw rule('not_quoted', `${supplier.supplier} did not quote this item`, path);
      if (supplier.expired)
        throw rule('quotation_expired', `${supplier.supplier}’s quotation has expired`, path);
      const reason = pick.reason?.trim() || null;
      if (!offer.lowest && !reason)
        throw rule(
          'reason_required',
          'Not the lowest offer: say why it is chosen',
          `lines[${i}].reason`,
        );
      const amount = lineAmounts({ qty: offer.qty, rate: offer.rate, vatPct: offer.vatPct }).amount;
      total = total.add(amount);
      rows.push({
        id: newId(),
        ...stamp(repo),
        comparisonId: c.id,
        requisitionLineId: line.requisitionLineId,
        quotationLineId: offer.quotationLineId,
        quotationId: offer.quotationId,
        supplierId: supplier.supplierId,
        itemId: (await this.requisitionLineItem(repo, line.requisitionLineId)).itemId,
        qty: offer.qty,
        rate: offer.rate,
        vatPct: offer.vatPct,
        amount,
        lowest: offer.lowest,
        reason: offer.lowest ? null : reason,
      });
    }
    await repo.tx
      .update(purComparisonLines)
      .set({ deletedAt: new Date(), ...touched(repo) })
      .where(and(eq(purComparisonLines.comparisonId, c.id), isNull(purComparisonLines.deletedAt)));
    if (rows.length) await repo.tx.insert(purComparisonLines).values(rows);
    await repo.tx
      .update(purComparisons)
      .set({
        selectedTotal: total.toFixed(2),
        lineCount: rows.length,
        version: sql`${purComparisons.version} + 1`,
        ...touched(repo),
      })
      .where(eq(purComparisons.id, c.id));
    await audit(repo, 'update', ENTITIES.comparison, c.id, {
      selection: rows.map((r) => ({
        requisitionLineId: r.requisitionLineId,
        quotationLineId: r.quotationLineId,
        amount: r.amount,
        lowest: r.lowest,
        reason: r.reason,
      })),
      selectedTotal: total.toFixed(2),
    });
    return this.statement(repo, id);
  }

  private async requisitionLineItem(repo: RepoContext, id: string) {
    const [l] = await repo.tx
      .select({ itemId: purRequisitionLines.itemId, uomId: purRequisitionLines.uomId })
      .from(purRequisitionLines)
      .where(eq(purRequisitionLines.id, id));
    if (!l) throw notFound('Requisition line');
    return l;
  }

  /** Workflow hook `purchase.comparison.submit` (runs when approved). */
  async onComparisonApproved(ctx: TransitionHookContext) {
    const c = await this.comparisonRow(ctx.repo, ctx.recordId, true);
    if (c.lineCount < 1) throw rule('no_selection', 'Pick an offer for at least one line');
    await this.openRequisition(ctx.repo, c.requisitionId);
    await ctx.repo.tx
      .update(purComparisons)
      .set({ approvedOn: this.today() })
      .where(eq(purComparisons.id, c.id));
  }

  /** Workflow hook `purchase.comparison.cancel`. */
  async onComparisonCancel(ctx: TransitionHookContext) {
    const [po] = await ctx.repo.tx
      .select({ docNo: purOrders.docNo })
      .from(purOrders)
      .where(
        and(
          eq(purOrders.comparisonId, ctx.recordId),
          isNull(purOrders.deletedAt),
          inArray(purOrders.status, LIVE_ORDER),
        ),
      )
      .limit(1);
    if (po)
      throw rule(
        'comparison_ordered',
        `Purchase order ${po.docNo ?? ''} is made from this statement: cancel it first`,
      );
  }

  /** Draft purchase orders from an approved statement: one per chosen supplier. */
  async ordersFromComparison(repo: RepoContext, id: string) {
    const c = await this.comparisonRow(repo, id, true);
    if (c.status !== 'approved')
      throw rule('comparison_not_approved', 'Orders are made from an approved statement');
    const [existing] = await repo.tx
      .select({ docNo: purOrders.docNo })
      .from(purOrders)
      .where(
        and(
          eq(purOrders.comparisonId, c.id),
          isNull(purOrders.deletedAt),
          inArray(purOrders.status, LIVE_ORDER),
        ),
      )
      .limit(1);
    if (existing)
      throw rule(
        'orders_exist',
        `Purchase order ${existing.docNo ?? ''} is already made from this statement`,
      );
    const r = await this.openRequisition(repo, c.requisitionId);
    const picks = await repo.tx
      .select()
      .from(purComparisonLines)
      .where(and(eq(purComparisonLines.comparisonId, c.id), isNull(purComparisonLines.deletedAt)))
      .orderBy(asc(purComparisonLines.createdAt));
    const bySupplier = new Map<string, typeof picks>();
    for (const p of picks)
      bySupplier.set(p.supplierId, [...(bySupplier.get(p.supplierId) ?? []), p]);
    const created = [];
    for (const [supplierId, lines] of bySupplier) {
      await this.supplier(repo, supplierId);
      const q = await this.quotationRow(repo, lines[0]!.quotationId);
      const orderLines = [];
      for (const l of lines) {
        const req = await this.requisitionLineItem(repo, l.requisitionLineId);
        orderLines.push({
          itemId: l.itemId,
          uomId: req.uomId,
          qty: l.qty,
          rate: l.rate,
          vatPct: l.vatPct,
          requisitionLineId: l.requisitionLineId,
        });
      }
      created.push(
        await this.createOrder(repo, {
          supplierId,
          warehouseId: r.warehouseId,
          comparisonId: c.id,
          supplierRef: q.supplierRef ?? q.docNo,
          paymentTerms: q.paymentTerms,
          expectedDate: q.deliveryDays === null ? null : addDays(this.today(), q.deliveryDays),
          lines: orderLines,
        }),
      );
    }
    return { orders: await this.orderRefs(repo, created) };
  }

  /** A draft purchase order for what is left on a requisition, without quotations. */
  async orderFromRequisition(repo: RepoContext, id: string, input: { supplierId: string }) {
    const r = await this.openRequisition(repo, id, 'id');
    await this.supplier(repo, input.supplierId, 'supplierId');
    const lines = [];
    for (const l of await this.requisitionLines(repo, id)) {
      const left = new Decimal(remaining(l.baseQty, l.orderedQty));
      if (left.lte(0)) continue;
      const item = await this.deps.inventory.item(repo, l.itemId);
      const unit = await this.deps.inventory.unit(repo, item, l.uomId);
      // In the requisition's unit when what is left is a whole number of it; else the base unit.
      const inUnit = left.div(unit.factor);
      const whole = inUnit.toDecimalPlaces(4).mul(unit.factor).eq(left);
      lines.push({
        itemId: l.itemId,
        uomId: whole ? l.uomId : null,
        qty: whole ? inUnit.toDecimalPlaces(4).toFixed(4) : left.toFixed(4),
        rate: whole
          ? (l.estRate ?? '0')
          : new Decimal(l.estRate ?? 0).div(unit.factor).toDecimalPlaces(4).toFixed(4),
        vatPct: '0',
        requisitionLineId: l.id,
      });
    }
    if (!lines.length) throw rule('nothing_to_order', 'Everything on this requisition is ordered');
    const order = await this.createOrder(repo, {
      supplierId: input.supplierId,
      warehouseId: r.warehouseId,
      comparisonId: null,
      supplierRef: null,
      paymentTerms: null,
      expectedDate: r.requiredBy,
      lines,
    });
    return { orders: await this.orderRefs(repo, [order]) };
  }

  private async createOrder(
    repo: RepoContext,
    input: {
      supplierId: string;
      warehouseId: string;
      comparisonId: string | null;
      supplierRef: string | null;
      paymentTerms: string | null;
      expectedDate: string | null;
      lines: {
        itemId: string;
        uomId: string | null;
        qty: string;
        rate: string;
        vatPct: string;
        requisitionLineId: string;
      }[];
    },
  ) {
    const companyId = companyOf(repo);
    const today = this.today();
    const { number } = await this.deps.numbering.next(repo.tx, {
      companyId,
      docType: DOC_TYPES.order,
      date: today,
    });
    const id = newId();
    const expected = input.expectedDate && input.expectedDate >= today ? input.expectedDate : null;
    await repo.tx.insert(purOrders).values({
      id,
      ...stamp(repo),
      docNo: number,
      orderDate: today,
      supplierId: input.supplierId,
      warehouseId: input.warehouseId,
      expectedDate: expected,
      comparisonId: input.comparisonId,
      supplierRef: input.supplierRef,
      paymentTerms: input.paymentTerms,
    });
    await repo.tx.insert(purOrderLines).values(
      input.lines.map((l) => ({
        id: newId(),
        ...stamp(repo),
        orderId: id,
        itemId: l.itemId,
        uomId: l.uomId,
        qty: l.qty,
        rate: l.rate,
        vatPct: l.vatPct,
        requisitionLineId: l.requisitionLineId,
      })),
    );
    await this.recomputeOrder(repo, id);
    const [o] = await repo.tx.select().from(purOrders).where(eq(purOrders.id, id));
    await audit(repo, 'create', ENTITIES.order, id, {
      doc_no: number,
      supplier_id: input.supplierId,
      comparison_id: input.comparisonId,
      total: o!.total,
      lines: input.lines,
    });
    return o!;
  }

  // ---------------------------------------------------------------- purchase orders

  private async orderRow(repo: RepoContext, id: string, lock = false) {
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

  private async orderLines(repo: RepoContext, orderId: string) {
    return repo.tx
      .select()
      .from(purOrderLines)
      .where(and(eq(purOrderLines.orderId, orderId), isNull(purOrderLines.deletedAt)))
      .orderBy(asc(purOrderLines.createdAt), asc(purOrderLines.id));
  }

  /**
   * Order lines as saved by a user: a requisition line only on the same item of an approved
   * requisition (how much is left is checked under a lock when the order is approved).
   */
  async checkOrderLines(repo: RepoContext, rows: readonly Record<string, unknown>[]) {
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    for (const [i, row] of rows.entries()) {
      const itemId = str(row['item_id']);
      const reqLine = str(row['requisition_line_id']);
      if (!itemId || !reqLine) continue;
      const [l] = await repo.tx
        .select({
          itemId: purRequisitionLines.itemId,
          baseQty: purRequisitionLines.baseQty,
          orderedQty: purRequisitionLines.orderedQty,
          status: purRequisitions.status,
          docNo: purRequisitions.docNo,
        })
        .from(purRequisitionLines)
        .innerJoin(purRequisitions, eq(purRequisitions.id, purRequisitionLines.requisitionId))
        .where(
          and(
            eq(purRequisitionLines.id, reqLine),
            eq(purRequisitions.companyId, companyOf(repo)),
            isNull(purRequisitionLines.deletedAt),
          ),
        );
      const path = `lines[${i}].requisition_line_id`;
      if (!l) throw notFound('Requisition line');
      if (l.itemId !== itemId)
        throw rule(
          'item_mismatch',
          'The item differs from the requisition’s',
          `lines[${i}].item_id`,
        );
      if (l.status !== 'approved')
        throw rule(
          'requisition_not_open',
          `${l.docNo ?? 'The requisition'} is not open for ordering`,
          path,
        );
    }
  }

  /** Base quantities, line amounts, the totals and count (after every save). */
  async recomputeOrder(repo: RepoContext, id: string) {
    const lines = await this.orderLines(repo, id);
    const parts = [];
    for (const [i, l] of lines.entries()) {
      const item = await this.deps.inventory.item(repo, l.itemId);
      const { baseQty } = await this.deps.inventory.quantity(
        repo,
        item,
        l.uomId,
        l.qty,
        `lines[${i}].qty`,
      );
      const a = lineAmounts({
        qty: l.qty,
        rate: l.rate,
        discountPct: l.discountPct,
        vatPct: l.vatPct,
      });
      parts.push(a);
      await repo.tx
        .update(purOrderLines)
        .set({ baseQty, amount: a.amount })
        .where(eq(purOrderLines.id, l.id));
    }
    const t = totals(parts);
    await repo.tx
      .update(purOrders)
      .set({ lineCount: lines.length, ...t })
      .where(eq(purOrders.id, id));
    return t;
  }

  /**
   * Workflow hook `purchase.order.submit` (runs when the order is approved, or at once under the
   * auto-approve amount): the requisition lines it orders are locked in a fixed order and may
   * not be ordered past what was asked (`over_requisition`).
   */
  async onOrderApproved(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const o = await this.orderRow(repo, ctx.recordId, true);
    if (o.lineCount < 1) throw rule('no_lines', 'Add the items to order');
    await this.supplier(repo, o.supplierId);
    await this.deps.inventory.warehouse(repo, o.warehouseId);
    const lines = (await this.orderLines(repo, o.id)).filter((l) => l.requisitionLineId);
    const take = new Map<string, Decimal>();
    for (const l of lines)
      take.set(
        l.requisitionLineId!,
        (take.get(l.requisitionLineId!) ?? new Decimal(0)).add(l.baseQty ?? 0),
      );
    const ids = [...take.keys()].sort();
    const touchedReqs = new Set<string>();
    for (const lineId of ids) {
      const [rl] = await repo.tx
        .select()
        .from(purRequisitionLines)
        .where(eq(purRequisitionLines.id, lineId))
        .for('update');
      if (!rl) throw notFound('Requisition line');
      const r = await this.requisitionRow(repo, rl.requisitionId);
      if (r.status !== 'approved')
        throw rule(
          'requisition_not_open',
          `${r.docNo ?? 'The requisition'} is not open for ordering`,
        );
      const ordered = new Decimal(rl.orderedQty).add(take.get(lineId)!);
      if (ordered.gt(rl.baseQty ?? 0)) {
        const item = await this.deps.inventory.item(repo, rl.itemId, { active: false });
        throw rule(
          'over_requisition',
          `${item.code}: only ${remaining(rl.baseQty, rl.orderedQty)} (base unit) is left to order on ${r.docNo ?? 'the requisition'}`,
        );
      }
      await repo.tx
        .update(purRequisitionLines)
        .set({ orderedQty: ordered.toFixed(4) })
        .where(eq(purRequisitionLines.id, lineId));
      touchedReqs.add(rl.requisitionId);
    }
    for (const r of touchedReqs) await this.refreshOrderStatus(repo, r);
    await repo.tx.update(purOrders).set({ approvedOn: this.today() }).where(eq(purOrders.id, o.id));
  }

  /** Gives requisition quantity back: the order's lines less what was received. */
  private async release(repo: RepoContext, orderId: string) {
    const lines = (await this.orderLines(repo, orderId)).filter((l) => l.requisitionLineId);
    const give = new Map<string, Decimal>();
    for (const l of lines) {
      const open = Decimal.max(new Decimal(l.baseQty ?? 0).sub(l.receivedQty), 0);
      give.set(l.requisitionLineId!, (give.get(l.requisitionLineId!) ?? new Decimal(0)).add(open));
    }
    const reqs = new Set<string>();
    for (const lineId of [...give.keys()].sort()) {
      const [rl] = await repo.tx
        .select()
        .from(purRequisitionLines)
        .where(eq(purRequisitionLines.id, lineId))
        .for('update');
      if (!rl) continue;
      const left = Decimal.max(new Decimal(rl.orderedQty).sub(give.get(lineId)!), 0);
      await repo.tx
        .update(purRequisitionLines)
        .set({ orderedQty: left.toFixed(4) })
        .where(eq(purRequisitionLines.id, lineId));
      reqs.add(rl.requisitionId);
    }
    for (const r of reqs) await this.refreshOrderStatus(repo, r);
  }

  /** Workflow hook `purchase.order.cancel` (a reason): nothing received yet. */
  async onOrderCancel(ctx: TransitionHookContext) {
    const o = await this.orderRow(ctx.repo, ctx.recordId, true);
    const lines = await this.orderLines(ctx.repo, o.id);
    if (lines.some((l) => new Decimal(l.receivedQty).gt(0)))
      throw rule('order_received', 'Goods were received on this order: close it instead');
    if (o.approvedOn) await this.release(ctx.repo, o.id);
  }

  /** Workflow hook `purchase.order.close` (a reason): what was not delivered goes back. */
  async onOrderClose(ctx: TransitionHookContext) {
    const o = await this.orderRow(ctx.repo, ctx.recordId, true);
    await this.release(ctx.repo, o.id);
  }

  /** What the purchase order print shows beyond the record: supplier, delivery place, lines. */
  async orderPrintData(repo: RepoContext, id: string) {
    const o = await this.orderRow(repo, id);
    const supplier = await this.deps.parties.party(repo, o.supplierId);
    const warehouse = await this.deps.inventory.warehouse(repo, o.warehouseId, { active: false });
    const lines = [];
    for (const [i, l] of (await this.orderLines(repo, o.id)).entries()) {
      const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
      const unit = await this.deps.inventory.unit(repo, item, l.uomId);
      lines.push({
        no: i + 1,
        code: item.code,
        name: item.name,
        uom: unit.code,
        qty: l.qty,
        rate: l.rate,
        discountPct: l.discountPct,
        vatPct: l.vatPct,
        amount: l.amount ?? '0.00',
        deliveryDate: l.deliveryDate,
        note: l.note,
      });
    }
    return {
      supplier: supplier
        ? {
            code: supplier.code,
            name: supplier.name,
            address: supplier.address,
            phone: supplier.phone,
            bin: supplier.bin,
            tin: supplier.tin,
          }
        : null,
      deliverTo: { code: warehouse.code, name: warehouse.name, address: warehouse.address },
      lines,
    };
  }
}
