import { describe, expect, it } from 'vitest';

import {
  CreatePayLinkSchema,
  PublicPayPageSchema,
  SavePaymentGatewaySchema,
  SettlementImportSchema,
} from '../../src/index.js';

describe('online payments contracts (P8-04, P8-05)', () => {
  it('a fixed link needs its amount; amounts have at most 2 decimals and are above zero', () => {
    const booking = '0190f5a2-0000-7000-8000-0000000f0101';
    expect(CreatePayLinkSchema.parse({ bookingId: booking, amountKind: 'due_now' }).send).toBe(
      false,
    );
    expect(CreatePayLinkSchema.safeParse({ bookingId: booking, amountKind: 'fixed' }).success).toBe(
      false,
    );
    expect(
      CreatePayLinkSchema.safeParse({ bookingId: booking, amountKind: 'fixed', amount: '25000.50' })
        .success,
    ).toBe(true);
    for (const amount of ['0', '0.00', '10.123', '-5'])
      expect(
        CreatePayLinkSchema.safeParse({ bookingId: booking, amountKind: 'fixed', amount }).success,
      ).toBe(false);
  });

  it('the gateway set-up keeps this ERP’s address without a trailing slash, http(s) only', () => {
    const base = {
      mode: 'sandbox',
      storeId: 'nexus0test',
      clearingAccountId: '0190f5a2-0000-7000-8000-0000000f0001',
      chargesAccountId: '0190f5a2-0000-7000-8000-0000000f0003',
      linkValidDays: 7,
      active: true,
    };
    expect(
      SavePaymentGatewaySchema.parse({ ...base, publicUrl: 'https://erp.example.com//' }).publicUrl,
    ).toBe('https://erp.example.com');
    expect(SavePaymentGatewaySchema.safeParse({ ...base, publicUrl: 'ftp://erp' }).success).toBe(
      false,
    );
    expect(
      SavePaymentGatewaySchema.safeParse({ ...base, publicUrl: 'https://e.x', linkValidDays: 91 })
        .success,
    ).toBe(false);
  });

  it('the pay page and a settlement import parse', () => {
    expect(
      PublicPayPageSchema.parse({
        state: 'active',
        company: { name: 'Demo' },
        customer: { name: 'Rahim' },
        project: { name: 'Sky View', nameBn: null },
        unitCode: 'A-1',
        docNo: null,
        dues: [],
        dueNow: '0.00',
        amount: null,
        capped: false,
        reason: 'nothing_due',
        gatewayReady: true,
        sandbox: true,
        expiresAt: '2026-12-17T10:00:00.000Z',
        paidAt: null,
      }).reason,
    ).toBe('nothing_due');
    expect(
      SettlementImportSchema.safeParse({
        fileId: '0190f5a2-0000-7000-8000-0000000f0501',
        mapping: { tranId: 0, net: 2 },
        settlementDate: '2026-12-10',
        bankAccountId: '0190f5a2-0000-7000-8000-0000000f0002',
      }).success,
    ).toBe(true);
  });
});
