// Group housing API shapes (08-MODULES/group-housing.md §1–§5, 07 §4; P5b-02 … P5b-06). Lands,
// Groups, land owners and decisions themselves use the generic entity API; these are the
// action endpoints: land units (generate, reserve, release), member registration with the
// duplicate check, and the Group builder (live unit preview, add/remove members).
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';

const Quantity = z.string().regex(/^\d{1,14}(\.\d{1,4})?$/, 'Enter a number like 2.5');

export const LAND_UNIT_STATUSES = ['available', 'reserved', 'sold'] as const;
export const LAND_STATUSES = ['acquiring', 'selling', 'sold_out', 'in_project', 'closed'] as const;
export const GROUP_STATUSES = [
  'forming',
  'assigned',
  'decision_pending',
  'stayed',
  'exited',
  'in_project',
] as const;
export const MEMBER_STATUSES = ['registered', 'active', 'defaulter', 'replaced', 'exited'] as const;

export const LandSummarySchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  name: z.string(),
  acquisitionType: z.enum(['purchase', 'deal']),
  status: z.enum(LAND_STATUSES),
  totalUnits: z.number().int(),
  companyUnits: z.number().int(),
  ownerUnits: z.number().int(),
  unitsReserved: z.number().int(),
  unitsSold: z.number().int(),
  unitPrice: z.string().nullable(),
  projectId: z.uuid().nullable(),
});
export type LandSummary = z.infer<typeof LandSummarySchema>;

export const LandUnitSchema = z.object({
  id: z.uuid(),
  seq: z.number().int(),
  code: z.string(),
  ownerType: z.enum(['company', 'landowner']),
  shareBasis: z.enum(['equal', 'size']),
  sizeDecimal: z.string().nullable(),
  /** `reserved` only while the reservation runs; an expired one reads `available`. */
  status: z.enum(LAND_UNIT_STATUSES),
  reservedUntil: z.string().nullable(),
  member: z.object({ id: z.uuid(), memberNo: z.string(), name: z.string() }).nullable(),
  saleId: z.uuid().nullable(),
});
export type LandUnit = z.infer<typeof LandUnitSchema>;

export const LandUnitsResponseSchema = z.object({
  land: LandSummarySchema,
  units: z.array(LandUnitSchema),
});
export type LandUnitsResponse = z.infer<typeof LandUnitsResponseSchema>;

export const GenerateLandUnitsRequestSchema = z
  .object({
    totalUnits: z.number().int().min(1).max(2000),
    /** Units kept by the landowner (deal land); never on sale. */
    ownerUnits: z.number().int().min(0).max(2000).default(0),
    shareBasis: z.enum(['equal', 'size']).default('equal'),
    /** Size of each unit when the share is by size (decimal). */
    sizeDecimal: Quantity.nullish(),
  })
  .refine((v) => v.ownerUnits < v.totalUnits, {
    path: ['ownerUnits'],
    message: 'Leave at least one unit for the company to sell',
  });
export type GenerateLandUnitsRequest = z.input<typeof GenerateLandUnitsRequestSchema>;

export const ReserveLandUnitsRequestSchema = z.object({
  unitIds: z.array(z.uuid()).min(1).max(200),
  /** How long the reservation holds (default 48 hours). */
  hours: z.number().int().min(1).max(720).default(48),
});
export type ReserveLandUnitsRequest = z.input<typeof ReserveLandUnitsRequestSchema>;
export const ReleaseLandUnitsRequestSchema = z.object({
  unitIds: z.array(z.uuid()).min(1).max(200),
});

// ---------------------------------------------------------------- members (P5b-03)

export const MemberSummarySchema = z.object({
  id: z.uuid(),
  memberNo: z.string(),
  partyId: z.uuid(),
  name: z.string(),
  nameBn: z.string().nullable(),
  phone: z.string().nullable(),
  nid: z.string().nullable(),
  status: z.enum(MEMBER_STATUSES),
  registeredOn: BusinessDate,
});
export type MemberSummary = z.infer<typeof MemberSummarySchema>;

/** A person is registered once: an existing party, or a new person (duplicate-checked). */
export const RegisterMemberRequestSchema = z
  .object({
    partyId: z.uuid().nullish(),
    name: z.string().trim().min(2).max(160).nullish(),
    nameBn: z.string().trim().max(160).nullish(),
    phone: z
      .string()
      .trim()
      .regex(/^\+?[0-9 -]{6,20}$/, 'Enter a phone number like 01711-000000')
      .nullish(),
    nid: z
      .string()
      .trim()
      .regex(/^[0-9]{10,17}$/, 'NID has 10, 13 or 17 digits')
      .nullish(),
    email: z.email().nullish(),
    address: z.string().trim().max(500).nullish(),
    registeredOn: BusinessDate.nullish(),
    notes: z.string().trim().max(2000).nullish(),
  })
  .refine((v) => Boolean(v.partyId) || (Boolean(v.name) && Boolean(v.phone)), {
    path: ['name'],
    message: 'Enter the person’s name and phone, or choose an existing person',
  });
