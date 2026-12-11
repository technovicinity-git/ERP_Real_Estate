'use client';
// Date display (docs/14 §7): "01 Dec 2026" / "০১ ডিসে ২০২৬". Business dates (YYYY-MM-DD) are
// shown as-is; timestamps in the display time zone (Asia/Dhaka). `relative` shows
// "3 hours ago" with the exact time on hover (14 §4.1) — computed only in the browser, so
// server and client HTML always match (no hydration mismatch).
import { formatDate, formatDateTime, formatRelative, type Locale } from '@nexus/i18n';
import { useSyncExternalStore } from 'react';

import { cn } from '../lib/cn.js';

const subscribe = () => () => undefined;
const useIsClient = () =>
  useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );

export interface DateTextProps {
  /** Business date "2026-12-01", ISO timestamp, or Date. */
  value: string | Date;
  locale: Locale;
  mode?: 'date' | 'datetime' | 'relative';
  timeZone?: string;
  className?: string;
}

export function DateText({ value, locale, mode = 'date', timeZone, className }: DateTextProps) {
  const isClient = useIsClient();
  const options = { locale, ...(timeZone ? { timeZone } : {}) };
  const exact = mode === 'date' ? formatDate(value, options) : formatDateTime(value, options);
  const shown =
    mode === 'relative' && isClient ? formatRelative(value, new Date(), { locale }) : exact;
  const machine = value instanceof Date ? value.toISOString() : value;

  return (
    <time
      data-slot="date-text"
      dateTime={machine}
      title={mode === 'relative' ? exact : undefined}
      className={cn('whitespace-nowrap tabular-nums', className)}
    >
      {shown}
    </time>
  );
}
