// Land unit sales to members (08-MODULES/group-housing.md §3, §14; P5b-04) — the company's own
// books. One step: available units of a land → the member (existing or just registered) → the
// price → confirmed (units `sold`, one voucher: Dr land unit receivable / Cr land unit sales,
// and the land cost matched to the sale Dr cost of land sold / Cr land inventory on the land's
// cost centre). Payments are receipts (own number series, EN/BN print) posting Dr cash/bank /
// Cr land unit receivable. A sale with payments can't be cancelled: cancel the payments first;
// cancelling reverses the voucher and puts the units back on sale.
import { AppError, Decimal, toBusinessDate } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';

import { landCostFor, unitSalePrice } from './rules.js';
import { ghGroups, ghLands, ghUnitSalePayments, ghUnitSales, ghUnitSaleUnits } from './schema.js';
import type { GroupHousingService, NumberIssuer, PartyPort } from './service.js';

export const UNIT_SALE_ENTITY = 'group_housing.unit_sale';
export const UNIT_SALE_PAYMENT_ENTITY = 'group_housing.unit_sale_payment';
export const UNIT_SALE_DOC_TYPE = 'gh.unit_sale';
export const UNIT_SALE_RECEIPT_DOC_TYPE = 'gh.unit_sale_receipt';

/** Company-book posting accounts (manifest `accountMappings`, company template). */
export const LAND_MAPPINGS = {
  receivable: 'gh.land_receivable',
  sales: 'gh.land_sales',
  cost: 'gh.land_cost',
  inventory: 'gh.land_inventory',
} as const;

interface DraftLine {
  accountId: string;
  partyId?: string | null;
  costCenterId?: string | null;
  debit?: string | null;
  credit?: string | null;
  narration?: string | null;
  chequeNo?: string | null;
  chequeDate?: string | null;
}

/** accounting's public service (structural, AGENTS §3 rule 14). */
export interface AccountingPort {
  post(
    repo: RepoContext,
    draft: {
      voucherType: 'journal' | 'receipt';
      postingDate: string;
      narration?: string | null;
      partyId?: string | null;
      sourceEntity?: string | null;
      sourceId?: string | null;
      lines: DraftLine[];
    },
  ): Promise<{ voucherId: string; docNo: string }>;
  reverse(
    repo: RepoContext,
    voucherId: string,
    reason: string,
  ): Promise<{ reversalId: string; docNo: string }>;
  mapping(repo: RepoContext, key: string): Promise<string>;
  cashBankAccounts(repo: RepoContext): Promise<{ id: string; code: string; name: string }[]>;
}

export interface UnitSaleDeps {
  accounting: AccountingPort;
  numbering: NumberIssuer;
  parties: PartyPort;
  now?: () => Date;
}

// Read-only columns of accounting's tables shown on the sale (voucher numbers, account names).
const accVouchers = pgTable('acc_vouchers', { id: uuid('id'), docNo: text('doc_no') });
const accAccounts = pgTable('acc_accounts', {
  id: uuid('id'),
  code: text('code'),
  name: text('name'),
});

const rule = (code: string, message: string, path?: string) =>
  new AppError('BUSINESS_RULE', message, {
    rule: code,
    ...(path ? { details: [{ path, code, message }] } : {}),
  });
const invalid = (path: string, message: string, code = 'invalid') =>
  new AppError('VALIDATION_FAILED', message, { details: [{ path, code, message }] });
const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);

function companyOf(repo: RepoContext): string {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  return repo.companyId;
}

export class UnitSaleService {
  private readonly now: () => Date;

  constructor(
    private readonly gh: GroupHousingService,
    private readonly deps: UnitSaleDeps,
  ) {
    this.now = deps.now ?? (() => new Date());
  }

  private today() {
    return toBusinessDate(this.now().getTime(), 'Asia/Dhaka');
  }

  /** Lands with units on sale and the cash/bank accounts (the sale screen's choices). */
  async options(repo: RepoContext) {
    const lands = await repo.tx
      .select()
      .from(ghLands)
      .where(
        and(
          eq(ghLands.companyId, companyOf(repo)),
          inArray(ghLands.status, ['selling', 'acquiring']),
          sql`${ghLands.companyUnits} > 0`,
          isNull(ghLands.deletedAt),
        ),
      )
      .orderBy(asc(ghLands.docNo));
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    return {
      lands: lands.map((l) => this.gh.landSummary(l)),
      accounts: accounts.map((a) => ({ id: a.id, code: a.code, name: a.name })),
    };
  }

