// HR rules without the database (P7-01, P7-02; 08-MODULES/hr-payroll.md "HR"): leave days between
// two dates (weekly off days and company holidays left out unless the leave type counts them,
// half days), what a leave type earns in a year by a date (yearly, monthly, per days worked,
// pro-rated for joiners, eligibility by gender and length of service), carry-forward and the
// balance available, overlapping applications and the fixed-date holiday template.
// Days are kept to one decimal (half days) with decimal.js.
import { Decimal } from '@nexus/contracts';

/** Anything decimal.js accepts. */
export type DecValue = Decimal | string | number;

/** ISO date (YYYY-MM-DD) arithmetic in UTC: business dates carry no time zone. */
const toUtc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const DAY = 86_400_000;
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (iso: string, n: number) => fromUtc(toUtc(iso) + n * DAY);
/** Days from `a` to `b` (b − a); negative when b is earlier. */
export const daysBetween = (a: string, b: string) => Math.round((toUtc(b) - toUtc(a)) / DAY);
/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (iso: string) => new Date(toUtc(iso)).getUTCDay();
const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInYear = (y: number) => (isLeap(y) ? 366 : 365);
const minDate = (a: string, b: string) => (a <= b ? a : b);
const maxDate = (a: string, b: string) => (a >= b ? a : b);

/** The company's weekly off days (setting `hr_payroll.weekly_off`). */
export const WEEKLY_OFF = {
  fri: [5],
  fri_sat: [5, 6],
  sat_sun: [6, 0],
  sun: [0],
  none: [],
} as const satisfies Record<string, readonly number[]>;
export type WeeklyOff = keyof typeof WEEKLY_OFF;
export const weeklyOffDays = (setting: unknown): readonly number[] =>
  typeof setting === 'string' && setting in WEEKLY_OFF
    ? WEEKLY_OFF[setting as WeeklyOff]
    : WEEKLY_OFF.fri;

/**
 * The days a leave takes: every date from `from` to `to`, less weekly off days and holidays
 * unless the type counts them (maternity counts calendar days). A half day is 0.5 of a day
 * that counts (and 0 on an off day).
 */
export function leaveDays(input: {
  from: string;
  to: string;
  halfDay?: boolean;
  countOffDays: boolean;
  weeklyOff: readonly number[];
  holidays: ReadonlySet<string>;
}): Decimal {
  if (input.to < input.from) return new Decimal(0);
  let n = 0;
  for (let d = input.from; d <= input.to; d = addDays(d, 1)) {
    if (input.countOffDays || (!input.weeklyOff.includes(weekdayOf(d)) && !input.holidays.has(d)))
      n++;
  }
  if (input.halfDay) return new Decimal(n > 0 ? '0.5' : 0);
  return new Decimal(n);
}

/** Rounded down to a half day. */
export const floorHalf = (d: DecValue) => new Decimal(d).times(2).floor().dividedBy(2);

export type Accrual = 'yearly' | 'monthly' | 'per_days_worked' | 'none';

export interface LeaveTypeTerms {
  entitlementDays: string;
  accrual: Accrual;
  /** per_days_worked: one leave day for this many days of service (BD earned leave: 18). */
  daysPerLeaveDay: number | null;
  gender: 'any' | 'female' | 'male';
  minServiceDays: number;
}

export interface EmployeeTerms {
  joiningDate: string;
  lastWorkingDay: string | null;
  gender: string | null;
}

/**
 * What a leave type has earned an employee in `year` by `asOf` (one decimal, rounded down to a
 * half day):
 *   - yearly: the whole entitlement on 1 January; a joiner during the year gets the share of the
 *     year left from the joining date;
 *   - monthly: a twelfth for every month that ended while employed this year;
 *   - per_days_worked: one day for every `daysPerLeaveDay` days of service this year — calendar
 *     days, or `serviceDays` when attendance is kept (P7-03: calendar days until the first
 *     recorded day, then days present, late or half) — never more than the entitlement if set;
 *   - none: nothing (leave without a balance, e.g. unpaid).
 * Nothing before the minimum service is reached, nor for the other gender.
 */
