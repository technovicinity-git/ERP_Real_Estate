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
