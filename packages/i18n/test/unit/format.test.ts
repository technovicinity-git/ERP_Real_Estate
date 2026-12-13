import { describe, expect, it } from 'vitest';

import {
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatRelative,
  moneyAccessibleText,
  toBanglaDigits,
} from '../../src/format.js';

describe('formatMoney', () => {
  it.each([
    ['125000', 'en', '৳1,25,000.00'],
    ['125000', 'bn', '৳১,২৫,০০০.০০'],
    ['12500000.5', 'en', '৳1,25,00,000.50'],
    ['0', 'en', '৳0.00'],
    ['-0.001', 'en', '৳0.00'], // never "-0.00"
    ['-1500.75', 'en', '-৳1,500.75'],
    ['10.125', 'en', '৳10.13'], // half-up (contracts)
    ['-10.125', 'en', '-৳10.13'],
  ] as const)('%s (%s) → %s', (amount, locale, expected) => {
    expect(formatMoney(amount, { locale })).toBe(expected);
  });

  it('is exact for the largest numeric(18,2) amount (no float step)', () => {
    // 16 integer digits in lakh/crore grouping: 9,99,99,99,99,99,99,999 (a float would
    // have rounded this to …000.00).
    expect(formatMoney('9999999999999999.99', { locale: 'en' })).toBe(
      '৳9,99,99,99,99,99,99,999.99',
    );
    expect(formatMoney('9999999999999999.99', { locale: 'en', grouping: 'international' })).toBe(
      '৳9,999,999,999,999,999.99',
    );
  });

  it('supports international grouping, Latin digits in BN, and no symbol', () => {
    expect(formatMoney('1250000', { locale: 'en', grouping: 'international' })).toBe(
      '৳1,250,000.00',
    );
    expect(formatMoney('1250000', { locale: 'bn', digits: 'latn' })).toBe('৳12,50,000.00');
    expect(formatMoney('1250000', { locale: 'en', symbol: false })).toBe('12,50,000.00');
  });

  it('shows other currencies by code', () => {
    expect(formatMoney('1000', { locale: 'en', currency: 'USD', grouping: 'international' })).toBe(
      'USD 1,000.00',
    );
  });

  it('honours the currency scale', () => {
    expect(formatMoney('12.3456', { locale: 'en', scale: 0 })).toBe('৳12');
  });

  it('rejects invalid amounts instead of guessing', () => {
    expect(() => formatMoney('1e5', { locale: 'en' })).toThrow();
    expect(() => formatMoney('abc', { locale: 'en' })).toThrow();
  });

  it('gives screen readers the currency code', () => {
    expect(moneyAccessibleText('125000', { locale: 'en' })).toBe('BDT 1,25,000.00');
  });
});

describe('formatNumber', () => {
  it('formats counts and areas', () => {
    expect(formatNumber(1500, { locale: 'en' })).toBe('1,500');
    expect(formatNumber('1250.125', { locale: 'bn' })).toBe('১,২৫০.১২৫');
    expect(formatNumber(2.5, { locale: 'en', minimumFractionDigits: 2 })).toBe('2.50');
  });
});

describe('formatDate', () => {
  it.each([
    ['2026-12-01', 'en', '01 Dec 2026'],
    ['2026-12-01', 'bn', '০১ ডিসে ২০২৬'],
    ['2024-02-29', 'en', '29 Feb 2024'],
  ] as const)('business date %s (%s) → %s', (value, locale, expected) => {
    expect(formatDate(value, { locale })).toBe(expected);
  });

  it('shows timestamps in Dhaka time by default (UTC 19:30 is already the next day)', () => {
    expect(formatDate('2026-12-01T19:30:00Z', { locale: 'en' })).toBe('02 Dec 2026');
    expect(formatDate('2026-12-01T19:30:00Z', { locale: 'en', timeZone: 'UTC' })).toBe(
      '01 Dec 2026',
    );
  });

  it('never shifts a business date, whatever the time zone', () => {
    expect(formatDate('2026-12-01', { locale: 'en', timeZone: 'America/New_York' })).toBe(
      '01 Dec 2026',
    );
  });

  it('rejects invalid input', () => {
    expect(() => formatDate('not a date', { locale: 'en' })).toThrow(RangeError);
  });

  it('can keep Latin digits in Bangla', () => {
    expect(formatDate('2026-12-01', { locale: 'bn', digits: 'latn' })).toBe('01 ডিসে 2026');
  });
});

describe('formatDateTime and formatRelative', () => {
  it('formats a timestamp with time in Dhaka', () => {
    expect(formatDateTime('2026-12-01T09:30:00Z', { locale: 'en' })).toBe('01 Dec 2026, 3:30 PM');
    expect(formatDateTime('2026-12-01T09:30:00Z', { locale: 'bn' })).toMatch(/^০১ ডিসে ২০২৬, ৩:৩০/);
  });

  it('formats relative time', () => {
    const now = new Date('2026-12-01T13:00:00Z');
    expect(formatRelative('2026-12-01T10:00:00Z', now, { locale: 'en' })).toBe('3 hours ago');
    expect(formatRelative('2026-12-01T10:00:00Z', now, { locale: 'bn' })).toBe('৩ ঘন্টা আগে');
  });
});

describe('toBanglaDigits', () => {
  it('converts only digits', () => {
    expect(toBanglaDigits('A-5, 2026')).toBe('A-৫, ২০২৬');
  });
});
