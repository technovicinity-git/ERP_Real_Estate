// Accounting reports, budgets, fixed assets and year-end close (08-MODULES/accounting.md §5–§7,
// 07 §4; P4-07, P4-08). Money is a decimal string everywhere (AGENTS rule 5).
import { z } from 'zod';

import { BusinessDate } from './dates.js';

const Money = z.string();
const OptionalId = z.uuid().nullish();
const Flag = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1')
  .optional();

export const ACCOUNTING_REPORT_KEYS = [
  'general_ledger',
  'party_ledger',
  'day_book',
  'cash_book',
  'bank_book',
  'trial_balance',
  'profit_loss',
  'balance_sheet',
  'cash_flow',
  'aging',
  'cost_center',
  'budget_vs_actual',
] as const;
export type AccountingReportKey = (typeof ACCOUNTING_REPORT_KEYS)[number];

/** Query of `GET /accounting/reports/:key` (unused parameters are ignored). */
export const AccountingReportQuerySchema = z.object({
  from: BusinessDate.optional(),
  to: BusinessDate.optional(),
  asOf: BusinessDate.optional(),
  accountId: z.uuid().optional(),
  partyId: z.uuid().optional(),
  costCenterId: z.uuid().optional(),
  nature: z.enum(['receivable', 'payable']).optional(),
  fiscalYearId: z.uuid().optional(),
  showZero: Flag,
  groupsOnly: Flag,
  format: z.enum(['json', 'csv']).optional(),
});
export type AccountingReportQuery = z.input<typeof AccountingReportQuerySchema>;

const AccountRef = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
});

export const LedgerRowSchema = z.object({
  ledgerEntryId: z.uuid(),
  date: BusinessDate,
  docNo: z.string(),
  voucherId: z.uuid(),
  voucherType: z.string(),
  accountCode: z.string(),
  accountName: z.string(),
  /** The other side(s) of the voucher ("By Customer receivables"). */
  particulars: z.string(),
  partyName: z.string().nullable(),
  costCenterName: z.string().nullable(),
  narration: z.string().nullable(),
  debit: Money,
  credit: Money,
  /** Running balance, debit-positive. */
  balance: Money,
});
export type LedgerRow = z.infer<typeof LedgerRowSchema>;

const LedgerReport = <K extends string>(key: K) =>
  z.object({
    report: z.literal(key),
    from: BusinessDate,
    to: BusinessDate,
    accounts: z.array(AccountRef),
    party: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    opening: Money,
    rows: z.array(LedgerRowSchema),
    totals: z.object({ debit: Money, credit: Money }),
    closing: Money,
    /** More rows exist than shown (narrow the dates). */
    truncated: z.boolean(),
  });

export const DayBookSchema = z.object({
  report: z.literal('day_book'),
  from: BusinessDate,
  to: BusinessDate,
  vouchers: z.array(
    z.object({
      voucherId: z.uuid(),
      date: BusinessDate,
      docNo: z.string(),
      voucherType: z.string(),
      narration: z.string().nullable(),
      lines: z.array(
        z.object({
          accountCode: z.string(),
          accountName: z.string(),
          partyName: z.string().nullable(),
          debit: Money,
          credit: Money,
        }),
      ),
      total: Money,
    }),
  ),
  totals: z.object({ debit: Money, credit: Money }),
  truncated: z.boolean(),
});

const TbRow = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  accountType: z.string(),
  isGroup: z.boolean(),
  depth: z.number().int(),
  openingDebit: Money,
  openingCredit: Money,
  debit: Money,
  credit: Money,
  closingDebit: Money,
  closingCredit: Money,
});
export type TrialBalanceRow = z.infer<typeof TbRow>;

export const TrialBalanceSchema = z.object({
  report: z.literal('trial_balance'),
  from: BusinessDate,
  to: BusinessDate,
  rows: z.array(TbRow),
  totals: TbRow.pick({
    openingDebit: true,
    openingCredit: true,
    debit: true,
    credit: true,
    closingDebit: true,
    closingCredit: true,
  }),
});

