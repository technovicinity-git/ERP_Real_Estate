// BD compliance service (P8-01, P8-03):
//   - rates: the standard VAT, property VAT and VDS / TDS rates loaded on request (missing codes
//     only); rates, slabs and suppliers' tax profiles checked on save;
//   - property VAT for real estate (port): the rate of a unit sale by kind, size, district and
//     date when the company charges it (`bd_compliance.property_vat` = added);
//   - the withholding provider for purchase (port): VDS / TDS % of a bill line from the
//     supplier's profile or the defaults, stepped by the bill's amount; what a posted bill or
//     running bill withheld is recorded in the register in the same transaction, and withdrawn
//     when it is cancelled (refused once deposited or certified);
//   - challans (tax deposits): filled with the open deductions of a kind and period, posted
//     Dr VDS / TDS payable per supplier / Cr cash or bank, cancelled with the voucher reversed;
//   - certificates to a supplier for a period: issued, cancelled, printed.
import { Decimal } from '@nexus/contracts';
import { newId, type RepoContext } from '@nexus/db';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';

import {
  audit,
  BD_MAPPINGS,
  BD_SETTINGS,
  type BdDeps,
  companyOf,
  dateOf,
  ENTITIES,
  fieldError,
  money,
  notFound,
  numText,
  type PropertyVatMode,
  rule,
  stamp,
  str,
  touched,
  type TransitionHookContext,
  type WithholdingKind,
} from './common.js';
import {
  checkSlabs,
  depositJournal,
  inPeriod,
  pickPropertyVat,
  pickWithholding,
  propertyKindOf,
} from './rules.js';
import {
  bdCertificateLines,
  bdCertificates,
  bdPartyTaxProfiles,
  bdTaxDepositLines,
  bdTaxDeposits,
  bdVatRates,
  bdWithholdingRates,
  bdWithholdings,
  bdWithholdingSlabs,
} from './schema.js';
import { STANDARD_VAT_RATES, STANDARD_WITHHOLDING_RATES } from './standard.js';

type Deposit = typeof bdTaxDeposits.$inferSelect;
type Certificate = typeof bdCertificates.$inferSelect;
type Withholding = typeof bdWithholdings.$inferSelect;

/** What purchase reports when a bill (or a contractor's running bill) is posted. */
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

/** The structural shape of purchase's `WithholdingProvider` this module plugs in. */
export interface WithholdingRatesInput {
  supplier: { id: string; partyType: string; tin: string | null; bin: string | null };
  item: { id: string; code: string; itemType: string };
  settings: Record<string, unknown>;
  amount?: string | null;
  date?: string | null;
}

export class BdService {
  private readonly now: () => Date;

  constructor(private readonly deps: BdDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  today() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(this.now());
  }

  private async settings(repo: RepoContext) {
    return (await this.deps.settings?.(repo.tenantId)) ?? {};
  }

  async propertyVatMode(repo: RepoContext): Promise<PropertyVatMode> {
    const v = (await this.settings(repo))[BD_SETTINGS.propertyVat];
    return v === 'none' ? 'none' : 'added';
  }

  // ---------------------------------------------------------------- rates

