// Accounting API shapes (08-MODULES/accounting.md, 07 §4; P4-01, P4-02, P4-06). Vouchers,
// accounts and mappings themselves use the generic entity API; these are the action endpoints.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

const Label = z.object({ en: z.string(), bn: z.string().optional() });

export const COA_TEMPLATE_KEYS = ['real_estate_bd', 'project_joint_account'] as const;

export const AccountingSetupRequestSchema = z.object({
  template: z.enum(COA_TEMPLATE_KEYS).default('real_estate_bd'),
});
export const AccountingSetupResponseSchema = z.object({
  template: z.string(),
  accountsCreated: z.number().int(),
  fiscalYear: z
    .object({ id: z.uuid(), name: z.string(), startDate: BusinessDate, endDate: BusinessDate })
    .nullable(),
  mappingsCreated: z.number().int(),
  numberSeriesCreated: z.number().int(),
});
export type AccountingSetupResponse = z.infer<typeof AccountingSetupResponseSchema>;

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;

export const AccountPickerItemSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  accountType: z.enum(ACCOUNT_TYPES),
  parentId: z.uuid().nullable(),
  isGroup: z.boolean(),
  control: z.enum(['none', 'receivable', 'payable', 'advance']),
  cashBank: z.enum(['none', 'cash', 'bank']),
  requiresCostCenter: z.boolean(),
  active: z.boolean(),
});
export type AccountPickerItem = z.infer<typeof AccountPickerItemSchema>;
export const AccountPickerResponseSchema = z.object({ items: z.array(AccountPickerItemSchema) });

export const PeriodSchema = z.object({
  id: z.uuid(),
  periodNo: z.number().int(),
  name: z.string(),
  startDate: BusinessDate,
  endDate: BusinessDate,
  locked: z.boolean(),
});
export const FiscalYearSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startDate: BusinessDate,
  endDate: BusinessDate,
  status: z.enum(['open', 'closed']),
  /** Year-end close (P4-08): the closing voucher and when. */
  closingVoucherId: z.uuid().nullable().optional(),
  closedAt: z.string().nullable().optional(),
  periods: z.array(PeriodSchema),
});
export type FiscalYear = z.infer<typeof FiscalYearSchema>;
export const FiscalYearListResponseSchema = z.object({ items: z.array(FiscalYearSchema) });

export const CreateFiscalYearRequestSchema = z.object({
  startDate: BusinessDate.refine(
    (d) => d.endsWith('-01'),
    'A fiscal year starts on the 1st of a month',
  ),
});
export const PeriodLockRequestSchema = z.object({ locked: z.boolean() });

export const MappingStatusItemSchema = z.object({
  key: z.string(),
  module: z.string(),
  label: Label,
  /** null = any account type. */
  accountType: z.enum(ACCOUNT_TYPES).nullable(),
  mappingId: z.uuid().nullable(),
  accountId: z.uuid().nullable(),
  version: z.number().int().nullable(),
});
export const MappingStatusResponseSchema = z.object({ items: z.array(MappingStatusItemSchema) });
export type MappingStatusItem = z.infer<typeof MappingStatusItemSchema>;

// ---------------------------------------------------------------- banking (P4-04, P4-05)

const Money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Enter an amount like 1250.00');
const OptionalId = z.uuid().nullish();
const Version = z.number().int().positive();

export const ChequeBookSummarySchema = z.object({
  id: z.uuid(),
  prefix: z.string().nullable(),
  firstNo: z.number().int(),
  lastNo: z.number().int(),
  nextNo: z.number().int(),
  active: z.boolean(),
  leavesLeft: z.number().int(),
  nextLeaf: z.string().nullable(),
});
export const BankAccountSummarySchema = z.object({
  id: z.uuid(),
  bankName: z.string(),
  branchName: z.string().nullable(),
  accountNo: z.string().nullable(),
  currency: z.string(),
  active: z.boolean(),
  accountId: z.uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  accountNameBn: z.string().nullable(),
  bookBalance: z.string(),
  chequeBooks: z.array(ChequeBookSummarySchema),
});
export type BankAccountSummary = z.infer<typeof BankAccountSummarySchema>;
export const BankAccountListResponseSchema = z.object({ items: z.array(BankAccountSummarySchema) });

