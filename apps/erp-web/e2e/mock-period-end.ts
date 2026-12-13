// Mock of the accounting reports, budget check, fixed assets and year-end API (P4-07, P4-08) for
// browser flows. The figures are a small, reconciling set (trial balance balances, the balance
// sheet's difference is 0, the cash flow ends at the bank balance); erp-api's
// test/api/accounting-reports.test.ts proves the totals on real demo data in the database.
import {
  type AccountingReport,
  type AccountingReportKey,
  type AccountPickerItem,
  type BudgetCheckResponse,
  Decimal,
  type DepreciationRun,
  type FiscalYear,
  type FixedAsset,
} from '@nexus/contracts';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const money = (v: Decimal | string) => new Decimal(v).toFixed(2);

export const CLOSING_DOC_NO = 'JV-2025-26-00099';
export const DEPRECIATION_DOC_NO = 'JV-2026-27-00012';

interface Lookup {
  id: string;
  title: string;
  subtitle?: string;
}

/** Twelve monthly periods of the fiscal year starting `start` (YYYY-07-01). */
function year(id: string, startYear: number, seed: number): FiscalYear {
  const name = `${startYear}-${String(startYear + 1).slice(2)}`;
  const periods = Array.from({ length: 12 }, (_, i) => {
    const m = ((6 + i) % 12) + 1;
    const y = i < 6 ? startYear : startYear + 1;
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const mm = String(m).padStart(2, '0');
    return {
      id: uuid(seed + i + 1),
      periodNo: i + 1,
      name: `${new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${y}`,
      startDate: `${y}-${mm}-01`,
      endDate: `${y}-${mm}-${String(last).padStart(2, '0')}`,
      locked: false,
    };
  });
  return {
    id,
    name,
    startDate: `${startYear}-07-01`,
    endDate: `${startYear + 1}-06-30`,
    status: 'open',
    closingVoucherId: null,
    closedAt: null,
    periods,
  };
}

export class MockPeriodEnd {
  years: FiscalYear[] = [year(uuid(0x7100), 2025, 0x7100), year(uuid(0x7200), 2026, 0x7200)];
  /** Budget check mode the next `POST /accounting/budget-check` answers with. */
  budgetMode: BudgetCheckResponse['mode'] = 'none';
  /** The 5203 Electricity budget left this month (warn/block when a voucher goes over). */
  budgetLeft = '30000.00';
  budgetChecks = 0;
  exports: string[] = [];
  closes: string[] = [];
  reopenReasons: string[] = [];
  disposals: Record<string, unknown>[] = [];
  assets: FixedAsset[];
  runs: DepreciationRun[] = [];

  constructor(
    private readonly accounts: AccountPickerItem[],
    private readonly costCenters: Lookup[],
    private readonly parties: Lookup[],
  ) {
    this.assets = [
      {
        id: uuid(0x7a01),
        code: 'VH-001',
        name: 'Site pick-up',
        category: 'Vehicle',
        method: 'straight_line',
        acquiredOn: '2025-07-01',
        cost: '2400000.00',
        salvageValue: '0.00',
        accumulatedDepreciation: '680000.00',
        bookValue: '1720000.00',
        depreciatedTo: '2026-10-31',
        status: 'active',
        disposedOn: null,
        costCenterName: this.costCenters[0]!.title,
        version: 4,
      },
      {
        id: uuid(0x7a02),
        code: 'FN-001',
        name: 'Office furniture',
        category: 'Furniture',
        method: 'straight_line',
        acquiredOn: '2025-07-01',
        cost: '300000.00',
        salvageValue: '0.00',
        accumulatedDepreciation: '85000.00',
        bookValue: '215000.00',
        depreciatedTo: '2026-10-31',
        status: 'active',
        disposedOn: null,
        costCenterName: this.costCenters[1]!.title,
        version: 4,
      },
    ];
    this.runs = [
      {
        id: uuid(0x7b01),
        periodMonth: '2026-10-01',
        voucherId: uuid(0x7c01),
        docNo: 'JV-2026-27-00009',
        assetCount: 2,
        total: '45000.00',
        trigger: 'scheduled',
        createdAt: '2026-11-01T00:05:00.000Z',
      },
    ];
  }

  claims(path: string) {
    return (
      path.startsWith('/accounting/reports/') ||
      path === '/accounting/budget-check' ||
      path.startsWith('/accounting/assets') ||
      path === '/accounting/depreciation/run' ||
      path.startsWith('/accounting/fiscal-years') ||
      path.startsWith('/accounting/periods/')
    );
  }

  private json(route: Route, status: number, body: unknown) {
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  }

