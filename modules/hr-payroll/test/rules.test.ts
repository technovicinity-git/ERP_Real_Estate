import { describe, expect, it } from 'vitest';

import {
  accrued,
  addDays,
  available,
  BD_FIXED_HOLIDAYS,
  BD_LEAVE_TYPES,
  carryForward,
  daysBetween,
  floorHalf,
  leaveDays,
  type LeaveTypeTerms,
  overlaps,
  templateDates,
  weekdayOf,
  weeklyOffDays,
} from '../src/rules.js';

const FRI = weeklyOffDays('fri');
const none = new Set<string>();
const type = (over: Partial<LeaveTypeTerms>): LeaveTypeTerms => ({
  entitlementDays: '10',
  accrual: 'yearly',
  daysPerLeaveDay: null,
  gender: 'any',
  minServiceDays: 0,
  ...over,
});
const emp = (joiningDate: string, over: { lastWorkingDay?: string; gender?: string } = {}) => ({
  joiningDate,
  lastWorkingDay: over.lastWorkingDay ?? null,
  gender: over.gender ?? 'male',
});

describe('dates', () => {
  it('adds days across months and leap years', () => {
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-01-01', '2026-12-31')).toBe(364);
    expect(weekdayOf('2026-01-02')).toBe(5); // a Friday
  });
});

describe('weeklyOffDays', () => {
  it('reads the setting, Friday by default', () => {
    expect(weeklyOffDays('fri_sat')).toEqual([5, 6]);
    expect(weeklyOffDays('none')).toEqual([]);
    expect(weeklyOffDays('bogus')).toEqual([5]);
    expect(weeklyOffDays(undefined)).toEqual([5]);
  });
});

describe('leaveDays', () => {
  it('leaves out Fridays and holidays', () => {
    // Thu 1 Jan … Wed 7 Jan 2026: 7 dates, Fri 2 Jan off, 4 Jan a holiday → 5.
    const days = leaveDays({
      from: '2026-01-01',
      to: '2026-01-07',
      countOffDays: false,
      weeklyOff: FRI,
      holidays: new Set(['2026-01-04']),
    });
    expect(days.toString()).toBe('5');
  });

  it('counts calendar days when the type says so (maternity)', () => {
    const days = leaveDays({
      from: '2026-01-01',
      to: '2026-01-07',
      countOffDays: true,
      weeklyOff: FRI,
      holidays: new Set(['2026-01-04']),
    });
    expect(days.toString()).toBe('7');
  });

  it('makes a half day 0.5, and nothing on an off day', () => {
    const base = { countOffDays: false, weeklyOff: FRI, holidays: none, halfDay: true };
    expect(leaveDays({ ...base, from: '2026-01-01', to: '2026-01-01' }).toString()).toBe('0.5');
    expect(leaveDays({ ...base, from: '2026-01-02', to: '2026-01-02' }).toString()).toBe('0');
  });

  it('is zero for a reversed range or only off days', () => {
    const base = { countOffDays: false, weeklyOff: FRI, holidays: none };
    expect(leaveDays({ ...base, from: '2026-01-05', to: '2026-01-04' }).toString()).toBe('0');
    expect(leaveDays({ ...base, from: '2026-01-02', to: '2026-01-02' }).toString()).toBe('0');
  });
});

describe('floorHalf', () => {
  it('rounds down to a half day', () => {
    expect(floorHalf('7.49').toString()).toBe('7');
    expect(floorHalf('7.5').toString()).toBe('7.5');
    expect(floorHalf('7.99').toString()).toBe('7.5');
  });
});

