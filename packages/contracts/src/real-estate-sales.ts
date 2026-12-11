// Sales and collections (08-MODULES/real-estate.md §3.3–§3.5; wireframes re-sale-360.md and
// re-receive-payment.md; P5-09, P5-10): the Sale 360° payload with server-computed cards, sale
// search for the receive-payment screen, the allocation preview, money receipts and their
// allocations. All amounts are decimal strings (the client never sums money).
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';
import {
  BookingApplicantSchema,
  DUE_TYPES,
  NomineeSchema,
  ScheduleLineSchema,
  ScheduleRevisionSchema,
} from './real-estate.js';
import { SaleAfterSchema } from './real-estate-after-sale.js';

const Money = z.string();

export const SALE_STATUSES = ['active', 'completed', 'cancelled', 'transferred'] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];
export const PROGRESS_STATUSES = ['not_started', 'in_progress', 'done'] as const;
export type ProgressStatus = (typeof PROGRESS_STATUSES)[number];
export const COLLECTION_MODES = [
  'cash',
  'cheque',
  'pay_order',
  'bank_transfer',
  'mobile_banking',
  'online',
] as const;
export type CollectionMode = (typeof COLLECTION_MODES)[number];
export const COLLECTION_STATUSES = ['received', 'cleared', 'bounced', 'cancelled'] as const;
export type CollectionStatus = (typeof COLLECTION_STATUSES)[number];
/** Modes paid with a paper instrument that goes through the cheque register. */
export const INSTRUMENT_MODES: readonly CollectionMode[] = ['cheque', 'pay_order'];

/** Sale 360° cards (wireframe re-sale-360 §5). */
export const SaleSummarySchema = z.object({
  total: Money,
  /** Cleared + received-not-cleared. */
  paid: Money,
  paidPercent: z.string(),
  /** Part of `paid` that is cheques not cleared yet. */
  pendingClearance: Money,
  waived: Money,
  outstanding: Money,
  overdue: Money,
  overdueCount: z.number().int(),
  nextDue: z.object({ amount: Money, date: BusinessDate }).nullable(),
  /** Nothing left to pay. */
  settled: z.boolean(),
});
export type SaleSummary = z.infer<typeof SaleSummarySchema>;

export const CollectionListItemSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  receiptDate: BusinessDate,
  mode: z.enum(COLLECTION_MODES),
  amount: Money,
  allocated: Money,
  advance: Money,
  status: z.enum(COLLECTION_STATUSES),
  chequeNo: z.string().nullable(),
  chequeDate: BusinessDate.nullable(),
  /** A cheque dated after the receipt date (post-dated). */
  pdc: z.boolean(),
  payerName: z.string(),
  unitCode: z.string(),
  saleDocNo: z.string().nullable(),
});
export type CollectionListItem = z.infer<typeof CollectionListItemSchema>;

export const AllocationViewSchema = z.object({
  scheduleId: z.uuid(),
  seq: z.number().int(),
  dueType: z.enum(DUE_TYPES),
  partNo: z.number().int(),
  partCount: z.number().int(),
  label: z.string().nullable(),
  dueDate: BusinessDate.nullable(),
  amount: Money,
  source: z.enum(['receipt', 'advance']),
  appliedOn: BusinessDate,
  reversed: z.boolean(),
});
export type AllocationView = z.infer<typeof AllocationViewSchema>;

export const SaleDetailSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  status: z.enum(SALE_STATUSES),
  version: z.number().int(),
  saleDate: BusinessDate,
  agreementNo: z.string().nullable(),
  agreementDate: BusinessDate.nullable(),
  note: z.string().nullable(),
  booking: z.object({ id: z.uuid(), docNo: z.string().nullable() }),
  project: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  unit: z.object({
    id: z.uuid(),
    code: z.string(),
    sizeSft: z.string().nullable(),
    floorLabel: z.string().nullable(),
  }),
  applicants: z.array(BookingApplicantSchema),
  nominees: z.array(NomineeSchema),
  registrationStatus: z.enum(PROGRESS_STATUSES),
  handoverStatus: z.enum(PROGRESS_STATUSES),
  summary: SaleSummarySchema,
  schedule: z.array(ScheduleLineSchema),
  collections: z.array(CollectionListItemSchema),
  revisions: z.array(ScheduleRevisionSchema),
  /** The latest bounced cheque whose dues were re-opened (banner). */
  bounced: z.object({ chequeNo: z.string(), date: BusinessDate }).nullable(),
  /** Transfers, registration, handover, cancellation, waivers (P5-11, P5-12). */
  after: SaleAfterSchema,
});
export type SaleDetail = z.infer<typeof SaleDetailSchema>;

/**
 * "Send reminder" on Sale 360 (P5-17): an SMS to the primary applicant — the overdue reminder
 * when something is overdue, else the next due. The language is the user's choice.
 */
export const SendReminderRequestSchema = z.object({ locale: z.enum(['en', 'bn']) });
export type SendReminderRequest = z.infer<typeof SendReminderRequestSchema>;
export const SendReminderResponseSchema = z.object({
  kind: z.enum(['overdue', 'due']),
  /** The number it was sent to. */
  to: z.string(),
  messageId: z.uuid(),
});
export type SendReminderResponse = z.infer<typeof SendReminderResponseSchema>;

export const UpdateSaleRequestSchema = z.object({
  version: z.number().int(),
  agreementNo: z.string().trim().max(60).nullish(),
  agreementDate: BusinessDate.nullish(),
  note: z.string().trim().max(2000).nullish(),
});
export type UpdateSaleRequest = z.input<typeof UpdateSaleRequestSchema>;