  /** Adds the standard rates whose codes the company doesn't have yet. */
  async loadStandard(repo: RepoContext) {
    const companyId = companyOf(repo);
    const haveVat = new Set(
      (
        await repo.tx
          .select({ code: bdVatRates.code })
          .from(bdVatRates)
          .where(and(eq(bdVatRates.companyId, companyId), isNull(bdVatRates.deletedAt)))
      ).map((r) => r.code.toLowerCase()),
    );
    const vat: string[] = [];
    for (const r of STANDARD_VAT_RATES) {
      if (haveVat.has(r.code.toLowerCase())) continue;
      await repo.tx.insert(bdVatRates).values({
        ...stamp(repo),
        id: newId(),
        code: r.code,
        name: r.name,
        nameBn: r.nameBn,
        kind: r.kind,
        rate: r.rate,
        propertyKind: r.propertyKind ?? null,
        areaFrom: r.areaFrom ?? null,
        areaTo: r.areaTo ?? null,
      });
      vat.push(r.code);
    }
    const haveWh = new Set(
      (
        await repo.tx
          .select({ kind: bdWithholdingRates.kind, code: bdWithholdingRates.code })
          .from(bdWithholdingRates)
          .where(
            and(eq(bdWithholdingRates.companyId, companyId), isNull(bdWithholdingRates.deletedAt)),
          )
      ).map((r) => `${r.kind}:${r.code.toLowerCase()}`),
    );
    const defaults = new Set(
      (
        await repo.tx
          .select({ kind: bdWithholdingRates.kind, appliesTo: bdWithholdingRates.appliesTo })
          .from(bdWithholdingRates)
          .where(
            and(
              eq(bdWithholdingRates.companyId, companyId),
              eq(bdWithholdingRates.isDefault, true),
              isNull(bdWithholdingRates.deletedAt),
            ),
          )
      ).map((r) => `${r.kind}:${r.appliesTo}`),
    );
    const withholding: string[] = [];
    for (const r of STANDARD_WITHHOLDING_RATES) {
      if (haveWh.has(`${r.kind}:${r.code.toLowerCase()}`)) continue;
      const id = newId();
      // A default is only added where the company has none of its own for that kind and use.
      const isDefault = !!r.isDefault && !defaults.has(`${r.kind}:${r.appliesTo}`);
      await repo.tx.insert(bdWithholdingRates).values({
        ...stamp(repo),
        id,
        kind: r.kind,
        code: r.code,
        name: r.name,
        nameBn: r.nameBn,
        appliesTo: r.appliesTo,
        isDefault,
        rate: r.rate,
        rateNoTin: r.rateNoTin ?? null,
        slabCount: r.slabs?.length ?? 0,
      });
      if (r.slabs?.length)
        await repo.tx.insert(bdWithholdingSlabs).values(
          r.slabs.map((s) => ({
            ...stamp(repo),
            id: newId(),
            rateId: id,
            amountFrom: s.from,
            amountTo: s.to,
            rate: s.rate,
          })),
        );
      withholding.push(`${r.kind.toUpperCase()} ${r.code}`);
    }
    await audit(repo, 'create', ENTITIES.vatRate, companyId, {
      loadedStandard: { vat, withholding },
    });
    return { vat, withholding };
  }

  /** The tax setup page: rate counts, the property VAT mode, what is withheld and not deposited. */
  async overview(repo: RepoContext) {
    const companyId = companyOf(repo);
    const [counts] = await repo.tx
      .execute<{ vat: number; property: number; withholding: number; profiles: number }>(
        sql`select
          (select count(*)::int from bd_vat_rates where company_id = ${companyId} and deleted_at is null and kind <> 'property') as vat,
          (select count(*)::int from bd_vat_rates where company_id = ${companyId} and deleted_at is null and kind = 'property') as property,
          (select count(*)::int from bd_withholding_rates where company_id = ${companyId} and deleted_at is null) as withholding,
          (select count(*)::int from bd_party_tax_profiles where company_id = ${companyId} and deleted_at is null) as profiles`,
      )
      .then((r) => r.rows);
    const open = await repo.tx
      .select({
        kind: bdWithholdings.kind,
        count: sql<number>`count(*)::int`,
        amount: sql<string>`coalesce(sum(${bdWithholdings.amount}), 0)::text`,
        oldest: sql<string | null>`min(${bdWithholdings.sourceDate})::text`,
      })
      .from(bdWithholdings)
      .where(
        and(
          eq(bdWithholdings.companyId, companyId),
          eq(bdWithholdings.status, 'open'),
          isNull(bdWithholdings.deletedAt),
        ),
      )
      .groupBy(bdWithholdings.kind);
    const of = (kind: WithholdingKind) => {
      const r = open.find((o) => o.kind === kind);
      return { count: r?.count ?? 0, amount: money(r?.amount ?? '0'), oldest: r?.oldest ?? null };
    };
    return {
      vatRates: counts?.vat ?? 0,
      propertyRates: counts?.property ?? 0,
      withholdingRates: counts?.withholding ?? 0,
      profiles: counts?.profiles ?? 0,
      propertyVat: await this.propertyVatMode(repo),
      open: { vds: of('vds'), tds: of('tds') },
    };
  }

  /** A VAT rate: property fields only on property rates; a code once. */
  async checkVatRate(
    repo: RepoContext,
    v: { id: string | null; code: string | null; kind: string | null; propertyKind: string | null },
  ) {
    if (v.kind === 'property' && !v.propertyKind)
      throw fieldError('property_kind', 'property_kind_required', 'Say what kind of property');
    if (v.kind && v.kind !== 'property' && v.propertyKind)
      throw fieldError(
        'property_kind',
        'property_kind_not_used',
        'Only property rates are for a kind of property',
      );
    if (v.code) {
      const [dup] = await repo.tx
        .select({ id: bdVatRates.id })
        .from(bdVatRates)
        .where(
          and(
            eq(bdVatRates.companyId, companyOf(repo)),
            sql`lower(${bdVatRates.code}) = lower(${v.code})`,
            isNull(bdVatRates.deletedAt),
            ...(v.id ? [ne(bdVatRates.id, v.id)] : []),
          ),
        );
      if (dup) throw fieldError('code', 'duplicate_code', `Code ${v.code} is already used`);
    }
  }

