import { describe, expect, it } from 'vitest';

import {
  EmployeeHistoryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueRequestSchema,
  LeaveAdjustRequestSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysRequestSchema,
  YearSchema,
} from '../../src/hr.js';

const ID = '0195f2a0-0000-7000-8000-000000000001';

describe('hr contracts', () => {
  it('coerces a year from the query string and bounds it', () => {
    expect(YearSchema.parse('2026')).toBe(2026);
    expect(YearSchema.safeParse('1999').success).toBe(false);
    expect(YearSchema.safeParse('20x6').success).toBe(false);
  });

  it('adjusts by whole or half days with a reason', () => {
    const base = { employeeId: ID, leaveTypeId: ID, year: 2026, reason: 'Opening balance' };
    expect(LeaveAdjustRequestSchema.safeParse({ ...base, days: '2' }).success).toBe(true);
    expect(LeaveAdjustRequestSchema.safeParse({ ...base, days: '-0.5' }).success).toBe(true);
    expect(LeaveAdjustRequestSchema.safeParse({ ...base, days: '1.25' }).success).toBe(false);
    expect(LeaveAdjustRequestSchema.safeParse({ ...base, days: '1', reason: ' ' }).success).toBe(
      false,
    );
  });

  it('accrues this year when no year is given', () => {
    expect(LeaveAccrueRequestSchema.parse({})).toEqual({});
    expect(LoadHolidaysRequestSchema.parse({ year: '2027' })).toEqual({ year: 2027 });
  });

  it('describes a service record', () => {
    const ok = EmployeeHistoryResponseSchema.safeParse({
      employee: { id: ID, code: 'EMP-00001', name: 'Rahim', status: 'active' },
      entries: [
        {
          id: null,
          docNo: null,
          type: 'joined',
          status: 'approved',
          effectiveDate: '2024-01-01',
          reason: null,
          changes: [{ field: 'designation', from: null, to: 'Engineer' }],
        },
        {
          id: ID,
          docNo: 'HRE-2026-00001',
          type: 'increment',
          status: 'pending_approval',
          effectiveDate: '2026-07-01',
          reason: 'Yearly',
          changes: [{ field: 'gross', from: '50000.00', to: '55000.00' }],
        },
      ],
    });
    expect(ok.success).toBe(true);
    const bad = EmployeeHistoryResponseSchema.safeParse({
      employee: { id: ID, code: 'E', name: 'R', status: 'active' },
      entries: [{ id: null, docNo: null, type: 'retired', status: 'x', effectiveDate: 'x' }],
    });
    expect(bad.success).toBe(false);
  });

  it('describes balances and holidays', () => {
    const d = '1.5';
    expect(
      LeaveBalancesResponseSchema.safeParse({
        employee: { id: ID, code: 'EMP-00001', name: 'Rahim' },
        year: 2026,
        items: [
          {
            leaveTypeId: ID,
            code: 'CL',
            name: 'Casual leave',
            nameBn: null,
            paid: true,
            allowNegative: false,
            carried: '0.0',
            accrued: '10.0',
            adjusted: d,
            used: d,
            pending: '0.0',
            available: '10.0',
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      HolidaysResponseSchema.safeParse({
        year: 2026,
        items: [
          {
            id: ID,
            date: '2026-12-16',
            name: 'Victory Day',
            nameBn: null,
            kind: 'national',
            note: null,
          },
        ],
      }).success,
    ).toBe(true);
    expect(
      HolidaysResponseSchema.safeParse({
        year: 2026,
        items: [{ id: ID, date: '2026-12-16', name: 'X', nameBn: null, kind: 'lunar', note: null }],
      }).success,
    ).toBe(false);
  });
});
