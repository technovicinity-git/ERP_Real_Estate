// Payments — SSLCommerz (P8-04, P8-05; 07 §4 "Payments"): the gateway set-up (the store password
// is write-only), payment links for a booking's or sale's dues, the public pay page and its
// result, checking a transaction with the gateway, and importing a settlement report.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

const Dec = z.string().regex(/^-?\d+(\.\d+)?$/);
const Money = z
  .string()
  .regex(/^\d+(\.\d{1,2})?$/, 'An amount with up to 2 decimals')
  .refine((v) => Number(v) > 0, 'More than zero');

export const PAY_GATEWAY_MODES = ['sandbox', 'live'] as const;

/** The company's cash and bank accounts (clearing, the bank a settlement is paid into). */
const CashBankAccount = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
});
export const PAY_LINK_STATES = ['active', 'paid', 'cancelled', 'expired'] as const;
export const PAY_TRANSACTION_STATUSES = [
  'initiated',
  'valid',
  'failed',
  'cancelled',
  'expired',
  'review',
] as const;
export type PayTransactionStatus = (typeof PAY_TRANSACTION_STATUSES)[number];

// ---------------------------------------------------------------- set-up

export const PaymentGatewaySchema = z.object({
  configured: z.boolean(),
  mode: z.enum(PAY_GATEWAY_MODES),
  storeId: z.string().nullable(),
  /** The store password is saved (never returned). */
  hasPassword: z.boolean(),
  /** This ERP's address as customers and the gateway reach it, e.g. https://erp.example.com. */
  publicUrl: z.string().nullable(),
  clearingAccountId: z.uuid().nullable(),
  chargesAccountId: z.uuid().nullable(),
  linkValidDays: z.number().int(),
  active: z.boolean(),
  testedAt: z.string().nullable(),
  testResult: z.string().nullable(),
  /** What to register in the SSLCommerz merchant panel (IPN). */
  ipnUrl: z.string().nullable(),
  cashBankAccounts: z.array(CashBankAccount),
});
export type PaymentGateway = z.infer<typeof PaymentGatewaySchema>;

export const SavePaymentGatewaySchema = z.object({
  mode: z.enum(PAY_GATEWAY_MODES),
  storeId: z.string().trim().min(1).max(30),
  /** A value replaces, null clears, absent keeps the saved one. */
  storePassword: z.string().min(1).max(60).nullish(),
  publicUrl: z
    .url({ protocol: /^https?$/ })
    .max(200)
    .transform((v) => v.replace(/\/+$/, '')),
  clearingAccountId: z.uuid(),
  chargesAccountId: z.uuid(),
  linkValidDays: z.number().int().min(1).max(90),
  active: z.boolean(),
});
export type SavePaymentGateway = z.input<typeof SavePaymentGatewaySchema>;

export const PaymentGatewayTestSchema = z.object({ ok: z.boolean(), message: z.string() });

// ---------------------------------------------------------------- links

export const CreatePayLinkSchema = z
  .object({
    bookingId: z.uuid(),
    amountKind: z.enum(['due_now', 'fixed']),
    amount: Money.nullish(),
    validDays: z.number().int().min(1).max(90).nullish(),
    /** Send the link to the customer by SMS. */
    send: z.boolean().default(false),
    locale: z.enum(['en', 'bn']).optional(),
    note: z.string().trim().max(300).nullish(),
  })
  .superRefine((v, ctx) => {
    if (v.amountKind === 'fixed' && !v.amount)
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Required' });
  });
export type CreatePayLink = z.input<typeof CreatePayLinkSchema>;

export const PayLinkCreatedSchema = z.object({
  id: z.uuid(),
  /** Shown once: only its hash is kept. */
  url: z.string(),
  expiresAt: z.string(),
  /** What the customer would pay now (null: nothing is due yet). */
  amountNow: Dec.nullable(),
  sentTo: z.string().nullable(),
});
export type PayLinkCreated = z.infer<typeof PayLinkCreatedSchema>;