  /** A VDS / TDS rate: a code once per kind; one default per kind and use; slabs in order. */
  async checkWithholdingRate(
    repo: RepoContext,
    v: {
      id: string | null;
      kind: string | null;
      code: string | null;
      appliesTo: string | null;
      isDefault: boolean;
      active: boolean;
    },
    slabs: readonly Record<string, unknown>[] | undefined,
  ) {
    const companyId = companyOf(repo);
    if (v.code && v.kind) {
      const [dup] = await repo.tx
        .select({ id: bdWithholdingRates.id })
        .from(bdWithholdingRates)
        .where(
          and(
            eq(bdWithholdingRates.companyId, companyId),
            eq(bdWithholdingRates.kind, v.kind),
            sql`lower(${bdWithholdingRates.code}) = lower(${v.code})`,
            isNull(bdWithholdingRates.deletedAt),
            ...(v.id ? [ne(bdWithholdingRates.id, v.id)] : []),
          ),
        );
      if (dup) throw fieldError('code', 'duplicate_code', `Code ${v.code} is already used`);
    }
    if (v.isDefault && v.active && v.kind) {
      const uses =
        v.appliesTo === 'both' ? ['goods', 'services', 'both'] : [v.appliesTo ?? 'both', 'both'];
      const [other] = await repo.tx
        .select({ code: bdWithholdingRates.code })
        .from(bdWithholdingRates)
        .where(
          and(
            eq(bdWithholdingRates.companyId, companyId),
            eq(bdWithholdingRates.kind, v.kind),
            eq(bdWithholdingRates.isDefault, true),
            eq(bdWithholdingRates.active, true),
            inArray(bdWithholdingRates.appliesTo, uses),
            isNull(bdWithholdingRates.deletedAt),
            ...(v.id ? [ne(bdWithholdingRates.id, v.id)] : []),
          ),
        );
      if (other)
        throw fieldError(
          'is_default',
          'default_taken',
          `${other.code} is already the default for these bills`,
        );
    }
    if (slabs) {
      const issues = checkSlabs(
        slabs.map((s) => ({
          amountFrom: numText(s['amount_from']) ?? '0',
          amountTo: numText(s['amount_to']),
          rate: numText(s['rate']) ?? '0',
        })),
      );
      if (issues.length)
        throw fieldError(
          `slabs[${issues[0]!.index}].amount_to`,
          issues[0]!.code,
          issues[0]!.message,
        );
    }
  }

  /** The number of steps kept on the rate (list column). */
  async refreshSlabCount(repo: RepoContext, rateId: string) {
    const [n] = await repo.tx
      .select({ n: sql<number>`count(*)::int` })
      .from(bdWithholdingSlabs)
      .where(and(eq(bdWithholdingSlabs.rateId, rateId), isNull(bdWithholdingSlabs.deletedAt)));
    await repo.tx
      .update(bdWithholdingRates)
      .set({ slabCount: n?.n ?? 0 })
      .where(eq(bdWithholdingRates.id, rateId));
  }

  /** A supplier's profile: once per supplier; the VDS rate is a VDS rate, the TDS rate a TDS one. */
  async checkProfile(
    repo: RepoContext,
    v: {
      id: string | null;
      partyId: string | null;
      vdsRateId: string | null;
      tdsRateId: string | null;
    },
  ) {
    if (v.partyId) {
      const party = await this.deps.parties.party(repo, v.partyId);
      if (!party) throw fieldError('party_id', 'party_not_found', 'Choose a supplier');
      const [dup] = await repo.tx
        .select({ id: bdPartyTaxProfiles.id })
        .from(bdPartyTaxProfiles)
        .where(
          and(
            eq(bdPartyTaxProfiles.companyId, companyOf(repo)),
            eq(bdPartyTaxProfiles.partyId, v.partyId),
            isNull(bdPartyTaxProfiles.deletedAt),
            ...(v.id ? [ne(bdPartyTaxProfiles.id, v.id)] : []),
          ),
        );
      if (dup)
        throw fieldError('party_id', 'profile_exists', `${party.name} already has a tax profile`);
    }
    for (const [field, id, kind] of [
      ['vds_rate_id', v.vdsRateId, 'vds'],
      ['tds_rate_id', v.tdsRateId, 'tds'],
    ] as const) {
      if (!id) continue;
      const [r] = await repo.tx
        .select({ kind: bdWithholdingRates.kind })
        .from(bdWithholdingRates)
        .where(and(eq(bdWithholdingRates.id, id), isNull(bdWithholdingRates.deletedAt)));
      if (r?.kind !== kind)
        throw fieldError(field, 'wrong_rate_kind', `Choose a ${kind.toUpperCase()} rate`);
    }
  }

