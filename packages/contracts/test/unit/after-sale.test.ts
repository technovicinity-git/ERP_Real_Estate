import { describe, expect, it } from 'vitest';

import {
  CancellationDetailSchema,
  CancellationPreviewRequestSchema,
  CreateCancellationRequestSchema,
  CreateTransferRequestSchema,
  CreateWaiverRequestSchema,
  HANDOVER_ITEMS,
  HandoverSchema,
  PayRefundRequestSchema,
  RegistrationSchema,
  SaleAfterSchema,
  UpdateHandoverRequestSchema,
  UpdateRegistrationRequestSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('after-sale requests', () => {
  it('a waiver needs a positive amount and a reason', () => {
    expect(
      CreateWaiverRequestSchema.safeParse({
        scheduleId: ID,
        amount: '3300',
        reason: 'Good customer',
      }).success,
    ).toBe(true);
    expect(
      CreateWaiverRequestSchema.safeParse({ scheduleId: ID, amount: '0', reason: 'x' }).success,
    ).toBe(false);
    expect(
      CreateWaiverRequestSchema.safeParse({ scheduleId: ID, amount: '10', reason: ' ' }).success,
    ).toBe(false);
  });

  it('a cancellation defaults to offering the unit again with no other deduction', () => {
    const out = CreateCancellationRequestSchema.parse({
      bookingId: ID,
      reason: 'Moved abroad',
      forfeitureBasis: 'percent',
      forfeitureValue: '10',
    });
    expect(out).toMatchObject({
      unitAfter: 'available',
      adminFee: '0',
      otherDeduction: '0',
      refunds: [],
    });
    expect(
      CancellationPreviewRequestSchema.safeParse({ bookingId: ID, forfeitureValue: 'ten' }).success,
    ).toBe(false);
    expect(
      PayRefundRequestSchema.safeParse({ date: '2026-12-06', accountId: ID, version: 1 }).success,
    ).toBe(true);
  });

  it('a transfer needs exactly one primary applicant', () => {
    const ok = { saleId: ID, reason: 'Relative', applicants: [{ partyId: ID, role: 'primary' }] };
    expect(CreateTransferRequestSchema.safeParse(ok).success).toBe(true);
    expect(
      CreateTransferRequestSchema.safeParse({
        ...ok,
        applicants: [{ partyId: ID, role: 'co_applicant' }],
      }).success,
    ).toBe(false);
  });

  it('registration and handover edits carry their version', () => {
    expect(
      UpdateRegistrationRequestSchema.parse({
        version: 1,
        deedNo: '4521/2026',
        costPaidBy: 'company',
      }),
    ).toMatchObject({ deedNo: '4521/2026' });
    expect(
      UpdateHandoverRequestSchema.parse({
        version: 2,
        checklist: HANDOVER_ITEMS.map((key) => ({ key, done: true })),
      }).checklist,
    ).toHaveLength(6);
    expect(
      UpdateHandoverRequestSchema.safeParse({
        version: 2,
        checklist: [{ key: 'Bad Key', done: true }],
      }).success,
    ).toBe(false);
  });
});

describe('after-sale payloads', () => {
  it('cancellation, registration, handover and the Sale 360° part parse', () => {
    expect(
      CancellationDetailSchema.parse({
        id: ID,
        version: 1,
        status: 'approved',
        booking: { id: ID, docNo: 'BK-1' },
        sale: { id: ID, docNo: 'SA-1' },
        unitCode: 'A-5',
        projectName: 'Lake View',
        customerName: 'Rahim',
        requestDate: '2026-12-06',
        reason: 'Moved abroad',
        paid: '1000000.00',
        forfeitureBasis: 'percent',
        forfeitureValue: '10',
        forfeiture: '100000.00',
        adminFee: '5000.00',
        other: '0.00',
        otherNote: null,
        refundable: '895000.00',
        refunded: '0.00',
        unitAfter: 'available',
        executedOn: '2026-12-06',
        voucherDocNo: 'JV-1',
        refunds: [
          {
            id: ID,
            seq: 1,
            dueDate: '2026-12-16',
            amount: '895000.00',
            status: 'open',
            paidOn: null,
            voucherDocNo: null,
          },
        ],
      }).refunds,
    ).toHaveLength(1);
    const registration = RegistrationSchema.parse({
      id: ID,
      version: 1,
      status: 'in_progress',
      deedType: 'saf_kabala',
      deedNo: null,
      deedDate: null,
      subRegistryOffice: null,
      registrationCost: '0.00',
      costPaidBy: 'customer',
      stampDuty: '0.00',
      gainTax: '0.00',
      mutationNo: null,
      mutationStatus: 'none',
      note: null,
      completedOn: null,
    });
    const handover = HandoverSchema.parse({
      id: ID,
      version: 1,
      status: 'in_progress',
      handoverDate: null,
      checklist: [{ key: 'keys', done: false }],
      outstanding: '0.00',
      exceptionReason: null,
      note: null,
      ready: false,
      completedOn: null,
    });
    expect(
      SaleAfterSchema.parse({
        transfers: [
          {
            id: ID,
            version: 1,
            status: 'approved',
            transferDate: '2026-12-06',
            fromNames: ['A'],
            toNames: ['B'],
            fee: '25000.00',
            reason: 'Relative',
            executedOn: '2026-12-06',
          },
        ],
        registration,
        handover,
        cancellation: { id: ID, status: 'pending_approval' },
        commission: {
          id: ID,
          agentName: 'Prime Agents',
          total: '200000.00',
          earned: '100000.00',
          paid: '0.00',
        },
        waivers: [
          {
            id: ID,
            version: 1,
            scheduleId: ID,
            amount: '3300.00',
            reason: 'x',
            status: 'approved',
            createdAt: '2026-12-06T04:00:00.000Z',
          },
        ],
        revenueOn: null,
      }).transfers,
    ).toHaveLength(1);
  });
});
