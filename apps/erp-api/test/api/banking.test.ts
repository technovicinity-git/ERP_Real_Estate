// Banking (P4-04 AC: cheque lifecycle tests; P4-05: bank reconciliation, manual + CSV import).
// Received cheques: in hand → cleared (Dr bank / Cr cheques in hand) | bounced (receipt reversed,
// bank charges) | cancelled; post-dated cheques can't clear early. Issued cheques: leaves from
// the cheque book, spoiled leaves, clear = reconciled, bounce/cancel = payment reversed.
// Cheques written on voucher bank lines join the register; reversing such a voucher cancels them.
// Reconciliation: statement CSV preview/import with duplicates, match suggestions, matching
// clears direct cheques, posting an unmatched bank line, summary difference zero.
import { todayIn } from '@nexus/contracts';
import { type RepoContext, withTenant } from '@nexus/db';
import type { AccountingService } from '@nexus/module-accounting';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { expectError } from '../support/app.js';
import {
  ADMIN,
  type AuthWorld,
  Browser,
  buildAuthApp,
  SALES,
  startAuthWorld,
} from '../support/auth.js';

let world: AuthWorld;
let admin: Browser;
let salma: Browser;
let accounting: AccountingService;
const acc = new Map<string, string>();
let partyId: string;
let supplierId: string;
let bank1: string; // 1111 current account (has a cheque book)
let bank2: string; // 1112 collection account (reconciliation)
let bookId: string;
const TODAY = todayIn();

const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

interface Cheque {
  id: string;
  status: string;
  mode: string;
  direction: string;
  pdc: boolean;
  chequeNo: string;
  version: number;
  voucherId: string | null;
  clearVoucherId: string | null;
  undoVoucherId: string | null;
  chargesVoucherId: string | null;
  bankAccountId: string | null;
}

const repoOf = (tx: RepoContext['tx']): RepoContext => ({
  tx,
  tenantId: world.tenantId,
  companyId: world.companyId,
  companyIds: [world.companyId],
  userId: null,
});
const inTx = <T>(fn: (repo: RepoContext) => Promise<T>) =>
  withTenant({ db: world.app.db, tenantId: world.tenantId }, (tx) => fn(repoOf(tx)));

const balance = (accountId: string) =>
  inTx(async (repo) => {
    const rows = await repo.tx.execute<{ bal: string }>(
      sql`select coalesce(sum(debit - credit), 0)::numeric(18,2)::text as bal from acc_ledger_entries where account_id = ${accountId}`,
    );
    return rows.rows[0]!.bal;
  });

const cheque = (res: { status: number; body: unknown }, status = 200) => {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  return (res.body as { cheque: Cheque }).cheque;
};

const voucherStatus = async (id: string) =>
  ((await admin.get(`/e/accounting.voucher/${id}`)).body as { data: { status: string } }).data
    .status;

async function grant(userId: string, keys: string[]) {
  const role = await admin.post('/admin/roles', {
    key: `r_${Math.random().toString(36).slice(2, 8)}`,
    name: { en: 'R' },
  });
  const id = (role.body as { id: string }).id;
  expect(
    (
      await admin.put(`/admin/roles/${id}/permissions`, {
        grants: keys.map((key) => ({ key, scope: 'all' })),
      })
    ).status,
  ).toBe(200);
  expect(
    (await admin.post(`/admin/users/${userId}/roles`, { roleId: id, companyId: null })).status,
  ).toBe(200);
}

beforeAll(async () => {
  world = await startAuthWorld();
  await world.owner.db.execute(sql`update users set must_change_password = false`);
  const built = await buildAuthApp(world);
  accounting = built.accounting!;
  admin = new Browser(built.app);
  admin.ip = '203.0.113.70';
  expect((await admin.login(ADMIN.username, ADMIN.password)).status).toBe(200);
  await grant(world.salesId, ['acc.cheque.read', 'acc.cheque.create']);
  salma = new Browser(built.app);
  salma.ip = '203.0.113.71';
  expect((await salma.login(SALES.username, SALES.password)).status).toBe(200);

  expect((await admin.post('/accounting/setup', {})).status).toBe(200);
  const accounts = (await admin.get('/accounting/accounts')).body as {
    items: { id: string; code: string }[];
  };
  for (const a of accounts.items) acc.set(a.code, a.id);
  const p = await admin.post('/e/core_admin.party', {
    code: 'C-101',
    name: 'Karim Ahmed',
    party_type: 'customer',
  });
  partyId = (p.body as { data: { id: string } }).data.id;
  const s = await admin.post('/e/core_admin.party', {
    code: 'S-201',
    name: 'Rupali Steel',
    party_type: 'supplier',
  });
  supplierId = (s.body as { data: { id: string } }).data.id;
});