export const CHEQUE_DIRECTIONS = ['issued', 'received'] as const;
export const CHEQUE_STATUSES = ['pending', 'cleared', 'bounced', 'cancelled'] as const;
export const CHEQUE_MODES = ['in_hand', 'direct', 'spoiled'] as const;

export const ChequeSchema = z.object({
  id: z.uuid(),
  direction: z.enum(CHEQUE_DIRECTIONS),
  mode: z.enum(CHEQUE_MODES),
  status: z.enum(CHEQUE_STATUSES),
  /** Post-dated: pending and dated after today. */
  pdc: z.boolean(),
  chequeNo: z.string(),
  chequeDate: BusinessDate,
  amount: z.string(),
  partyId: z.uuid().nullable(),
  partyName: z.string().nullable(),
  drawerBank: z.string().nullable(),
  bankAccountId: z.uuid().nullable(),
  bankName: z.string().nullable(),
  bankAccountNo: z.string().nullable(),
  chequeBookId: z.uuid().nullable(),
  counterAccountId: z.uuid().nullable(),
  voucherId: z.uuid().nullable(),
  voucherDocNo: z.string().nullable(),
  clearVoucherId: z.uuid().nullable(),
  clearDocNo: z.string().nullable(),
  undoVoucherId: z.uuid().nullable(),
  undoDocNo: z.string().nullable(),
  chargesVoucherId: z.uuid().nullable(),
  receivedOn: BusinessDate,
  clearedOn: BusinessDate.nullable(),
  bouncedOn: BusinessDate.nullable(),
  cancelledOn: BusinessDate.nullable(),
  reason: z.string().nullable(),
  narration: z.string().nullable(),
  version: z.number().int(),
});
export type Cheque = z.infer<typeof ChequeSchema>;
export const ChequeListResponseSchema = z.object({ items: z.array(ChequeSchema) });
export const ChequeResponseSchema = z.object({ cheque: ChequeSchema });

export const ChequeListQuerySchema = z.object({
  direction: z.enum(CHEQUE_DIRECTIONS).optional(),
  status: z.enum(CHEQUE_STATUSES).optional(),
  pdc: z
    .enum(['1', 'true', '0', 'false'])
    .transform((v) => v === '1' || v === 'true')
    .optional(),
  dueBy: BusinessDate.optional(),
  bankAccountId: z.uuid().optional(),
  q: z.string().max(100).optional(),
  from: BusinessDate.optional(),
  to: BusinessDate.optional(),
});
export type ChequeListQuery = z.input<typeof ChequeListQuerySchema>;

const ChequeNo = z.string().trim().min(1, 'Required').max(30);
const Narration = z.string().max(500).nullish();

export const ReceiveChequeRequestSchema = z.object({
  chequeNo: ChequeNo,
  chequeDate: BusinessDate,
  amount: Money,
  counterAccountId: z.uuid(),
  partyId: OptionalId,
  drawerBank: z.string().max(120).nullish(),
  receivedOn: BusinessDate,
  bankAccountId: OptionalId,
  narration: Narration,
});
export type ReceiveChequeRequest = z.input<typeof ReceiveChequeRequestSchema>;

export const IssueChequeRequestSchema = z.object({
  bankAccountId: z.uuid(),
  chequeBookId: OptionalId,
  chequeNo: ChequeNo.nullish(),
  chequeDate: BusinessDate,
  amount: Money,
  counterAccountId: z.uuid(),
  partyId: OptionalId,
  issuedOn: BusinessDate,
  narration: Narration,
});
export type IssueChequeRequest = z.input<typeof IssueChequeRequestSchema>;

export const SpoilChequeRequestSchema = z.object({
  bankAccountId: z.uuid(),
  chequeBookId: OptionalId,
  chequeNo: ChequeNo.nullish(),
  reason: z.string().trim().min(1, 'Required').max(500),
});
export type SpoilChequeRequest = z.input<typeof SpoilChequeRequestSchema>;

export const ClearChequeRequestSchema = z.object({
  date: BusinessDate,
  bankAccountId: OptionalId,
  version: Version,
});
export type ClearChequeRequest = z.input<typeof ClearChequeRequestSchema>;

export const BounceChequeRequestSchema = z.object({
  date: BusinessDate,
  reason: z.string().trim().min(1, 'Required').max(500),
  charges: Money.nullish(),
  bankAccountId: OptionalId,
  version: Version,
});
export type BounceChequeRequest = z.input<typeof BounceChequeRequestSchema>;

