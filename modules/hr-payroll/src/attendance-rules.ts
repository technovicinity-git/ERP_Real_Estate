// Attendance rules without the database (P7-03; 08-MODULES/hr-payroll.md "Attendance"):
//   - reading device exports: dates (ISO, DD/MM/YYYY, Excel serials), times (24-hour, AM/PM,
//     Excel day fractions) and punch timestamps;
//   - a day's status from its punches, the employee's shift and the calendar: approved leave →
//     leave; no punch → holiday, weekly off or absent; worked less than the half-day minutes →
//     half day; in after the shift start plus grace → late, else present. Work on a holiday or a
//     day off is all overtime. A night shift (end before start) runs past midnight;
//   - the month's summary payroll uses: days by status, late days turning into absence (one day
//     for every N lates, setting), overtime and the payable days.
import { Decimal } from '@nexus/contracts';

export const ATTENDANCE_STATUSES = [
  'present',
  'late',
  'half_day',
  'absent',
  'leave',
  'holiday',
  'weekly_off',
] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** Statuses an approved correction may set (the calendar ones come from the calendar). */
export const ADJUSTABLE_STATUSES = ['present', 'late', 'half_day', 'absent'] as const;

const DAY_MINUTES = 24 * 60;
const pad = (n: number) => String(n).padStart(2, '0');

/** "HH:MM" or "HH:MM:SS" → minutes after midnight. */
export const toMinutes = (t: string) => {
  const [h = '0', m = '0'] = t.split(':');
  return Number(h) * 60 + Number(m);
};
export const fromMinutes = (m: number) => `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`;

/**
 * A time of day as written in a device export → "HH:MM" (seconds dropped), or null:
 * "9:05", "09:05:59", "9:05 PM", "0905", or an Excel time (a fraction of a day, 0 ≤ x < 1).
 */
export function parseTime(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^0?\.\d+$|^0$/.test(s)) {
    const m = Math.round(Number(s) * DAY_MINUTES);
    return m >= 0 && m < DAY_MINUTES ? fromMinutes(m) : null;
  }
  const ampm = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AaPp])\.?[Mm]\.?$/.exec(s);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2]);
    if (h < 1 || h > 12 || m > 59) return null;
    const pm = ampm[3]!.toLowerCase() === 'p';
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
    return `${pad(h)}:${pad(m)}`;
  }
  const hm = /^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/.exec(s) ?? /^(\d{2})(\d{2})$/.exec(s);
  if (!hm) return null;
  const h = Number(hm[1]);
  const m = Number(hm[2]);
  if (h > 23 || m > 59) return null;
  return `${pad(h)}:${pad(m)}`;
}

const validIso = (y: number, m: number, d: number) => {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === iso ? iso : null;
};

/**
 * A date as written in a device export → ISO, or null: 2026-12-09, 2026/12/09, 09/12/2026,
 * 09-12-2026, 09.12.2026 (day first, as in Bangladesh) or an Excel serial number.
 */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  if (m) return validIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s);
  if (m) return validIso(Number(m[3]), Number(m[2]), Number(m[1]));
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    // Excel's day count from 1899-12-30.
    const ms = Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000;
    const d = new Date(ms);
    return validIso(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  return null;
}

/** A punch "date time" (space or T between; an Excel serial with a fraction) → its parts. */
export function parseDateTime(raw: string): { date: string; time: string } | null {
  const s = raw.trim();
  if (/^\d{5}\.\d+$/.test(s)) {
    const date = parseDate(s);
    const time = parseTime(`0.${s.split('.')[1]}`);
    return date && time ? { date, time } : null;
  }
  const at = s.search(/[ T]/);
  if (at < 0) return null;
  const date = parseDate(s.slice(0, at));
  const time = parseTime(s.slice(at + 1));
  return date && time ? { date, time } : null;
}

export interface ShiftTerms {
  start: string;
  end: string;
  graceMinutes: number;
}

export interface AttendanceTerms {
  /** Worked less than this (but something) → half day. */
  halfDayMinutes: number;
  /** Overtime counts from this many minutes after the shift end. */
  overtimeMinMinutes: number;
}

export interface DayInput {
  /** First and last punch of the day ("HH:MM"); null = no punch. */
  punches: { in: string | null; out: string | null } | null;
  shift: ShiftTerms | null;
  offDay: boolean;
  holiday: boolean;
  /** Approved leave covering the day (a half day too). */
  onLeave: boolean;
  terms: AttendanceTerms;
}

export interface DayResult {
  status: AttendanceStatus;
  inTime: string | null;
  outTime: string | null;
  workedMinutes: number | null;
  lateMinutes: number;
  earlyMinutes: number;
  overtimeMinutes: number;
  /** One punch only: worked time unknown. */
  incomplete: boolean;
}

