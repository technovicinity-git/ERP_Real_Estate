// Domain events of the sales module (02 §3, outbox; P7-06). A posted invoice and a posted credit
// note carry their VAT so BD compliance (P8) can issue Mushak-6.3 / 6.7 and fill the VAT return
// without reading sales tables; cancelling withdraws them.
import { defineEvent } from '@nexus/core-events';
import { z } from 'zod';

const money = z.string();

const invoiceFacts = z.object({
  invoiceId: z.uuid(),
  docNo: z.string(),
  invoiceDate: z.string(),
  customerId: z.uuid(),
  taxable: money,
  vat: money,
  total: money,
  voucherId: z.uuid().nullable(),
  companyId: z.uuid(),
});

const creditFacts = z.object({
  creditNoteId: z.uuid(),
  docNo: z.string(),
  creditDate: z.string(),
  invoiceId: z.uuid(),
  customerId: z.uuid(),
  taxable: money,
  vat: money,
  total: money,
  voucherId: z.uuid().nullable(),
  companyId: z.uuid(),
});

/** A sales invoice was posted to the books. */
export const invoicePosted = defineEvent('sales.invoice.posted', invoiceFacts);

/** A posted sales invoice was cancelled (voucher and stock reversed). */
export const invoiceCancelled = defineEvent(
  'sales.invoice.cancelled',
  invoiceFacts.extend({ reason: z.string() }),
);

/** A credit note was approved and posted. */
export const creditNotePosted = defineEvent('sales.credit_note.posted', creditFacts);

/** A posted credit note was cancelled. */
export const creditNoteCancelled = defineEvent(
  'sales.credit_note.cancelled',
  creditFacts.extend({ reason: z.string() }),
);

export const INVOICE_AGGREGATE = 'sales.invoice';
export const CREDIT_NOTE_AGGREGATE = 'sales.credit_note';