export const CancelPayLinkSchema = z.object({ reason: z.string().trim().min(3).max(300) });

export const PayTransactionCheckSchema = z.object({
  status: z.enum(PAY_TRANSACTION_STATUSES),
  collectionNo: z.string().nullable(),
  message: z.string().nullable(),
});

// ---------------------------------------------------------------- public pay page

const PublicDue = z.object({
  dueType: z.string(),
  chargeKey: z.string().nullable(),
  label: z.string().nullable(),
  partNo: z.number().int(),
  partCount: z.number().int(),
  dueDate: BusinessDate,
  left: Dec,
});

export const PublicPayPageSchema = z.object({
  state: z.enum(PAY_LINK_STATES),
  company: z.object({ name: z.string() }),
  customer: z.object({ name: z.string() }),
  project: z.object({ name: z.string(), nameBn: z.string().nullable() }),
  unitCode: z.string(),
  docNo: z.string().nullable(),
  dues: z.array(PublicDue),
  dueNow: Dec,
  /** What this link asks for now; null with `reason` when nothing can be paid. */
  amount: Dec.nullable(),
  /** What is due is above the gateway's limit per payment: this pays up to it, the rest later. */
  capped: z.boolean(),
  reason: z.enum(['nothing_due', 'below_min', 'above_max', 'not_receiving']).nullable(),
  gatewayReady: z.boolean(),
  sandbox: z.boolean(),
  expiresAt: z.string(),
  paidAt: z.string().nullable(),
});
export type PublicPayPage = z.infer<typeof PublicPayPageSchema>;

export const PublicPayStartSchema = z.object({ redirectUrl: z.string() });

export const PublicPayResultSchema = z.object({
  status: z.enum(PAY_TRANSACTION_STATUSES),
  amount: Dec,
  receiptNo: z.string().nullable(),
  company: z.object({ name: z.string() }),
  tranId: z.string(),
});
export type PublicPayResult = z.infer<typeof PublicPayResultSchema>;

// ---------------------------------------------------------------- settlements (P8-05)

export const SettlementMappingSchema = z.object({
  tranId: z.number().int().min(0),
  gross: z.number().int().min(0).nullish(),
  fee: z.number().int().min(0).nullish(),
  net: z.number().int().min(0).nullish(),
});

export const SettlementPreviewRequestSchema = z.object({
  fileId: z.uuid(),
  mapping: SettlementMappingSchema.optional(),
});

const SettlementRow = z.object({
  row: z.number().int(),
  tranId: z.string(),
  transactionId: z.uuid().nullable(),
  gross: Dec.nullable(),
  fee: Dec.nullable(),
  net: Dec.nullable(),
  problem: z.string().nullable(),
});

export const SettlementPreviewSchema = z.object({
  fileName: z.string(),
  headers: z.array(z.string()),
  suggested: SettlementMappingSchema.partial(),
  rows: z.array(SettlementRow),
  matched: z.number().int(),
  gross: Dec,
  fee: Dec,
  net: Dec,
  bankAccounts: z.array(CashBankAccount),
});
export type SettlementPreview = z.infer<typeof SettlementPreviewSchema>;

export const SettlementImportSchema = z.object({
  fileId: z.uuid(),
  mapping: SettlementMappingSchema,
  settlementDate: BusinessDate,
  bankAccountId: z.uuid(),
  reference: z.string().trim().max(60).nullish(),
});
export type SettlementImport = z.input<typeof SettlementImportSchema>;

export const SettlementImportedSchema = z.object({
  id: z.uuid(),
  docNo: z.string().nullable(),
  lines: z.number().int(),
  gross: Dec,
  fee: Dec,
  net: Dec,
  skipped: z.number().int(),
});

export const CancelSettlementSchema = z.object({ reason: z.string().trim().min(3).max(300) });
