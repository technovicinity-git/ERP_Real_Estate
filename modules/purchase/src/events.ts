// Domain events of the purchase module (02 §3, outbox; P6-04). A posted supplier bill carries
// what was withheld (VDS, TDS) so BD compliance (P8-03) can issue certificates and track the
// payables without reading purchase tables; a cancelled bill withdraws it.
import { defineEvent } from '@nexus/core-events';
import { z } from 'zod';

const money = z.string();

const billFacts = z.object({
  billId: z.uuid(),
  docNo: z.string(),
  billDate: z.string(),
  supplierId: z.uuid(),
  supplierInvoiceNo: z.string(),
  orderId: z.uuid(),
  taxable: money,
  vat: money,
  vds: money,
  tds: money,
  payable: money,
  voucherId: z.uuid().nullable(),
  companyId: z.uuid(),
});

/** A supplier bill was approved and posted to the books. */
export const billPosted = defineEvent('purchase.bill.posted', billFacts);

/** A posted supplier bill was cancelled (its voucher reversed). */
export const billCancelled = defineEvent(
  'purchase.bill.cancelled',
  billFacts.extend({ reason: z.string() }),
);

/** Aggregate of the bill events (the metadata entity). */
export const BILL_AGGREGATE = 'purchase.bill';
