// Demo books (P4-07 acceptance: "totals reconcile on demo data"): a quarter of a developer's
// year on the Real Estate BD chart — opening balances, an apartment sale with collections, a
// contractor bill and payment, salaries, equipment bought, a loan repaid, bank charges and a
// late fee. Used by tests and to show the reports on a fresh instance. Posts through
// AccountingService (ledger rules, numbering and audit apply as for real postings).
import { AppError } from '@nexus/contracts';
import type { RepoContext } from '@nexus/db';
import { and, eq, isNull } from 'drizzle-orm';

import { accAccounts } from './schema.js';
import type { AccountingService, VoucherDraft } from './service.js';

export interface DemoInput {
  /** First day of the demo (an open period of an open fiscal year). */
  start: string;
  customerId: string;
  contractorId: string;
  /** The project cost centre (sales and construction need one). */
  costCenterId: string;
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Posts the demo vouchers; returns their numbers in order. */
export async function seedAccountingDemo(
  accounting: AccountingService,
  repo: RepoContext,
  input: DemoInput,
): Promise<string[]> {
  if (!repo.companyId) throw new AppError('BAD_REQUEST', 'Choose a company (X-Company-Id)');
  const rows = await repo.tx
    .select({ id: accAccounts.id, code: accAccounts.code })
    .from(accAccounts)
    .where(and(eq(accAccounts.companyId, repo.companyId), isNull(accAccounts.deletedAt)));
  const byCode = new Map(rows.map((r) => [r.code, r.id]));
  const a = (code: string) => {
    const id = byCode.get(code);
    if (!id)
      throw new AppError('BUSINESS_RULE', `Demo needs account ${code} (Real Estate BD chart)`);
    return id;
  };
  const cc = input.costCenterId;
  const d = (n: number) => addDays(input.start, n);
  const vouchers: VoucherDraft[] = [
    {
      voucherType: 'opening',
      postingDate: d(0),
      narration: 'Opening balances',
      lines: [
        { accountId: a('1101'), debit: '500000.00', credit: '0' },
        { accountId: a('1111'), debit: '5000000.00', credit: '0' },
        { accountId: a('1211'), debit: '300000.00', credit: '0' },
        { accountId: a('3101'), debit: '0', credit: '4000000.00' },
        { accountId: a('2201'), debit: '0', credit: '1800000.00' },
      ],
    },
    {
      voucherType: 'journal',
      postingDate: d(10),
      narration: 'Apartment A-5 sold',
      lines: [
        { accountId: a('1121'), partyId: input.customerId, debit: '2500000.00', credit: '0' },
        { accountId: a('4101'), costCenterId: cc, debit: '0', credit: '2500000.00' },
      ],
    },
    {
      voucherType: 'journal',
      postingDate: d(15),
      narration: 'Contractor bill: structure work',
      lines: [
        { accountId: a('5104'), costCenterId: cc, debit: '600000.00', credit: '0' },
        { accountId: a('2102'), partyId: input.contractorId, debit: '0', credit: '600000.00' },
      ],
    },
    {
      voucherType: 'payment',
      postingDate: d(20),
      narration: 'Mixer machine bought',
      lines: [
        { accountId: a('1214'), debit: '200000.00', credit: '0' },
        { accountId: a('1111'), debit: '0', credit: '200000.00' },
      ],
    },
    {
      voucherType: 'payment',
      postingDate: d(30),
      narration: 'Salaries',
      lines: [
        { accountId: a('5201'), debit: '150000.00', credit: '0' },
        { accountId: a('1101'), debit: '0', credit: '150000.00' },
      ],
    },
    {
      voucherType: 'receipt',
      postingDate: d(40),
      narration: 'Down payment A-5',
      lines: [
        { accountId: a('1111'), debit: '1000000.00', credit: '0' },
        { accountId: a('1121'), partyId: input.customerId, debit: '0', credit: '1000000.00' },
      ],
    },
    {
      voucherType: 'payment',
      postingDate: d(50),
      narration: 'Contractor paid on account',
      lines: [
        { accountId: a('2102'), partyId: input.contractorId, debit: '400000.00', credit: '0' },
        { accountId: a('1111'), debit: '0', credit: '400000.00' },
      ],
    },
    {
      voucherType: 'payment',
      postingDate: d(60),
      narration: 'Loan instalment (principal)',
      lines: [
        { accountId: a('2201'), debit: '100000.00', credit: '0' },
        { accountId: a('1111'), debit: '0', credit: '100000.00' },
      ],
    },
    {
      voucherType: 'payment',
      postingDate: d(61),
      narration: 'SMS and statement charges',
      lines: [
        { accountId: a('5401'), debit: '1150.00', credit: '0' },
        { accountId: a('1111'), debit: '0', credit: '1150.00' },
      ],
    },
    {
      voucherType: 'journal',
      postingDate: d(70),
      narration: 'Late payment fee A-5',
      lines: [
        { accountId: a('1121'), partyId: input.customerId, debit: '5000.00', credit: '0' },
        { accountId: a('4202'), debit: '0', credit: '5000.00' },
      ],
    },
  ];
  const out: string[] = [];
  for (const v of vouchers) out.push((await accounting.post(repo, v)).docNo);
  return out;
}