  // ---------------------------------------------------------------- property VAT (real estate)

  /**
   * The VAT a unit sale carries on top of its price (`added`), or null: the company doesn't
   * charge it, the unit's kind has no property VAT, or no rate fits.
   */
  async propertyVat(
    repo: RepoContext,
    input: { unitType: string; sizeSft: string | null; district: string | null; date: string },
  ): Promise<{ code: string; pct: string } | null> {
    if ((await this.propertyVatMode(repo)) === 'none') return null;
    const kind = propertyKindOf(input.unitType);
    if (!kind) return null;
    const rates = await repo.tx
      .select()
      .from(bdVatRates)
      .where(
        and(
          eq(bdVatRates.companyId, companyOf(repo)),
          eq(bdVatRates.kind, 'property'),
          isNull(bdVatRates.deletedAt),
        ),
      );
    const hit = pickPropertyVat(rates, {
      kind,
      areaSft: input.sizeSft,
      district: input.district,
      date: input.date,
    });
    return hit && new Decimal(hit.rate).gt(0) ? { code: hit.code, pct: hit.rate } : null;
  }

  // ---------------------------------------------------------------- withholding (purchase)

  /**
   * VDS / TDS % of a bill line. A kind without a rate here keeps `fallback`'s (purchase's
   * settings by goods / services).
   */
  async withholdingRates(
    repo: RepoContext,
    input: WithholdingRatesInput,
    fallback: (input: WithholdingRatesInput) => Promise<{ vdsPct: string; tdsPct: string }>,
  ) {
    const companyId = companyOf(repo);
    const date = input.date ?? this.today();
    const [profile] = await repo.tx
      .select()
      .from(bdPartyTaxProfiles)
      .where(
        and(
          eq(bdPartyTaxProfiles.companyId, companyId),
          eq(bdPartyTaxProfiles.partyId, input.supplier.id),
          isNull(bdPartyTaxProfiles.deletedAt),
        ),
      );
    const rates = await repo.tx
      .select()
      .from(bdWithholdingRates)
      .where(
        and(eq(bdWithholdingRates.companyId, companyId), isNull(bdWithholdingRates.deletedAt)),
      );
    const slabs = rates.length
      ? await repo.tx
          .select()
          .from(bdWithholdingSlabs)
          .where(
            and(
              inArray(
                bdWithholdingSlabs.rateId,
                rates.map((r) => r.id),
              ),
              isNull(bdWithholdingSlabs.deletedAt),
            ),
          )
          .orderBy(asc(bdWithholdingSlabs.amountFrom))
      : [];
    const supplies = input.item.itemType === 'service' ? 'services' : 'goods';
    const pick = (kind: WithholdingKind) =>
      pickWithholding(rates, slabs, {
        kind,
        profileRateId: (kind === 'vds' ? profile?.vdsRateId : profile?.tdsRateId) ?? null,
        exempt: (kind === 'vds' ? profile?.vdsExempt : profile?.tdsExempt) ?? false,
        supplies,
        amount: input.amount ?? null,
        hasTin: !!input.supplier.tin?.trim(),
        date,
      });
    const vds = pick('vds');
    const tds = pick('tds');
    const base = vds && tds ? null : await fallback(input);
    return { vdsPct: vds?.pct ?? base!.vdsPct, tdsPct: tds?.pct ?? base!.tdsPct };
  }

  /** A posted bill's deductions into the register (one row per kind withheld). */
  async recordWithheld(repo: RepoContext, doc: WithheldDocument) {
    for (const kind of ['vds', 'tds'] as const) {
      const amount = new Decimal(doc[kind]);
      if (amount.lte(0)) continue;
      const base = new Decimal(doc.base);
      await repo.tx.insert(bdWithholdings).values({
        ...stamp(repo),
        id: newId(),
        kind,
        partyId: doc.partyId,
        sourceEntity: doc.sourceEntity,
        sourceId: doc.sourceId,
        sourceDocNo: doc.docNo,
        sourceDate: doc.date,
        baseAmount: money(base),
        rate: base.gt(0) ? amount.div(base).times(100).toDecimalPlaces(4).toFixed(4) : null,
        amount: money(amount),
      });
    }
  }

