// Mock of the fund-book API (P5b-01) for browser flows: the company's books (its own and one
// project joint account, a `fund` book), the joint account's chart from the REAL
// `PROJECT_JOINT_ACCOUNT` template, and inter-book transfers that post a payment voucher in the
// paying book and a receipt voucher in the receiving book on approval. erp-api's
// test/api/fund-books.test.ts covers the database side (same-book triggers, consolidation).
import type { AccountPickerItem, Book, InterBookTransfer } from '@nexus/contracts';
import { Decimal } from '@nexus/contracts';
import { PROJECT_JOINT_ACCOUNT } from '@nexus/module-accounting';
import type { Route } from '@playwright/test';

import { DEVELOPERS, meFixture } from '../test/fixtures/me';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const NOW = '2026-12-07T06:00:00.000Z';
/** Someone else in the company: their drafts can be approved by the signed-in user. */
const OTHER_USER = uuid(0x5eed);
const ME = meFixture().user.id;

export const OWN_BOOK: Book = {
  id: DEVELOPERS.id,
  code: DEVELOPERS.code,
  name: DEVELOPERS.name,
  kind: 'company',
  parentCompanyId: null,
  projectId: null,
  closedAt: null,
};
export const FUND_BOOK: Book = {
  id: uuid(0xfb01),
  code: 'GH-LV',
  name: 'Lake View Group',
  kind: 'fund',
  parentCompanyId: DEVELOPERS.id,
  projectId: uuid(0xfb02),
  closedAt: null,
};

const FUND_ACCOUNTS: AccountPickerItem[] = PROJECT_JOINT_ACCOUNT.accounts.map((a, i) => ({
  id: uuid(0xfa00 + i),
  code: a.code,
  name: a.name,
  nameBn: a.nameBn,
  accountType: a.type,
  parentId: null,
  isGroup: a.group === true,
  control: a.control ?? 'none',
  cashBank: a.cashBank ?? 'none',
  requiresCostCenter: a.costCenter === true,
  active: true,
}));
const fundAccount = (code: string) => FUND_ACCOUNTS.find((a) => a.code === code)!;
const ref = (a: { id: string; code: string; name: string }) => ({
  id: a.id,
  code: a.code,
  name: a.name,
});

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });

export class MockFundBooks {
  readonly calls: { action: string; body: unknown }[] = [];
  private voucherNo = 0;
  readonly transfers: InterBookTransfer[];

  /** `accounts`: the company book's postable accounts (the accounting mock's chart). */
  constructor(private readonly accounts: readonly AccountPickerItem[]) {
    const bank = accounts.find((a) => a.cashBank === 'bank')!;
    const clearing = accounts.find((a) => a.code === '5403') ?? accounts[0]!;
    this.transfers = [
      this.transfer({
        no: 1,
        amount: '250000.00',
        purpose: 'Support for piling work',
        createdBy: OTHER_USER,
        fromAccount: ref(bank),
        fromCounterAccount: ref(clearing),
      }),
    ];
  }

  private transfer(x: {
    no: number;
    amount: string;
    purpose: string;
    createdBy: string;
    fromAccount: InterBookTransfer['fromAccount'];
    fromCounterAccount: InterBookTransfer['fromCounterAccount'];
    toAccount?: InterBookTransfer['toAccount'];
    toCounterAccount?: InterBookTransfer['toCounterAccount'];
    transferDate?: string;
  }): InterBookTransfer {
    return {
      id: uuid(0xfe00 + x.no),
      docNo: `IBT-2026-27-${String(x.no).padStart(5, '0')}`,
      version: 1,
      fromBook: OWN_BOOK,
      toBook: FUND_BOOK,
      transferDate: x.transferDate ?? '2026-12-06',
      amount: x.amount,
      purpose: x.purpose,
      fromAccount: x.fromAccount,
      fromCounterAccount: x.fromCounterAccount,
      toAccount: x.toAccount ?? ref(fundAccount('1111')),
      toCounterAccount: x.toCounterAccount ?? ref(fundAccount('3101')),
      status: 'draft',
      createdBy: x.createdBy,
      createdAt: NOW,
      approvedBy: null,
      approvedAt: null,
      fromVoucher: null,
      toVoucher: null,
      sourceEntity: null,
      sourceId: null,
      cancelReason: null,
    };
  }

  claims(path: string) {
    return (
      path.startsWith('/accounting/books') || path.startsWith('/accounting/inter-book-transfers')
    );
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    const me = ME;
    if (path === '/accounting/books') return json(route, 200, { items: [OWN_BOOK, FUND_BOOK] });
    if (path === `/accounting/books/${FUND_BOOK.id}/accounts`)
      return json(route, 200, {
        book: FUND_BOOK,
        items: FUND_ACCOUNTS.filter((a) => !a.isGroup),
        defaults: { accountId: fundAccount('1111').id, counterAccountId: fundAccount('3101').id },
      });
    const base = '/accounting/inter-book-transfers';
    if (path === base && method === 'GET') {
      const status = query.get('status');
      return json(route, 200, {
        items: this.transfers.filter((x) => !status || x.status === status),
      });
    }
    if (path === base && method === 'POST') {
      this.calls.push({ action: 'create', body });
      const b = body as Record<string, string>;
      const pick = (id: string | undefined, list: readonly AccountPickerItem[]) => {
        const a = list.find((x) => x.id === id);
        return a ? ref(a) : undefined;
      };
      const from = pick(b['fromAccountId'], this.accounts);
      if (!from) return error(route, 400, 'VALIDATION_FAILED', 'Choose the paying account');
      const x = this.transfer({
        no: this.transfers.length + 1,
        amount: new Decimal(b['amount']!).toFixed(2),
        purpose: b['purpose']!,
        createdBy: me,
        transferDate: b['transferDate']!,
        fromAccount: from,
        fromCounterAccount:
          pick(b['fromCounterAccountId'], this.accounts) ??
          ref(this.accounts.find((a) => a.code === '5403') ?? this.accounts[0]!),
        ...(pick(b['toAccountId'], FUND_ACCOUNTS)
          ? { toAccount: pick(b['toAccountId'], FUND_ACCOUNTS)! }
          : {}),
      });
      this.transfers.unshift(x);
      return json(route, 201, { transfer: x });
    }
    const m = /^\/accounting\/inter-book-transfers\/([0-9a-f-]{36})\/(approve|cancel)$/.exec(path);
    const x = m ? this.transfers.find((t) => t.id === m[1]) : undefined;
    if (!m || !x) return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
    this.calls.push({ action: m[2]!, body });
    const { version, reason } = body as { version: number; reason?: string };
    if (version !== x.version)
      return error(route, 409, 'VERSION_CONFLICT', 'Someone else changed it');
    if (x.status !== 'draft') return error(route, 422, 'BUSINESS_RULE', 'Only a draft can change');
    if (m[2] === 'approve') {
      if (x.createdBy === me)
        return error(route, 422, 'BUSINESS_RULE', 'Someone other than the drafter must approve');
      const voucher = (prefix: string) => ({
        id: uuid(0xfd00 + (this.voucherNo += 1)),
        docNo: `${prefix}-2026-27-${String(this.voucherNo).padStart(5, '0')}`,
      });
      Object.assign(x, {
        status: 'posted',
        version: x.version + 1,
        approvedBy: me,
        approvedAt: NOW,
        fromVoucher: voucher('PV'),
        toVoucher: voucher('RV'),
      });
    } else {
      Object.assign(x, {
        status: 'cancelled',
        version: x.version + 1,
        cancelReason: reason ?? null,
      });
    }
    return json(route, 200, { transfer: x });
  }
}
