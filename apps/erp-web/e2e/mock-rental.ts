// Mock of the rental API (P5-15) for browser flows: one draft lease that bills, collects and ends
// with the REAL rules of @nexus/module-real-estate (`duePeriods`, `rentOn`, `allocateRent`).
// erp-api's test/api/rental-reports.test.ts covers the database side.
import type { LeaseDetail, RentInvoice } from '@nexus/contracts';
import { Decimal, todayIn } from '@nexus/contracts';
import { allocateRent, duePeriods, rentOn } from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
let seq = 0x60000;
const nextId = () => uuid((seq += 1));
const TODAY = todayIn('Asia/Dhaka');
export const LEASE_ID = uuid(0xb001);
const shift = (days: number) => {
  const d = new Date(`${TODAY}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const m2 = (v: string | Decimal) => new Decimal(v).toFixed(2);

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

export class MockRental {
  /** Bodies the page sent, for assertions. */
  readonly calls: { action: string; body: unknown }[] = [];
  private invoiceNo = 0;
  private lease: LeaseDetail = {
    id: LEASE_ID,
    version: 1,
    docNo: null,
    status: 'draft',
    project: { id: uuid(0xb002), name: 'River Mall' },
    unit: { id: uuid(0xb003), code: 'G-12' },
    tenant: { id: uuid(0xb004), name: 'Karim Traders', phone: '01711000111' },
    startDate: shift(-40),
    endDate: shift(320),
    rent: '25000.00',
    serviceCharge: '2000.00',
    securityDeposit: '50000.00',
    escalationPercent: '5',
    billingDay: 1,
    currentRent: '25000.00',
    invoicedThrough: null,
    activatedOn: null,
    endedOn: null,
    endReason: null,
    summary: {
      invoiced: '0.00',
      paid: '0.00',
      outstanding: '0.00',
      overdue: '0.00',
      overdueCount: 0,
      depositHeld: '0.00',
    },
    invoices: [],
    receipts: [],
  };

  claims(path: string) {
    return path.startsWith('/real-estate/leases/');
  }

  private invoice(
    kind: RentInvoice['kind'],
    period: string | null,
    date: string,
    rent: string,
    sc: string,
  ) {
    this.invoiceNo += 1;
    this.lease.invoices.unshift({
      id: nextId(),
      docNo: `RI-2026-27-${String(this.invoiceNo).padStart(5, '0')}`,
      kind,
      period,
      invoiceDate: date,
      dueDate: date,
      rent: m2(rent),
      serviceCharge: m2(sc),
      total: m2(new Decimal(rent).plus(sc)),
      paid: '0.00',
      status: 'open',
      overdue: false,
      voucherDocNo: `JV-2026-27-${String(40 + this.invoiceNo).padStart(5, '0')}`,
    });
  }

  private bill() {
    const l = this.lease;
    const due = duePeriods(
      { startDate: l.startDate, lastDate: l.endDate, billingDay: l.billingDay },
      l.invoicedThrough,
      TODAY,
    );
    for (const p of due)
      this.invoice(
        'rent',
        p.period,
        p.invoiceDate,
        rentOn(l.rent, l.escalationPercent, l.startDate, p.invoiceDate),
        l.serviceCharge,
      );
    if (due.length) l.invoicedThrough = due[due.length - 1]!.period;
    return due.length;
  }

  private refresh() {
    const l = this.lease;
    let invoiced = new Decimal(0);
    let paid = new Decimal(0);
    let overdue = new Decimal(0);
    let count = 0;
    let deposit = new Decimal(0);
    for (const i of l.invoices) {
      i.overdue = (i.status === 'open' || i.status === 'partial') && i.dueDate < TODAY;
      if (i.status === 'cancelled') continue;
      invoiced = invoiced.plus(i.total);
      paid = paid.plus(i.paid);
      if (i.kind === 'deposit') deposit = deposit.plus(i.paid);
      if (i.overdue) {
        overdue = overdue.plus(new Decimal(i.total).minus(i.paid));
        count += 1;
      }
    }
    l.summary = {
      invoiced: m2(invoiced),
      paid: m2(paid),
      outstanding: m2(invoiced.minus(paid)),
      overdue: m2(overdue),
      overdueCount: count,
      depositHeld: m2(deposit),
    };
    l.currentRent = rentOn(l.rent, l.escalationPercent, l.startDate, TODAY);
    l.version += 1;
    return l;
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    const l = this.lease;
    const b = (body ?? {}) as Record<string, unknown>;
    if (method === 'GET' && path === `/real-estate/leases/${LEASE_ID}`) return json(route, 200, l);
    const action = /^\/real-estate\/leases\/[^/]+\/(activate|bill|end|receipts)$/.exec(path)?.[1];
    if (method === 'POST' && action) {
      this.calls.push({ action, body });
      if (action === 'activate') {
        l.status = 'active';
        l.docNo = 'LS-2026-27-00001';
        l.activatedOn = TODAY;
        this.invoice('deposit', null, TODAY, l.securityDeposit, '0');
        this.bill();
        return json(route, 200, this.refresh());
      }
      if (action === 'bill') {
        const raised = this.bill();
        return json(route, 200, { raised, lease: this.refresh() });
      }
      if (action === 'end') {
        l.status = 'ended';
        l.endedOn = b['date'] as string;
        l.endReason = (b['reason'] as string | undefined) ?? null;
        return json(route, 200, this.refresh());
      }
      const open = l.invoices.filter((i) => i.status === 'open' || i.status === 'partial');
      const { lines, over } = allocateRent(String(b['amount']), open);
      if (new Decimal(over).gt(0))
        return json(route, 400, {
          error: {
            code: 'VALIDATION_FAILED',
            message: 'More than the tenant owes',
            details: [{ path: 'amount', code: 'more_than_owed', message: 'More than owed' }],
          },
        });
      for (const line of lines) {
        const inv = l.invoices.find((i) => i.id === line.invoiceId)!;
        inv.paid = m2(new Decimal(inv.paid).plus(line.amount));
        inv.status = line.full ? 'paid' : 'partial';
      }
      l.receipts.unshift({
        id: nextId(),
        docNo: `MR-2026-27-${String(l.receipts.length + 20).padStart(5, '0')}`,
        receiptDate: b['date'] as string,
        mode: b['mode'] as LeaseDetail['receipts'][number]['mode'],
        amount: m2(String(b['amount'])),
        status: 'received',
        accountName: 'Cash in hand',
        chequeNo: (b['chequeNo'] as string | undefined) ?? null,
        referenceNo: null,
        voucherDocNo: 'RV-2026-27-00009',
        cancelReason: null,
        allocations: lines.map((x) => ({
          invoiceDocNo: l.invoices.find((i) => i.id === x.invoiceId)!.docNo,
          amount: x.amount,
        })),
      });
      return json(route, 201, this.refresh());
    }
    const cancel = /^\/real-estate\/leases\/[^/]+\/receipts\/([^/]+)\/cancel$/.exec(path);
    if (method === 'POST' && cancel) {
      this.calls.push({ action: 'cancel', body });
      const r = l.receipts.find((x) => x.id === cancel[1])!;
      r.status = 'cancelled';
      r.cancelReason = b['reason'] as string;
      for (const a of r.allocations) {
        const inv = l.invoices.find((i) => i.docNo === a.invoiceDocNo)!;
        inv.paid = m2(new Decimal(inv.paid).minus(a.amount));
        inv.status = new Decimal(inv.paid).isZero() ? 'open' : 'partial';
      }
      return json(route, 200, this.refresh());
    }
    return json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  }
}
