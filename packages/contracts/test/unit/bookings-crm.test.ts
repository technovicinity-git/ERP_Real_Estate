import { describe, expect, it } from 'vitest';

import {
  BookingDetailSchema,
  CreateApplicantRequestSchema,
  CreateBookingRequestSchema,
  CreateCaptureKeyRequestSchema,
  LeadCaptureRequestSchema,
  NomineeSchema,
  normalizePhone,
  RescheduleRequestSchema,
  ScheduleRowInputSchema,
  UpdateBookingRequestSchema,
} from '../../src/index.js';

const UUID = '0190f5a1-7c2e-7b3a-9f4e-2a1b3c4d5e6f';

describe('booking contracts (P5-07, P5-08)', () => {
  it('parses a draft update and refuses bad money, percents and NIDs', () => {
    expect(
      UpdateBookingRequestSchema.safeParse({
        version: 3,
        step: 3,
        discountKind: 'amount',
        discountValue: '150000',
        applicants: [{ partyId: UUID, role: 'primary' }],
        nominees: [{ name: 'Rina', relation: 'Wife', sharePercent: '100' }],
        schedule: [{ dueType: 'installment', dueDate: '2027-01-01', amount: '7500000.00' }],
        acceptPrice: true,
      }).success,
    ).toBe(true);
    expect(UpdateBookingRequestSchema.safeParse({ version: 1, discountValue: '1e5' }).success).toBe(
      false,
    );
    expect(UpdateBookingRequestSchema.safeParse({ version: 1, step: 7 }).success).toBe(false);
    expect(
      NomineeSchema.safeParse({ name: 'A', relation: 'B', sharePercent: '33.333' }).success,
    ).toBe(false);
    expect(
      ScheduleRowInputSchema.safeParse({ dueType: 'x', dueDate: null, amount: '1' }).success,
    ).toBe(false);
    expect(CreateBookingRequestSchema.safeParse({ unitId: UUID }).success).toBe(true);
    expect(RescheduleRequestSchema.safeParse({ reason: '', rows: [] }).success).toBe(false);
  });

  it('checks applicants: phone, 10/13/17-digit NID, optional e-mail', () => {
    const ok = { name: 'Karim', phone: '01711-000000' };
    expect(
      CreateApplicantRequestSchema.safeParse({ ...ok, nid: '1990123456789', email: '' }).success,
    ).toBe(true);
    expect(CreateApplicantRequestSchema.safeParse({ ...ok, nid: '12345' }).success).toBe(false);
    expect(CreateApplicantRequestSchema.safeParse({ ...ok, phone: 'call me' }).success).toBe(false);
  });

  it('describes a booking detail', () => {
    expect(BookingDetailSchema.shape.status.options).toContain('pending_approval');
  });
});

describe('crm contracts (P5-05)', () => {
  it('normalizes phones', () => {
    expect(normalizePhone('+880 1711-000000')).toBe('01711000000');
    expect(normalizePhone('01911 222 333')).toBe('01911222333');
    expect(normalizePhone('02-9123456')).toBe('029123456');
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone(null)).toBeNull();
  });

  it('checks a web enquiry and a capture key request', () => {
    expect(LeadCaptureRequestSchema.safeParse({ name: 'N', phone: '01722111222' }).success).toBe(
      true,
    );
    expect(LeadCaptureRequestSchema.safeParse({ name: 'N', phone: '12' }).success).toBe(false);
    expect(LeadCaptureRequestSchema.safeParse({ name: '', phone: '01722111222' }).success).toBe(
      false,
    );
    expect(CreateCaptureKeyRequestSchema.safeParse({ label: 'Web' }).success).toBe(true);
  });
});
