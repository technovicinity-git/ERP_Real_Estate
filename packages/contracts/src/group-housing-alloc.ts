// Group housing defaults & replacement, lottery & allocation, handover and project closure
// (08-MODULES/group-housing.md §9, §10, §14; P5b-10, P5b-11; wireframes gh-replacement-wizard,
// gh-lottery-draw). Money is a decimal string computed by the server.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

const Ref = z.object({ id: z.uuid(), docNo: z.string() });
const Named = z.object({ id: z.uuid(), code: z.string(), name: z.string() });
const Person = z.object({ rosterId: z.uuid(), memberNo: z.string(), name: z.string() });

// ---------------------------------------------------------------- defaulters (P5b-10)

export const DefaulterRowSchema = z.object({
  rosterId: z.uuid(),
  memberId: z.uuid(),
  memberNo: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  units: z.number().int(),
  status: z.string(),
  overdueAmount: z.string(),
  overdueMonths: z.number().int(),
  oldestDue: z.string().nullable(),
  defaulterSince: z.string().nullable(),
  replacement: Ref.extend({ status: z.string() }).nullable(),
});
export type DefaulterRow = z.infer<typeof DefaulterRowSchema>;

export const DefaultersResponseSchema = z.object({
  project: Named,
  rule: z.object({ months: z.number().int(), amount: z.string().nullable() }),
  defaulters: z.array(DefaulterRowSchema),
  upToDate: z.number().int(),
  replacements: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string(),
      status: z.string(),
      outgoing: Person,
      incoming: z.object({ memberId: z.uuid(), memberNo: z.string(), name: z.string() }),
      units: z.number().int(),
      effectiveOn: z.string(),
    }),
  ),
});
export type DefaultersResponse = z.infer<typeof DefaultersResponseSchema>;

// ---------------------------------------------------------------- replacement (P5b-10)

export const REPLACEMENT_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'rejected',
  'settled',
  'cancelled',
] as const;
export type ReplacementStatus = (typeof REPLACEMENT_STATUSES)[number];

export const TRANSFER_CHECKLIST = [
  'documents',
  'dues_cleared',
  'noc',
  'signature_outgoing',
  'signature_incoming',
  'signature_committee',
  'registration',
] as const;
export type TransferChecklistItem = (typeof TRANSFER_CHECKLIST)[number];

export const ReplacementInputSchema = z.object({
  outgoingRosterId: z.uuid(),
  incomingMemberId: z.uuid(),
  /** Units taken over (all of the outgoing member's by default). */
  units: z.number().int().min(1).nullish(),
  effectiveOn: BusinessDate,
  payMode: z.enum(['joint_account', 'direct']).default('joint_account'),
  refundCount: z.number().int().min(1).max(36).default(1),
  refundStart: BusinessDate.nullish(),
});
export type ReplacementInput = z.input<typeof ReplacementInputSchema>;

export const SettlementFiguresSchema = z.object({
  paidIn: z.string(),
  forfeiture: z.string(),
  adminFee: z.string(),
  refundOwed: z.string(),
  /** Paid by the incoming member directly to the outgoing one (direct mode: nets the refund). */
  directPayment: z.string(),
  duesTransferred: z.string(),
  futureMonths: z.number().int(),
  futureAmount: z.string(),
  incomingPays: z.string(),
  refunds: z.array(z.object({ seq: z.number().int(), dueOn: z.string(), amount: z.string() })),
  postings: z.array(
    z.object({
      side: z.enum(['debit', 'credit']),
      account: z.string(),
      party: z.string().nullable(),
      amount: z.string(),
    }),
  ),
});
export type SettlementFigures = z.infer<typeof SettlementFiguresSchema>;

