// Agents & commissions (08-MODULES/real-estate.md §4, §6; P5-13). An agent is a party of type
// agent set on the booking. When the booking is confirmed, the most specific active rule (agent +
// project, agent, project, any) makes the commission: % of the net price, per sft or fixed,
// split into payout stages. A stage is earned when its trigger happens — booking confirmed, sale
// made, or what the customer has paid reaches a % of the price — and is accrued then: Dr
// commission expense (project cost centre), Cr agent commission payable (the agent). Earned
// stages are paid with a payment voucher (`re.commission.approve`). A cancellation cancels the
// stages not paid; earned ones have their accrual reversed. Paid stages stay (recovering them
// is a separate settlement with the agent).
import {
  AppError,
  type CommissionDetail,
  type CommissionLine,
  Decimal,
  type PayCommissionRequest,
  toBusinessDate,
} from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import type { AccountingPublic } from '@nexus/module-accounting';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import type { CollectionService } from './collection-service.js';
import {
  type CommissionBasis,
  type CommissionStage,
  commissionTotal,
  type CommissionTrigger,
  pickCommissionRule,
  splitCommission,
} from './rules.js';
import {
  coreParties,
  reBookings,
  reCommissionLines,
  reCommissionRules,
  reCommissionRuleStages,
  reCommissions,
  reProjects,
  reSales,
  reUnits,
} from './schema.js';
import { DHAKA, type RealEstateService } from './service.js';

export const COMMISSION_ENTITY = 'real_estate.commission';

export interface CommissionDeps {
  accounting: AccountingPublic;
  now?: () => Date;
}

const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);
const companyOf = (repo: RepoContext) => {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
};

export class CommissionService {
  private readonly now: () => Date;

  constructor(
    private readonly re: RealEstateService,
    private readonly collections: CollectionService,
    private readonly deps: CommissionDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return toBusinessDate(this.now().getTime(), DHAKA);
  }

  /** The rule's stages are checked when the rule is saved (entity hook). */
  async ruleStages(repo: RepoContext, ruleId: string): Promise<CommissionStage[]> {
    const rows = await repo.tx
      .select()
      .from(reCommissionRuleStages)
      .where(
        and(eq(reCommissionRuleStages.ruleId, ruleId), isNull(reCommissionRuleStages.deletedAt)),
      )
      .orderBy(asc(reCommissionRuleStages.seq));
    return rows.map((r) => ({
      trigger: r.trigger as CommissionTrigger,
      thresholdPercent: r.thresholdPercent,
      sharePercent: r.sharePercent,
    }));
  }

  private async commission(repo: RepoContext, bookingId: string) {
    const [c] = await repo.tx
      .select()
      .from(reCommissions)
      .where(and(eq(reCommissions.bookingId, bookingId), isNull(reCommissions.deletedAt)))
      .for('update');
    return c ?? null;
  }

  /** Booking confirmed: the commission is made (when the booking has an agent and a rule fits). */
  async onBookingConfirmed(repo: RepoContext, bookingId: string) {
    const [b] = await repo.tx.select().from(reBookings).where(eq(reBookings.id, bookingId));
    if (!b?.agentId || (await this.commission(repo, bookingId))) return;
    const rules = await repo.tx
      .select()
      .from(reCommissionRules)
      .where(
        and(eq(reCommissionRules.companyId, companyOf(repo)), isNull(reCommissionRules.deletedAt)),
      );
    const rule = pickCommissionRule(rules, b.projectId, b.agentId);
    if (!rule) return;
    const stages = await this.ruleStages(repo, rule.id);
    if (!stages.length) return;
    const [unit] = await repo.tx
      .select({ sizeSft: reUnits.sizeSft })
      .from(reUnits)
      .where(eq(reUnits.id, b.unitId));
    const basis = rule.basis as CommissionBasis;
    const total = commissionTotal(basis, rule.value, b.amount, unit?.sizeSft ?? null);
    const amounts = splitCommission(total, stages);
    const [c] = await repo.tx
      .insert(reCommissions)
      .values({
        ...this.re.stamp(repo),
        bookingId: b.id,
        projectId: b.projectId,
        unitId: b.unitId,
        agentId: b.agentId,
        ruleId: rule.id,
        basis,
        value: rule.value,
        baseAmount:
          basis === 'per_sft' ? (unit?.sizeSft ?? '0') : basis === 'percent' ? b.amount : '1',
        total,
      })
      .returning();
    await repo.tx.insert(reCommissionLines).values(
      stages.map((s, i) => ({
        ...this.re.stamp(repo),
        commissionId: c!.id,
        seq: i + 1,
        trigger: s.trigger,
        thresholdPercent: s.thresholdPercent,
        sharePercent: s.sharePercent,
        amount: amounts[i]!,
      })),
    );
    await this.re.audit(repo, 'create', COMMISSION_ENTITY, c!.id, {
      agent: b.agentId,
      total,
      rule: rule.name,
    });
    await this.earn(repo, b.id, 'booking_confirmed');
    await this.onCollection(repo, b.id);
  }

