// Mock of the payroll run API for browser flows (P7-05): runs, prepare, create, compute (running
// once, then done), the run with totals and payslips, a payslip, adjustments, leaving someone out
// (both mark a computed run "recompute needed"), the run's workflow (submit → approval → approved
// → post → pay), the posting preview, bank advice and pay accounts. Three employees: Karim (bank,
// unchanged from last month), Rahima (joined mid-month, no bank account → cash) and Jamal (a loan
// installment larger than his pay → negative net, which blocks submitting). Amounts are kept in
// paisa as integers. erp-api's test/api/hr-payroll.test.ts covers the real server.
import type { Route } from '@playwright/test';

export const RUN_ID = '0190f5a2-0000-7000-8000-0000000f1001';
const APPROVAL = '0190f5a2-0000-7000-8000-0000000f1101';
const VOUCHER = '0190f5a2-0000-7000-8000-0000000f1201';
const PAY_VOUCHER = '0190f5a2-0000-7000-8000-0000000f1202';
const BANK_ACC = '0190f5a2-0000-7000-8000-0000000f1301';
const CASH_ACC = '0190f5a2-0000-7000-8000-0000000f1302';
const ACC = (n: number) => `0190f5a2-0000-7000-8000-0000000f14${String(n).padStart(2, '0')}`;
const SLIP = (n: number) => `0190f5a2-0000-7000-8000-0000000f15${String(n).padStart(2, '0')}`;
const NOW = '2026-12-08T04:00:00.000Z';
const ME = '0190f5a2-0000-7000-8000-000000000001';

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e' } });
/** 1234550 → "12345.50". */
const m = (p: number) => {
  const abs = Math.abs(p);
  return `${p < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};
const t = (en: string, bn: string) => ({ en, bn });

interface Emp {
  id: string;
  code: string;
  name: string;
  department: string;
  designation: string;
  bank: string | null;
  /** Paisa. */
  basic: number;
  house: number;
  medical: number;
  conveyance: number;
  pf: number;
  loan: number;
  tax: number;
  previousNet: number | null;
  prorated: boolean;
  payable: string;
}
const EMPLOYEES: Emp[] = [
  {
    id: '0190f5a2-0000-7000-8000-0000000f0001',
    code: 'EMP-00001',
    name: 'Karim Uddin',
    department: 'IT',
    designation: 'Senior engineer',
    bank: 'Dutch-Bangla Bank',
    basic: 9000000,
    house: 4500000,
    medical: 900000,
    conveyance: 600000,
    pf: 0,
    loan: 0,
    tax: 474400,
    previousNet: 14525600,
    prorated: false,
    payable: '30.0',
  },
  {
    id: '0190f5a2-0000-7000-8000-0000000f0002',
    code: 'EMP-00002',
    name: 'Rahima Akter',
    department: 'Accounts',
    designation: 'Accounts officer',
    bank: null,
    basic: 930000,
    house: 465000,
    medical: 93000,
    conveyance: 62000,
    pf: 0,
    loan: 0,
    tax: 0,
    previousNet: null,
    prorated: true,
    payable: '15.0',
  },
  {
    id: '0190f5a2-0000-7000-8000-0000000f0003',
    code: 'EMP-00003',
    name: 'Jamal Hossain',
    department: 'Site — Lake View',
    designation: 'Site supervisor',
    bank: 'Sonali Bank',
    basic: 1200000,
    house: 600000,
    medical: 120000,
    conveyance: 80000,
    pf: 0,
    loan: 2600000,
    tax: 0,
    previousNet: 2000000,
    prorated: false,
    payable: '30.0',
  },
];

interface Adjustment {
  id: string;
  employeeId: string;
  kind: 'earning' | 'deduction';
  name: string;
  amount: number;
  reason: string;
  taxable: boolean;
  recurring: boolean;
}

type Status = 'draft' | 'pending_approval' | 'approved' | 'posted' | 'paid' | 'cancelled';

export class MockPayroll {
  created = false;
  status: Status = 'draft';
  computeStatus: 'not_started' | 'running' | 'done' = 'not_started';
  needsRecompute = false;
  version = 1;
  excluded = new Set<string>();
  adjustments: Adjustment[] = [];
  payDate: string | null = null;
  payBank: string | null = null;
  payCash: string | null = null;
  emailPayslips = true;
  submitted: string[] = [];

  claims(path: string) {
    return (
      path.startsWith('/hr/payroll/runs') ||
      path === '/hr/payroll/prepare' ||
      path === '/hr/payroll/pay-accounts' ||
      path === '/hr/payroll/tax-slabs/standard' ||
      path.startsWith('/e/hr_payroll.payroll_run') ||
      path.startsWith(`/approvals/${APPROVAL}/`)
    );
  }

  /** Computed figures of one employee (null when left out). */
  private slip(e: Emp) {
    const adj = this.adjustments.filter((a) => a.employeeId === e.id);
    const plus = adj.filter((a) => a.kind === 'earning').reduce((s, a) => s + a.amount, 0);
    const minus = adj.filter((a) => a.kind === 'deduction').reduce((s, a) => s + a.amount, 0);
    const gross = e.basic + e.house + e.medical + e.conveyance;
    const earnings = gross + plus;
    const deductions = e.pf + e.loan + e.tax + minus;
    const net = earnings - deductions;
    const attention = [
      ...(net < 0 ? (['negative_net'] as const) : []),
      ...(e.bank ? [] : (['no_bank'] as const)),
      ...(e.prorated ? (['prorated'] as const) : []),
    ];
    return { gross, earnings, deductions, net, attention, adj };
  }

  private computed() {
    return this.computeStatus === 'done' || this.computeStatus === 'running';
  }

  private rows() {
    if (!this.computed()) return [];
    return EMPLOYEES.filter((e) => !this.excluded.has(e.id)).map((e) => {
      const s = this.slip(e);
      return {
        employeeId: e.id,
        code: e.code,
        name: e.name,
        department: e.department,
        designation: e.designation,
        status: 'ok' as const,
        error: null,
        payMethod: e.bank ? ('bank' as const) : ('cash' as const),
        gross: m(s.gross),
        earnings: m(s.earnings),
        deductions: m(s.deductions),
        tax: m(e.tax),
        net: m(s.net),
        previousNet: e.previousNet === null ? null : m(e.previousNet),
        attention: [...s.attention],
        adjustments: s.adj.length,
      };
    });
  }

  private totals() {
    const included = this.computed() ? EMPLOYEES.filter((e) => !this.excluded.has(e.id)) : [];
    const sum = (f: (e: Emp) => number) => included.reduce((s, e) => s + f(e), 0);
    const cash = included.filter((e) => !e.bank);
    return {
      employees: included.length,
      gross: m(sum((e) => this.slip(e).gross)),
      earnings: m(sum((e) => this.slip(e).earnings)),
      deductions: m(sum((e) => this.slip(e).deductions)),
      tax: m(sum((e) => e.tax)),
      pfEmployee: m(0),
      pfEmployer: m(0),
      net: m(sum((e) => this.slip(e).net)),
      employerCost: m(sum((e) => this.slip(e).earnings)),
      cash: m(cash.reduce((s, e) => s + this.slip(e).net, 0)),
      cashCount: cash.length,
    };
  }

  private summary() {
    const tot = this.totals();
    return {
      id: RUN_ID,
      period: '2026-11',
      runType: 'salary' as const,
      bonusName: null,
      status: this.status,
      computeStatus: this.computeStatus,
      needsRecompute: this.needsRecompute,
      employeeCount: this.computed() ? tot.employees : EMPLOYEES.length - this.excluded.size,
      totalNet: tot.net,
      createdAt: NOW,
    };
  }

  private detail() {
    const rows = this.rows();
    const posted = this.status === 'posted' || this.status === 'paid';
    const progress = this.computeStatus === 'running' ? 1 : rows.length;
    const out = {
      run: {
        ...this.summary(),
        version: this.version,
        postingDate: '2026-11-30',
        computeProgress: progress,
        computedAt: this.computeStatus === 'done' ? NOW : null,
        computeError: null,
        errorCount: 0,
        blockedCount: rows.filter((r) => r.attention.includes('negative_net')).length,
        attentionCount: rows.filter((r) => r.attention.length).length,
        approvedOn: ['approved', 'posted', 'paid'].includes(this.status) ? '2026-12-08' : null,
        postedOn: posted ? '2026-12-08' : null,
        voucher: posted ? { id: VOUCHER, docNo: 'JV-2026-00042' } : null,
        payDate: this.payDate,
        payBankAccountId: this.payBank,
        payCashAccountId: this.payCash,
        emailPayslips: this.emailPayslips,
        paymentVoucher: this.status === 'paid' ? { id: PAY_VOUCHER, docNo: 'PV-2026-00017' } : null,
        paidOn: this.status === 'paid' ? this.payDate : null,
        excluded: EMPLOYEES.filter((e) => this.excluded.has(e.id)).map((e) => ({
          id: e.id,
          code: e.code,
          name: e.name,
        })),
        note: null,
      },
      totals: this.totals(),
      previousTotals: this.computed()
        ? {
            employees: 2,
            gross: m(17000000),
            earnings: m(17000000),
            deductions: m(474400),
            tax: m(474400),
            pfEmployee: m(0),
            pfEmployer: m(0),
            net: m(16525600),
            employerCost: m(17000000),
            cash: m(0),
            cashCount: 0,
          }
        : null,
      payslips: rows,
    };
    // The worker finishes between two polls.
    if (this.computeStatus === 'running') this.computeStatus = 'done';
    return out;
  }

  private payslip(employeeId: string) {
    const e = EMPLOYEES.find((x) => x.id === employeeId)!;
    const s = this.slip(e);
    const line = (
      code: string,
      name: string,
      nameBn: string,
      kind: 'earning' | 'deduction',
      role: string,
      calc: string,
      value: string | null,
      source: 'structure' | 'adjustment' | 'loan' | 'tax',
      amount: number,
    ) => ({
      code,
      name,
      nameBn,
      kind,
      role,
      calc,
      value,
      source,
      amount: m(amount),
      prorated: e.prorated && source === 'structure',
    });
    const lines = [
      line(
        'BASIC',
        'Basic',
        'মূল বেতন',
        'earning',
        'basic',
        'pct_gross',
        '60',
        'structure',
        e.basic,
      ),
      line(
        'HRA',
        'House rent',
        'বাড়ি ভাড়া',
        'earning',
        'allowance',
        'pct_basic',
        '50',
        'structure',
        e.house,
      ),
      line(
        'MED',
        'Medical',
        'চিকিৎসা',
        'earning',
        'allowance',
        'pct_basic',
        '10',
        'structure',
        e.medical,
      ),
      line(
        'CONV',
        'Conveyance',
        'যাতায়াত',
        'earning',
        'allowance',
        'remainder',
        null,
        'structure',
        e.conveyance,
      ),
      ...s.adj
        .filter((a) => a.kind === 'earning')
        .map((a) =>
          line(
            'ADJ_EARN',
            a.name,
            a.name,
            'earning',
            'allowance',
            'adjustment',
            null,
            'adjustment',
            a.amount,
          ),
        ),
      ...(e.loan
        ? [
            line(
              'LOAN',
              'Loan LN-2026-00001',
              'ঋণ LN-2026-00001',
              'deduction',
              'loan',
              'payroll',
              null,
              'loan',
              e.loan,
            ),
          ]
        : []),
      ...(e.tax
        ? [line('TAX', 'Income tax', 'আয়কর', 'deduction', 'tax', 'payroll', null, 'tax', e.tax)]
        : []),
      ...s.adj
        .filter((a) => a.kind === 'deduction')
        .map((a) =>
          line(
            'ADJ_DED',
            a.name,
            a.name,
            'deduction',
            'other',
            'adjustment',
            null,
            'adjustment',
            a.amount,
          ),
        ),
    ];
    return {
      payslip: this.computed()
        ? {
            id: SLIP(EMPLOYEES.indexOf(e) + 1),
            status: 'ok',
            error: null,
            payMethod: e.bank ? 'bank' : 'cash',
            bankName: e.bank,
            daysInMonth: 30,
            employedDays: e.prorated ? 15 : 30,
            absentDays: '0.0',
            payableDays: e.payable,
            otHours: '0.00',
            gross: m(s.gross),
            earnings: m(s.earnings),
            deductions: m(s.deductions),
            net: m(s.net),
            taxable: m(s.earnings),
            tax: m(e.tax),
            pfEmployee: m(0),
            pfEmployer: m(0),
            previousNet: e.previousNet === null ? null : m(e.previousNet),
            attention: [...s.attention],
            lines,
            projection: e.tax
              ? {
                  incomeYear: '2026-27',
                  ytdTaxable: m(60000000),
                  ytdTax: m(1897600),
                  monthsLeft: 8,
                  projectedIncome: m(180000000),
                  annual: {
                    income: m(180000000),
                    exempt: m(45000000),
                    taxable: m(135000000),
                    grossTax: m(12000000),
                    investment: m(0),
                    rebate: m(0),
                    minimumApplied: false,
                    tax: m(5692800),
                  },
                  tax: m(e.tax),
                }
              : null,
          }
        : null,
      employee: { id: e.id, code: e.code, name: e.name },
      previousLines:
        e.previousNet === null
          ? []
          : [
              { code: 'BASIC', name: 'Basic', amount: m(e.basic) },
              { code: 'HRA', name: 'House rent', amount: m(e.house) },
            ],
      adjustments: s.adj.map((a) => ({
        id: a.id,
        kind: a.kind,
        name: a.name,
        amount: m(a.amount),
        reason: a.reason,
        taxable: a.taxable,
        recurring: a.recurring,
        copied: false,
      })),
      stale: this.needsRecompute,
    };
  }

  private workflow() {
    const states = (
      [
        ['draft', 'Draft', 'neutral'],
        ['pending_approval', 'Awaiting approval', 'warning'],
        ['approved', 'Approved', 'info'],
        ['posted', 'Posted', 'success'],
        ['paid', 'Paid', 'success'],
        ['cancelled', 'Cancelled', 'danger'],
      ] as const
    ).map(([key, en, color]) => ({ key, label: { en }, color, editable: key === 'draft' }));
    return {
      workflow: { key: 'hr_payroll_run', stateField: 'status', states },
      state: this.status,
      transitions: [],
      pending: this.status === 'pending_approval' ? this.request('pending') : null,
      history: [],
    };
  }

  private request(status: 'pending' | 'approved' | 'rejected') {
    return {
      id: APPROVAL,
      entity: 'hr_payroll.payroll_run',
      entityLabel: t('Payroll run', 'বেতন প্রস্তুতি'),
      recordId: RUN_ID,
      title: 'Salary · November 2026',
      workflow: 'hr_payroll_run',
      transition: 'submit',
      transitionLabel: t('Submit for approval', 'অনুমোদনের জন্য জমা দিন'),
      fromState: 'draft',
      toState: 'approved',
      status,
      stepIndex: 0,
      steps: [
        {
          name: t('Payroll approval', 'বেতন অনুমোদন'),
          rule: 'any',
          approvers: [{ type: 'permission', value: 'hr.payroll_run.approve' }],
          escalated: false,
          slaHours: 48,
          decisions: [],
        },
      ],
      amount: this.totals().net,
      requestedBy: ME,
      requesterName: 'Payroll officer',
      requestedAt: NOW,
      dueAt: null,
      overdue: false,
      comment: null,
      canDecide: true,
      mine: false,
    };
  }

  private advice() {
    const rows = EMPLOYEES.filter((e) => !this.excluded.has(e.id)).map((e) => ({
      employeeCode: e.code,
      employeeName: e.name,
      bankName: e.bank,
      bankBranch: e.bank ? 'Motijheel' : null,
      bankAccountName: e.bank ? e.name : null,
      bankAccountNo: e.bank ? '1051100012345' : null,
      bankRoutingNo: e.bank ? '090274382' : null,
      net: m(this.slip(e).net),
      bank: e.bank,
    }));
    const strip = (r: (typeof rows)[number]) => {
      const { bank, ...rest } = r;
      void bank;
      return rest;
    };
    const banks = [...new Set(rows.filter((r) => r.bank).map((r) => r.bank!))].map((bank) => {
      const of = rows.filter((r) => r.bank === bank);
      return {
        bank,
        count: of.length,
        total: m(of.reduce((s, r) => s + Math.round(Number(r.net) * 100), 0)),
        rows: of.map(strip),
      };
    });
    const cash = rows.filter((r) => !r.bank);
    return {
      period: '2026-11',
      banks,
      cash: {
        count: cash.length,
        total: m(cash.reduce((s, r) => s + Math.round(Number(r.net) * 100), 0)),
        rows: cash.map(strip),
      },
    };
  }

  private touched() {
    if (this.computeStatus === 'done') this.needsRecompute = true;
    this.version += 1;
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    const b = (body ?? {}) as Record<string, unknown>;
    if (path === '/hr/payroll/runs' && method === 'GET')
      return json(route, 200, { runs: this.created ? [this.summary()] : [] });
    if (path === '/hr/payroll/runs' && method === 'POST') {
      this.created = true;
      return json(route, 201, { id: RUN_ID });
    }
    if (path === '/hr/payroll/prepare')
      return json(route, 200, {
        period: '2026-11',
        runType: 'salary',
        activeEmployees: 3,
        withoutSalary: [],
        attendanceEmployees: 3,
        attendanceFeature: true,
        existingRunId: this.created ? RUN_ID : null,
        recurringAdjustments: 0,
        postingDate: '2026-11-30',
        incomeYear: '2026-27',
        taxSlabsMissing: false,
      });
    if (path === '/hr/payroll/pay-accounts')
      return json(route, 200, {
        accounts: [
          {
            id: BANK_ACC,
            code: '1121',
            name: 'Dutch-Bangla Bank — salary',
            nameBn: null,
            kind: 'bank',
          },
          { id: CASH_ACC, code: '1111', name: 'Cash in hand', nameBn: 'হাতে নগদ', kind: 'cash' },
        ],
      });
    if (!this.created) return error(route, 404, 'NOT_FOUND', 'Run not found');
    const base = `/hr/payroll/runs/${RUN_ID}`;
    if (path === base && method === 'GET') return json(route, 200, this.detail());
    if (path === `${base}/compute` && method === 'POST') {
      this.computeStatus = 'running';
      this.needsRecompute = false;
      this.version += 1;
      return json(route, 202, { queued: true });
    }
    const slip = new RegExp(`^${base}/payslips/([0-9a-f-]{36})$`).exec(path);
    if (slip && method === 'GET') return json(route, 200, this.payslip(slip[1]!));
    if (path === `${base}/adjustments` && method === 'POST') {
      this.adjustments.push({
        id: `0190f5a2-0000-7000-8000-0000000f16${String(this.adjustments.length + 1).padStart(2, '0')}`,
        employeeId: b['employeeId'] as string,
        kind: b['kind'] as 'earning' | 'deduction',
        name: b['name'] as string,
        amount: Math.round(Number(b['amount']) * 100),
        reason: b['reason'] as string,
        taxable: Boolean(b['taxable']),
        recurring: Boolean(b['recurring']),
      });
      this.touched();
      return json(route, 201, { adjustments: [] });
    }
    const adj = new RegExp(`^${base}/adjustments/([0-9a-f-]{36})$`).exec(path);
    if (adj && method === 'DELETE') {
      this.adjustments = this.adjustments.filter((a) => a.id !== adj[1]);
      this.touched();
      return json(route, 200, { adjustments: [] });
    }
    if (path === `${base}/exclude` && method === 'POST') {
      if (b['excluded']) this.excluded.add(b['employeeId'] as string);
      else this.excluded.delete(b['employeeId'] as string);
      this.touched();
      return json(route, 200, { ok: true });
    }
    if (path === `${base}/posting-preview`) {
      const tot = this.totals();
      const acc = (n: number, code: string, name: string) => ({
        id: ACC(n),
        code,
        name,
        nameBn: null,
      });
      const loan = EMPLOYEES.filter((e) => !this.excluded.has(e.id) && e.loan);
      const loans = loan.reduce((s, e) => s + e.loan, 0);
      const tax = Math.round(Number(tot.tax) * 100);
      const net = Math.round(Number(tot.net) * 100);
      const debit = Math.round(Number(tot.earnings) * 100);
      return json(route, 200, {
        postingDate: '2026-11-30',
        lines: [
          {
            account: acc(1, '5201', 'Salaries and wages'),
            costCenter: 'HO · Head office',
            party: null,
            debit: m(debit),
            credit: null,
          },
          {
            account: acc(2, '2131', 'Salary payable'),
            costCenter: null,
            party: null,
            debit: null,
            credit: m(net),
          },
          {
            account: acc(3, '2122', 'Tax deducted at source payable'),
            costCenter: null,
            party: null,
            debit: null,
            credit: m(tax),
          },
          ...loan.map((e) => ({
            account: acc(4, '1134', 'Staff advances'),
            costCenter: null,
            party: e.name,
            debit: null,
            credit: m(e.loan),
          })),
        ],
        debit: m(debit),
        credit: m(net + tax + loans),
        balanced: debit === net + tax + loans,
      });
    }
    if (path === `${base}/bank-advice`) return json(route, 200, this.advice());
    if (path === `${base}/payment` && method === 'PUT') {
      this.payDate = b['payDate'] as string;
      this.payBank = (b['bankAccountId'] as string | null) ?? null;
      this.payCash = (b['cashAccountId'] as string | null) ?? null;
      this.emailPayslips = Boolean(b['emailPayslips']);
      this.version += 1;
      return json(route, 200, { version: this.version });
    }
    if (path === `/e/hr_payroll.payroll_run/${RUN_ID}/workflow`)
      return json(route, 200, this.workflow());
    if (path === `/e/hr_payroll.payroll_run/${RUN_ID}/transition` && method === 'POST') {
      const tr = b['transition'] as string;
      this.submitted.push(tr);
      const blocked = this.detail().run.blockedCount > 0;
      const go = (to: Status, outcome: 'done' | 'pending' = 'done') => {
        this.status = to;
        this.version += 1;
        return json(route, 200, {
          outcome,
          state: to,
          request: outcome === 'pending' ? this.request('pending') : null,
        });
      };
      if (tr === 'submit' && this.status === 'draft') {
        if (this.computeStatus !== 'done' || this.needsRecompute || blocked)
          return error(
            route,
            409,
            'INVALID_STATE',
            'The run must be recomputed and every payslip fine first.',
          );
        return go('pending_approval', 'pending');
      }
      if (tr === 'post' && this.status === 'approved') return go('posted');
      if (tr === 'pay' && this.status === 'posted' && this.payDate) return go('paid');
      if (tr === 'reopen' && this.status === 'approved') return go('draft');
      if (tr === 'cancel' && this.status === 'draft') return go('cancelled');
      return error(route, 409, 'INVALID_STATE', `Cannot ${tr} from ${this.status}`);
    }
    if (path === `/approvals/${APPROVAL}/approve` && method === 'POST') {
      this.status = 'approved';
      return json(route, 200, { request: this.request('approved') });
    }
    if (path === `/approvals/${APPROVAL}/reject` && method === 'POST') {
      this.status = 'draft';
      return json(route, 200, { request: this.request('rejected') });
    }
    return error(route, 404, 'NOT_FOUND', `No payroll mock for ${method} ${path}`);
  }
}
