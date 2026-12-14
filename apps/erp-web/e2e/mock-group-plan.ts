// Mock of group housing planning, funding and execution (P5b-07 … P5b-09) for browser flows:
// a draft plan version whose amounts, budget and reconciliation come from the REAL rules
// (`boqAmount`, `budgetByCategory`, `reconcileBudget`); the joint account dashboard and a
// deposit allocated with the REAL `allocateOldestFirst`; the task board with the REAL
// `fundingCheck` / `remainingOf`. erp-api's test/api/group-housing-plan.test.ts covers the
// database side (postings, exact derivation, reconciliation, concurrent funding).
import type {
  BoqCategory,
  CollectionGrid,
  FundingDashboard,
  MemberLedger,
  PlanningOverview,
  PlanVersionDetail,
  TaskBoard,
  TaskCard,
} from '@nexus/contracts';
import {
  allocateOldestFirst,
  boqAmount,
  budgetByCategory,
  fundingCheck,
  reconcileBudget,
} from '@nexus/module-group-housing';
import type { Route } from '@playwright/test';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
export const PLAN_PROJECT_ID = uuid(0x9b01);
export const PLAN_ID = uuid(0x9b02);
const BOOK = {
  id: uuid(0x9b03),
  code: 'LVT-JA',
  name: 'Lake View Tower joint account',
  closedAt: null,
};
const BANK = { id: uuid(0x9b04), code: '1111', name: 'Joint account — bank' };
const PROJECT = { id: PLAN_PROJECT_ID, code: 'LVT', name: 'Lake View Tower' };
const ROSTER = uuid(0x9b05);
export const FUNDABLE_TASK = uuid(0x9b06);
export const BLOCKED_TASK = uuid(0x9b07);
const NOW = '2026-12-07T06:00:00.000Z';

type Item = PlanVersionDetail['items'][number];
const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
const error = (route: Route, status: number, code: string, message: string, extra: object = {}) =>
  json(route, status, { error: { code, message, requestId: 'req_e2e', ...extra } });

export class MockGroupPlan {
  calls: { action: string; body: unknown }[] = [];
  private n = 0x9c00;
  private version = 3;
  private status: PlanVersionDetail['status'] = 'draft';
  private budgetTotal: string | null = '6600000.00';
  private items: Item[] = [
    {
      id: uuid(0x9b10),
      version: 1,
      category: 'piling',
      code: 'PL-01',
      description: 'Cast-in-situ piles',
      unit: 'rft',
      quantity: '4000',
      rate: '1550',
      amount: boqAmount('4000', '1550'),
      change: null,
    },
  ];
  private pcts = new Map<BoqCategory, string>([['piling', '5']]);
  private balance = '8820000.00';
  private paidThisMonth = '2940000.00';
  private tasks: TaskCard[] = [
    this.task(FUNDABLE_TASK, '4th floor slab', 'structure', '3400000.00'),
    this.task(BLOCKED_TASK, 'Generator room', 'generator', '9500000.00'),
  ];

  private nextId() {
    this.n += 1;
    return uuid(this.n);
  }

  private task(id: string, name: string, category: BoqCategory, cost: string): TaskCard {
    return {
      id,
      version: 1,
      name,
      category,
      milestone: null,
      plannedStart: '2026-12-10',
      plannedEnd: '2027-01-20',
      plannedCost: cost,
      covered: '0.00',
      spent: '0.00',
      remaining: cost,
      status: 'planned',
      fundedOn: null,
      startedOn: null,
      completedOn: null,
      short: null,
      overrun: null,
    };
  }

  private plan(): PlanVersionDetail {
    const budget = budgetByCategory(this.items, this.pcts);
    const r = reconcileBudget(this.budgetTotal, budget);
    return {
      id: PLAN_ID,
      version: this.version,
      versionNo: 1,
      status: this.status,
      project: PROJECT,
      changeReason: null,
      basedOn: null,
      budgetTotal: this.budgetTotal,
      ...r,
      items: this.items,
      budget,
      diff: null,
      submittedBy: null,
      submittedAt: null,
      approvedBy: null,
      approvedOn: null,
      reviewComment: null,
      updatedAt: NOW,
    };
  }

  private overview(): PlanningOverview {
    const open = {
      id: PLAN_ID,
      versionNo: 1,
      status: this.status,
      changeReason: null,
      budgetTotal: this.budgetTotal,
      submittedAt: null,
      approvedOn: null,
    };
    return {
      project: PROJECT,
      versions: [open],
      approved: null,
      open,
      installmentPlan: null,
      milestones: [
        {
          id: uuid(0x9b30),
          version: 1,
          name: 'Piling complete',
          nameBn: 'পাইলিং সম্পন্ন',
          plannedDate: '2027-03-31',
          reachedOn: null,
          tasks: 0,
        },
      ],
      rosterActive: 120,
    };
  }