  /** Sale made: the sale is linked; `sale_made` stages are earned. */
  async onSaleMade(repo: RepoContext, bookingId: string, saleId: string) {
    const c = await this.commission(repo, bookingId);
    if (!c) return;
    await repo.tx.update(reCommissions).set({ saleId }).where(eq(reCommissions.id, c.id));
    await this.earn(repo, bookingId, 'sale_made');
  }

  /** What the customer has paid towards the price, as % of it. */
  async collectedPercent(repo: RepoContext, bookingId: string) {
    const [b] = await repo.tx
      .select({ amount: reBookings.amount })
      .from(reBookings)
      .where(eq(reBookings.id, bookingId));
    const amount = new Decimal(b?.amount ?? '0');
    if (amount.lte(0)) return '0.00';
    const held = new Decimal(await this.collections.heldAdvance(repo, bookingId));
    return Decimal.min(held.div(amount).times(100), 100).toFixed(2);
  }

  /** Money came in: collection stages whose threshold is reached are earned. */
  async onCollection(repo: RepoContext, bookingId: string) {
    const c = await this.commission(repo, bookingId);
    if (!c || c.status !== 'active') return;
    const pct = await this.collectedPercent(repo, bookingId);
    await this.earn(repo, bookingId, 'collection_percent', pct);
  }

  private async earn(
    repo: RepoContext,
    bookingId: string,
    trigger: CommissionTrigger,
    collected?: string,
  ) {
    const c = await this.commission(repo, bookingId);
    if (!c || c.status !== 'active') return;
    const lines = await repo.tx
      .select()
      .from(reCommissionLines)
      .where(
        and(
          eq(reCommissionLines.commissionId, c.id),
          eq(reCommissionLines.trigger, trigger),
          eq(reCommissionLines.status, 'pending'),
          isNull(reCommissionLines.deletedAt),
        ),
      )
      .orderBy(asc(reCommissionLines.seq));
    const due = lines.filter(
      (l) =>
        trigger !== 'collection_percent' ||
        (collected !== undefined && new Decimal(collected).gte(l.thresholdPercent ?? '101')),
    );
    if (!due.length) return;
    const [project] = await repo.tx
      .select({ costCenterId: reProjects.costCenterId })
      .from(reProjects)
      .where(eq(reProjects.id, c.projectId));
    const [unit] = await repo.tx
      .select({ code: reUnits.code })
      .from(reUnits)
      .where(eq(reUnits.id, c.unitId));
    const date = this.today();
    let earned = new Decimal(0);
    for (const l of due) {
      let voucherId: string | null = null;
      if (new Decimal(l.amount).gt(0)) {
        const narration = `Commission ${l.seq} · ${unit?.code ?? ''} · ${trigger.replace('_', ' ')}`;
        voucherId = (
          await this.deps.accounting.post(repo, {
            voucherType: 'journal',
            postingDate: date,
            narration,
            partyId: c.agentId,
            sourceEntity: COMMISSION_ENTITY,
            sourceId: c.id,
            lines: [
              {
                accountId: await this.deps.accounting.mapping(repo, 're.commission_expense'),
                costCenterId: project?.costCenterId ?? null,
                debit: m2(l.amount),
                narration,
              },
              {
                accountId: await this.deps.accounting.mapping(repo, 're.agent_commission_payable'),
                partyId: c.agentId,
                credit: m2(l.amount),
                narration,
              },
            ],
          })
        ).voucherId;
      }
      await repo.tx
        .update(reCommissionLines)
        .set({
          status: 'earned',
          earnedOn: date,
          accrualVoucherId: voucherId,
          updatedAt: this.now(),
        })
        .where(eq(reCommissionLines.id, l.id));
      earned = earned.plus(l.amount);
    }
    await repo.tx
      .update(reCommissions)
      .set({
        earned: sql`${reCommissions.earned} + ${m2(earned)}::numeric`,
        version: sql`${reCommissions.version} + 1`,
        updatedAt: this.now(),
      })
      .where(eq(reCommissions.id, c.id));
    await this.re.audit(repo, 'update', COMMISSION_ENTITY, c.id, {
      earned: m2(earned),
      trigger,
    });
  }

