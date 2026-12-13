import { describe, expect, it } from 'vitest';

import {
  AllocationPreviewSchema,
  CancelCollectionRequestSchema,
  CollectionDetailSchema,
  CollectionSearchResponseSchema,
  CreateCollectionRequestSchema,
  DepositAccountsResponseSchema,
  INSTRUMENT_MODES,
  SaleDetailSchema,
  TimelineResponseSchema,
  UpdateSaleRequestSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';
const summary = {
  total: '7500000.00',
  paid: '1000000.00',
  paidPercent: '13',
  pendingClearance: '0.00',
  waived: '0.00',
  outstanding: '6500000.00',
  overdue: '3250000.00',
  overdueCount: 2,
  nextDue: { amount: '2000000.00', date: '2027-01-05' },
  settled: false,
};
const item = {
  id: ID,
  docNo: 'MR-2026-27-00001',
  receiptDate: '2026-12-06',
  mode: 'cash',
  amount: '1000000.00',
  allocated: '1000000.00',
  advance: '0.00',
  status: 'received',
  chequeNo: null,
  chequeDate: null,
  pdc: false,
  payerName: 'Rahim Uddin',
  unitCode: 'A-5',
  saleDocNo: 'SA-2026-27-00001',
};

describe('collection requests', () => {
  const base = {
    bookingId: ID,
    amount: '399400',
    receiptDate: '2026-12-06',
    mode: 'cash' as const,
    depositAccountId: ID,
  };

  it('cash needs a deposit account; a cheque needs its number and date, not an account', () => {
    expect(CreateCollectionRequestSchema.safeParse(base).success).toBe(true);
    const noAccount = CreateCollectionRequestSchema.safeParse({ ...base, depositAccountId: null });
    expect(noAccount.error?.issues.map((i) => i.path.join('.'))).toEqual(['depositAccountId']);
    const cheque = CreateCollectionRequestSchema.safeParse({
      ...base,
      mode: 'cheque',
      depositAccountId: null,
    });
    expect(cheque.error?.issues.map((i) => i.path.join('.'))).toEqual(['chequeNo', 'chequeDate']);
    expect(
      CreateCollectionRequestSchema.safeParse({
        ...base,
        mode: 'pay_order',
        depositAccountId: null,
        chequeNo: 'PO-1',
        chequeDate: '2026-12-20',
      }).success,
    ).toBe(true);
    expect(INSTRUMENT_MODES).toEqual(['cheque', 'pay_order']);
  });

  it('mobile banking needs the transaction id; the amount is more than zero', () => {
    const mb = CreateCollectionRequestSchema.safeParse({ ...base, mode: 'mobile_banking' });
    expect(mb.error?.issues.map((i) => i.path.join('.'))).toEqual(['referenceNo']);
    expect(CreateCollectionRequestSchema.safeParse({ ...base, amount: '0' }).success).toBe(false);
    expect(
      CreateCollectionRequestSchema.safeParse({
        ...base,
        allocations: [{ scheduleId: ID, amount: '100' }],
      }).success,
    ).toBe(true);
  });

  it('cancel needs a reason; a sale edit carries its version', () => {
    expect(CancelCollectionRequestSchema.safeParse({ reason: ' ', version: 1 }).success).toBe(
      false,
    );
    expect(UpdateSaleRequestSchema.parse({ version: 2, agreementNo: 'AGR-1' })).toEqual({
      version: 2,
      agreementNo: 'AGR-1',
    });
  });
});

describe('collection and sale payloads', () => {
  it('search, preview, receipt and deposit accounts parse', () => {
    expect(
      CollectionSearchResponseSchema.parse({
        items: [
          {
            bookingId: ID,
            saleId: ID,
            docNo: 'SA-2026-27-00001',
            unitCode: 'A-5',
            projectName: 'Lake View',
            customerName: 'Rahim Uddin',
            phone: '01711000000',
            status: 'active',
            summary,
            dueNow: '3250000.00',
            canReceive: true,
            reason: null,
          },
        ],
      }).items,
    ).toHaveLength(1);
    const line = {
      id: ID,
      seq: 2,
      dueType: 'down_payment',
      partNo: 1,
      partCount: 1,
      label: null,
      dueDate: '2026-10-06',
    };
    expect(
      AllocationPreviewSchema.parse({
        lines: [{ ...line, amount: '250000.00', full: false }],
        allocated: '250000.00',
        advance: '0.00',
        amountInWords: {
          en: 'Two lakh fifty thousand taka only',
          bn: 'দুই লক্ষ পঞ্চাশ হাজার টাকা মাত্র',
        },
        openDues: [
          {
            ...line,
            milestoneKey: null,
            chargeKey: null,
            amount: '1500000.00',
            paidAmount: '0.00',
            waivedAmount: '0.00',
            status: 'overdue',
            left: '1500000.00',
          },
        ],
        nextDue: null,
      }).lines,
    ).toHaveLength(1);
    const detail = CollectionDetailSchema.parse({
      ...item,
      version: 1,
      amountInWords: { en: 'Ten lakh taka only', bn: 'দশ লক্ষ টাকা মাত্র' },
      booking: { id: ID, docNo: 'BK-2026-27-00001' },
      sale: { id: ID, docNo: 'SA-2026-27-00001' },
      projectName: 'Lake View',
      payerId: ID,
      depositAccount: { id: ID, name: 'Cash in hand' },
      bankName: null,
      branch: null,
      referenceNo: null,
      provider: null,
      senderNo: null,
      voucherDocNo: 'RV-2026-27-00001',
      manual: false,
      remarks: null,
      cancelReason: null,
      allocations: [
        {
          scheduleId: ID,
          seq: 1,
          dueType: 'booking_money',
          partNo: 1,
          partCount: 1,
          label: null,
          dueDate: '2026-09-07',
          amount: '750000.00',
          source: 'receipt',
          appliedOn: '2026-12-06',
          reversed: false,
        },
      ],
      overdueAfter: '0.00',
      nextDue: null,
    });
    expect(detail.allocations[0]?.dueType).toBe('booking_money');
    expect(
      DepositAccountsResponseSchema.parse({
        items: [{ id: ID, code: '1101', name: 'Cash', nameBn: 'নগদ', kind: 'cash' }],
      }).items[0]?.kind,
    ).toBe('cash');
  });

  it('a sale and its timeline parse', () => {
    const sale = SaleDetailSchema.parse({
      id: ID,
      docNo: 'SA-2026-27-00001',
      status: 'active',
      version: 1,
      saleDate: '2026-12-06',
      agreementNo: null,
      agreementDate: '2026-12-06',
      note: null,
      booking: { id: ID, docNo: 'BK-2026-27-00001' },
      project: { id: ID, code: 'LV', name: 'Lake View' },
      unit: { id: ID, code: 'A-5', sizeSft: '1450.0000', floorLabel: '5' },
      applicants: [
        { partyId: ID, role: 'primary', code: 'CUS-1', name: 'Rahim', phone: null, nid: null },
      ],
      nominees: [{ name: 'Nadia', relation: 'Daughter', sharePercent: '100' }],
      registrationStatus: 'not_started',
      handoverStatus: 'not_started',
      summary,
      schedule: [],
      collections: [item],
      revisions: [],
      bounced: { chequeNo: '004512', date: '2026-11-12' },
      after: {
        transfers: [],
        registration: null,
        handover: null,
        cancellation: null,
        commission: null,
        waivers: [],
        revenueOn: null,
      },
    });
    expect(sale.bounced?.chequeNo).toBe('004512');
    expect(
      TimelineResponseSchema.parse({
        items: [
          {
            at: '2026-12-06T04:00:00.000Z',
            entity: 'real_estate.collection',
            recordId: ID,
            action: 'create',
            details: { docNo: 'MR-1', amount: '100.00', manual: false, sale: null },
            actorName: 'Salma',
          },
        ],
      }).items,
    ).toHaveLength(1);
  });
});