export const ReplacementPreviewSchema = z.object({
  outgoing: Person.extend({
    units: z.number().int(),
    status: z.string(),
    entitlement: z.string().nullable(),
    overdue: z.string(),
  }),
  incoming: z.object({ memberId: z.uuid(), memberNo: z.string(), name: z.string() }),
  units: z.number().int(),
  effectiveOn: z.string(),
  payMode: z.enum(['joint_account', 'direct']),
  figures: SettlementFiguresSchema,
});
export type ReplacementPreview = z.infer<typeof ReplacementPreviewSchema>;

export const ReplacementDetailSchema = ReplacementPreviewSchema.extend({
  id: z.uuid(),
  docNo: z.string(),
  version: z.number().int(),
  status: z.enum(REPLACEMENT_STATUSES),
  project: Named,
  refundCount: z.number().int(),
  refundStart: z.string().nullable(),
  submittedAt: z.string().nullable(),
  decidedAt: z.string().nullable(),
  comment: z.string().nullable(),
  voucher: Ref.nullable(),
  settlement: z
    .object({
      id: z.uuid(),
      status: z.enum(['open', 'settled']),
      refundPaid: z.string(),
      refunds: z.array(
        z.object({
          id: z.uuid(),
          seq: z.number().int(),
          dueOn: z.string(),
          amount: z.string(),
          paidOn: z.string().nullable(),
          voucher: Ref.nullable(),
        }),
      ),
    })
    .nullable(),
  checklist: z.array(
    z.object({
      item: z.enum(TRANSFER_CHECKLIST),
      doneOn: z.string().nullable(),
      doneBy: z.string().nullable(),
      note: z.string().nullable(),
    }),
  ),
  accounts: z.array(Named),
});
export type ReplacementDetail = z.infer<typeof ReplacementDetailSchema>;
export const ReplacementResponseSchema = z.object({ replacement: ReplacementDetailSchema });

export const ReplacementDecisionSchema = z.object({
  version: z.number().int(),
  comment: z.string().trim().max(500).nullish(),
});
export type ReplacementDecision = z.input<typeof ReplacementDecisionSchema>;

export const PaySettlementRefundRequestSchema = z.object({
  refundId: z.uuid(),
  date: BusinessDate,
  accountId: z.uuid(),
});
export type PaySettlementRefundRequest = z.input<typeof PaySettlementRefundRequestSchema>;

export const ChecklistTickRequestSchema = z.object({
  item: z.enum(TRANSFER_CHECKLIST),
  done: z.boolean(),
  date: BusinessDate.nullish(),
  note: z.string().trim().max(300).nullish(),
});
export type ChecklistTickRequest = z.input<typeof ChecklistTickRequestSchema>;

// ---------------------------------------------------------------- lottery (P5b-11)

export const DRAW_STATUSES = ['prepared', 'committed', 'drawn', 'revealed', 'superseded'] as const;
export type DrawStatus = (typeof DRAW_STATUSES)[number];

export const InventoryRowSchema = z.object({
  type: z.string(),
  sizeSft: z.string().nullable(),
  apartments: z.number().int(),
  landowner: z.number().int(),
  entitled: z.number().int(),
  ok: z.boolean(),
});
export const InventoryCheckSchema = z.object({
  project: Named,
  rows: z.array(InventoryRowSchema),
  /** Roster members without an entitlement type, units matching no type. */
  missingEntitlement: z.array(Person),
  unmatchedUnits: z.array(
    z.object({ id: z.uuid(), code: z.string(), sizeSft: z.string().nullable() }),
  ),
  ready: z.boolean(),
  minWitnesses: z.number().int(),
  seats: z.array(z.object({ id: z.uuid(), name: z.string(), seat: z.string() })),
});
export type InventoryCheck = z.infer<typeof InventoryCheckSchema>;

export const DrawResultRowSchema = z.object({
  pool: z.string(),
  ticket: z.number().int(),
  rosterId: z.uuid(),
  memberNo: z.string(),
  name: z.string(),
  unitId: z.uuid(),
  unitCode: z.string(),
  floor: z.string().nullable(),
});
export type DrawResultRow = z.infer<typeof DrawResultRowSchema>;

