// Agents & commissions, construction progress and budget (08-MODULES/real-estate.md §4, §5;
// P5-13, P5-14). Amounts are decimal strings; percents are strings like "37.50".
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';

const Money = z.string();
const Percent = z.string().regex(/^\d{1,3}(\.\d{1,2})?$/, 'A percent like 40 or 37.5');

// ---------------------------------------------------------------- commissions (P5-13)

export const COMMISSION_TRIGGERS = [
  'booking_confirmed',
  'sale_made',
  'collection_percent',
] as const;
export const COMMISSION_LINE_STATUSES = ['pending', 'earned', 'paid', 'cancelled'] as const;

export const CommissionLineSchema = z.object({
  id: z.uuid(),
  seq: z.number().int(),
  trigger: z.enum(COMMISSION_TRIGGERS),
  thresholdPercent: z.string().nullable(),
  sharePercent: z.string(),
  amount: Money,
  status: z.enum(COMMISSION_LINE_STATUSES),
  earnedOn: BusinessDate.nullable(),
  paidOn: BusinessDate.nullable(),
  accrualDocNo: z.string().nullable(),
  payoutDocNo: z.string().nullable(),
});
export type CommissionLine = z.infer<typeof CommissionLineSchema>;

export const CommissionDetailSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  status: z.enum(['active', 'cancelled']),
  agent: z.object({ id: z.uuid(), name: z.string() }),
  booking: z.object({ id: z.uuid(), docNo: z.string().nullable() }),
  sale: z.object({ id: z.uuid(), docNo: z.string() }).nullable(),
  unitCode: z.string(),
  projectName: z.string(),
  ruleName: z.string().nullable(),
  basis: z.enum(['percent', 'per_sft', 'fixed']),
  value: z.string(),
  baseAmount: z.string(),
  total: Money,
  earned: Money,
  paid: Money,
  /** What the customer has paid towards the price, as % of it (collection stages). */
  collectedPercent: z.string(),
  lines: z.array(CommissionLineSchema),
});
export type CommissionDetail = z.infer<typeof CommissionDetailSchema>;

export const PayCommissionRequestSchema = z.object({
  date: BusinessDate,
  accountId: z.uuid(),
  chequeNo: z.string().trim().max(30).nullish(),
  version: z.number().int(),
});
export type PayCommissionRequest = z.input<typeof PayCommissionRequestSchema>;

// ---------------------------------------------------------------- construction (P5-14)

export const WORK_PACKAGES = [
  'piling',
  'foundation',
  'structure',
  'roof_casting',
  'brickwork',
  'plaster',
  'electrical',
  'plumbing',
  'lift',
  'finishing',
  'external',
] as const;
export type WorkPackage = (typeof WORK_PACKAGES)[number];
export const COST_HEADS = [
  'land',
  'design_approval',
  'civil',
  'electrical',
  'plumbing',
  'lift',
  'generator',
  'finishing',
  'marketing',
  'admin',
  'other',
] as const;
export type CostHead = (typeof COST_HEADS)[number];

export const AddProgressRequestSchema = z.object({
  buildingId: z.uuid().nullish(),
  workPackage: z.enum(WORK_PACKAGES),
  percent: Percent.refine((v) => Number(v) <= 100, 'At most 100'),
  date: BusinessDate,
  note: z.string().trim().max(500).nullish(),
});
export type AddProgressRequest = z.input<typeof AddProgressRequestSchema>;

export const SetBudgetRequestSchema = z.object({
  lines: z
    .array(
      z.object({
        costHead: z.enum(COST_HEADS),
        accountId: z.uuid(),
        amount: MoneyString,
        note: z.string().trim().max(200).nullish(),
      }),
    )
    .max(COST_HEADS.length),
});
export type SetBudgetRequest = z.input<typeof SetBudgetRequestSchema>;

export const ConstructionOverviewSchema = z.object({
  project: z.object({ id: z.uuid(), code: z.string(), name: z.string() }),
  buildings: z.array(z.object({ id: z.uuid(), code: z.string(), name: z.string() })),
  /** Latest percent per building for each work package; `average` over the buildings. */
  packages: z.array(
    z.object({
      workPackage: z.enum(WORK_PACKAGES),
      byBuilding: z.record(z.string(), z.string()),
      average: z.string(),
    }),
  ),
  /** Average of the work packages started (a simple overall figure). */
  overall: z.string(),
  milestones: z.array(
    z.object({
      id: z.uuid(),
      key: z.string(),
      name: z.string(),
      expectedOn: BusinessDate.nullable(),
      reachedOn: BusinessDate.nullable(),
      workPackage: z.enum(WORK_PACKAGES).nullable(),
      triggerPercent: z.string().nullable(),
      buildingCode: z.string().nullable(),
    }),
  ),
  recent: z.array(
    z.object({
      id: z.uuid(),
      date: BusinessDate,
      buildingCode: z.string().nullable(),
      workPackage: z.enum(WORK_PACKAGES),
      percent: z.string(),
      note: z.string().nullable(),
      byName: z.string().nullable(),
    }),
  ),
  budget: z.object({
    lines: z.array(
      z.object({
        costHead: z.enum(COST_HEADS),
        accountId: z.uuid(),
        accountCode: z.string(),
        accountName: z.string(),
        budget: Money,
        actual: Money,
        variance: Money,
        note: z.string().nullable(),
      }),
    ),
    totals: z.object({ budget: Money, actual: Money, variance: Money }),
  }),
});
export type ConstructionOverview = z.infer<typeof ConstructionOverviewSchema>;

export const AddProgressResponseSchema = z.object({
  overview: ConstructionOverviewSchema,
  /** Milestones this entry reached, with how many dues got their date. */
  reached: z.array(z.object({ key: z.string(), name: z.string(), dated: z.number().int() })),
});
export type AddProgressResponse = z.infer<typeof AddProgressResponseSchema>;
