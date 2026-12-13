// Business dates and timestamps (AGENTS.md §3 rule 6, docs/07 §1, docs/11 §1).
// Business dates (posting_date, due_date) are plain `'YYYY-MM-DD'` strings everywhere.
// They are never turned into a `Date` via `new Date('YYYY-MM-DD')` (which means UTC
// midnight and shifts the day in other time zones). Arithmetic runs on UTC `TZDate`s
// built from the parts, so the server's local time zone can never change a result.
import { TZDate } from '@date-fns/tz';
import {
  addDays as fnsAddDays,
  addMonths as fnsAddMonths,
  differenceInCalendarDays,
} from 'date-fns';
import { z } from 'zod';

import { AppError } from './errors.js';

/** Default display/business time zone (AGENTS.md §3 rule 6). */
export const DEFAULT_TIME_ZONE = 'Asia/Dhaka';

/** `'YYYY-MM-DD'`, real calendar dates only (2026-02-30 is rejected). */
export const BusinessDate = z.iso.date();
export type BusinessDate = z.infer<typeof BusinessDate>;

/** ISO-8601 timestamp in UTC (`...Z`). */
export const Timestamp = z.iso.datetime();
export type Timestamp = z.infer<typeof Timestamp>;

/** Today's business date in a time zone (default Asia/Dhaka). */
export function todayIn(timeZone: string = DEFAULT_TIME_ZONE): BusinessDate {
  return toBusinessDate(Date.now(), timeZone);
}

/** The calendar date of an instant as seen in `timeZone`. */
export function toBusinessDate(
  instant: Date | number,
  timeZone: string = DEFAULT_TIME_ZONE,
): BusinessDate {
  const ms = typeof instant === 'number' ? instant : instant.getTime();
  const zoned = new TZDate(ms, timeZone);
  if (Number.isNaN(zoned.getTime())) {
    throw new AppError('BAD_REQUEST', `Invalid instant or time zone "${timeZone}"`);
  }
  return format(zoned);
}

export function addDays(date: BusinessDate, days: number): BusinessDate {
  return format(fnsAddDays(toUtc(date), days));
}

/** Adds months; clamps to the last day of the month (2026-01-31 + 1 → 2026-02-28). */
export function addMonths(date: BusinessDate, months: number): BusinessDate {
  return format(fnsAddMonths(toUtc(date), months));
}

/** Whole calendar days from `from` to `to` (negative if `to` is earlier). */
export function daysBetween(from: BusinessDate, to: BusinessDate): number {
  return differenceInCalendarDays(toUtc(to), toUtc(from));
}

/** -1, 0 or 1, for sorting. */
export function compareBusinessDates(a: BusinessDate, b: BusinessDate): -1 | 0 | 1 {
  const diff = daysBetween(b, a);
  return diff < 0 ? -1 : diff > 0 ? 1 : 0;
}

function toUtc(date: string): TZDate {
  if (!BusinessDate.safeParse(date).success) {
    throw new AppError('VALIDATION_FAILED', `"${date}" is not a valid date (YYYY-MM-DD)`, {
      details: [{ path: '', code: 'invalid_date', message: 'Must be a date as YYYY-MM-DD' }],
    });
  }
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  return new TZDate(year, month - 1, day, 'UTC');
}

function format(date: Date): BusinessDate {
  const pad = (n: number, width: number): string => String(n).padStart(width, '0');
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}