  /**
   * A cancelled document's deductions leave the register — refused once deposited by a challan
   * or on a certificate (cancel that first).
   */
  async withdrawWithheld(repo: RepoContext, source: { entity: string; id: string }) {
    const rows = await repo.tx
      .select()
      .from(bdWithholdings)
      .where(
        and(
          eq(bdWithholdings.sourceEntity, source.entity),
          eq(bdWithholdings.sourceId, source.id),
          ne(bdWithholdings.status, 'cancelled'),
          isNull(bdWithholdings.deletedAt),
        ),
      )
      .for('update');
    for (const w of rows) {
      if (w.depositId) {
        const d = await this.depositRow(repo, w.depositId);
        if (d.status === 'posted')
          throw rule(
            'withholding_deposited',
            `${w.kind.toUpperCase()} of ${w.sourceDocNo ?? 'this bill'} is deposited by ${d.docNo ?? 'a challan'}: cancel the challan first`,
          );
      }
      if (w.certificateId) {
        const c = await this.certificateRow(repo, w.certificateId);
        if (c.status === 'issued')
          throw rule(
            'withholding_certified',
            `${w.kind.toUpperCase()} of ${w.sourceDocNo ?? 'this bill'} is on certificate ${c.docNo ?? ''}: cancel the certificate first`,
          );
      }
    }
    if (rows.length)
      await repo.tx
        .update(bdWithholdings)
        .set({ status: 'cancelled', cancelledOn: this.today(), ...touched(repo) })
        .where(
          inArray(
            bdWithholdings.id,
            rows.map((w) => w.id),
          ),
        );
  }

  // ---------------------------------------------------------------- challans (deposits)

  async depositRow(repo: RepoContext, id: string, lock = false): Promise<Deposit> {
    const q = repo.tx.select().from(bdTaxDeposits).where(eq(bdTaxDeposits.id, id));
    const [d] = lock ? await q.for('update') : await q;
    if (!d) throw notFound('Challan');
    return d;
  }

  async depositLines(repo: RepoContext, id: string) {
    return repo.tx
      .select()
      .from(bdTaxDepositLines)
      .where(and(eq(bdTaxDepositLines.depositId, id), isNull(bdTaxDepositLines.deletedAt)))
      .orderBy(asc(bdTaxDepositLines.createdAt), asc(bdTaxDepositLines.id));
  }

  /** The deposit account is a cash or bank account of the company. */
  private async cashOrBank(repo: RepoContext, accountId: string | null, path: string) {
    if (!accountId) return;
    const ok = (await this.deps.accounting.cashBankAccounts(repo)).some((a) => a.id === accountId);
    if (!ok) throw fieldError(path, 'not_cash_bank', 'Choose a cash or bank account');
  }

  /**
   * A challan's lines: deductions of its kind, not cancelled, each once, not on another challan
   * still standing (a draft or posted one).
   */
  async checkDeposit(
    repo: RepoContext,
    v: { id: string | null; kind: string | null; accountId: string | null },
    lines: readonly Record<string, unknown>[] | undefined,
  ) {
    await this.cashOrBank(repo, v.accountId, 'account_id');
    if (!lines || !v.kind) return;
    await this.checkLines(repo, lines, {
      kind: v.kind,
      partyId: null,
      ownerId: v.id,
      table: 'deposit',
    });
  }

  private async checkLines(
    repo: RepoContext,
    lines: readonly Record<string, unknown>[],
    on: {
      kind: string;
      partyId: string | null;
      ownerId: string | null;
      table: 'deposit' | 'certificate';
    },
  ) {
    const seen = new Set<string>();
    for (const [i, l] of lines.entries()) {
      const id = str(l['withholding_id']);
      const path = `lines[${i}].withholding_id`;
      if (!id) throw fieldError(path, 'required', 'Choose the deduction');
      if (seen.has(id))
        throw fieldError(path, 'duplicate_line', 'This deduction is on the list twice');
      seen.add(id);
      const w = await this.withholdingRow(repo, id);
      if (w.kind !== on.kind)
        throw fieldError(path, 'wrong_kind', `Only ${on.kind.toUpperCase()} deductions here`);
      if (w.status === 'cancelled')
        throw fieldError(
          path,
          'withholding_cancelled',
          'This deduction was cancelled with its bill',
        );
      if (on.partyId && w.partyId !== on.partyId)
        throw fieldError(path, 'other_party', 'This deduction is another supplier’s');
      const other = await this.standingOwner(repo, on.table, w.id, on.ownerId);
      if (other)
        throw fieldError(
          path,
          on.table === 'deposit' ? 'on_other_challan' : 'on_other_certificate',
          `${w.sourceDocNo ?? 'This deduction'} is already on ${other}`,
        );
    }
  }

