// Mock of the banking API for browser flows (P4-04, P4-05): bank accounts, the cheque register
// and its actions, statement CSV import and reconciliation. Parsing, match suggestions and the
// summary use the REAL pure rules of @nexus/module-accounting, so the screens see what erp-api
// would answer; erp-api's test/api/banking.test.ts covers the database side.
import {
  addDays,
  type BankAccountSummary,
  type Cheque,
  Decimal,
  type Reconciliation,
  type StatementLine,
  todayIn,
  toMoneyString,
} from '@nexus/contracts';
import {
  guessColumns,
  isPdc,
  parseStatement,
  reconciliationSummary,
  suggestMatches,
} from '@nexus/module-accounting';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const TODAY = todayIn();
/** The seeded post-dated cheque's date. */
export const PDC_DATE = addDays(TODAY, 20);
const PARTY = uuid(0xd001);

type BookRow = Reconciliation['book'][number];
type Matched = Reconciliation['matched'][number];
type StatementRow = StatementLine & { lineNo: number };

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string, rule?: string) =>
  json(route, status, {
    error: { code, message, ...(rule ? { rule } : {}), requestId: 'req_e2e' },
  });

const cheque = (n: number, patch: Partial<Cheque>): Cheque => ({
  id: uuid(0x7000 + n),
  direction: 'received',
  mode: 'in_hand',
  status: 'pending',
  pdc: false,
  chequeNo: String(7654320 + n),
  chequeDate: TODAY,
  amount: '250000.00',
  partyId: PARTY,
  partyName: 'Karim Ahmed',
  drawerBank: 'Islami Bank',
  bankAccountId: null,
  bankName: null,
  bankAccountNo: null,
  chequeBookId: null,
  counterAccountId: null,
  voucherId: uuid(0x7100 + n),
  voucherDocNo: `RV-2026-27-0000${n}`,
  clearVoucherId: null,
  clearDocNo: null,
  undoVoucherId: null,
  undoDocNo: null,
  chargesVoucherId: null,
  receivedOn: TODAY,
  clearedOn: null,
  bouncedOn: null,
  cancelledOn: null,
  reason: null,
  narration: null,
  version: 1,
  ...patch,
});

export class MockBanking {
  banks: BankAccountSummary[] = [
    {
      id: uuid(0xba01),
      bankName: 'Dutch-Bangla Bank',
      branchName: 'Motijheel',
      accountNo: '101.110.12345',
      currency: 'BDT',
      active: true,
      accountId: uuid(0xa001),
      accountCode: '1111',
      accountName: 'Bank — current account',
      accountNameBn: 'ব্যাংক — চলতি হিসাব',
      bookBalance: '37500.00',
      chequeBooks: [
        {
          id: uuid(0xbb01),
          prefix: 'CA',
          firstNo: 1000001,
          lastNo: 1000050,
          nextNo: 1000004,
          active: true,
          leavesLeft: 47,
          nextLeaf: 'CA1000004',
        },
      ],
    },
  ];
  cheques: Cheque[] = [
    cheque(1, {}),
    cheque(2, { chequeNo: '7654322', chequeDate: PDC_DATE, amount: '150000.00' }),
    cheque(3, {
      direction: 'issued',
      mode: 'direct',
      chequeNo: 'CA1000003',
      partyName: 'Rupali Steel',
      amount: '12500.00',
      bankAccountId: uuid(0xba01),
      bankName: 'Dutch-Bangla Bank',
      drawerBank: null,
      voucherDocNo: 'PV-2026-27-00007',
    }),
  ];
  book: BookRow[] = [
    {
      id: uuid(0x1e01),
      postingDate: '2026-12-02',
      docNo: 'RV-2026-27-00011',
      voucherId: uuid(0x1f01),
      narration: 'Instalment 3 — Lake View A-5',
      debit: '50000.00',
      credit: '0.00',
      chequeNo: '555001',
    },
    {
      id: uuid(0x1e02),
      postingDate: '2026-12-03',
      docNo: 'PV-2026-27-00007',
      voucherId: uuid(0x1f02),
      narration: 'Rupali Steel',
      debit: '0.00',
      credit: '12500.00',
      chequeNo: 'CA1000003',
    },
  ];
  statement: StatementRow[] = [];
  matched: (Matched & { entry: BookRow })[] = [];
  statements: Reconciliation['statements'] = [];
  bookBalance = '37500.00';
  posted = 0;