  private error(route: Route, status: number, code: string, message: string) {
    return this.json(route, status, { error: { code, message, requestId: 'req_e2e' } });
  }

  private account(code: string) {
    const a = this.accounts.find((x) => x.code === code)!;
    return { id: a.id, code: a.code, name: a.name, nameBn: a.nameBn ?? null };
  }

  private statementRow(code: string, amount: string) {
    return { ...this.account(code), isGroup: false, depth: 0, amount };
  }

  report(key: AccountingReportKey, query: URLSearchParams): AccountingReport {
    const from = query.get('from') ?? '2026-07-01';
    const to = query.get('to') ?? '2027-06-30';
    const asOf = query.get('asOf') ?? '2026-12-06';
    const bank = this.account('1111');
    const ledgerRows = [
      {
        ledgerEntryId: uuid(0x7d01),
        date: '2026-07-01',
        docNo: 'JV-2026-27-00001',
        voucherId: uuid(0x7e01),
        voucherType: 'journal',
        accountCode: bank.code,
        accountName: bank.name,
        particulars: 'By Share capital',
        partyName: null,
        costCenterName: null,
        narration: 'Capital introduced',
        debit: '400000.00',
        credit: '0.00',
        balance: '400000.00',
      },
      {
        ledgerEntryId: uuid(0x7d02),
        date: '2026-09-15',
        docNo: 'RV-2026-27-00001',
        voucherId: uuid(0x7e02),
        voucherType: 'receipt',
        accountCode: bank.code,
        accountName: bank.name,
        particulars: 'By Apartment sales',
        partyName: this.parties[0]!.title,
        costCenterName: this.costCenters[0]!.title,
        narration: 'Flat A-3 down payment',
        debit: '150000.00',
        credit: '0.00',
        balance: '550000.00',
      },
      {
        ledgerEntryId: uuid(0x7d03),
        date: '2026-12-05',
        docNo: 'PV-2026-27-00007',
        voucherId: uuid(0xb0ff),
        voucherType: 'payment',
        accountCode: bank.code,
        accountName: bank.name,
        particulars: 'To Electricity',
        partyName: null,
        costCenterName: this.costCenters[0]!.title,
        narration: 'Site office electricity bill',
        debit: '0.00',
        credit: '50000.00',
        balance: '500000.00',
      },
    ];
    const ledger = <K extends 'general_ledger' | 'party_ledger' | 'cash_book' | 'bank_book'>(
      report: K,
    ) => ({
      report,
      from,
      to,
      accounts: [bank],
      party: null,
      opening: '0.00',
      rows: ledgerRows,
      totals: { debit: '550000.00', credit: '50000.00' },
      closing: '500000.00',
      truncated: false,
    });
    const tb = (code: string, type: string, dr: string, cr: string) => ({
      ...this.account(code),
      accountType: type,
      isGroup: false,
      depth: 0,
      openingDebit: '0.00',
      openingCredit: '0.00',
      debit: dr,
      credit: cr,
      closingDebit: dr,
      closingCredit: cr,
    });
    switch (key) {
      case 'general_ledger':
      case 'party_ledger':
      case 'cash_book':
      case 'bank_book':
        return ledger(key);
      case 'day_book':
        return {
          report: 'day_book',
          from,
          to,
          vouchers: [],
          totals: { debit: '0.00', credit: '0.00' },
          truncated: false,
        };
      case 'trial_balance':
        return {
          report: 'trial_balance',
          from,
          to,
          rows: [
            tb('1111', 'asset', '500000.00', '0.00'),
            tb('3101', 'equity', '0.00', '400000.00'),
            tb('4101', 'income', '0.00', '150000.00'),
            tb('5203', 'expense', '50000.00', '0.00'),
          ],
          totals: {
            openingDebit: '0.00',
            openingCredit: '0.00',
            debit: '550000.00',
            credit: '550000.00',
            closingDebit: '550000.00',
            closingCredit: '550000.00',
          },
        };
      case 'profit_loss':
        return {
          report: 'profit_loss',
          from,
          to,
          income: { rows: [this.statementRow('4101', '150000.00')], total: '150000.00' },
          expense: { rows: [this.statementRow('5203', '50000.00')], total: '50000.00' },
          netProfit: '100000.00',
        };
      case 'balance_sheet':
        return {
          report: 'balance_sheet',
          asOf,
          assets: { rows: [this.statementRow('1111', '500000.00')], total: '500000.00' },
          liabilities: { rows: [], total: '0.00' },
          equity: { rows: [this.statementRow('3101', '400000.00')], total: '400000.00' },
          unclosedProfit: '100000.00',
          totalEquity: '500000.00',
          totalLiabilitiesAndEquity: '500000.00',
          difference: '0.00',
        };
      case 'cash_flow':
        return {
          report: 'cash_flow',
          from,
          to,
          netProfit: '100000.00',
          operating: { items: [], total: '100000.00' },
          investing: { items: [], total: '0.00' },
          financing: {
            items: [
              { ...this.account('3101'), accountId: this.account('3101').id, amount: '400000.00' },
            ],
            total: '400000.00',
          },
          netChange: '500000.00',
          openingCash: '0.00',
          closingCash: '500000.00',
          difference: '0.00',
        };
      case 'aging': {
        const buckets = {
          '0_30': '0.00',
          '31_60': '0.00',
          '61_90': '150000.00',
          '90_plus': '0.00',
        };
        return {
          report: 'aging',
          asOf,
          nature: query.get('nature') === 'payable' ? 'payable' : 'receivable',
          rows: [
            {
              partyId: this.parties[0]!.id,
              partyName: this.parties[0]!.title,
              total: '150000.00',
              buckets,
              unapplied: '0.00',
              oldest: '2026-09-15',
            },
          ],
          totals: { total: '150000.00', buckets, unapplied: '0.00' },
        };
      }
      case 'cost_center':
        return {
          report: 'cost_center',
          from,
          to,
          rows: [
            {
              costCenterId: this.costCenters[0]!.id,
              code: this.costCenters[0]!.subtitle ?? null,
              name: this.costCenters[0]!.title,
              income: '150000.00',
              expense: '50000.00',
              net: '100000.00',
            },
          ],
          totals: { income: '150000.00', expense: '50000.00', net: '100000.00' },
        };
      case 'budget_vs_actual':
        return {
          report: 'budget_vs_actual',
          from,
          to,
          budget: null,
          rows: [],
          totals: { annual: '0.00', budget: '0.00', actual: '0.00', variance: '0.00' },
        };
    }
  }

