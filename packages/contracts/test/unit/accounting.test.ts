// Accounting contracts (P4-02..P4-08): query flags, request rules, the report union.
import { describe, expect, it } from 'vitest';

import {
  AccountingReportQuerySchema,
  AccountingReportSchema,
  BudgetCheckRequestSchema,
  ChequeListQuerySchema,
  CreateFiscalYearRequestSchema,
  DepreciationRunRequestSchema,
  DisposeAssetRequestSchema,
  ReopenYearRequestSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('accounting report query', () => {
  it('reads flags from query strings and booleans', () => {
    expect(AccountingReportQuerySchema.parse({ showZero: 'true', groupsOnly: '0' })).toEqual({
      showZero: true,
      groupsOnly: false,
    });
    expect(AccountingReportQuerySchema.parse({ showZero: true, groupsOnly: '1' })).toMatchObject({
      showZero: true,
      groupsOnly: true,
    });
    expect(AccountingReportQuerySchema.parse({})).toEqual({});
    expect(AccountingReportQuerySchema.safeParse({ showZero: 'yes' }).success).toBe(false);
    expect(AccountingReportQuerySchema.safeParse({ nature: 'other' }).success).toBe(false);
  });

  it('parses a report by its kind', () => {
    const pl = AccountingReportSchema.parse({
      report: 'profit_loss',
      from: '2026-07-01',
      to: '2027-06-30',
      income: { rows: [], total: '0.00' },
      expense: { rows: [], total: '0.00' },
      netProfit: '0.00',
    });
    expect(pl.report).toBe('profit_loss');
    expect(AccountingReportSchema.safeParse({ report: 'unknown' }).success).toBe(false);
  });
});

describe('budgets, assets and year-end requests', () => {
  it('budget check takes up to 500 lines', () => {
    const line = { accountId: ID, debit: '10.00' };
    expect(BudgetCheckRequestSchema.safeParse({ date: '2026-12-01', lines: [line] }).success).toBe(
      true,
    );
    expect(
      BudgetCheckRequestSchema.safeParse({ date: '2026-12-01', lines: Array(501).fill(line) })
        .success,
    ).toBe(false);
  });

  it('depreciation month is YYYY-MM', () => {
    expect(DepreciationRunRequestSchema.safeParse({ month: '2026-11' }).success).toBe(true);
    expect(DepreciationRunRequestSchema.safeParse({ month: '2026-13' }).success).toBe(false);
    expect(DepreciationRunRequestSchema.safeParse({ month: '2026-11-01' }).success).toBe(false);
  });

  it('disposal proceeds default to 0 (scrapped)', () => {
    expect(DisposeAssetRequestSchema.parse({ date: '2026-12-01', version: 1 }).proceeds).toBe('0');
  });

  it('reopening needs a reason', () => {
    expect(ReopenYearRequestSchema.safeParse({ reason: '   ' }).success).toBe(false);
    expect(ReopenYearRequestSchema.parse({ reason: ' Audit ' }).reason).toBe('Audit');
  });

  it('a fiscal year starts on the 1st; cheque pdc flag', () => {
    expect(CreateFiscalYearRequestSchema.safeParse({ startDate: '2026-07-01' }).success).toBe(true);
    expect(CreateFiscalYearRequestSchema.safeParse({ startDate: '2026-07-02' }).success).toBe(
      false,
    );
    expect(ChequeListQuerySchema.parse({ pdc: '1' }).pdc).toBe(true);
    expect(ChequeListQuerySchema.parse({ pdc: 'false' }).pdc).toBe(false);
  });
});
