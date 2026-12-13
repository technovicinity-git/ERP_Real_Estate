import { describe, expect, it } from 'vitest';

import {
  dayResult,
  fromMinutes,
  parseDate,
  parseDateTime,
  parseTime,
  suggestAttendanceMapping,
  summarize,
  toMinutes,
} from '../src/attendance-rules.js';
import {
  bdStandardComponents,
  checkStructure,
  computeSalary,
  SalaryError,
  type SalaryLineTerms,
} from '../src/salary-rules.js';

const terms = { halfDayMinutes: 240, overtimeMinMinutes: 30 };
const day = { start: '09:00', end: '18:00', graceMinutes: 10 };
const plain = { shift: day, offDay: false, holiday: false, onLeave: false, terms };

describe('reading device exports', () => {
  it('times in the usual forms', () => {
    expect(parseTime('9:05')).toBe('09:05');
    expect(parseTime('09:05:59')).toBe('09:05');
    expect(parseTime('9:05 PM')).toBe('21:05');
    expect(parseTime('12:10 am')).toBe('00:10');
    expect(parseTime('12:10 p.m.')).toBe('12:10');
    expect(parseTime('0905')).toBe('09:05');
    expect(parseTime('0.375')).toBe('09:00');
    expect(parseTime('')).toBeNull();
    expect(parseTime('25:00')).toBeNull();
    expect(parseTime('13:00 PM')).toBeNull();
    expect(parseTime('nine')).toBeNull();
    expect(fromMinutes(toMinutes('23:59') + 2)).toBe('00:01');
  });

  it('dates day first, ISO or Excel serials', () => {
    expect(parseDate('2026-12-09')).toBe('2026-12-09');
    expect(parseDate('2026/12/9')).toBe('2026-12-09');
    expect(parseDate('09/12/2026')).toBe('2026-12-09');
    expect(parseDate('9.12.2026')).toBe('2026-12-09');
    expect(parseDate('46365')).toBe('2026-12-09');
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('1999-01-01')).toBeNull();
    expect(parseDate('yesterday')).toBeNull();
  });

  it('a punch as date and time', () => {
    expect(parseDateTime('2026-12-09 09:05')).toEqual({ date: '2026-12-09', time: '09:05' });
    expect(parseDateTime('09/12/2026 6:01 PM')).toEqual({ date: '2026-12-09', time: '18:01' });
    expect(parseDateTime('2026-12-09T09:05:00')).toEqual({ date: '2026-12-09', time: '09:05' });
    expect(parseDateTime('46365.375')).toEqual({ date: '2026-12-09', time: '09:00' });
    expect(parseDateTime('2026-12-09')).toBeNull();
    expect(parseDateTime('2026-12-09 noon')).toBeNull();
  });
});

describe('suggesting the columns', () => {
  it('a daily sheet and a punch log', () => {
    expect(
      suggestAttendanceMapping(['Emp ID', 'Date', 'Check In', 'Check Out', 'Remarks']),
    ).toEqual({
      employee: 'Emp ID',
      date: 'Date',
      in: 'Check In',
      out: 'Check Out',
    });
    expect(suggestAttendanceMapping(['Card No', 'Punch Time', 'Device'])).toEqual({
      employee: 'Card No',
      punch: 'Punch Time',
    });
    expect(suggestAttendanceMapping(['A', 'B'])).toEqual({});
  });
});