export type RegisterMemberRequest = z.input<typeof RegisterMemberRequestSchema>;
export const MemberResponseSchema = z.object({ member: MemberSummarySchema });

// ---------------------------------------------------------------- Group builder (P5b-03)

const GroupMemberUnits = z.object({
  memberId: z.uuid(),
  memberNo: z.string(),
  name: z.string(),
  /** The member's sold units on the Group's land (live). */
  units: z.array(z.object({ id: z.uuid(), code: z.string() })),
});

export const GroupPreviewSchema = z.object({
  group: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    status: z.enum(GROUP_STATUSES),
    version: z.number().int(),
    projectId: z.uuid().nullable(),
  }),
  land: LandSummarySchema,
  members: z.array(GroupMemberUnits.extend({ joinedOn: BusinessDate })),
  /** Unit holders on the land who aren't in a Group of this land yet. */
  candidates: z.array(GroupMemberUnits),
  totals: z.object({
    members: z.number().int(),
    units: z.number().int(),
    landCompanyUnits: z.number().int(),
    landSold: z.number().int(),
  }),
  /** Earlier members (left the Group), read-only history. */
  history: z.array(
    z.object({
      memberId: z.uuid(),
      memberNo: z.string(),
      name: z.string(),
      joinedOn: BusinessDate,
      leftOn: BusinessDate,
      leftReason: z.string().nullable(),
    }),
  ),
});
export type GroupPreview = z.infer<typeof GroupPreviewSchema>;

export const AddGroupMemberRequestSchema = z.object({ memberId: z.uuid() });
export const RemoveGroupMemberRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
});

// ---------------------------------------------------------------- land unit sales (P5b-04)

export const UNIT_SALE_STATUSES = ['draft', 'confirmed', 'cancelled'] as const;
export const UNIT_SALE_PAYMENT_MODES = [
  'cash',
  'cheque',
  'pay_order',
  'bank_transfer',
  'mobile_banking',
] as const;
export type UnitSalePaymentMode = (typeof UNIT_SALE_PAYMENT_MODES)[number];

/** One step: the land's units, the member (existing or just registered) and the price. */
export const CreateUnitSaleRequestSchema = z.object({
  landId: z.uuid(),
  unitIds: z.array(z.uuid()).min(1).max(200),
  memberId: z.uuid(),
  saleDate: BusinessDate,
  /** Per unit; default the land's unit price. */
  unitPrice: MoneyString.nullish(),
  /** Join the member to this Group of the land as well (optional). */
  groupId: z.uuid().nullish(),
  notes: z.string().trim().max(2000).nullish(),
});
export type CreateUnitSaleRequest = z.input<typeof CreateUnitSaleRequestSchema>;

const Ref = z.object({ id: z.uuid(), docNo: z.string() });

export const UnitSalePaymentSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  paymentDate: BusinessDate,
  amount: z.string(),
  mode: z.enum(UNIT_SALE_PAYMENT_MODES),
  account: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  chequeNo: z.string().nullable(),
  chequeDate: z.string().nullable(),
  bankName: z.string().nullable(),
  referenceNo: z.string().nullable(),
  remarks: z.string().nullable(),
  status: z.enum(['received', 'cancelled']),
  cancelledOn: z.string().nullable(),
  cancelReason: z.string().nullable(),
  voucher: Ref.nullable(),
});
export type UnitSalePayment = z.infer<typeof UnitSalePaymentSchema>;

export const UnitSaleDetailSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  version: z.number().int(),
  saleDate: BusinessDate,
  status: z.enum(UNIT_SALE_STATUSES),
  land: z.object({ id: z.uuid(), docNo: z.string(), name: z.string() }),
  member: z.object({
    id: z.uuid(),
    memberNo: z.string(),
    name: z.string(),
    phone: z.string().nullable(),
  }),
  group: z.object({ id: z.uuid(), code: z.string(), name: z.string() }).nullable(),
  units: z.array(z.object({ id: z.uuid(), code: z.string() })),
  unitPrice: z.string(),
  price: z.string(),
  landCost: z.string(),
  collected: z.string(),
  /** price − collected (server Decimal). */
  due: z.string(),
  voucher: Ref.nullable(),
  cancelledOn: z.string().nullable(),
  cancelReason: z.string().nullable(),
  notes: z.string().nullable(),
  payments: z.array(UnitSalePaymentSchema),
});
export type UnitSaleDetail = z.infer<typeof UnitSaleDetailSchema>;
export const UnitSaleResponseSchema = z.object({ sale: UnitSaleDetailSchema });

