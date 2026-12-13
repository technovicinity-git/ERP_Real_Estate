// Coded hooks the generic engine calls for sales entities (`/e/:entity`, P7-06):
//   - sales.price_list: a default list is for no one customer; each item once per unit; no two
//     active default lists (or two of one customer's) in force on the same day;
//   - sales.quotation: an active customer; only a draft is edited or deleted; prices filled in
//     and totals recomputed after every save;
//   - sales.invoice: an active customer, an active warehouse, a cost centre of the company; only
//     a draft is edited or deleted; credited quantities are the system's; prices, totals and
//     the due date recomputed after every save;
//   - sales.credit_note: against a posted invoice, its lines each once (all lines left to credit
//     when none are given); the invoice stays; only a draft is edited or deleted;
//   - sales.receipt: an active customer, a cash or bank account, allocations to the customer's
//     posted invoices within what it settles; only a draft is edited or deleted.
// Workflow service hooks: posting and cancelling invoices, credit notes and receipts, and an
// accepted quotation becoming an invoice.
import { AppError, Decimal } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';

import { ENTITIES, rule, str, type TransitionHookContext } from './common.js';
import type { SalesService } from './sales-service.js';
import type { SettlementService } from './settlement-service.js';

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

/** Workflow service hooks (`serviceHook` of the sales workflows). */
export const WORKFLOW_HOOKS = {
  quotationInvoice: 'sales.quotation.invoice',
  invoicePost: 'sales.invoice.post',
  invoiceCancel: 'sales.invoice.cancel',
  creditNotePost: 'sales.credit_note.submit',
  creditNoteCancel: 'sales.credit_note.cancel',
  receiptPost: 'sales.receipt.post',
  receiptCancel: 'sales.receipt.cancel',
} as const;

const fieldError = (path: string, code: string, message: string) =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });

const value = (ctx: EntityHookContext, key: string): unknown =>
  key in ctx.record ? ctx.record[key] : ctx.previous?.[key];
const idOf = (ctx: EntityHookContext) => str(ctx.previous?.['id']) ?? str(ctx.record['id']);
const nonZero = (v: unknown) =>
  (typeof v === 'string' || typeof v === 'number') && !new Decimal(v).isZero();
const bool = (v: unknown) => v === true || v === 'true';
const date = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 10) : null);

/** System quantities on child rows the client may not set (child rows skip read-only checks). */
function guardChildQty(rows: readonly Record<string, unknown>[] | undefined, key: string) {
  rows?.forEach((r, i) => {
    if (nonZero(r[key]))
      throw fieldError(`lines[${i}].${key}`, 'read_only', 'This is set by the system');
  });
}

