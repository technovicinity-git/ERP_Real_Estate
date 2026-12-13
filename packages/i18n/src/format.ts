// Locale-aware formatting for money, numbers and dates (docs/14 §7, docs/01 §7).
// Framework-free: used by @nexus/ui display components and, later, print templates.
//   formatMoney('125000', { locale: 'bn' })  → '৳১,২৫,০০০.০০'
//   formatDate('2026-12-01', { locale: 'en' }) → '01 Dec 2026'
// Money is never a JS number: amounts are decimal strings, rounded half-up by
// @nexus/contracts, and Intl.NumberFormat formats the *string* exactly (no float step).
import { TZDate } from '@date-fns/tz';
import { BusinessDate, DEFAULT_TIME_ZONE, toMoneyString } from '@nexus/contracts';
import { format as fnsFormat, formatDistanceStrict } from 'date-fns';
import { bn as bnDateLocale, enGB as enDateLocale } from 'date-fns/locale';

import type { Locale } from './locales.js';

/** `latn` = 0-9, `beng` = ০-৯. Bangla UI defaults to Bangla digits (14 §7). */
export type Digits = 'latn' | 'beng';
/** `south-asian` = 12,50,000 (default for BDT, 14 §7); `international` = 1,250,000. */
export type Grouping = 'south-asian' | 'international';

export interface NumberFormatOptions {
  locale: Locale;
  digits?: Digits;
  grouping?: Grouping;
  minimumFractionDigits?: number;
  maximumFractionDigits?: number;
}

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = { BDT: '৳' };

/** Keeps a currency code and its amount on one line (`USD 1,000.00`). */
const NO_BREAK_SPACE = '\u00A0';

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';

/** Replaces 0-9 with ০-৯. */
export function toBanglaDigits(text: string): string {
  return text.replace(/[0-9]/g, (d) => BANGLA_DIGITS[Number(d)] ?? d);
}

const defaultDigits = (locale: Locale): Digits => (locale === 'bn' ? 'beng' : 'latn');

function numberFormatter(options: NumberFormatOptions): Intl.NumberFormat {
  return new Intl.NumberFormat(options.grouping === 'international' ? 'en-US' : 'en-IN', {
    numberingSystem: options.digits ?? defaultDigits(options.locale),
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
    maximumFractionDigits: options.maximumFractionDigits ?? 3,
    roundingMode: 'halfExpand',
  });
}

/** Formats a count, area or rate. Accepts a decimal string to stay exact. */
export function formatNumber(value: number | string, options: NumberFormatOptions): string {
  return numberFormatter(options).format(value as Intl.StringNumericLiteral);
}

export interface MoneyFormatOptions {
  locale: Locale;
  /** ISO code; BDT shows ৳, others show their code (`USD 1,000.00`). Default BDT. */
  currency?: string;
  grouping?: Grouping;
  digits?: Digits;
  /** Decimal places (currency scale). Default 2. */
  scale?: number;
  /** Show the currency symbol/code. Default true. */
  symbol?: boolean;
}

/**
 * `'-125000.5'` → `'-৳1,25,000.50'`. Rounds half-up to `scale` (via @nexus/contracts),
 * never shows `-0.00`, and never converts the amount to a float.
 */
export function formatMoney(amount: string, options: MoneyFormatOptions): string {
  const scale = options.scale ?? 2;
  const fixed = toMoneyString(amount, scale);
  const negative = fixed.startsWith('-');
  const digits = numberFormatter({
    locale: options.locale,
    ...(options.digits ? { digits: options.digits } : {}),
    ...(options.grouping ? { grouping: options.grouping } : {}),
    minimumFractionDigits: scale,
    maximumFractionDigits: scale,
  }).format((negative ? fixed.slice(1) : fixed) as Intl.StringNumericLiteral);
  const currency = options.currency ?? 'BDT';
  const prefix =
    options.symbol === false ? '' : (CURRENCY_SYMBOLS[currency] ?? `${currency}${NO_BREAK_SPACE}`);
  return `${negative ? '-' : ''}${prefix}${digits}`;
}

/** What a screen reader should hear for an amount: `'BDT 1,25,000.50'`. */
export function moneyAccessibleText(amount: string, options: MoneyFormatOptions): string {
  return `${options.currency ?? 'BDT'} ${formatMoney(amount, { ...options, symbol: false })}`;
}

export interface DateFormatOptions {
  locale: Locale;
  /** Display time zone for timestamps. Business dates have no time zone. Default Asia/Dhaka. */
  timeZone?: string;
  digits?: Digits;
}

const dateLocale = (locale: Locale) => (locale === 'bn' ? bnDateLocale : enDateLocale);

function applyDigits(text: string, options: DateFormatOptions): string {
  return (options.digits ?? defaultDigits(options.locale)) === 'beng' ? toBanglaDigits(text) : text;
}

/** A business date (`YYYY-MM-DD`, shown as-is) or a timestamp (converted to the time zone). */
function toZoned(value: string | Date, timeZone: string): TZDate {
  if (typeof value === 'string' && BusinessDate.safeParse(value).success) {
    const [y = 0, m = 1, d = 1] = value.split('-').map(Number);
    return new TZDate(y, m - 1, d, timeZone);
  }
  const instant = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(instant.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return new TZDate(instant.getTime(), timeZone);
}

/** `'2026-12-01'` → `'01 Dec 2026'` / `'০১ ডিসে ২০২৬'` (14 §7: dd MMM yyyy). */
export function formatDate(value: string | Date, options: DateFormatOptions): string {
  const zoned = toZoned(value, options.timeZone ?? DEFAULT_TIME_ZONE);
  return applyDigits(
    fnsFormat(zoned, 'dd MMM yyyy', { locale: dateLocale(options.locale) }),
    options,
  );
}

/** A timestamp in the display time zone: `'01 Dec 2026, 3:30 PM'`. */
export function formatDateTime(value: string | Date, options: DateFormatOptions): string {
  const zoned = toZoned(value, options.timeZone ?? DEFAULT_TIME_ZONE);
  return applyDigits(
    fnsFormat(zoned, 'dd MMM yyyy, h:mm a', { locale: dateLocale(options.locale) }),
    options,
  );
}

/** `'3 hours ago'` / `'৩ ঘন্টা আগে'`, relative to `now`. */
export function formatRelative(
  value: string | Date,
  now: Date,
  options: Omit<DateFormatOptions, 'timeZone'>,
): string {
  const instant = typeof value === 'string' ? new Date(value) : value;
  return applyDigits(
    formatDistanceStrict(instant, now, { locale: dateLocale(options.locale), addSuffix: true }),
    options,
  );
}