export function accrued(
  type: LeaveTypeTerms,
  emp: EmployeeTerms,
  year: number,
  asOf: string,
  serviceDays: number | null = null,
) {
  const jan1 = `${year}-01-01`;
  const dec31 = `${year}-12-31`;
  if (type.gender !== 'any' && emp.gender !== type.gender) return new Decimal(0);
  const start = maxDate(emp.joiningDate, jan1);
  let end = minDate(asOf, dec31);
  if (emp.lastWorkingDay) end = minDate(end, emp.lastWorkingDay);
  if (end < start) return new Decimal(0);
  if (daysBetween(emp.joiningDate, end) + 1 < type.minServiceDays) return new Decimal(0);
  const entitlement = new Decimal(type.entitlementDays);
  switch (type.accrual) {
    case 'yearly': {
      if (emp.joiningDate <= jan1) return floorHalf(entitlement);
      const left = daysBetween(emp.joiningDate, dec31) + 1;
      return floorHalf(entitlement.times(left).dividedBy(daysInYear(year)));
    }
    case 'monthly': {
      let months = 0;
      for (let m = 1; m <= 12; m++) {
        const monthEnd = addDays(m === 12 ? `${year + 1}-01-01` : `${year}-${pad(m + 1)}-01`, -1);
        if (monthEnd >= start && monthEnd <= end) months++;
      }
      return floorHalf(entitlement.times(months).dividedBy(12));
    }
    case 'per_days_worked': {
      const per = type.daysPerLeaveDay && type.daysPerLeaveDay > 0 ? type.daysPerLeaveDay : 18;
      const served = serviceDays ?? daysBetween(start, end) + 1;
      const earned = new Decimal(Math.floor(served / per));
      return entitlement.gt(0) ? Decimal.min(earned, entitlement) : earned;
    }
    default:
      return new Decimal(0);
  }
}
const pad = (n: number) => String(n).padStart(2, '0');

export interface BalanceFigures {
  carried: DecValue;
  accrued: DecValue;
  adjusted: DecValue;
  used: DecValue;
}

/** Days left: carried + accrued + adjusted − used. */
export const available = (b: BalanceFigures) =>
  new Decimal(b.carried).plus(b.accrued).plus(b.adjusted).minus(b.used);

/** What moves into the next year: what was left (never below zero), at most the type's cap. */
export const carryForward = (previous: BalanceFigures | null, max: DecValue) =>
  previous ? Decimal.max(0, Decimal.min(available(previous), max)) : new Decimal(0);

/** Two date ranges share at least one day. */
export const overlaps = (a: { from: string; to: string }, b: { from: string; to: string }) =>
  a.from <= b.to && b.from <= a.to;

/** A fixed-date holiday of the template (setting `hr_payroll.fixed_holidays`). */
export interface FixedHoliday {
  date: string; // MM-DD
  name: string;
  nameBn?: string | null;
}

/** The template's dates in a year (29 February only in leap years; bad entries skipped). */
export function templateDates(year: number, list: unknown): (FixedHoliday & { iso: string })[] {
  if (!Array.isArray(list)) return [];
  const out: (FixedHoliday & { iso: string })[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const date = typeof r['date'] === 'string' ? r['date'] : '';
    const name = typeof r['name'] === 'string' ? r['name'].trim() : '';
    if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date) || !name) continue;
    const iso = `${year}-${date}`;
    if (fromUtc(toUtc(iso)) !== iso) continue; // 02-30, 02-29 outside a leap year
    out.push({
      date,
      name,
      nameBn: typeof r['nameBn'] === 'string' && r['nameBn'] ? r['nameBn'] : null,
      iso,
    });
  }
  return out.sort((a, b) => a.iso.localeCompare(b.iso));
}