export const DrawDetailSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  version: z.number().int(),
  status: z.enum(DRAW_STATUSES),
  project: Named,
  algorithm: z.string(),
  seedHash: z.string().nullable(),
  /** Only after the reveal. */
  seed: z.string().nullable(),
  pools: z.array(
    z.object({
      type: z.string(),
      tickets: z.number().int(),
      apartments: z.number().int(),
      drawn: z.boolean(),
    }),
  ),
  witnesses: z.array(z.object({ id: z.uuid(), name: z.string(), seat: z.string() })),
  committedAt: z.string().nullable(),
  drawnAt: z.string().nullable(),
  revealedAt: z.string().nullable(),
  verified: z.boolean().nullable(),
  supersededReason: z.string().nullable(),
  result: z.array(DrawResultRowSchema),
});
export type DrawDetail = z.infer<typeof DrawDetailSchema>;
export const DrawResponseSchema = z.object({ draw: DrawDetailSchema });

export const CommitDrawRequestSchema = z.object({
  version: z.number().int(),
  witnessSeatIds: z.array(z.uuid()).min(1).max(20),
});
export const RunDrawRequestSchema = z.object({
  version: z.number().int(),
  /** One pool at a time in the meeting; all remaining pools when omitted. */
  pool: z.string().nullish(),
});
export const RedrawRequestSchema = z.object({
  version: z.number().int(),
  reason: z.string().trim().min(5).max(500),
});
export const VerifyDrawRequestSchema = z.object({ seed: z.string().trim().max(200).nullish() });
export const VerificationSchema = z.object({
  drawId: z.uuid(),
  algorithm: z.string(),
  seed: z.string(),
  seedHash: z.string(),
  hashMatches: z.boolean(),
  rerunMatches: z.boolean(),
  allocations: z.number().int(),
});
export type Verification = z.infer<typeof VerificationSchema>;

export const AllocationRowSchema = z.object({
  id: z.uuid(),
  drawNo: z.string().nullable(),
  rosterId: z.uuid(),
  memberNo: z.string(),
  name: z.string(),
  unitId: z.uuid(),
  unitCode: z.string(),
  floor: z.string().nullable(),
  type: z.string(),
  status: z.enum(['allotted', 'handed_over']),
  handedOverOn: z.string().nullable(),
  handoverException: z.string().nullable(),
  /** The member's dues still open (handover needs them cleared or an exception). */
  memberDue: z.string(),
});
export type AllocationRow = z.infer<typeof AllocationRowSchema>;

export const AllocationOverviewSchema = z.object({
  project: Named,
  draws: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string(),
      status: z.enum(DRAW_STATUSES),
      committedAt: z.string().nullable(),
    }),
  ),
  allocations: z.array(AllocationRowSchema),
});
export type AllocationOverview = z.infer<typeof AllocationOverviewSchema>;

export const HandoverRequestSchema = z.object({
  date: BusinessDate,
  checklist: z.array(z.enum(['keys', 'meters', 'documents', 'inspection'])).default([]),
  /** Handing over with dues still open needs the reason (approved exception). */
  exception: z.string().trim().max(500).nullish(),
});
export type HandoverRequest = z.input<typeof HandoverRequestSchema>;

// ---------------------------------------------------------------- closure (P5b-11)

export const ClosureCheckSchema = z.object({
  project: Named.extend({ status: z.string() }),
  checks: z.array(
    z.object({
      key: z.enum(['handovers', 'fund_balance', 'refunds', 'settlements', 'sign_off']),
      ok: z.boolean(),
      detail: z.string(),
    }),
  ),
  canClose: z.boolean(),
  closedOn: z.string().nullable(),
  signedOffOn: z.string().nullable(),
});
export type ClosureCheck = z.infer<typeof ClosureCheckSchema>;
export const SignOffRequestSchema = z.object({ note: z.string().trim().max(500).nullish() });
export const CloseProjectRequestSchema = z.object({ confirm: z.literal(true) });