const StatementRow = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  isGroup: z.boolean(),
  depth: z.number().int(),
  amount: Money,
});
export type StatementRow = z.infer<typeof StatementRow>;
const Section = z.object({ rows: z.array(StatementRow), total: Money });

export const ProfitLossSchema = z.object({
  report: z.literal('profit_loss'),
  from: BusinessDate,
  to: BusinessDate,
  income: Section,
  expense: Section,
  netProfit: Money,
});

export const BalanceSheetSchema = z.object({
  report: z.literal('balance_sheet'),
  asOf: BusinessDate,
  assets: Section,
  liabilities: Section,
  equity: Section,
  unclosedProfit: Money,
  totalEquity: Money,
  totalLiabilitiesAndEquity: Money,
  difference: Money,
});

const CashFlowSection = z.object({
  items: z.array(
    z.object({
      accountId: z.uuid(),
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      amount: Money,
    }),
  ),
  total: Money,
});
export const CashFlowSchema = z.object({
  report: z.literal('cash_flow'),
  from: BusinessDate,
  to: BusinessDate,
  netProfit: Money,
  operating: CashFlowSection,
  investing: CashFlowSection,
  financing: CashFlowSection,
  netChange: Money,
  openingCash: Money,
  closingCash: Money,
  difference: Money,
});

export const AGING_BUCKET_KEYS = ['0_30', '31_60', '61_90', '90_plus'] as const;
const Buckets = z.object({ '0_30': Money, '31_60': Money, '61_90': Money, '90_plus': Money });
export const AgingSchema = z.object({
  report: z.literal('aging'),
  asOf: BusinessDate,
  nature: z.enum(['receivable', 'payable']),
  rows: z.array(
    z.object({
      partyId: z.uuid(),
      partyName: z.string(),
      total: Money,
      buckets: Buckets,
      unapplied: Money,
      oldest: BusinessDate.nullable(),
    }),
  ),
  totals: z.object({ total: Money, buckets: Buckets, unapplied: Money }),
});

export const CostCenterReportSchema = z.object({
  report: z.literal('cost_center'),
  from: BusinessDate,
  to: BusinessDate,
  rows: z.array(
    z.object({
      costCenterId: z.uuid().nullable(),
      code: z.string().nullable(),
      name: z.string().nullable(),
      income: Money,
      expense: Money,
      net: Money,
    }),
  ),
  totals: z.object({ income: Money, expense: Money, net: Money }),
});

export const BudgetVsActualSchema = z.object({
  report: z.literal('budget_vs_actual'),
  from: BusinessDate,
  to: BusinessDate,
  budget: z
    .object({
      id: z.uuid(),
      name: z.string(),
      fiscalYear: z.string(),
      checkMode: z.enum(['none', 'warn', 'block']),
    })
    .nullable(),
  rows: z.array(
    z.object({
      accountId: z.uuid(),
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      costCenterName: z.string().nullable(),
      annual: Money,
      /** Budget of the months up to `to`. */
      budget: Money,
      actual: Money,
      /** Budget − actual (negative = over budget). */
      variance: Money,
      /** Actual as a percent of budget, null without a budget. */
      usedPercent: z.string().nullable(),
    }),
  ),
  totals: z.object({ annual: Money, budget: Money, actual: Money, variance: Money }),
});

export const AccountingReportSchema = z.discriminatedUnion('report', [
  LedgerReport('general_ledger'),
  LedgerReport('party_ledger'),
  LedgerReport('cash_book'),
  LedgerReport('bank_book'),
  DayBookSchema,
  TrialBalanceSchema,
  ProfitLossSchema,
  BalanceSheetSchema,
  CashFlowSchema,
  AgingSchema,
  CostCenterReportSchema,
  BudgetVsActualSchema,
]);
export type AccountingReport = z.infer<typeof AccountingReportSchema>;
export type LedgerReport = Extract<
  AccountingReport,
  { report: 'general_ledger' | 'party_ledger' | 'cash_book' | 'bank_book' }
>;

// ---------------------------------------------------------------- budget check (P4-08)