export const TimelineEntrySchema = z.object({
  at: z.string(),
  entity: z.string(),
  recordId: z.uuid(),
  action: z.string(),
  /** Scalar facts of the audit entry (docNo, amount, to, reason…). */
  details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
  actorName: z.string().nullable(),
});
export const TimelineResponseSchema = z.object({ items: z.array(TimelineEntrySchema) });
export type TimelineEntry = z.infer<typeof TimelineEntrySchema>;

// ---------------------------------------------------------------- receive payment

export const CollectionSearchQuerySchema = z.object({ q: z.string().trim().min(1).max(60) });

export const CollectionTargetSchema = z.object({
  bookingId: z.uuid(),
  saleId: z.uuid().nullable(),
  /** Sale number, else booking number. */
  docNo: z.string(),
  unitCode: z.string(),
  projectName: z.string(),
  customerName: z.string(),
  phone: z.string().nullable(),
  status: z.string(),
  summary: SaleSummarySchema,
  /** Due now (overdue + due today): the amount the form starts with. */
  dueNow: Money,
  canReceive: z.boolean(),
  /** Why no payment can be taken (cancelled, transferred, not confirmed). */
  reason: z.string().nullable(),
});
export const CollectionSearchResponseSchema = z.object({
  items: z.array(CollectionTargetSchema),
});
export type CollectionTarget = z.infer<typeof CollectionTargetSchema>;

export const OpenDueSchema = ScheduleLineSchema.extend({ id: z.uuid(), left: Money });
export type OpenDueView = z.infer<typeof OpenDueSchema>;

export const AllocationPreviewRequestSchema = z.object({
  bookingId: z.uuid(),
  amount: MoneyString,
  receiptDate: BusinessDate.optional(),
});
export type AllocationPreviewRequest = z.input<typeof AllocationPreviewRequestSchema>;

export const AllocationPreviewSchema = z.object({
  lines: z.array(
    OpenDueSchema.pick({
      id: true,
      seq: true,
      dueType: true,
      partNo: true,
      partCount: true,
      label: true,
      dueDate: true,
    }).extend({ amount: Money, full: z.boolean() }),
  ),
  allocated: Money,
  advance: Money,
  amountInWords: z.object({ en: z.string(), bn: z.string() }),
  /** Every open due (manual allocation table). */
  openDues: z.array(OpenDueSchema),
  /** The next due after this payment (advance goes there). */
  nextDue: z.object({ amount: Money, date: BusinessDate }).nullable(),
});
export type AllocationPreview = z.infer<typeof AllocationPreviewSchema>;

const opt = (max: number) => z.string().trim().max(max).nullish();

export const CreateCollectionRequestSchema = z
  .object({
    bookingId: z.uuid(),
    amount: MoneyString.refine((v) => Number(v) > 0, 'More than zero'),
    receiptDate: BusinessDate,
    mode: z.enum(COLLECTION_MODES),
    /** Cash/bank account (cash, bank transfer, mobile banking, online); not for cheques. */
    depositAccountId: z.uuid().nullish(),
    payerPartyId: z.uuid().nullish(),
    bankName: opt(120),
    branch: opt(120),
    chequeNo: opt(30),
    chequeDate: BusinessDate.nullish(),
    referenceNo: opt(60),
    provider: opt(40),
    senderNo: opt(20),
    remarks: opt(500),
    /** Manual allocation (`re.collection.allocate`); omitted = automatic. */
    allocations: z
      .array(z.object({ scheduleId: z.uuid(), amount: MoneyString }))
      .max(200)
      .optional(),
    locale: z.enum(['en', 'bn']).optional(),
  })
  .superRefine((v, ctx) => {
    const cheque = v.mode === 'cheque' || v.mode === 'pay_order';
    if (cheque && !v.chequeNo)
      ctx.addIssue({ code: 'custom', path: ['chequeNo'], message: 'Required' });
    if (cheque && !v.chequeDate)
      ctx.addIssue({ code: 'custom', path: ['chequeDate'], message: 'Required' });
    if (!cheque && !v.depositAccountId)
      ctx.addIssue({ code: 'custom', path: ['depositAccountId'], message: 'Required' });
    if (v.mode === 'mobile_banking' && !v.referenceNo)
      ctx.addIssue({ code: 'custom', path: ['referenceNo'], message: 'Required' });
  });
export type CreateCollectionRequest = z.input<typeof CreateCollectionRequestSchema>;

export const CollectionDetailSchema = CollectionListItemSchema.extend({
  version: z.number().int(),
  amountInWords: z.object({ en: z.string(), bn: z.string() }),
  booking: z.object({ id: z.uuid(), docNo: z.string().nullable() }),
  sale: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
  projectName: z.string(),
  payerId: z.uuid(),
  depositAccount: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  bankName: z.string().nullable(),
  branch: z.string().nullable(),
  referenceNo: z.string().nullable(),
  provider: z.string().nullable(),
  senderNo: z.string().nullable(),
  voucherDocNo: z.string().nullable(),
  manual: z.boolean(),
  remarks: z.string().nullable(),
  cancelReason: z.string().nullable(),
  allocations: z.array(AllocationViewSchema),
  /** After this receipt (success panel). */
  overdueAfter: Money,
  nextDue: z.object({ amount: Money, date: BusinessDate }).nullable(),
});
export type CollectionDetail = z.infer<typeof CollectionDetailSchema>;

export const CancelCollectionRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Say why').max(500),
  version: z.number().int(),
});
export type CancelCollectionRequest = z.input<typeof CancelCollectionRequestSchema>;

export const DepositAccountsResponseSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
      nameBn: z.string().nullable(),
      kind: z.enum(['cash', 'bank']),
    }),
  ),
});
export type DepositAccount = z.infer<typeof DepositAccountsResponseSchema>['items'][number];

export const RecentCollectionsResponseSchema = z.object({
  items: z.array(CollectionListItemSchema),
});
