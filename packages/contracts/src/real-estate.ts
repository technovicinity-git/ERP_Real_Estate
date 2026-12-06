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
