// CRM (08-MODULES/crm.md; P5-05): lead statuses, the phone number rule used to find duplicate leads,
// web lead capture and lead conversion.
import { z } from 'zod';

export const LEAD_STATUSES = [
  'new',
  'contacted',
  'site_visit_scheduled',
  'visited',
  'negotiating',
  'won',
  'lost',
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * The number a phone is compared by. Bangladesh mobiles in any common spelling
 * (`+880 1711-000000`, `8801711000000`, `01711 000 000`, `1711000000`) → `01711000000`; other
 * numbers → their digits (with the country code as typed). Null when there are fewer than 6 digits.
 */
export function normalizePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 6) return null;
  const bd = /^(?:00)?(?:880)?0?(1[3-9]\d{8})$/.exec(digits);
  return bd ? `0${bd[1]}` : digits;
}

export const LeadCaptureRequestSchema = z.object({
  name: z.string().trim().min(1, 'Required').max(160),
  phone: z
    .string()
    .trim()
    .max(20)
    .refine((v) => normalizePhone(v) !== null, 'Enter a phone number like 01711-000000'),
  email: z.email().max(200).nullish().or(z.literal('')),
  message: z.string().trim().max(2000).nullish(),
  /** Project code the enquiry is about (matched by code, ignored when unknown). */
  project: z.string().trim().max(40).nullish(),
  unitType: z.string().trim().max(40).nullish(),
  /** Free tag from the form (`facebook`, `website`); stored on the activity. */
  campaign: z.string().trim().max(80).nullish(),
});
export type LeadCaptureRequest = z.input<typeof LeadCaptureRequestSchema>;

export const LeadCaptureResponseSchema = z.object({
  leadId: z.uuid(),
  /** The phone was already a lead: the enquiry was added to it as an activity. */
  duplicate: z.boolean(),
});
export type LeadCaptureResponse = z.infer<typeof LeadCaptureResponseSchema>;

export const ConvertLeadResponseSchema = z.object({
  leadId: z.uuid(),
  partyId: z.uuid(),
  /** False when an existing customer with the same phone was linked instead. */
  created: z.boolean(),
});
export type ConvertLeadResponse = z.infer<typeof ConvertLeadResponseSchema>;

export const CreateCaptureKeyRequestSchema = z.object({
  label: z.string().trim().min(1, 'Required').max(80),
  sourceId: z.uuid().nullish(),
});
export type CreateCaptureKeyRequest = z.input<typeof CreateCaptureKeyRequestSchema>;
export const CreateCaptureKeyResponseSchema = z.object({
  id: z.uuid(),
  /** Shown once: only its hash is kept. */
  key: z.string(),
  prefix: z.string(),
});
export type CreateCaptureKeyResponse = z.infer<typeof CreateCaptureKeyResponseSchema>;
