// Real estate (08-MODULES/real-estate.md §2–§3.1; wireframe re-availability-grid.md; P5-01..P5-04,
// P5-06): unit statuses, the price breakdown, the availability grid and holds. Money is a decimal
// string everywhere (AGENTS rule 5); areas are quantities (`numeric(18,4)`).
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';

const Money = z.string();

/** The unit status machine (real-estate §2.4); changed only by the unit status service. */
export const UNIT_STATUSES = [
  'available',
  'held',
  'booked',
  'sold',
  'registered',
  'handed_over',
  'blocked',
  'not_for_sale',
] as const;
export type UnitStatus = (typeof UNIT_STATUSES)[number];

export const UNIT_TYPES = [
  'flat',
  'duplex',
  'penthouse',
  'plot',
  'shop',
  'office',
  'parking',
  'storage',
] as const;
export type UnitType = (typeof UNIT_TYPES)[number];

export const FACINGS = [
  'north',
  'south',
  'east',
  'west',
  'north_east',
  'north_west',
  'south_east',
  'south_west',
] as const;
export type Facing = (typeof FACINGS)[number];

// ---------------------------------------------------------------- price (P5-03)

export const PriceLineSchema = z.object({
  /** Premium rule id; null for the fixed parts (parking, charges). */
  ruleId: z.uuid().nullable(),
  kind: z.enum(['floor', 'corner', 'facing', 'view', 'unit_type', 'other']),
  label: z.string(),
  amount: Money,
});
export type PriceLine = z.infer<typeof PriceLineSchema>;

export const UnitPriceSchema = z.object({
  unitId: z.uuid(),
  date: BusinessDate,
  priceList: z.object({ id: z.uuid(), name: z.string(), effectiveFrom: BusinessDate }).nullable(),
  /** Where the rate came from: a price-list rate row, or the unit's own base rate. */
  rateSource: z.enum(['price_list', 'unit']),
  ratePerSft: Money,
  /** Saleable area the rate applies to (sft; katha for plots priced per katha). */
  area: z.string(),
  base: Money,
  premiums: z.array(PriceLineSchema),
  premiumTotal: Money,
  parking: Money,
  utility: Money,
  other: Money,
  total: Money,
});
export type UnitPrice = z.infer<typeof UnitPriceSchema>;

export const UnitPriceQuerySchema = z.object({ date: BusinessDate.optional() });

export const ApplyPriceListResponseSchema = z.object({
  /** Available units repriced (base rate, base price and total stored). */
  updated: z.number().int(),
  /** Units left alone: held, booked, sold and later, landowner units. */
  skipped: z.number().int(),
});
export type ApplyPriceListResponse = z.infer<typeof ApplyPriceListResponseSchema>;

// ---------------------------------------------------------------- availability (P5-04)

export const ProjectPickerItemSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  projectType: z.string(),
  status: z.string(),
});
export const ProjectPickerResponseSchema = z.object({ items: z.array(ProjectPickerItemSchema) });
export type ProjectPickerItem = z.infer<typeof ProjectPickerItemSchema>;

export const AvailabilityQuerySchema = z.object({ projectId: z.uuid() });

export const AvailabilityHoldSchema = z.object({
  id: z.uuid(),
  expiresAt: z.string(),
  /** Customer name; null without `re.sale.read` (privacy, wireframe §3). */
  holderName: z.string().nullable(),
  /** Held by a booking being filled in (wizard draft): "Held (draft)". */
  draft: z.boolean(),
  /** The booking of a draft hold (resume link). */
  bookingId: z.uuid().nullable(),
});

export const AvailabilityUnitSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  buildingId: z.uuid().nullable(),
  floorId: z.uuid().nullable(),
  /** Floor level (−2 … N); null for plots and units without a floor. */
  level: z.number().int().nullable(),
  /** Column within the floor (letter or plot block position), for the grid. */
  position: z.string().nullable(),
  unitType: z.enum(UNIT_TYPES),
  sizeSft: z.string().nullable(),
  sizeKatha: z.string().nullable(),
  bedrooms: z.number().int().nullable(),
  facing: z.string().nullable(),
  view: z.string().nullable(),
  corner: z.boolean(),
  ownership: z.enum(['developer', 'landowner']),
  status: z.enum(UNIT_STATUSES),
  total: Money,
  version: z.number().int(),
  hold: AvailabilityHoldSchema.nullable(),
  blockReason: z.string().nullable(),
});
export type AvailabilityUnit = z.infer<typeof AvailabilityUnitSchema>;

