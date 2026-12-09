import { describe, expect, it } from 'vitest';

import {
  AttendanceImportRequestSchema,
  AttendanceMonthResponseSchema,
  AttendanceSummaryQuerySchema,
  EmployeeHistoryResponseSchema,
  EmployeeSalaryResponseSchema,
  HolidaysResponseSchema,
  LeaveAccrueRequestSchema,
  LeaveAdjustRequestSchema,
  LeaveBalancesResponseSchema,
  LoadHolidaysRequestSchema,
  MonthSchema,
  SalaryPreviewRequestSchema,
  SalaryPreviewResponseSchema,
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

  it('an attendance import maps a daily sheet or a punch log', () => {
    const daily = AttendanceImportRequestSchema.parse({
      fileId: ID,
      mapping: { employee: 'ID', date: 'Date', in: 'In' },
    });
    expect(daily.markAbsent).toBe(true);
    expect(
      AttendanceImportRequestSchema.safeParse({
        fileId: ID,
        mapping: { employee: 'ID', punch: 'Time' },
        from: '2026-11-01',
        to: '2026-11-30',
        markAbsent: false,
      }).success,
    ).toBe(true);
    // Neither a punch column nor date + in.
    expect(
      AttendanceImportRequestSchema.safeParse({
        fileId: ID,
        mapping: { employee: 'ID', date: 'D' },
      }).success,
    ).toBe(false);
    expect(
      AttendanceImportRequestSchema.safeParse({
        fileId: ID,
        mapping: { employee: 'ID', punch: 'T' },
        from: '2026-11-30',
        to: '2026-11-01',
      }).success,
    ).toBe(false);
    expect(
      AttendanceSummaryQuerySchema.safeParse({ employeeId: ID, from: '2026-11-01', to: 'x' })
        .success,
    ).toBe(false);
    expect(MonthSchema.safeParse('2026-13').success).toBe(false);
  });

  it('describes a month of attendance', () => {
    const summary = {
      days: 1,
      present: 1,
      late: 0,
      halfDay: 0,
      absent: 0,
      leave: 0,
      holiday: 0,
      weeklyOff: 0,
      lateAbsentDays: 0,
      absentDays: '0.0',
      payableDays: '1.0',
      overtimeMinutes: 30,
      overtimeHours: '0.50',
    };
    const day = {
      date: '2026-11-01',
      status: 'present',
      inTime: '09:00',
      outTime: '18:30',
      workedMinutes: 570,
      lateMinutes: 0,
      earlyMinutes: 0,
      overtimeMinutes: 30,
      incomplete: false,
      adjusted: false,
      source: 'import',
    };
    const month = {
      employee: { id: ID, code: 'E-1', name: 'Karim' },
      month: '2026-11',
      from: '2026-11-01',
      to: '2026-11-30',
      days: [day],
      summary,
    };
    expect(AttendanceMonthResponseSchema.safeParse(month).success).toBe(true);
    expect(
      AttendanceMonthResponseSchema.safeParse({ ...month, days: [{ ...day, status: 'sick' }] })
        .success,
    ).toBe(false);
  });

  it('a salary preview needs a positive gross', () => {
    expect(SalaryPreviewRequestSchema.parse({ structureId: ID, gross: '30000' }).pfMember).toBe(
      false,
    );
    for (const gross of ['0', '-5', '12.345', 'abc'])
      expect(SalaryPreviewRequestSchema.safeParse({ structureId: ID, gross }).success).toBe(false);
    const line = {
      code: 'BASIC',
      name: 'Basic',
      nameBn: null,
      kind: 'earning',
      role: 'basic',
      calc: 'pct_gross',
      amount: '18000.00',
    };
    expect(
      SalaryPreviewResponseSchema.safeParse({
        lines: [{ ...line, inGross: true }],
        earnings: '18000.00',
        deductions: '0.00',
        net: '18000.00',
        grossEarnings: '18000.00',
      }).success,
    ).toBe(true);
    expect(
      EmployeeSalaryResponseSchema.safeParse({
        employee: { id: ID, code: 'E-1', name: 'Karim', pfMember: true },
        current: {
          id: ID,
          docNo: 'SAL-1',
          effectiveFrom: '2026-01-01',
          gross: '18000.00',
          earnings: '18000.00',
          deductions: '0.00',
          net: '18000.00',
          lines: [line],
        },
        history: [
          {
            id: ID,
            docNo: 'SAL-1',
            effectiveFrom: '2026-01-01',
            gross: '18000.00',
            net: '18000.00',
            structure: 'Standard',
            status: 'approved',
            source: 'manual',
            current: true,
          },
        ],
      }).success,
    ).toBe(true);
  });
});
