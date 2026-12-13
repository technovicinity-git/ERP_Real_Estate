import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  addDays,
  addMonths,
  BusinessDate,
  compareBusinessDates,
  daysBetween,
  Timestamp,
  toBusinessDate,
  todayIn,
} from '../../src/dates.js';
import { AppError } from '../../src/errors.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('schemas', () => {
  it.each(['2026-12-01', '2024-02-29', '1999-01-31'])('BusinessDate accepts %s', (v) => {
    expect(BusinessDate.safeParse(v).success).toBe(true);
  });

  it.each([
    '2026-02-30',
    '2025-02-29',
    '2026-13-01',
    '2026-1-1',
    '01/12/2026',
    '2026-12-01T00:00:00Z',
  ])('BusinessDate rejects %s', (v) => {
    expect(BusinessDate.safeParse(v).success).toBe(false);
  });

  it('Timestamp accepts UTC ISO-8601 and rejects offsets or date-only', () => {
    expect(Timestamp.safeParse('2026-12-01T10:15:30Z').success).toBe(true);
    expect(Timestamp.safeParse('2026-12-01T10:15:30.123Z').success).toBe(true);
    expect(Timestamp.safeParse('2026-12-01T16:15:30+06:00').success).toBe(false);
    expect(Timestamp.safeParse('2026-12-01').success).toBe(false);
  });
});

describe('date arithmetic on YYYY-MM-DD strings', () => {
  it.each([
    ['2026-01-31', 1, '2026-02-28'],
    ['2024-01-31', 1, '2024-02-29'], // leap year
    ['2026-03-31', -1, '2026-02-28'],
    ['2026-11-15', 2, '2027-01-15'],
    ['2026-08-31', 36, '2029-08-31'],
  ])('addMonths(%s, %i) = %s', (date, months, expected) => {
    expect(addMonths(date, months)).toBe(expected);
  });

  it.each([
    ['2026-12-31', 1, '2027-01-01'],
    ['2024-02-28', 1, '2024-02-29'],
    ['2026-03-01', -1, '2026-02-28'],
    ['2026-12-01', 30, '2026-12-31'],
  ])('addDays(%s, %i) = %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });

  it('daysBetween counts calendar days, negative when reversed', () => {
    expect(daysBetween('2026-01-01', '2026-12-31')).toBe(364);
    expect(daysBetween('2024-01-01', '2024-12-31')).toBe(365);
    expect(daysBetween('2026-12-31', '2026-12-01')).toBe(-30);
    expect(daysBetween('2026-12-01', '2026-12-01')).toBe(0);
  });

  it('compareBusinessDates sorts', () => {
    const dates = ['2026-12-01', '2025-01-15', '2026-02-28', '2026-12-01'];
    expect([...dates].sort(compareBusinessDates)).toEqual([
      '2025-01-15',
      '2026-02-28',
      '2026-12-01',
      '2026-12-01',
    ]);
    expect(compareBusinessDates('2026-01-02', '2026-01-01')).toBe(1);
    expect(compareBusinessDates('2026-01-01', '2026-01-02')).toBe(-1);
    expect(compareBusinessDates('2026-01-01', '2026-01-01')).toBe(0);
  });

  it.each(['2026-02-30', '', 'tomorrow'])(
    'rejects invalid input %j with VALIDATION_FAILED',
    (bad) => {
      expect(() => addDays(bad, 1)).toThrow(AppError);
      try {
        addMonths(bad, 1);
      } catch (e) {
        expect((e as AppError).code).toBe('VALIDATION_FAILED');
      }
    },
  );
});

describe('time zones', () => {
  // 2026-12-01 19:30 UTC is already 2026-12-02 01:30 in Dhaka (UTC+6).
  const lateEvening = Date.UTC(2026, 11, 1, 19, 30);

  it('todayIn uses the Dhaka calendar date by default', () => {
    vi.useFakeTimers();
    vi.setSystemTime(lateEvening);
    expect(todayIn()).toBe('2026-12-02');
    expect(todayIn('UTC')).toBe('2026-12-01');
    expect(todayIn('America/New_York')).toBe('2026-12-01');
  });

  it('toBusinessDate accepts Date or epoch milliseconds', () => {
    expect(toBusinessDate(new Date(lateEvening))).toBe('2026-12-02');
    expect(toBusinessDate(lateEvening, 'UTC')).toBe('2026-12-01');
  });

  it('rejects an invalid instant', () => {
    expect(() => toBusinessDate(Number.NaN)).toThrow(AppError);
  });

  it('results do not depend on the process time zone', () => {
    // Run the suite with TZ=America/New_York (or any zone) to exercise this; the
    // arithmetic above is computed on UTC parts and must give the same strings.
    expect(addMonths('2026-03-08', 0)).toBe('2026-03-08'); // US DST starts 2026-03-08
    expect(addDays('2026-03-07', 1)).toBe('2026-03-08');
    expect(addDays('2026-11-01', 1)).toBe('2026-11-02'); // US DST ends 2026-11-01
  });
});
