// Sales documents (P7-06, 08-MODULES/sales-general.md):
//   - price lists: the default list or a customer's, valid in a date range; a line with no rate
//     takes the list's price (and its VAT %) when saved;
//   - quotations (feature `sales.quotations`): sent, accepted or rejected; an accepted quotation
//     becomes a draft invoice (workflow `sal_quotation`, transition `invoice`);
//   - invoices: lines of an item (stock, non-stock or service) or a described charge, with
//     discount and VAT; posting (workflow `sal_invoice`) issues stocked lines from the invoice's
//     warehouse at the average cost and posts
//       Dr customer receivable / Cr sales, Cr VAT output; Dr cost of goods sold / Cr inventory;
//     cancelling (a reason) reverses both, refused once receipts or credit notes are applied;
//   - credit notes: against a posted invoice, a reason, lines of its lines (no more than is left
//     to credit), approved (`sal_credit_note`) and posted in reverse; goods taken back return
//     to the warehouse at the cost they left at. A credit note is applied to its invoice up to
//     what is outstanding; the rest stays on the customer's account.
// What an invoice has received and been credited is recounted from the live allocations of
// posted receipts and credit notes under the invoice's row lock (`refreshInvoice`).
import { Decimal, toBusinessDate } from '@nexus/contracts';
import { publish } from '@nexus/core-events';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';

import {
  addDays,
  audit,
  companyOf,
  CUSTOMER_TYPES,
  daysSetting,
  DOC_TYPES,
  ENTITIES,
  notFound,
  pctSetting,
  rule,
  SALES_MAPPINGS,
  SALES_SETTINGS,
  type SalesDeps,
  stamp,
  str,
  touched,
  type TransitionHookContext,
} from './common.js';
import {
  CREDIT_NOTE_AGGREGATE,
  creditNoteCancelled,
  creditNotePosted,
  INVOICE_AGGREGATE,
  invoiceCancelled,
  invoicePosted,
} from './events.js';
import {
  creditNoteJournal,
  invoiceJournal,
  type JournalLine,
  type JournalSaleLine,
  lineAmounts,
  netRate,
  pickPriceList,
  settlement,
  totals,
} from './rules.js';
import {
  salCreditAllocations,
  salCreditNoteLines,
  salCreditNotes,
  salInvoiceLines,
  salInvoices,
  salPriceListItems,
  salPriceLists,
  salQuotationLines,
  salQuotations,
  salReceiptAllocations,
  salReceipts,
} from './schema.js';

export type InvoiceRow = typeof salInvoices.$inferSelect;
export type InvoiceLine = typeof salInvoiceLines.$inferSelect;
type CreditNoteRow = typeof salCreditNotes.$inferSelect;
type CreditNoteLine = typeof salCreditNoteLines.$inferSelect;

type Num = string | number | Decimal;
const z2 = (v: Num | null | undefined) => new Decimal(v ?? 0);

/** Date ranges overlap (open ends are unbounded). */
const overlaps = (
  a: { validFrom: string | null; validTo: string | null },
  b: { validFrom: string | null; validTo: string | null },
) =>
  (a.validFrom ?? '0000-01-01') <= (b.validTo ?? '9999-12-31') &&
  (b.validFrom ?? '0000-01-01') <= (a.validTo ?? '9999-12-31');

export class SalesService {
  protected readonly now: () => Date;

