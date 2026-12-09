// Work orders for contractors and subcontractors (P6-06, 08-MODULES/purchase-inventory.md
// "Work orders"; feature `purchase.work_orders`):
//   work order (contractor, project cost centre, BOQ of work items with unit, quantity and rate;
//   retention %, security money %, advance recovery % and the advance agreed)
//     → approval (workflow `pur_work_order`, `pur.work_order.approve`)
//     → contractor advances against it (`pur_contractor_advance`): Dr advance to contractors /
//       Cr the cash or bank account paid from — never more than the advance agreed;
//     → running (RA) bills: the work measured to date per BOQ line; this bill takes the
//       difference from what earlier bills took, no more than the BOQ quantity (plus the overrun
//       setting). Deductions: retention, security money, VDS / TDS (withholding provider, as a
//       service) and the advance recovery (no more than is outstanding). Approved through
//       `pur_running_bill` (`pur.running_bill.approve`) and posted on the day of approval:
//         Dr project WIP (cost centre) / Cr retention payable, security money, advance to
//         contractors, VDS, TDS and the contractor's payable (net);
//     → complete (no running bill open) → release: what the work order holds (retention and
//       security money) goes to the contractor's payable, any advance still outstanding first
//       recovered from it.
// One running bill of a work order is open (draft or waiting for approval) at a time, so the
// quantities it measures against stay put; only the latest posted bill is cancelled (reversed),
// giving its quantities, recovery and retention back. Figures kept on the work order and its
// lines change only under row locks taken in a fixed order (work order, then lines by id).
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, gt, inArray, isNull, ne } from 'drizzle-orm';

import { settingsWithholding, type WithholdingProvider } from './bill-service.js';
import {
  audit,
  companyOf,
  notFound,
  type NumberIssuer,
  type PartyPort,
  rule,
  stamp,
  touched,
  type TransitionHookContext,
} from './purchase-service.js';
import { type AccountingPort, pctSetting, PURCHASE_MAPPINGS } from './receipt-service.js';
import {
  purContractorAdvances,
  purRunningBillLines,
  purRunningBills,
  purWorkOrderLines,
  purWorkOrders,
} from './schema.js';
import {
  advanceJournal,
  boqAmount,
  type ContractorAccounts,
  measuredLine,
  releaseJournal,
  runningBillDeductions,
  runningBillJournal,
} from './work-order-rules.js';

export const WORK_ENTITIES = {
  workOrder: 'purchase.work_order',
  workOrderLine: 'purchase.work_order_line',
  advance: 'purchase.contractor_advance',
  runningBill: 'purchase.running_bill',
  runningBillLine: 'purchase.running_bill_line',
} as const;

export const WORK_DOC_TYPES = {
  workOrder: 'pur.work_order',
  advance: 'pur.contractor_advance',
  runningBill: 'pur.running_bill',
} as const;

/** Posting accounts of contractor work (manifest `accountMappings`; chart template defaults). */
export const WORK_MAPPINGS = {
  /** Declared by inventory: project work in progress (1142), on the project's cost centre. */
  wip: PURCHASE_MAPPINGS.wip,
  retention: 'pur.retention_payable',
  security: 'pur.security_money',
  advance: 'pur.contractor_advance',
  vds: PURCHASE_MAPPINGS.vds,
  tds: PURCHASE_MAPPINGS.tds,
  payable: PURCHASE_MAPPINGS.contractorPayable,
} as const;

export const WORK_SETTINGS = {
  /** Measure up to this % beyond a BOQ line's quantity (0 = never beyond it). */
  overrun: 'purchase.work_order_overrun_pct',
} as const;

const OPEN_BILL = ['draft', 'pending_approval'];

/** accounting's public service, with the cash and bank accounts money is paid from. */
export interface WorkAccountingPort extends AccountingPort {
  cashBankAccounts(
    repo: RepoContext,
  ): Promise<{ id: string; code: string; name: string; nameBn: string | null }[]>;
}

export interface WorkOrderDeps {
  /** inventory's units of measure (structural). */
  inventory: {
    uom(
      repo: RepoContext,
      id: string,
      options?: { active?: boolean },
    ): Promise<{ id: string; code: string; name: string; nameBn: string | null }>;
  };
  accounting: WorkAccountingPort;
  parties: PartyPort;
  /** core_admin's cost centres (structural). */
  costCenters: {
    costCenter(
      repo: RepoContext,
      id: string,
    ): Promise<{ id: string; code: string; name: string; nameBn: string | null } | null>;
  };
  numbering: NumberIssuer;
  settings?: (tenantId: string) => Promise<Record<string, unknown>>;
  now?: () => Date;
}

export interface AdvanceInput {
  amount: string;
  payFromAccountId: string;
  advanceDate?: string | null | undefined;
  referenceNo?: string | null | undefined;
}

type WorkOrder = typeof purWorkOrders.$inferSelect;
type WorkOrderLine = typeof purWorkOrderLines.$inferSelect;
type RunningBill = typeof purRunningBills.$inferSelect;
type RunningBillLine = typeof purRunningBillLines.$inferSelect;

const numText = (v: unknown, fallback = '0') =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : fallback;
const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const money = (v: Decimal) => v.toFixed(2);

export class WorkOrderService {
  private readonly now: () => Date;
  private withholding: WithholdingProvider = settingsWithholding;

