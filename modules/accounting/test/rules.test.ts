// Pure posting rules (P4-02) and fiscal periods (P4-01), without a database.
import { describe, expect, it } from 'vitest';

import { REAL_ESTATE_BD } from '../src/coa-template.js';
import {
  baseAmounts,
  checkVoucher,
  fiscalYearStartFor,
  planFiscalYear,
  type RuleAccount,
} from '../src/rules.js';

const account = (id: string, extra: Partial<RuleAccount> = {}): RuleAccount => ({
  id,
  code: id,
  name: id,
  isGroup: false,
  active: true,
  control: 'none',
  requiresCostCenter: false,
  cashBank: 'none',
  ...extra,
});
const accounts = new Map(
  [
    account('cash', { cashBank: 'cash' }),
    account('bank', { cashBank: 'bank' }),
    account('exp', { requiresCostCenter: true }),
    account('adv', { control: 'advance' }),
    account('grp', { isGroup: true }),
  ].map((a) => [a.id, a]),
);

describe('checkVoucher', () => {
  it('accepts a balanced voucher and totals it exactly', () => {
    const r = checkVoucher(
      'payment',
      [
        { accountId: 'exp', costCenterId: 'cc', debit: '0.10' },
        { accountId: 'exp', costCenterId: 'cc', debit: '0.20' },
        { accountId: 'bank', credit: '0.30' },
      ],
      accounts,
    );
    expect(r).toEqual({
      problems: [],
      totalDebit: '0.30',
      totalCredit: '0.30',
      difference: '0.00',
    });
  });

  it('reports every problem with its line path', () => {
    const r = checkVoucher(
      'journal',
      [
        { accountId: 'grp', debit: '10' },
        { accountId: 'adv', credit: '5' },
        { accountId: 'exp', debit: '1', credit: '1' },
        { accountId: 'nope', debit: '1.234' },
      ],
      accounts,
    );
    expect(r.problems.map((p) => `${p.path}:${p.code}`)).toEqual([
      'lines[0].account_id:group_account',
      'lines[1].party_id:party_required',
      'lines[2].debit:one_side',
      'lines[2].cost_center_id:cost_center_required',
      'lines[3].debit:invalid_amount',
      'lines:unbalanced',
    ]);
    expect(r.problems.at(-1)!.message).toBe(
      'Debits and credits must be equal (difference 5.00 Dr)',
    );
  });

  it('drafts skip only the balance; contra vouchers use cash/bank only', () => {
    expect(
      checkVoucher('journal', [{ accountId: 'cash', debit: '5' }], accounts, { balanced: false })
        .problems,
    ).toEqual([]);
    const contra = checkVoucher(
      'contra',
      [
        { accountId: 'cash', debit: '5' },
        { accountId: 'adv', credit: '5', partyId: 'p' },
      ],
      accounts,
    );
    expect(contra.problems.map((p) => p.code)).toEqual(['contra_cash_bank']);
  });
});

describe('base amounts', () => {
  it('keep a foreign-currency voucher balanced after rounding', () => {
    const out = baseAmounts(
      [
        { debit: '0.01', credit: '0' },
        { debit: '0.01', credit: '0' },
        { debit: '0.01', credit: '0' },
        { debit: '0', credit: '0.03' },
      ],
      '117.555',
    );
    const sum = (k: 'debit' | 'credit') =>
      out.reduce((s, l) => s + Math.round(Number(l[k]) * 100), 0);
    expect(sum('debit')).toBe(sum('credit'));
  });
});

describe('fiscal years', () => {
  it('BD July–June: the year containing a date, 12 monthly periods', () => {
    expect(fiscalYearStartFor('2026-12-05', 7)).toBe('2026-07-01');
    expect(fiscalYearStartFor('2027-03-01', 7)).toBe('2026-07-01');
    expect(fiscalYearStartFor('2027-07-01', 7)).toBe('2027-07-01');
    const fy = planFiscalYear('2026-07-01');
    expect(fy).toMatchObject({ name: '2026-27', startDate: '2026-07-01', endDate: '2027-06-30' });
    expect(fy.periods[1]).toEqual({
      periodNo: 2,
      name: 'Aug 2026',
      startDate: '2026-08-01',
      endDate: '2026-08-31',
    });
    expect(fy.periods[7]).toMatchObject({ name: 'Feb 2027', endDate: '2027-02-28' });
    expect(planFiscalYear('2026-01-01').name).toBe('2026');
  });
});

describe('Real Estate BD template', () => {
  it('is a consistent tree with unique codes, BN names and mappings to ledger accounts', () => {
    const codes = new Set(REAL_ESTATE_BD.accounts.map((a) => a.code));
    expect(codes.size).toBe(REAL_ESTATE_BD.accounts.length);
    for (const a of REAL_ESTATE_BD.accounts) {
      expect(a.nameBn.length).toBeGreaterThan(0);
      if (a.parent) {
        const parent = REAL_ESTATE_BD.accounts.find((p) => p.code === a.parent)!;
        expect(parent.group, `${a.code} → ${a.parent}`).toBe(true);
        expect(parent.type).toBe(a.type);
      }
    }
    for (const [key, code] of Object.entries(REAL_ESTATE_BD.mappings)) {
      const a = REAL_ESTATE_BD.accounts.find((x) => x.code === code);
      expect(a?.group, key).toBeFalsy();
    }
  });
});
