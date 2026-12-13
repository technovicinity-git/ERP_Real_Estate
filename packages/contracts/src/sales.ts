// Sales — general (08-MODULES/sales-general.md; P7-06): an invoice's settlement card (receipts and
// credit notes applied, what is left, the journal), the allocation card of a receipt or credit note
// (its allocations, the customer's open invoices, the journal), allocating what is left after
// posting, and the customer statement with aging. Price lists, quotations, invoices, credit notes
// and receipts themselves use the generic entity and workflow APIs.
import { z } from 'zod';

import { BusinessDate } from './dates.js';

/** Decimal as text (quantities 4 dp, money 2 dp). */
const Dec = z.string();
const Money = z.string().regex(/^\d{1,16}(\.\d{1,2})?$/, 'Enter an amount like 1250.50');

export const SALES_INVOICE_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export const SALES_PAYMENT_STATUSES = ['unpaid', 'partial', 'paid'] as const;
export const SALES_CREDIT_NOTE_STATUSES = [
  'draft',
  'pending_approval',
  'posted',
  'cancelled',
] as const;
export const SALES_RECEIPT_STATUSES = ['draft', 'posted', 'cancelled'] as const;
export const SALES_RECEIPT_METHODS = ['cash', 'bank_transfer', 'cheque', 'mobile'] as const;
export const SALES_AGING_BUCKETS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90'] as const;

const JournalLine = z.object({
  code: z.string(),
  name: z.string(),
  nameBn: z.string().nullable(),
  debit: Dec,
  credit: Dec,
});

const OpenInvoice = z.object({
  id: z.uuid(),
  docNo: z.string().nullable(),
  invoiceDate: BusinessDate,
  dueDate: BusinessDate,
  total: Dec,
  outstanding: Dec,
  daysOverdue: z.number().int(),
});
export type SalesOpenInvoice = z.infer<typeof OpenInvoice>;

/** A sales invoice with what settles it and the journal it posts (or posted). */
export const SalesInvoiceSettlementSchema = z.object({
  invoice: z.object({
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.enum(SALES_INVOICE_STATUSES),
    customerId: z.uuid(),
    customer: z.string(),
    invoiceDate: BusinessDate,
    dueDate: BusinessDate,
    /** Days past due while something is outstanding (0 = not overdue). */
    daysOverdue: z.number().int(),
    taxable: Dec,
    vat: Dec,
    total: Dec,
    received: Dec,
    credited: Dec,
    outstanding: Dec,
    paymentStatus: z.enum(SALES_PAYMENT_STATUSES),
    /** Stock value of the goods sold (posted invoices). */
    cost: Dec,
    /** Value before VAT less cost. */
    margin: Dec,
  }),
  receipts: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      date: BusinessDate,
      method: z.string(),
      /** Allocated to this invoice. */
      amount: Dec,
      status: z.enum(SALES_RECEIPT_STATUSES),
    }),
  ),
  creditNotes: z.array(
    z.object({
      id: z.uuid(),
      docNo: z.string().nullable(),
      date: BusinessDate,
      reason: z.string(),
      total: Dec,
      /** Applied to this invoice. */
      applied: Dec,
      status: z.enum(SALES_CREDIT_NOTE_STATUSES),
    }),
  ),
  journal: z.array(JournalLine),
  /** Why the journal can't be shown (e.g. a posting account is not mapped). */
  journalProblem: z.string().nullable(),
});
export type SalesInvoiceSettlement = z.infer<typeof SalesInvoiceSettlementSchema>;

export const SALES_ALLOCATION_SOURCES = ['receipt', 'credit_note'] as const;

/** A receipt's or credit note's allocations to invoices, and the customer's open invoices. */
export const SalesAllocationCardSchema = z.object({
  document: z.object({
    kind: z.enum(SALES_ALLOCATION_SOURCES),
    id: z.uuid(),
    docNo: z.string().nullable(),
    status: z.string(),
    /** Posted and not cancelled: what is left can be allocated. */
    posted: z.boolean(),
    customerId: z.uuid().nullable(),
    customer: z.string(),
    date: BusinessDate,
    /** Receipt: what it settles (received + VDS + AIT); credit note: its total. */
    amount: Dec,
    allocated: Dec,
    unallocated: Dec,
  }),
  allocations: z.array(
    z.object({
      invoiceId: z.uuid(),
      docNo: z.string().nullable(),
      invoiceDate: BusinessDate.nullable(),
      dueDate: BusinessDate.nullable(),
      total: Dec,
      outstanding: Dec,
      amount: Dec,
      allocatedOn: BusinessDate.nullable(),
    }),
  ),
  openInvoices: z.array(OpenInvoice),
  journal: z.array(JournalLine),
  journalProblem: z.string().nullable(),
});
export type SalesAllocationCard = z.infer<typeof SalesAllocationCardSchema>;

/** Allocate what a posted receipt or credit note has left; no rows = earliest due first. */
export const SalesAllocateInputSchema = z.object({
  allocations: z
    .array(z.object({ invoiceId: z.uuid(), amount: Money }))
    .max(200)
    .optional(),
});
export type SalesAllocateInput = z.infer<typeof SalesAllocateInputSchema>;

export const CustomerStatementQuerySchema = z
  .object({ from: BusinessDate, to: BusinessDate })
  .refine((q) => q.from <= q.to, { message: 'The period ends before it starts', path: ['to'] });
export type CustomerStatementQuery = z.infer<typeof CustomerStatementQuerySchema>;

/** A customer's account from sales documents with a running balance and aging. */
export const CustomerStatementSchema = z.object({
  customer: z.object({
    id: z.uuid(),
    code: z.string(),
    name: z.string(),
    nameBn: z.string().nullable(),
    address: z.string().nullable(),
    phone: z.string().nullable(),
  }),
  from: BusinessDate,
  to: BusinessDate,
  opening: Dec,
  rows: z.array(
    z.object({
      date: BusinessDate,
      kind: z.enum(['invoice', 'receipt', 'credit_note']),
      id: z.uuid(),
      docNo: z.string().nullable(),
      reference: z.string().nullable(),
      debit: Dec,
      credit: Dec,
      balance: Dec,
    }),
  ),
  closing: Dec,
  /** Receipts not yet allocated and credit notes not yet applied. */
  onAccount: Dec,
  aging: z.object({
    current: Dec,
    d1_30: Dec,
    d31_60: Dec,
    d61_90: Dec,
    over_90: Dec,
    total: Dec,
  }),
  openInvoices: z.array(OpenInvoice),
});
export type CustomerStatement = z.infer<typeof CustomerStatementSchema>;