  /** The draft or live document (other than `exceptId`) a deduction is on, by number. */
  private async standingOwner(
    repo: RepoContext,
    table: 'deposit' | 'certificate',
    withholdingId: string,
    exceptId: string | null,
  ): Promise<string | null> {
    if (table === 'deposit') {
      const [row] = await repo.tx
        .select({ id: bdTaxDeposits.id, docNo: bdTaxDeposits.docNo })
        .from(bdTaxDepositLines)
        .innerJoin(bdTaxDeposits, eq(bdTaxDeposits.id, bdTaxDepositLines.depositId))
        .where(
          and(
            eq(bdTaxDepositLines.withholdingId, withholdingId),
            isNull(bdTaxDepositLines.deletedAt),
            isNull(bdTaxDeposits.deletedAt),
            ne(bdTaxDeposits.status, 'cancelled'),
            ...(exceptId ? [ne(bdTaxDeposits.id, exceptId)] : []),
          ),
        )
        .limit(1);
      return row ? (row.docNo ?? 'another challan') : null;
    }
    const [row] = await repo.tx
      .select({ id: bdCertificates.id, docNo: bdCertificates.docNo })
      .from(bdCertificateLines)
      .innerJoin(bdCertificates, eq(bdCertificates.id, bdCertificateLines.certificateId))
      .where(
        and(
          eq(bdCertificateLines.withholdingId, withholdingId),
          isNull(bdCertificateLines.deletedAt),
          isNull(bdCertificates.deletedAt),
          ne(bdCertificates.status, 'cancelled'),
          ...(exceptId ? [ne(bdCertificates.id, exceptId)] : []),
        ),
      )
      .limit(1);
    return row ? (row.docNo ?? 'another certificate') : null;
  }

  async withholdingRow(repo: RepoContext, id: string, lock = false): Promise<Withholding> {
    const q = repo.tx
      .select()
      .from(bdWithholdings)
      .where(and(eq(bdWithholdings.id, id), isNull(bdWithholdings.deletedAt)));
    const [w] = lock ? await q.for('update') : await q;
    if (!w) throw notFound('Deduction');
    return w;
  }

  /** Open deductions of a kind (and supplier) in a period not on another standing document. */
  private async free(
    repo: RepoContext,
    table: 'deposit' | 'certificate',
    on: { kind: string; partyId: string | null; from: string | null; to: string | null },
    statuses: readonly string[],
  ) {
    const rows = await repo.tx
      .select()
      .from(bdWithholdings)
      .where(
        and(
          eq(bdWithholdings.companyId, companyOf(repo)),
          eq(bdWithholdings.kind, on.kind),
          inArray(bdWithholdings.status, [...statuses]),
          isNull(bdWithholdings.deletedAt),
          ...(on.partyId ? [eq(bdWithholdings.partyId, on.partyId)] : []),
        ),
      )
      .orderBy(asc(bdWithholdings.sourceDate), asc(bdWithholdings.sourceDocNo));
    const out: Withholding[] = [];
    for (const w of rows) {
      if (!inPeriod(w.sourceDate, on.from, on.to)) continue;
      if (await this.standingOwner(repo, table, w.id, null)) continue;
      out.push(w);
    }
    return out;
  }

  /** A new challan without lines takes every open deduction of its kind and period. */
  async afterDepositCreate(repo: RepoContext, id: string) {
    const d = await this.depositRow(repo, id);
    if (!(await this.depositLines(repo, id)).length) {
      const rows = await this.free(
        repo,
        'deposit',
        { kind: d.kind, partyId: null, from: d.periodFrom, to: d.periodTo },
        ['open'],
      );
      if (rows.length)
        await repo.tx
          .insert(bdTaxDepositLines)
          .values(
            rows.map((w) => ({ ...stamp(repo), id: newId(), depositId: id, withholdingId: w.id })),
          );
    }
    await this.recomputeDeposit(repo, id);
  }

  /** Each line's supplier, document and amount from its deduction; the challan's total. */
  async recomputeDeposit(repo: RepoContext, id: string) {
    let total = new Decimal(0);
    const lines = await this.depositLines(repo, id);
    for (const l of lines) {
      const w = await this.withholdingRow(repo, l.withholdingId);
      total = total.plus(w.amount);
      await repo.tx
        .update(bdTaxDepositLines)
        .set({ partyId: w.partyId, sourceDocNo: w.sourceDocNo, amount: w.amount })
        .where(eq(bdTaxDepositLines.id, l.id));
    }
    await repo.tx
      .update(bdTaxDeposits)
      .set({ amount: money(total), lineCount: lines.length })
      .where(eq(bdTaxDeposits.id, id));
  }

