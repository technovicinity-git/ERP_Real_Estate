// Getting a new client ready (P9-10): the company profile shown on every print, and the setup
// checklist — what is configured and what is still to do, each step linking to its screen.
import { z } from 'zod';

const opt = (max: number) => z.string().trim().max(max).nullable().default(null);

export const CompanyAddressSchema = z.object({
  line1: z.string().trim().min(1).max(200),
  line2: opt(200),
  city: opt(100),
  postcode: opt(20),
  phone: opt(40),
  email: z.email().max(200).nullable().default(null),
});
export type CompanyAddress = z.infer<typeof CompanyAddressSchema>;

/** BD registration numbers: digits with optional dashes (BIN 9–13, TIN 12, trade licence). */
const RegNo = z
  .string()
  .trim()
  .regex(/^[0-9][0-9-]{3,29}$/, 'Digits and dashes only')
  .nullable()
  .default(null);

export const CompanyProfileSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  legalName: z.string().nullable(),
  bin: z.string().nullable(),
  tin: z.string().nullable(),
  tradeLicense: z.string().nullable(),
  address: CompanyAddressSchema.nullable(),
  baseCurrency: z.string(),
  fiscalYearStart: z.number().int(),
  version: z.number().int(),
});
export type CompanyProfile = z.infer<typeof CompanyProfileSchema>;

export const UpdateCompanyProfileRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  legalName: opt(300),
  bin: RegNo,
  tin: RegNo,
  tradeLicense: z.string().trim().max(60).nullable().default(null),
  address: CompanyAddressSchema.nullable().default(null),
  version: z.number().int().min(0),
});
export type UpdateCompanyProfileRequest = z.input<typeof UpdateCompanyProfileRequestSchema>;

export const SETUP_STEP_GROUPS = ['company', 'access', 'accounting', 'sales', 'messaging'] as const;

export const SetupStepSchema = z.object({
  /** Translation keys `setup.step.<key>.title` / `.hint` in the web app. */
  key: z.string(),
  group: z.enum(SETUP_STEP_GROUPS),
  done: z.boolean(),
  /** Nice to have; the client can work without it. */
  optional: z.boolean(),
  /** Records found (entity steps) or still missing (number series), when it helps. */
  count: z.number().int().nullable(),
  /** Where to do it. */
  href: z.string(),
});
export type SetupStep = z.infer<typeof SetupStepSchema>;

export const SetupChecklistResponseSchema = z.object({
  steps: z.array(SetupStepSchema),
  /** Required steps done / required steps. */
  done: z.number().int(),
  total: z.number().int(),
});
export type SetupChecklistResponse = z.infer<typeof SetupChecklistResponseSchema>;
