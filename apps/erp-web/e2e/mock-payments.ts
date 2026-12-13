// Mock of the online payments API for browser flows (P8-04, P8-05): the gateway set-up (saved
// once, the password never returned, "Test connection"), the sale search and making a payment
// link, the customer's public pay page (start → the result page on this origin instead of the
// gateway), the result of an attempt, and a settlement report preview and import.
// erp-api's test/api/payments.test.ts covers the server (validation, IPN, receipts, postings).
import type {
  CollectionTarget,
  PaymentGateway,
  PublicPayPage,
  SettlementPreview,
} from '@nexus/contracts';
import type { Route } from '@playwright/test';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export const PAY_TOKEN = 'Tq3x0e2E_paymentLinkToken0123456789abcdefgh';
export const PAY_TRAN = 'NX0MIH3K2Q7ABCDEFGHIJKL';
const CLEARING = '0190f5a2-0000-7000-8000-0000000f0001';
const BANK = '0190f5a2-0000-7000-8000-0000000f0002';
const CHARGES = '0190f5a2-0000-7000-8000-0000000f0003';
const BOOKING = '0190f5a2-0000-7000-8000-0000000f0101';
const LINK = '0190f5a2-0000-7000-8000-0000000f0201';
const SETTLEMENT = '0190f5a2-0000-7000-8000-0000000f0301';

const ACCOUNTS = [
  {
    id: '0190f5a2-0000-7000-8000-0000000f0004',
    code: '1101',
    name: 'Cash in hand',
    nameBn: 'হাতে নগদ',
  },
  { id: BANK, code: '1111', name: 'Bank — current account', nameBn: 'ব্যাংক — চলতি হিসাব' },
  {
    id: CLEARING,
    code: '1113',
    name: 'Payment gateway clearing',
    nameBn: 'পেমেন্ট গেটওয়ে ক্লিয়ারিং',
  },
];

const TARGET: CollectionTarget = {
  bookingId: BOOKING,
  saleId: null,
  docNo: 'SA-2026-27-00012',
  unitCode: 'A-1',
  projectName: 'Sky View',
  customerName: 'Rahim Uddin',
  phone: '01711-555201',
  status: 'active',
  summary: {
    total: '500000.00',
    paid: '0.00',
    paidPercent: '0',
    pendingClearance: '0.00',
    waived: '0.00',
    outstanding: '500000.00',
    overdue: '150000.00',
    overdueCount: 2,
    nextDue: { amount: '350000.00', date: '2027-01-09' },
    settled: false,
  },
  dueNow: '150000.00',
  canReceive: true,
  reason: null,
};

export class MockPayments {
  on = false;
  saved = false;
  /** What the set-up was saved with (the password is write-only). */
  lastSave: Record<string, unknown> | null = null;
  linksMade: Record<string, unknown>[] = [];
  started = 0;
  imported = 0;

  gateway(): PaymentGateway {
    return {
      configured: this.saved,
      mode: 'sandbox',
      storeId: this.saved ? 'nexus0test' : null,
      hasPassword: this.saved,
      publicUrl: this.saved ? 'https://erp.example.com' : null,
      clearingAccountId: CLEARING,
      chargesAccountId: CHARGES,
      linkValidDays: 7,
      active: this.saved,
      testedAt: null,
      testResult: null,
      ipnUrl: this.saved ? 'https://erp.example.com/api/v1/public/payments/sslcommerz/ipn' : null,
      cashBankAccounts: ACCOUNTS,
    };
  }

  page(): PublicPayPage {
    return {
      state: 'active',
      company: { name: 'Demo Developers Ltd.' },
      customer: { name: 'Rahim Uddin' },
      project: { name: 'Sky View', nameBn: 'স্কাই ভিউ' },
      unitCode: 'A-1',
      docNo: 'SA-2026-27-00012',
      dues: [
        {
          dueType: 'booking_money',
          chargeKey: null,
          label: null,
          partNo: 1,
          partCount: 1,
          dueDate: '2026-11-10',
          left: '50000.00',
        },
        {
          dueType: 'installment',
          chargeKey: null,
          label: null,
          partNo: 1,
          partCount: 2,
          dueDate: '2026-12-05',
          left: '100000.00',
        },
      ],
      dueNow: '150000.00',
      amount: '150000.00',
      capped: false,
      reason: null,
      gatewayReady: true,
      sandbox: true,
      expiresAt: '2026-12-17T10:00:00.000Z',
      paidAt: null,
    };
  }