  private collection(): CollectionGrid {
    const months = ['2026-10', '2026-11', '2026-12'];
    const states = ['paid', 'partial', 'due'] as const;
    return {
      project: PROJECT,
      year: 2026,
      months,
      method: 'equal_per_unit',
      rows: [
        {
          rosterId: ROSTER,
          memberNo: 'M-0042',
          name: 'Rahim Uddin',
          units: 1,
          cells: months.map((month, i) => ({
            month,
            expected: '35000.00',
            paid: ['35000.00', '20000.00', '0.00'][i] ?? '0.00',
            state: states[i] ?? 'future',
          })),
          expected: '105000.00',
          paid: '55000.00',
        },
      ],
      totals: months.map((month) => ({ month, expected: '4200000.00', paid: '4000000.00' })),
    };
  }

  private ledger(): MemberLedger {
    return {
      project: PROJECT,
      member: {
        rosterId: ROSTER,
        memberNo: 'M-0042',
        name: 'Rahim Uddin',
        phone: '01711000042',
        units: 1,
        status: 'active',
      },
      summary: {
        scheduled: '1260000.00',
        dueToDate: '105000.00',
        paid: '55000.00',
        overdue: '15000.00',
        advance: '0.00',
      },
      entries: [
        {
          date: '2026-10-05',
          docNo: 'RV-2026-00201',
          narration: 'Member deposit DP-2026-00201',
          debit: '0.00',
          credit: '35000.00',
          balance: '35000.00',
        },
        {
          date: '2026-11-06',
          docNo: 'RV-2026-00256',
          narration: 'Member deposit DP-2026-00256',
          debit: '0.00',
          credit: '20000.00',
          balance: '55000.00',
        },
      ],
      agrees: true,
      schedule: ['2026-10', '2026-11', '2026-12'].map((month, i) => ({
        month,
        amount: '35000.00',
        paid: ['35000.00', '20000.00', '0.00'][i] ?? '0.00',
        kind: 'plan' as const,
      })),
      deposits: [],
    };
  }

  private committed() {
    return this.tasks
      .filter((t) => t.status === 'funded' || t.status === 'in_progress')
      .reduce((a, t) => a + Number(t.remaining), 0)
      .toFixed(2);
  }

  private available() {
    return (Number(this.balance) - Number(this.committed())).toFixed(2);
  }

  private board(): TaskBoard {
    const available = this.available();
    return {
      project: PROJECT,
      book: BOOK,
      balance: this.balance,
      committed: this.committed(),
      available,
      policy: 'contingency_first',
      tasks: this.tasks.map((t) => ({
        ...t,
        short: t.status === 'planned' ? fundingCheck(available, t.remaining).short : null,
      })),
      milestones: [],
      spend: [
        {
          category: 'structure',
          boq: '21000000.00',
          budget: '22680000.00',
          contingency: '1680000.00',
          contingencyUsed: '0.00',
          planned: '3400000.00',
          actual: '0.00',
        },
      ],
    };
  }

  private dashboard(): FundingDashboard {
    return {
      project: PROJECT,
      book: BOOK,
      asOf: NOW,
      balance: this.balance,
      bank: (Number(this.balance) - 25000).toFixed(2),
      cash: '25000.00',
      committed: this.committed(),
      committedTasks: this.tasks.filter((t) => t.status === 'funded').length,
      available: this.available(),
      runway: { months: '2.5', capped: false, monthlySpend: '3400000.00' },
      month: {
        month: '2026-12',
        expected: '4200000.00',
        paid: this.paidThisMonth,
        membersPaid: 84,
        membersDue: 120,
        overdueMembers: 9,
      },
      avgMonthlyCollection: '3980000.00',
      hasPlan: true,
      chart: ['2026-10', '2026-11', '2026-12'].map((month) => ({
        month,
        expected: '4200000.00',
        paid: month === '2026-12' ? this.paidThisMonth : '4000000.00',
      })),
      reconciliation: {
        id: uuid(0x9b20),
        runAt: NOW,
        trigger: 'job',
        status: 'difference',
        checks: [
          {
            key: 'a',
            ok: true,
            expected: this.balance,
            actual: this.balance,
            difference: '0.00',
            items: [],
          },
          { key: 'b', ok: true, expected: '0.00', actual: '0.00', difference: '0.00', items: [] },
          {
            key: 'c',
            ok: false,
            expected: '35000.00',
            actual: '0.00',
            difference: '-35000.00',
            items: [
              {
                kind: 'deposit_without_voucher',
                ref: 'DP-2026-00098',
                amount: '35000.00',
                date: '2026-12-05',
              },
            ],
          },
        ],
      },
      movements: [
        {
          date: '2026-12-06',
          kind: 'deposit',
          text: 'Member deposit DP-2026-00312 · M-0042 Rahim Uddin',
          amount: '35000.00',
          voucherNo: 'RV-2026-00312',
        },
        {
          date: '2026-12-05',
          kind: 'expense',
          text: 'Task expense · Piling · bill 118',
          amount: '-1240000.00',
          voucherNo: 'JV-2026-00087',
        },
      ],
      showMemberAmounts: false,
    };
  }