export const CancelChequeRequestSchema = z.object({
  date: BusinessDate.nullish(),
  reason: z.string().trim().min(1, 'Required').max(500),
  version: Version,
});
export type CancelChequeRequest = z.input<typeof CancelChequeRequestSchema>;

export const STATEMENT_DATE_FORMATS = ['dmy', 'mdy', 'ymd'] as const;

export const StatementColumnsSchema = z.object({
  date: z.string().min(1).max(100),
  description: z.string().max(100).optional(),
  reference: z.string().max(100).optional(),
  withdrawal: z.string().max(100).optional(),
  deposit: z.string().max(100).optional(),
  amount: z.string().max(100).optional(),
  balance: z.string().max(100).optional(),
});
export type StatementColumns = z.infer<typeof StatementColumnsSchema>;

export const StatementImportRequestSchema = z.object({
  fileName: z.string().max(255).nullish(),
  /** The CSV text (2 MB at most). */
  csv: z.string().min(1).max(2_000_000),
  columns: StatementColumnsSchema.optional(),
  dateFormat: z.enum(STATEMENT_DATE_FORMATS).default('dmy'),
  commit: z.boolean().default(false),
});
export type StatementImportRequest = z.input<typeof StatementImportRequestSchema>;

const ErrorDetailShape = z.object({ path: z.string(), code: z.string(), message: z.string() });

export const StatementImportResponseSchema = z.object({
  headers: z.array(z.string()),
  columns: StatementColumnsSchema.partial(),
  lines: z.array(
    z.object({
      row: z.number().int(),
      txnDate: BusinessDate,
      description: z.string().nullable(),
      reference: z.string().nullable(),
      withdrawal: z.string(),
      deposit: z.string(),
      balance: z.string().nullable(),
      duplicate: z.boolean(),
    }),
  ),
  errors: z.array(ErrorDetailShape),
  skipped: z.number().int(),
  duplicates: z.number().int(),
  from: BusinessDate.nullable(),
  to: BusinessDate.nullable(),
  closingBalance: z.string().nullable(),
  statementId: z.uuid().nullable(),
});
export type StatementImportResponse = z.infer<typeof StatementImportResponseSchema>;

export const BookEntrySchema = z.object({
  id: z.uuid(),
  postingDate: BusinessDate,
  docNo: z.string(),
  voucherId: z.uuid(),
  narration: z.string().nullable(),
  debit: z.string(),
  credit: z.string(),
  chequeNo: z.string().nullable(),
});
export type BookEntry = z.infer<typeof BookEntrySchema>;

export const StatementLineSchema = z.object({
  id: z.uuid(),
  statementId: z.uuid(),
  txnDate: BusinessDate,
  description: z.string().nullable(),
  reference: z.string().nullable(),
  withdrawal: z.string(),
  deposit: z.string(),
  balance: z.string().nullable(),
});
export type StatementLine = z.infer<typeof StatementLineSchema>;

export const ReconciliationResponseSchema = z.object({
  bankAccountId: z.uuid(),
  asOf: BusinessDate,
  book: z.array(BookEntrySchema),
  /** Recently cleared book entries (latest 50), to unmatch a mistake. */
  matched: z.array(
    z.object({
      ledgerEntryId: z.uuid(),
      postingDate: BusinessDate,
      docNo: z.string(),
      narration: z.string().nullable(),
      debit: z.string(),
      credit: z.string(),
      clearedOn: BusinessDate,
      statementLineId: z.uuid().nullable(),
      statementText: z.string().nullable(),
    }),
  ),
  statement: z.array(StatementLineSchema),
  suggestions: z.array(
    z.object({
      ledgerEntryId: z.uuid(),
      statementLineId: z.uuid(),
      reason: z.enum(['cheque_no', 'amount_date']),
      days: z.number().int(),
    }),
  ),
  summary: z.object({
    bookBalance: z.string(),
    unclearedDeposits: z.string(),
    unpresentedPayments: z.string(),
    expectedBankBalance: z.string(),
    statementBalance: z.string().nullable(),
    difference: z.string().nullable(),
  }),
  statements: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string().nullable(),
      from: BusinessDate,
      to: BusinessDate,
      lineCount: z.number().int(),
      matched: z.number().int(),
      closingBalance: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});