  /** The land's cost centre (code = land code), created on its first sale. */
  private async landCostCenter(repo: RepoContext, landId: string) {
    const land = await this.gh.land(repo, landId);
    if (land.costCenterId) return land.costCenterId;
    const id = await this.deps.parties.ensureCostCenter(repo, {
      code: land.docNo,
      name: land.name,
      nameBn: land.nameBn,
      ccType: 'other',
    });
    await repo.tx.update(ghLands).set({ costCenterId: id }).where(eq(ghLands.id, landId));
    return id;
  }

  private async sale(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(ghUnitSales)
      .where(
        and(
          eq(ghUnitSales.id, id),
          eq(ghUnitSales.companyId, companyOf(repo)),
          isNull(ghUnitSales.deletedAt),
        ),
      );
    const [row] = lock ? await q.for('update') : await q;
    if (!row) throw new AppError('NOT_FOUND', 'Unit sale not found');
    return row;
  }

  private checkVersion(row: { version: number }, version: number) {
    if (row.version !== version)
      throw new AppError('VERSION_CONFLICT', 'Someone else changed this sale. Reload it.');
  }

  private async bump(repo: RepoContext, id: string, set: Partial<typeof ghUnitSales.$inferInsert>) {
    await repo.tx
      .update(ghUnitSales)
      .set({
        ...set,
        version: sql`${ghUnitSales.version} + 1`,
        updatedAt: this.now(),
        updatedBy: repo.userId,
      })
      .where(eq(ghUnitSales.id, id));
  }

