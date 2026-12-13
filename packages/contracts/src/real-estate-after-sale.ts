// After the sale (08-MODULES/real-estate.md §3.6–§3.10; P5-11, P5-12): waivers of late fees and
// charges, cancellation with its refund plan, transfer to new applicants, registration (deed) and
// handover (checklist). Approvals run through the workflow engine (`/e/<entity>/:id/transition`).
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';
import { APPLICANT_ROLES } from './real-estate.js';

const Money = z.string();
const text = (max: number) => z.string().trim().max(max);

// ---------------------------------------------------------------- waivers (P5-11)

export const WAIVER_STATUSES = ['requested', 'pending_approval', 'approved', 'withdrawn'] as const;
export const CreateWaiverRequestSchema = z.object({
  scheduleId: z.uuid(),
  amount: MoneyString.refine((v) => Number(v) > 0, 'More than zero'),
  reason: text(500).min(1, 'Say why'),
});
export type CreateWaiverRequest = z.input<typeof CreateWaiverRequestSchema>;
export const WaiverSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  scheduleId: z.uuid(),
  amount: Money,
  reason: z.string(),
  status: z.enum(WAIVER_STATUSES),
  createdAt: z.string(),
});
export type Waiver = z.infer<typeof WaiverSchema>;

// ---------------------------------------------------------------- cancellation (P5-12)

export const CANCELLATION_STATUSES = [
  'draft',
  'pending_approval',
  'approved',
  'withdrawn',
] as const;
export const FORFEITURE_BASES = ['percent', 'fixed', 'none'] as const;

export const CancellationPreviewRequestSchema = z.object({
  bookingId: z.uuid(),
  forfeitureBasis: z.enum(FORFEITURE_BASES).optional(),
  forfeitureValue: z
    .string()
    .regex(/^\d{1,14}(\.\d{1,4})?$/)
    .optional(),
  adminFee: MoneyString.optional(),
  otherDeduction: MoneyString.optional(),
});
export type CancellationPreviewRequest = z.input<typeof CancellationPreviewRequestSchema>;

export const CancellationPreviewSchema = z.object({
  paid: Money,
  forfeitureBasis: z.enum(FORFEITURE_BASES),
  forfeitureValue: z.string(),
  forfeiture: Money,
  adminFee: Money,
  other: Money,
  refundable: Money,
  /** Why it can't be cancelled now (uncleared cheques, registered, handed over…). */
  blockers: z.array(z.string()),
});
export type CancellationPreview = z.infer<typeof CancellationPreviewSchema>;

export const CreateCancellationRequestSchema = z.object({
  bookingId: z.uuid(),
  reason: text(500).min(1, 'Say why'),
  unitAfter: z.enum(['available', 'blocked']).default('available'),
  forfeitureBasis: z.enum(FORFEITURE_BASES),
  forfeitureValue: z.string().regex(/^\d{1,14}(\.\d{1,4})?$/),
  adminFee: MoneyString.default('0'),
  otherDeduction: MoneyString.default('0'),
  otherDeductionNote: text(200).nullish(),
  refunds: z
    .array(z.object({ dueDate: BusinessDate, amount: MoneyString }))
    .max(60)
    .default([]),
});
export type CreateCancellationRequest = z.input<typeof CreateCancellationRequestSchema>;

export const RefundSchema = z.object({
  id: z.uuid(),
  seq: z.number().int(),
  dueDate: BusinessDate,
  amount: Money,
  status: z.enum(['open', 'paid']),
  paidOn: BusinessDate.nullable(),
  voucherDocNo: z.string().nullable(),
});
export type Refund = z.infer<typeof RefundSchema>;

export const CancellationDetailSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  status: z.enum(CANCELLATION_STATUSES),
  booking: z.object({ id: z.uuid(), docNo: z.string().nullable() }),
  sale: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
  unitCode: z.string(),
  projectName: z.string(),
  customerName: z.string(),
  requestDate: BusinessDate,
  reason: z.string(),
  paid: Money,
  forfeitureBasis: z.enum(FORFEITURE_BASES),
  forfeitureValue: z.string(),
  forfeiture: Money,
  adminFee: Money,
  other: Money,
  otherNote: z.string().nullable(),
  refundable: Money,
  refunded: Money,
  unitAfter: z.enum(['available', 'blocked']),
  executedOn: BusinessDate.nullable(),
  voucherDocNo: z.string().nullable(),
  refunds: z.array(RefundSchema),
});
export type CancellationDetail = z.infer<typeof CancellationDetailSchema>;

