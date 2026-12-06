// Accounting API shapes (08-MODULES/accounting.md, 07 §4; P4-01, P4-02, P4-06). Vouchers,
// accounts and mappings themselves use the generic entity API; these are the action endpoints.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

const Label = z.object({ en: z.string(), bn: z.string().optional() });

export const COA_TEMPLATE_KEYS = ['real_estate_bd'] as const;

export const AccountingSetupRequestSchema = z.object({
  template: z.enum(COA_TEMPLATE_KEYS).default('real_estate_bd'),
});
export const AccountingSetupResponseSchema = z.object({
  template: z.string(),
  accountsCreated: z.number().int(),
  fiscalYear: z
    .object({ id: z.uuid(), name: z.string(), startDate: BusinessDate, endDate: BusinessDate })
    .nullable(),
  mappingsCreated: z.number().int(),
  numberSeriesCreated: z.number().int(),
});
export type AccountingSetupResponse = z.infer<typeof AccountingSetupResponseSchema>;

export const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense'] as const;

export const AccountPickerItemSchema = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  accountType: z.enum(ACCOUNT_TYPES),
  parentId: z.uuid().nullable(),
  isGroup: z.boolean(),
  control: z.enum(['none', 'receivable', 'payable', 'advance']),
  cashBank: z.enum(['none', 'cash', 'bank']),
  requiresCostCenter: z.boolean(),
  active: z.boolean(),
});
export type AccountPickerItem = z.infer<typeof AccountPickerItemSchema>;
export const AccountPickerResponseSchema = z.object({ items: z.array(AccountPickerItemSchema) });

export const PeriodSchema = z.object({
  id: z.uuid(),
  periodNo: z.number().int(),
  name: z.string(),
  startDate: BusinessDate,
  endDate: BusinessDate,
  locked: z.boolean(),
});
export const FiscalYearSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  startDate: BusinessDate,
  endDate: BusinessDate,
  status: z.enum(['open', 'closed']),
  periods: z.array(PeriodSchema),
});
export type FiscalYear = z.infer<typeof FiscalYearSchema>;
export const FiscalYearListResponseSchema = z.object({ items: z.array(FiscalYearSchema) });

export const CreateFiscalYearRequestSchema = z.object({
  startDate: BusinessDate.refine(
    (d) => d.endsWith('-01'),
    'A fiscal year starts on the 1st of a month',
  ),
});
export const PeriodLockRequestSchema = z.object({ locked: z.boolean() });

export const MappingStatusItemSchema = z.object({
  key: z.string(),
  module: z.string(),
  label: Label,
  accountType: z.enum(ACCOUNT_TYPES),
  mappingId: z.uuid().nullable(),
  accountId: z.uuid().nullable(),
  version: z.number().int().nullable(),
});
export const MappingStatusResponseSchema = z.object({ items: z.array(MappingStatusItemSchema) });
export type MappingStatusItem = z.infer<typeof MappingStatusItemSchema>;
