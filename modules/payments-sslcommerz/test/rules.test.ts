import { ModuleManifestSchema } from '@nexus/core-metadata';
import { describe, expect, it } from 'vitest';

import { manifest } from '../src/manifest.js';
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
  readAmount,
  settlementJournal,
  suggestSettlementMapping,
} from '../src/rules.js';
import { type FetchLike, GatewayError, SslCommerzAdapter } from '../src/sslcommerz.js';

describe('transaction ids and link tokens', () => {
  it('a tran id is 24 upper-case letters and digits, unique per call', () => {
    const a = newTranId();
    const b = newTranId();
    expect(a).toMatch(/^NX[0-9A-Z]{22}$/);
    expect(a).not.toBe(b);
  });

  it('a link token is URL safe; only its hash is kept', () => {
    const { token, hash } = newLinkToken();
    expect(isTokenShape(token)).toBe(true);
    expect(hash).toBe(hashToken(token));
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(isTokenShape('short')).toBe(false);
    expect(isTokenShape(`${token.slice(0, 42)}/`)).toBe(false);
  });

  it('a link is expired once its time passed, unless paid or cancelled', () => {
    const now = new Date('2026-12-10T10:00:00Z');
    expect(
      linkState(
        { status: 'active', expiresAt: new Date('2026-12-11T00:00:00Z'), paidAt: null },
        now,
      ),
    ).toBe('active');
    expect(
      linkState(
        { status: 'active', expiresAt: new Date('2026-12-10T10:00:00Z'), paidAt: null },
        now,
      ),
    ).toBe('expired');
    expect(
      linkState({ status: 'active', expiresAt: new Date('2020-01-01'), paidAt: now }, now),
    ).toBe('paid');
  });
});

describe('amountToPay', () => {
  it('a fixed amount or what is due now, within the gateway limits', () => {
    expect(amountToPay({ amountKind: 'due_now', amount: null }, '250000')).toEqual({
      amount: '250000.00',
      capped: false,
      reason: null,
    });
    expect(amountToPay({ amountKind: 'fixed', amount: '25000' }, '0')).toMatchObject({
      amount: '25000.00',
    });
    expect(amountToPay({ amountKind: 'due_now', amount: null }, '0').reason).toBe('nothing_due');
    expect(amountToPay({ amountKind: 'fixed', amount: '9.99' }, '0').reason).toBe('below_min');
    expect(amountToPay({ amountKind: 'fixed', amount: '500000.01' }, '0').reason).toBe('above_max');
  });
  it('what is due now above the gateway limit is paid up to the limit, the rest later', () => {
    expect(amountToPay({ amountKind: 'due_now', amount: null }, '783750')).toEqual({
      amount: '500000.00',
      capped: true,
      reason: null,
    });
  });
});

describe('checkValidation (never trust the IPN alone)', () => {
  const tx = { tranId: 'NXABC', amount: '783750.00', currency: 'BDT' };
  const ok = {
    status: 'VALID',
    tranId: 'NXABC',
    amount: '783750.00',
    currency: 'BDT',
    riskLevel: 0,
  };
  it('VALID or VALIDATED for this tran id, in BDT, exactly the amount', () => {
    expect(checkValidation(tx, ok)).toEqual({ ok: true });
    expect(checkValidation(tx, { ...ok, status: 'VALIDATED', amount: '783750' })).toEqual({
      ok: true,
    });
  });
  it('anything else fails or waits for review', () => {
    expect(checkValidation(tx, { ...ok, status: 'INVALID_TRANSACTION' })).toMatchObject({
      ok: false,
      status: 'failed',
    });
    expect(checkValidation(tx, { ...ok, amount: '78375.00' })).toMatchObject({
      ok: false,
      status: 'review',
    });
    expect(checkValidation(tx, { ...ok, tranId: 'NXOTHER' })).toMatchObject({ status: 'review' });
    expect(checkValidation(tx, { ...ok, currency: 'USD' })).toMatchObject({ status: 'review' });
    expect(checkValidation(tx, { ...ok, riskLevel: 1 })).toMatchObject({ status: 'review' });
  });
  it('gateway statuses map to ours', () => {
    expect(failedStatus('CANCELLED')).toBe('cancelled');
    expect(failedStatus('EXPIRED')).toBe('expired');
    expect(failedStatus('UNATTEMPTED')).toBe('expired');
    expect(failedStatus('FAILED')).toBe('failed');
  });
});

