// Customer receipts and settling invoices (P7-06, 08-MODULES/sales-general.md):
//   - a receipt: money into a cash or bank account, plus VAT (VDS) and income tax (AIT) the
//     customer deducted at source — together what it settles. Allocations to the customer's
//     posted invoices are entered on the draft; with none, posting spreads it over the open
//     invoices, earliest due first. Posting (workflow `sal_receipt`):
//       Dr cash / bank, Dr VDS receivable, Dr AIT receivable / Cr customer receivable;
//     what is not allocated stays on the customer's account and is allocated later
//     (`POST /sales/receipts/:id/allocate`, likewise for a credit note's unapplied rest);
//   - cancelling a posted receipt (a reason) reverses its voucher and reopens its invoices;
//   - the invoice's settlement card, the allocation card of a receipt or credit note, the
//     customer statement (running balance and aging) and the invoice and receipt prints.
// Every allocation locks the invoices it touches (in id order) and checks what they still owe.
import { Decimal } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm';

import {
  audit,
  companyOf,
  ENTITIES,
  notFound,
  rule,
  SALES_MAPPINGS,
  type SalesDeps,
  stamp,
  str,
  touched,
  type TransitionHookContext,
} from './common.js';
import {
  aging,
  allocateOldestFirst,
  daysOverdue,
  type JournalLine,
  receiptJournal,
  statementRows,
} from './rules.js';
import type { SalesService } from './sales-service.js';
import {
  salCreditAllocations,
  salCreditNotes,
  salInvoices,
  salReceiptAllocations,
  salReceipts,
} from './schema.js';

type ReceiptRow = typeof salReceipts.$inferSelect;
export type AllocationSource = 'receipt' | 'credit_note';

export interface AllocationInput {
  /** Empty or absent: spread over the open invoices, earliest due first. */
  allocations?: { invoiceId: string; amount: string }[] | undefined;
}

type Num = string | number | Decimal;
const z2 = (v: Num | null | undefined) => new Decimal(v ?? 0);

export class SettlementService {
  constructor(
    private readonly sales: SalesService,
    private readonly deps: SalesDeps,
  ) {}

