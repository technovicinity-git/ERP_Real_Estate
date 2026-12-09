// BD compliance (P8-01, P8-03; 07 §4 "BD compliance"): loading the standard rates and the tax
// setup overview — how many rates there are and what is withheld and not yet deposited.
import { z } from 'zod';

export const BD_WITHHOLDING_KINDS = ['vds', 'tds'] as const;
export type BdWithholdingKind = (typeof BD_WITHHOLDING_KINDS)[number];

const Dec = z.string().regex(/^-?\d+(\.\d+)?$/);

/** The standard rates added (codes the company didn't have yet). */
export const BdLoadStandardResponseSchema = z.object({
  vat: z.array(z.string()),
  withholding: z.array(z.string()),
});
export type BdLoadStandardResponse = z.infer<typeof BdLoadStandardResponseSchema>;

const OpenTotals = z.object({
  /** Deductions not yet deposited by a challan. */
  count: z.number().int(),
  amount: Dec,
  /** The earliest of them (null when none). */
  oldest: z.string().nullable(),
});

export const BdOverviewSchema = z.object({
  vatRates: z.number().int(),
  propertyRates: z.number().int(),
  withholdingRates: z.number().int(),
  profiles: z.number().int(),
  /** How property sales carry VAT (`bd_compliance.property_vat`). */
  propertyVat: z.enum(['added', 'none']),
  open: z.object({ vds: OpenTotals, tds: OpenTotals }),
});
export type BdOverview = z.infer<typeof BdOverviewSchema>;