export const ReceiveUnitSalePaymentRequestSchema = z
  .object({
    date: BusinessDate,
    amount: MoneyString,
    mode: z.enum(UNIT_SALE_PAYMENT_MODES),
    accountId: z.uuid(),
    chequeNo: z.string().trim().max(30).nullish(),
    chequeDate: BusinessDate.nullish(),
    bankName: z.string().trim().max(120).nullish(),
    referenceNo: z.string().trim().max(60).nullish(),
    remarks: z.string().trim().max(500).nullish(),
    version: z.number().int(),
  })
  .refine((v) => (v.mode !== 'cheque' && v.mode !== 'pay_order') || !!v.chequeNo?.trim(), {
    message: 'Enter the cheque or pay order number',
    path: ['chequeNo'],
  });
export type ReceiveUnitSalePaymentRequest = z.input<typeof ReceiveUnitSalePaymentRequestSchema>;

export const CancelUnitSalePaymentRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  version: z.number().int(),
});
export const CancelUnitSaleRequestSchema = CancelUnitSalePaymentRequestSchema;
export type CancelUnitSaleRequest = z.input<typeof CancelUnitSaleRequestSchema>;

/** Lands with units on sale and the cash/bank accounts payments go into (the sale screen). */
export const UnitSaleOptionsSchema = z.object({
  lands: z.array(LandSummarySchema),
  accounts: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
});
export type UnitSaleOptions = z.infer<typeof UnitSaleOptionsSchema>;

// ---------------------------------------------------------------- group projects (P5b-05)

export const CreateGroupProjectRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9A-Za-z_-]{1,20}$/, 'Letters, digits, - and _ (up to 20)'),
  name: z.string().trim().min(2).max(160),
  nameBn: z.string().trim().max(160).nullish(),
  district: z.string().trim().max(60).nullish(),
  address: z.string().trim().max(500).nullish(),
  description: z.string().trim().max(2000).nullish(),
  /** Lands moving in (status → in a project; their unit sales stop). */
  landIds: z.array(z.uuid()).max(50).default([]),
});
export type CreateGroupProjectRequest = z.input<typeof CreateGroupProjectRequestSchema>;

const BookRef = z.object({ id: z.uuid(), code: z.string(), name: z.string() });

export const GroupProjectSummarySchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  status: z.string(),
  fundBook: BookRef.nullable(),
  lands: z.number().int(),
  groups: z.number().int(),
  roster: z.number().int(),
});
export type GroupProjectSummary = z.infer<typeof GroupProjectSummarySchema>;
export const GroupProjectListResponseSchema = z.object({
  items: z.array(GroupProjectSummarySchema),
});

const ProjectLand = z.object({
  id: z.uuid(),
  docNo: z.string(),
  name: z.string(),
  status: z.enum(LAND_STATUSES),
  companyUnits: z.number().int(),
  ownerUnits: z.number().int(),
  unitsSold: z.number().int(),
  unitsReserved: z.number().int(),
});
const ProjectGroup = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  status: z.enum(GROUP_STATUSES),
  membersCount: z.number().int(),
  unitsCount: z.number().int(),
  land: z.object({ id: z.uuid(), docNo: z.string(), name: z.string() }),
});

export const GroupProjectDetailSchema = z.object({
  project: GroupProjectSummarySchema.omit({ lands: true, groups: true, roster: true }),
  lands: z.array(ProjectLand),
  /** Groups in the project (their members are on the roster). */
  groups: z.array(ProjectGroup.extend({ addedOn: BusinessDate, membersAdded: z.number().int() })),
  /** Groups of the project's lands still waiting for their stay-or-exit decision. */
  pendingGroups: z.array(ProjectGroup),
  roster: z.object({ total: z.number().int(), active: z.number().int(), units: z.number().int() }),
  requirementId: z.uuid().nullable(),
  committees: z.array(z.object({ id: z.uuid(), name: z.string(), status: z.string() })),
});
export type GroupProjectDetail = z.infer<typeof GroupProjectDetailSchema>;

export const AddProjectLandRequestSchema = z.object({ landId: z.uuid() });
export const AddProjectGroupRequestSchema = z.object({ groupId: z.uuid() });

/** Nothing dropped between stages (§4): lands without a project, stayed Groups outside one. */
export const UnassignedResponseSchema = z.object({
  lands: z.array(ProjectLand),
  groups: z.array(ProjectGroup),
});
export type UnassignedResponse = z.infer<typeof UnassignedResponseSchema>;