/**
 * The government's fixed-date public holidays (BD, as gazetted for 2026): the default of the
 * `hr_payroll.fixed_holidays` setting, which the client edits when the list changes. Lunar
 * holidays (the Eids, Shab-e-Barat, Ashura…) and Durga Puja move every year: entered yearly.
 */
export const BD_FIXED_HOLIDAYS: FixedHoliday[] = [
  {
    date: '02-21',
    name: 'Shaheed Day and International Mother Language Day',
    nameBn: 'শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস',
  },
  { date: '03-26', name: 'Independence Day', nameBn: 'স্বাধীনতা দিবস' },
  { date: '04-14', name: 'Bangla New Year', nameBn: 'বাংলা নববর্ষ' },
  { date: '05-01', name: 'May Day', nameBn: 'মে দিবস' },
  { date: '08-05', name: 'July Mass Uprising Day', nameBn: 'জুলাই গণঅভ্যুত্থান দিবস' },
  { date: '12-16', name: 'Victory Day', nameBn: 'বিজয় দিবস' },
  { date: '12-25', name: 'Christmas Day', nameBn: 'বড়দিন' },
];

/** BD Labour Act 2006 leave (§§ 103, 115–117, 46): the defaults "Load standard leave types" adds. */
export const BD_LEAVE_TYPES: (LeaveTypeTerms & {
  code: string;
  name: string;
  nameBn: string;
  carryForwardMax: string;
  encashable: boolean;
  paid: boolean;
  allowNegative: boolean;
  countOffDays: boolean;
  halfDayAllowed: boolean;
})[] = [
  {
    code: 'CL',
    name: 'Casual leave',
    nameBn: 'নৈমিত্তিক ছুটি',
    entitlementDays: '10',
    accrual: 'yearly',
    daysPerLeaveDay: null,
    carryForwardMax: '0',
    encashable: false,
    paid: true,
    allowNegative: false,
    countOffDays: false,
    halfDayAllowed: true,
    gender: 'any',
    minServiceDays: 0,
  },
  {
    code: 'SL',
    name: 'Sick leave',
    nameBn: 'অসুস্থতাজনিত ছুটি',
    entitlementDays: '14',
    accrual: 'yearly',
    daysPerLeaveDay: null,
    carryForwardMax: '0',
    encashable: false,
    paid: true,
    allowNegative: false,
    countOffDays: false,
    halfDayAllowed: true,
    gender: 'any',
    minServiceDays: 0,
  },
  {
    code: 'EL',
    name: 'Earned leave',
    nameBn: 'অর্জিত ছুটি',
    entitlementDays: '0',
    accrual: 'per_days_worked',
    daysPerLeaveDay: 18,
    carryForwardMax: '60',
    encashable: true,
    paid: true,
    allowNegative: false,
    countOffDays: false,
    halfDayAllowed: false,
    gender: 'any',
    minServiceDays: 365,
  },
  {
    code: 'ML',
    name: 'Maternity leave',
    nameBn: 'মাতৃত্বকালীন ছুটি',
    entitlementDays: '112',
    accrual: 'yearly',
    daysPerLeaveDay: null,
    carryForwardMax: '0',
    encashable: false,
    paid: true,
    allowNegative: false,
    countOffDays: true,
    halfDayAllowed: false,
    gender: 'female',
    minServiceDays: 180,
  },
  {
    code: 'UL',
    name: 'Leave without pay',
    nameBn: 'বিনা বেতনে ছুটি',
    entitlementDays: '0',
    accrual: 'none',
    daysPerLeaveDay: null,
    carryForwardMax: '0',
    encashable: false,
    paid: false,
    allowNegative: true,
    countOffDays: false,
    halfDayAllowed: true,
    gender: 'any',
    minServiceDays: 0,
  },
];