export const BudgetCheckRequestSchema = z.object({
  date: BusinessDate,
  lines: z
    .array(
      z.object({
        accountId: z.uuid(),
        costCenterId: OptionalId,
        debit: Money.nullish(),
        credit: Money.nullish(),
      }),
    )
    .max(500),
  /** A saved voucher being checked (its own posted amounts aren't counted twice). */
  voucherId: OptionalId,
});
export type BudgetCheckRequest = z.input<typeof BudgetCheckRequestSchema>;
export const BudgetCheckResponseSchema = z.object({
  mode: z.enum(['none', 'warn', 'block']),
  budget: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  exceeded: z.array(
    z.object({
      accountId: z.uuid(),
      accountCode: z.string(),
      accountName: z.string(),
      costCenterId: z.uuid().nullable(),
      costCenterName: z.string().nullable(),
      budget: Money,
      actual: Money,
      voucher: Money,
      over: Money,
    }),
  ),
});
export type BudgetCheckResponse = z.infer<typeof BudgetCheckResponseSchema>;

// ---------------------------------------------------------------- fixed assets (P4-08)

export const ASSET_STATUSES = ['active', 'fully_depreciated', 'disposed'] as const;
export const FixedAssetSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  category: z.string().nullable(),
  method: z.enum(['straight_line', 'reducing_balance']),
  acquiredOn: BusinessDate,
  cost: Money,
  salvageValue: Money,
  accumulatedDepreciation: Money,
  bookValue: Money,
  depreciatedTo: BusinessDate.nullable(),
  status: z.enum(ASSET_STATUSES),
  disposedOn: BusinessDate.nullable(),
  costCenterName: z.string().nullable(),
  version: z.number().int(),
});
export type FixedAsset = z.infer<typeof FixedAssetSchema>;

export const DepreciationRunSchema = z.object({
  id: z.uuid(),
  periodMonth: BusinessDate,
  voucherId: z.uuid().nullable(),
  docNo: z.string().nullable(),
  assetCount: z.number().int(),
  total: Money,
  trigger: z.enum(['manual', 'scheduled']),
  createdAt: z.string(),
});
export type DepreciationRun = z.infer<typeof DepreciationRunSchema>;

export const FixedAssetsResponseSchema = z.object({
  items: z.array(FixedAssetSchema),
  runs: z.array(DepreciationRunSchema),
  totals: z.object({ cost: Money, accumulated: Money, bookValue: Money }),
});
export type FixedAssetsResponse = z.infer<typeof FixedAssetsResponseSchema>;

/** `YYYY-MM` (the month to depreciate). */
export const DepreciationRunRequestSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM'),
});
export type DepreciationRunRequest = z.input<typeof DepreciationRunRequestSchema>;
export const DepreciationRunResponseSchema = z.object({
  run: DepreciationRunSchema.nullable(),
  /** Why nothing was posted (already run, nothing to depreciate). */
  skipped: z.enum(['already_run', 'nothing_due']).nullable(),
});

export const DisposeAssetRequestSchema = z.object({
  date: BusinessDate,
  /** Sale proceeds (0 = scrapped). */
  proceeds: Money.default('0'),
  /** Cash/bank (or receivable) account the proceeds go to; required with proceeds. */
  proceedsAccountId: OptionalId,
  partyId: OptionalId,
  version: z.number().int(),
  narration: z.string().max(500).nullish(),
});
export type DisposeAssetRequest = z.input<typeof DisposeAssetRequestSchema>;
export const DisposeAssetResponseSchema = z.object({
  asset: FixedAssetSchema,
  docNo: z.string(),
  /** Proceeds − book value (positive = gain). */
  gain: Money,
});

// ---------------------------------------------------------------- year-end close (P4-08)

export const CloseYearResponseSchema = z.object({
  fiscalYearId: z.uuid(),
  closingVoucherId: z.uuid().nullable(),
  docNo: z.string().nullable(),
  netProfit: Money,
  nextFiscalYear: z.object({ id: z.uuid(), name: z.string() }).nullable(),
});
export type CloseYearResponse = z.infer<typeof CloseYearResponseSchema>;
export const ReopenYearRequestSchema = z.object({ reason: z.string().trim().min(1).max(500) });