export const AvailabilityResponseSchema = z.object({
  project: ProjectPickerItemSchema,
  buildings: z.array(
    z.object({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
      floors: z.array(z.object({ id: z.uuid(), level: z.number().int(), label: z.string() })),
    }),
  ),
  units: z.array(AvailabilityUnitSchema),
  /** Hold length the Hold dialog offers (settings `real_estate.hold_hours`, `…hold_max_hours`). */
  holdHours: z.number().int(),
  holdMaxHours: z.number().int(),
  updatedAt: z.string(),
});
export type AvailabilityResponse = z.infer<typeof AvailabilityResponseSchema>;

// ---------------------------------------------------------------- holds & blocks (P5-06)

export const HOLD_STATUSES = ['active', 'released', 'expired', 'converted'] as const;

export const HoldSchema = z.object({
  id: z.uuid(),
  unitId: z.uuid(),
  unitCode: z.string(),
  partyId: z.uuid().nullable(),
  customerName: z.string(),
  phone: z.string().nullable(),
  heldAt: z.string(),
  expiresAt: z.string(),
  holdMoney: Money,
  status: z.enum(HOLD_STATUSES),
  note: z.string().nullable(),
});
export type Hold = z.infer<typeof HoldSchema>;

export const CreateHoldRequestSchema = z
  .object({
    unitId: z.uuid(),
    /** The unit version the user saw (stale → 409). */
    version: z.number().int().optional(),
    partyId: z.uuid().nullish(),
    customerName: z.string().trim().max(160).nullish(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 -]{6,20}$/, 'Enter a phone number like 01711-000000')
      .nullish(),
    /** Hours; default and maximum from settings. */
    hours: z
      .number()
      .int()
      .min(1)
      .max(24 * 30)
      .optional(),
    holdMoney: MoneyString.nullish(),
    note: z.string().trim().max(500).nullish(),
  })
  .refine((v) => v.partyId || v.customerName, {
    message: 'Choose a customer or type a name',
    path: ['customerName'],
  });
export type CreateHoldRequest = z.input<typeof CreateHoldRequestSchema>;

export const ReleaseHoldRequestSchema = z.object({
  reason: z.string().trim().max(500).nullish(),
});

export const BlockUnitRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Say why').max(500),
  version: z.number().int().optional(),
});
export const UnblockUnitRequestSchema = z.object({
  reason: z.string().trim().max(500).nullish(),
  version: z.number().int().optional(),
});
export type BlockUnitRequest = z.input<typeof BlockUnitRequestSchema>;
export type UnblockUnitRequest = z.input<typeof UnblockUnitRequestSchema>;
export type ReleaseHoldRequest = z.input<typeof ReleaseHoldRequestSchema>;

export const UnitStatusChangeResponseSchema = z.object({
  unitId: z.uuid(),
  status: z.enum(UNIT_STATUSES),
  version: z.number().int(),
});

// ---------------------------------------------------------------- payment plans & schedules (P5-08)

export const DUE_TYPES = [
  'booking_money',
  'down_payment',
  'installment',
  'milestone',
  'charge',
  /** Property VAT added on top of a price due (P8-01). */
  'vat',
] as const;
export type DueType = (typeof DUE_TYPES)[number];
/** What a user may enter on a schedule (VAT dues are the system's). */
export const ENTERED_DUE_TYPES = [
  'booking_money',
  'down_payment',
  'installment',
  'milestone',
  'charge',
] as const satisfies readonly DueType[];
export type EnteredDueType = (typeof ENTERED_DUE_TYPES)[number];
export const DUE_STATUSES = [
  'paid',
  'waived',
  'awaiting_milestone',
  'overdue',
  'partial',
  'due',
  'upcoming',
] as const;
export type DueStatus = (typeof DUE_STATUSES)[number];

export const ScheduleLineSchema = z.object({
  /** Null in a preview (not saved yet). */
  id: z.uuid().nullable(),
  seq: z.number().int(),
  dueType: z.enum(DUE_TYPES),
  partNo: z.number().int(),
  partCount: z.number().int(),
  label: z.string().nullable(),
  dueDate: BusinessDate.nullable(),
  milestoneKey: z.string().nullable(),
  chargeKey: z.string().nullable(),
  amount: Money,
  paidAmount: Money,
  waivedAmount: Money,
  status: z.enum(DUE_STATUSES),
});
export type ScheduleLine = z.infer<typeof ScheduleLineSchema>;