  constructor(readonly deps: SalesDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  today(): string {
    return toBusinessDate(this.now());
  }

  private async settingValues(repo: RepoContext) {
    return (await this.deps.settings?.(repo.tenantId)) ?? {};
  }

  async defaultVat(repo: RepoContext) {
    return pctSetting((await this.settingValues(repo))[SALES_SETTINGS.defaultVat], '15');
  }

  async paymentTerms(repo: RepoContext) {
    return daysSetting((await this.settingValues(repo))[SALES_SETTINGS.paymentTerms], 30);
  }

  // ---------------------------------------------------------------- shared checks

  /** A live, active customer (party type customer or other). */
  async customer(repo: RepoContext, id: string, path = 'customer_id') {
    const p = await this.deps.parties.party(repo, id);
    if (!p) throw notFound('Customer');
    if (!(CUSTOMER_TYPES as readonly string[]).includes(p.partyType))
      throw rule('not_customer', `${p.name} is not a customer`, path);
    if (!p.active) throw rule('customer_inactive', `${p.name} is not active`, path);
    return p;
  }

  async warehouse(repo: RepoContext, id: string) {
    return this.deps.inventory.warehouse(repo, id);
  }

  async costCenter(repo: RepoContext, id: string, path = 'cost_center_id') {
    const cc = await this.deps.parties.costCenter(repo, id);
    if (!cc) throw rule('cost_center_unknown', 'Choose a cost centre of this company', path);
    return cc;
  }

  async invoiceRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(salInvoices)
      .where(
        and(
          eq(salInvoices.id, id),
          eq(salInvoices.companyId, companyOf(repo)),
          isNull(salInvoices.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound('Invoice');
    return r;
  }

  async invoiceLines(repo: RepoContext, invoiceId: string) {
    return repo.tx
      .select()
      .from(salInvoiceLines)
      .where(and(eq(salInvoiceLines.invoiceId, invoiceId), isNull(salInvoiceLines.deletedAt)))
      .orderBy(asc(salInvoiceLines.createdAt), asc(salInvoiceLines.id));
  }

  private async quotationRow(repo: RepoContext, id: string) {
    const [r] = await repo.tx
      .select()
      .from(salQuotations)
      .where(
        and(
          eq(salQuotations.id, id),
          eq(salQuotations.companyId, companyOf(repo)),
          isNull(salQuotations.deletedAt),
        ),
      );
    if (!r) throw notFound('Quotation');
    return r;
  }

  private async quotationLines(repo: RepoContext, quotationId: string) {
    return repo.tx
      .select()
      .from(salQuotationLines)
      .where(
        and(eq(salQuotationLines.quotationId, quotationId), isNull(salQuotationLines.deletedAt)),
      )
      .orderBy(asc(salQuotationLines.createdAt), asc(salQuotationLines.id));
  }

  async creditNoteRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(salCreditNotes)
      .where(
        and(
          eq(salCreditNotes.id, id),
          eq(salCreditNotes.companyId, companyOf(repo)),
          isNull(salCreditNotes.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound('Credit note');
    return r;
  }

  async creditNoteLines(repo: RepoContext, creditNoteId: string) {
    return repo.tx
      .select()
      .from(salCreditNoteLines)
      .where(
        and(
          eq(salCreditNoteLines.creditNoteId, creditNoteId),
          isNull(salCreditNoteLines.deletedAt),
        ),
      )
      .orderBy(asc(salCreditNoteLines.createdAt), asc(salCreditNoteLines.id));
  }

  /** A posted invoice (credit notes, receipts and allocations are made against one). */
  async postedInvoice(repo: RepoContext, id: string, path = 'invoice_id', lock = false) {
    const inv = await this.invoiceRow(repo, id, lock);
    if (inv.status !== 'posted' || !inv.postedOn)
      throw rule(
        'invoice_not_posted',
        `${inv.docNo ?? 'The invoice'} is not posted: nothing is credited or received on it`,
        path,
      );
    return inv;
  }

  /** Locks invoices in a fixed order (allocations never deadlock). */
  async lockInvoices(repo: RepoContext, ids: readonly string[]) {
    const out = new Map<string, InvoiceRow>();
    for (const id of [...new Set(ids)].sort()) out.set(id, await this.invoiceRow(repo, id, true));
    return out;
  }

  /**
   * Recounts what an invoice has received (allocations of receipts posted and not cancelled) and
   * been credited (likewise of credit notes; by the posted / cancelled dates, so it holds inside a
   * workflow hook before the state moves), its outstanding and payment status. Call with the
   * invoice locked.
   */
  async refreshInvoice(repo: RepoContext, invoiceId: string) {
    const inv = await this.invoiceRow(repo, invoiceId);
    const [r] = await repo.tx
      .select({ sum: sql<string>`coalesce(sum(${salReceiptAllocations.amount}), 0)` })
      .from(salReceiptAllocations)
      .innerJoin(salReceipts, eq(salReceipts.id, salReceiptAllocations.receiptId))
      .where(
        and(
          eq(salReceiptAllocations.invoiceId, invoiceId),
          isNotNull(salReceipts.postedOn),
          isNull(salReceipts.cancelledOn),
          isNull(salReceiptAllocations.deletedAt),
          isNull(salReceipts.deletedAt),
        ),
      );
    const [c] = await repo.tx
      .select({ sum: sql<string>`coalesce(sum(${salCreditAllocations.amount}), 0)` })
      .from(salCreditAllocations)
      .innerJoin(salCreditNotes, eq(salCreditNotes.id, salCreditAllocations.creditNoteId))
      .where(
        and(
          eq(salCreditAllocations.invoiceId, invoiceId),
          isNotNull(salCreditNotes.postedOn),
          isNull(salCreditNotes.cancelledOn),
          isNull(salCreditAllocations.deletedAt),
          isNull(salCreditNotes.deletedAt),
        ),
      );
    const received = z2(r?.sum).toFixed(2);
    const credited = z2(c?.sum).toFixed(2);
    const s = settlement({ total: inv.total, received, credited });
    await repo.tx
      .update(salInvoices)
      .set({ received, credited, ...s })
      .where(eq(salInvoices.id, invoiceId));
    return { ...inv, received, credited, ...s };
  }

  // ---------------------------------------------------------------- price lists

  /** A list's items: each item once per unit; a default list is for no one customer. */
  async checkPriceList(
    repo: RepoContext,
    record: {
      id: string | null;
      partyId: string | null;
      isDefault: boolean;
      active: boolean;
      validFrom: string | null;
      validTo: string | null;
    },
    rows: readonly Record<string, unknown>[] | undefined,
  ) {
    if (record.isDefault && record.partyId)
      throw rule(
        'default_for_customer',
        'A default price list is for every customer: leave the customer empty',
        'party_id',
      );
    if (record.partyId) await this.customer(repo, record.partyId, 'party_id');
    const seen = new Set<string>();
    rows?.forEach((r, i) => {
      const key = `${str(r['item_id'])}:${str(r['uom_id']) ?? ''}`;
      if (seen.has(key))
        throw rule(
          'duplicate_price',
          'This item is already priced in this unit on the list',
          `items[${i}].item_id`,
        );
      seen.add(key);
    });
    if (!record.active || (!record.isDefault && !record.partyId)) return;
    const others = await repo.tx
      .select()
      .from(salPriceLists)
      .where(
        and(
          eq(salPriceLists.companyId, companyOf(repo)),
          eq(salPriceLists.active, true),
          isNull(salPriceLists.deletedAt),
          record.partyId
            ? eq(salPriceLists.partyId, record.partyId)
            : eq(salPriceLists.isDefault, true),
          ...(record.id ? [ne(salPriceLists.id, record.id)] : []),
        ),
      );
    const clash = others.find((o) => overlaps(o, record));
    if (clash)
      throw rule(
        'price_list_overlap',
        `${clash.name} already applies in these dates: change its dates or deactivate it`,
        'valid_from',
      );
  }

  async afterPriceListSaved(repo: RepoContext, id: string) {
    const [n] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(salPriceListItems)
      .where(and(eq(salPriceListItems.priceListId, id), isNull(salPriceListItems.deletedAt)));
    await repo.tx
      .update(salPriceLists)
      .set({ itemCount: n?.n ?? 0 })
      .where(eq(salPriceLists.id, id));
  }

  /** The list a document prices from: the one chosen, else the customer's or the default. */
  async priceListFor(
    repo: RepoContext,
    input: { customerId: string; date: string; priceListId: string | null },
  ) {
    if (input.priceListId) return input.priceListId;
    const lists = await repo.tx
      .select()
      .from(salPriceLists)
      .where(and(eq(salPriceLists.companyId, companyOf(repo)), isNull(salPriceLists.deletedAt)));
    return pickPriceList(lists, input.customerId, input.date)?.id ?? null;
  }

  private async priceOf(
    repo: RepoContext,
    listId: string | null,
    itemId: string,
    uomId: string | null,
  ) {
    if (!listId) return null;
    const rows = await repo.tx
      .select()
      .from(salPriceListItems)
      .where(
        and(
          eq(salPriceListItems.priceListId, listId),
          eq(salPriceListItems.itemId, itemId),
          isNull(salPriceListItems.deletedAt),
        ),
      );
    return rows.find((r) => (r.uomId ?? null) === (uomId ?? null)) ?? null;
  }

  // ---------------------------------------------------------------- lines (quotes, invoices)

  /**
   * Prices and adds up document lines: base quantities, a rate (the list's when empty), VAT %
   * (the list's, else the default setting) and the amounts. Returns the totals.
   */
  private async priceLines(
    repo: RepoContext,
    header: { customerId: string; priceListId: string | null },
    lines: readonly (typeof salInvoiceLines.$inferSelect | typeof salQuotationLines.$inferSelect)[],
    save: (
      id: string,
      values: Partial<typeof salInvoiceLines.$inferInsert> & { baseQty: string | null },
    ) => Promise<void>,
  ) {
    const defaultVat = await this.defaultVat(repo);
    const amounts = [];
    for (const [i, l] of lines.entries()) {
      let baseQty: string | null = null;
      let price: { rate: string; vatPct: string | null } | null = null;
      let label = l.description ?? `Line ${i + 1}`;
      if (l.itemId) {
        const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
        label = item.code;
        ({ baseQty } = await this.deps.inventory.quantity(
          repo,
          item,
          l.uomId,
          l.qty,
          `lines[${i}].qty`,
        ));
        price = await this.priceOf(repo, header.priceListId, item.id, l.uomId);
      } else if (!l.description?.trim())
        throw rule('line_what', 'Choose an item or describe the charge', `lines[${i}].item_id`);
      const rate = l.rate ?? price?.rate ?? null;
      if (rate === null)
        throw rule(
          'rate_required',
          `${label}: no price on the price list — enter the rate`,
          `lines[${i}].rate`,
        );
      const vatPct = l.vatPct ?? price?.vatPct ?? defaultVat;
      const a = lineAmounts({ qty: l.qty, rate, discountPct: l.discountPct, vatPct });
      amounts.push(a);
      await save(l.id, {
        baseQty,
        rate: new Decimal(rate).toFixed(4),
        vatPct: new Decimal(vatPct).toFixed(2),
        discount: a.discount,
        taxable: a.taxable,
        vat: a.vat,
        amount: a.amount,
      });
    }
    return { count: lines.length, ...totals(amounts) };
  }

  /** A quotation's line prices and totals (after every save). */
  async recomputeQuotation(repo: RepoContext, id: string) {
    const q = await this.quotationRow(repo, id);
    const priceListId = await this.priceListFor(repo, {
      customerId: q.customerId,
      date: q.quotationDate,
      priceListId: q.priceListId,
    });
    const t = await this.priceLines(
      repo,
      { customerId: q.customerId, priceListId },
      await this.quotationLines(repo, q.id),
      async (lineId, values) => {
        await repo.tx.update(salQuotationLines).set(values).where(eq(salQuotationLines.id, lineId));
      },
    );
    await repo.tx
      .update(salQuotations)
      .set({
        priceListId,
        lineCount: t.count,
        discountTotal: t.discountTotal,
        taxableTotal: t.taxableTotal,
        vatTotal: t.vatTotal,
        total: t.total,
      })
      .where(eq(salQuotations.id, q.id));
  }

  /** An invoice's line prices, totals and due date (after every save of a draft). */
  async recomputeInvoice(repo: RepoContext, id: string) {
    const inv = await this.invoiceRow(repo, id);
    const lines = await this.invoiceLines(repo, inv.id);
    for (const [i, l] of lines.entries())
      if (l.costCenterId) await this.costCenter(repo, l.costCenterId, `lines[${i}].cost_center_id`);
    const priceListId = await this.priceListFor(repo, {
      customerId: inv.customerId,
      date: inv.invoiceDate,
      priceListId: inv.priceListId,
    });
    const t = await this.priceLines(
      repo,
      { customerId: inv.customerId, priceListId },
      lines,
      async (lineId, values) => {
        await repo.tx.update(salInvoiceLines).set(values).where(eq(salInvoiceLines.id, lineId));
      },
    );
    const dueDate = inv.dueDate ?? addDays(inv.invoiceDate, await this.paymentTerms(repo));
    await repo.tx
      .update(salInvoices)
      .set({
        priceListId,
        dueDate,
        lineCount: t.count,
        discountTotal: t.discountTotal,
        taxableTotal: t.taxableTotal,
        vatTotal: t.vatTotal,
        total: t.total,
        ...settlement({ total: t.total, received: 0, credited: 0 }),
      })
      .where(eq(salInvoices.id, inv.id));
  }

  /** Customer, warehouse and cost centre of an invoice as saved. */
  async checkInvoiceHeader(
    repo: RepoContext,
    record: { customerId: string | null; warehouseId: string | null; costCenterId: string | null },
    changed: (key: string) => boolean,
  ) {
    if (record.customerId && changed('customer_id')) await this.customer(repo, record.customerId);
    if (record.warehouseId && changed('warehouse_id'))
      await this.warehouse(repo, record.warehouseId);
    if (record.costCenterId && changed('cost_center_id'))
      await this.costCenter(repo, record.costCenterId);
  }

  // ---------------------------------------------------------------- invoice posting

  private async accounts(repo: RepoContext, withCost: boolean) {
    const m = (k: string) => this.deps.accounting.mapping(repo, k);
    return {
      receivable: await m(SALES_MAPPINGS.receivable),
      vatOutput: await m(SALES_MAPPINGS.vatOutput),
      revenue: await m(SALES_MAPPINGS.revenue),
      ...(withCost
        ? { cogs: await m(SALES_MAPPINGS.cogs), stock: await m(SALES_MAPPINGS.stock) }
        : {}),
    };
  }

  /** Each invoice line's item type (null = a described charge). */
  private async itemTypes(repo: RepoContext, lines: readonly { itemId: string | null }[]) {
    const out = new Map<string, Awaited<ReturnType<SalesDeps['inventory']['item']>>>();
    for (const l of lines)
      if (l.itemId && !out.has(l.itemId))
        out.set(l.itemId, await this.deps.inventory.item(repo, l.itemId, { active: false }));
    return out;
  }

  /** The journal an invoice posts (or would post: drafts show stock at no cost yet). */
  async invoiceJournalLines(
    repo: RepoContext,
    inv: InvoiceRow,
    lines: readonly InvoiceLine[],
  ): Promise<JournalLine[]> {
    const withCost = lines.some((l) => z2(l.cost).gt(0));
    const accounts = await this.accounts(repo, withCost);
    const stockCc = inv.warehouseId
      ? (await this.deps.inventory.warehouse(repo, inv.warehouseId, { active: false })).costCenterId
      : null;
    const saleLines: JournalSaleLine[] = lines.map((l) => ({
      revenueAccountId: accounts.revenue,
      costCenterId: l.costCenterId ?? inv.costCenterId,
      taxable: l.taxable ?? 0,
      vat: l.vat ?? 0,
      cost: l.cost,
      stockCostCenterId: stockCc,
    }));
    return invoiceJournal({
      accounts,
      customerId: inv.customerId,
      narration: `Sales invoice ${inv.docNo ?? ''}${inv.reference ? ` · ${inv.reference}` : ''}`,
      lines: saleLines,
    });
  }

  private invoiceFacts(repo: RepoContext, inv: InvoiceRow, voucherId: string | null) {
    return {
      invoiceId: inv.id,
      docNo: inv.docNo ?? '',
      invoiceDate: inv.invoiceDate,
      customerId: inv.customerId,
      taxable: inv.taxableTotal,
      vat: inv.vatTotal,
      total: inv.total,
      voucherId,
      companyId: companyOf(repo),
    };
  }

  /** Workflow hook `sales.invoice.post`: stock out at the average cost, then the voucher. */
  async onInvoicePost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const locked = await this.invoiceRow(repo, ctx.recordId, true);
    if (locked.postedOn)
      throw rule('already_posted', `${locked.docNo ?? 'The invoice'} is already posted`);
    await this.customer(repo, locked.customerId);
    await this.recomputeInvoice(repo, locked.id);
    const inv = await this.invoiceRow(repo, locked.id);
    const lines = await this.invoiceLines(repo, inv.id);
    if (!lines.length) throw rule('no_lines', 'Add what is sold', 'lines');
    if (!new Decimal(inv.total).gt(0))
      throw rule('zero_invoice', 'The invoice comes to nothing: check the rates', 'lines');
    const items = await this.itemTypes(repo, lines);
    const stocked = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.itemId && items.get(l.itemId)?.itemType === 'stock');
    let costTotal = new Decimal(0);
    if (stocked.length) {
      if (!inv.warehouseId)
        throw rule(
          'warehouse_required',
          'Choose the warehouse the goods leave from',
          'warehouse_id',
        );
      const w = await this.deps.inventory.warehouse(repo, inv.warehouseId);
      const moved = await this.deps.stock.post(
        repo,
        stocked.map(({ l, i }) => ({
          date: inv.invoiceDate,
          kind: 'issue' as const,
          warehouseId: w.id,
          itemId: l.itemId!,
          qty: l.baseQty ?? l.qty,
          path: `lines[${i}].qty`,
          costCenterId: w.costCenterId,
          source: { entity: ENTITIES.invoice, id: inv.id, lineId: l.id, no: inv.docNo },
          note: `Sales invoice ${inv.docNo ?? ''}`,
        })),
      );
      for (const [k, { l }] of stocked.entries()) {
        const cost = new Decimal(moved[k]?.value ?? 0).abs();
        const base = z2(l.baseQty ?? l.qty);
        l.cost = cost.toFixed(2);
        l.unitCost = base.isZero()
          ? '0'
          : cost.div(base).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toFixed(4);
        costTotal = costTotal.add(cost);
        await repo.tx
          .update(salInvoiceLines)
          .set({ cost: l.cost, unitCost: l.unitCost })
          .where(eq(salInvoiceLines.id, l.id));
      }
    }
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: inv.invoiceDate,
      narration: `Sales invoice ${inv.docNo ?? ''}`,
      partyId: inv.customerId,
      sourceEntity: ENTITIES.invoice,
      sourceId: inv.id,
      lines: await this.invoiceJournalLines(repo, inv, lines),
    });
    await repo.tx
      .update(salInvoices)
      .set({
        voucherId: v.voucherId,
        postedOn: this.today(),
        costTotal: costTotal.toFixed(2),
        ...settlement({ total: inv.total, received: 0, credited: 0 }),
        ...touched(repo),
      })
      .where(eq(salInvoices.id, inv.id));
    await publish(repo, invoicePosted, this.invoiceFacts(repo, inv, v.voucherId), {
      aggregate: INVOICE_AGGREGATE,
      aggregateId: inv.id,
    });
    await audit(repo, 'transition', ENTITIES.invoice, inv.id, {
      to: 'posted',
      docNo: inv.docNo,
      total: inv.total,
      voucher: v.docNo,
    });
  }

  /** Workflow hook `sales.invoice.cancel` (a reason): refused once anything is applied to it. */
  async onInvoiceCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const locked = await this.invoiceRow(repo, ctx.recordId, true);
    if (!locked.postedOn || locked.cancelledOn) return;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the invoice is cancelled', 'comment');
    const inv = await this.refreshInvoice(repo, locked.id);
    if (z2(inv.received).gt(0) || z2(inv.credited).gt(0))
      throw rule(
        'invoice_settled',
        'Receipts or credit notes are applied to this invoice: cancel them first',
      );
    const [openNote] = await repo.tx
      .select({ docNo: salCreditNotes.docNo })
      .from(salCreditNotes)
      .where(
        and(
          eq(salCreditNotes.invoiceId, inv.id),
          ne(salCreditNotes.status, 'cancelled'),
          isNull(salCreditNotes.deletedAt),
        ),
      )
      .limit(1);
    if (openNote)
      throw rule(
        'invoice_has_credit_notes',
        `Credit note ${openNote.docNo ?? ''} is made against this invoice: cancel it first`,
      );
    if (inv.voucherId) await this.deps.accounting.reverse(repo, inv.voucherId, reason);
    await this.deps.stock.reverse(
      repo,
      { entity: ENTITIES.invoice, id: inv.id },
      { note: `Cancelled: ${reason}` },
    );
    await repo.tx
      .update(salInvoices)
      .set({ cancelledOn: this.today(), cancelReason: reason, ...touched(repo) })
      .where(eq(salInvoices.id, inv.id));
    await publish(
      repo,
      invoiceCancelled,
      { ...this.invoiceFacts(repo, inv, inv.voucherId), reason },
      { aggregate: INVOICE_AGGREGATE, aggregateId: inv.id },
    );
    await audit(repo, 'transition', ENTITIES.invoice, inv.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- quotations

  /** Workflow hook `sales.quotation.invoice`: the accepted quotation becomes a draft invoice. */
  async onQuotationInvoice(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const q = await this.quotationRow(repo, ctx.recordId);
    if (q.invoiceId) throw rule('already_invoiced', `${q.docNo ?? 'The quotation'} is invoiced`);
    await this.customer(repo, q.customerId);
    const lines = await this.quotationLines(repo, q.id);
    if (!lines.length) throw rule('no_lines', 'The quotation has no lines', 'lines');
    const companyId = companyOf(repo);
    const date = this.today();
    const { number } = await this.deps.numbering.next(repo.tx, {
      companyId,
      docType: DOC_TYPES.invoice,
      date,
    });
    const id = newId();
    await repo.tx.insert(salInvoices).values({
      ...stamp(repo),
      id,
      docNo: number,
      invoiceDate: date,
      customerId: q.customerId,
      quotationId: q.id,
      priceListId: q.priceListId,
      reference: q.reference,
      note: q.note,
    });
    await repo.tx.insert(salInvoiceLines).values(
      lines.map((l) => ({
        ...stamp(repo),
        id: newId(),
        invoiceId: id,
        itemId: l.itemId,
        description: l.description,
        uomId: l.uomId,
        qty: l.qty,
        rate: l.rate,
        discountPct: l.discountPct,
        vatPct: l.vatPct,
        note: l.note,
      })),
    );
    await this.recomputeInvoice(repo, id);
    await repo.tx
      .update(salQuotations)
      .set({ invoiceId: id, ...touched(repo) })
      .where(eq(salQuotations.id, q.id));
    await audit(repo, 'create', ENTITIES.invoice, id, { docNo: number, quotation: q.docNo });
  }

  // ---------------------------------------------------------------- credit notes

  /** Credit note lines are the invoice's, each once. */
  async checkCreditLines(
    repo: RepoContext,
    invoiceId: string,
    rows: readonly Record<string, unknown>[],
  ) {
    const lineIds = new Set((await this.invoiceLines(repo, invoiceId)).map((l) => l.id));
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const id = str(r['invoice_line_id']);
      if (!id || !lineIds.has(id))
        throw rule(
          'line_not_on_invoice',
          'This line is not on the invoice',
          `lines[${i}].invoice_line_id`,
        );
      if (seen.has(id))
        throw rule(
          'duplicate_line',
          'This invoice line is already here',
          `lines[${i}].invoice_line_id`,
        );
      seen.add(id);
    });
  }

