// Supplier bills (P6-04, 08-MODULES/purchase-inventory.md "Purchase"): the supplier's invoice
// against one purchase order, matched line by line —
//   - 3-way (bill ↔ order ↔ receipt): always for stock items, and for any line received through
//     a goods receipt; the bill takes no more than was accepted and not yet billed;
//   - 2-way (bill ↔ order): non-stock items and services billed without a receipt; no more than
//     was ordered and not yet billed.
// The billed rate (net of discount, before VAT) is compared with the order's: higher beyond the
// price tolerance setting is a mismatch, and the bill then also needs `pur.bill.approve_variance`.
// VDS and TDS rates come from a withholding provider (settings by goods / services by default;
// BD compliance can supply its own by service code, P8-03). Posting (after approval, workflow
// `pur_bill`) locks receipt and order lines in a fixed order, releases GRN clearing as the
// cumulative share of each receipt line, and posts:
//   Dr GRN clearing + price variance (receipt lines) | Dr purchase expense (2-way lines)
//   Dr VAT input · Cr VDS payable · Cr TDS payable · Cr supplier (or contractor) payable.
// Cancelling a posted bill (a reason) reverses its voucher and gives the quantities back.
import { Decimal } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import { BILL_AGGREGATE, billCancelled, billPosted } from './events.js';
import {
  audit,
  companyOf,
  notFound,
  rule,
  stamp,
  type TransitionHookContext,
} from './purchase-service.js';
import {
  BILL_DOC_TYPE,
  BILL_ENTITY,
  PURCHASE_MAPPINGS,
  RECEIVING_SETTINGS,
  ReceivingBase,
} from './receipt-service.js';
import { billJournal, billLineAmounts, netRate, priceMatch, proportionalValue } from './rules.js';
import { purBillLines, purBills, purGrnLines, purGrns, purOrderLines } from './schema.js';

/** What a posted bill or running bill withheld (BD compliance keeps the register, P8-03). */
export interface WithheldDocument {
  sourceEntity: string;
  sourceId: string;
  docNo: string | null;
  date: string;
  partyId: string;
  /** The value VDS and TDS were worked out on (before VAT). */
  base: string;
  vds: string;
  tds: string;
}

/**
 * VDS and TDS rates for a bill line (% of its taxable value). The default reads the settings
 * (goods = stock and non-stock items, services); BD compliance registers its own (rates by the
 * supplier's profile, stepped by the bill's amount) and keeps the register of what was withheld:
 * `recorded` when a bill is posted, `withdrawn` before a posted one is cancelled (it may refuse,
 * e.g. once the deduction was deposited).
 */
export interface WithholdingProvider {
  rates(
    repo: RepoContext,
    input: {
      supplier: { id: string; partyType: string; tin: string | null; bin: string | null };
      item: { id: string; code: string; itemType: string };
      settings: Record<string, unknown>;
      /** The bill's value before VAT (TDS steps by it). */
      amount?: string | null;
      /** The bill's date (rates in force). */
      date?: string | null;
    },
  ): Promise<{ vdsPct: string; tdsPct: string }>;
  recorded?(repo: RepoContext, doc: WithheldDocument): Promise<void>;
  withdrawn?(repo: RepoContext, source: { entity: string; id: string }): Promise<void>;
}

const pct = (value: unknown) => {
  try {
    const d = new Decimal(typeof value === 'number' || typeof value === 'string' ? value : 0);
    return d.gte(0) && d.lte(100) ? d.toFixed(2) : '0.00';
  } catch {
    return '0.00';
  }
};

export const settingsWithholding: WithholdingProvider = {
  rates(_repo, { item, settings }) {
    const service = item.itemType === 'service';
    return Promise.resolve({
      vdsPct: pct(settings[service ? RECEIVING_SETTINGS.vdsServices : RECEIVING_SETTINGS.vdsGoods]),
      tdsPct: pct(settings[service ? RECEIVING_SETTINGS.tdsServices : RECEIVING_SETTINGS.tdsGoods]),
    });
  },
};

type BillRow = typeof purBills.$inferSelect;
type BillLine = typeof purBillLines.$inferSelect;

