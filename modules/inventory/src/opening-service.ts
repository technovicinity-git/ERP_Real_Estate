// Opening stock (P6-02): the stock a company holds at go-live, entered per warehouse as lines of
// item, unit, quantity and rate. Posting (workflow `stock_opening`, transition `post`) numbers the
// document, converts each line to the item's base unit, makes the opening moves and posts one
// voucher — Dr inventory (`inv.stock`, the warehouse's cost centre) / Cr opening balance
// adjustment (`acc.opening_balance`). Cancelling (transition `cancel`, a reason) reverses both;
// it is refused once any of that stock has been used (`stock_used`).
import { AppError, Decimal } from '@nexus/contracts';
import { auditLog, type RepoContext, type Transaction } from '@nexus/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { invStockOpeningLines, invStockOpenings } from './schema.js';
import { companyOf, type StockService } from './stock-service.js';
import { lineValue, toBase } from './valuation.js';

export const OPENING_ENTITY = 'inventory.stock_opening';
export const OPENING_DOC_TYPE = 'inv.opening';
/** Posting accounts (manifest `accountMappings`; company template). */
export const STOCK_MAPPINGS = { stock: 'inv.stock', opening: 'acc.opening_balance' } as const;

interface DraftLine {
  accountId: string;
  costCenterId?: string | null;
  debit?: string | null;
  credit?: string | null;
  narration?: string | null;
}

/** accounting's public service (structural, AGENTS §3 rule 14). */
export interface AccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal';
      postingDate: string;
      narration?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: DraftLine[];
    },
  ): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
    options?: { date?: string },
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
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

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });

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

export class OpeningService {
  constructor(
    private readonly stock: StockService,
    private readonly deps: { accounting: AccountingPort; numbering: NumberIssuer },
  ) {}

  private async opening(repo: RepoContext, id: string) {
    const [o] = await repo.tx
      .select()
      .from(invStockOpenings)
      .where(and(eq(invStockOpenings.id, id), isNull(invStockOpenings.deletedAt)))
      .for('update');
    if (!o) throw new AppError('NOT_FOUND', 'Opening stock not found');
    return o;
  }

  /** Workflow hook `inventory.opening.post`. */
  async onPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const companyId = companyOf(repo);
    const o = await this.opening(repo, ctx.recordId);
    // The workflow has moved the state already (draft → posted); a posted document has a number.
    if (o.docNo) throw rule('already_posted', `${o.docNo} is already posted`);
    const warehouse = await this.stock.warehouse(repo, o.warehouseId);
    const lines = await repo.tx
      .select()
      .from(invStockOpeningLines)
      .where(and(eq(invStockOpeningLines.openingId, o.id), isNull(invStockOpeningLines.deletedAt)))
      .orderBy(asc(invStockOpeningLines.createdAt), asc(invStockOpeningLines.id));
    if (!lines.length) throw rule('no_lines', 'Add at least one item', 'lines');
    const seen = new Set<string>();
    const priced: { id: string; itemId: string; baseQty: string; amount: string }[] = [];
    for (const [i, l] of lines.entries()) {
      const path = `lines[${i}]`;
      const item = await this.stock.stockItem(repo, l.itemId).catch((e: unknown) => {
        if (e instanceof AppError && e.rule) throw rule(e.rule, e.message, `${path}.item_id`);
        throw e;
      });
      if (seen.has(item.id))
        throw rule('duplicate_item', `${item.code} is on more than one line`, `${path}.item_id`);
      seen.add(item.id);
      const unit = await this.stock.unit(repo, item, l.uomId);
      if (unit.wholeOnly && !new Decimal(l.qty).isInteger())
        throw rule('whole_units', `${unit.code} is counted in whole units`, `${path}.qty`);
      priced.push({
        id: l.id,
        itemId: item.id,
        baseQty: toBase(l.qty, unit.factor),
        amount: lineValue(l.qty, l.rate),
      });
    }
    const date = o.openingDate;
    const docNo = (
      await this.deps.numbering.next(repo.tx, { companyId, docType: OPENING_DOC_TYPE, date })
    ).number;
    await this.stock.post(
      repo,
      priced.map((p) => ({
        date,
        kind: 'opening' as const,
        warehouseId: warehouse.id,
        itemId: p.itemId,
        qty: p.baseQty,
        value: p.amount,
        costCenterId: warehouse.costCenterId,
        source: { entity: OPENING_ENTITY, id: o.id, lineId: p.id, no: docNo },
      })),
    );
    const total = priced.reduce((s, p) => s.add(p.amount), new Decimal(0)).toFixed(2);
    let voucherId: string | null = null;
    if (new Decimal(total).gt(0)) {
      const narration = `Opening stock ${docNo} · ${warehouse.code}`;
      const v = await this.deps.accounting.post(repo, {
        voucherType: 'journal',
        postingDate: date,
        narration,
        sourceEntity: OPENING_ENTITY,
        sourceId: o.id,
        lines: [
          {
            accountId: await this.deps.accounting.mapping(repo, STOCK_MAPPINGS.stock),
            costCenterId: warehouse.costCenterId,
            debit: total,
            narration,
          },
          {
            accountId: await this.deps.accounting.mapping(repo, STOCK_MAPPINGS.opening),
            credit: total,
            narration,
          },
        ],
      });
      voucherId = v.voucherId;
    }
    for (const p of priced)
      await repo.tx
        .update(invStockOpeningLines)
        .set({ amount: p.amount, baseQty: p.baseQty })
        .where(eq(invStockOpeningLines.id, p.id));
    await repo.tx
      .update(invStockOpenings)
      .set({ docNo, totalValue: total, voucherId, postedOn: this.stock.today() })
      .where(eq(invStockOpenings.id, o.id));
    await audit(repo, 'transition', OPENING_ENTITY, o.id, { to: 'posted', docNo, total });
  }

  /** Workflow hook `inventory.opening.cancel` (the comment is the reason). */
  async onCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const o = await this.opening(repo, ctx.recordId);
    if (!o.docNo || o.cancelledOn)
      throw rule('not_posted', 'Only posted opening stock is cancelled');
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the opening stock is cancelled', 'comment');
    const today = this.stock.today();
    await this.stock.reverse(
      repo,
      { entity: OPENING_ENTITY, id: o.id },
      { date: today, note: reason },
    );
    if (o.voucherId) await this.deps.accounting.reverse(repo, o.voucherId, reason);
    await repo.tx
      .update(invStockOpenings)
      .set({ cancelledOn: today, cancelReason: reason })
      .where(eq(invStockOpenings.id, o.id));
    await audit(repo, 'transition', OPENING_ENTITY, o.id, { to: 'cancelled', reason });
  }
}