  /** Workflow hook `bd_compliance.tax_deposit.post`: Dr payable per supplier / Cr cash or bank. */
  async onDepositPost(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const d = await this.depositRow(repo, ctx.recordId, true);
    if (d.postedOn) throw rule('already_posted', `${d.docNo ?? 'The challan'} is already posted`);
    if (!d.challanNo?.trim())
      throw rule('challan_no_required', 'Enter the challan number', 'challan_no');
    const lines = await this.depositLines(repo, d.id);
    if (!lines.length) throw rule('no_lines', 'Nothing to deposit: add the deductions', 'lines');
    const rows: Withholding[] = [];
    for (const l of [...lines].sort((a, b) => a.withholdingId.localeCompare(b.withholdingId))) {
      const w = await this.withholdingRow(repo, l.withholdingId, true);
      if (w.status !== 'open')
        throw rule(
          w.status === 'cancelled' ? 'withholding_cancelled' : 'already_deposited',
          `${w.sourceDocNo ?? 'A deduction'} is ${w.status === 'cancelled' ? 'cancelled' : 'already deposited'}: take it off the challan`,
        );
      rows.push(w);
    }
    await this.recomputeDeposit(repo, d.id);
    const narration = `${d.kind.toUpperCase()} deposit ${d.docNo ?? ''} · challan ${d.challanNo}`;
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: d.depositDate,
      narration,
      sourceEntity: ENTITIES.deposit,
      sourceId: d.id,
      lines: depositJournal({
        payableAccountId: await this.deps.accounting.mapping(
          repo,
          d.kind === 'vds' ? BD_MAPPINGS.vdsPayable : BD_MAPPINGS.tdsPayable,
        ),
        cashAccountId: d.accountId,
        lines: rows.map((w) => ({ partyId: w.partyId, amount: w.amount })),
        narration,
      }),
    });
    await repo.tx
      .update(bdWithholdings)
      .set({ status: 'deposited', depositId: d.id, ...touched(repo) })
      .where(
        inArray(
          bdWithholdings.id,
          rows.map((w) => w.id),
        ),
      );
    await repo.tx
      .update(bdTaxDeposits)
      .set({ voucherId: v.voucherId, postedOn: this.today(), ...touched(repo) })
      .where(eq(bdTaxDeposits.id, d.id));
    await audit(repo, 'transition', ENTITIES.deposit, d.id, {
      to: 'posted',
      docNo: d.docNo,
      challanNo: d.challanNo,
      voucher: v.docNo,
    });
  }

  /** Workflow hook `bd_compliance.tax_deposit.cancel`: the voucher reversed, deductions open again. */
  async onDepositCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const d = await this.depositRow(repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the challan is cancelled', 'comment');
    if (d.postedOn && !d.cancelledOn) {
      if (d.voucherId) await this.deps.accounting.reverse(repo, d.voucherId, reason);
      await repo.tx
        .update(bdWithholdings)
        .set({ status: 'open', depositId: null, ...touched(repo) })
        .where(and(eq(bdWithholdings.depositId, d.id), eq(bdWithholdings.status, 'deposited')));
    }
    await repo.tx
      .update(bdTaxDeposits)
      .set({ cancelledOn: this.today(), cancelReason: reason.slice(0, 500), ...touched(repo) })
      .where(eq(bdTaxDeposits.id, d.id));
    await audit(repo, 'transition', ENTITIES.deposit, d.id, { to: 'cancelled', reason });
  }

  // ---------------------------------------------------------------- certificates

  async certificateRow(repo: RepoContext, id: string, lock = false): Promise<Certificate> {
    const q = repo.tx.select().from(bdCertificates).where(eq(bdCertificates.id, id));
    const [c] = lock ? await q.for('update') : await q;
    if (!c) throw notFound('Certificate');
    return c;
  }

  async certificateLines(repo: RepoContext, id: string) {
    return repo.tx
      .select()
      .from(bdCertificateLines)
      .where(and(eq(bdCertificateLines.certificateId, id), isNull(bdCertificateLines.deletedAt)))
      .orderBy(asc(bdCertificateLines.sourceDate), asc(bdCertificateLines.id));
  }

  /** A certificate's lines: the supplier's deductions of its kind, each on one certificate. */
  async checkCertificate(
    repo: RepoContext,
    v: { id: string | null; kind: string | null; partyId: string | null },
    lines: readonly Record<string, unknown>[] | undefined,
  ) {
    if (v.partyId && !(await this.deps.parties.party(repo, v.partyId)))
      throw fieldError('party_id', 'party_not_found', 'Choose a supplier');
    if (!lines || !v.kind) return;
    await this.checkLines(repo, lines, {
      kind: v.kind,
      partyId: v.partyId,
      ownerId: v.id,
      table: 'certificate',
    });
  }

  /** A new certificate without lines takes the supplier's deductions of its kind and period. */
  async afterCertificateCreate(repo: RepoContext, id: string) {
    const c = await this.certificateRow(repo, id);
    if (!(await this.certificateLines(repo, id)).length) {
      const rows = await this.free(
        repo,
        'certificate',
        { kind: c.kind, partyId: c.partyId, from: c.periodFrom, to: c.periodTo },
        ['open', 'deposited'],
      );
      if (rows.length)
        await repo.tx.insert(bdCertificateLines).values(
          rows.map((w) => ({
            ...stamp(repo),
            id: newId(),
            certificateId: id,
            withholdingId: w.id,
          })),
        );
    }
    await this.recomputeCertificate(repo, id);
  }

  async recomputeCertificate(repo: RepoContext, id: string) {
    let base = new Decimal(0);
    let total = new Decimal(0);
    const lines = await this.certificateLines(repo, id);
    for (const l of lines) {
      const w = await this.withholdingRow(repo, l.withholdingId);
      base = base.plus(w.baseAmount);
      total = total.plus(w.amount);
      await repo.tx
        .update(bdCertificateLines)
        .set({
          sourceDocNo: w.sourceDocNo,
          sourceDate: w.sourceDate,
          baseAmount: w.baseAmount,
          amount: w.amount,
        })
        .where(eq(bdCertificateLines.id, l.id));
    }
    await repo.tx
      .update(bdCertificates)
      .set({ baseAmount: money(base), amount: money(total), lineCount: lines.length })
      .where(eq(bdCertificates.id, id));
  }

  /** Workflow hook `bd_compliance.certificate.issue`: the deductions are certified. */
  async onCertificateIssue(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const c = await this.certificateRow(repo, ctx.recordId, true);
    if (c.issuedOn)
      throw rule('already_issued', `${c.docNo ?? 'The certificate'} is already issued`);
    const lines = await this.certificateLines(repo, c.id);
    if (!lines.length) throw rule('no_lines', 'Nothing to certify: add the deductions', 'lines');
    const ids: string[] = [];
    for (const l of [...lines].sort((a, b) => a.withholdingId.localeCompare(b.withholdingId))) {
      const w = await this.withholdingRow(repo, l.withholdingId, true);
      if (w.status === 'cancelled')
        throw rule(
          'withholding_cancelled',
          `${w.sourceDocNo ?? 'A deduction'} was cancelled: take it off the certificate`,
        );
      if (w.certificateId && w.certificateId !== c.id)
        throw rule('already_certified', `${w.sourceDocNo ?? 'A deduction'} is already certified`);
      ids.push(w.id);
    }
    await this.recomputeCertificate(repo, c.id);
    await repo.tx
      .update(bdWithholdings)
      .set({ certificateId: c.id, ...touched(repo) })
      .where(inArray(bdWithholdings.id, ids));
    await repo.tx
      .update(bdCertificates)
      .set({ issuedOn: this.today(), ...touched(repo) })
      .where(eq(bdCertificates.id, c.id));
    await audit(repo, 'transition', ENTITIES.certificate, c.id, { to: 'issued', docNo: c.docNo });
  }

  /** Workflow hook `bd_compliance.certificate.cancel`: the deductions can be certified again. */
  async onCertificateCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const c = await this.certificateRow(repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the certificate is cancelled', 'comment');
    await repo.tx
      .update(bdWithholdings)
      .set({ certificateId: null, ...touched(repo) })
      .where(eq(bdWithholdings.certificateId, c.id));
    await repo.tx
      .update(bdCertificates)
      .set({ cancelledOn: this.today(), cancelReason: reason.slice(0, 500), ...touched(repo) })
      .where(eq(bdCertificates.id, c.id));
    await audit(repo, 'transition', ENTITIES.certificate, c.id, { to: 'cancelled', reason });
  }

  /** What the certificate print adds: the supplier and each deduction with its challan. */
  async certificatePrintData(repo: RepoContext, id: string) {
    const c = await this.certificateRow(repo, id);
    const party = await this.deps.parties.party(repo, c.partyId);
    const lines = [];
    for (const [i, l] of (await this.certificateLines(repo, c.id)).entries()) {
      const w = await this.withholdingRow(repo, l.withholdingId);
      const d = w.depositId ? await this.depositRow(repo, w.depositId) : null;
      const live = d && d.status === 'posted';
      lines.push({
        no: i + 1,
        docNo: w.sourceDocNo,
        date: w.sourceDate,
        base: w.baseAmount,
        rate: w.rate ? new Decimal(w.rate).toDecimalPlaces(2).toString() : null,
        amount: w.amount,
        challanNo: live ? d.challanNo : null,
        challanDate: live ? (d.challanDate ?? d.depositDate) : null,
      });
    }
    return {
      supplier: party
        ? {
            code: party.code,
            name: party.name,
            address: party.address,
            tin: party.tin,
            bin: party.bin,
          }
        : null,
      lines,
    };
  }

  /** The draft's dates checked on save (period in order). */
  checkPeriod(from: unknown, to: unknown) {
    const f = dateOf(from);
    const t = dateOf(to);
    if (f && t && t < f)
      throw fieldError('period_to', 'period_order', 'The period ends before it starts');
  }
}