  constructor(private readonly deps: WorkOrderDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  /** Replaces the VDS / TDS rate source (BD compliance, P8-03). */
  useWithholding(provider: WithholdingProvider) {
    this.withholding = provider;
  }

  today(): string {
    return toBusinessDate(this.now());
  }

  private async settings(repo: RepoContext) {
    return (await this.deps.settings?.(repo.tenantId)) ?? {};
  }

  // ---------------------------------------------------------------- reads

  private async woRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purWorkOrders)
      .where(
        and(
          eq(purWorkOrders.id, id),
          eq(purWorkOrders.companyId, companyOf(repo)),
          isNull(purWorkOrders.deletedAt),
        ),
      );
    const [w] = lock ? await q.for('update') : await q;
    if (!w) throw notFound('Work order');
    return w;
  }

  private async woLines(repo: RepoContext, workOrderId: string) {
    return repo.tx
      .select()
      .from(purWorkOrderLines)
      .where(
        and(eq(purWorkOrderLines.workOrderId, workOrderId), isNull(purWorkOrderLines.deletedAt)),
      )
      .orderBy(asc(purWorkOrderLines.createdAt), asc(purWorkOrderLines.id));
  }

  /** A work order's BOQ lines locked for update in id order. */
  private async lockWoLines(repo: RepoContext, workOrderId: string) {
    const out = new Map<string, WorkOrderLine>();
    const ids = (await this.woLines(repo, workOrderId)).map((l) => l.id).sort();
    for (const id of ids) {
      const [l] = await repo.tx
        .select()
        .from(purWorkOrderLines)
        .where(eq(purWorkOrderLines.id, id))
        .for('update');
      if (l) out.set(id, l);
    }
    return out;
  }

  private async billRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purRunningBills)
      .where(
        and(
          eq(purRunningBills.id, id),
          eq(purRunningBills.companyId, companyOf(repo)),
          isNull(purRunningBills.deletedAt),
        ),
      );
    const [b] = lock ? await q.for('update') : await q;
    if (!b) throw notFound('Running bill');
    return b;
  }

  private async billLines(repo: RepoContext, billId: string) {
    return repo.tx
      .select()
      .from(purRunningBillLines)
      .where(
        and(eq(purRunningBillLines.runningBillId, billId), isNull(purRunningBillLines.deletedAt)),
      )
      .orderBy(asc(purRunningBillLines.createdAt), asc(purRunningBillLines.id));
  }

  private async advanceRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(purContractorAdvances)
      .where(
        and(
          eq(purContractorAdvances.id, id),
          eq(purContractorAdvances.companyId, companyOf(repo)),
          isNull(purContractorAdvances.deletedAt),
        ),
      );
    const [a] = lock ? await q.for('update') : await q;
    if (!a) throw notFound('Contractor advance');
    return a;
  }

  private async bills(repo: RepoContext, workOrderId: string) {
    return repo.tx
      .select()
      .from(purRunningBills)
      .where(and(eq(purRunningBills.workOrderId, workOrderId), isNull(purRunningBills.deletedAt)))
      .orderBy(asc(purRunningBills.billNo), asc(purRunningBills.createdAt));
  }

  private async advances(repo: RepoContext, workOrderId: string) {
    return repo.tx
      .select()
      .from(purContractorAdvances)
      .where(
        and(
          eq(purContractorAdvances.workOrderId, workOrderId),
          isNull(purContractorAdvances.deletedAt),
        ),
      )
      .orderBy(asc(purContractorAdvances.createdAt));
  }

  private outstanding(w: WorkOrder) {
    return Decimal.max(new Decimal(w.advancePaid).sub(w.advanceRecovered), 0);
  }

  // ---------------------------------------------------------------- checks

  /** A live, active party of type contractor. */
  async contractor(repo: RepoContext, id: string, path = 'contractor_id') {
    const p = await this.deps.parties.party(repo, id);
    if (!p) throw notFound('Contractor');
    if (p.partyType !== 'contractor')
      throw rule('not_contractor', `${p.name} is not a contractor`, path);
    if (!p.active) throw rule('contractor_inactive', `${p.name} is not active`, path);
    return p;
  }

  /** The company's live cost centre the work is charged to. */
  async costCenter(repo: RepoContext, id: string, path = 'cost_center_id') {
    const cc = await this.deps.costCenters.costCenter(repo, id);
    if (!cc) throw rule('cost_center_unknown', 'Choose a cost centre of this company', path);
    return cc;
  }

  /** Retention and security money together are no more than the whole bill. */
  checkRates(record: { retention: unknown; security: unknown }) {
    const sum = new Decimal(numText(record.retention)).add(numText(record.security));
    if (sum.gt(100))
      throw rule(
        'deductions_over_100',
        'Retention and security money together can’t be more than 100%',
        'security_pct',
      );
  }

  /** BOQ lines as saved: a unit that exists. */
  async checkWorkOrderLines(repo: RepoContext, rows: readonly Record<string, unknown>[]) {
    for (const [i, row] of rows.entries()) {
      const uom = str(row['uom_id']);
      if (uom) {
        try {
          await this.deps.inventory.uom(repo, uom);
        } catch (e) {
          if (e instanceof AppError) throw rule('uom_unknown', e.message, `lines[${i}].uom_id`);
          throw e;
        }
      }
    }
  }

  /** An approved work order (advances and running bills are made against one). */
  async approvedWorkOrder(repo: RepoContext, id: string, path = 'work_order_id') {
    const w = await this.woRow(repo, id);
    if (w.status !== 'approved')
      throw rule(
        'work_order_not_open',
        `${w.docNo ?? 'The work order'} is not approved and open for billing`,
        path,
      );
    return w;
  }

  // ---------------------------------------------------------------- work orders

  /** BOQ amounts, the line count and the contract value (after every save of a draft). */
  async recomputeWorkOrder(repo: RepoContext, id: string) {
    const w = await this.woRow(repo, id);
    if (w.status !== 'draft') return;
    const lines = await this.woLines(repo, w.id);
    let total = new Decimal(0);
    for (const l of lines) {
      const amount = boqAmount(l.qty, l.rate);
      total = total.add(amount);
      await repo.tx.update(purWorkOrderLines).set({ amount }).where(eq(purWorkOrderLines.id, l.id));
    }
    await repo.tx
      .update(purWorkOrders)
      .set({ lineCount: lines.length, total: money(total) })
      .where(eq(purWorkOrders.id, w.id));
  }

  /** Workflow hook `purchase.work_order.submit` (after approval): the contract is open. */
  async onWorkOrderApproved(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const w = await this.woRow(repo, ctx.recordId, true);
    await this.contractor(repo, w.contractorId);
    if (!(await this.woLines(repo, w.id)).length)
      throw rule('no_lines', 'Add the items of work (BOQ)', 'lines');
    await repo.tx
      .update(purWorkOrders)
      .set({ approvedOn: this.today(), ...touched(repo) })
      .where(eq(purWorkOrders.id, w.id));
    await audit(repo, 'transition', WORK_ENTITIES.workOrder, w.id, {
      to: 'approved',
      docNo: w.docNo,
      total: w.total,
    });
  }

  /** Workflow hook `purchase.work_order.cancel`: only while nothing is billed or advanced. */
  async onWorkOrderCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const w = await this.woRow(repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the work order is cancelled', 'comment');
    const [bill] = await repo.tx
      .select({ docNo: purRunningBills.docNo })
      .from(purRunningBills)
      .where(
        and(
          eq(purRunningBills.workOrderId, w.id),
          isNull(purRunningBills.deletedAt),
          ne(purRunningBills.status, 'cancelled'),
        ),
      )
      .limit(1);
    const [adv] = await repo.tx
      .select({ docNo: purContractorAdvances.docNo })
      .from(purContractorAdvances)
      .where(
        and(
          eq(purContractorAdvances.workOrderId, w.id),
          isNull(purContractorAdvances.deletedAt),
          ne(purContractorAdvances.status, 'cancelled'),
        ),
      )
      .limit(1);
    const used = bill ?? adv;
    if (used)
      throw rule(
        'work_order_in_use',
        `${used.docNo ?? 'A running bill or advance'} is made on this work order: cancel it first`,
      );
    await repo.tx
      .update(purWorkOrders)
      .set({ cancelledOn: this.today(), cancelReason: reason, ...touched(repo) })
      .where(eq(purWorkOrders.id, w.id));
    await audit(repo, 'transition', WORK_ENTITIES.workOrder, w.id, { to: 'cancelled', reason });
  }

  /** Workflow hook `purchase.work_order.complete`: the work is done, no running bill open. */
  async onWorkOrderComplete(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const w = await this.woRow(repo, ctx.recordId, true);
    await this.assertNoOpenBill(repo, w.id, null, 'running_bill_open');
    if (w.billCount < 1)
      throw rule('nothing_billed', 'Post at least one running bill before completing the work');
    await repo.tx
      .update(purWorkOrders)
      .set({ completedOn: this.today(), ...touched(repo) })
      .where(eq(purWorkOrders.id, w.id));
    await audit(repo, 'transition', WORK_ENTITIES.workOrder, w.id, { to: 'completed' });
  }

  /**
   * Workflow hook `purchase.work_order.release`: retention and security money held go to the
   * contractor's payable, an advance still outstanding first recovered from them.
   */
  async onWorkOrderRelease(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const w = await this.woRow(repo, ctx.recordId, true);
    if (w.closedOn) throw rule('already_released', `${w.docNo ?? 'The work order'} is released`);
    const retention = new Decimal(w.retentionHeld);
    const security = new Decimal(w.securityHeld);
    let voucherId: string | null = null;
    let recovered = '0.00';
    if (retention.add(security).gt(0)) {
      const a = await this.accounts(repo);
      const narration = `Retention and security released ${w.docNo ?? ''}`.trim();
      const out = releaseJournal({
        accounts: a,
        contractorId: w.contractorId,
        retention: money(retention),
        security: money(security),
        advanceOutstanding: money(this.outstanding(w)),
        narration,
      });
      recovered = out.recovered;
      const v = await this.deps.accounting.post(repo, {
        voucherType: 'journal',
        postingDate: this.today(),
        narration,
        partyId: w.contractorId,
        sourceEntity: WORK_ENTITIES.workOrder,
        sourceId: w.id,
        lines: out.lines,
      });
      voucherId = v.voucherId;
    }
    await repo.tx
      .update(purWorkOrders)
      .set({
        retentionHeld: '0.00',
        securityHeld: '0.00',
        advanceRecovered: money(new Decimal(w.advanceRecovered).add(recovered)),
        releaseVoucherId: voucherId,
        closedOn: this.today(),
        ...touched(repo),
      })
      .where(eq(purWorkOrders.id, w.id));
    await audit(repo, 'transition', WORK_ENTITIES.workOrder, w.id, {
      to: 'closed',
      retention: money(retention),
      security: money(security),
      recovered,
    });
  }

  private async accounts(repo: RepoContext): Promise<ContractorAccounts> {
    const m = (k: string) => this.deps.accounting.mapping(repo, k);
    return {
      wip: await m(WORK_MAPPINGS.wip),
      retention: await m(WORK_MAPPINGS.retention),
      security: await m(WORK_MAPPINGS.security),
      advance: await m(WORK_MAPPINGS.advance),
      vds: await m(WORK_MAPPINGS.vds),
      tds: await m(WORK_MAPPINGS.tds),
      payable: await m(WORK_MAPPINGS.payable),
    };
  }

  // ---------------------------------------------------------------- advances

  /** A cash or bank account of the company money is paid from. */
  async payFrom(repo: RepoContext, accountId: string, path = 'pay_from_account_id') {
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    const a = accounts.find((x) => x.id === accountId);
    if (!a) throw rule('not_cash_bank', 'Pay from a cash or bank account', path);
    return a;
  }

  /** An advance as saved: against an approved work order, from a cash or bank account. */
  async checkAdvance(repo: RepoContext, record: Record<string, unknown>) {
    const woId = str(record['work_order_id']);
    if (woId) await this.approvedWorkOrder(repo, woId);
    const from = str(record['pay_from_account_id']);
    if (from) await this.payFrom(repo, from);
  }

  /** The work order's contractor and cost centre on an advance (after every save). */
  async afterAdvanceSaved(repo: RepoContext, id: string) {
    const a = await this.advanceRow(repo, id);
    const w = await this.woRow(repo, a.workOrderId);
    await repo.tx
      .update(purContractorAdvances)
      .set({ contractorId: w.contractorId, costCenterId: w.costCenterId })
      .where(eq(purContractorAdvances.id, a.id));
  }

  /** A draft advance on an approved work order (07 §4.u3, from the work order's card). */
  async createAdvance(repo: RepoContext, workOrderId: string, input: AdvanceInput) {
    const w = await this.approvedWorkOrder(repo, workOrderId);
    await this.payFrom(repo, input.payFromAccountId, 'payFromAccountId');
    const amount = new Decimal(input.amount);
    if (amount.lte(0)) throw rule('amount_required', 'Enter the amount advanced', 'amount');
    const left = new Decimal(w.advanceAgreed).sub(w.advancePaid);
    if (amount.gt(left))
      throw rule(
        'advance_over_agreed',
        `Only ${money(Decimal.max(left, 0))} of the advance agreed is left to pay`,
        'amount',
      );
    const date = input.advanceDate ?? this.today();
    const id = newId();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: WORK_DOC_TYPES.advance,
        date,
      })
    ).number;
    await repo.tx.insert(purContractorAdvances).values({
      id,
      ...stamp(repo),
      docNo,
      advanceDate: date,
      workOrderId: w.id,
      contractorId: w.contractorId,
      costCenterId: w.costCenterId,
      amount: money(amount),
      payFromAccountId: input.payFromAccountId,
      referenceNo: input.referenceNo ?? null,
    });
    await audit(repo, 'create', WORK_ENTITIES.advance, id, { docNo, workOrderId: w.id });
    return { id, docNo };
  }

  /** Workflow hook `purchase.contractor_advance.post`: Dr advance to contractors / Cr cash-bank. */
  async onAdvancePost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const a = await this.advanceRow(repo, ctx.recordId, true);
    if (a.postedOn) throw rule('already_posted', `${a.docNo ?? 'The advance'} is already posted`);
    const w = await this.woRow(repo, a.workOrderId, true);
    if (w.status !== 'approved')
      throw rule(
        'work_order_not_open',
        `${w.docNo ?? 'The work order'} is not approved and open for billing`,
      );
    await this.payFrom(repo, a.payFromAccountId);
    const paid = new Decimal(w.advancePaid).add(a.amount);
    if (paid.gt(w.advanceAgreed))
      throw rule(
        'advance_over_agreed',
        `Only ${money(Decimal.max(new Decimal(w.advanceAgreed).sub(w.advancePaid), 0))} of the advance agreed is left to pay`,
        'amount',
      );
    const narration = `Advance ${a.docNo ?? ''} · ${w.docNo ?? ''}`.trim();
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: a.advanceDate,
      narration,
      partyId: w.contractorId,
      sourceEntity: WORK_ENTITIES.advance,
      sourceId: a.id,
      lines: advanceJournal({
        advanceAccountId: await this.deps.accounting.mapping(repo, WORK_MAPPINGS.advance),
        payFromAccountId: a.payFromAccountId,
        contractorId: w.contractorId,
        amount: a.amount,
        narration,
      }),
    });
    await repo.tx
      .update(purWorkOrders)
      .set({ advancePaid: money(paid), ...touched(repo) })
      .where(eq(purWorkOrders.id, w.id));
    await repo.tx
      .update(purContractorAdvances)
      .set({
        contractorId: w.contractorId,
        costCenterId: w.costCenterId,
        voucherId: v.voucherId,
        postedOn: this.today(),
      })
      .where(eq(purContractorAdvances.id, a.id));
    await audit(repo, 'transition', WORK_ENTITIES.advance, a.id, {
      to: 'posted',
      docNo: a.docNo,
      amount: a.amount,
    });
  }

  /** Workflow hook `purchase.contractor_advance.cancel`: reversed unless already recovered. */
  async onAdvanceCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const a = await this.advanceRow(repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the advance is cancelled', 'comment');
    if (a.postedOn && !a.cancelledOn) {
      const w = await this.woRow(repo, a.workOrderId, true);
      if (w.status === 'closed')
        throw rule('work_order_closed', `${w.docNo ?? 'The work order'} is closed`);
      const paid = new Decimal(w.advancePaid).sub(a.amount);
      if (paid.lt(w.advanceRecovered))
        throw rule(
          'advance_recovered',
          'Running bills have already recovered this advance: cancel them first',
        );
      if (a.voucherId) await this.deps.accounting.reverse(repo, a.voucherId, reason);
      await repo.tx
        .update(purWorkOrders)
        .set({ advancePaid: money(paid), ...touched(repo) })
        .where(eq(purWorkOrders.id, w.id));
    }
    await repo.tx
      .update(purContractorAdvances)
      .set({ cancelledOn: this.today(), cancelReason: reason })
      .where(eq(purContractorAdvances.id, a.id));
    await audit(repo, 'transition', WORK_ENTITIES.advance, a.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- running bills

  /** No other running bill of the work order is open (draft or waiting for approval). */
  async assertNoOpenBill(
    repo: RepoContext,
    workOrderId: string,
    exceptId: string | null,
    code = 'running_bill_open',
  ) {
    const rows = await repo.tx
      .select({ id: purRunningBills.id, docNo: purRunningBills.docNo })
      .from(purRunningBills)
      .where(
        and(
          eq(purRunningBills.workOrderId, workOrderId),
          isNull(purRunningBills.deletedAt),
          inArray(purRunningBills.status, OPEN_BILL),
        ),
      );
    const open = rows.find((r) => r.id !== exceptId);
    if (open)
      throw rule(
        code,
        `Running bill ${open.docNo ?? '—'} of this work order is still open: finish it first`,
        'work_order_id',
      );
  }

  private async nextBillNo(repo: RepoContext, workOrderId: string) {
    const [last] = await repo.tx
      .select({ n: purRunningBills.billNo })
      .from(purRunningBills)
      .where(and(eq(purRunningBills.workOrderId, workOrderId), isNull(purRunningBills.deletedAt)))
      .orderBy(desc(purRunningBills.billNo))
      .limit(1);
    return (last?.n ?? 0) + 1;
  }

  private async insertBillLines(repo: RepoContext, billId: string, lines: WorkOrderLine[]) {
    if (!lines.length) return;
    await repo.tx.insert(purRunningBillLines).values(
      lines.map((l) => ({
        id: newId(),
        ...stamp(repo),
        runningBillId: billId,
        workOrderLineId: l.id,
        description: l.description,
        uomId: l.uomId,
        boqQty: l.qty,
        rate: l.rate,
        previousQty: l.billedQty,
        cumulativeQty: l.billedQty,
      })),
    );
  }

  /** A draft running bill of every BOQ line, measured to date as billed so far (07 §4.u3). */
  async createRunningBill(repo: RepoContext, workOrderId: string) {
    const w = await this.woRow(repo, workOrderId, true);
    if (w.status !== 'approved')
      throw rule(
        'work_order_not_open',
        `${w.docNo ?? 'The work order'} is not approved and open for billing`,
      );
    await this.assertNoOpenBill(repo, w.id, null);
    const id = newId();
    const date = this.today();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: WORK_DOC_TYPES.runningBill,
        date,
      })
    ).number;
    await repo.tx.insert(purRunningBills).values({
      id,
      ...stamp(repo),
      docNo,
      billNo: await this.nextBillNo(repo, w.id),
      billDate: date,
      workOrderId: w.id,
      contractorId: w.contractorId,
      costCenterId: w.costCenterId,
    });
    await this.insertBillLines(repo, id, await this.woLines(repo, w.id));
    await this.recomputeRunningBill(repo, id);
    await audit(repo, 'create', WORK_ENTITIES.runningBill, id, { docNo, workOrderId: w.id });
    return { id, docNo };
  }

  /** A running bill saved through the generic form: its number, contractor and lines if none. */
  async afterRunningBillCreate(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const w = await this.woRow(repo, b.workOrderId, true);
    await repo.tx
      .update(purRunningBills)
      .set({
        billNo: b.billNo ?? (await this.nextBillNo(repo, w.id)),
        contractorId: w.contractorId,
        costCenterId: w.costCenterId,
      })
      .where(eq(purRunningBills.id, b.id));
    if (!(await this.billLines(repo, b.id)).length)
      await this.insertBillLines(repo, b.id, await this.woLines(repo, w.id));
    await this.recomputeRunningBill(repo, b.id);
  }

  /**
   * Lines as saved by a user: each a BOQ line of the bill's work order, once; measured to date
   * no less than earlier bills took and no more than the BOQ quantity plus the overrun setting.
   */
  async checkRunningBillLines(
    repo: RepoContext,
    workOrderId: string,
    rows: readonly Record<string, unknown>[],
  ) {
    const lines = new Map((await this.woLines(repo, workOrderId)).map((l) => [l.id, l]));
    const overrun = pctSetting((await this.settings(repo))[WORK_SETTINGS.overrun]);
    const seen = new Set<string>();
    for (const [i, row] of rows.entries()) {
      const at = `lines[${i}]`;
      const lineId = str(row['work_order_line_id']);
      if (!lineId)
        throw rule(
          'boq_line_required',
          'Each line is an item of the work order',
          `${at}.work_order_line_id`,
        );
      const l = lines.get(lineId);
      if (!l)
        throw rule(
          'line_not_in_work_order',
          'This item is not on the work order',
          `${at}.work_order_line_id`,
        );
      if (seen.has(lineId))
        throw rule('duplicate_line', 'This item is on the bill twice', `${at}.work_order_line_id`);
      seen.add(lineId);
      this.measure(l, numText(row['cumulative_qty']), overrun, `${at}.cumulative_qty`);
    }
  }

  /** This bill's quantity and amount of a BOQ line, refusing over- and under-measurement. */
  private measure(l: WorkOrderLine, cumulative: string, overrun: string, path: string) {
    const m = measuredLine({
      boqQty: l.qty,
      rate: l.rate,
      previousQty: l.billedQty,
      cumulativeQty: cumulative,
      overrunPct: overrun,
    });
    if (m.below)
      throw rule(
        'below_previous',
        `Earlier bills already took ${new Decimal(l.billedQty).toFixed(4)}: measure at least that much to date`,
        path,
      );
    if (m.over)
      throw rule(
        'over_boq',
        `At most ${m.limit} of this item may be measured (the BOQ quantity${new Decimal(overrun).gt(0) ? ' with the allowed overrun' : ''})`,
        path,
      );
    return m;
  }

  /** The deductions of a bill, VDS / TDS from the withholding provider (contractor work). */
  private async rates(repo: RepoContext, w: WorkOrder, on: { amount: string; date: string }) {
    const contractor = await this.deps.parties.party(repo, w.contractorId);
    if (!contractor) return { vdsPct: '0.00', tdsPct: '0.00' };
    return this.withholding.rates(repo, {
      supplier: {
        id: contractor.id,
        partyType: contractor.partyType,
        tin: contractor.tin,
        bin: contractor.bin,
      },
      item: { id: w.id, code: w.docNo ?? '', itemType: 'service' },
      settings: await this.settings(repo),
      amount: on.amount,
      date: on.date,
    });
  }

  /**
   * Measures every line against the work order's BOQ and works out the gross, deductions and
   * net (drafts only: a posted bill keeps what it posted). `lines` given = locked for posting.
   */
  private async evaluate(
    repo: RepoContext,
    b: RunningBill,
    w: WorkOrder,
    woLines: Map<string, WorkOrderLine>,
  ) {
    const overrun = pctSetting((await this.settings(repo))[WORK_SETTINGS.overrun]);
    const lines = await this.billLines(repo, b.id);
    const measured: {
      line: RunningBillLine;
      wo: WorkOrderLine;
      thisQty: string;
      amount: string;
    }[] = [];
    let gross = new Decimal(0);
    for (const [i, l] of lines.entries()) {
      const wo = woLines.get(l.workOrderLineId);
      if (!wo)
        throw rule(
          'line_not_in_work_order',
          'This item is not on the work order',
          `lines[${i}].work_order_line_id`,
        );
      const m = this.measure(wo, l.cumulativeQty, overrun, `lines[${i}].cumulative_qty`);
      gross = gross.add(m.amount);
      measured.push({ line: l, wo, thisQty: m.thisQty, amount: m.amount });
    }
    const { vdsPct, tdsPct } = await this.rates(repo, w, {
      amount: money(gross),
      date: b.billDate,
    });
    const deductions = runningBillDeductions({
      gross,
      retentionPct: w.retentionPct,
      securityPct: w.securityPct,
      advanceRecoveryPct: w.advanceRecoveryPct,
      advanceOutstanding: this.outstanding(w),
      vdsPct,
      tdsPct,
    });
    return { measured, gross: money(gross), deductions, vdsPct, tdsPct };
  }

  private async store(
    repo: RepoContext,
    b: RunningBill,
    w: WorkOrder,
    e: Awaited<ReturnType<WorkOrderService['evaluate']>>,
  ) {
    for (const { line, wo, thisQty, amount } of e.measured)
      await repo.tx
        .update(purRunningBillLines)
        .set({
          description: wo.description,
          uomId: wo.uomId,
          boqQty: wo.qty,
          rate: wo.rate,
          previousQty: wo.billedQty,
          thisQty,
          amount,
        })
        .where(eq(purRunningBillLines.id, line.id));
    const d = e.deductions;
    await repo.tx
      .update(purRunningBills)
      .set({
        contractorId: w.contractorId,
        costCenterId: w.costCenterId,
        lineCount: e.measured.length,
        previousGross: w.billedTotal,
        gross: e.gross,
        retentionPct: w.retentionPct,
        retention: d.retention,
        securityPct: w.securityPct,
        security: d.security,
        advanceRecoveryPct: w.advanceRecoveryPct,
        advanceRecovery: d.advanceRecovery,
        vdsPct: e.vdsPct,
        vds: d.vds,
        tdsPct: e.tdsPct,
        tds: d.tds,
        netPayable: d.overGross ? '0.00' : d.net,
      })
      .where(eq(purRunningBills.id, b.id));
  }

  /** Measured quantities, amounts and deductions of a draft (after every save). */
  async recomputeRunningBill(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    if (b.status !== 'draft') return;
    const w = await this.woRow(repo, b.workOrderId);
    const woLines = new Map((await this.woLines(repo, w.id)).map((l) => [l.id, l]));
    await this.store(repo, b, w, await this.evaluate(repo, b, w, woLines));
  }

  /**
   * Workflow hook `purchase.running_bill.submit` (after approval): measured again under the
   * locks and posted on the day of approval; the work order takes the quantities, the recovery
   * and what is held.
   */
  async onRunningBillPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.billRow(repo, ctx.recordId, true);
    if (b.postedOn) throw rule('already_posted', `${b.docNo ?? 'The bill'} is already posted`);
    const w = await this.woRow(repo, b.workOrderId, true);
    if (w.status !== 'approved')
      throw rule(
        'work_order_not_open',
        `${w.docNo ?? 'The work order'} is not approved and open for billing`,
      );
    const woLines = await this.lockWoLines(repo, w.id);
    const e = await this.evaluate(repo, b, w, woLines);
    const d = e.deductions;
    if (new Decimal(e.gross).lte(0))
      throw rule('nothing_measured', 'Nothing more is measured on this bill', 'lines');
    if (d.overGross)
      throw rule(
        'deductions_exceed_gross',
        'Retention, security money, VDS and TDS together are more than the bill',
      );
    await this.store(repo, b, w, e);
    const today = this.today();
    const narration = `Running bill ${b.docNo ?? ''} (RA-${b.billNo ?? ''}) · ${w.docNo ?? ''}`;
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: today,
      narration,
      partyId: w.contractorId,
      sourceEntity: WORK_ENTITIES.runningBill,
      sourceId: b.id,
      lines: runningBillJournal({
        accounts: await this.accounts(repo),
        contractorId: w.contractorId,
        costCenterId: w.costCenterId,
        narration,
        gross: e.gross,
        deductions: d,
      }),
    });
    for (const { line, wo, amount } of e.measured)
      await repo.tx
        .update(purWorkOrderLines)
        .set({
          billedQty: new Decimal(line.cumulativeQty).toFixed(4),
          billedValue: money(new Decimal(wo.billedValue).add(amount)),
        })
        .where(eq(purWorkOrderLines.id, wo.id));
    await repo.tx
      .update(purWorkOrders)
      .set({
        billedTotal: money(new Decimal(w.billedTotal).add(e.gross)),
        billCount: w.billCount + 1,
        advanceRecovered: money(new Decimal(w.advanceRecovered).add(d.advanceRecovery)),
        retentionHeld: money(new Decimal(w.retentionHeld).add(d.retention)),
        securityHeld: money(new Decimal(w.securityHeld).add(d.security)),
        ...touched(repo),
      })
      .where(eq(purWorkOrders.id, w.id));
    await repo.tx
      .update(purRunningBills)
      .set({ voucherId: v.voucherId, postedOn: today })
      .where(eq(purRunningBills.id, b.id));
    await this.withholding.recorded?.(repo, {
      sourceEntity: WORK_ENTITIES.runningBill,
      sourceId: b.id,
      docNo: b.docNo,
      date: today,
      partyId: w.contractorId,
      base: e.gross,
      vds: d.vds,
      tds: d.tds,
    });
    await audit(repo, 'transition', WORK_ENTITIES.runningBill, b.id, {
      to: 'posted',
      docNo: b.docNo,
      gross: e.gross,
      net: d.net,
    });
  }

  /** Workflow hook `purchase.running_bill.cancel`: only the latest posted bill is reversed. */
  async onRunningBillCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const b = await this.billRow(repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the bill is cancelled', 'comment');
    if (b.postedOn && !b.cancelledOn) {
      const w = await this.woRow(repo, b.workOrderId, true);
      if (w.status !== 'approved')
        throw rule(
          'work_order_not_open',
          `${w.docNo ?? 'The work order'} is ${w.status}: its bills stay`,
        );
      const [later] = await repo.tx
        .select({ docNo: purRunningBills.docNo })
        .from(purRunningBills)
        .where(
          and(
            eq(purRunningBills.workOrderId, w.id),
            isNull(purRunningBills.deletedAt),
            eq(purRunningBills.status, 'posted'),
            gt(purRunningBills.billNo, b.billNo ?? 0),
          ),
        )
        .limit(1);
      if (later)
        throw rule(
          'not_latest_bill',
          `Running bill ${later.docNo ?? ''} came after this one: cancel it first`,
        );
      await this.withholding.withdrawn?.(repo, { entity: WORK_ENTITIES.runningBill, id: b.id });
      if (b.voucherId) await this.deps.accounting.reverse(repo, b.voucherId, reason);
      const woLines = await this.lockWoLines(repo, w.id);
      for (const l of await this.billLines(repo, b.id)) {
        const wo = woLines.get(l.workOrderLineId);
        if (!wo) continue;
        await repo.tx
          .update(purWorkOrderLines)
          .set({
            billedQty: l.previousQty,
            billedValue: money(Decimal.max(new Decimal(wo.billedValue).sub(l.amount ?? 0), 0)),
          })
          .where(eq(purWorkOrderLines.id, wo.id));
      }
      const less = (a: string, x: string) => money(Decimal.max(new Decimal(a).sub(x), 0));
      await repo.tx
        .update(purWorkOrders)
        .set({
          billedTotal: less(w.billedTotal, b.gross),
          billCount: Math.max(w.billCount - 1, 0),
          advanceRecovered: less(w.advanceRecovered, b.advanceRecovery),
          retentionHeld: less(w.retentionHeld, b.retention),
          securityHeld: less(w.securityHeld, b.security),
          ...touched(repo),
        })
        .where(eq(purWorkOrders.id, w.id));
    }
    await repo.tx
      .update(purRunningBills)
      .set({ cancelledOn: this.today(), cancelReason: reason })
      .where(eq(purRunningBills.id, b.id));
    await audit(repo, 'transition', WORK_ENTITIES.runningBill, b.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- cards and print

  /** The work order's card: BOQ progress, money advanced, recovered and held; bills, advances. */
  async progress(repo: RepoContext, workOrderId: string) {
    const w = await this.woRow(repo, workOrderId);
    const contractor = await this.deps.parties.party(repo, w.contractorId);
    const lines = [];
    for (const l of await this.woLines(repo, w.id)) {
      const uom = await this.deps.inventory.uom(repo, l.uomId, { active: false });
      const qty = new Decimal(l.qty);
      lines.push({
        id: l.id,
        boqCode: l.boqCode,
        description: l.description,
        uom: uom.code,
        qty: l.qty,
        rate: l.rate,
        amount: l.amount ?? boqAmount(l.qty, l.rate),
        billedQty: l.billedQty,
        billedValue: l.billedValue,
        donePct: qty.gt(0)
          ? new Decimal(l.billedQty).div(qty).mul(100).toDecimalPlaces(2).toFixed(2)
          : '0.00',
      });
    }
    const bills = await this.bills(repo, w.id);
    const advances = await this.advances(repo, w.id);
    const open = bills.find((b) => OPEN_BILL.includes(b.status)) ?? null;
    const approved = w.status === 'approved';
    const left = Decimal.max(new Decimal(w.advanceAgreed).sub(w.advancePaid), 0);
    const canAdvance = approved && left.gt(0);
    return {
      workOrder: {
        id: w.id,
        docNo: w.docNo,
        status: w.status as WorkOrderStatus,
        title: w.title,
        contractor: contractor?.name ?? '',
        total: w.total,
        billedTotal: w.billedTotal,
        billCount: w.billCount,
        retentionPct: w.retentionPct,
        securityPct: w.securityPct,
        advanceRecoveryPct: w.advanceRecoveryPct,
        advanceAgreed: w.advanceAgreed,
        advancePaid: w.advancePaid,
        advanceRecovered: w.advanceRecovered,
        advanceOutstanding: money(this.outstanding(w)),
        retentionHeld: w.retentionHeld,
        securityHeld: w.securityHeld,
      },
      lines,
      bills: bills.map((b) => ({
        id: b.id,
        docNo: b.docNo,
        billNo: b.billNo,
        date: b.billDate,
        status: b.status as RunningBillStatus,
        gross: b.gross,
        netPayable: b.netPayable,
      })),
      advances: advances.map((a) => ({
        id: a.id,
        docNo: a.docNo,
        date: a.advanceDate,
        status: a.status as AdvanceStatus,
        amount: a.amount,
      })),
      openBill: open ? { id: open.id, docNo: open.docNo } : null,
      canBill: approved && !open,
      canAdvance,
      advanceLeft: money(left),
      payFrom: canAdvance
        ? (await this.deps.accounting.cashBankAccounts(repo)).map((a) => ({
            id: a.id,
            code: a.code,
            name: a.name,
            nameBn: a.nameBn,
          }))
        : [],
    };
  }

  /** A running bill's measurement card: lines, deductions and the journal it posts (posted). */
  async measurement(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const w = await this.woRow(repo, b.workOrderId);
    const contractor = await this.deps.parties.party(repo, w.contractorId);
    const overrun = pctSetting((await this.settings(repo))[WORK_SETTINGS.overrun]);
    const lines = [];
    for (const l of await this.billLines(repo, b.id)) {
      const uom = l.uomId ? await this.deps.inventory.uom(repo, l.uomId, { active: false }) : null;
      const boqQty = l.boqQty ?? '0';
      lines.push({
        id: l.id,
        description: l.description ?? '',
        uom: uom?.code ?? '',
        boqQty,
        rate: l.rate ?? '0',
        previousQty: l.previousQty,
        cumulativeQty: l.cumulativeQty,
        thisQty: l.thisQty ?? '0',
        amount: l.amount ?? '0.00',
        limit: measuredLine({
          boqQty,
          rate: l.rate ?? '0',
          previousQty: l.previousQty,
          cumulativeQty: l.cumulativeQty,
          overrunPct: overrun,
        }).limit,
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
    if (b.status !== 'cancelled' && new Decimal(b.gross).gt(0)) {
      try {
        const posted = runningBillJournal({
          accounts: await this.accounts(repo),
          contractorId: w.contractorId,
          costCenterId: w.costCenterId,
          narration: '',
          gross: b.gross,
          deductions: {
            retention: b.retention,
            security: b.security,
            advanceRecovery: b.advanceRecovery,
            vds: b.vds,
            tds: b.tds,
            net: b.netPayable,
          },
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
    return {
      bill: {
        id: b.id,
        docNo: b.docNo,
        billNo: b.billNo,
        status: b.status as RunningBillStatus,
        billDate: b.billDate,
        workOrderId: w.id,
        workOrderNo: w.docNo,
        workOrderTitle: w.title,
        contractor: contractor?.name ?? '',
        overrunPct: overrun,
      },
      lines,
      totals: {
        previousGross: b.previousGross,
        gross: b.gross,
        cumulativeGross: money(new Decimal(b.previousGross).add(b.gross)),
        retentionPct: b.retentionPct,
        retention: b.retention,
        securityPct: b.securityPct,
        security: b.security,
        advanceRecoveryPct: b.advanceRecoveryPct,
        advanceRecovery: b.advanceRecovery,
        advanceOutstanding: money(this.outstanding(w)),
        vdsPct: b.vdsPct,
        vds: b.vds,
        tdsPct: b.tdsPct,
        tds: b.tds,
        netPayable: b.netPayable,
      },
      journal,
      journalProblem,
    };
  }

  /** What the running bill print adds to the record: contractor, work order, project, lines. */
  async runningBillPrintData(repo: RepoContext, billId: string) {
    const b = await this.billRow(repo, billId);
    const w = await this.woRow(repo, b.workOrderId);
    const contractor = await this.deps.parties.party(repo, w.contractorId);
    const project = await this.deps.costCenters.costCenter(repo, w.costCenterId);
    const lines = [];
    for (const [i, l] of (await this.billLines(repo, b.id)).entries()) {
      const uom = l.uomId ? await this.deps.inventory.uom(repo, l.uomId, { active: false }) : null;
      lines.push({
        no: i + 1,
        description: l.description ?? '',
        uom: uom?.code ?? '',
        boqQty: l.boqQty ?? '0',
        rate: l.rate ?? '0',
        previousQty: l.previousQty,
        thisQty: l.thisQty ?? '0',
        cumulativeQty: l.cumulativeQty,
        amount: l.amount ?? '0.00',
        cumulativeAmount: boqAmount(l.cumulativeQty, l.rate ?? '0'),
      });
    }
    return {
      raNo: b.billNo ?? null,
      contractor: contractor
        ? {
            code: contractor.code,
            name: contractor.name,
            address: contractor.address,
            phone: contractor.phone,
            tin: contractor.tin,
            bin: contractor.bin,
          }
        : null,
      workOrder: { docNo: w.docNo, title: w.title, date: w.woDate, total: w.total },
      project: project ? { code: project.code, name: project.name } : null,
      cumulativeGross: money(new Decimal(b.previousGross).add(b.gross)),
      deductionsTotal: money(
        new Decimal(b.retention).add(b.security).add(b.advanceRecovery).add(b.vds).add(b.tds),
      ),
      lines,
    };
  }
}

export type WorkOrderStatus =
  'draft' | 'pending_approval' | 'approved' | 'completed' | 'closed' | 'cancelled';
export type RunningBillStatus = 'draft' | 'pending_approval' | 'posted' | 'cancelled';
export type AdvanceStatus = 'draft' | 'posted' | 'cancelled';