  /** One step: sells the units to the member and posts the sale (`gh.unit_sale.create`). */
  async create(
    repo: RepoContext,
    input: {
      landId: string;
      unitIds: string[];
      memberId: string;
      saleDate: string;
      unitPrice?: string | null | undefined;
      groupId?: string | null | undefined;
      notes?: string | null | undefined;
    },
  ) {
    if (input.saleDate > this.today()) throw invalid('saleDate', 'Not in the future', 'future');
    const land = await this.gh.land(repo, input.landId, true);
    const member = await this.gh.member(repo, input.memberId);
    const unitPrice = input.unitPrice ?? land.unitPrice;
    if (unitPrice === null || unitPrice === undefined)
      throw invalid('unitPrice', 'Enter the price per unit (the land has none)', 'required');
    const units = [...new Set(input.unitIds)];
    let group: { id: string; code: string; name: string } | null = null;
    if (input.groupId) {
      const g = await this.gh.group(repo, input.groupId);
      if (g.landId !== land.id)
        throw rule('group_other_land', `${g.name} is a Group of another land`, 'groupId');
      group = { id: g.id, code: g.code, name: g.name };
    }
    const price = unitSalePrice(unitPrice, units.length);
    const landCost = landCostFor({
      totalCost: m2(
        new Decimal(land.purchaseCost ?? 0)
          .plus(land.registrationCost ?? 0)
          .plus(land.otherCosts ?? 0),
      ),
      allocated: land.costAllocated,
      companyUnits: land.companyUnits,
      soldBefore: land.unitsSold,
      units: units.length,
    });
    const id = newId();
    // Units → sold first: a unit someone else sold or reserved fails here (one wins).
    await this.gh.sell(repo, { unitIds: units, memberId: member.id, saleId: id });
    const codes = await repo.tx
      .select({ id: sql<string>`id`, code: sql<string>`code`, landId: sql<string>`land_id` })
      .from(sql`gh_land_units`)
      .where(
        sql`id in (${sql.join(
          units.map((u) => sql`${u}::uuid`),
          sql`, `,
        )})`,
      );
    if (codes.some((c) => c.landId !== land.id))
      throw rule('units_other_land', 'Choose units of this land only', 'unitIds');
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: UNIT_SALE_DOC_TYPE,
        date: input.saleDate,
      })
    ).number;
    const costCenterId = await this.landCostCenter(repo, land.id);
    const narration = `Land unit sale ${docNo} · ${land.docNo} · ${member.memberNo} ${member.name}`;
    const lines: DraftLine[] = [];
    if (new Decimal(price).gt(0))
      lines.push(
        {
          accountId: await this.deps.accounting.mapping(repo, LAND_MAPPINGS.receivable),
          partyId: member.partyId,
          debit: price,
          narration,
        },
        {
          accountId: await this.deps.accounting.mapping(repo, LAND_MAPPINGS.sales),
          costCenterId,
          credit: price,
          narration,
        },
      );
    if (new Decimal(landCost).gt(0))
      lines.push(
        {
          accountId: await this.deps.accounting.mapping(repo, LAND_MAPPINGS.cost),
          costCenterId,
          debit: landCost,
          narration,
        },
        {
          accountId: await this.deps.accounting.mapping(repo, LAND_MAPPINGS.inventory),
          costCenterId,
          credit: landCost,
          narration,
        },
      );
    const posted = lines.length
      ? await this.deps.accounting.post(repo, {
          voucherType: 'journal',
          postingDate: input.saleDate,
          narration,
          partyId: member.partyId,
          sourceEntity: UNIT_SALE_ENTITY,
          sourceId: id,
          lines,
        })
      : null;
    const stamp = this.gh.stamp(repo);
    await repo.tx.insert(ghUnitSales).values({
      id,
      ...stamp,
      docNo,
      saleDate: input.saleDate,
      landId: land.id,
      memberId: member.id,
      partyId: member.partyId,
      groupId: group?.id ?? null,
      unitsCount: units.length,
      unitPrice: m2(unitPrice),
      price,
      landCost,
      status: 'confirmed',
      voucherId: posted?.voucherId ?? null,
      notes: input.notes?.trim() || null,
    });
    await repo.tx
      .insert(ghUnitSaleUnits)
      .values(
        codes.map((c) => ({ id: newId(), ...stamp, saleId: id, landUnitId: c.id, code: c.code })),
      );
    await repo.tx
      .update(ghLands)
      .set({ costAllocated: sql`${ghLands.costAllocated} + ${landCost}::numeric` })
      .where(eq(ghLands.id, land.id));
    // Entry into the Group in the same step (the member now holds units on its land).
    if (group) {
      const inGroup = await repo.tx.execute<{ n: number }>(
        sql`select 1 as n from gh_group_members where group_id = ${group.id} and member_id = ${member.id} and left_on is null and deleted_at is null`,
      );
      if (!inGroup.rows.length) await this.gh.addGroupMember(repo, group.id, member.id);
    }
    await this.gh.audit(repo, 'create', UNIT_SALE_ENTITY, id, {
      docNo,
      land: land.docNo,
      member: member.memberNo,
      units: codes.map((c) => c.code),
      price,
      landCost,
      voucher: posted?.docNo ?? null,
    });
    return this.detail(repo, id);
  }

  async detail(repo: RepoContext, id: string) {
    const s = await this.sale(repo, id);
    const land = await this.gh.land(repo, s.landId);
    const member = await this.gh.member(repo, s.memberId);
    const [group] = s.groupId
      ? await repo.tx
          .select({ id: ghGroups.id, code: ghGroups.code, name: ghGroups.name })
          .from(ghGroups)
          .where(eq(ghGroups.id, s.groupId))
      : [];
    const units = await repo.tx
      .select({ id: ghUnitSaleUnits.landUnitId, code: ghUnitSaleUnits.code })
      .from(ghUnitSaleUnits)
      .where(and(eq(ghUnitSaleUnits.saleId, id), isNull(ghUnitSaleUnits.deletedAt)))
      .orderBy(asc(ghUnitSaleUnits.code));
    const payments = await repo.tx
      .select({
        p: ghUnitSalePayments,
        accountCode: accAccounts.code,
        accountName: accAccounts.name,
        voucherNo: accVouchers.docNo,
      })
      .from(ghUnitSalePayments)
      .leftJoin(accAccounts, eq(accAccounts.id, ghUnitSalePayments.accountId))
      .leftJoin(accVouchers, eq(accVouchers.id, ghUnitSalePayments.voucherId))
      .where(and(eq(ghUnitSalePayments.saleId, id), isNull(ghUnitSalePayments.deletedAt)))
      .orderBy(desc(ghUnitSalePayments.paymentDate), desc(ghUnitSalePayments.createdAt));
    const [voucher] = s.voucherId
      ? await repo.tx
          .select({ id: accVouchers.id, docNo: accVouchers.docNo })
          .from(accVouchers)
          .where(eq(accVouchers.id, s.voucherId))
      : [];
    return {
      id: s.id,
      docNo: s.docNo,
      version: s.version,
      saleDate: s.saleDate,
      status: s.status as 'confirmed' | 'cancelled',
      land: { id: land.id, docNo: land.docNo, name: land.name },
      member: { id: member.id, memberNo: member.memberNo, name: member.name, phone: member.phone },
      group: group ?? null,
      units,
      unitPrice: s.unitPrice,
      price: s.price,
      landCost: s.landCost,
      collected: s.collected,
      due: m2(new Decimal(s.status === 'cancelled' ? 0 : s.price).minus(s.collected)),
      voucher: voucher?.id && voucher.docNo ? { id: voucher.id, docNo: voucher.docNo } : null,
      cancelledOn: s.cancelledOn,
      cancelReason: s.cancelReason,
      notes: s.notes,
      payments: payments.map(({ p, accountCode, accountName, voucherNo }) => ({
        id: p.id,
        docNo: p.docNo,
        paymentDate: p.paymentDate,
        amount: p.amount,
        mode: p.mode as 'cash',
        account:
          accountCode && accountName
            ? { id: p.accountId, code: accountCode, name: accountName }
            : null,
        chequeNo: p.chequeNo,
        chequeDate: p.chequeDate,
        bankName: p.bankName,
        referenceNo: p.referenceNo,
        remarks: p.remarks,
        status: p.status as 'received' | 'cancelled',
        cancelledOn: p.cancelledOn,
        cancelReason: p.cancelReason,
        voucher: p.voucherId && voucherNo ? { id: p.voucherId, docNo: voucherNo } : null,
      })),
    };
  }

  /** A payment on the sale (`gh.unit_sale.collect`): never more than is due. */
  async receive(
    repo: RepoContext,
    id: string,
    input: {
      date: string;
      amount: string;
      mode: 'cash' | 'cheque' | 'pay_order' | 'bank_transfer' | 'mobile_banking';
      accountId: string;
      chequeNo?: string | null | undefined;
      chequeDate?: string | null | undefined;
      bankName?: string | null | undefined;
      referenceNo?: string | null | undefined;
      remarks?: string | null | undefined;
      version: number;
    },
  ) {
    const s = await this.sale(repo, id, true);
    this.checkVersion(s, input.version);
    if (s.status !== 'confirmed') throw rule('sale_cancelled', `Sale ${s.docNo} is cancelled`);
    const amount = m2(input.amount);
    if (new Decimal(amount).lte(0)) throw invalid('amount', 'More than zero', 'too_small');
    if (input.date > this.today()) throw invalid('date', 'Not in the future', 'future');
    if (input.date < s.saleDate) throw invalid('date', 'Not before the sale date', 'before_sale');
    const due = new Decimal(s.price).minus(s.collected);
    if (new Decimal(amount).gt(due))
      throw invalid('amount', `More than is due (${m2(due)})`, 'more_than_due');
    const accounts = await this.deps.accounting.cashBankAccounts(repo);
    if (!accounts.some((a) => a.id === input.accountId))
      throw invalid('accountId', 'Choose a cash or bank account', 'required');
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: UNIT_SALE_RECEIPT_DOC_TYPE,
        date: input.date,
      })
    ).number;
    const member = await this.gh.member(repo, s.memberId);
    const paymentId = newId();
    const narration = `Land unit receipt ${docNo} · ${s.docNo} · ${member.memberNo} ${member.name}`;
    const cheque = input.mode === 'cheque' || input.mode === 'pay_order';
    const posted = await this.deps.accounting.post(repo, {
      voucherType: 'receipt',
      postingDate: input.date,
      narration,
      partyId: s.partyId,
      sourceEntity: UNIT_SALE_PAYMENT_ENTITY,
      sourceId: paymentId,
      lines: [
        {
          accountId: input.accountId,
          debit: amount,
          narration,
          ...(cheque
            ? {
                chequeNo: input.chequeNo?.trim() || null,
                chequeDate: input.chequeDate ?? input.date,
              }
            : {}),
        },
        {
          accountId: await this.deps.accounting.mapping(repo, LAND_MAPPINGS.receivable),
          partyId: s.partyId,
          credit: amount,
          narration,
        },
      ],
    });
    await repo.tx.insert(ghUnitSalePayments).values({
      id: paymentId,
      ...this.gh.stamp(repo),
      docNo,
      saleId: s.id,
      memberId: s.memberId,
      partyId: s.partyId,
      landId: s.landId,
      paymentDate: input.date,
      amount,
      mode: input.mode,
      accountId: input.accountId,
      chequeNo: cheque ? input.chequeNo?.trim() || null : null,
      chequeDate: cheque ? (input.chequeDate ?? input.date) : null,
      bankName: input.bankName?.trim() || null,
      referenceNo: input.referenceNo?.trim() || null,
      remarks: input.remarks?.trim() || null,
      voucherId: posted.voucherId,
    });
    await this.bump(repo, s.id, { collected: m2(new Decimal(s.collected).plus(amount)) });
    await this.gh.audit(repo, 'create', UNIT_SALE_PAYMENT_ENTITY, paymentId, {
      docNo,
      sale: s.docNo,
      amount,
      mode: input.mode,
      voucher: posted.docNo,
    });
    return this.detail(repo, s.id);
  }

  /** Cancels a payment (`gh.unit_sale.cancel`): its voucher is reversed. */
  async cancelPayment(
    repo: RepoContext,
    id: string,
    paymentId: string,
    input: { reason: string; version: number },
  ) {
    const s = await this.sale(repo, id, true);
    this.checkVersion(s, input.version);
    const [p] = await repo.tx
      .select()
      .from(ghUnitSalePayments)
      .where(and(eq(ghUnitSalePayments.id, paymentId), eq(ghUnitSalePayments.saleId, id)))
      .for('update');
    if (!p) throw new AppError('NOT_FOUND', 'Payment not found');
    if (p.status !== 'received')
      throw rule('payment_cancelled', 'This payment is already cancelled');
    if (p.voucherId) await this.deps.accounting.reverse(repo, p.voucherId, input.reason);
    await repo.tx
      .update(ghUnitSalePayments)
      .set({
        status: 'cancelled',
        cancelledOn: this.today(),
        cancelReason: input.reason,
        updatedAt: this.now(),
        updatedBy: repo.userId,
        version: sql`${ghUnitSalePayments.version} + 1`,
      })
      .where(eq(ghUnitSalePayments.id, p.id));
    await this.bump(repo, s.id, { collected: m2(new Decimal(s.collected).minus(p.amount)) });
    await this.gh.audit(repo, 'update', UNIT_SALE_PAYMENT_ENTITY, p.id, {
      cancelled: p.docNo,
      reason: input.reason,
    });
    return this.detail(repo, s.id);
  }

  /** Cancels the sale (`gh.unit_sale.cancel`): no payments left; units back on sale. */
  async cancel(repo: RepoContext, id: string, input: { reason: string; version: number }) {
    const s = await this.sale(repo, id, true);
    this.checkVersion(s, input.version);
    if (s.status !== 'confirmed')
      throw rule('sale_cancelled', `Sale ${s.docNo} is already cancelled`);
    if (new Decimal(s.collected).gt(0))
      throw rule('sale_has_payments', 'Cancel the payments of this sale first (or refund them)');
    const land = await this.gh.land(repo, s.landId, true);
    if (land.status === 'in_project' || land.status === 'closed')
      throw rule('land_locked', `${land.name} is in a project: use replacement instead`);
    if (s.voucherId) await this.deps.accounting.reverse(repo, s.voucherId, input.reason);
    await this.gh.unsell(repo, s.id);
    await repo.tx
      .update(ghLands)
      .set({ costAllocated: sql`greatest(${ghLands.costAllocated} - ${s.landCost}::numeric, 0)` })
      .where(eq(ghLands.id, s.landId));
    await this.bump(repo, s.id, {
      status: 'cancelled',
      cancelledOn: this.today(),
      cancelReason: input.reason,
    });
    await this.gh.audit(repo, 'update', UNIT_SALE_ENTITY, s.id, {
      cancelled: s.docNo,
      reason: input.reason,
    });
    return this.detail(repo, s.id);
  }
}
