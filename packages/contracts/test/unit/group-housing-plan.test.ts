// Group housing planning, funding and execution contracts (P5b-07 … P5b-09).
import { describe, expect, it } from 'vitest';

import {
  AddExpenseRequestSchema,
  CreatePlanVersionRequestSchema,
  DeriveInstallmentsRequestSchema,
  MonthString,
  RecordDepositRequestSchema,
  RequestOverrunCoverSchema,
  SaveBoqItemRequestSchema,
  SaveBudgetRequestSchema,
  SaveMilestoneRequestSchema,
  SaveTaskRequestSchema,
} from '../../src/index.js';

const ID = '0190f5a2-0000-7000-8000-000000000001';

describe('planning contracts', () => {
  it('BOQ lines: quantity up to 4 decimals, rate up to 2, never negative', () => {
    const line = {
      category: 'structure',
      code: 'ST-01',
      description: 'RCC',
      unit: 'cum',
      quantity: '412.5',
      rate: '9800',
    };
    expect(SaveBoqItemRequestSchema.safeParse(line).success).toBe(true);
    expect(SaveBoqItemRequestSchema.safeParse({ ...line, quantity: '-1' }).success).toBe(false);
    expect(SaveBoqItemRequestSchema.safeParse({ ...line, rate: '-5' }).success).toBe(false);
    expect(SaveBoqItemRequestSchema.safeParse({ ...line, category: 'roof' }).success).toBe(false);
    expect(SaveBoqItemRequestSchema.safeParse({ ...line, code: '' }).success).toBe(false);
  });

  it('contingency is 0–50% with up to 2 decimals', () => {
    const ok = (pct: string) =>
      SaveBudgetRequestSchema.safeParse({
        version: 1,
        lines: [{ category: 'piling', contingencyPct: pct }],
      }).success;
    expect(ok('7.5')).toBe(true);
    expect(ok('50')).toBe(true);
    expect(ok('50.01')).toBe(false);
    expect(ok('5.123')).toBe(false);
  });

  it('a new version copies the approved one by default', () => {
    expect(CreatePlanVersionRequestSchema.parse({}).copyApproved).toBe(true);
  });

  it('derivation needs a YYYY-MM start and 1–240 months', () => {
    expect(MonthString.safeParse('2026-13').success).toBe(false);
    const d = DeriveInstallmentsRequestSchema.parse({
      startMonth: '2026-12',
      tenureMonths: 36,
      method: 'equal_per_unit',
    });
    expect(d.rounding).toBe('nearest_100');
    expect(
      DeriveInstallmentsRequestSchema.safeParse({
        startMonth: '2026-12',
        tenureMonths: 0,
        method: 'custom',
      }).success,
    ).toBe(false);
  });

  it('milestones need a name and a date', () => {
    expect(
      SaveMilestoneRequestSchema.safeParse({ name: 'Roof', plannedDate: '2027-03-01' }).success,
    ).toBe(true);
    expect(
      SaveMilestoneRequestSchema.safeParse({ name: '', plannedDate: '2027-03-01' }).success,
    ).toBe(false);
  });
});

describe('funding and execution contracts', () => {
  it('a cheque or pay order deposit needs its number', () => {
    const base = { rosterId: ID, date: '2026-12-07', amount: '35000', accountId: ID };
    expect(RecordDepositRequestSchema.safeParse({ ...base, mode: 'cash' }).success).toBe(true);
    const r = RecordDepositRequestSchema.safeParse({ ...base, mode: 'cheque' });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.path).toEqual(['chequeNo']);
    expect(
      RecordDepositRequestSchema.safeParse({ ...base, mode: 'pay_order', chequeNo: 'PO-1' })
        .success,
    ).toBe(true);
  });

  it('a task ends on or after its start; its cost is never negative', () => {
    const task = {
      name: 'Slab',
      category: 'structure',
      plannedStart: '2027-01-01',
      plannedEnd: '2027-01-31',
      plannedCost: '3400000',
    };
    expect(SaveTaskRequestSchema.safeParse(task).success).toBe(true);
    const back = SaveTaskRequestSchema.safeParse({ ...task, plannedEnd: '2026-12-31' });
    expect(back.error?.issues[0]?.path).toEqual(['plannedEnd']);
    expect(SaveTaskRequestSchema.safeParse({ ...task, plannedCost: '-1' }).success).toBe(false);
  });

  it('expenses and cover requests take money strings and a reason', () => {
    expect(
      AddExpenseRequestSchema.safeParse({
        date: '2026-12-07',
        amount: '1000.50',
        description: 'Rod',
        accountId: ID,
      }).success,
    ).toBe(true);
    expect(RequestOverrunCoverSchema.safeParse({ amount: '50000', reason: '' }).success).toBe(
      false,
    );
  });
});