  claims(path: string) {
    return path.startsWith('/accounting/banks') || path.startsWith('/accounting/cheques');
  }

  private list(query: URLSearchParams) {
    const q = (query.get('q') ?? '').toLowerCase();
    return this.cheques
      .map((c) => ({ ...c, pdc: isPdc(c, TODAY) }))
      .filter(
        (c) =>
          (!query.get('direction') || c.direction === query.get('direction')) &&
          (!query.get('status') || c.status === query.get('status')) &&
          (!query.get('pdc') || c.pdc) &&
          (!query.get('bankAccountId') || c.bankAccountId === query.get('bankAccountId')) &&
          (!q ||
            `${c.chequeNo} ${c.partyName ?? ''} ${c.drawerBank ?? ''}`.toLowerCase().includes(q)),
      );
  }

  private reconciliation(asOf: string): Reconciliation {
    const book = this.book.filter((b) => b.postingDate <= asOf);
    const lines = this.statement.filter((l) => l.txnDate <= asOf);
    const last = [...lines].reverse().find((l) => l.balance !== null);
    return {
      bankAccountId: this.banks[0]!.id,
      asOf,
      book,
      matched: this.matched.map((m) => {
        const out: Partial<typeof m> = { ...m };
        delete out.entry;
        return out as Matched;
      }),
      statement: lines.map((l) => {
        const out: Partial<StatementRow> = { ...l };
        delete out.lineNo;
        return out as StatementLine;
      }),
      suggestions: suggestMatches(book, lines),
      summary: reconciliationSummary({
        bookBalance: this.bookBalance,
        uncleared: book,
        statementBalance: last?.balance ?? this.statements[0]?.closingBalance ?? null,
      }),
      statements: this.statements,
    };
  }