/** A due as the user edits it (custom schedule in the wizard, reschedule dialog). */
export const ScheduleRowInputSchema = z.object({
  dueType: z.enum(ENTERED_DUE_TYPES),
  label: z.string().trim().max(120).nullish(),
  dueDate: BusinessDate.nullable(),
  milestoneKey: z.string().trim().max(60).nullish(),
  amount: MoneyString,
});
export type ScheduleRowInput = z.input<typeof ScheduleRowInputSchema>;

export const PaymentPlanOptionSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  projectId: z.uuid().nullable(),
});
export const PaymentPlanOptionsResponseSchema = z.object({
  items: z.array(PaymentPlanOptionSchema),
});
export type PaymentPlanOption = z.infer<typeof PaymentPlanOptionSchema>;

export const ScheduleRevisionSchema = z.object({
  revision: z.number().int(),
  kind: z.enum(['generated', 'rescheduled', 'milestone']),
  reason: z.string().nullable(),
  total: Money,
  at: z.string(),
  byName: z.string().nullable(),
  rows: z.number().int(),
});
export type ScheduleRevision = z.infer<typeof ScheduleRevisionSchema>;

export const RescheduleRequestSchema = z.object({
  reason: z.string().trim().min(1, 'Say why').max(500),
  rows: z.array(ScheduleRowInputSchema).min(1).max(400),
});
export type RescheduleRequest = z.input<typeof RescheduleRequestSchema>;

export const ReachMilestoneRequestSchema = z.object({ date: BusinessDate });
export const ReachMilestoneResponseSchema = z.object({
  milestoneKey: z.string(),
  date: BusinessDate,
  /** Dues that got their due date. */
  dated: z.number().int(),
});

// ---------------------------------------------------------------- bookings (P5-07)

export const BOOKING_STATUSES = [
  'draft',
  'pending_approval',
  'confirmed',
  'converted',
  'cancelled',
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const DISCOUNT_KINDS = ['none', 'amount', 'percent'] as const;
export const APPLICANT_ROLES = ['primary', 'co_applicant'] as const;

export const BookingApplicantSchema = z.object({
  partyId: z.uuid(),
  role: z.enum(APPLICANT_ROLES),
  code: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  nid: z.string().nullable(),
});
export type BookingApplicant = z.infer<typeof BookingApplicantSchema>;

export const NomineeSchema = z.object({
  name: z.string().trim().min(1).max(160),
  relation: z.string().trim().min(1).max(60),
  sharePercent: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'A percent like 50 or 33.33'),
  phone: z.string().trim().max(20).nullish(),
  nid: z.string().trim().max(20).nullish(),
});
export type Nominee = z.input<typeof NomineeSchema>;

/** A problem that keeps a draft from being confirmed (`path` = the wizard field). */
export const BookingIssueSchema = z.object({
  step: z.number().int().min(1).max(6),
  path: z.string(),
  code: z.string(),
  message: z.string(),
});
export type BookingIssue = z.infer<typeof BookingIssueSchema>;

export const BookingDetailSchema = z.object({
  id: z.uuid(),
  docNo: z.string().nullable(),
  status: z.enum(BOOKING_STATUSES),
  version: z.number().int(),
  step: z.number().int(),
  ready: z.boolean(),
  bookingDate: BusinessDate,
  project: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  unit: z.object({
    id: z.uuid(),
    code: z.string(),
    status: z.enum(UNIT_STATUSES),
    unitType: z.enum(UNIT_TYPES),
    sizeSft: z.string().nullable(),
    floorLabel: z.string().nullable(),
    facing: z.string().nullable(),
  }),
  hold: z.object({ id: z.uuid(), expiresAt: z.string(), status: z.enum(HOLD_STATUSES) }).nullable(),
  leadId: z.uuid().nullable(),
  /** The agent who brought the sale (commission, P5-13). */
  agent: z.object({ id: z.uuid(), name: z.string() }).nullable(),
  applicants: z.array(BookingApplicantSchema),
  nominees: z.array(NomineeSchema),
  /** The price the booking uses (frozen when it was made ready), with its breakdown. */
  price: UnitPriceSchema,
  /** Today's price differs from the frozen one (review banner: accept the new price). */
  priceChanged: z.boolean(),
  currentTotal: Money,
  discountKind: z.enum(DISCOUNT_KINDS),
  discountValue: z.string().nullable(),
  discountAmount: Money,
  discountReason: z.string().nullable(),
  /** Price after discount: what the schedule adds up to. */
  amount: Money,
  /**
   * Property VAT added on top of the price (P8-01): the rate (fixed when confirmed, today's while
   * a draft) and the VAT on the price; each price due gets a VAT due. Null = none.
   */
  vat: z
    .object({ pct: z.string(), code: z.string().nullable(), amount: Money })
    .nullable()
    .optional(),
  amountInWords: z.object({ en: z.string(), bn: z.string() }),
  bookingMoney: Money,
  /** Discount above this needs approval (`real_estate.discount_approval_above`). */
  discountApprovalAbove: Money,
  planId: z.uuid().nullable(),
  scheduleCustom: z.boolean(),
  schedule: z.array(ScheduleLineSchema),
  /** A plan or custom schedule that doesn't work (percent total, sum) — shown on step 4. */
  scheduleError: z.string().nullable(),
  documentsMissing: z.boolean(),
  note: z.string().nullable(),
  issues: z.array(BookingIssueSchema),
  /** Confirming will ask for approval (discount above the limit or an edited schedule). */
  needsApproval: z.boolean(),
  /** Open approval request while pending. */
  approvalRequestId: z.uuid().nullable(),
  revisions: z.array(ScheduleRevisionSchema),
  cancelReason: z.string().nullable(),
});
export type BookingDetail = z.infer<typeof BookingDetailSchema>;