  /** Booking or sale cancelled: stages not paid are cancelled; earned ones' accruals reversed. */
  async onCancelled(repo: RepoContext, bookingId: string) {
    const c = await this.commission(repo, bookingId);
    if (!c || c.status !== 'active') return;
    const lines = await repo.tx
      .select()
      .from(reCommissionLines)
      .where(and(eq(reCommissionLines.commissionId, c.id), isNull(reCommissionLines.deletedAt)));
    let reversed = new Decimal(0);
    for (const l of lines) {
      if (l.status === 'paid' || l.status === 'cancelled') continue;
      if (l.status === 'earned') {
        if (l.accrualVoucherId)
          await this.deps.accounting.reverse(repo, l.accrualVoucherId, 'Sale cancelled');
        reversed = reversed.plus(l.amount);
      }
      await repo.tx
        .update(reCommissionLines)
        .set({ status: 'cancelled', updatedAt: this.now() })
        .where(eq(reCommissionLines.id, l.id));
    }
    await repo.tx
      .update(reCommissions)
      .set({
        status: 'cancelled',
        cancelledOn: this.today(),
        earned: sql`${reCommissions.earned} - ${m2(reversed)}::numeric`,
        version: sql`${reCommissions.version} + 1`,
        updatedAt: this.now(),
      })
      .where(eq(reCommissions.id, c.id));
    await this.re.audit(repo, 'transition', COMMISSION_ENTITY, c.id, {
      to: 'cancelled',
      reversed: m2(reversed),
    });
  }

  /** Pays an earned stage (`re.commission.approve`): Dr agent payable, Cr cash/bank. */
  async pay(repo: RepoContext, id: string, lineId: string, input: PayCommissionRequest) {
    const [c] = await repo.tx
      .select()
      .from(reCommissions)
      .where(
        and(
          eq(reCommissions.id, id),
          eq(reCommissions.companyId, companyOf(repo)),
          isNull(reCommissions.deletedAt),
        ),
      )
      .for('update');
    if (!c) throw new AppError('NOT_FOUND', 'Commission not found');
    await this.re.project(repo, c.projectId);
    if (c.version !== input.version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this commission; reload it');
    const [l] = await repo.tx
      .select()
      .from(reCommissionLines)
      .where(and(eq(reCommissionLines.id, lineId), eq(reCommissionLines.commissionId, c.id)))
      .for('update');
    if (!l) throw new AppError('NOT_FOUND', 'Commission stage not found');
    if (l.status !== 'earned')
      throw new AppError(
        'INVALID_STATE',
        l.status === 'paid' ? 'This stage is already paid' : 'This stage is not earned yet',
      );
    if (input.date > this.today())
      throw new AppError('VALIDATION_FAILED', 'Not in the future', {
        details: [{ path: 'date', code: 'future', message: 'Not in the future' }],
      });
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    if (!accounts.some((a) => a.id === input.accountId))
      throw new AppError('VALIDATION_FAILED', 'Choose a cash or bank account', {
        details: [{ path: 'accountId', code: 'required', message: 'Required' }],
      });
    const narration = `Commission payment, stage ${l.seq}`;
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'payment',
      postingDate: input.date,
      narration,
      partyId: c.agentId,
      sourceEntity: COMMISSION_ENTITY,
      sourceId: c.id,
      lines: [
        {
          accountId: await this.deps.accounting.mapping(repo, 're.agent_commission_payable'),
          partyId: c.agentId,
          debit: m2(l.amount),
          narration,
        },
        {
          accountId: input.accountId,
          credit: m2(l.amount),
          narration,
          chequeNo: input.chequeNo?.trim() || null,
          chequeDate: input.chequeNo ? input.date : null,
        },
      ],
    });
    await repo.tx
      .update(reCommissionLines)
      .set({
        status: 'paid',
        paidOn: input.date,
        accountId: input.accountId,
        chequeNo: input.chequeNo?.trim() || null,
        payoutVoucherId: posted.voucherId,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reCommissionLines.id, l.id));
    await repo.tx
      .update(reCommissions)
      .set({
        paid: sql`${reCommissions.paid} + ${m2(l.amount)}::numeric`,
        version: c.version + 1,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(reCommissions.id, c.id));
    await this.re.audit(repo, 'update', COMMISSION_ENTITY, c.id, {
      paid: m2(l.amount),
      stage: l.seq,
      voucher: posted.docNo,
    });
    return this.detail(repo, c.id);
  }