export interface BillInput {
  supplierInvoiceNo: string;
  supplierInvoiceDate?: string | null | undefined;
  billDate?: string | null | undefined;
}

/** A number field of a saved row as text (absent or not a number → the fallback). */
const numText = (v: unknown, fallback: string) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;

export class BillService extends ReceivingBase {
  private withholding: WithholdingProvider = settingsWithholding;

  /** Replaces the VDS / TDS rate source (BD compliance, P8-03). */
  useWithholding(provider: WithholdingProvider) {
    this.withholding = provider;
  }

  private async billRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purBills)
      .where(
        and(
          eq(purBills.id, id),
          eq(purBills.companyId, companyOf(repo)),
          isNull(purBills.deletedAt),
        ),
      );
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw notFound('Supplier bill');
    return b;
  }

  private async billLines(repo: RepoContext, billId: string) {
    return repo.tx
      .select()
      .from(purBillLines)
      .where(and(eq(purBillLines.billId, billId), isNull(purBillLines.deletedAt)))
      .orderBy(asc(purBillLines.createdAt), asc(purBillLines.id));
  }

  /** An approved or short-closed order a bill can be made against (`order_not_billable`). */
  async billableOrder(repo: RepoContext, orderId: string, path = 'order_id') {
    const o = await this.orderRow(repo, orderId);
    if (o.status !== 'approved' && o.status !== 'closed')
      throw rule(
        'order_not_billable',
        `${o.docNo ?? 'The purchase order'} is not approved: nothing is billed on it`,
        path,
      );
    return o;
  }

  /** A supplier invoice number is entered once per supplier (`duplicate_invoice`). */
  async assertNewInvoice(
    repo: RepoContext,
    supplierId: string,
    invoiceNo: string,
    exceptBillId: string | null,
  ) {
    const [dup] = await repo.tx
      .select({ docNo: purBills.docNo })
      .from(purBills)
      .where(
        and(
          eq(purBills.companyId, companyOf(repo)),
          eq(purBills.supplierId, supplierId),
          sql`lower(${purBills.supplierInvoiceNo}) = lower(${invoiceNo.trim()})`,
          isNull(purBills.deletedAt),
          ne(purBills.status, 'cancelled'),
          ...(exceptBillId ? [ne(purBills.id, exceptBillId)] : []),
        ),
      )
      .limit(1);
    if (dup)
      throw rule(
        'duplicate_invoice',
        `This supplier invoice is already entered on ${dup.docNo ?? 'another bill'}`,
        'supplier_invoice_no',
      );
  }

  /** Quantity (base units) on bills not yet posted or cancelled, per order line and receipt line. */
  private async pending(repo: RepoContext, orderId: string) {
    const rows = await repo.tx
      .select({
        orderLineId: purBillLines.orderLineId,
        grnLineId: purBillLines.grnLineId,
        baseQty: purBillLines.baseQty,
      })
      .from(purBillLines)
      .innerJoin(purBills, eq(purBills.id, purBillLines.billId))
      .where(
        and(
          eq(purBills.orderId, orderId),
          inArray(purBills.status, ['draft', 'pending_approval']),
          isNull(purBills.deletedAt),
          isNull(purBillLines.deletedAt),
        ),
      );
    const byKey = new Map<string, Decimal>();
    for (const r of rows) {
      const key = r.grnLineId ?? `o:${r.orderLineId}`;
      byKey.set(key, (byKey.get(key) ?? new Decimal(0)).add(r.baseQty ?? 0));
    }
    return byKey;
  }

  /**
   * What is still to bill on the order, in each order line's unit: posted receipt lines not yet
   * billed (3-way), and non-stock / service lines with no receipt not yet billed (2-way) — less
   * what other unposted bills already hold.
   */
  private async openToBill(repo: RepoContext, orderId: string) {
    const lines = await this.orderLines(repo, orderId);
    const byId = new Map(lines.map((l) => [l.id, l]));
    const held = await this.pending(repo, orderId);
    const out: { orderLineId: string; grnLineId: string | null; qty: string }[] = [];
    const received = await repo.tx
      .select({ line: purGrnLines })
      .from(purGrnLines)
      .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
      .where(
        and(
          eq(purGrns.orderId, orderId),
          eq(purGrns.status, 'posted'),
          isNull(purGrns.deletedAt),
          isNull(purGrnLines.deletedAt),
        ),
      )
      .orderBy(asc(purGrns.createdAt), asc(purGrnLines.createdAt));
    const viaReceipt = new Set<string>();
    for (const { line: gl } of received) {
      viaReceipt.add(gl.orderLineId);
      const ol = byId.get(gl.orderLineId);
      if (!ol) continue;
      const left = new Decimal(gl.baseQty ?? 0).sub(gl.billedQty).sub(held.get(gl.id) ?? 0);
      if (left.lte(0)) continue;
      const { unit } = await this.lineUnit(repo, ol);
      const qty = left.div(unit.factor).toDecimalPlaces(4, Decimal.ROUND_DOWN);
      if (qty.gt(0)) out.push({ orderLineId: ol.id, grnLineId: gl.id, qty: qty.toFixed(4) });
    }
    for (const ol of lines) {
      if (viaReceipt.has(ol.id)) continue;
      const { item, unit } = await this.lineUnit(repo, ol);
      if (item.itemType === 'stock') continue;
      const left = new Decimal(ol.baseQty ?? 0).sub(ol.billedQty).sub(held.get(`o:${ol.id}`) ?? 0);
      if (left.lte(0)) continue;
      const qty = left.div(unit.factor).toDecimalPlaces(4, Decimal.ROUND_DOWN);
      if (qty.gt(0)) out.push({ orderLineId: ol.id, grnLineId: null, qty: qty.toFixed(4) });
    }
    return out;
  }

  private async insertLines(
    repo: RepoContext,
    billId: string,
    supplierId: string,
    billDate: string,
    open: readonly { orderLineId: string; grnLineId: string | null; qty: string }[],
  ) {
    if (!open.length) return;
    const supplier = await this.deps.parties.party(repo, supplierId);
    const settings = (await this.deps.settings?.(repo.tenantId)) ?? {};
    const found = [];
    let amount = new Decimal(0);
    for (const o of open) {
      const [ol] = await repo.tx
        .select()
        .from(purOrderLines)
        .where(eq(purOrderLines.id, o.orderLineId));
      if (!ol) continue;
      found.push({ o, ol });
      amount = amount.add(new Decimal(o.qty).mul(netRate(ol.rate, ol.discountPct)));
    }
    const rows = [];
    for (const { o, ol } of found) {
      const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
      const rates = supplier
        ? await this.withholding.rates(repo, {
            supplier: {
              id: supplier.id,
              partyType: supplier.partyType,
              tin: supplier.tin,
              bin: supplier.bin,
            },
            item: { id: item.id, code: item.code, itemType: item.itemType },
            settings,
            amount: amount.toFixed(2),
            date: billDate,
          })
        : { vdsPct: '0.00', tdsPct: '0.00' };
      rows.push({
        id: newId(),
        ...stamp(repo),
        billId,
        orderLineId: ol.id,
        grnLineId: o.grnLineId,
        itemId: ol.itemId,
        uomId: ol.uomId,
        qty: o.qty,
        rate: netRate(ol.rate, ol.discountPct).toFixed(4),
        vatPct: ol.vatPct,
        // VDS never above the VAT charged.
        vdsPct: Decimal.min(rates.vdsPct, ol.vatPct).toFixed(2),
        tdsPct: rates.tdsPct,
      });
    }
    if (rows.length) await repo.tx.insert(purBillLines).values(rows);
  }

  /** A draft bill of everything billable on the order (07 §4.u3). */
  async createForOrder(repo: RepoContext, orderId: string, input: BillInput) {
    const o = await this.billableOrder(repo, orderId);
    const invoiceNo = input.supplierInvoiceNo.trim();
    await this.assertNewInvoice(repo, o.supplierId, invoiceNo, null);
    const open = await this.openToBill(repo, o.id);
    if (!open.length) throw rule('nothing_to_bill', 'Nothing received or billable is left to bill');
    const id = newId();
    const billDate = input.billDate ?? this.today();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: BILL_DOC_TYPE,
        date: billDate,
      })
    ).number;
    await repo.tx.insert(purBills).values({
      id,
      ...stamp(repo),
      docNo,
      billDate,
      orderId: o.id,
      supplierId: o.supplierId,
      supplierInvoiceNo: invoiceNo,
      supplierInvoiceDate: input.supplierInvoiceDate ?? null,
    });
    await this.insertLines(repo, id, o.supplierId, billDate, open);
    await this.recompute(repo, id);
    await audit(repo, 'create', BILL_ENTITY, id, { docNo, orderId: o.id, invoiceNo });
    return { id, docNo };
  }

  /** A bill saved through the generic form: the order's supplier; lines if none were given. */
  async afterCreate(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const o = await this.orderRow(repo, b.orderId);
    await repo.tx.update(purBills).set({ supplierId: o.supplierId }).where(eq(purBills.id, b.id));
    if (!(await this.billLines(repo, b.id)).length)
      await this.insertLines(
        repo,
        b.id,
        o.supplierId,
        b.billDate,
        await this.openToBill(repo, o.id),
      );
    await this.recompute(repo, b.id);
  }

  /**
   * Lines as saved by a user: each an order line of the bill's order, once per receipt line; a
   * receipt line posted on that order line; stock items through a receipt; VDS within VAT.
   */
  async checkLines(repo: RepoContext, orderId: string, rows: readonly Record<string, unknown>[]) {
    const lines = new Map((await this.orderLines(repo, orderId)).map((l) => [l.id, l]));
    const seen = new Set<string>();
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    for (const [i, row] of rows.entries()) {
      const at = `lines[${i}]`;
      const lineId = str(row['order_line_id']);
      if (!lineId)
        throw rule(
          'order_line_required',
          'Each line is a line of the order',
          `${at}.order_line_id`,
        );
      const ol = lines.get(lineId);
      if (!ol)
        throw rule(
          'line_not_in_order',
          'This line is not on the purchase order',
          `${at}.order_line_id`,
        );
      const grnLineId = str(row['grn_line_id']);
      const key = grnLineId ?? `o:${lineId}`;
      if (seen.has(key))
        throw rule('duplicate_line', 'This line is on the bill twice', `${at}.order_line_id`);
      seen.add(key);
      if (grnLineId) {
        const [gl] = await repo.tx
          .select({ orderLineId: purGrnLines.orderLineId, status: purGrns.status })
          .from(purGrnLines)
          .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
          .where(and(eq(purGrnLines.id, grnLineId), isNull(purGrnLines.deletedAt)));
        if (!gl || gl.orderLineId !== lineId || gl.status !== 'posted')
          throw rule(
            'receipt_mismatch',
            'The receipt line is not a posted receipt of this order line',
            `${at}.grn_line_id`,
          );
      } else {
        const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
        if (item.itemType === 'stock')
          throw rule(
            'receipt_required',
            `${item.code} is a stock item: bill it against its goods receipt`,
            `${at}.grn_line_id`,
          );
      }
      const vat = new Decimal(numText(row['vat_pct'], ol.vatPct));
      if (new Decimal(numText(row['vds_pct'], '0')).gt(vat))
        throw rule('vds_over_vat', 'VDS can’t be more than the VAT charged', `${at}.vds_pct`);
    }
  }

  /** Item, unit, base quantity, amounts, the order rate and match per line; totals. */
  async recompute(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const lines = await this.billLines(repo, b.id);
    const orderLines = new Map((await this.orderLines(repo, b.orderId)).map((l) => [l.id, l]));
    const tolerance = await this.setting(repo, RECEIVING_SETTINGS.priceTolerance);
    const sum = {
      taxable: new Decimal(0),
      vat: new Decimal(0),
      vds: new Decimal(0),
      tds: new Decimal(0),
    };
    let mismatches = 0;
    for (const [i, l] of lines.entries()) {
      const ol = orderLines.get(l.orderLineId);
      if (!ol)
        throw rule('line_not_in_order', 'This line is not on the purchase order', `lines[${i}]`);
      const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
      const { baseQty } = await this.deps.inventory.quantity(
        repo,
        item,
        ol.uomId,
        l.qty,
        `lines[${i}].qty`,
      );
      const a = billLineAmounts({
        qty: l.qty,
        rate: l.rate,
        vatPct: l.vatPct,
        vdsPct: l.vdsPct,
        tdsPct: l.tdsPct,
      });
      const poRate = netRate(ol.rate, ol.discountPct).toFixed(4);
      const match = priceMatch(l.rate, poRate, tolerance);
      if (match.status === 'mismatch') mismatches += 1;
      sum.taxable = sum.taxable.add(a.taxable);
      sum.vat = sum.vat.add(a.vat);
      sum.vds = sum.vds.add(a.vds);
      sum.tds = sum.tds.add(a.tds);
      await repo.tx
        .update(purBillLines)
        .set({
          itemId: ol.itemId,
          uomId: ol.uomId,
          baseQty,
          poRate,
          ...a,
          variancePct: match.variancePct,
          matchStatus: match.status,
        })
        .where(eq(purBillLines.id, l.id));
    }
    const total = sum.taxable.add(sum.vat);
    await repo.tx
      .update(purBills)
      .set({
        lineCount: lines.length,
        mismatchCount: mismatches,
        taxableTotal: sum.taxable.toFixed(2),
        vatTotal: sum.vat.toFixed(2),
        vdsTotal: sum.vds.toFixed(2),
        tdsTotal: sum.tds.toFixed(2),
        total: total.toFixed(2),
        payable: total.sub(sum.vds).sub(sum.tds).toFixed(2),
      })
      .where(eq(purBills.id, b.id));
  }

  /** The supplier's payable account: contractors' own, else suppliers'. */
  private async payableKey(repo: RepoContext, supplierId: string) {
    const p = await this.deps.parties.party(repo, supplierId);
    return p?.partyType === 'contractor'
      ? PURCHASE_MAPPINGS.contractorPayable
      : PURCHASE_MAPPINGS.supplierPayable;
  }

  private async accounts(repo: RepoContext, supplierId: string) {
    const m = (k: string) => this.deps.accounting.mapping(repo, k);
    return {
      clearing: await m(PURCHASE_MAPPINGS.clearing),
      variance: await m(PURCHASE_MAPPINGS.variance),
      expense: await m(PURCHASE_MAPPINGS.expense),
      vatInput: await m(PURCHASE_MAPPINGS.vatInput),
      vds: await m(PURCHASE_MAPPINGS.vds),
      tds: await m(PURCHASE_MAPPINGS.tds),
      payable: await m(await this.payableKey(repo, supplierId)),
    };
  }

  /** Cost centre of a warehouse or site (receipts post there; 2-way lines on the order's). */
  private async costCenter(
    repo: RepoContext,
    warehouseId: string | null,
    cache: Map<string, string>,
  ) {
    if (!warehouseId) return null;
    if (!cache.has(warehouseId)) {
      const w = await this.deps.inventory.warehouse(repo, warehouseId, { active: false });
      cache.set(warehouseId, w.costCenterId);
    }
    return cache.get(warehouseId)!;
  }

  /**
   * Journal lines of the bill. Draft bills show what posting now would clear; posted bills what
   * they cleared. With `lock`, receipt lines are locked and their billed quantities checked.
   */
  private async journalLines(repo: RepoContext, b: BillRow, lines: readonly BillLine[]) {
    const order = await this.orderRow(repo, b.orderId);
    const centres = new Map<string, string>();
    const out = [];
    for (const l of lines) {
      let cleared: string | null = null;
      let warehouseId: string | null = order.warehouseId;
      if (l.grnLineId) {
        const [g] = await repo.tx
          .select({ line: purGrnLines, warehouseId: purGrns.warehouseId })
          .from(purGrnLines)
          .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
          .where(eq(purGrnLines.id, l.grnLineId));
        warehouseId = g?.warehouseId ?? warehouseId;
        cleared =
          l.clearedValue ??
          (g
            ? proportionalValue({
                total: g.line.value ?? 0,
                qty: g.line.baseQty ?? 0,
                done: g.line.billedQty,
                doneValue: g.line.billedValue,
                take: l.baseQty ?? 0,
              })
            : '0.00');
      }
      out.push({
        taxable: l.taxable ?? '0',
        vat: l.vat ?? '0',
        vds: l.vds ?? '0',
        tds: l.tds ?? '0',
        cleared,
        costCenterId: await this.costCenter(repo, warehouseId, centres),
      });
    }
    return out;
  }

  /** Workflow hook `purchase.bill.submit` (after the approvals): posts the bill. */
  async onPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.billRow(repo, ctx.recordId, true);
    if (b.postedOn) throw rule('already_posted', `${b.docNo ?? 'The bill'} is already posted`);
    const o = await this.billableOrder(repo, b.orderId);
    if (!b.supplierId) throw rule('no_supplier', 'The bill has no supplier');
    await this.assertNewInvoice(repo, b.supplierId, b.supplierInvoiceNo, b.id);
    await this.recompute(repo, b.id);
    const bill = await this.billRow(repo, b.id);
    const lines = await this.billLines(repo, b.id);
    if (!lines.length) throw rule('no_lines', 'Add the lines billed', 'lines');
    const locked = await this.lockOrderLines(
      repo,
      lines.map((l) => l.orderLineId),
    );
    const viaReceipt = await this.receivedLineIds(repo, [...locked.keys()]);
    const grnIds = [
      ...new Set(lines.map((l) => l.grnLineId).filter((x): x is string => !!x)),
    ].sort();
    const grnLines = new Map<string, typeof purGrnLines.$inferSelect>();
    for (const id of grnIds) {
      const [gl] = await repo.tx
        .select()
        .from(purGrnLines)
        .where(eq(purGrnLines.id, id))
        .for('update');
      if (!gl) throw notFound('Receipt line');
      grnLines.set(id, gl);
    }
    for (const [i, l] of lines.entries()) {
      const ol = locked.get(l.orderLineId)!;
      const item = await this.deps.inventory.item(repo, ol.itemId, { active: false });
      const take = new Decimal(l.baseQty ?? 0);
      if (new Decimal(l.vds ?? 0).gt(l.vat ?? 0))
        throw rule('vds_over_vat', 'VDS can’t be more than the VAT charged', `lines[${i}].vds_pct`);
      let cleared: string | null = null;
      if (l.grnLineId) {
        const gl = grnLines.get(l.grnLineId)!;
        const after = new Decimal(gl.billedQty).add(take);
        if (after.gt(gl.baseQty ?? 0))
          throw rule(
            'over_billed',
            `${item.code}: only ${Decimal.max(new Decimal(gl.baseQty ?? 0).sub(gl.billedQty), 0).toFixed(4)} (base unit) of this receipt is left to bill`,
            `lines[${i}].qty`,
          );
        cleared = proportionalValue({
          total: gl.value ?? 0,
          qty: gl.baseQty ?? 0,
          done: gl.billedQty,
          doneValue: gl.billedValue,
          take,
        });
        gl.billedQty = after.toFixed(4);
        gl.billedValue = new Decimal(gl.billedValue).add(cleared).toFixed(2);
        await repo.tx
          .update(purGrnLines)
          .set({ billedQty: gl.billedQty, billedValue: gl.billedValue })
          .where(eq(purGrnLines.id, gl.id));
      } else {
        if (item.itemType === 'stock' || viaReceipt.has(ol.id))
          throw rule(
            'receipt_required',
            `${item.code} is received through goods receipts: bill it against them`,
            `lines[${i}].grn_line_id`,
          );
        if (new Decimal(ol.billedQty).add(take).gt(ol.baseQty ?? 0))
          throw rule(
            'over_billed',
            `${item.code}: only ${Decimal.max(new Decimal(ol.baseQty ?? 0).sub(ol.billedQty), 0).toFixed(4)} (base unit) is left to bill on the order`,
            `lines[${i}].qty`,
          );
      }
      ol.billedQty = new Decimal(ol.billedQty).add(take).toFixed(4);
      await repo.tx
        .update(purOrderLines)
        .set({ billedQty: ol.billedQty })
        .where(eq(purOrderLines.id, ol.id));
      await repo.tx
        .update(purBillLines)
        .set({ clearedValue: cleared })
        .where(eq(purBillLines.id, l.id));
      l.clearedValue = cleared;
    }
    const narration = `Supplier bill ${bill.docNo ?? ''} · ${bill.supplierInvoiceNo} · ${o.docNo ?? ''}`;
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: bill.billDate,
      narration,
      partyId: bill.supplierId,
      sourceEntity: BILL_ENTITY,
      sourceId: bill.id,
      lines: billJournal({
        accounts: await this.accounts(repo, bill.supplierId!),
        supplierId: bill.supplierId!,
        narration,
        lines: await this.journalLines(repo, bill, lines),
      }),
    });
    const today = this.today();
    await repo.tx
      .update(purBills)
      .set({ voucherId: v.voucherId, postedOn: today })
      .where(eq(purBills.id, bill.id));
    await this.refreshOrderProgress(repo, o.id);
    await publish(repo, billPosted, this.facts(repo, bill, v.voucherId), {
      aggregate: BILL_AGGREGATE,
      aggregateId: bill.id,
    });
    await this.withholding.recorded?.(repo, {
      sourceEntity: BILL_ENTITY,
      sourceId: bill.id,
      docNo: bill.docNo,
      date: bill.billDate,
      partyId: bill.supplierId!,
      base: bill.taxableTotal,
      vds: bill.vdsTotal,
      tds: bill.tdsTotal,
    });
    await audit(repo, 'transition', BILL_ENTITY, bill.id, {
      to: 'posted',
      docNo: bill.docNo,
      payable: bill.payable,
      voucher: v.docNo,
    });
  }

  private facts(repo: RepoContext, b: BillRow, voucherId: string | null) {
    return {
      billId: b.id,
      docNo: b.docNo ?? '',
      billDate: b.billDate,
      supplierId: b.supplierId!,
      supplierInvoiceNo: b.supplierInvoiceNo,
      orderId: b.orderId,
      taxable: b.taxableTotal,
      vat: b.vatTotal,
      vds: b.vdsTotal,
      tds: b.tdsTotal,
      payable: b.payable,
      voucherId,
      companyId: companyOf(repo),
    };
  }

  /** Workflow hook `purchase.bill.cancel` (a reason): a posted bill's voucher is reversed. */
  async onCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.billRow(repo, ctx.recordId, true);
    if (!b.postedOn || b.cancelledOn) return;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the bill is cancelled', 'comment');
    await this.withholding.withdrawn?.(repo, { entity: BILL_ENTITY, id: b.id });
    if (b.voucherId) await this.deps.accounting.reverse(repo, b.voucherId, reason);
    const lines = await this.billLines(repo, b.id);
    const locked = await this.lockOrderLines(
      repo,
      lines.map((l) => l.orderLineId),
    );
    for (const id of [
      ...new Set(lines.map((l) => l.grnLineId).filter((x): x is string => !!x)),
    ].sort())
      await repo.tx
        .select({ id: purGrnLines.id })
        .from(purGrnLines)
        .where(eq(purGrnLines.id, id))
        .for('update');
    for (const l of lines) {
      const take = new Decimal(l.baseQty ?? 0);
      const ol = locked.get(l.orderLineId)!;
      ol.billedQty = Decimal.max(new Decimal(ol.billedQty).sub(take), 0).toFixed(4);
      await repo.tx
        .update(purOrderLines)
        .set({ billedQty: ol.billedQty })
        .where(eq(purOrderLines.id, ol.id));
      if (l.grnLineId)
        await repo.tx
          .update(purGrnLines)
          .set({
            billedQty: sql`greatest(${purGrnLines.billedQty} - ${take.toFixed(4)}, 0)`,
            billedValue: sql`greatest(${purGrnLines.billedValue} - ${l.clearedValue ?? '0'}, 0)`,
          })
          .where(eq(purGrnLines.id, l.grnLineId));
    }
    const today = this.today();
    await repo.tx
      .update(purBills)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(purBills.id, b.id));
    await this.refreshOrderProgress(repo, b.orderId);
    await publish(
      repo,
      billCancelled,
      { ...this.facts(repo, b, b.voucherId), reason },
      { aggregate: BILL_AGGREGATE, aggregateId: b.id },
    );
    await audit(repo, 'transition', BILL_ENTITY, b.id, { to: 'cancelled', reason });
  }

  /** The bill's match card: per line the order and receipt figures, and the journal it posts. */
  async match(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const lines = await this.billLines(repo, b.id);
    const orderLines = new Map((await this.orderLines(repo, b.orderId)).map((l) => [l.id, l]));
    const order = await this.orderRow(repo, b.orderId);
    const tolerance = await this.setting(repo, RECEIVING_SETTINGS.priceTolerance);
    const out = [];
    for (const l of lines) {
      const ol = orderLines.get(l.orderLineId);
      if (!ol) continue;
      const { item, unit } = await this.lineUnit(repo, ol);
      const inUnit = (base: string | null) =>
        new Decimal(base ?? 0).div(unit.factor).toDecimalPlaces(4).toFixed(4);
      let receipt: { id: string; docNo: string | null; accepted: string } | null = null;
      if (l.grnLineId) {
        const [g] = await repo.tx
          .select({ id: purGrns.id, docNo: purGrns.docNo, accepted: purGrnLines.acceptedQty })
          .from(purGrnLines)
          .innerJoin(purGrns, eq(purGrns.id, purGrnLines.grnId))
          .where(eq(purGrnLines.id, l.grnLineId));
        receipt = g ?? null;
      }
      out.push({
        id: l.id,
        itemCode: item.code,
        itemName: item.name,
        uom: unit.code,
        way: l.grnLineId ? ('three_way' as const) : ('two_way' as const),
        ordered: ol.qty,
        receipt,
        billedOnOrder: inUnit(ol.billedQty),
        qty: l.qty,
        rate: l.rate,
        poRate: l.poRate ?? netRate(ol.rate, ol.discountPct).toFixed(4),
        variancePct: l.variancePct,
        matchStatus: (l.matchStatus ?? 'matched') as 'matched' | 'within_tolerance' | 'mismatch',
        taxable: l.taxable ?? '0.00',
        vatPct: l.vatPct,
        vat: l.vat ?? '0.00',
        vdsPct: l.vdsPct,
        vds: l.vds ?? '0.00',
        tdsPct: l.tdsPct,
        tds: l.tds ?? '0.00',
      });
    }
    let journal: {
      code: string;
      name: string;
      nameBn: string | null;
      debit: string;
      credit: string;
    }[] = [];
    let journalProblem: string | null = null;
    if (b.supplierId && lines.length && b.status !== 'cancelled') {
      try {
        const posted = billJournal({
          accounts: await this.accounts(repo, b.supplierId),
          supplierId: b.supplierId,
          narration: '',
          lines: await this.journalLines(repo, b, lines),
        });
        const names = await this.deps.accounting.accountNames(
          repo,
          posted.map((p) => p.accountId),
        );
        journal = posted.map((p) => {
          const n = names.get(p.accountId);
          return {
            code: n?.code ?? '',
            name: n?.name ?? '',
            nameBn: n?.nameBn ?? null,
            debit: p.debit ?? '0.00',
            credit: p.credit ?? '0.00',
          };
        });
      } catch (e) {
        journalProblem = e instanceof Error ? e.message : String(e);
      }
    }
    const supplier = b.supplierId ? await this.deps.parties.party(repo, b.supplierId) : null;
    return {
      bill: {
        id: b.id,
        docNo: b.docNo,
        status: b.status,
        supplier: supplier?.name ?? '',
        supplierInvoiceNo: b.supplierInvoiceNo,
        orderId: order.id,
        orderNo: order.docNo,
        tolerancePct: tolerance,
        mismatchCount: b.mismatchCount,
      },
      lines: out,
      totals: {
        taxable: b.taxableTotal,
        vat: b.vatTotal,
        vds: b.vdsTotal,
        tds: b.tdsTotal,
        total: b.total,
        payable: b.payable,
      },
      journal,
      journalProblem,
    };
  }
}