export type Reconciliation = z.infer<typeof ReconciliationResponseSchema>;

export const ReconcileRequestSchema = z.object({
  matches: z
    .array(
      z.object({
        ledgerEntryId: z.uuid(),
        statementLineId: OptionalId,
        clearedOn: BusinessDate.nullish(),
      }),
    )
    .min(1)
    .max(500),
});
export type ReconcileRequest = z.input<typeof ReconcileRequestSchema>;
export const UnreconcileRequestSchema = z.object({
  ledgerEntryIds: z.array(z.uuid()).min(1).max(500),
});
export const PostStatementLineRequestSchema = z.object({
  accountId: z.uuid(),
  partyId: OptionalId,
  costCenterId: OptionalId,
  narration: z.string().max(500).nullish(),
});
export type PostStatementLineRequest = z.input<typeof PostStatementLineRequestSchema>;

// ---------------------------------------------------------------- fund books (P5b-01)

export const COMPANY_KINDS = ['company', 'fund'] as const;

/** A book = a company row: the company's own books or a fund book (accounting.md §1.1). */
export const BookSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  kind: z.enum(COMPANY_KINDS),
  parentCompanyId: z.uuid().nullable(),
  projectId: z.uuid().nullable(),
  closedAt: z.string().nullable(),
});
export type Book = z.infer<typeof BookSchema>;
export const BookListResponseSchema = z.object({ items: z.array(BookSchema) });

/** Postable accounts of another book the user may work in, with the transfer defaults. */
export const BookAccountsResponseSchema = z.object({
  book: BookSchema,
  items: z.array(AccountPickerItemSchema),
  /** Default receiving/paying account (`acc.bank`) and other side (`acc.interbook_clearing`). */
  defaults: z.object({ accountId: z.uuid().nullable(), counterAccountId: z.uuid().nullable() }),
});
export type BookAccountsResponse = z.infer<typeof BookAccountsResponseSchema>;

export const INTER_BOOK_TRANSFER_STATUSES = ['draft', 'posted', 'cancelled'] as const;

const AccountRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const InterBookTransferSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  version: z.number().int(),
  fromBook: BookSchema,
  toBook: BookSchema,
  transferDate: BusinessDate,
  amount: z.string(),
  purpose: z.string(),
  fromAccount: AccountRef,
  fromCounterAccount: AccountRef,
  toAccount: AccountRef,
  toCounterAccount: AccountRef,
  status: z.enum(INTER_BOOK_TRANSFER_STATUSES),
  createdBy: z.uuid().nullable(),
  createdAt: z.string(),
  approvedBy: z.uuid().nullable(),
  approvedAt: z.string().nullable(),
  fromVoucher: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
  toVoucher: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
  sourceEntity: z.string().nullable(),
  sourceId: z.uuid().nullable(),
  cancelReason: z.string().nullable(),
});
export type InterBookTransfer = z.infer<typeof InterBookTransferSchema>;
export const InterBookTransferListResponseSchema = z.object({
  items: z.array(InterBookTransferSchema),
});
export const InterBookTransferResponseSchema = z.object({ transfer: InterBookTransferSchema });

export const InterBookTransferListQuerySchema = z.object({
  status: z.enum(INTER_BOOK_TRANSFER_STATUSES).optional(),
});

/** Drafted in the paying book (the request's company). */
export const CreateInterBookTransferRequestSchema = z.object({
  toCompanyId: z.uuid(),
  transferDate: BusinessDate,
  amount: Money,
  purpose: z.string().trim().min(3).max(500),
  /** Paying cash/bank account of this book. */
  fromAccountId: z.uuid(),
  /** Other side in this book (default `acc.interbook_clearing`). */
  fromCounterAccountId: z.uuid().nullish(),
  /** Receiving cash/bank account of the other book (default its `acc.bank`). */
  toAccountId: z.uuid().nullish(),
  /** Other side in the other book (default its `acc.interbook_clearing`). */
  toCounterAccountId: z.uuid().nullish(),
});
export type CreateInterBookTransferRequest = z.infer<typeof CreateInterBookTransferRequestSchema>;

export const ApproveInterBookTransferRequestSchema = z.object({ version: z.number().int() });
export const CancelInterBookTransferRequestSchema = z.object({
  version: z.number().int(),
  reason: z.string().trim().min(3).max(500),
});