  private totals() {
    const live = this.assets.filter((a) => a.status !== 'disposed');
    const sum = (f: (a: FixedAsset) => string) =>
      money(live.reduce((s, a) => s.plus(f(a)), new Decimal(0)));
    return {
      cost: sum((a) => a.cost),
      accumulated: sum((a) => a.accumulatedDepreciation),
      bookValue: sum((a) => a.bookValue),
    };
  }

  handle(route: Route, method: string, path: string, body: unknown, query: URLSearchParams) {
    const rep = /^\/accounting\/reports\/([a-z_]+)(\/csv)?$/.exec(path);
    if (rep && method === 'GET') {
      const key = rep[1] as AccountingReportKey;
      if (rep[2]) {
        this.exports.push(key);
        return route.fulfill({
          status: 200,
          contentType: 'text/csv; charset=utf-8',
          headers: { 'content-disposition': `attachment; filename="${key}.csv"` },
          body: '﻿Account,Debit,Credit\r\n1111 Bank,500000.00,0.00\r\n',
        });
      }
      return this.json(route, 200, this.report(key, query));
    }

    if (path === '/accounting/budget-check' && method === 'POST') {
      this.budgetChecks++;
      const req = body as {
        lines: { accountId: string; costCenterId?: string | null; debit?: string | null }[];
      };
      const elec = this.account('5203');
      const spend = req.lines
        .filter((l) => l.accountId === elec.id)
        .reduce((s, l) => s.plus(l.debit || '0'), new Decimal(0));
      const over = spend.minus(this.budgetLeft);
      const exceeded =
        this.budgetMode !== 'none' && over.gt(0)
          ? [
              {
                accountId: elec.id,
                accountCode: elec.code,
                accountName: elec.name,
                costCenterId: null,
                costCenterName: null,
                budget: '120000.00',
                actual: '90000.00',
                voucher: money(spend),
                over: money(over),
              },
            ]
          : [];
      const res: BudgetCheckResponse = {
        mode: this.budgetMode,
        budget: this.budgetMode === 'none' ? null : { id: uuid(0x7f01), name: 'Budget 2026-27' },
        exceeded,
      };
      return this.json(route, 200, res);
    }

    if (path === '/accounting/assets' && method === 'GET') {
      return this.json(route, 200, {
        items: this.assets,
        runs: [...this.runs].sort((a, b) => b.periodMonth.localeCompare(a.periodMonth)),
        totals: this.totals(),
      });
    }

    if (path === '/accounting/depreciation/run' && method === 'POST') {
      const month = (body as { month: string }).month;
      const periodMonth = `${month}-01`;
      const done = this.runs.find((r) => r.periodMonth === periodMonth);
      if (done) return this.json(route, 200, { run: done, skipped: 'already_run' });
      const live = this.assets.filter((a) => a.status === 'active');
      if (!live.length) return this.json(route, 200, { run: null, skipped: 'nothing_due' });
      const [y, m] = month.split('-').map(Number) as [number, number];
      const end = `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
      let total = new Decimal(0);
      for (const a of live) {
        const charge = new Decimal(a.cost).div(60).toDecimalPlaces(2);
        total = total.plus(charge);
        a.accumulatedDepreciation = money(new Decimal(a.accumulatedDepreciation).plus(charge));
        a.bookValue = money(new Decimal(a.cost).minus(a.accumulatedDepreciation));
        a.depreciatedTo = end;
        a.version++;
      }
      const run: DepreciationRun = {
        id: uuid(0x7b00 + this.runs.length + 1),
        periodMonth,
        voucherId: uuid(0x7c00 + this.runs.length + 1),
        docNo: DEPRECIATION_DOC_NO,
        assetCount: live.length,
        total: money(total),
        trigger: 'manual',
        createdAt: '2026-12-06T06:00:00.000Z',
      };
      this.runs.push(run);
      return this.json(route, 201, { run, skipped: null });
    }

    const disp = /^\/accounting\/assets\/([0-9a-f-]{36})\/dispose$/.exec(path);
    if (disp && method === 'POST') {
      const asset = this.assets.find((a) => a.id === disp[1]);
      if (!asset) return this.error(route, 404, 'NOT_FOUND', 'Not found');
      const req = body as { date: string; proceeds?: string; version: number };
      if (req.version !== asset.version)
        return this.error(route, 409, 'VERSION_CONFLICT', 'Changed by someone else');
      this.disposals.push(req);
      const gain = money(new Decimal(req.proceeds || '0').minus(asset.bookValue));
      asset.status = 'disposed';
      asset.disposedOn = req.date;
      asset.version++;
      return this.json(route, 200, { asset, docNo: 'JV-2026-27-00013', gain });
    }

    if (path === '/accounting/fiscal-years' && method === 'GET')
      return this.json(route, 200, { items: this.years });

    const yr = /^\/accounting\/fiscal-years\/([0-9a-f-]{36})\/(close|reopen)$/.exec(path);
    if (yr && method === 'POST') {
      const idx = this.years.findIndex((y) => y.id === yr[1]);
      const fy = this.years[idx];
      if (!fy) return this.error(route, 404, 'NOT_FOUND', 'Not found');
      if (yr[2] === 'close') {
        if (fy.status === 'closed')
          return this.error(route, 422, 'year_closed', 'The fiscal year is already closed');
        if (this.years.slice(0, idx).some((y) => y.status === 'open'))
          return this.error(route, 422, 'earlier_year_open', 'Close the earlier fiscal year first');
        this.closes.push(fy.id);
        fy.status = 'closed';
        fy.closingVoucherId = uuid(0x7c99);
        fy.closedAt = '2026-12-06T06:00:00.000Z';
        for (const p of fy.periods) p.locked = true;
        const next = this.years[idx + 1];
        return this.json(route, 200, {
          fiscalYearId: fy.id,
          closingVoucherId: fy.closingVoucherId,
          docNo: CLOSING_DOC_NO,
          netProfit: '1748850.00',
          nextFiscalYear: next ? { id: next.id, name: next.name } : null,
        });
      }
      const reason = ((body as { reason?: string }).reason ?? '').trim();
      if (!reason) return this.error(route, 400, 'VALIDATION_FAILED', 'A reason is required');
      if (this.years.slice(idx + 1).some((y) => y.status === 'closed'))
        return this.error(route, 422, 'later_year_closed', 'Reopen the later fiscal year first');
      this.reopenReasons.push(reason);
      fy.status = 'open';
      fy.closingVoucherId = null;
      fy.closedAt = null;
      fy.periods.at(-1)!.locked = false;
      return this.json(route, 200, { fiscalYearId: fy.id, reversalDocNo: 'JV-2025-26-00100' });
    }

    const lock = /^\/accounting\/periods\/([0-9a-f-]{36})\/lock$/.exec(path);
    if (lock && method === 'POST') {
      const p = this.years.flatMap((y) => y.periods).find((x) => x.id === lock[1]);
      if (!p) return this.error(route, 404, 'NOT_FOUND', 'Not found');
      p.locked = (body as { locked: boolean }).locked;
      return this.json(route, 200, p);
    }
    return this.error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
  }
}