afterAll(async () => {
  await world?.close();
});

describe('bank accounts and cheque books (P4-04)', () => {
  it('a bank account posts to an active bank ledger account, once', async () => {
    const cash = await admin.post('/e/accounting.bank_account', {
      bank_name: 'Sonali Bank',
      account_id: acc.get('1101'),
    });
    const details = expectError(cash, 400, 'VALIDATION_FAILED').details ?? [];
    expect(details.map((d) => d.code)).toContain('not_bank_account');

    const b1 = await admin.post('/e/accounting.bank_account', {
      bank_name: 'Dutch-Bangla Bank',
      branch_name: 'Motijheel',
      account_no: '101.110.12345',
      account_id: acc.get('1111'),
    });
    expect(b1.status, JSON.stringify(b1.body)).toBe(201);
    bank1 = (b1.body as { data: { id: string } }).data.id;
    const dup = await admin.post('/e/accounting.bank_account', {
      bank_name: 'Again',
      account_id: acc.get('1111'),
    });
    expect((expectError(dup, 400, 'VALIDATION_FAILED').details ?? [])[0]?.code).toBe('duplicate');
    const b2 = await admin.post('/e/accounting.bank_account', {
      bank_name: 'BRAC Bank',
      account_no: '1501.2020.555',
      account_id: acc.get('1112'),
    });
    expect(b2.status, JSON.stringify(b2.body)).toBe(201);
    bank2 = (b2.body as { data: { id: string } }).data.id;
  });

  it('a cheque book starts at its first leaf (next leaf is read-only); ranges may not overlap', async () => {
    const owned = await admin.post('/e/accounting.cheque_book', {
      bank_account_id: bank1,
      first_no: 1,
      last_no: 10,
      next_no: 5,
    });
    expect((expectError(owned, 400, 'VALIDATION_FAILED').details ?? [])[0]?.code).toBe('read_only');
    const res = await admin.post('/e/accounting.cheque_book', {
      bank_account_id: bank1,
      prefix: 'CA',
      first_no: 1000001,
      last_no: 1000010,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const book = (res.body as { data: { id: string; next_no: number } }).data;
    bookId = book.id;
    expect(book.next_no).toBe(1000001);
    const overlap = await admin.post('/e/accounting.cheque_book', {
      bank_account_id: bank1,
      prefix: 'CA',
      first_no: 1000005,
      last_no: 1000020,
    });
    expect((expectError(overlap, 400, 'VALIDATION_FAILED').details ?? [])[0]?.code).toBe('overlap');
    const banks = (await admin.get('/accounting/banks')).body as {
      items: { id: string; chequeBooks: { nextLeaf: string; leavesLeft: number }[] }[];
    };
    expect(banks.items.find((b) => b.id === bank1)?.chequeBooks[0]).toMatchObject({
      nextLeaf: 'CA1000001',
      leavesLeft: 10,
    });
  });
});

describe('received cheques (P4-04 lifecycle)', () => {
  const receive = (extra: Record<string, unknown> = {}) =>
    admin.post('/accounting/cheques/receive', {
      chequeNo: '7654321',
      chequeDate: TODAY,
      amount: '250000.00',
      counterAccountId: acc.get('1121'),
      partyId,
      drawerBank: 'Islami Bank',
      receivedOn: TODAY,
      ...extra,
    });

  it('receive → in hand (Dr cheques in hand / Cr customer) → clear (Dr bank / Cr in hand)', async () => {
    const inHandBefore = await balance(acc.get('1123')!);
    const c = cheque(await receive(), 201);
    expect(c).toMatchObject({
      direction: 'received',
      mode: 'in_hand',
      status: 'pending',
      pdc: false,
    });
    expect(await voucherStatus(c.voucherId!)).toBe('posted');
    expect(Number(await balance(acc.get('1123')!)) - Number(inHandBefore)).toBe(250000);
    const party = await inTx((repo) => accounting.partyBalance(repo, partyId));
    expect(party).toBe('-250000.00');

    // Stale version → conflict; deposit account needed.
    expectError(
      await admin.post(`/accounting/cheques/${c.id}/clear`, { date: TODAY, version: 99 }),
      409,
      'VERSION_CONFLICT',
    );
    expectError(
      await admin.post(`/accounting/cheques/${c.id}/clear`, { date: TODAY, version: c.version }),
      400,
      'VALIDATION_FAILED',
    );
    const bankBefore = await balance(acc.get('1111')!);
    const cleared = cheque(
      await admin.post(`/accounting/cheques/${c.id}/clear`, {
        date: TODAY,
        bankAccountId: bank1,
        version: c.version,
      }),
    );
    expect(cleared).toMatchObject({ status: 'cleared', bankAccountId: bank1 });
    expect(cleared.clearVoucherId).toBeTruthy();
    expect(Number(await balance(acc.get('1111')!)) - Number(bankBefore)).toBe(250000);
    expect(await balance(acc.get('1123')!)).toBe(inHandBefore);
    // A cleared cheque is final; its receipt can't be reversed under it.
    expectError(
      await admin.post(`/accounting/cheques/${c.id}/bounce`, {
        date: TODAY,
        reason: 'x',
        version: cleared.version,
      }),
      409,
      'INVALID_STATE',
    );
    await expect(
      inTx((repo) => accounting.reverse(repo, c.voucherId!, 'mistake')),
    ).rejects.toMatchObject({ code: 'BUSINESS_RULE', rule: 'cheque_cleared' });
  });

  it('bounce reverses the receipt and books the bank charges', async () => {
    const c = cheque(await receive({ chequeNo: '7654322', bankAccountId: bank1 }), 201);
    const chargesBefore = await balance(acc.get('5401')!);
    const bounced = cheque(
      await admin.post(`/accounting/cheques/${c.id}/bounce`, {
        date: TODAY,
        reason: 'Insufficient funds',
        charges: '230.00',
        version: c.version,
      }),
    );
    expect(bounced).toMatchObject({ status: 'bounced' });
    expect(bounced.undoVoucherId).toBeTruthy();
    expect(bounced.chargesVoucherId).toBeTruthy();
    expect(await voucherStatus(c.voucherId!)).toBe('reversed');
    expect(Number(await balance(acc.get('5401')!)) - Number(chargesBefore)).toBe(230);
    // Only the first (cleared) cheque still counts for the customer.
    expect(await inTx((repo) => accounting.partyBalance(repo, partyId))).toBe('-250000.00');
  });

  it('a post-dated cheque is listed as PDC, cannot clear before its date and can be cancelled', async () => {
    const date = addDays(TODAY, 20);
    const c = cheque(await receive({ chequeNo: '7654323', chequeDate: date }), 201);
    expect(c.pdc).toBe(true);
    const pdc = (await admin.get('/accounting/cheques?pdc=1')).body as { items: Cheque[] };
    expect(pdc.items.map((i) => i.id)).toEqual([c.id]);
    const early = expectError(
      await admin.post(`/accounting/cheques/${c.id}/clear`, {
        date: TODAY,
        bankAccountId: bank1,
        version: c.version,
      }),
      422,
      'BUSINESS_RULE',
    );
    expect(early.rule).toBe('pdc_not_due');
    expectError(
      await admin.post(`/accounting/cheques/${c.id}/cancel`, { reason: '', version: c.version }),
      400,
      'VALIDATION_FAILED',
    );
    const cancelled = cheque(
      await admin.post(`/accounting/cheques/${c.id}/cancel`, {
        reason: 'Returned to customer',
        version: c.version,
      }),
    );
    expect(cancelled).toMatchObject({ status: 'cancelled', pdc: false });
    expect(await voucherStatus(c.voucherId!)).toBe('reversed');
    expect(await inTx((repo) => accounting.partyBalance(repo, partyId))).toBe('-250000.00');
  });

  it('needs acc.cheque.* keys: receive allowed, bounce refused', async () => {
    const res = await salma.post('/accounting/cheques/receive', {
      chequeNo: '1',
      chequeDate: TODAY,
      amount: '10.00',
      counterAccountId: acc.get('1121'),
      partyId,
      receivedOn: TODAY,
    });
    const c = cheque(res, 201);
    expectError(
      await salma.post(`/accounting/cheques/${c.id}/bounce`, {
        date: TODAY,
        reason: 'x',
        version: c.version,
      }),
      403,
      'FORBIDDEN',
    );
    expect((await salma.get('/accounting/cheques?direction=received')).status).toBe(200);
  });
});

describe('issued cheques (P4-04 lifecycle)', () => {
  const issue = (extra: Record<string, unknown> = {}) =>
    admin.post('/accounting/cheques/issue', {
      bankAccountId: bank1,
      chequeDate: TODAY,
      amount: '80000.00',
      counterAccountId: acc.get('2101'),
      partyId: supplierId,
      issuedOn: TODAY,
      ...extra,
    });

  it('takes the next leaf, refuses a used number, and spoiled leaves keep the book complete', async () => {
    const c = cheque(await issue(), 201);
    expect(c).toMatchObject({ direction: 'issued', mode: 'direct', chequeNo: 'CA1000001' });
    expect(await voucherStatus(c.voucherId!)).toBe('posted');
    const again = expectError(await issue({ chequeNo: 'CA1000001' }), 422, 'BUSINESS_RULE');
    expect(again.rule).toBe('cheque_no_used');
    const outside = expectError(await issue({ chequeNo: 'CA2000001' }), 422, 'BUSINESS_RULE');
    expect(outside.rule).toBe('leaf_not_in_book');
    const spoiled = cheque(
      await admin.post('/accounting/cheques/spoil', { bankAccountId: bank1, reason: 'Misprint' }),
      201,
    );
    expect(spoiled).toMatchObject({ chequeNo: 'CA1000002', mode: 'spoiled', status: 'cancelled' });
    expect(cheque(await issue(), 201).chequeNo).toBe('CA1000003');
    const noBook = expectError(await issue({ bankAccountId: bank2 }), 422, 'BUSINESS_RULE');
    expect(noBook.rule).toBe('no_cheque_leaves');
  });

  it('clear = the bank entry is reconciled; bounce and cancel reverse the payment', async () => {
    const a = cheque(await issue({ amount: '1500.00' }), 201);
    const cleared = cheque(
      await admin.post(`/accounting/cheques/${a.id}/clear`, { date: TODAY, version: a.version }),
    );
    expect(cleared.status).toBe('cleared');
    expect(cleared.clearVoucherId).toBeNull();
    const rec = (await admin.get(`/accounting/banks/${bank1}/reconciliation`)).body as {
      book: { voucherId: string }[];
    };
    expect(rec.book.map((e) => e.voucherId)).not.toContain(a.voucherId);

    const b = cheque(await issue({ amount: '2500.00' }), 201);
    const bankBefore = await balance(acc.get('1111')!);
    const bounced = cheque(
      await admin.post(`/accounting/cheques/${b.id}/bounce`, {
        date: TODAY,
        reason: 'Signature mismatch',
        version: b.version,
      }),
    );
    expect(bounced.status).toBe('bounced');
    expect(Number(await balance(acc.get('1111')!)) - Number(bankBefore)).toBe(2500);

    const d = cheque(await issue({ amount: '3500.00' }), 201);
    const stopped = cheque(
      await admin.post(`/accounting/cheques/${d.id}/cancel`, {
        reason: 'Payment stopped',
        version: d.version,
      }),
    );
    expect(stopped.status).toBe('cancelled');
    expect(await voucherStatus(d.voucherId!)).toBe('reversed');
  });

  it('a cheque on a voucher bank line joins the register; reversing the voucher cancels it', async () => {
    const posted = await inTx((repo) =>
      accounting.post(repo, {
        voucherType: 'payment',
        postingDate: TODAY,
        narration: 'Cement supplier',
        lines: [
          { accountId: acc.get('5401')!, debit: '900.00' },
          { accountId: acc.get('1111')!, credit: '900.00', chequeNo: 'CA1000009' },
        ],
      }),
    );
    const list = (await admin.get('/accounting/cheques?direction=issued&q=CA1000009')).body as {
      items: (Cheque & { voucherDocNo: string })[];
    };
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({
      mode: 'direct',
      status: 'pending',
      voucherDocNo: posted.docNo,
      bankAccountId: bank1,
    });
    // A leaf out of order doesn't move the book's next leaf.
    const banks = (await admin.get('/accounting/banks')).body as {
      items: { id: string; chequeBooks: { nextLeaf: string }[] }[];
    };
    expect(banks.items.find((b) => b.id === bank1)?.chequeBooks[0]?.nextLeaf).toBe('CA1000007');
    await inTx((repo) => accounting.reverse(repo, posted.voucherId, 'Wrong supplier'));
    const after = (await admin.get('/accounting/cheques?q=CA1000009')).body as { items: Cheque[] };
    expect(after.items[0]).toMatchObject({ status: 'cancelled' });
    expect(after.items[0]!.undoVoucherId).toBeTruthy();
  });

  it('a used cheque book keeps its range start and cannot be deleted', async () => {
    const row = (await admin.get(`/e/accounting.cheque_book/${bookId}`)).body as {
      data: { version: number };
    };
    const res = await admin.patch(`/e/accounting.cheque_book/${bookId}`, {
      version: row.data.version,
      first_no: 1000002,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(422);
    expect(expectError(res, 422, 'BUSINESS_RULE').rule).toBe('cheque_book_in_use');
    const current = (await admin.get(`/e/accounting.cheque_book/${bookId}`)).body as {
      data: { version: number };
    };
    const del = await admin.delete(
      `/e/accounting.cheque_book/${bookId}?version=${current.data.version}`,
    );
    expect(del.status, JSON.stringify(del.body)).toBe(422);
    expect(expectError(del, 422, 'BUSINESS_RULE').rule).toBe('cheque_book_in_use');
  });
});

describe('bank reconciliation (P4-05)', () => {
  let receiptId: string;
  const csv = () =>
    [
      'Txn Date,Particulars,Cheque No,Withdrawal,Deposit,Balance',
      `${dmy(TODAY)},Clearing 555001,555001,,"50,000.00","50,000.00"`,
      `${dmy(TODAY)},Transfer to supplier,,"12,500.00",,"37,500.00"`,
      `${dmy(TODAY)},SMS alert charge,,115.00,,"37,385.00"`,
      `${dmy(TODAY)},Closing balance,,,,"37,385.00"`,
    ].join('\r\n');

  it('book entries on the collection account', async () => {
    const r = await inTx((repo) =>
      accounting.post(repo, {
        voucherType: 'receipt',
        postingDate: TODAY,
        partyId,
        narration: 'Instalment 3 — Lake View A-5',
        lines: [
          { accountId: acc.get('1112')!, debit: '50000.00', chequeNo: '555001' },
          { accountId: acc.get('1121')!, partyId, credit: '50000.00' },
        ],
      }),
    );
    receiptId = r.voucherId;
    await inTx((repo) =>
      accounting.post(repo, {
        voucherType: 'payment',
        postingDate: TODAY,
        narration: 'Online transfer',
        lines: [
          { accountId: acc.get('5401')!, debit: '12500.00' },
          { accountId: acc.get('1112')!, credit: '12500.00' },
        ],
      }),
    );
    const list = (await admin.get('/accounting/cheques?q=555001')).body as { items: Cheque[] };
    expect(list.items[0]).toMatchObject({
      direction: 'received',
      mode: 'direct',
      status: 'pending',
    });
  });

  it('previews a CSV (lakh separators, dd/mm/yyyy, balance rows skipped), reports bad rows', async () => {
    const preview = await admin.post(`/accounting/banks/${bank2}/statements`, {
      fileName: 'brac-dec.csv',
      csv: csv(),
      dateFormat: 'dmy',
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    const p = preview.body as {
      columns: Record<string, string>;
      lines: { deposit: string; withdrawal: string; reference: string | null }[];
      skipped: number;
      closingBalance: string;
      statementId: string | null;
    };
    expect(p.columns).toMatchObject({
      date: 'Txn Date',
      description: 'Particulars',
      reference: 'Cheque No',
      withdrawal: 'Withdrawal',
      deposit: 'Deposit',
      balance: 'Balance',
    });
    expect(p.lines).toHaveLength(3);
    expect(p.lines[0]).toMatchObject({
      deposit: '50000.00',
      withdrawal: '0.00',
      reference: '555001',
    });
    expect(p.skipped).toBe(1);
    expect(p.closingBalance).toBe('37385.00');
    expect(p.statementId).toBeNull();

    const bad = await admin.post(`/accounting/banks/${bank2}/statements`, {
      csv: `${csv()}\r\n31/02/2026,Bad date,,10.00,,`,
      dateFormat: 'dmy',
      commit: true,
    });
    expect((expectError(bad, 400, 'VALIDATION_FAILED').details ?? [])[0]?.path).toMatch(
      /^rows\.\d+\.date$/,
    );
  });

  it('imports once (a second import of the same file is all duplicates)', async () => {
    const res = await admin.post(`/accounting/banks/${bank2}/statements`, {
      fileName: 'brac-dec.csv',
      csv: csv(),
      dateFormat: 'dmy',
      commit: true,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as { statementId: string }).statementId).toBeTruthy();
    const again = await admin.post(`/accounting/banks/${bank2}/statements`, {
      csv: csv(),
      dateFormat: 'dmy',
      commit: true,
    });
    expect(expectError(again, 422, 'BUSINESS_RULE').rule).toBe('statement_empty');
  });

  it('suggests matches, matching clears the cheque, an unmatched line is posted, difference zero', async () => {
    const recRes = await admin.get(`/accounting/banks/${bank2}/reconciliation`);
    expect(recRes.status, JSON.stringify(recRes.body)).toBe(200);
    const rec = recRes.body as {
      book: { id: string; debit: string; credit: string; chequeNo: string | null }[];
      statement: { id: string; withdrawal: string; deposit: string; description: string }[];
      suggestions: { ledgerEntryId: string; statementLineId: string; reason: string }[];
      summary: { difference: string; statementBalance: string };
      statements: { id: string }[];
    };
    expect(rec.book).toHaveLength(2);
    expect(rec.statement).toHaveLength(3);
    expect(rec.suggestions).toHaveLength(2);
    const byCheque = rec.suggestions.find((s) => s.reason === 'cheque_no');
    expect(rec.book.find((b) => b.id === byCheque?.ledgerEntryId)?.chequeNo).toBe('555001');
    expect(rec.summary.statementBalance).toBe('37385.00');

    // Wrong pairing is refused.
    const deposit = rec.book.find((b) => b.debit !== '0.00')!;
    const charge = rec.statement.find((s) => s.withdrawal === '115.00')!;
    const mismatch = await admin.post(`/accounting/banks/${bank2}/reconcile`, {
      matches: [{ ledgerEntryId: deposit.id, statementLineId: charge.id }],
    });
    expect(expectError(mismatch, 422, 'BUSINESS_RULE').rule).toBe('amount_mismatch');

    const ok = await admin.post(`/accounting/banks/${bank2}/reconcile`, {
      matches: rec.suggestions.map((s) => ({
        ledgerEntryId: s.ledgerEntryId,
        statementLineId: s.statementLineId,
      })),
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect((ok.body as { reconciled: number }).reconciled).toBe(2);
    const cleared = (await admin.get('/accounting/cheques?q=555001')).body as { items: Cheque[] };
    expect(cleared.items[0]?.status).toBe('cleared');

    // A matched statement can't be deleted.
    const del = await admin.delete(
      `/accounting/banks/${bank2}/statements/${rec.statements[0]!.id}`,
    );
    expect(expectError(del, 422, 'BUSINESS_RULE').rule).toBe('statement_matched');

    const posted = await admin.post(
      `/accounting/banks/${bank2}/statement-lines/${charge.id}/post`,
      { accountId: acc.get('5401') },
    );
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const after = (await admin.get(`/accounting/banks/${bank2}/reconciliation`)).body as typeof rec;
    expect(after.book).toHaveLength(0);
    expect(after.statement).toHaveLength(0);
    expect(after.summary).toMatchObject({
      bookBalance: '37385.00',
      unclearedDeposits: '0.00',
      unpresentedPayments: '0.00',
      difference: '0.00',
    });
  });

  it('unmatching puts the entry back and the cheque to pending', async () => {
    const entry = await inTx(async (repo) => {
      const rows = await repo.tx.execute<{ id: string }>(
        sql`select id from acc_ledger_entries where voucher_id = ${receiptId} and account_id = ${acc.get('1112')!}`,
      );
      return rows.rows[0]!.id;
    });
    const res = await admin.post(`/accounting/banks/${bank2}/unreconcile`, {
      ledgerEntryIds: [entry],
    });
    expect((res.body as { unreconciled: number }).unreconciled).toBe(1);
    const c = (await admin.get('/accounting/cheques?q=555001')).body as { items: Cheque[] };
    expect(c.items[0]?.status).toBe('pending');
    const rec = (await admin.get(`/accounting/banks/${bank2}/reconciliation`)).body as {
      book: unknown[];
      statement: unknown[];
      summary: { difference: string };
    };
    expect(rec.book).toHaveLength(1);
    expect(rec.statement).toHaveLength(1);
    // The bank shows 50,000 the book still counts as uncleared.
    expect(rec.summary.difference).toBe('50000.00');
  });
});