  claims(path: string) {
    return (
      path.startsWith(`/group-housing/projects/${PLAN_PROJECT_ID}/`) ||
      path.startsWith('/group-housing/plan-versions/') ||
      path.startsWith('/group-housing/tasks/')
    );
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    const p = `/group-housing/projects/${PLAN_PROJECT_ID}`;
    const v = `/group-housing/plan-versions/${PLAN_ID}`;
    if (path === v && method === 'GET') return json(route, 200, { plan: this.plan() });
    if (path === v && method === 'PATCH') {
      this.calls.push({ action: 'budget', body });
      const b = body as { version: number; budgetTotal?: string | null };
      if (b.version !== this.version) return error(route, 409, 'VERSION_CONFLICT', 'Changed');
      if (b.budgetTotal !== undefined)
        this.budgetTotal = b.budgetTotal ? Number(b.budgetTotal).toFixed(2) : null;
      this.version += 1;
      return json(route, 200, { plan: this.plan() });
    }
    if (path === `${v}/items` && method === 'POST') {
      this.calls.push({ action: 'item', body });
      const b = body as Item & { id?: string };
      const amount = boqAmount(b.quantity, b.rate);
      const existing = this.items.find((i) => i.id === b.id);
      if (existing) Object.assign(existing, { ...b, amount, version: existing.version + 1 });
      else this.items.push({ ...b, id: this.nextId(), version: 1, amount, change: null });
      if (!this.pcts.has(b.category)) this.pcts.set(b.category, '0');
      return json(route, 200, { plan: this.plan() });
    }
    if (path === `${v}/submit` && method === 'POST') {
      this.calls.push({ action: 'submit', body });
      if (!this.plan().reconciled)
        return error(route, 422, 'BUSINESS_RULE', 'Budget ≠ BOQ + contingency', {
          rule: 'not_reconciled',
        });
      this.status = 'submitted';
      this.version += 1;
      return json(route, 200, { plan: this.plan() });
    }
    if (path === `${p}/funding`) return json(route, 200, this.dashboard());
    if (path === `${p}/deposits/options`)
      return json(route, 200, {
        book: BOOK,
        accounts: [BANK],
        members: [
          {
            rosterId: ROSTER,
            memberNo: 'M-0042',
            name: 'Rahim Uddin',
            phone: '01711-000111',
            units: 2,
            due: '35000.00',
          },
        ],
      });
    if (path === `${p}/deposits` && method === 'POST') {
      this.calls.push({ action: 'deposit', body });
      const b = body as { amount: string; date: string; mode: string };
      const { allocations, unallocated } = allocateOldestFirst(
        [
          { id: 'nov', month: '2026-11', open: '35000.00' },
          { id: 'dec', month: '2026-12', open: '35000.00' },
        ],
        b.amount,
      );
      this.balance = (Number(this.balance) + Number(b.amount)).toFixed(2);
      this.paidThisMonth = (Number(this.paidThisMonth) + Number(b.amount)).toFixed(2);
      return json(route, 201, {
        deposit: {
          id: this.nextId(),
          docNo: 'DP-2026-00313',
          date: b.date,
          amount: Number(b.amount).toFixed(2),
          mode: b.mode,
          member: { rosterId: ROSTER, memberNo: 'M-0042', name: 'Rahim Uddin' },
          status: 'received',
          voucher: { id: this.nextId(), docNo: 'RV-2026-00313' },
          allocations: allocations.map((a) => ({ month: a.month, amount: a.amount })),
          unallocated,
          cancelReason: null,
        },
      });
    }
    if (path === `${p}/planning`) return json(route, 200, this.overview());
    if (path === `${p}/collection`) return json(route, 200, this.collection());
    if (path === `${p}/ledger/${ROSTER}`) return json(route, 200, this.ledger());
    if (path === `${p}/board`) return json(route, 200, this.board());
    const task = /^\/group-housing\/tasks\/([0-9a-f-]{36})(\/[a-z]+)?$/.exec(path);
    if (task) {
      const t = this.tasks.find((x) => x.id === task[1]);
      if (!t) return error(route, 404, 'NOT_FOUND', 'Task not found');
      if (task[2] === '/fund') {
        this.calls.push({ action: 'fund', body });
        const check = fundingCheck(this.available(), t.remaining);
        if (!check.ok)
          return error(
            route,
            422,
            'BUSINESS_RULE',
            `Available is ${this.available()} — not enough (short ${check.short}). Nothing was changed.`,
            { rule: 'not_enough_funds' },
          );
        const available = this.available();
        Object.assign(t, { status: 'funded', fundedOn: '2026-12-07', version: t.version + 1 });
        return json(route, 200, {
          detail: this.detail(t),
          check: { remaining: t.remaining, available, after: check.after },
        });
      }
      if (!task[2] && method === 'GET') return json(route, 200, this.detail(t));
      return error(route, 404, 'NOT_FOUND', `No mock for ${method} ${path}`);
    }
    return null;
  }

  private detail(t: TaskCard) {
    return {
      task: { ...t, short: null },
      expenses: [],
      checks:
        t.status === 'funded'
          ? [{ checkedAt: NOW, remaining: t.remaining, available: '8820000.00', ok: true }]
          : [],
      covers: [],
      policy: 'contingency_first',
      contingencyLeft: '1680000.00',
      accounts: [BANK],
    };
  }
}
