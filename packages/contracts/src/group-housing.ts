// Group housing API shapes (08-MODULES/group-housing.md §1–§2, 07 §4; P5b-02, P5b-03). Lands,
// Groups, land owners and decisions themselves use the generic entity API; these are the
// action endpoints: land units (generate, reserve, release), member registration with the
// duplicate check, and the Group builder (live unit preview, add/remove members).
import { z } from 'zod';

import { BusinessDate } from './dates.js';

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