  async detail(repo: RepoContext, id: string): Promise<CommissionDetail> {
    const [row] = await repo.tx
      .select({
        c: reCommissions,
        agentName: coreParties.name,
        bookingNo: reBookings.docNo,
        saleNo: reSales.docNo,
        unitCode: reUnits.code,
        projectName: reProjects.name,
        ruleName: reCommissionRules.name,
      })
      .from(reCommissions)
      .innerJoin(coreParties, eq(coreParties.id, reCommissions.agentId))
      .innerJoin(reBookings, eq(reBookings.id, reCommissions.bookingId))
      .leftJoin(reSales, eq(reSales.id, reCommissions.saleId))
      .innerJoin(reUnits, eq(reUnits.id, reCommissions.unitId))
      .innerJoin(reProjects, eq(reProjects.id, reCommissions.projectId))
      .leftJoin(reCommissionRules, eq(reCommissionRules.id, reCommissions.ruleId))
      .where(
        and(
          eq(reCommissions.id, id),
          eq(reCommissions.companyId, companyOf(repo)),
          isNull(reCommissions.deletedAt),
        ),
      );
    if (!row) throw new AppError('NOT_FOUND', 'Commission not found');
    await this.re.project(repo, row.c.projectId);
    const lines = await repo.tx.execute<{
      id: string;
      seq: number;
      trigger: CommissionLine['trigger'];
      threshold_percent: string | null;
      share_percent: string;
      amount: string;
      status: CommissionLine['status'];
      earned_on: string | null;
      paid_on: string | null;
      accrual: string | null;
      payout: string | null;
    }>(
      sql`select l.id, l.seq, l.trigger, l.threshold_percent::text, l.share_percent::text, l.amount::text,
            l.status, l.earned_on::text, l.paid_on::text, a.doc_no as accrual, p.doc_no as payout
          from re_commission_lines l
          left join acc_vouchers a on a.id = l.accrual_voucher_id
          left join acc_vouchers p on p.id = l.payout_voucher_id
          where l.commission_id = ${id} and l.deleted_at is null order by l.seq`,
    );
    const c = row.c;
    const pct = (v: string | null) => (v === null ? null : new Decimal(v).toString());
    return {
      id: c.id,
      version: c.version,
      status: c.status as 'active' | 'cancelled',
      agent: { id: c.agentId, name: row.agentName },
      booking: { id: c.bookingId, docNo: row.bookingNo },
      sale: c.saleId && row.saleNo ? { id: c.saleId, docNo: row.saleNo } : null,
      unitCode: row.unitCode,
      projectName: row.projectName,
      ruleName: row.ruleName,
      basis: c.basis as CommissionBasis,
      value: new Decimal(c.value).toString(),
      baseAmount: new Decimal(c.baseAmount).toString(),
      total: m2(c.total),
      earned: m2(c.earned),
      paid: m2(c.paid),
      collectedPercent: await this.collectedPercent(repo, c.bookingId),
      lines: lines.rows.map((l) => ({
        id: l.id,
        seq: l.seq,
        trigger: l.trigger,
        thresholdPercent: pct(l.threshold_percent),
        sharePercent: new Decimal(l.share_percent).toString(),
        amount: m2(l.amount),
        status: l.status,
        earnedOn: l.earned_on,
        paidOn: l.paid_on,
        accrualDocNo: l.accrual,
        payoutDocNo: l.payout,
      })),
    };
  }
}
