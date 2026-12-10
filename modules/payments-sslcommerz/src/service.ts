// Payments service (P8-04, P8-05; reports-bd-payments.md C):
//   - the company's SSLCommerz set-up: store id, password sealed at rest (write-only), sandbox or
//     live, this ERP's public address, the gateway clearing and charges accounts; "Test
//     connection" asks the gateway with the saved credentials;
//   - payment links for a booking's or sale's dues (what is due when paid, or a fixed amount):
//     only the token's hash is kept; the link may be sent by SMS; cancelled through its workflow;
//   - the public pay page and starting a hosted payment (a transaction per attempt);
//   - the IPN, the browser's return and a staff "Check with the gateway" all end in `confirm`:
//     under the transaction's row lock the gateway's Order Validation API is asked (the posted
//     data is never trusted); a valid payment for exactly the amount in BDT makes the money
//     receipt once (idempotency key `pay:<tran_id>`, mode online, into the clearing account) —
//     a repeated IPN finds the transaction valid and does nothing; a mismatch or a high-risk
//     payment waits for review;
//   - settlements from the gateway's report: matched to valid transactions, posted Dr bank (net),
//     Dr gateway charges (fee) / Cr gateway clearing (gross); cancelled with the voucher reversed.
import { Decimal } from '@nexus/contracts';
import { companies, newId, type RepoContext } from '@nexus/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';

import {
  audit,
  companyOf,
  DOC_TYPES,
  ENTITIES,
  invalid,
  LINK_TEMPLATE,
  notFound,
  PAY_MAPPINGS,
  type PaymentDeps,
  rule,
  stamp,
  todayDhaka,
  touched,
  type TransitionHookContext,
} from './common.js';
import {
  amountToPay,
  checkValidation,
  failedStatus,
  hashToken,
  isTokenShape,
  linkState,
  matchSettlement,
  newLinkToken,
  newTranId,
  settlementJournal,
  type SettlementMapping,
  suggestSettlementMapping,
} from './rules.js';
import {
  payGateways,
  payLinks,
  paySettlementLines,
  paySettlements,
  payTransactions,
} from './schema.js';
import {
  type GatewayAnswer,
  GatewayError,
  type PaymentGatewayAdapter,
  SslCommerzAdapter,
} from './sslcommerz.js';

type Gateway = typeof payGateways.$inferSelect;
type Tx = typeof payTransactions.$inferSelect;