  preview(withMapping: boolean): SettlementPreview {
    return {
      fileName: 'sslcommerz-settlement.csv',
      headers: ['Tran ID', 'Amount', 'Store Amount', 'Bank Charge'],
      suggested: { tranId: 0, gross: 1, net: 2, fee: 3 },
      rows: [
        {
          row: 1,
          tranId: PAY_TRAN,
          transactionId: '0190f5a2-0000-7000-8000-0000000f0401',
          gross: '150000.00',
          fee: '3375.00',
          net: '146625.00',
          problem: null,
        },
        {
          row: 2,
          tranId: 'NX-UNKNOWN',
          transactionId: null,
          gross: null,
          fee: null,
          net: null,
          problem: 'No such transaction',
        },
      ],
      matched: withMapping ? 1 : 1,
      gross: '150000.00',
      fee: '3375.00',
      net: '146625.00',
      bankAccounts: ACCOUNTS,
    };
  }

  claims(path: string) {
    return (
      this.on &&
      (path.startsWith('/payments/') ||
        path.startsWith('/public/payments/') ||
        path === '/real-estate/collections/search')
    );
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (path === '/payments/gateway' && method === 'GET') return json(route, 200, this.gateway());
    if (path === '/payments/gateway' && method === 'PUT') {
      this.saved = true;
      this.lastSave = body as Record<string, unknown>;
      return json(route, 200, this.gateway());
    }
    if (path === '/payments/gateway/test')
      return json(route, 200, {
        ok: true,
        message: 'Connected: SSLCommerz accepted the store id and password',
      });
    if (path === '/real-estate/collections/search') return json(route, 200, { items: [TARGET] });
    if (path === '/payments/links' && method === 'POST') {
      this.linksMade.push(body as Record<string, unknown>);
      const b = body as { send?: boolean };
      return json(route, 201, {
        id: LINK,
        url: `https://erp.example.com/pay/${PAY_TOKEN}`,
        expiresAt: '2026-12-17T10:00:00.000Z',
        amountNow: '150000.00',
        sentTo: b.send ? '01711-555201' : null,
      });
    }
    if (path === `/public/payments/links/${PAY_TOKEN}` && method === 'GET')
      return json(route, 200, this.page());
    if (path.startsWith('/public/payments/links/') && method === 'GET')
      return json(route, 404, {
        error: { code: 'NOT_FOUND', message: 'Payment link not found', requestId: 'e2e' },
      });
    if (path === `/public/payments/links/${PAY_TOKEN}/start` && method === 'POST') {
      this.started += 1;
      // The real gateway page is elsewhere; here the "gateway" sends straight to the result.
      return json(route, 200, { redirectUrl: `/pay/result?t=${PAY_TRAN}` });
    }
    if (path === `/public/payments/result/${PAY_TRAN}`)
      return json(route, 200, {
        status: 'valid',
        amount: '150000.00',
        receiptNo: 'MR-2026-27-00042',
        company: { name: 'Demo Developers Ltd.' },
        tranId: PAY_TRAN,
      });
    if (path === '/payments/settlements/preview')
      return json(route, 200, this.preview(!!(body as { mapping?: unknown }).mapping));
    if (path === '/payments/settlements' && method === 'POST') {
      this.imported += 1;
      return json(route, 201, {
        id: SETTLEMENT,
        docNo: 'GS-2026-27-00001',
        lines: 1,
        gross: '150000.00',
        fee: '3375.00',
        net: '146625.00',
        skipped: 1,
      });
    }
    return json(route, 404, {
      error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'e2e' },
    });
  }
}