export function salesHooks(
  sales: SalesService,
  settlement: SettlementService,
): {
  entityHooks: Record<string, EntityHookSet>;
  workflowHooks: Record<string, (ctx: TransitionHookContext) => Promise<void>>;
} {
  const draftOnly = (ctx: EntityHookContext, code: string, what: string) => {
    if (ctx.previous?.['status'] !== 'draft')
      throw rule(code, `Only a draft ${what} is changed or deleted`);
  };
  const changedFn = (ctx: EntityHookContext, creating: boolean) => (key: string) =>
    creating || ctx.changed.includes(key);

  const priceListCheck = async (ctx: EntityHookContext) =>
    sales.checkPriceList(
      ctx.repo,
      {
        id: idOf(ctx),
        partyId: str(value(ctx, 'party_id')),
        isDefault: bool(value(ctx, 'is_default')),
        active: value(ctx, 'active') === undefined ? true : bool(value(ctx, 'active')),
        validFrom: date(value(ctx, 'valid_from')),
        validTo: date(value(ctx, 'valid_to')),
      },
      ctx.children?.['items'],
    );
  const priceList: EntityHookSet = {
    beforeCreate: priceListCheck,
    beforeUpdate: priceListCheck,
    async afterCreate(ctx) {
      await sales.afterPriceListSaved(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await sales.afterPriceListSaved(ctx.repo, idOf(ctx)!);
    },
  };

  const quotation: EntityHookSet = {
    async beforeCreate(ctx) {
      const customer = str(ctx.record['customer_id']);
      if (customer) await sales.customer(ctx.repo, customer);
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'quotation_not_draft', 'quotation');
      const customer = str(value(ctx, 'customer_id'));
      if (customer && ctx.changed.includes('customer_id')) await sales.customer(ctx.repo, customer);
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'quotation_not_draft', 'quotation');
    },
    async afterCreate(ctx) {
      await sales.recomputeQuotation(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await sales.recomputeQuotation(ctx.repo, idOf(ctx)!);
    },
  };

  const invoiceHeader = (ctx: EntityHookContext, creating: boolean) =>
    sales.checkInvoiceHeader(
      ctx.repo,
      {
        customerId: str(value(ctx, 'customer_id')),
        warehouseId: str(value(ctx, 'warehouse_id')),
        costCenterId: str(value(ctx, 'cost_center_id')),
      },
      changedFn(ctx, creating),
    );
  const invoice: EntityHookSet = {
    async beforeCreate(ctx) {
      await invoiceHeader(ctx, true);
      guardChildQty(ctx.children?.['lines'], 'credited_qty');
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'invoice_not_draft', 'invoice');
      await invoiceHeader(ctx, false);
      guardChildQty(ctx.children?.['lines'], 'credited_qty');
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'invoice_not_draft', 'invoice');
    },
    async afterCreate(ctx) {
      await sales.recomputeInvoice(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await sales.recomputeInvoice(ctx.repo, idOf(ctx)!);
    },
  };

  const creditNote: EntityHookSet = {
    async beforeCreate(ctx) {
      const invoiceId = str(ctx.record['invoice_id']);
      if (!invoiceId) return;
      await sales.postedInvoice(ctx.repo, invoiceId);
      const lines = ctx.children?.['lines'];
      if (lines?.length) await sales.checkCreditLines(ctx.repo, invoiceId, lines);
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'credit_note_not_draft', 'credit note');
      if (ctx.changed.includes('invoice_id'))
        throw rule(
          'credit_note_fixed',
          'A credit note’s invoice stays: make a new credit note',
          'invoice_id',
        );
      const lines = ctx.children?.['lines'];
      if (lines) await sales.checkCreditLines(ctx.repo, str(value(ctx, 'invoice_id'))!, lines);
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'credit_note_not_draft', 'credit note');
    },
    async afterCreate(ctx) {
      await sales.afterCreditNoteCreate(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await sales.recomputeCreditNote(ctx.repo, idOf(ctx)!);
    },
  };

  const receiptCheck = (ctx: EntityHookContext, creating: boolean) =>
    settlement.checkReceipt(
      ctx.repo,
      {
        customerId: str(value(ctx, 'customer_id')),
        depositAccountId: str(value(ctx, 'deposit_account_id')),
        amount: value(ctx, 'amount'),
        vdsAmount: value(ctx, 'vds_amount'),
        aitAmount: value(ctx, 'ait_amount'),
      },
      ctx.children?.['allocations'],
      changedFn(ctx, creating),
    );
  const receipt: EntityHookSet = {
    async beforeCreate(ctx) {
      await receiptCheck(ctx, true);
    },
    async beforeUpdate(ctx) {
      draftOnly(ctx, 'receipt_not_draft', 'receipt');
      await receiptCheck(ctx, false);
    },
    beforeDelete(ctx) {
      draftOnly(ctx, 'receipt_not_draft', 'receipt');
    },
    async afterCreate(ctx) {
      await settlement.refreshReceipt(ctx.repo, idOf(ctx)!);
    },
    async afterUpdate(ctx) {
      await settlement.refreshReceipt(ctx.repo, idOf(ctx)!);
    },
  };

  return {
    entityHooks: {
      [ENTITIES.priceList]: priceList,
      [ENTITIES.quotation]: quotation,
      [ENTITIES.invoice]: invoice,
      [ENTITIES.creditNote]: creditNote,
      [ENTITIES.receipt]: receipt,
    },
    workflowHooks: {
      [WORKFLOW_HOOKS.quotationInvoice]: (ctx) => sales.onQuotationInvoice(ctx),
      [WORKFLOW_HOOKS.invoicePost]: (ctx) => sales.onInvoicePost(ctx),
      [WORKFLOW_HOOKS.invoiceCancel]: (ctx) => sales.onInvoiceCancel(ctx),
      [WORKFLOW_HOOKS.creditNotePost]: (ctx) => sales.onCreditNotePost(ctx),
      [WORKFLOW_HOOKS.creditNoteCancel]: (ctx) => sales.onCreditNoteCancel(ctx),
      [WORKFLOW_HOOKS.receiptPost]: (ctx) => settlement.onReceiptPost(ctx),
      [WORKFLOW_HOOKS.receiptCancel]: (ctx) => settlement.onReceiptCancel(ctx),
    },
  };
}