  private matchOne(ledgerEntryId: string, statementLineId: string | null, clearedOn: string) {
    const entry = this.book.find((b) => b.id === ledgerEntryId)!;
    const line = this.statement.find((l) => l.id === statementLineId);
    this.book = this.book.filter((b) => b.id !== ledgerEntryId);
    if (line) this.statement = this.statement.filter((l) => l.id !== line.id);
    this.matched.unshift({
      ledgerEntryId,
      postingDate: entry.postingDate,
      docNo: entry.docNo,
      narration: entry.narration,
      debit: entry.debit,
      credit: entry.credit,
      clearedOn: line?.txnDate ?? clearedOn,
      statementLineId: line?.id ?? null,
      statementText: line?.description ?? null,
      entry,
    });
    if (line) {
      const st = this.statements.find((s) => s.id === line.statementId);
      if (st) st.matched += 1;
    }
    for (const c of this.cheques)
      if (c.chequeNo === entry.chequeNo && c.status === 'pending') c.status = 'cleared';
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    const b = (body ?? {}) as Record<string, unknown>;
    if (path === '/accounting/banks') return json(route, 200, { items: this.banks });
    if (path === '/accounting/cheques' && method === 'GET')
      return json(route, 200, { items: this.list(query) });

    if (path === '/accounting/cheques/receive' || path === '/accounting/cheques/issue') {
      const issued = path.endsWith('issue');
      const no = issued ? (b['chequeNo'] as string) || 'CA1000004' : String(b['chequeNo']);
      const c = cheque(this.cheques.length + 10, {
        id: uuid(0x7200 + this.cheques.length),
        direction: issued ? 'issued' : 'received',
        mode: issued ? 'direct' : 'in_hand',
        chequeNo: no,
        chequeDate: String(b['chequeDate']),
        amount: String(b['amount']),
        partyName: b['partyId'] ? 'Desco Ltd' : null,
        drawerBank: (b['drawerBank'] as string | null) ?? null,
        receivedOn: String(b[issued ? 'issuedOn' : 'receivedOn']),
        voucherDocNo: issued ? 'PV-2026-27-00020' : 'RV-2026-27-00020',
      });
      c.pdc = isPdc(c, TODAY);
      this.cheques.push(c);
      return json(route, 201, { cheque: c });
    }
    const m = /^\/accounting\/cheques\/([^/]+)\/(clear|bounce|cancel)$/.exec(path);
    if (m) {
      const c = this.cheques.find((x) => x.id === m[1]);
      if (!c) return error(route, 404, 'NOT_FOUND', 'Cheque not found');
      if (c.version !== b['version'])
        return error(route, 409, 'VERSION_CONFLICT', 'Someone else changed this cheque');
      const date = (b['date'] as string | undefined) ?? TODAY;
      if (m[2] === 'clear' && date < c.chequeDate) {
        return error(
          route,
          422,
          'BUSINESS_RULE',
          `Cheque ${c.chequeNo} is dated ${c.chequeDate}: it can't clear before then`,
          'pdc_not_due',
        );
      }
      c.status = m[2] === 'clear' ? 'cleared' : m[2] === 'bounce' ? 'bounced' : 'cancelled';
      c.version += 1;
      if (m[2] !== 'clear') c.reason = String(b['reason']);
      if (m[2] === 'clear') c.clearDocNo = 'RV-2026-27-00021';
      else c.undoDocNo = 'RV-2026-27-00022';
      return json(route, 200, { cheque: { ...c, pdc: isPdc(c, TODAY) } });
    }

    const bank = /^\/accounting\/banks\/([^/]+)\/(.+)$/.exec(path);
    if (bank) {
      const rest = bank[2]!;
      if (rest === 'reconciliation')
        return json(route, 200, this.reconciliation(query.get('asOf') ?? TODAY));
      if (rest === 'statements' && method === 'POST') {
        const csv = String(b['csv']);
        const headers = parseStatement(csv, { date: '' }, 'dmy').headers;
        const columns =
          (b['columns'] as Parameters<typeof parseStatement>[1] | undefined) ??
          (guessColumns(headers) as Parameters<typeof parseStatement>[1]);
        const parsed = parseStatement(csv, columns, (b['dateFormat'] as 'dmy') ?? 'dmy');
        const lines = parsed.lines.map((l) => ({ ...l, duplicate: false }));
        let statementId: string | null = null;
        if (b['commit'] === true) {
          statementId = uuid(0x5700 + this.statements.length);
          this.statements.unshift({
            id: statementId,
            fileName: (b['fileName'] as string | null) ?? null,
            from: parsed.from!,
            to: parsed.to!,
            lineCount: lines.length,
            matched: 0,
            closingBalance: parsed.closingBalance,
            createdAt: '2026-12-05T06:00:00.000Z',
          });
          lines.forEach((l, i) =>
            this.statement.push({
              id: uuid(0x5800 + this.statement.length),
              statementId: statementId!,
              lineNo: i + 1,
              txnDate: l.txnDate,
              description: l.description,
              reference: l.reference,
              withdrawal: l.withdrawal,
              deposit: l.deposit,
              balance: l.balance,
            }),
          );
        }
        return json(route, b['commit'] === true ? 201 : 200, {
          ...parsed,
          columns,
          lines,
          duplicates: 0,
          statementId,
        });
      }
      if (rest === 'reconcile') {
        const matches = b['matches'] as {
          ledgerEntryId: string;
          statementLineId?: string | null;
          clearedOn?: string | null;
        }[];
        for (const x of matches)
          this.matchOne(x.ledgerEntryId, x.statementLineId ?? null, x.clearedOn ?? TODAY);
        return json(route, 200, { reconciled: matches.length });
      }
      if (rest === 'unreconcile') {
        const ids = b['ledgerEntryIds'] as string[];
        for (const id of ids) {
          const m2 = this.matched.find((x) => x.ledgerEntryId === id);
          if (!m2) continue;
          this.matched = this.matched.filter((x) => x !== m2);
          this.book.push(m2.entry);
        }
        return json(route, 200, { unreconciled: ids.length });
      }
      const post = /^statement-lines\/([^/]+)\/post$/.exec(rest);
      if (post) {
        const line = this.statement.find((l) => l.id === post[1])!;
        this.posted += 1;
        const entry: BookRow = {
          id: uuid(0x1e90 + this.posted),
          postingDate: line.txnDate,
          docNo: `PV-2026-27-0003${this.posted}`,
          voucherId: uuid(0x1f90 + this.posted),
          narration: line.description,
          debit: line.deposit,
          credit: line.withdrawal,
          chequeNo: null,
        };
        this.book.push(entry);
        this.bookBalance = toMoneyString(
          new Decimal(this.bookBalance).minus(line.withdrawal).plus(line.deposit),
        );
        this.matchOne(entry.id, line.id, line.txnDate);
        return json(route, 201, { voucherId: entry.voucherId, docNo: entry.docNo });
      }
    }
    return error(route, 404, 'NOT_FOUND', 'Route not found');
  }
}
