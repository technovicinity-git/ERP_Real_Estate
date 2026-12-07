// P5b-01 … P5b-06 contract shapes: land unit generation (the company keeps at least one unit),
// member registration (an existing person or a new one with name and phone), Group builder
// requests, inter-book transfers, land unit sales and payments, group projects.
import { describe, expect, it } from 'vitest';

import {
  CancelInterBookTransferRequestSchema,
  CreateInterBookTransferRequestSchema,
} from '../../src/accounting.js';
import {
  CreateGroupProjectRequestSchema,
  CreateUnitSaleRequestSchema,
  GenerateLandUnitsRequestSchema,
  ReceiveUnitSalePaymentRequestSchema,
  RegisterMemberRequestSchema,
  RemoveGroupMemberRequestSchema,
  ReserveLandUnitsRequestSchema,
} from '../../src/group-housing.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('land units', () => {
  it('generates with defaults: no landowner units, equal shares', () => {
    expect(GenerateLandUnitsRequestSchema.parse({ totalUnits: 10 })).toEqual({
      totalUnits: 10,
      ownerUnits: 0,
      shareBasis: 'equal',
    });
  });

  it('leaves at least one unit for the company to sell', () => {
    const r = GenerateLandUnitsRequestSchema.safeParse({ totalUnits: 4, ownerUnits: 4 });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['ownerUnits']);
  });

  it('reserves for 48 hours by default and needs at least one unit', () => {
    expect(ReserveLandUnitsRequestSchema.parse({ unitIds: [ID] }).hours).toBe(48);
    expect(ReserveLandUnitsRequestSchema.safeParse({ unitIds: [] }).success).toBe(false);
  });
});

describe('member registration', () => {
  it('takes an existing person by party id', () => {
    expect(RegisterMemberRequestSchema.safeParse({ partyId: ID }).success).toBe(true);
  });

  it('takes a new person with name and phone', () => {
    const r = RegisterMemberRequestSchema.safeParse({ name: 'Rahim Uddin', phone: '01711-000111' });
    expect(r.success).toBe(true);
  });

  it('refuses a new person without a phone, and a malformed NID', () => {
    const noPhone = RegisterMemberRequestSchema.safeParse({ name: 'Rahim Uddin' });
    expect(noPhone.success).toBe(false);
    expect(noPhone.error?.issues[0]?.path).toEqual(['name']);
    const badNid = RegisterMemberRequestSchema.safeParse({
      name: 'Rahim Uddin',
      phone: '01711-000111',
      nid: '12AB',
    });
    expect(badNid.success).toBe(false);
  });

  it('needs a reason of at least 3 characters to remove a Group member', () => {
    expect(RemoveGroupMemberRequestSchema.safeParse({ reason: 'no' }).success).toBe(false);
    expect(RemoveGroupMemberRequestSchema.safeParse({ reason: 'Sold out' }).success).toBe(true);
  });
});

describe('inter-book transfers', () => {
  it('needs the receiving book, a money amount, a purpose and the paying account', () => {
    const ok = CreateInterBookTransferRequestSchema.safeParse({
      toCompanyId: ID,
      transferDate: '2026-12-07',
      amount: '250000.00',
      purpose: 'Piling support',
      fromAccountId: ID,
    });
    expect(ok.success).toBe(true);
    const bad = CreateInterBookTransferRequestSchema.safeParse({
      toCompanyId: ID,
      transferDate: '2026-12-07',
      amount: '12.345',
      purpose: 'x',
      fromAccountId: ID,
    });
    expect(bad.success).toBe(false);
  });

  it('cancels with a version and a reason', () => {
    expect(
      CancelInterBookTransferRequestSchema.safeParse({ version: 1, reason: 'Paid by cheque' })
        .success,
    ).toBe(true);
    expect(CancelInterBookTransferRequestSchema.safeParse({ version: 1 }).success).toBe(false);
  });
});

describe('land unit sales (P5b-04)', () => {
  it('a sale needs units and takes the land’s price by default', () => {
    const ok = CreateUnitSaleRequestSchema.safeParse({
      landId: ID,
      unitIds: [ID],
      memberId: ID,
      saleDate: '2026-12-07',
    });
    expect(ok.success).toBe(true);
    expect(
      CreateUnitSaleRequestSchema.safeParse({
        landId: ID,
        unitIds: [],
        memberId: ID,
        saleDate: '2026-12-07',
      }).success,
    ).toBe(false);
  });

  it('a cheque or pay order payment needs its number', () => {
    const base = { date: '2026-12-07', amount: '1000', accountId: ID, version: 1 };
    expect(ReceiveUnitSalePaymentRequestSchema.safeParse({ ...base, mode: 'cash' }).success).toBe(
      true,
    );
    const r = ReceiveUnitSalePaymentRequestSchema.safeParse({ ...base, mode: 'cheque' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['chequeNo']);
    expect(
      ReceiveUnitSalePaymentRequestSchema.safeParse({
        ...base,
        mode: 'pay_order',
        chequeNo: 'PO-123',
      }).success,
    ).toBe(true);
  });
});

describe('group projects (P5b-05)', () => {
  it('a project code is short letters and digits; lands default to none', () => {
    expect(
      CreateGroupProjectRequestSchema.parse({ code: 'HSG', name: 'Hill Side' }).landIds,
    ).toEqual([]);
    expect(
      CreateGroupProjectRequestSchema.safeParse({ code: 'has space', name: 'Hill Side' }).success,
    ).toBe(false);
  });
});