const m2 = (v: string | Decimal) =>
  new Decimal(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export interface SheetData {
  name: string;
  headers: string[];
  rows: string[][];
}

export class PaymentService {
  private readonly now: () => Date;

  constructor(private readonly deps: PaymentDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  private today() {
    return todayDhaka(this.now());
  }

  // ---------------------------------------------------------------- gateway set-up

  private async gatewayRow(repo: RepoContext, companyId = companyOf(repo)) {
    const [g] = await repo.tx
      .select()
      .from(payGateways)
      .where(
        and(
          eq(payGateways.companyId, companyId),
          eq(payGateways.gateway, 'sslcommerz'),
          isNull(payGateways.deletedAt),
        ),
      );
    return g ?? null;
  }

  private password(repo: RepoContext, g: Gateway) {
    return this.deps.secrets.open(repo.tenantId, g.id, g.secretsEnc)['storePassword'] ?? null;
  }

  /** Ready to take payments: active with a store id, password, address and clearing account. */
  private ready(repo: RepoContext, g: Gateway | null): g is Gateway {
    return !!(
      g &&
      g.active &&
      g.storeId &&
      g.publicUrl &&
      g.clearingAccountId &&
      this.password(repo, g)
    );
  }

  private adapter(repo: RepoContext, g: Gateway): PaymentGatewayAdapter {
    return new SslCommerzAdapter(
      {
        storeId: g.storeId ?? '',
        storePassword: this.password(repo, g) ?? '',
        mode: g.mode === 'live' ? 'live' : 'sandbox',
      },
      this.deps.fetch,
    );
  }

  async gatewayView(repo: RepoContext) {
    const g = await this.gatewayRow(repo);
    return {
      configured: !!g,
      mode: (g?.mode ?? 'sandbox') as 'sandbox' | 'live',
      storeId: g?.storeId ?? null,
      hasPassword: g ? !!this.password(repo, g) : false,
      publicUrl: g?.publicUrl ?? null,
      clearingAccountId: g?.clearingAccountId ?? null,
      chargesAccountId: g?.chargesAccountId ?? null,
      linkValidDays: g?.linkValidDays ?? 7,
      active: g?.active ?? false,
      testedAt: g?.testedAt ? g.testedAt.toISOString() : null,
      testResult: g?.testResult ?? null,
      ipnUrl: g?.publicUrl ? `${g.publicUrl}/api/v1/public/payments/sslcommerz/ipn` : null,
      cashBankAccounts: await this.deps.accounting.cashBankAccounts(repo),
    };
  }

  /** Defaults for a new set-up: the chart's mapped clearing and charges accounts. */
  async gatewayDefaults(repo: RepoContext) {
    const tryMap = async (key: string) => {
      try {
        return await this.deps.accounting.mapping(repo, key);
      } catch {
        return null;
      }
    };
    return {
      clearingAccountId: await tryMap(PAY_MAPPINGS.clearing),
      chargesAccountId: await tryMap(PAY_MAPPINGS.charges),
    };
  }

  async saveGateway(
    repo: RepoContext,
    input: {
      mode: 'sandbox' | 'live';
      storeId: string;
      storePassword?: string | null | undefined;
      publicUrl: string;
      clearingAccountId: string;
      chargesAccountId: string;
      linkValidDays: number;
      active: boolean;
    },
  ) {
    const cashBank = await this.deps.accounting.cashBankAccounts(repo);
    if (!cashBank.some((a) => a.id === input.clearingAccountId))
      throw invalid(
        'clearingAccountId',
        'not_cash_bank',
        'The clearing account must be a cash or bank-type account (receipts go into it)',
      );
    let g = await this.gatewayRow(repo);
    if (!g) {
      const id = newId();
      const [made] = await repo.tx
        .insert(payGateways)
        .values({ ...stamp(repo), id, gateway: 'sslcommerz' })
        .returning();
      g = made!;
    }
    const saved = this.deps.secrets.open(repo.tenantId, g.id, g.secretsEnc);
    const next = { ...saved };
    if (input.storePassword === null) delete next['storePassword'];
    else if (input.storePassword) next['storePassword'] = input.storePassword;
    const changedCredentials =
      input.storeId !== g.storeId || input.mode !== g.mode || !!input.storePassword;
    if (input.active && !next['storePassword'])
      throw invalid('storePassword', 'required', 'Enter the store password to switch payments on');
    await repo.tx
      .update(payGateways)
      .set({
        mode: input.mode,
        storeId: input.storeId,
        secretsEnc: this.deps.secrets.seal(repo.tenantId, g.id, next),
        publicUrl: input.publicUrl,
        clearingAccountId: input.clearingAccountId,
        chargesAccountId: input.chargesAccountId,
        linkValidDays: input.linkValidDays,
        active: input.active,
        ...(changedCredentials ? { testedAt: null, testResult: null } : {}),
        ...touched(repo),
      })
      .where(eq(payGateways.id, g.id));
    // The password only as "changed" in the audit, never its value.
    await audit(repo, 'update', ENTITIES.gateway, g.id, {
      mode: input.mode,
      storeId: input.storeId,
      passwordChanged: input.storePassword !== undefined,
      publicUrl: input.publicUrl,
      active: input.active,
    });
    return this.gatewayView(repo);
  }

  /** Asks the gateway about a test transaction id: the credentials are accepted or not. */
  async testGateway(repo: RepoContext) {
    const g = await this.gatewayRow(repo);
    if (!g || !g.storeId || !this.password(repo, g))
      throw rule('gateway_not_set_up', 'Enter the store id and password first');
    let out: { ok: boolean; message: string };
    try {
      const q = await this.adapter(repo, g).query(`NXTEST${Date.now().toString(36).toUpperCase()}`);
      out = q.connected
        ? { ok: true, message: 'Connected: SSLCommerz accepted the store id and password' }
        : { ok: false, message: `SSLCommerz refused the store id or password (${q.message})` };
    } catch (e) {
      out = { ok: false, message: e instanceof Error ? e.message : 'SSLCommerz did not answer' };
    }
    await repo.tx
      .update(payGateways)
      .set({ testedAt: this.now(), testResult: out.message.slice(0, 300) })
      .where(eq(payGateways.id, g.id));
    return out;
  }

  // ---------------------------------------------------------------- links

  private async linkRow(repo: RepoContext, id: string, lock = false) {
    const q = repo.tx
      .select()
      .from(payLinks)
      .where(and(eq(payLinks.id, id), isNull(payLinks.deletedAt)));
    const [l] = lock ? await q.for('update') : await q;
    if (!l) throw notFound('Payment link');
    return l;
  }

  private async companyName(repo: RepoContext, companyId: string) {
    const [c] = await repo.tx
      .select({ name: companies.name })
      .from(companies)
      .where(eq(companies.id, companyId));
    return c?.name ?? '';
  }

  /**
   * A payment link for a booking's or sale's dues. The link is returned once (only its hash is
   * kept); sent by SMS to the customer's phone when asked.
   */
  async createLink(
    repo: RepoContext,
    input: {
      bookingId: string;
      amountKind: 'due_now' | 'fixed';
      amount?: string | null | undefined;
      validDays?: number | null | undefined;
      send?: boolean | undefined;
      locale?: 'en' | 'bn' | undefined;
      note?: string | null | undefined;
    },
  ) {
    const g = await this.gatewayRow(repo);
    if (!this.ready(repo, g))
      throw rule(
        'gateway_not_ready',
        'Online payments are not set up: enter the SSLCommerz store and switch them on',
      );
    const p = await this.deps.collections.payable(repo, input.bookingId);
    if (p.reason) throw rule('not_receiving', p.reason, 'bookingId');
    if (input.amountKind === 'fixed') {
      const a = new Decimal(input.amount ?? '0');
      if (a.gt(p.outstanding))
        throw invalid('amount', 'over_outstanding', `Only ${m2(p.outstanding)} is still owed`);
      const check = amountToPay({ amountKind: 'fixed', amount: a.toFixed(2) }, '0');
      if (check.reason === 'below_min' || check.reason === 'above_max')
        throw invalid(
          'amount',
          check.reason,
          'An online payment is from 10 to 500,000 taka (SSLCommerz limits)',
        );
    }
    const { token, hash } = newLinkToken();
    const days = input.validDays ?? g.linkValidDays;
    const expiresAt = new Date(this.now().getTime() + days * 86_400_000);
    const id = newId();
    await repo.tx.insert(payLinks).values({
      ...stamp(repo),
      id,
      bookingId: p.bookingId,
      saleId: p.saleId,
      partyId: p.customer?.id ?? null,
      docNo: p.docNo,
      unitCode: p.unitCode,
      amountKind: input.amountKind,
      amount: input.amountKind === 'fixed' ? m2(input.amount!) : null,
      tokenHash: hash,
      expiresAt,
      note: input.note ?? null,
    });
    const url = `${g.publicUrl}/pay/${token}`;
    const now = amountToPay(
      { amountKind: input.amountKind, amount: input.amount ?? null },
      p.dueNow,
    );
    let sentTo: string | null = null;
    if (input.send && p.customer?.phone && this.deps.messages) {
      await this.deps.messages.queue(repo, {
        channel: 'sms',
        to: p.customer.phone,
        template: LINK_TEMPLATE,
        vars: {
          customerName: p.customer.name,
          amount: now.amount ?? m2(p.dueNow),
          projectName: p.project.name,
          unitNo: p.unitCode,
          link: url,
          expiresOn: todayDhaka(expiresAt),
          companyName: await this.companyName(repo, companyOf(repo)),
        },
        locale: input.locale ?? 'en',
        entity: ENTITIES.link,
        recordId: id,
      });
      sentTo = p.customer.phone;
      await repo.tx.update(payLinks).set({ sentTo, sentAt: this.now() }).where(eq(payLinks.id, id));
    }
    await audit(repo, 'create', ENTITIES.link, id, {
      bookingId: p.bookingId,
      docNo: p.docNo,
      amountKind: input.amountKind,
      amount: input.amount ?? null,
      expiresAt: expiresAt.toISOString(),
      sentTo,
    });
    return { id, url, expiresAt: expiresAt.toISOString(), amountNow: now.amount, sentTo };
  }

  /** Workflow hook `payments_sslcommerz.link.cancel`: a reason; a paid link stays. */
  async onLinkCancel(ctx: TransitionHookContext) {
    const l = await this.linkRow(ctx.repo, ctx.recordId, true);
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the link is cancelled', 'comment');
    if (l.paidAt) throw rule('link_paid', 'The link was paid: it stays');
    await ctx.repo.tx
      .update(payLinks)
      .set({ cancelReason: reason.slice(0, 300), ...touched(ctx.repo) })
      .where(eq(payLinks.id, l.id));
    await audit(ctx.repo, 'transition', ENTITIES.link, l.id, { to: 'cancelled', reason });
  }

  /** Generic edits of a link are refused: it is made and sent from its screen. */
  checkLinkEdit(changed: readonly string[]) {
    const own = changed.filter((c) => c !== 'note' && c !== 'status' && c !== 'cancel_reason');
    if (own.length)
      throw rule('link_fixed', 'A payment link is not changed: cancel it and make another');
  }

  // ---------------------------------------------------------------- the public pay page

  /** A public repo for a link's company (no user: the customer). */
  private publicRepo(base: RepoContext, companyId: string): RepoContext {
    return { ...base, companyId, companyIds: [companyId], userId: null };
  }

  private async linkByToken(base: RepoContext, token: string, lock = false) {
    if (!isTokenShape(token)) throw notFound('Payment link');
    const q = base.tx
      .select()
      .from(payLinks)
      .where(and(eq(payLinks.tokenHash, hashToken(token)), isNull(payLinks.deletedAt)));
    const [l] = lock ? await q.for('update') : await q;
    if (!l) throw notFound('Payment link');
    return { link: l, repo: this.publicRepo(base, l.companyId) };
  }

  /** What the customer sees: whose dues, what is due now, what this link asks to pay. */
  async publicPage(base: RepoContext, token: string) {
    const { link, repo } = await this.linkByToken(base, token);
    const state = linkState(link, this.now());
    const p = await this.deps.collections.payable(repo, link.bookingId);
    const g = await this.gatewayRow(repo, link.companyId);
    const pay = p.reason
      ? ({ amount: null, capped: false, reason: 'not_receiving' } as const)
      : amountToPay(link, p.dueNow);
    return {
      state,
      company: { name: await this.companyName(repo, link.companyId) },
      customer: { name: p.customer?.name ?? '' },
      project: { name: p.project.name, nameBn: p.project.nameBn },
      unitCode: p.unitCode,
      docNo: p.docNo,
      dues: p.dues,
      dueNow: m2(p.dueNow),
      amount: state === 'active' ? pay.amount : null,
      capped: state === 'active' && pay.capped,
      reason: state === 'active' ? pay.reason : null,
      gatewayReady: this.ready(repo, g),
      sandbox: g?.mode !== 'live',
      expiresAt: link.expiresAt.toISOString(),
      paidAt: link.paidAt ? link.paidAt.toISOString() : null,
    };
  }

  /** Starts a hosted payment for the link: a new transaction and the gateway's page to go to. */
  async start(base: RepoContext, token: string) {
    const { link, repo } = await this.linkByToken(base, token, true);
    const state = linkState(link, this.now());
    if (state !== 'active') throw rule(`link_${state}`, `This payment link is ${state}`);
    const g = await this.gatewayRow(repo, link.companyId);
    if (!this.ready(repo, g))
      throw rule('gateway_not_ready', 'Online payment is not available now');
    const p = await this.deps.collections.payable(repo, link.bookingId);
    if (p.reason) throw rule('not_receiving', 'This account can’t be paid online now');
    const pay = amountToPay(link, p.dueNow);
    if (!pay.amount) throw rule(pay.reason ?? 'nothing_due', 'Nothing can be paid online now');
    const tranId = newTranId(this.now().getTime());
    const id = newId();
    await repo.tx.insert(payTransactions).values({
      ...stamp(repo),
      id,
      linkId: link.id,
      gatewayId: g.id,
      bookingId: link.bookingId,
      partyId: link.partyId,
      tranId,
      mode: g.mode,
      amount: pay.amount,
    });
    const back = `${g.publicUrl}/api/v1/public/payments/sslcommerz`;
    const session = await this.adapter(repo, g).createSession({
      amount: pay.amount,
      tranId,
      successUrl: `${back}/return/success`,
      failUrl: `${back}/return/fail`,
      cancelUrl: `${back}/return/cancel`,
      ipnUrl: `${back}/ipn`,
      customer: {
        name: p.customer?.name || 'Customer',
        email: p.customer?.email || 'customer@example.com',
        phone: p.customer?.phone || '01700000000',
        address: p.customer?.address || p.project.name,
        city: 'Dhaka',
      },
      productName: `${p.project.name} ${p.unitCode} dues`,
      values: { a: link.id, b: link.bookingId },
    });
    await repo.tx
      .update(payTransactions)
      .set({ sessionKey: session.sessionKey })
      .where(eq(payTransactions.id, id));
    return { redirectUrl: session.redirectUrl, tranId };
  }

  // ---------------------------------------------------------------- IPN, return, check

  private async txByTranId(base: RepoContext, tranId: string, lock = false) {
    const q = base.tx
      .select()
      .from(payTransactions)
      .where(and(eq(payTransactions.tranId, tranId), isNull(payTransactions.deletedAt)));
    const [t] = lock ? await q.for('update') : await q;
    return t ?? null;
  }

  /**
   * Under the transaction's lock: asks the gateway about `valId` and, when it confirms this
   * payment, makes the money receipt (once). Returns the transaction's status afterwards.
   */
  private async confirm(repo: RepoContext, t: Tx, valId: string): Promise<Tx> {
    if (t.status === 'valid') return t;
    const [g] = await repo.tx.select().from(payGateways).where(eq(payGateways.id, t.gatewayId));
    if (!g) throw notFound('Gateway');
    const answer = await this.adapter(repo, g).validate(valId);
    return this.apply(repo, t, g, answer);
  }

  private async apply(repo: RepoContext, t: Tx, g: Gateway, answer: GatewayAnswer): Promise<Tx> {
    const verdict = checkValidation(t, answer);
    const gatewayFields = {
      valId: answer.valId,
      bankTranId: answer.bankTranId,
      cardType: answer.cardType,
      cardBrand: answer.cardBrand,
      storeAmount:
        answer.storeAmount && /^\d+(\.\d+)?$/.test(answer.storeAmount)
          ? m2(answer.storeAmount)
          : null,
      riskLevel: answer.riskLevel,
      riskTitle: answer.riskTitle,
      tranDate: answer.tranDate,
      raw: answer.raw,
    };
    if (!verdict.ok) {
      const status = verdict.status === 'failed' ? failedStatus(answer.status) : 'review';
      const [out] = await repo.tx
        .update(payTransactions)
        .set({ ...gatewayFields, status, error: verdict.reason.slice(0, 300), ...touched(repo) })
        .where(eq(payTransactions.id, t.id))
        .returning();
      await audit(repo, 'transition', ENTITIES.transaction, t.id, {
        to: status,
        tranId: t.tranId,
        reason: verdict.reason,
      });
      return out!;
    }
    const received = await this.deps.collections.receive(
      repo,
      {
        bookingId: t.bookingId,
        amount: t.amount,
        receiptDate: this.today(),
        mode: 'online',
        depositAccountId: g.clearingAccountId,
        provider: 'SSLCommerz',
        referenceNo: (answer.bankTranId ?? t.tranId).slice(0, 60),
        remarks:
          `Online payment ${t.tranId}${answer.cardType ? ` (${answer.cardType})` : ''}`.slice(
            0,
            500,
          ),
      },
      `pay:${t.tranId}`,
    );
    const [out] = await repo.tx
      .update(payTransactions)
      .set({
        ...gatewayFields,
        status: 'valid',
        error: null,
        validatedAt: this.now(),
        collectionId: received.detail.id,
        collectionNo: received.detail.docNo,
        ...touched(repo),
      })
      .where(eq(payTransactions.id, t.id))
      .returning();
    if (t.linkId) {
      const l = await this.linkRow(repo, t.linkId, true);
      await repo.tx
        .update(payLinks)
        .set({
          paidAmount: m2(new Decimal(l.paidAmount).plus(t.amount)),
          paidAt: this.now(),
          ...touched(repo),
        })
        .where(eq(payLinks.id, l.id));
    }
    await audit(repo, 'transition', ENTITIES.transaction, t.id, {
      to: 'valid',
      tranId: t.tranId,
      amount: t.amount,
      receipt: received.detail.docNo,
    });
    return out!;
  }

  /**
   * The gateway's IPN (server to server) or the browser's return: never trusted on its own — a
   * VALID claim is confirmed with the validation API; a failure or cancel closes an attempt
   * still open. Unknown tran_ids are ignored (null).
   */
  async notify(
    base: RepoContext,
    body: Record<string, unknown>,
    source: 'ipn' | 'success' | 'fail' | 'cancel',
  ): Promise<Tx | null> {
    const tranId = typeof body['tran_id'] === 'string' ? body['tran_id'].trim() : '';
    if (!tranId) return null;
    const found = await this.txByTranId(base, tranId, true);
    if (!found) return null;
    const repo = this.publicRepo(base, found.companyId);
    let t = found;
    if (source === 'ipn') {
      const [bumped] = await repo.tx
        .update(payTransactions)
        .set({ ipnCount: t.ipnCount + 1 })
        .where(eq(payTransactions.id, t.id))
        .returning();
      t = bumped!;
    }
    const status = typeof body['status'] === 'string' ? body['status'].toUpperCase() : '';
    const valId = typeof body['val_id'] === 'string' ? body['val_id'].trim() : '';
    if (valId && (status === 'VALID' || status === 'VALIDATED' || source === 'success'))
      return this.confirm(repo, t, valId);
    if (t.status === 'initiated' && (source !== 'success' || status)) {
      const next = source === 'cancel' ? 'cancelled' : failedStatus(status || 'FAILED');
      const [out] = await repo.tx
        .update(payTransactions)
        .set({
          status: next,
          error: status ? `The gateway says ${status}` : null,
          ...touched(repo),
        })
        .where(eq(payTransactions.id, t.id))
        .returning();
      return out!;
    }
    return t;
  }

  /** Staff "Check with the gateway": the gateway's attempts of this tran_id settle it. */
  async check(repo: RepoContext, id: string) {
    const [locked] = await repo.tx
      .select()
      .from(payTransactions)
      .where(and(eq(payTransactions.id, id), isNull(payTransactions.deletedAt)))
      .for('update');
    if (!locked) throw notFound('Transaction');
    if (locked.status === 'valid')
      return { status: locked.status, collectionNo: locked.collectionNo, message: null };
    const [g] = await repo.tx
      .select()
      .from(payGateways)
      .where(eq(payGateways.id, locked.gatewayId));
    if (!g) throw notFound('Gateway');
    let q: Awaited<ReturnType<PaymentGatewayAdapter['query']>>;
    try {
      q = await this.adapter(repo, g).query(locked.tranId);
    } catch (e) {
      throw rule(
        'gateway_unreachable',
        e instanceof GatewayError ? e.message : 'SSLCommerz did not answer',
      );
    }
    if (!q.connected) throw rule('gateway_refused', `SSLCommerz refused the store (${q.message})`);
    const paid = q.found.find((a) => (a.status === 'VALID' || a.status === 'VALIDATED') && a.valId);
    let out = locked;
    if (paid) out = await this.confirm(repo, locked, paid.valId!);
    else if (q.found.length && locked.status === 'initiated') {
      const last = q.found[q.found.length - 1]!;
      if (last.status !== 'PENDING') {
        const [closed] = await repo.tx
          .update(payTransactions)
          .set({
            status: failedStatus(last.status),
            error: `The gateway says ${last.status}`,
            ...touched(repo),
          })
          .where(eq(payTransactions.id, locked.id))
          .returning();
        out = closed!;
      }
    }
    return {
      status: out.status,
      collectionNo: out.collectionNo,
      message: paid
        ? null
        : q.found.length
          ? `The gateway says ${q.found.at(-1)!.status}`
          : 'The gateway has no payment for it',
    };
  }

  /** The result page after the gateway: the attempt's status and receipt (by tran_id). */
  async publicResult(base: RepoContext, tranId: string) {
    const t = /^[A-Z0-9]{8,30}$/.test(tranId) ? await this.txByTranId(base, tranId) : null;
    if (!t) throw notFound('Payment');
    return {
      status: t.status,
      amount: m2(t.amount),
      receiptNo: t.collectionNo,
      company: { name: await this.companyName(base, t.companyId) },
      tranId: t.tranId,
    };
  }

  /** Where the browser goes back to after the gateway (the ERP's result page). */
  async returnUrl(base: RepoContext, t: Tx | null) {
    if (!t) return null;
    const [g] = await base.tx.select().from(payGateways).where(eq(payGateways.id, t.gatewayId));
    return g?.publicUrl ? `${g.publicUrl}/pay/result?t=${encodeURIComponent(t.tranId)}` : null;
  }

  // ---------------------------------------------------------------- settlements (P8-05)

  private async settlementCandidates(repo: RepoContext, tranIds: readonly string[]) {
    const ids = [...new Set(tranIds.map((t) => t.trim()).filter(Boolean))];
    if (!ids.length) return new Map();
    const rows = await repo.tx
      .select()
      .from(payTransactions)
      .where(
        and(
          eq(payTransactions.companyId, companyOf(repo)),
          inArray(payTransactions.tranId, ids),
          isNull(payTransactions.deletedAt),
        ),
      );
    return new Map(
      rows.map((t) => [
        t.tranId,
        {
          id: t.id,
          amount: t.amount,
          status: t.status,
          collectionId: t.collectionId,
          settlementId: t.settlementId,
        },
      ]),
    );
  }

  /** The report's columns (guessed when not given) and each row matched to a transaction. */
  async settlementPreview(repo: RepoContext, sheet: SheetData, mapping?: SettlementMapping) {
    const suggested = suggestSettlementMapping(sheet.headers);
    const use =
      mapping ?? (suggested.tranId !== undefined ? (suggested as SettlementMapping) : null);
    const rows = use
      ? matchSettlement(
          sheet.rows,
          use,
          await this.settlementCandidates(
            repo,
            sheet.rows.map((r) => r[use.tranId] ?? ''),
          ),
        )
      : [];
    const ok = rows.filter((r) => !r.problem);
    const sum = (k: 'gross' | 'fee' | 'net') =>
      m2(ok.reduce((s, r) => s.plus(r[k] ?? '0'), new Decimal(0)));
    return {
      fileName: sheet.name,
      headers: sheet.headers,
      suggested,
      rows,
      matched: ok.length,
      gross: sum('gross'),
      fee: sum('fee'),
      net: sum('net'),
      bankAccounts: await this.deps.accounting.cashBankAccounts(repo),
    };
  }

  /** Posts the matched rows as one settlement; the rest are skipped (reported back). */
  async importSettlement(
    repo: RepoContext,
    sheet: SheetData,
    input: {
      mapping: SettlementMapping;
      settlementDate: string;
      bankAccountId: string;
      reference?: string | null | undefined;
    },
  ) {
    const g = await this.gatewayRow(repo);
    if (!g?.clearingAccountId || !g.chargesAccountId)
      throw rule('gateway_not_set_up', 'Set up the gateway’s clearing and charges accounts first');
    if (
      !(await this.deps.accounting.cashBankAccounts(repo)).some((a) => a.id === input.bankAccountId)
    )
      throw invalid('bankAccountId', 'not_cash_bank', 'Choose the bank account paid into');
    if (input.settlementDate > this.today())
      throw invalid('settlementDate', 'future', 'A settlement can’t be dated in the future');
    const tranIds = sheet.rows.map((r) => r[input.mapping.tranId] ?? '');
    const candidates = await this.settlementCandidates(repo, tranIds);
    // Lock the matched transactions, then match again under the locks.
    const ids = [...candidates.values()].map((c: { id: string }) => c.id).sort();
    if (ids.length)
      await repo.tx
        .select({ id: payTransactions.id })
        .from(payTransactions)
        .where(inArray(payTransactions.id, ids))
        .for('update');
    const rows = matchSettlement(
      sheet.rows,
      input.mapping,
      await this.settlementCandidates(repo, tranIds),
    );
    const ok = rows.filter((r) => !r.problem);
    if (!ok.length)
      throw rule('nothing_matched', 'No row of the report matches a received payment');
    const id = newId();
    const docNo = (
      await this.deps.numbering.next(repo.tx, {
        companyId: companyOf(repo),
        docType: DOC_TYPES.settlement,
        date: input.settlementDate,
      })
    ).number;
    const sum = (k: 'gross' | 'fee' | 'net') =>
      m2(ok.reduce((s, r) => s.plus(r[k]!), new Decimal(0)));
    const narration = `SSLCommerz settlement ${docNo}${input.reference ? ` · ${input.reference}` : ''}`;
    const v = await this.deps.accounting.post(repo, {
      voucherType: 'journal',
      postingDate: input.settlementDate,
      narration,
      sourceEntity: ENTITIES.settlement,
      sourceId: id,
      lines: settlementJournal({
        bankAccountId: input.bankAccountId,
        chargesAccountId: g.chargesAccountId,
        clearingAccountId: g.clearingAccountId,
        lines: ok.map((r) => ({ gross: r.gross!, fee: r.fee!, net: r.net! })),
        narration,
      }),
    });
    await repo.tx.insert(paySettlements).values({
      ...stamp(repo),
      id,
      docNo,
      settlementDate: input.settlementDate,
      bankAccountId: input.bankAccountId,
      fileName: sheet.name.slice(0, 200),
      reference: input.reference ?? null,
      gross: sum('gross'),
      fee: sum('fee'),
      net: sum('net'),
      lineCount: ok.length,
      voucherId: v.voucherId,
    });
    await repo.tx.insert(paySettlementLines).values(
      ok.map((r) => ({
        ...stamp(repo),
        id: newId(),
        settlementId: id,
        transactionId: r.transactionId!,
        tranId: r.tranId,
        gross: r.gross!,
        fee: r.fee!,
        net: r.net!,
      })),
    );
    for (const r of ok)
      await repo.tx
        .update(payTransactions)
        .set({ settlementId: id, fee: r.fee, ...touched(repo) })
        .where(eq(payTransactions.id, r.transactionId!));
    await audit(repo, 'create', ENTITIES.settlement, id, {
      docNo,
      lines: ok.length,
      gross: sum('gross'),
      fee: sum('fee'),
      voucher: v.docNo,
    });
    return {
      id,
      docNo,
      lines: ok.length,
      gross: sum('gross'),
      fee: sum('fee'),
      net: sum('net'),
      skipped: rows.length - ok.length,
    };
  }

  /** Workflow hook `payments_sslcommerz.settlement.cancel`: reversed; transactions unsettled. */
  async onSettlementCancel(ctx: TransitionHookContext) {
    const repo = ctx.repo;
    const reason = ctx.comment?.trim();
    if (!reason) throw rule('reason_required', 'Say why the settlement is cancelled', 'comment');
    const [s] = await repo.tx
      .select()
      .from(paySettlements)
      .where(eq(paySettlements.id, ctx.recordId))
      .for('update');
    if (!s) throw notFound('Settlement');
    if (s.cancelledOn) return;
    if (s.voucherId) await this.deps.accounting.reverse(repo, s.voucherId, reason);
    await repo.tx
      .update(payTransactions)
      .set({ settlementId: null, fee: null, ...touched(repo) })
      .where(eq(payTransactions.settlementId, s.id));
    await repo.tx
      .update(paySettlements)
      .set({ cancelledOn: this.today(), cancelReason: reason.slice(0, 300), ...touched(repo) })
      .where(eq(paySettlements.id, s.id));
    await audit(repo, 'transition', ENTITIES.settlement, s.id, { to: 'cancelled', reason });
  }
}