describe('settlements', () => {
  const txs = new Map([
    [
      'NX1',
      { id: 't1', amount: '1000.00', status: 'valid', collectionId: 'c1', settlementId: null },
    ],
    [
      'NX2',
      { id: 't2', amount: '2000.00', status: 'valid', collectionId: 'c2', settlementId: null },
    ],
    [
      'NX3',
      { id: 't3', amount: '500.00', status: 'failed', collectionId: null, settlementId: null },
    ],
    [
      'NX4',
      { id: 't4', amount: '500.00', status: 'valid', collectionId: 'c4', settlementId: 's9' },
    ],
  ]);

  it('reads amounts as written in reports', () => {
    expect(readAmount('1,000.50')?.toFixed(2)).toBe('1000.50');
    expect(readAmount('BDT 25')?.toFixed(2)).toBe('25.00');
    expect(readAmount('')).toBeNull();
    expect(readAmount('n/a')).toBeNull();
  });

  it('matches received payments; the charge from the fee or the net column', () => {
    const rows = [
      ['NX1', '1,000.00', '', '977.50'],
      ['NX2', '2000', '46', ''],
      ['NX3', '500', '', '488'],
      ['NX4', '500', '', '488'],
      ['NX9', '10', '', '9'],
      ['NX1', '1000', '', '977.50'],
      ['NX2x', '', '', ''],
    ];
    const out = matchSettlement(rows, { tranId: 0, gross: 1, fee: 2, net: 3 }, txs);
    expect(out.map((r) => [r.tranId, r.fee, r.net, r.problem])).toEqual([
      ['NX1', '22.50', '977.50', null],
      ['NX2', '46.00', '1954.00', null],
      ['NX3', null, null, 'The payment was not received'],
      ['NX4', null, null, 'Already settled'],
      ['NX9', null, null, 'No such transaction'],
      ['NX1', null, null, 'This transaction is on the file twice'],
      ['NX2x', null, null, 'No such transaction'],
    ]);
    // A gross different from the payment is refused.
    expect(
      matchSettlement([['NX1', '999', '10', '']], { tranId: 0, gross: 1, fee: 2 }, txs)[0]!.problem,
    ).toMatch(/report says 999.00/);
  });

  it('posts Dr bank (net), Dr charges (fee) / Cr clearing (gross)', () => {
    expect(
      settlementJournal({
        bankAccountId: 'bank',
        chargesAccountId: 'fee',
        clearingAccountId: 'clr',
        lines: [
          { gross: '1000', fee: '22.5', net: '977.5' },
          { gross: '2000', fee: '46', net: '1954' },
        ],
        narration: 'GS-1',
      }),
    ).toEqual([
      { accountId: 'bank', debit: '2931.50', narration: 'GS-1' },
      { accountId: 'fee', debit: '68.50', narration: 'GS-1' },
      { accountId: 'clr', credit: '3000.00', narration: 'GS-1' },
    ]);
  });

  it('guesses the report columns from SSLCommerz headers', () => {
    expect(
      suggestSettlementMapping(['Tran ID', 'Tran Date', 'Amount', 'Store Amount', 'Bank Charge']),
    ).toEqual({ tranId: 0, gross: 2, fee: 4, net: 3 });
  });
});