export const PayRefundRequestSchema = z.object({
  date: BusinessDate,
  accountId: z.uuid(),
  chequeNo: text(30).nullish(),
  version: z.number().int(),
});
export type PayRefundRequest = z.input<typeof PayRefundRequestSchema>;

// ---------------------------------------------------------------- transfer (P5-12)

export const TRANSFER_STATUSES = ['draft', 'pending_approval', 'approved', 'withdrawn'] as const;
export const CreateTransferRequestSchema = z.object({
  saleId: z.uuid(),
  applicants: z
    .array(z.object({ partyId: z.uuid(), role: z.enum(APPLICANT_ROLES) }))
    .min(1)
    .max(6)
    .refine((a) => a.filter((x) => x.role === 'primary').length === 1, 'One primary applicant'),
  fee: MoneyString.optional(),
  agreementNo: text(60).nullish(),
  reason: text(500).min(1, 'Say why'),
});
export type CreateTransferRequest = z.input<typeof CreateTransferRequestSchema>;

export const TransferSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  status: z.enum(TRANSFER_STATUSES),
  transferDate: BusinessDate,
  fromNames: z.array(z.string()),
  toNames: z.array(z.string()),
  fee: Money,
  reason: z.string(),
  executedOn: BusinessDate.nullable(),
});
export type Transfer = z.infer<typeof TransferSchema>;

// ---------------------------------------------------------------- registration & handover (P5-12)

export const RegistrationSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  status: z.enum(['in_progress', 'done']),
  deedType: z.string(),
  deedNo: z.string().nullable(),
  deedDate: BusinessDate.nullable(),
  subRegistryOffice: z.string().nullable(),
  registrationCost: Money,
  costPaidBy: z.enum(['customer', 'company']),
  stampDuty: Money,
  gainTax: Money,
  mutationNo: z.string().nullable(),
  mutationStatus: z.enum(['none', 'applied', 'done']),
  note: z.string().nullable(),
  completedOn: BusinessDate.nullable(),
});
export type Registration = z.infer<typeof RegistrationSchema>;

export const UpdateRegistrationRequestSchema = z.object({
  version: z.number().int(),
  deedType: text(40).optional(),
  deedNo: text(60).nullish(),
  deedDate: BusinessDate.nullish(),
  subRegistryOffice: text(160).nullish(),
  registrationCost: MoneyString.optional(),
  costPaidBy: z.enum(['customer', 'company']).optional(),
  stampDuty: MoneyString.optional(),
  gainTax: MoneyString.optional(),
  mutationNo: text(60).nullish(),
  mutationStatus: z.enum(['none', 'applied', 'done']).optional(),
  note: text(1000).nullish(),
});
export type UpdateRegistrationRequest = z.input<typeof UpdateRegistrationRequestSchema>;

export const HANDOVER_ITEMS = [
  'keys',
  'electricity',
  'gas',
  'water',
  'fittings',
  'documents',
] as const;
export const ChecklistItemSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
  done: z.boolean(),
  note: text(200).nullish(),
});

export const HandoverSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  status: z.enum(['in_progress', 'pending_approval', 'done']),
  handoverDate: BusinessDate.nullable(),
  checklist: z.array(ChecklistItemSchema),
  outstanding: Money,
  exceptionReason: z.string().nullable(),
  note: z.string().nullable(),
  ready: z.boolean(),
  completedOn: BusinessDate.nullable(),
});
export type Handover = z.infer<typeof HandoverSchema>;

export const UpdateHandoverRequestSchema = z.object({
  version: z.number().int(),
  handoverDate: BusinessDate.nullish(),
  checklist: z.array(ChecklistItemSchema).max(30).optional(),
  exceptionReason: text(500).nullish(),
  note: text(1000).nullish(),
});
export type UpdateHandoverRequest = z.input<typeof UpdateHandoverRequestSchema>;

/** What Sale 360° shows about the sale's later life. */
export const SaleAfterSchema = z.object({
  transfers: z.array(TransferSchema),
  registration: RegistrationSchema.nullable(),
  handover: HandoverSchema.nullable(),
  cancellation: z.object({ id: z.uuid(), status: z.enum(CANCELLATION_STATUSES) }).nullable(),
  waivers: z.array(WaiverSchema),
  revenueOn: BusinessDate.nullable(),
  /** The agent's commission (P5-13). */
  commission: z
    .object({
      id: z.uuid(),
      agentName: z.string(),
      total: Money,
      earned: Money,
      paid: Money,
    })
    .nullable(),
});
export type SaleAfter = z.infer<typeof SaleAfterSchema>;