export const CreateBookingRequestSchema = z.object({
  unitId: z.uuid(),
  /** The unit version the user saw (stale → 409). */
  version: z.number().int().optional(),
  partyId: z.uuid().nullish(),
  leadId: z.uuid().nullish(),
});
export type CreateBookingRequest = z.input<typeof CreateBookingRequestSchema>;

export const UpdateBookingRequestSchema = z.object({
  version: z.number().int(),
  step: z.number().int().min(1).max(6).optional(),
  bookingDate: BusinessDate.optional(),
  applicants: z
    .array(z.object({ partyId: z.uuid(), role: z.enum(APPLICANT_ROLES) }))
    .max(6)
    .optional(),
  nominees: z.array(NomineeSchema).max(6).optional(),
  discountKind: z.enum(DISCOUNT_KINDS).optional(),
  discountValue: z
    .string()
    .regex(/^\d{1,14}(\.\d{1,4})?$/, 'Enter an amount like 50000')
    .nullish(),
  discountReason: z.string().trim().max(500).nullish(),
  planId: z.uuid().nullish(),
  /** A hand-edited schedule (needs approval), or null to go back to the plan's. */
  schedule: z.array(ScheduleRowInputSchema).max(400).nullish(),
  documentsMissing: z.boolean().optional(),
  note: z.string().trim().max(2000).nullish(),
  agentId: z.uuid().nullable().optional(),
  /** Take today's price (after the review banner). */
  acceptPrice: z.literal(true).optional(),
});
export type UpdateBookingRequest = z.input<typeof UpdateBookingRequestSchema>;

export const BookingVersionRequestSchema = z.object({ version: z.number().int() });

// ---------------------------------------------------------------- applicants (P5-07)

export const ApplicantMatchSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  nid: z.string().nullable(),
  matchedOn: z.enum(['phone', 'nid']),
});
export const ApplicantMatchesResponseSchema = z.object({ items: z.array(ApplicantMatchSchema) });
export type ApplicantMatch = z.infer<typeof ApplicantMatchSchema>;
export const ApplicantDuplicatesQuerySchema = z.object({
  phone: z.string().max(20).optional(),
  nid: z.string().max(20).optional(),
});

const BdPhone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 -]{6,20}$/, 'Enter a phone number like 01711-000000');
const Nid = z
  .string()
  .trim()
  .regex(/^[0-9]{10}$|^[0-9]{13}$|^[0-9]{17}$/, 'An NID has 10, 13 or 17 digits');

export const CreateApplicantRequestSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(160),
  nameBn: z.string().trim().max(160).nullish(),
  phone: BdPhone,
  email: z.email().nullish().or(z.literal('')),
  nid: Nid.nullish().or(z.literal('')),
  fatherName: z.string().trim().max(160).nullish(),
  motherName: z.string().trim().max(160).nullish(),
  spouseName: z.string().trim().max(160).nullish(),
  dateOfBirth: BusinessDate.nullish(),
  profession: z.string().trim().max(120).nullish(),
  passportNo: z.string().trim().max(20).nullish(),
  presentAddress: z.string().trim().max(500).nullish(),
  permanentAddress: z.string().trim().max(500).nullish(),
  nrb: z.boolean().optional(),
  /** Create anyway although the phone or NID matches someone (audited). */
  duplicateReason: z.string().trim().max(500).nullish(),
});
export type CreateApplicantRequest = z.input<typeof CreateApplicantRequestSchema>;
export const CreateApplicantResponseSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  nid: z.string().nullable(),
});