/** The day's status and minutes (see the file comment). */
export function dayResult(input: DayInput): DayResult {
  const first = input.punches?.in ?? input.punches?.out ?? null;
  const last = input.punches?.in && input.punches.out ? input.punches.out : null;
  const base: DayResult = {
    status: 'absent',
    inTime: first,
    outTime: last,
    workedMinutes: null,
    lateMinutes: 0,
    earlyMinutes: 0,
    overtimeMinutes: 0,
    incomplete: Boolean(first) && !last,
  };
  let worked: number | null = null;
  if (first && last) {
    let o = toMinutes(last);
    const i = toMinutes(first);
    if (o < i) o += DAY_MINUTES;
    worked = o - i;
  }
  base.workedMinutes = worked;
  if (input.onLeave) return { ...base, status: 'leave' };
  if (!first) {
    if (input.holiday) return { ...base, status: 'holiday' };
    if (input.offDay) return { ...base, status: 'weekly_off' };
    return base;
  }
  if (input.holiday || input.offDay) {
    const ot = worked !== null && worked >= input.terms.overtimeMinMinutes ? worked : 0;
    return { ...base, status: 'present', overtimeMinutes: ot };
  }
  let late = 0;
  let early = 0;
  let ot = 0;
  if (input.shift) {
    const s = toMinutes(input.shift.start);
    let e = toMinutes(input.shift.end);
    if (e <= s) e += DAY_MINUTES;
    let i = toMinutes(first);
    // Night shift: an arrival in the small hours belongs to the shift that began the evening before.
    if (e > DAY_MINUTES && i < s - DAY_MINUTES / 2) i += DAY_MINUTES;
    if (i > s + input.shift.graceMinutes) late = i - s;
    if (worked !== null) {
      const o = i + worked;
      if (o < e) early = e - o;
      else if (o - e >= input.terms.overtimeMinMinutes) ot = o - e;
    }
  }
  const status: AttendanceStatus =
    worked !== null && worked < input.terms.halfDayMinutes
      ? 'half_day'
      : late > 0
        ? 'late'
        : 'present';
  return { ...base, status, lateMinutes: late, earlyMinutes: early, overtimeMinutes: ot };
}

export interface MonthDay {
  status: string;
  overtimeMinutes: number;
  workedMinutes: number | null;
}

export interface AttendanceSummary {
  days: number;
  present: number;
  late: number;
  halfDay: number;
  absent: number;
  leave: number;
  holiday: number;
  weeklyOff: number;
  /** Late days that count as absence (one for every `latesPerAbsent`). */
  lateAbsentDays: number;
  /** Absent + half of the half days + late absence (to one decimal). */
  absentDays: string;
  /** Days recorded less the absence (to one decimal). */
  payableDays: string;
  overtimeMinutes: number;
  /** Overtime in hours to two decimals. */
  overtimeHours: string;
}

/** The month's figures for payroll (setting `hr_payroll.attendance.lates_per_absent`; 0 = off). */
export function summarize(days: MonthDay[], latesPerAbsent: number): AttendanceSummary {
  const count = (s: AttendanceStatus) => days.filter((d) => d.status === s).length;
  const late = count('late');
  const halfDay = count('half_day');
  const absent = count('absent');
  const lateAbsentDays = latesPerAbsent > 0 ? Math.floor(late / latesPerAbsent) : 0;
  const absentDays = new Decimal(absent)
    .plus(new Decimal(halfDay).dividedBy(2))
    .plus(lateAbsentDays);
  const overtimeMinutes = days.reduce((s, d) => s + d.overtimeMinutes, 0);
  return {
    days: days.length,
    present: count('present'),
    late,
    halfDay,
    absent,
    leave: count('leave'),
    holiday: count('holiday'),
    weeklyOff: count('weekly_off'),
    lateAbsentDays,
    absentDays: absentDays.toFixed(1),
    payableDays: Decimal.max(0, new Decimal(days.length).minus(absentDays)).toFixed(1),
    overtimeMinutes,
    overtimeHours: new Decimal(overtimeMinutes).dividedBy(60).toFixed(2),
  };
}

/** Days that count as service for leave earned per days worked (present, late, half). */
export const WORKED_STATUSES: AttendanceStatus[] = ['present', 'late', 'half_day'];

/** Column headers a device export usually has, for the mapping the import screen suggests. */
const HEADER_HINTS: [key: 'employee' | 'date' | 'in' | 'out' | 'punch', pattern: RegExp][] = [
  ['punch', /punch|date\s*time|datetime|timestamp|log\s*time|clock/i],
  ['in', /^in$|in\s*time|check\s*in|time\s*in|entry|arriv/i],
  ['out', /^out$|out\s*time|check\s*out|time\s*out|exit|leav/i],
  ['date', /date|day/i],
  ['employee', /emp|staff|card|badge|user|person|^id$|\bid\b|code|no\.?$/i],
];

/**
 * The columns that look like the employee, date, in, out or punch columns (first match each).
 * A sheet with in/out columns is a daily sheet: then no punch column is suggested.
 */
export function suggestAttendanceMapping(headers: string[]) {
  const out: Partial<Record<'employee' | 'date' | 'in' | 'out' | 'punch', string>> = {};
  const used = new Set<string>();
  for (const [key, pattern] of HEADER_HINTS) {
    const h = headers.find((x) => !used.has(x) && pattern.test(x.trim()));
    if (h) {
      out[key] = h;
      used.add(h);
    }
  }
  if (out.in && out.punch) delete out.punch;
  return out;
}