  private async receiptRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(salReceipts)
      .where(
        and(
          eq(salReceipts.id, id),
          eq(salReceipts.companyId, companyOf(repo)),
          isNull(salReceipts.deletedAt),
        ),
      );
    const [r] = lock ? await q.for('update') : await q;
    if (!r) throw notFound('Receipt');
    return r;
  }

  private async receiptAllocations(repo: RepoContext, receiptId: string) {
    return repo.tx
      .select()
      .from(salReceiptAllocations)
      .where(
        and(
          eq(salReceiptAllocations.receiptId, receiptId),
          isNull(salReceiptAllocations.deletedAt),
        ),
      )
      .orderBy(asc(salReceiptAllocations.createdAt), asc(salReceiptAllocations.id));
  }

  /** A cash or bank account of the company money is received into. */
  async depositAccount(repo: RepoContext, accountId: string, path = 'deposit_account_id') {
    const a = (await this.deps.accounting.cashBankAccounts(repo)).find((x) => x.id === accountId);
    if (!a) throw rule('not_cash_bank', 'Receive into a cash or bank account', path);
    return a;
  }

  /** The customer's posted invoices still owing something, earliest due first. */
  async openInvoices(repo: RepoContext, customerId: string) {
    const rows = await repo.tx
      .select()
      .from(salInvoices)
      .where(
        and(
          eq(salInvoices.companyId, companyOf(repo)),
          eq(salInvoices.customerId, customerId),
          eq(salInvoices.status, 'posted'),
          isNull(salInvoices.deletedAt),
          gt(salInvoices.outstanding, '0'),
        ),
      )
      .orderBy(asc(salInvoices.dueDate), asc(salInvoices.docNo));
    const today = this.sales.today();
    return rows.map((i) => ({
      id: i.id,
      docNo: i.docNo,
      invoiceDate: i.invoiceDate,
      dueDate: i.dueDate ?? i.invoiceDate,
      total: i.total,
      outstanding: i.outstanding,
      daysOverdue: daysOverdue(i.dueDate ?? i.invoiceDate, today),
    }));
  }

  // ---------------------------------------------------------------- receipts as saved

  /**
   * A receipt as saved: an active customer, a cash or bank account, allocations to the
   * customer's posted invoices (each once, more than zero) adding up to no more than it settles.
   */
  async checkReceipt(
    repo: RepoContext,
    record: {
      customerId: string | null;
      depositAccountId: string | null;
      amount: unknown;
      vdsAmount: unknown;
      aitAmount: unknown;
    },
    rows: readonly Record<string, unknown>[] | undefined,
    changed: (key: string) => boolean,
  ) {
    if (record.customerId && changed('customer_id'))
      await this.sales.customer(repo, record.customerId);
    if (record.depositAccountId && changed('deposit_account_id'))
      await this.depositAccount(repo, record.depositAccountId);
    if (!rows || !record.customerId) return;
    const settled = z2(record.amount as Num)
      .add(z2(record.vdsAmount as Num))
      .add(z2(record.aitAmount as Num));
    const seen = new Set<string>();
    let sum = new Decimal(0);
    for (const [i, r] of rows.entries()) {
      const invoiceId = str(r['invoice_id']);
      if (!invoiceId) continue;
      if (seen.has(invoiceId))
        throw rule(
          'duplicate_invoice',
          'This invoice is already here',
          `allocations[${i}].invoice_id`,
        );
      seen.add(invoiceId);
      const inv = await this.sales.postedInvoice(repo, invoiceId, `allocations[${i}].invoice_id`);
      if (inv.customerId !== record.customerId)
        throw rule(
          'other_customer',
          `${inv.docNo ?? 'This invoice'} is another customer’s`,
          `allocations[${i}].invoice_id`,
        );
      sum = sum.add(z2(r['amount'] as Num));
    }
    if (sum.gt(settled))
      throw rule(
        'over_allocated',
        `Allocations add up to ${sum.toFixed(2)}, more than the ${settled.toFixed(2)} received`,
        'allocations',
      );
  }

  /** What the receipt settles, has allocated and has left (after every save). */
  async refreshReceipt(repo: RepoContext, id: string) {
    const r = await this.receiptRow(repo, id);
    const allocated = (await this.receiptAllocations(repo, id)).reduce(
      (s, a) => s.add(a.amount),
      new Decimal(0),
    );
    const settled = z2(r.amount).add(r.vdsAmount).add(r.aitAmount);
    await repo.tx
      .update(salReceipts)
      .set({
        settled: settled.toFixed(2),
        allocated: allocated.toFixed(2),
        unallocated: Decimal.max(settled.sub(allocated), 0).toFixed(2),
      })
      .where(eq(salReceipts.id, id));
  }

  // ---------------------------------------------------------------- posting

  /**
   * Checks allocations against what the (locked) invoices still owe, counting earlier rows of
   * the same document.
   */
  private async checkAgainstOutstanding(
    repo: RepoContext,
    customerId: string,
    allocations: readonly { invoiceId: string; amount: string; path: string }[],
  ) {
    await this.sales.lockInvoices(
      repo,
      allocations.map((a) => a.invoiceId),
    );
    const left = new Map<string, Decimal>();
    for (const a of allocations) {
      if (!left.has(a.invoiceId)) {
        const inv = await this.sales.refreshInvoice(repo, a.invoiceId);
        if (inv.status !== 'posted' || !inv.postedOn || inv.cancelledOn)
          throw rule('invoice_not_posted', `${inv.docNo ?? 'The invoice'} is not posted`, a.path);
        if (inv.customerId !== customerId)
          throw rule(
            'other_customer',
            `${inv.docNo ?? 'This invoice'} is another customer’s`,
            a.path,
          );
        left.set(a.invoiceId, z2(inv.outstanding));
      }
      const rest = left.get(a.invoiceId)!;
      if (z2(a.amount).lte(0)) throw rule('amount_required', 'Allocate more than zero', a.path);
      if (z2(a.amount).gt(rest))
        throw rule(
          'over_outstanding',
          `Only ${rest.toFixed(2)} is outstanding on this invoice`,
          a.path,
        );
      left.set(a.invoiceId, rest.sub(a.amount));
    }
  }

  async receiptJournalLines(repo: RepoContext, r: ReceiptRow): Promise<JournalLine[]> {
    const m = (k: string) => this.deps.accounting.mapping(repo, k);
    return receiptJournal({
      accounts: {
        deposit: r.depositAccountId,
        receivable: await m(SALES_MAPPINGS.receivable),
        vds: await m(SALES_MAPPINGS.vdsReceivable),
        ait: await m(SALES_MAPPINGS.aitReceivable),
      },
      customerId: r.customerId,
      narration: `Receipt ${r.docNo ?? ''}${r.referenceNo ? ` · ${r.referenceNo}` : ''}`,
      amount: r.amount,
      vds: r.vdsAmount,
      ait: r.aitAmount,
    });
  }

  /** Workflow hook `sales.receipt.post`: allocations checked (or made), then the voucher. */
  async onReceiptPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const r0 = await this.receiptRow(repo, ctx.recordId, true);
    if (r0.postedOn) throw rule('already_posted', `${r0.docNo ?? 'The receipt'} is already posted`);
    await this.sales.customer(repo, r0.customerId);
    await this.depositAccount(repo, r0.depositAccountId);
    await this.refreshReceipt(repo, r0.id);
    const r = await this.receiptRow(repo, r0.id);
    let rows = await this.receiptAllocations(repo, r.id);
    if (!rows.length) {
      const auto = allocateOldestFirst(
        r.settled,
        (await this.openInvoices(repo, r.customerId)).map((i) => ({
          id: i.id,
          outstanding: i.outstanding,
          dueDate: i.dueDate,
          docNo: i.docNo,
        })),
      );
      if (auto.length)
        await repo.tx.insert(salReceiptAllocations).values(
          auto.map((a) => ({
            ...stamp(repo),
            id: newId(),
            receiptId: r.id,
            invoiceId: a.invoiceId,
            amount: a.amount,
            allocatedOn: r.receiptDate,
          })),
        );
      rows = await this.receiptAllocations(repo, r.id);
    }
    await this.checkAgainstOutstanding(
      repo,
      r.customerId,
      rows.map((a, i) => ({
        invoiceId: a.invoiceId,
        amount: a.amount,
        path: `allocations[${i}].amount`,
      })),
    );
    if (rows.reduce((s, a) => s.add(a.amount), new Decimal(0)).gt(r.settled))
      throw rule('over_allocated', 'Allocations add up to more than was received', 'allocations');
    await repo.tx
      .update(salReceiptAllocations)
      .set({ allocatedOn: r.receiptDate })
      .where(
        and(eq(salReceiptAllocations.receiptId, r.id), isNull(salReceiptAllocations.allocatedOn)),
      );
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: r.receiptDate,
      narration: `Receipt ${r.docNo ?? ''}`,
      partyId: r.customerId,
      sourceEntity: ENTITIES.receipt,
      sourceId: r.id,
      lines: await this.receiptJournalLines(repo, r),
    });
    await repo.tx
      .update(salReceipts)
      .set({ voucherId: v.voucherId, postedOn: this.sales.today(), ...touched(repo) })
      .where(eq(salReceipts.id, r.id));
    for (const id of new Set(rows.map((a) => a.invoiceId)))
      await this.sales.refreshInvoice(repo, id);
    await this.refreshReceipt(repo, r.id);
    await audit(repo, 'transition', ENTITIES.receipt, r.id, {
      to: 'posted',
      docNo: r.docNo,
      settled: r.settled,
      allocated: rows.map((a) => ({ invoiceId: a.invoiceId, amount: a.amount })),
      voucher: v.docNo,
    });
  }

  /** Workflow hook `sales.receipt.cancel` (a reason): reverses it and reopens its invoices. */
  async onReceiptCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const r = await this.receiptRow(repo, ctx.recordId, true);
    if (!r.postedOn || r.cancelledOn) return;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the receipt is cancelled', 'comment');
    const invoiceIds = [
      ...new Set((await this.receiptAllocations(repo, r.id)).map((a) => a.invoiceId)),
    ];
    await this.sales.lockInvoices(repo, invoiceIds);
    if (r.voucherId) await this.deps.accounting.reverse(repo, r.voucherId, reason);
    await repo.tx
      .update(salReceipts)
      .set({ cancelledOn: this.sales.today(), cancelReason: reason, ...touched(repo) })
      .where(eq(salReceipts.id, r.id));
    for (const id of invoiceIds) await this.sales.refreshInvoice(repo, id);
    await audit(repo, 'transition', ENTITIES.receipt, r.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- allocating later

  private async source(repo: RepoContext, kind: AllocationSource, id: string, lock = false) {
    if (kind === 'receipt') {
      const r = await this.receiptRow(repo, id, lock);
      return {
        kind,
        id: r.id,
        docNo: r.docNo,
        status: r.status,
        live: !!r.postedOn && !r.cancelledOn,
        customerId: r.customerId,
        date: r.receiptDate,
        amount: r.settled,
        allocated: r.allocated,
        unallocated: r.unallocated,
      };
    }
    const c = await this.sales.creditNoteRow(repo, id, lock);
    return {
      kind,
      id: c.id,
      docNo: c.docNo,
      status: c.status,
      live: !!c.postedOn && !c.cancelledOn,
      customerId: c.customerId,
      date: c.creditDate,
      amount: c.total,
      allocated: c.applied,
      unallocated: c.unapplied,
    };
  }

  /**
   * Allocates what a posted receipt or credit note has left to the customer's invoices: the
   * amounts given, else oldest first.
   */
  async allocate(repo: RepoContext, kind: AllocationSource, id: string, input: AllocationInput) {
    const s = await this.source(repo, kind, id, true);
    if (!s.live || !s.customerId)
      throw rule(
        'not_posted',
        `${s.docNo ?? 'The document'} is not posted: allocate it on the form`,
      );
    const left = z2(s.unallocated);
    if (left.lte(0)) throw rule('nothing_left', 'Nothing is left to allocate');
    const given = (input.allocations ?? []).filter((a) => z2(a.amount).gt(0));
    const rows = given.length
      ? given
      : allocateOldestFirst(
          left,
          (await this.openInvoices(repo, s.customerId)).map((i) => ({
            id: i.id,
            outstanding: i.outstanding,
            dueDate: i.dueDate,
            docNo: i.docNo,
          })),
        );
    if (!rows.length) throw rule('no_open_invoices', 'The customer has no invoice left to settle');
    const sum = rows.reduce((t, a) => t.add(a.amount), new Decimal(0));
    if (sum.gt(left))
      throw rule('over_allocated', `Only ${left.toFixed(2)} is left to allocate`, 'allocations');
    await this.checkAgainstOutstanding(
      repo,
      s.customerId,
      rows.map((a, i) => ({
        invoiceId: a.invoiceId,
        amount: z2(a.amount).toFixed(2),
        path: `allocations[${i}].amount`,
      })),
    );
    const today = this.sales.today();
    if (kind === 'receipt')
      await repo.tx.insert(salReceiptAllocations).values(
        rows.map((a) => ({
          ...stamp(repo),
          id: newId(),
          receiptId: id,
          invoiceId: a.invoiceId,
          amount: z2(a.amount).toFixed(2),
          allocatedOn: today,
        })),
      );
    else
      await repo.tx.insert(salCreditAllocations).values(
        rows.map((a) => ({
          ...stamp(repo),
          id: newId(),
          creditNoteId: id,
          invoiceId: a.invoiceId,
          amount: z2(a.amount).toFixed(2),
          allocatedOn: today,
        })),
      );
    for (const invoiceId of new Set(rows.map((a) => a.invoiceId)))
      await this.sales.refreshInvoice(repo, invoiceId);
    if (kind === 'receipt') await this.refreshReceipt(repo, id);
    else await this.sales.refreshCreditNote(repo, id);
    await audit(repo, 'update', kind === 'receipt' ? ENTITIES.receipt : ENTITIES.creditNote, id, {
      allocated: rows.map((a) => ({ invoiceId: a.invoiceId, amount: z2(a.amount).toFixed(2) })),
    });
    return this.allocationCard(repo, kind, id);
  }

  // ---------------------------------------------------------------- cards

  private async named(repo: RepoContext, lines: readonly JournalLine[]) {
    const names = await this.deps.accounting.accountNames(
      repo,
      lines.map((l) => l.accountId),
    );
    return lines.map((l) => {
      const n = names.get(l.accountId);
      return {
        code: n?.code ?? '',
        name: n?.name ?? '',
        nameBn: n?.nameBn ?? null,
        debit: l.debit ?? '0.00',
        credit: l.credit ?? '0.00',
      };
    });
  }

  private async journal(repo: RepoContext, build: () => Promise<JournalLine[]>) {
    try {
      return { journal: await this.named(repo, await build()), journalProblem: null };
    } catch (e) {
      return { journal: [], journalProblem: e instanceof Error ? e.message : String(e) };
    }
  }

  /** The invoice's settlement: receipts and credit notes applied, what is left, the journal. */
  async invoiceSettlement(repo: RepoContext, id: string) {
    const inv = await this.sales.invoiceRow(repo, id);
    const customer = await this.deps.parties.party(repo, inv.customerId);
    const receipts = await repo.tx
      .select({
        id: salReceipts.id,
        docNo: salReceipts.docNo,
        date: salReceipts.receiptDate,
        method: salReceipts.method,
        amount: salReceiptAllocations.amount,
        status: salReceipts.status,
      })
      .from(salReceiptAllocations)
      .innerJoin(salReceipts, eq(salReceipts.id, salReceiptAllocations.receiptId))
      .where(
        and(
          eq(salReceiptAllocations.invoiceId, id),
          isNull(salReceiptAllocations.deletedAt),
          isNull(salReceipts.deletedAt),
          isNotNull(salReceipts.postedOn),
        ),
      )
      .orderBy(asc(salReceipts.receiptDate), asc(salReceipts.docNo));
    const notes = await repo.tx
      .select()
      .from(salCreditNotes)
      .where(
        and(
          eq(salCreditNotes.companyId, companyOf(repo)),
          isNull(salCreditNotes.deletedAt),
          sql`(${salCreditNotes.invoiceId} = ${id} or exists (select 1 from sal_credit_allocations ca where ca.credit_note_id = ${salCreditNotes.id} and ca.invoice_id = ${id} and ca.deleted_at is null))`,
        ),
      )
      .orderBy(asc(salCreditNotes.creditDate), asc(salCreditNotes.docNo));
    const appliedHere = new Map<string, Decimal>();
    for (const a of await repo.tx
      .select()
      .from(salCreditAllocations)
      .where(and(eq(salCreditAllocations.invoiceId, id), isNull(salCreditAllocations.deletedAt))))
      appliedHere.set(
        a.creditNoteId,
        (appliedHere.get(a.creditNoteId) ?? new Decimal(0)).add(a.amount),
      );
    const lines = await this.sales.invoiceLines(repo, id);
    const today = this.sales.today();
    const due = inv.dueDate ?? inv.invoiceDate;
    return {
      invoice: {
        id: inv.id,
        docNo: inv.docNo,
        status: inv.status as 'draft' | 'posted' | 'cancelled',
        customerId: inv.customerId,
        customer: customer?.name ?? '',
        invoiceDate: inv.invoiceDate,
        dueDate: due,
        daysOverdue:
          inv.status === 'posted' && z2(inv.outstanding).gt(0) ? daysOverdue(due, today) : 0,
        taxable: inv.taxableTotal,
        vat: inv.vatTotal,
        total: inv.total,
        received: inv.received,
        credited: inv.credited,
        outstanding: inv.outstanding,
        paymentStatus: inv.paymentStatus as 'unpaid' | 'partial' | 'paid',
        cost: inv.costTotal,
        margin: z2(inv.taxableTotal).sub(inv.costTotal).toFixed(2),
      },
      receipts: receipts.map((r) => ({
        ...r,
        status: r.status as 'draft' | 'posted' | 'cancelled',
      })),
      creditNotes: notes.map((n) => ({
        id: n.id,
        docNo: n.docNo,
        date: n.creditDate,
        reason: n.reason,
        total: n.total,
        applied: (appliedHere.get(n.id) ?? new Decimal(0)).toFixed(2),
        status: n.status as 'draft' | 'pending_approval' | 'posted' | 'cancelled',
      })),
      ...(inv.status === 'cancelled' || !lines.length
        ? { journal: [], journalProblem: null }
        : await this.journal(repo, () => this.sales.invoiceJournalLines(repo, inv, lines))),
    };
  }

  /** A receipt's or credit note's allocations, the customer's open invoices and the journal. */
  async allocationCard(repo: RepoContext, kind: AllocationSource, id: string) {
    const s = await this.source(repo, kind, id);
    const customer = s.customerId ? await this.deps.parties.party(repo, s.customerId) : null;
    const rows =
      kind === 'receipt'
        ? (await this.receiptAllocations(repo, id)).map((a) => ({
            invoiceId: a.invoiceId,
            amount: a.amount,
            allocatedOn: a.allocatedOn,
          }))
        : (
            await repo.tx
              .select()
              .from(salCreditAllocations)
              .where(
                and(
                  eq(salCreditAllocations.creditNoteId, id),
                  isNull(salCreditAllocations.deletedAt),
                ),
              )
              .orderBy(asc(salCreditAllocations.createdAt))
          ).map((a) => ({ invoiceId: a.invoiceId, amount: a.amount, allocatedOn: a.allocatedOn }));
    const invoices = await this.sales.invoicesById(
      repo,
      rows.map((r) => r.invoiceId),
    );
    let journal: Awaited<ReturnType<SettlementService['journal']>> = {
      journal: [],
      journalProblem: null,
    };
    if (kind === 'receipt' && s.status !== 'cancelled') {
      const r = await this.receiptRow(repo, id);
      journal = await this.journal(repo, () => this.receiptJournalLines(repo, r));
    } else if (kind === 'credit_note' && s.status !== 'cancelled') {
      const note = await this.sales.creditNoteRow(repo, id);
      journal = await this.journal(repo, async () => {
        const lines = await this.sales.creditNoteLines(repo, id);
        return lines.length ? this.sales.creditNoteJournalLines(repo, note, lines) : [];
      });
    }
    return {
      document: {
        kind,
        id: s.id,
        docNo: s.docNo,
        status: s.status,
        posted: s.live,
        customerId: s.customerId,
        customer: customer?.name ?? '',
        date: s.date,
        amount: s.amount,
        allocated: s.allocated,
        unallocated: s.unallocated,
      },
      allocations: rows.map((r) => {
        const inv = invoices.get(r.invoiceId);
        return {
          invoiceId: r.invoiceId,
          docNo: inv?.docNo ?? null,
          invoiceDate: inv?.invoiceDate ?? null,
          dueDate: inv?.dueDate ?? null,
          total: inv?.total ?? '0.00',
          outstanding: inv?.outstanding ?? '0.00',
          amount: r.amount,
          allocatedOn: r.allocatedOn,
        };
      }),
      openInvoices: s.customerId && s.live ? await this.openInvoices(repo, s.customerId) : [],
      ...journal,
    };
  }

  // ---------------------------------------------------------------- customer statement

  /**
   * The customer's account from sales documents: what was owed before `from`, invoices, credit
   * notes and receipts in the period with a running balance, what is owed at `to`, the aging of
   * open invoices on `to` and what is held on account (not yet allocated).
   */
  async statement(repo: RepoContext, customerId: string, from: string, to: string) {
    if (to < from) throw rule('bad_period', 'The period ends before it starts', 'to');
    const customer = await this.deps.parties.party(repo, customerId);
    if (!customer) throw notFound('Customer');
    const companyId = companyOf(repo);
    const invoices = await repo.tx
      .select()
      .from(salInvoices)
      .where(
        and(
          eq(salInvoices.companyId, companyId),
          eq(salInvoices.customerId, customerId),
          eq(salInvoices.status, 'posted'),
          isNull(salInvoices.deletedAt),
          lte(salInvoices.invoiceDate, to),
        ),
      );
    const notes = await repo.tx
      .select()
      .from(salCreditNotes)
      .where(
        and(
          eq(salCreditNotes.companyId, companyId),
          eq(salCreditNotes.customerId, customerId),
          eq(salCreditNotes.status, 'posted'),
          isNull(salCreditNotes.deletedAt),
          lte(salCreditNotes.creditDate, to),
        ),
      );
    const receipts = await repo.tx
      .select()
      .from(salReceipts)
      .where(
        and(
          eq(salReceipts.companyId, companyId),
          eq(salReceipts.customerId, customerId),
          eq(salReceipts.status, 'posted'),
          isNull(salReceipts.deletedAt),
          lte(salReceipts.receiptDate, to),
        ),
      );
    const before = (date: string) => date < from;
    let opening = new Decimal(0);
    const entries: {
      date: string;
      kind: 'invoice' | 'receipt' | 'credit_note';
      id: string;
      docNo: string | null;
      reference: string | null;
      debit: string;
      credit: string;
    }[] = [];
    for (const i of invoices)
      if (before(i.invoiceDate)) opening = opening.add(i.total);
      else
        entries.push({
          date: i.invoiceDate,
          kind: 'invoice',
          id: i.id,
          docNo: i.docNo,
          reference: i.reference,
          debit: i.total,
          credit: '0',
        });
    for (const n of notes)
      if (before(n.creditDate)) opening = opening.sub(n.total);
      else
        entries.push({
          date: n.creditDate,
          kind: 'credit_note',
          id: n.id,
          docNo: n.docNo,
          reference: n.reason,
          debit: '0',
          credit: n.total,
        });
    for (const r of receipts)
      if (before(r.receiptDate)) opening = opening.sub(r.settled);
      else
        entries.push({
          date: r.receiptDate,
          kind: 'receipt',
          id: r.id,
          docNo: r.docNo,
          reference: r.referenceNo,
          debit: '0',
          credit: r.settled,
        });
    const rows = statementRows(opening, entries);
    const closing = rows.length ? rows[rows.length - 1]!.balance : opening.toFixed(2);
    const open = invoices.filter((i) => z2(i.outstanding).gt(0));
    const onAccount = receipts
      .reduce((s, r) => s.add(r.unallocated), new Decimal(0))
      .add(notes.reduce((s, n) => s.add(n.unapplied), new Decimal(0)));
    return {
      customer: {
        id: customer.id,
        code: customer.code,
        name: customer.name,
        nameBn: customer.nameBn,
        address: customer.address,
        phone: customer.phone,
      },
      from,
      to,
      opening: opening.toFixed(2),
      rows: rows.map((r) => ({
        date: r.date,
        kind: r.kind,
        id: r.id,
        docNo: r.docNo,
        reference: r.reference,
        debit: r.debit,
        credit: r.credit,
        balance: r.balance,
      })),
      closing,
      onAccount: onAccount.toFixed(2),
      aging: aging(
        to,
        open.map((i) => ({ dueDate: i.dueDate ?? i.invoiceDate, outstanding: i.outstanding })),
      ),
      openInvoices: open
        .sort((a, b) => (a.dueDate ?? a.invoiceDate).localeCompare(b.dueDate ?? b.invoiceDate))
        .map((i) => ({
          id: i.id,
          docNo: i.docNo,
          invoiceDate: i.invoiceDate,
          dueDate: i.dueDate ?? i.invoiceDate,
          total: i.total,
          outstanding: i.outstanding,
          daysOverdue: daysOverdue(i.dueDate ?? i.invoiceDate, to),
        })),
    };
  }

  // ---------------------------------------------------------------- prints

  /** Data the invoice print adds: customer, lines with item and unit, the period's dues. */
  async invoicePrintData(repo: RepoContext, id: string) {
    const inv = await this.sales.invoiceRow(repo, id);
    const customer = await this.deps.parties.party(repo, inv.customerId);
    const lines = [];
    for (const [i, l] of (await this.sales.invoiceLines(repo, inv.id)).entries()) {
      let code = '';
      let name = l.description ?? '';
      let uom = '';
      if (l.itemId) {
        const item = await this.deps.inventory.item(repo, l.itemId, { active: false });
        code = item.code;
        name = l.description ?? item.name;
        uom = (await this.deps.inventory.unit(repo, item, l.uomId)).code;
      }
      lines.push({
        no: i + 1,
        code,
        name,
        uom,
        qty: l.qty,
        rate: l.rate ?? '0',
        discountPct: l.discountPct,
        vatPct: l.vatPct ?? '0',
        taxable: l.taxable ?? '0.00',
        amount: l.amount ?? '0.00',
        note: l.note,
      });
    }
    return {
      customer: customer
        ? {
            code: customer.code,
            name: customer.name,
            address: customer.address,
            phone: customer.phone,
            bin: customer.bin,
            tin: customer.tin,
          }
        : null,
      lines,
    };
  }

  /** Data the money receipt print adds: customer, deposit account, invoices settled. */
  async receiptPrintData(repo: RepoContext, id: string) {
    const r = await this.receiptRow(repo, id);
    const customer = await this.deps.parties.party(repo, r.customerId);
    const names = await this.deps.accounting.accountNames(repo, [r.depositAccountId]);
    const rows = await this.receiptAllocations(repo, r.id);
    const invoices = await this.sales.invoicesById(
      repo,
      rows.map((a) => a.invoiceId),
    );
    return {
      customer: customer
        ? {
            code: customer.code,
            name: customer.name,
            address: customer.address,
            phone: customer.phone,
          }
        : null,
      depositAccount: names.get(r.depositAccountId)?.name ?? '',
      invoices: rows.map((a) => ({
        docNo: invoices.get(a.invoiceId)?.docNo ?? '',
        invoiceDate: invoices.get(a.invoiceId)?.invoiceDate ?? null,
        amount: a.amount,
      })),
    };
  }
}
