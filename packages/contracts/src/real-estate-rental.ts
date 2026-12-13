// Rental (08-MODULES/real-estate.md §11; P5-15): leases of units to tenants, the monthly rent
// invoices a daily job raises (rent with yearly escalation + service charge), the security
// deposit invoice raised on activation, and rent receipts allocated oldest invoice first.
// Amounts are decimal strings.
import { z } from 'zod';

import { BusinessDate } from './dates.js';
import { MoneyString } from './money.js';

const Money = z.string();

export const LEASE_STATUSES = ['draft', 'active', 'ended'] as const;
export type LeaseStatus = (typeof LEASE_STATUSES)[number];
export const RENT_INVOICE_KINDS = ['rent', 'deposit'] as const;
export const RENT_INVOICE_STATUSES = ['open', 'partial', 'paid', 'cancelled'] as const;
export type RentInvoiceStatus = (typeof RENT_INVOICE_STATUSES)[number];
/** Rent is paid in cash, by bank transfer, mobile banking or a cheque banked at once (V1). */
export const RENT_RECEIPT_MODES = ['cash', 'cheque', 'bank_transfer', 'mobile_banking'] as const;
export type RentReceiptMode = (typeof RENT_RECEIPT_MODES)[number];
export const RENT_RECEIPT_STATUSES = ['received', 'cancelled'] as const;
/** A billing month: `2026-12`. */
export const RentPeriod = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'A month like 2026-12');

export const RentInvoiceSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  kind: z.enum(RENT_INVOICE_KINDS),
  period: RentPeriod.nullable(),
  invoiceDate: BusinessDate,
  dueDate: BusinessDate,
  rent: Money,
  serviceCharge: Money,
  total: Money,
  paid: Money,
  status: z.enum(RENT_INVOICE_STATUSES),
  overdue: z.boolean(),
  voucherDocNo: z.string().nullable(),
});
export type RentInvoice = z.infer<typeof RentInvoiceSchema>;

export const RentReceiptSchema = z.object({
  id: z.uuid(),
  docNo: z.string(),
  receiptDate: BusinessDate,
  mode: z.enum(RENT_RECEIPT_MODES),
  amount: Money,
  status: z.enum(RENT_RECEIPT_STATUSES),
  accountName: z.string().nullable(),
  chequeNo: z.string().nullable(),
  referenceNo: z.string().nullable(),
  voucherDocNo: z.string().nullable(),
  cancelReason: z.string().nullable(),
  /** Invoices it paid (doc no. and amount). */
  allocations: z.array(z.object({ invoiceDocNo: z.string(), amount: Money })),
});
export type RentReceipt = z.infer<typeof RentReceiptSchema>;

export const LeaseSummarySchema = z.object({
  invoiced: Money,
  paid: Money,
  outstanding: Money,
  overdue: Money,
  overdueCount: z.number().int(),
  /** Security deposit received (held for the tenant, a liability). */
  depositHeld: Money,
});
export type LeaseSummary = z.infer<typeof LeaseSummarySchema>;

export const LeaseDetailSchema = z.object({
  id: z.uuid(),
  version: z.number().int(),
  docNo: z.string().nullable(),
  status: z.enum(LEASE_STATUSES),
  project: z.object({ id: z.uuid(), name: z.string() }),
  unit: z.object({ id: z.uuid(), code: z.string() }),
  tenant: z.object({ id: z.uuid(), name: z.string(), phone: z.string().nullable() }),
  startDate: BusinessDate,
  endDate: BusinessDate,
  rent: Money,
  serviceCharge: Money,
  securityDeposit: Money,
  escalationPercent: z.string(),
  billingDay: z.number().int(),
  /** Monthly rent in force today (after the yearly escalations). */
  currentRent: Money,
  /** The last month invoiced. */
  invoicedThrough: RentPeriod.nullable(),
  activatedOn: BusinessDate.nullable(),
  endedOn: BusinessDate.nullable(),
  endReason: z.string().nullable(),
  summary: LeaseSummarySchema,
  invoices: z.array(RentInvoiceSchema),
  receipts: z.array(RentReceiptSchema),
});
export type LeaseDetail = z.infer<typeof LeaseDetailSchema>;

export const LeaseVersionRequestSchema = z.object({ version: z.number().int() });
export type LeaseVersionRequest = z.input<typeof LeaseVersionRequestSchema>;

export const EndLeaseRequestSchema = z.object({
  date: BusinessDate,
  reason: z.string().trim().max(500).nullish(),
  version: z.number().int(),
});
export type EndLeaseRequest = z.input<typeof EndLeaseRequestSchema>;

export const ReceiveRentRequestSchema = z
  .object({
    date: BusinessDate,
    amount: MoneyString,
    mode: z.enum(RENT_RECEIPT_MODES),
    accountId: z.uuid(),
    chequeNo: z.string().trim().max(30).nullish(),
    referenceNo: z.string().trim().max(60).nullish(),
    remarks: z.string().trim().max(500).nullish(),
    version: z.number().int(),
  })
  .refine((v) => v.mode !== 'cheque' || !!v.chequeNo?.trim(), {
    message: 'Enter the cheque number',
    path: ['chequeNo'],
  });
export type ReceiveRentRequest = z.input<typeof ReceiveRentRequestSchema>;

export const CancelRentReceiptRequestSchema = z.object({
  reason: z.string().trim().min(3).max(500),
  version: z.number().int(),
});
export type CancelRentReceiptRequest = z.input<typeof CancelRentReceiptRequestSchema>;

export const BillLeaseResponseSchema = z.object({
  /** Invoices raised by this call. */
  raised: z.number().int(),
  lease: LeaseDetailSchema,
});
export type BillLeaseResponse = z.infer<typeof BillLeaseResponseSchema>;
