// Domain events of the real-estate module (02 §3, outbox). Other modules react to them (CRM marks
// the lead won) without importing this module's internals.
import { defineEvent } from '@nexus/core-events';
import { z } from 'zod';

export const bookingConfirmed = defineEvent(
  'real_estate.booking.confirmed',
  z.object({
    bookingId: z.uuid(),
    docNo: z.string(),
    unitId: z.uuid(),
    projectId: z.uuid(),
    partyId: z.uuid(),
    leadId: z.uuid().nullable(),
    companyId: z.uuid(),
  }),
);

export const bookingCancelled = defineEvent(
  'real_estate.booking.cancelled',
  z.object({
    bookingId: z.uuid(),
    unitId: z.uuid(),
    leadId: z.uuid().nullable(),
    companyId: z.uuid(),
  }),
);

/** A sale was made from a booking (agents' commission, CRM, reports listen). */
export const saleCreated = defineEvent(
  'real_estate.sale.created',
  z.object({
    saleId: z.uuid(),
    docNo: z.string(),
    bookingId: z.uuid(),
    unitId: z.uuid(),
    projectId: z.uuid(),
    partyId: z.uuid(),
    totalPrice: z.string(),
    companyId: z.uuid(),
  }),
);

/** Money was received on a booking or sale (a money receipt was saved). */
export const collectionReceived = defineEvent(
  'real_estate.collection.received',
  z.object({
    collectionId: z.uuid(),
    docNo: z.string(),
    bookingId: z.uuid(),
    saleId: z.uuid().nullable(),
    payerPartyId: z.uuid(),
    amount: z.string(),
    mode: z.string(),
    receiptDate: z.string(),
    locale: z.enum(['en', 'bn']),
    companyId: z.uuid(),
  }),
);

/** A booking or sale was cancelled (refund payable). */
export const saleCancelled = defineEvent(
  'real_estate.sale.cancelled',
  z.object({
    cancellationId: z.uuid(),
    bookingId: z.uuid(),
    saleId: z.uuid().nullable(),
    unitId: z.uuid(),
    refundable: z.string(),
    companyId: z.uuid(),
  }),
);

/** A sale was transferred to new applicants. */
export const saleTransferred = defineEvent(
  'real_estate.sale.transferred',
  z.object({
    transferId: z.uuid(),
    saleId: z.uuid(),
    fromPartyId: z.uuid(),
    toPartyId: z.uuid(),
    companyId: z.uuid(),
  }),
);

/** A project milestone was reached (construction progress or by hand); its dues were dated. */
export const milestoneReachedEvent = defineEvent(
  'real_estate.milestone.reached',
  z.object({
    projectId: z.uuid(),
    milestoneKey: z.string(),
    date: z.string(),
    dated: z.number().int(),
    companyId: z.uuid(),
  }),
);

/**
 * A customer hold ran out and its unit went back on offer (P5-17: the salesperson who held it is
 * told by the default automation `re.hold_expired_notice`).
 */
export const holdExpired = defineEvent(
  'real_estate.hold.expired',
  z.object({
    holdId: z.uuid(),
    unitId: z.uuid(),
    unitCode: z.string(),
    customerName: z.string(),
    heldBy: z.uuid().nullable(),
    companyId: z.uuid(),
  }),
);

/** Events the default automations of this module react to (the worker subscribes them). */
export const AUTOMATION_EVENTS = [collectionReceived, holdExpired] as const;
