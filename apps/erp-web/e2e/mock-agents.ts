// Mock of the agents & commissions (P5-13) and construction (P5-14) API for browser flows: one
// commission with an earned and a pending stage; a project with two towers whose roof-casting
// milestone is reached when both towers record 100% (the REAL `milestoneReached` and
// `latestProgress` rules of @nexus/module-real-estate decide); the budget by cost head.
// erp-api's test/api/agents-construction.test.ts covers the database side.
import type { CommissionDetail, ConstructionOverview, WorkPackage } from '@nexus/contracts';
import { Decimal, todayIn, WORK_PACKAGES } from '@nexus/contracts';
import { latestProgress, milestoneReached, type ProgressEntry } from '@nexus/module-real-estate';
import type { Route } from '@playwright/test';

import { ACCOUNTS } from './mock-accounting';
import { PROJECT_ID } from './mock-real-estate';

const uuid = (n: number) => `0190f5a2-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
let seq = 0x50000;
const nextId = () => uuid((seq += 1));
const TODAY = todayIn('Asia/Dhaka');
export const COMMISSION_ID = uuid(0xa001);
const TOWER_A = uuid(0xa011);
const TOWER_B = uuid(0xa012);

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

function commission(): CommissionDetail {
  return {
    id: COMMISSION_ID,
    version: 2,
    status: 'active',
    agent: { id: uuid(0xa002), name: 'Prime Agents' },
    booking: { id: uuid(0xa003), docNo: 'BK-2026-27-00007' },
    sale: null,
    unitCode: 'A-3',
    projectName: 'Lake View Residence',
    ruleName: 'Agents 2%',
    basis: 'percent',
    value: '2',
    baseAmount: '10000000.00',
    total: '200000.00',
    earned: '100000.00',
    paid: '0.00',
    collectedPercent: '20.00',
    lines: [
      {
        id: uuid(0xa004),
        seq: 1,
        trigger: 'booking_confirmed',
        thresholdPercent: null,
        sharePercent: '50',
        amount: '100000.00',
        status: 'earned',
        earnedOn: TODAY,
        paidOn: null,
        accrualDocNo: 'JV-2026-27-00031',
        payoutDocNo: null,
      },
      {
        id: uuid(0xa005),
        seq: 2,
        trigger: 'collection_percent',
        thresholdPercent: '30',
        sharePercent: '50',
        amount: '100000.00',
        status: 'pending',
        earnedOn: null,
        paidOn: null,
        accrualDocNo: null,
        payoutDocNo: null,
      },
    ],
  };
}

interface BudgetLine {
  costHead: string;
  accountId: string;
  amount: string;
}

interface Progress extends ProgressEntry {
  id: string;
  note: string | null;
}
let order = 0;

export class MockAgents {
  commission = commission();
  /** POST bodies of commission payouts. */
  readonly payouts: Record<string, unknown>[] = [];
  private progress: Progress[] = [
    {
      id: nextId(),
      buildingId: null,
      workPackage: 'piling',
      percent: '100',
      progressDate: '2026-03-01',
      order: (order += 1),
      note: null,
    },
  ];
  private reachedOn: string | null = null;
  private budget: BudgetLine[] = [];

  claims(path: string) {
    return (
      path.startsWith('/real-estate/commissions/') ||
      /^\/real-estate\/projects\/[^/]+\/(construction|progress|budget)$/.test(path)
    );
  }

  private overview(): ConstructionOverview {
    const buildings = [
      { id: TOWER_A, code: 'A', name: 'Tower A' },
      { id: TOWER_B, code: 'B', name: 'Tower B' },
    ];
    const packages = WORK_PACKAGES.filter((w) =>
      this.progress.some((p) => p.workPackage === w),
    ).map((w) => {
      const latest = latestProgress(
        this.progress,
        w,
        buildings.map((b) => b.id),
      );
      const byBuilding: Record<string, string> = {};
      let sum = new Decimal(0);
      for (const b of buildings) {
        const v = latest.get(b.id) ?? '0';
        byBuilding[b.id] = new Decimal(v).toFixed(2);
        sum = sum.plus(v);
      }
      return { workPackage: w, byBuilding, average: sum.div(buildings.length).toFixed(2) };
    });
    const overall = packages.length
      ? packages
          .reduce((s, p) => s.plus(p.average), new Decimal(0))
          .div(packages.length)
          .toFixed(2)
      : '0.00';
    const lines = this.budget.map((l) => {
      const a = ACCOUNTS.find((x) => x.id === l.accountId)!;
      const actual = new Decimal(l.costHead === 'civil' ? '1250000' : '0');
      return {
        costHead: l.costHead as ConstructionOverview['budget']['lines'][number]['costHead'],
        accountId: a.id,
        accountCode: a.code,
        accountName: a.name,
        budget: new Decimal(l.amount).toFixed(2),
        actual: actual.toFixed(2),
        variance: new Decimal(l.amount).minus(actual).toFixed(2),
        note: null,
      };
    });
    const total = (k: 'budget' | 'actual' | 'variance') =>
      lines.reduce((s, l) => s.plus(l[k]), new Decimal(0)).toFixed(2);
    return {
      project: { id: PROJECT_ID, code: 'LV', name: 'Lake View Residence' },
      buildings,
      packages,
      overall,
      milestones: [
        {
          id: uuid(0xa021),
          key: 'roof_casting',
          name: 'Roof casting',
          expectedOn: '2027-01-31',
          reachedOn: this.reachedOn,
          workPackage: 'roof_casting',
          triggerPercent: '100',
          buildingCode: null,
        },
      ],
      recent: [...this.progress]
        .reverse()
        .slice(0, 10)
        .map((p) => ({
          id: p.id,
          date: p.progressDate,
          buildingCode: buildings.find((b) => b.id === p.buildingId)?.code ?? null,
          workPackage: p.workPackage as WorkPackage,
          percent: new Decimal(p.percent).toFixed(2),
          note: p.note,
          byName: 'Site Engineer',
        })),
      budget: {
        lines,
        totals: { budget: total('budget'), actual: total('actual'), variance: total('variance') },
      },
    };
  }

  handle(route: Route, method: string, path: string, body: unknown) {
    if (method === 'GET' && path === `/real-estate/commissions/${COMMISSION_ID}`)
      return json(route, 200, this.commission);
    const pay = /^\/real-estate\/commissions\/[^/]+\/lines\/([^/]+)\/pay$/.exec(path);
    if (method === 'POST' && pay) {
      const b = body as Record<string, unknown>;
      this.payouts.push(b);
      const line = this.commission.lines.find((l) => l.id === pay[1])!;
      line.status = 'paid';
      line.paidOn = b['date'] as string;
      line.payoutDocNo = 'PV-2026-27-00012';
      this.commission = {
        ...this.commission,
        version: this.commission.version + 1,
        paid: new Decimal(this.commission.paid).plus(line.amount).toFixed(2),
      };
      return json(route, 200, this.commission);
    }
    if (method === 'GET' && path.endsWith('/construction'))
      return json(route, 200, this.overview());
    if (method === 'POST' && path.endsWith('/progress')) {
      const b = body as {
        buildingId?: string | null;
        workPackage: string;
        percent: string;
        date: string;
        note?: string | null;
      };
      this.progress.push({
        id: nextId(),
        buildingId: b.buildingId ?? null,
        workPackage: b.workPackage,
        percent: b.percent,
        progressDate: b.date,
        order: (order += 1),
        note: b.note ?? null,
      });
      const reached: { key: string; name: string; dated: number }[] = [];
      if (
        !this.reachedOn &&
        b.workPackage === 'roof_casting' &&
        milestoneReached(
          { workPackage: 'roof_casting', triggerPercent: '100', buildingId: null },
          this.progress,
          [TOWER_A, TOWER_B],
        )
      ) {
        this.reachedOn = b.date;
        reached.push({ key: 'roof_casting', name: 'Roof casting', dated: 3 });
      }
      return json(route, 201, { overview: this.overview(), reached });
    }
    if (method === 'PUT' && path.endsWith('/budget')) {
      this.budget = (body as { lines: BudgetLine[] }).lines;
      return json(route, 200, this.overview());
    }
    return json(route, 404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
  }
}