describe('accrued', () => {
  it('yearly: the whole entitlement from 1 January for someone already employed', () => {
    expect(accrued(type({}), emp('2020-03-01'), 2026, '2026-01-01').toString()).toBe('10');
  });

  it('yearly: a joiner gets the share of the year left', () => {
    // 1 July 2026: 184 of 365 days left → 10 × 184 / 365 = 5.04 → 5.
    expect(accrued(type({}), emp('2026-07-01'), 2026, '2026-07-01').toString()).toBe('5');
  });

  it('yearly: nothing before joining or for a later year not reached', () => {
    expect(accrued(type({}), emp('2026-07-01'), 2026, '2026-06-30').toString()).toBe('0');
  });

  it('monthly: a twelfth for every month that ended', () => {
    const t = type({ entitlementDays: '12', accrual: 'monthly' });
    expect(accrued(t, emp('2020-01-01'), 2026, '2026-03-31').toString()).toBe('3');
    expect(accrued(t, emp('2020-01-01'), 2026, '2026-03-30').toString()).toBe('2');
    // Left on 15 May: January–April.
    expect(
      accrued(
        t,
        emp('2020-01-01', { lastWorkingDay: '2026-05-15' }),
        2026,
        '2026-12-31',
      ).toString(),
    ).toBe('4');
  });

  it('per days worked: a day for every 18 days of service, capped by the entitlement', () => {
    const el = type({ entitlementDays: '0', accrual: 'per_days_worked', daysPerLeaveDay: 18 });
    // 1 Jan – 31 Jan 2026: 31 days → 1.
    expect(accrued(el, emp('2020-01-01'), 2026, '2026-01-31').toString()).toBe('1');
    // The whole year: 365 / 18 = 20.
    expect(accrued(el, emp('2020-01-01'), 2026, '2026-12-31').toString()).toBe('20');
    const capped = { ...el, entitlementDays: '15' };
    expect(accrued(capped, emp('2020-01-01'), 2026, '2026-12-31').toString()).toBe('15');
  });

  it('none: nothing', () => {
    expect(
      accrued(type({ accrual: 'none' }), emp('2020-01-01'), 2026, '2026-12-31').toString(),
    ).toBe('0');
  });

  it('gender and minimum service', () => {
    const ml = type({ entitlementDays: '112', gender: 'female', minServiceDays: 180 });
    expect(accrued(ml, emp('2020-01-01'), 2026, '2026-06-01').toString()).toBe('0');
    expect(
      accrued(ml, emp('2020-01-01', { gender: 'female' }), 2026, '2026-06-01').toString(),
    ).toBe('112');
    // Joined 1 March 2026: 180 days reached on 27 August.
    const f = emp('2026-03-01', { gender: 'female' });
    expect(accrued(ml, f, 2026, '2026-08-26').toString()).toBe('0');
    expect(accrued(ml, f, 2026, '2026-08-27').gt(0)).toBe(true);
  });
});

describe('balances', () => {
  const b = { carried: '2', accrued: '10', adjusted: '-1.5', used: '3' };

  it('available = carried + accrued + adjusted − used', () => {
    expect(available(b).toString()).toBe('7.5');
  });

  it('carries forward what was left, capped, never below zero', () => {
    expect(carryForward(b, '60').toString()).toBe('7.5');
    expect(carryForward(b, '5').toString()).toBe('5');
    expect(carryForward({ ...b, used: '20' }, '60').toString()).toBe('0');
    expect(carryForward(null, '60').toString()).toBe('0');
  });
});

describe('overlaps', () => {
  it('shares at least one day', () => {
    const a = { from: '2026-01-05', to: '2026-01-07' };
    expect(overlaps(a, { from: '2026-01-07', to: '2026-01-09' })).toBe(true);
    expect(overlaps(a, { from: '2026-01-01', to: '2026-01-05' })).toBe(true);
    expect(overlaps(a, { from: '2026-01-08', to: '2026-01-09' })).toBe(false);
  });
});

describe('templateDates', () => {
  it('places the template in a year, by date', () => {
    const out = templateDates(2026, BD_FIXED_HOLIDAYS);
    expect(out).toHaveLength(BD_FIXED_HOLIDAYS.length);
    expect(out[0]?.iso).toBe('2026-02-21');
    expect(out.at(-1)?.iso).toBe('2026-12-25');
  });

  it('skips bad entries and 29 February outside a leap year', () => {
    const list = [
      { date: '02-29', name: 'Leap' },
      { date: '13-01', name: 'Bad month' },
      { date: '01-10', name: '  ' },
      'junk',
      { date: '01-10', name: 'Ok', nameBn: '' },
    ];
    expect(templateDates(2026, list).map((h) => h.iso)).toEqual(['2026-01-10']);
    expect(templateDates(2028, list).map((h) => h.iso)).toEqual(['2028-01-10', '2028-02-29']);
    expect(templateDates(2026, list)[0]?.nameBn).toBeNull();
    expect(templateDates(2026, null)).toEqual([]);
  });
});

describe('BD_LEAVE_TYPES', () => {
  it('has the Labour Act leave with unique codes', () => {
    const codes = BD_LEAVE_TYPES.map((t) => t.code);
    expect(codes).toEqual(['CL', 'SL', 'EL', 'ML', 'UL']);
    expect(BD_LEAVE_TYPES.find((t) => t.code === 'ML')?.countOffDays).toBe(true);
    expect(BD_LEAVE_TYPES.find((t) => t.code === 'UL')?.allowNegative).toBe(true);
  });
});