describe('SslCommerzAdapter', () => {
  const calls: { url: string; body?: string }[] = [];
  const fake =
    (answers: Record<string, unknown>[]): FetchLike =>
    (url, init) => {
      calls.push({ url, ...(init?.body ? { body: init.body } : {}) });
      const a = answers.shift() ?? {};
      return Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve(JSON.stringify(a)),
      });
    };
  const config = { storeId: 'nexus0test', storePassword: 'secret@ssl', mode: 'sandbox' as const };

  it('starts a session on the sandbox with the form fields and returns the gateway page', async () => {
    calls.length = 0;
    const adapter = new SslCommerzAdapter(
      config,
      fake([
        {
          status: 'SUCCESS',
          GatewayPageURL: 'https://sandbox.sslcommerz.com/pay/x',
          sessionkey: 'S1',
        },
      ]),
    );
    const out = await adapter.createSession({
      amount: '783750.00',
      tranId: 'NXABC',
      successUrl: 'https://erp/s',
      failUrl: 'https://erp/f',
      cancelUrl: 'https://erp/c',
      ipnUrl: 'https://erp/i',
      customer: {
        name: 'Rahim',
        email: 'r@x.bd',
        phone: '01711',
        address: 'Gulshan',
        city: 'Dhaka',
      },
      productName: 'Sky View A-2 dues',
    });
    expect(out).toEqual({ redirectUrl: 'https://sandbox.sslcommerz.com/pay/x', sessionKey: 'S1' });
    expect(calls[0]!.url).toBe('https://sandbox.sslcommerz.com/gwprocess/v4/api.php');
    const form = new URLSearchParams(calls[0]!.body);
    expect(Object.fromEntries(form)).toMatchObject({
      store_id: 'nexus0test',
      store_passwd: 'secret@ssl',
      total_amount: '783750.00',
      currency: 'BDT',
      tran_id: 'NXABC',
      ipn_url: 'https://erp/i',
      shipping_method: 'NO',
      product_profile: 'non-physical-goods',
    });
  });

  it('a refused session, the validation answer and the query', async () => {
    const refused = new SslCommerzAdapter(
      config,
      fake([{ status: 'FAILED', failedreason: 'Store Credential Error' }]),
    );
    await expect(
      refused.createSession({
        amount: '10',
        tranId: 'X',
        successUrl: '',
        failUrl: '',
        cancelUrl: '',
        ipnUrl: '',
        customer: { name: '', email: '', phone: '', address: '', city: '' },
        productName: '',
      }),
    ).rejects.toBeInstanceOf(GatewayError);
    calls.length = 0;
    const live = new SslCommerzAdapter(
      { ...config, mode: 'live' },
      fake([
        {
          status: 'VALID',
          tran_id: 'NXABC',
          val_id: 'V1',
          amount: '783750.00',
          currency_type: 'BDT',
          bank_tran_id: 'B1',
          card_type: 'BKASH-BKash',
          store_amount: '764156.25',
          risk_level: '0',
        },
        {
          APIConnect: 'DONE',
          no_of_trans_found: 1,
          element: [{ status: 'VALID', tran_id: 'NXABC', val_id: 'V1' }],
        },
      ]),
    );
    const v = await live.validate('V1');
    expect(calls[0]!.url).toMatch(
      /^https:\/\/securepay\.sslcommerz\.com\/validator\/api\/validationserverAPI\.php\?val_id=V1&/,
    );
    expect(v).toMatchObject({
      status: 'VALID',
      tranId: 'NXABC',
      amount: '783750.00',
      currency: 'BDT',
      riskLevel: 0,
    });
    const q = await live.query('NXABC');
    expect(q).toMatchObject({ connected: true, message: 'DONE' });
    expect(q.found[0]).toMatchObject({ status: 'VALID', valId: 'V1' });
  });
});

describe('manifest', () => {
  it('is valid', () => {
    const parsed = ModuleManifestSchema.safeParse(manifest);
    expect(parsed.success, JSON.stringify(parsed.error?.issues.slice(0, 3))).toBe(true);
  });
});
