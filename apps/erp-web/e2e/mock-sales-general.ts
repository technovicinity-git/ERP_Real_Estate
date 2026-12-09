// Mock of the general sales API for browser flows (P7-06): the customer lookup, the customer
// statement of Acme Ltd (two invoices, a credit note and a receipt, aging and open invoices) and
// the sales report index from the REAL @nexus/module-sales reports. The invoice settlement and
// allocation cards render inside metadata forms; erp-api's test/api/sales-general.test.ts covers
// the server (postings, allocations, refusals).
import type { CustomerStatement } from '@nexus/contracts';
import { salesReports } from '@nexus/module-sales';
import type { Route } from '@playwright/test';

export const CUSTOMER_ID = '0190f5a2-0000-7000-8000-0000000e0001';
const INV1 = '0190f5a2-0000-7000-8000-0000000e0101';
const INV2 = '0190f5a2-0000-7000-8000-0000000e0102';
const SCN = '0190f5a2-0000-7000-8000-0000000e0201';
const SR = '0190f5a2-0000-7000-8000-0000000e0301';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const reportSummary = (r: (typeof salesReports)[number]) => ({
  key: r.key,
  label: r.label,
  description: r.description ?? null,
  category: r.category,
  params: (r.params ?? []).map((p) => ({ ...p, required: false })),
  columns: r.columns.map((c) => ({ key: c.key, label: c.label, format: c.format ?? null })),
  chart: r.chart ?? null,
});

function statement(from: string, to: string): CustomerStatement {
  return {
    customer: {
      id: CUSTOMER_ID,
      code: 'CUS-ACME',
      name: 'Acme Ltd',
      nameBn: 'অ্যাকমি লিমিটেড',
      address: 'House 12, Road 5, Gulshan, Dhaka',
      phone: '01711000000',
    },
    from,
    to,
    opening: '5000.00',
    rows: [
      {
        date: '2026-10-05',
        kind: 'invoice',
        id: INV1,
        docNo: 'INV-2026-27-00001',
        reference: 'PO-77',
        debit: '23920.00',
        credit: '0.00',
        balance: '28920.00',
      },
      {
        date: '2026-10-09',
        kind: 'credit_note',
        id: SCN,
        docNo: 'SCN-2026-27-00001',
        reference: 'One chair damaged in delivery',
        debit: '0.00',
        credit: '3105.00',
        balance: '25815.00',
      },
      {
        date: '2026-11-02',
        kind: 'receipt',
        id: SR,
        docNo: 'SR-2026-27-00001',
        reference: 'TRX-881',
        debit: '0.00',
        credit: '15000.00',
        balance: '10815.00',
      },
      {
        date: '2026-11-20',
        kind: 'invoice',
        id: INV2,
        docNo: 'INV-2026-27-00002',
        reference: null,
        debit: '5750.00',
        credit: '0.00',
        balance: '16565.00',
      },
    ],
    closing: '16565.00',
    onAccount: '0.00',
    aging: {
      current: '5750.00',
      d1_30: '0.00',
      d31_60: '10815.00',
      d61_90: '0.00',
      over_90: '0.00',
      total: '16565.00',
    },
    openInvoices: [
      {
        id: INV1,
        docNo: 'INV-2026-27-00001',
        invoiceDate: '2026-10-05',
        dueDate: '2026-11-04',
        total: '23920.00',
        outstanding: '10815.00',
        daysOverdue: 35,
      },
      {
        id: INV2,
        docNo: 'INV-2026-27-00002',
        invoiceDate: '2026-11-20',
        dueDate: '2026-12-20',
        total: '5750.00',
        outstanding: '5750.00',
        daysOverdue: 0,
      },
    ],
  };
}

export class MockSalesGeneral {
  /** Off: other specs keep their own party lookup and report index. */
  on = false;
  /** Periods the statement was asked for (`from..to`). */
  asked: string[] = [];

  claims(path: string) {
    return (
      this.on &&
      (path.startsWith('/sales/') ||
        path === '/e/core_admin.party/lookup' ||
        path === '/reports' ||
        path.startsWith('/reports/sal.'))
    );
  }

  handle(route: Route, _method: string, path: string, query: URLSearchParams) {
    if (path === '/reports') return json(route, 200, { items: salesReports.map(reportSummary) });
    if (path === '/e/core_admin.party/lookup')
      return json(route, 200, {
        data: [{ id: CUSTOMER_ID, title: 'Acme Ltd', subtitle: 'CUS-ACME' }],
      });
    if (path === `/sales/customers/${CUSTOMER_ID}/statement`) {
      const from = query.get('from') ?? '';
      const to = query.get('to') ?? '';
      this.asked.push(`${from}..${to}`);
      return json(route, 200, statement(from, to));
    }
    return json(route, 404, {
      error: { code: 'NOT_FOUND', message: 'Not found', requestId: 'e2e' },
    });
  }
}
