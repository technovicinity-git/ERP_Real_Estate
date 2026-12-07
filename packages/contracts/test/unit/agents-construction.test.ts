import { describe, expect, it } from 'vitest';

import {
  AddProgressRequestSchema,
  AddProgressResponseSchema,
  COMMISSION_TRIGGERS,
  CommissionDetailSchema,
  COST_HEADS,
  PayCommissionRequestSchema,
  SetBudgetRequestSchema,
  WORK_PACKAGES,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('commission contracts (P5-13)', () => {
  it('a commission with its stages parses', () => {
    const c = CommissionDetailSchema.parse({
      id: ID,
      version: 3,
      status: 'active',
      agent: { id: ID, name: 'Prime Agents' },
      booking: { id: ID, docNo: 'BK-2026-00001' },
      sale: null,
      unitCode: 'A-1',
      projectName: 'City View',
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
          id: ID,
          seq: 1,
          trigger: 'booking_confirmed',
          thresholdPercent: null,
          sharePercent: '50',
          amount: '100000.00',
          status: 'earned',
          earnedOn: '2026-12-07',
          paidOn: null,
          accrualDocNo: 'JV-2026-00010',
          payoutDocNo: null,
        },
        {
          id: ID,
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
    });
    expect(c.lines).toHaveLength(2);
    expect(COMMISSION_TRIGGERS).toContain('sale_made');
  });

  it('paying a stage needs a date, an account and the version', () => {
    expect(
      PayCommissionRequestSchema.safeParse({ date: '2026-12-07', accountId: ID, version: 1 })
        .success,
    ).toBe(true);
    expect(PayCommissionRequestSchema.safeParse({ date: '2026-12-07', version: 1 }).success).toBe(
      false,
    );
  });
});

describe('construction contracts (P5-14)', () => {
  it('progress is a work package at most 100% on a date', () => {
    expect(
      AddProgressRequestSchema.safeParse({
        workPackage: 'roof_casting',
        percent: '100',
        date: '2026-12-07',
      }).success,
    ).toBe(true);
    expect(
      AddProgressRequestSchema.safeParse({
        workPackage: 'lift',
        percent: '120',
        date: '2026-12-07',
      }).success,
    ).toBe(false);
    expect(
      AddProgressRequestSchema.safeParse({ workPackage: 'roof', percent: '10', date: '2026-12-07' })
        .success,
    ).toBe(false);
    expect(WORK_PACKAGES).toHaveLength(11);
  });

  it('a budget has at most one line per cost head', () => {
    expect(
      SetBudgetRequestSchema.safeParse({
        lines: [{ costHead: 'civil', accountId: ID, amount: '50000000' }],
      }).success,
    ).toBe(true);
    expect(
      SetBudgetRequestSchema.safeParse({
        lines: [...COST_HEADS, 'civil'].map((costHead) => ({
          costHead,
          accountId: ID,
          amount: '1',
        })),
      }).success,
    ).toBe(false);
  });

  it('the overview with a reached milestone parses', () => {
    const out = AddProgressResponseSchema.parse({
      overview: {
        project: { id: ID, code: 'CV', name: 'City View' },
        buildings: [{ id: ID, code: 'A', name: 'Tower A' }],
        packages: [
          { workPackage: 'roof_casting', byBuilding: { [ID]: '100.00' }, average: '100.00' },
        ],
        overall: '100.00',
        milestones: [
          {
            id: ID,
            key: 'roof_casting',
            name: 'Roof casting',
            expectedOn: null,
            reachedOn: '2026-12-06',
            workPackage: 'roof_casting',
            triggerPercent: '100',
            buildingCode: null,
          },
        ],
        recent: [
          {
            id: ID,
            date: '2026-12-06',
            buildingCode: 'A',
            workPackage: 'roof_casting',
            percent: '100.00',
            note: null,
            byName: 'Engineer',
          },
        ],
        budget: {
          lines: [
            {
              costHead: 'civil',
              accountId: ID,
              accountCode: '5104',
              accountName: 'Civil works',
              budget: '50000000.00',
              actual: '1250000.00',
              variance: '48750000.00',
              note: null,
            },
          ],
          totals: { budget: '50000000.00', actual: '1250000.00', variance: '48750000.00' },
        },
      },
      reached: [{ key: 'roof_casting', name: 'Roof casting', dated: 3 }],
    });
    expect(out.reached[0]!.dated).toBe(3);
  });
});