describe('a day by rule', () => {
  it('present, late after the grace, overtime past the end, leaving early', () => {
    expect(dayResult({ ...plain, punches: { in: '09:10', out: '18:00' } })).toMatchObject({
      status: 'present',
      lateMinutes: 0,
      workedMinutes: 530,
    });
    expect(dayResult({ ...plain, punches: { in: '09:11', out: '18:45' } })).toMatchObject({
      status: 'late',
      lateMinutes: 11,
      overtimeMinutes: 45,
    });
    // Under the overtime minimum: none.
    expect(dayResult({ ...plain, punches: { in: '09:00', out: '18:20' } }).overtimeMinutes).toBe(0);
    expect(dayResult({ ...plain, punches: { in: '09:00', out: '17:00' } })).toMatchObject({
      status: 'present',
      earlyMinutes: 60,
    });
  });

  it('half day under the minimum; one punch is incomplete', () => {
    expect(dayResult({ ...plain, punches: { in: '09:00', out: '12:59' } }).status).toBe('half_day');
    expect(dayResult({ ...plain, punches: { in: '09:30', out: null } })).toMatchObject({
      status: 'late',
      incomplete: true,
      workedMinutes: null,
    });
  });

  it('no punch: absent, weekly off or holiday; leave wins', () => {
    expect(dayResult({ ...plain, punches: null }).status).toBe('absent');
    expect(dayResult({ ...plain, punches: null, offDay: true }).status).toBe('weekly_off');
    expect(dayResult({ ...plain, punches: null, holiday: true, offDay: true }).status).toBe(
      'holiday',
    );
    expect(
      dayResult({ ...plain, punches: { in: '09:00', out: '18:00' }, onLeave: true }).status,
    ).toBe('leave');
  });

  it('work on a day off is all overtime', () => {
    expect(
      dayResult({ ...plain, punches: { in: '10:00', out: '13:00' }, holiday: true }),
    ).toMatchObject({ status: 'present', overtimeMinutes: 180 });
    expect(
      dayResult({ ...plain, punches: { in: '10:00', out: '10:20' }, offDay: true }).overtimeMinutes,
    ).toBe(0);
  });

  it('a night shift crossing midnight', () => {
    const night = { start: '22:00', end: '06:00', graceMinutes: 10 };
    expect(
      dayResult({ ...plain, shift: night, punches: { in: '22:05', out: '06:40' } }),
    ).toMatchObject({ status: 'present', workedMinutes: 515, overtimeMinutes: 40 });
    expect(
      dayResult({ ...plain, shift: night, punches: { in: '00:30', out: '06:00' } }),
    ).toMatchObject({ status: 'late', lateMinutes: 150 });
  });

  it('without a shift: present when punched, no late or overtime', () => {
    expect(
      dayResult({ ...plain, shift: null, punches: { in: '11:00', out: '19:00' } }),
    ).toMatchObject({ status: 'present', lateMinutes: 0, overtimeMinutes: 0 });
  });
});

describe('the month for payroll', () => {
  const d = (status: string, overtimeMinutes = 0) => ({
    status,
    overtimeMinutes,
    workedMinutes: null,
  });
  it('late days count as absence; half days as half', () => {
    const s = summarize(
      [
        d('present', 90),
        d('late'),
        d('late'),
        d('late'),
        d('late', 45),
        d('half_day'),
        d('absent'),
        d('leave'),
        d('holiday'),
        d('weekly_off'),
      ],
      3,
    );
    expect(s).toMatchObject({
      days: 10,
      present: 1,
      late: 4,
      halfDay: 1,
      absent: 1,
      leave: 1,
      holiday: 1,
      weeklyOff: 1,
      lateAbsentDays: 1,
      absentDays: '2.5',
      payableDays: '7.5',
      overtimeMinutes: 135,
      overtimeHours: '2.25',
    });
    expect(summarize([d('late'), d('late'), d('late')], 0).lateAbsentDays).toBe(0);
    expect(summarize([], 3)).toMatchObject({ days: 0, payableDays: '0.0' });
  });
});

const standard = (basicPercent = 60): SalaryLineTerms[] =>
  bdStandardComponents(basicPercent).map((c) => ({ ...c, componentId: c.code }));

describe('salary structures', () => {
  it('the standard structure is valid', () => {
    expect(checkStructure(standard())).toEqual([]);
  });

  it('exactly one basic, one remainder, no duplicates, sane percentages and formulas', () => {
    const lines = standard();
    expect(checkStructure(lines.filter((l) => l.role !== 'basic'))[0]?.code).toBe('basic_missing');
    expect(checkStructure([...lines, { ...lines[0]!, code: 'BASIC2' }])[0]?.code).toBe('one_basic');
    expect(checkStructure([...lines, lines[1]!]).map((p) => p.code)).toContain(
      'duplicate_component',
    );
    const basicFixedPct = lines.map((l) =>
      l.role === 'basic' ? { ...l, calc: 'pct_basic' as const } : l,
    );
    expect(checkStructure(basicFixedPct)[0]?.code).toBe('basic_calc');
    const twoRest = lines.map((l) =>
      l.code === 'MEDICAL' ? { ...l, calc: 'remainder' as const } : l,
    );
    expect(checkStructure(twoRest)[0]?.code).toBe('one_remainder');
    const restDeduction = lines.map((l) =>
      l.calc === 'remainder' ? { ...l, kind: 'deduction' as const } : l,
    );
    expect(checkStructure(restDeduction)[0]?.code).toBe('remainder_kind');
    const pct = lines.map((l) => (l.code === 'MEDICAL' ? { ...l, value: '120' } : l));
    expect(checkStructure(pct)[0]?.code).toBe('percent_range');
    const bad = lines.map((l) => (l.code === 'OVERTIME' ? { ...l, formula: { nope: [1] } } : l));
    expect(checkStructure(bad)[0]?.code).toBe('invalid_formula');
    const unknown = lines.map((l) =>
      l.code === 'OVERTIME' ? { ...l, formula: { '*': [{ var: 'bonus' }, 2] } } : l,
    );
    expect(checkStructure(unknown)[0]).toMatchObject({ code: 'unknown_variable' });
    // Basic can't read itself; a later component may read an earlier one.
    const selfBasic = lines.map((l) =>
      l.role === 'basic'
        ? { ...l, calc: 'formula' as const, formula: { '*': [{ var: 'basic' }, 1] } }
        : l,
    );
    expect(checkStructure(selfBasic)[0]?.code).toBe('unknown_variable');
    const readsEarlier = lines.map((l) =>
      l.code === 'MEDICAL'
        ? { ...l, calc: 'formula' as const, formula: { '*': [{ var: 'house_rent' }, 0.2] } }
        : l,
    );
    expect(checkStructure(readsEarlier)).toEqual([]);
  });
});