  /** A new credit note with no lines takes every line of the invoice not yet credited. */
  async afterCreditNoteCreate(repo: RepoContext, id: string) {
    const note = await this.creditNoteRow(repo, id);
    if (!(await this.creditNoteLines(repo, id)).length) {
      const rows = (await this.invoiceLines(repo, note.invoiceId))
        .map((l) => ({ l, left: z2(l.qty).sub(l.creditedQty) }))
        .filter(({ left }) => left.gt(0));
      if (rows.length)
        await repo.tx.insert(salCreditNoteLines).values(
          rows.map(({ l, left }) => ({
            ...stamp(repo),
            id: newId(),
            creditNoteId: id,
            invoiceLineId: l.id,
            qty: left.toFixed(4),
          })),
        );
    }
    await this.recomputeCreditNote(repo, id);
  }

  /** Lines from the invoice (item, unit, rate net of discount, VAT %), amounts and totals. */
  async recomputeCreditNote(repo: RepoContext, id: string) {
    const note = await this.creditNoteRow(repo, id);
    const inv = await this.invoiceRow(repo, note.invoiceId);
    const invLines = new Map((await this.invoiceLines(repo, inv.id)).map((l) => [l.id, l]));
    const lines = await this.creditNoteLines(repo, id);
    const items = await this.itemTypes(repo, [...invLines.values()]);
    const amounts = [];
    let cost = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const il = invLines.get(l.invoiceLineId);
      if (!il)
        throw rule(
          'line_not_on_invoice',
          'This line is not on the invoice',
          `lines[${i}].invoice_line_id`,
        );
      let baseQty: string | null = null;
      const item = il.itemId ? items.get(il.itemId) : undefined;
      if (item)
        ({ baseQty } = await this.deps.inventory.quantity(
          repo,
          item,
          il.uomId,
          l.qty,
          `lines[${i}].qty`,
        ));
      const rate = l.rate ?? netRate(il.rate ?? 0, il.discountPct).toFixed(4);
      const vatPct = l.vatPct ?? il.vatPct ?? '0';
      const a = lineAmounts({ qty: l.qty, rate, vatPct });
      amounts.push(a);
      const returns = note.returnToStock && item?.itemType === 'stock' && il.unitCost;
      const lineCost = returns
        ? z2(baseQty).mul(il.unitCost!).toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
        : null;
      if (lineCost) cost = cost.add(lineCost);
      await repo.tx
        .update(salCreditNoteLines)
        .set({
          itemId: il.itemId,
          description: il.description,
          uomId: il.uomId,
          baseQty,
          rate: new Decimal(rate).toFixed(4),
          vatPct: new Decimal(vatPct).toFixed(2),
          taxable: a.taxable,
          vat: a.vat,
          amount: a.amount,
          unitCost: returns ? il.unitCost : null,
          cost: lineCost?.toFixed(2) ?? null,
        })
        .where(eq(salCreditNoteLines.id, l.id));
    }
    const t = totals(amounts);
    await repo.tx
      .update(salCreditNotes)
      .set({
        customerId: inv.customerId,
        warehouseId: inv.warehouseId,
        lineCount: lines.length,
        taxableTotal: t.taxableTotal,
        vatTotal: t.vatTotal,
        total: t.total,
        costTotal: cost.toFixed(2),
        unapplied: t.total,
      })
      .where(eq(salCreditNotes.id, id));
  }

  /** The journal a credit note posts. */
  async creditNoteJournalLines(
    repo: RepoContext,
    note: CreditNoteRow,
    lines: readonly CreditNoteLine[],
  ): Promise<JournalLine[]> {
    const inv = await this.invoiceRow(repo, note.invoiceId);
    const invLines = new Map((await this.invoiceLines(repo, inv.id)).map((l) => [l.id, l]));
    const withCost = lines.some((l) => z2(l.cost).gt(0));
    const accounts = await this.accounts(repo, withCost);
    const stockCc =
      withCost && inv.warehouseId
        ? (await this.deps.inventory.warehouse(repo, inv.warehouseId, { active: false }))
            .costCenterId
        : null;
    return creditNoteJournal({
      accounts,
      customerId: inv.customerId,
      narration: `Credit note ${note.docNo ?? ''} · ${inv.docNo ?? ''}`,
      lines: lines.map((l) => ({
        revenueAccountId: accounts.revenue,
        costCenterId: invLines.get(l.invoiceLineId)?.costCenterId ?? inv.costCenterId,
        taxable: l.taxable ?? 0,
        vat: l.vat ?? 0,
        cost: l.cost,
        stockCostCenterId: stockCc,
      })),
    });
  }

  private creditFacts(repo: RepoContext, note: CreditNoteRow, voucherId: string | null) {
    return {
      creditNoteId: note.id,
      docNo: note.docNo ?? '',
      creditDate: note.creditDate,
      invoiceId: note.invoiceId,
      customerId: note.customerId!,
      taxable: note.taxableTotal,
      vat: note.vatTotal,
      total: note.total,
      voucherId,
      companyId: companyOf(repo),
    };
  }

  /**
   * Workflow hook `sales.credit_note.submit` (after approval): no more than is left to credit
   * per invoice line, goods back to stock, the voucher, then applied to its invoice.
   */
  async onCreditNotePost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const locked = await this.creditNoteRow(repo, ctx.recordId, true);
    if (locked.postedOn)
      throw rule('already_posted', `${locked.docNo ?? 'The credit note'} is already posted`);
    await this.postedInvoice(repo, locked.invoiceId, 'invoice_id', true);
    await this.recomputeCreditNote(repo, locked.id);
    const note = await this.creditNoteRow(repo, locked.id);
    const lines = await this.creditNoteLines(repo, note.id);
    if (!lines.length) throw rule('no_lines', 'Add what is credited', 'lines');
    if (!new Decimal(note.total).gt(0))
      throw rule('zero_credit', 'The credit note comes to nothing', 'lines');
    const invLines = new Map<string, InvoiceLine>();
    for (const id of [...new Set(lines.map((l) => l.invoiceLineId))].sort()) {
      const [il] = await repo.tx
        .select()
        .from(salInvoiceLines)
        .where(eq(salInvoiceLines.id, id))
        .for('update');
      if (!il) throw notFound('Invoice line');
      invLines.set(id, il);
    }
    for (const [i, l] of lines.entries()) {
      const il = invLines.get(l.invoiceLineId)!;
      const after = z2(il.creditedQty).add(l.qty);
      if (after.gt(il.qty))
        throw rule(
          'over_credit',
          `Only ${Decimal.max(z2(il.qty).sub(il.creditedQty), 0).toFixed(4)} of this line is left to credit`,
          `lines[${i}].qty`,
        );
      il.creditedQty = after.toFixed(4);
      await repo.tx
        .update(salInvoiceLines)
        .set({ creditedQty: il.creditedQty })
        .where(eq(salInvoiceLines.id, il.id));
    }
    const back = lines.filter((l) => l.itemId && z2(l.cost).gt(0));
    if (back.length) {
      if (!note.warehouseId)
        throw rule('warehouse_required', 'The invoice has no warehouse to take goods back to');
      const w = await this.deps.inventory.warehouse(repo, note.warehouseId, { active: false });
      await this.deps.stock.post(
        repo,
        back.map((l) => ({
          date: note.creditDate,
          kind: 'return_in' as const,
          warehouseId: w.id,
          itemId: l.itemId!,
          qty: l.baseQty ?? l.qty,
          value: l.cost!,
          path: `lines[${lines.indexOf(l)}].qty`,
          costCenterId: w.costCenterId,
          source: { entity: ENTITIES.creditNote, id: note.id, lineId: l.id, no: note.docNo },
          note: `Credit note ${note.docNo ?? ''}`,
        })),
      );
    }
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: note.creditDate,
      narration: `Credit note ${note.docNo ?? ''}`,
      partyId: note.customerId,
      sourceEntity: ENTITIES.creditNote,
      sourceId: note.id,
      lines: await this.creditNoteJournalLines(repo, note, lines),
    });
    await repo.tx
      .update(salCreditNotes)
      .set({ voucherId: v.voucherId, postedOn: this.today(), ...touched(repo) })
      .where(eq(salCreditNotes.id, note.id));
    // Applied to its own invoice up to what it still owes (the note counts once posted).
    const inv = await this.refreshInvoice(repo, note.invoiceId);
    const apply = Decimal.min(z2(inv.outstanding), z2(note.total));
    if (apply.gt(0))
      await repo.tx.insert(salCreditAllocations).values({
        ...stamp(repo),
        id: newId(),
        creditNoteId: note.id,
        invoiceId: inv.id,
        amount: apply.toFixed(2),
        allocatedOn: note.creditDate,
      });
    await this.refreshInvoice(repo, inv.id);
    await this.refreshCreditNote(repo, note.id);
    await publish(repo, creditNotePosted, this.creditFacts(repo, note, v.voucherId), {
      aggregate: CREDIT_NOTE_AGGREGATE,
      aggregateId: note.id,
    });
    await audit(repo, 'transition', ENTITIES.creditNote, note.id, {
      to: 'posted',
      docNo: note.docNo,
      total: note.total,
      applied: apply.toFixed(2),
      voucher: v.docNo,
    });
  }

  /** What a posted credit note has applied to invoices, and what is left on account. */
  async refreshCreditNote(repo: RepoContext, id: string) {
    const note = await this.creditNoteRow(repo, id);
    const [a] = await repo.tx
      .select({ sum: sql<string>`coalesce(sum(${salCreditAllocations.amount}), 0)` })
      .from(salCreditAllocations)
      .where(
        and(eq(salCreditAllocations.creditNoteId, id), isNull(salCreditAllocations.deletedAt)),
      );
    const applied = z2(a?.sum);
    await repo.tx
      .update(salCreditNotes)
      .set({
        applied: applied.toFixed(2),
        unapplied: Decimal.max(z2(note.total).sub(applied), 0).toFixed(2),
      })
      .where(eq(salCreditNotes.id, id));
  }

  /** Invoices a document's allocations touch. */
  private async allocatedInvoices(repo: RepoContext, creditNoteId: string) {
    const rows = await repo.tx
      .select({ invoiceId: salCreditAllocations.invoiceId })
      .from(salCreditAllocations)
      .where(
        and(
          eq(salCreditAllocations.creditNoteId, creditNoteId),
          isNull(salCreditAllocations.deletedAt),
        ),
      );
    return [...new Set(rows.map((r) => r.invoiceId))];
  }

  /** Workflow hook `sales.credit_note.cancel` (a reason): reverses it and frees the invoice. */
  async onCreditNoteCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const note = await this.creditNoteRow(repo, ctx.recordId, true);
    if (!note.postedOn || note.cancelledOn) return;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the credit note is cancelled', 'comment');
    const touchedInvoices = await this.allocatedInvoices(repo, note.id);
    await this.lockInvoices(repo, [note.invoiceId, ...touchedInvoices]);
    if (note.voucherId) await this.deps.accounting.reverse(repo, note.voucherId, reason);
    await this.deps.stock.reverse(
      repo,
      { entity: ENTITIES.creditNote, id: note.id },
      { note: `Cancelled: ${reason}` },
    );
    const lines = await this.creditNoteLines(repo, note.id);
    for (const id of [...new Set(lines.map((l) => l.invoiceLineId))].sort())
      await repo.tx
        .select({ id: salInvoiceLines.id })
        .from(salInvoiceLines)
        .where(eq(salInvoiceLines.id, id))
        .for('update');
    for (const l of lines)
      await repo.tx
        .update(salInvoiceLines)
        .set({ creditedQty: sql`greatest(${salInvoiceLines.creditedQty} - ${l.qty}, 0)` })
        .where(eq(salInvoiceLines.id, l.invoiceLineId));
    await repo.tx
      .update(salCreditNotes)
      .set({ cancelledOn: this.today(), cancelReason: reason, ...touched(repo) })
      .where(eq(salCreditNotes.id, note.id));
    for (const id of [note.invoiceId, ...touchedInvoices]) await this.refreshInvoice(repo, id);
    await publish(
      repo,
      creditNoteCancelled,
      { ...this.creditFacts(repo, note, note.voucherId), reason },
      { aggregate: CREDIT_NOTE_AGGREGATE, aggregateId: note.id },
    );
    await audit(repo, 'transition', ENTITIES.creditNote, note.id, { to: 'cancelled', reason });
  }

  /** Invoice ids by id (for lists of allocations). */
  async invoicesById(repo: RepoContext, ids: readonly string[]) {
    if (!ids.length) return new Map<string, InvoiceRow>();
    const rows = await repo.tx
      .select()
      .from(salInvoices)
      .where(and(inArray(salInvoices.id, [...ids]), eq(salInvoices.companyId, companyOf(repo))));
    return new Map(rows.map((r) => [r.id, r]));
  }
}