describe('a salary for a gross', () => {
  it('the standard split, PF for members only', () => {
    const r = computeSalary('30000', standard(), { pfMember: true });
    const amount = (code: string) => r.lines.find((l) => l.code === code)?.amount;
    expect(amount('BASIC')).toBe('18000.00');
    expect(amount('HOUSE_RENT')).toBe('9000.00');
    expect(amount('MEDICAL')).toBe('1800.00');
    expect(amount('CONVEYANCE')).toBe('1200.00');
    expect(amount('OVERTIME')).toBe('0.00');
    expect(amount('PF')).toBe('1800.00');
    expect(amount('TAX')).toBe('0.00');
    expect(r).toMatchObject({
      earnings: '30000.00',
      deductions: '1800.00',
      net: '28200.00',
      grossEarnings: '30000.00',
    });
    expect(computeSalary('30000', standard(), { pfMember: false }).deductions).toBe('0.00');
  });

  it('run figures: overtime at twice the hourly basic, absence a thirtieth a day', () => {
    const r = computeSalary('26000', standard(50), {
      pfMember: false,
      run: { ot_hours: '10', absent_days: '1.5' },
    });
    const amount = (code: string) => r.lines.find((l) => l.code === code)?.amount;
    expect(amount('BASIC')).toBe('13000.00');
    // 13000 / 208 × 2 × 10 = 1250
    expect(amount('OVERTIME')).toBe('1250.00');
    // 13000 / 30 × 1.5 = 650
    expect(amount('ABSENCE')).toBe('650.00');
    expect(r).toMatchObject({ earnings: '27250.00', deductions: '650.00', net: '26600.00' });
  });

  it('rounds half up to paisa', () => {
    const r = computeSalary('10000.01', standard(), { pfMember: false });
    expect(r.lines.find((l) => l.code === 'BASIC')?.amount).toBe('6000.01');
    expect(r.grossEarnings).toBe('10000.01');
  });

  it('refuses a gross the earnings exceed or don’t reach, and a negative amount', () => {
    const fixedHigh = standard().map((l) =>
      l.code === 'MEDICAL' ? { ...l, calc: 'fixed' as const, value: '50000' } : l,
    );
    expect(() => computeSalary('30000', fixedHigh, { pfMember: false })).toThrow(SalaryError);
    try {
      computeSalary('30000', fixedHigh, { pfMember: false });
    } catch (e) {
      expect((e as SalaryError).problem.code).toBe('earnings_exceed_gross');
    }
    const noRest = standard().filter((l) => l.calc !== 'remainder');
    expect(() => computeSalary('30000', noRest, { pfMember: false })).toThrow(/not the gross/);
    const negative = standard().map((l) =>
      l.code === 'MEDICAL'
        ? { ...l, calc: 'formula' as const, formula: { '-': [0, { var: 'basic' }] } }
        : l,
    );
    expect(() => computeSalary('30000', negative, { pfMember: false })).toThrow(/less than zero/);
    expect(() => computeSalary('0', standard(), { pfMember: false })).toThrow(/more than zero/);
    const failing = standard().map((l) =>
      l.code === 'MEDICAL'
        ? { ...l, calc: 'formula' as const, formula: { '/': [{ var: 'basic' }, 0] } }
        : l,
    );
    expect(() => computeSalary('30000', failing, { pfMember: false })).toThrow(SalaryError);
  });
});
