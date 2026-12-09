'use client';
// An employee's attendance of a month (`hr.AttendanceMonth`, P7-03; hr-payroll.md "Attendance"):
// on the employee form's Attendance tab. The month's figures payroll uses (present, late, half
// days, absent, leave, overtime; late days counting as absence per the setting) and every
// recorded day with its times; corrected days are marked. Someone who may raise corrections
// gets the link to do so.
import { isApiError, useAttendanceMonth, useCan } from '@nexus/api-client';
import { type AttendanceMonthResponse, type AttendanceStatus, todayIn } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey, toBanglaDigits } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  EmptyState,
  FormField,
  NativeSelect,
  type RegisteredComponentProps,
  StatCard,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';

export const ATTENDANCE_STATUS_KEYS: Record<AttendanceStatus, MessageKey> = {
  present: 'hr.attendance.status.present',
  late: 'hr.attendance.status.late',
  half_day: 'hr.attendance.status.halfDay',
  absent: 'hr.attendance.status.absent',
  leave: 'hr.attendance.status.leave',
  holiday: 'hr.attendance.status.holiday',
  weekly_off: 'hr.attendance.status.weeklyOff',
};
const TONE: Partial<Record<AttendanceStatus, 'destructive' | 'secondary' | 'outline'>> = {
  absent: 'destructive',
  late: 'secondary',
  half_day: 'secondary',
};

const intlLocale = (locale: string) => (locale === 'bn' ? 'bn-BD' : 'en-GB');
/** "November 2026" / "নভেম্বর ২০২৬" for "2026-11". */
export const monthLabel = (month: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
const weekday = (date: string, locale: string) =>
  new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

/** The last twelve months, newest first ("YYYY-MM"). */
function recentMonths(): string[] {
  const [y, m] = todayIn().split('-').map(Number) as [number, number];
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

export function AttendanceMonth({ record }: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('hr.attendance.read');
  const months = recentMonths();
  const [month, setMonth] = useState(months[0]!);
  const query = useAttendanceMonth(canRead ? id : null, month);
  const monthName = (v: string) => monthLabel(v, locale);

  if (!id) return <p className="text-sm text-muted-foreground">{t('hr.attendance.saveFirst')}</p>;
  if (!canRead)
    return <p className="text-sm text-muted-foreground">{t('hr.attendance.noAccess')}</p>;
  if (query.error && isApiError(query.error) && query.error.status === 404)
    return <p className="text-sm text-muted-foreground">{t('hr.attendance.saveFirst')}</p>;
  return (
    <section aria-labelledby="hr-att-month-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 id="hr-att-month-h" className="text-base font-semibold">
          {t('hr.attendance.monthTitle', { month: monthName(month) })}
        </h3>
        <FormField label={t('hr.attendance.month')}>
          {(control) => (
            <NativeSelect {...control} value={month} onChange={(e) => setMonth(e.target.value)}>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
      </div>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data ? <MonthView data={query.data} /> : null}
      </QueryState>
    </section>
  );
}

function MonthView({ data }: { data: AttendanceMonthResponse }) {
  const { t, locale } = useI18n();
  const canCorrect = useCan('hr.attendance_adjustment.create');
  const n = (v: number | string, digits = 0) =>
    formatNumber(v, { locale, maximumFractionDigits: digits });
  const s = data.summary;
  const time = (v: string | null) => (v ? (locale === 'bn' ? toBanglaDigits(v) : v) : '—');
  if (data.days.length === 0)
    return (
      <EmptyState
        title={t('hr.attendance.empty')}
        description={t('hr.attendance.emptyHint')}
        headingLevel={4}
      />
    );
  const caption = t('hr.attendance.daysCaption');
  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label={t('hr.attendance.status.present')} value={n(s.present)} />
        <StatCard label={t('hr.attendance.status.late')} value={n(s.late)} />
        <StatCard label={t('hr.attendance.status.halfDay')} value={n(s.halfDay)} />
        <StatCard label={t('hr.attendance.absentDays')} value={n(s.absentDays, 1)} />
        <StatCard label={t('hr.attendance.payableDays')} value={n(s.payableDays, 1)} />
        <StatCard label={t('hr.attendance.overtimeHours')} value={n(s.overtimeHours, 2)} />
      </div>
      {s.lateAbsentDays > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t('hr.attendance.lateAbsent', { days: n(s.lateAbsentDays) })}
        </p>
      ) : null}
      <div
        role="region"
        aria-label={caption}
        // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="relative max-h-96 overflow-auto rounded-card border"
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 text-start">
                {t('hr.attendance.date')}
              </th>
              <th scope="col" className="p-2 text-start">
                {t('hr.attendance.statusLabel')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.attendance.in')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.attendance.out')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.attendance.lateMinutes')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.attendance.overtimeMinutes')}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.days.map((d) => (
              <tr key={d.date} className="border-t">
                <th scope="row" className="p-2 text-start font-normal whitespace-nowrap">
                  {formatDate(d.date, { locale })}{' '}
                  <span className="text-xs text-muted-foreground">{weekday(d.date, locale)}</span>
                </th>
                <td className="p-2">
                  <span className="flex flex-wrap gap-1">
                    <Badge variant={TONE[d.status] ?? 'outline'}>
                      {t(ATTENDANCE_STATUS_KEYS[d.status])}
                    </Badge>
                    {d.incomplete ? (
                      <Badge variant="outline">{t('hr.attendance.onePunch')}</Badge>
                    ) : null}
                    {d.adjusted ? (
                      <Badge variant="outline">{t('hr.attendance.corrected')}</Badge>
                    ) : null}
                  </span>
                </td>
                <td className="p-2 text-end tabular-nums">{time(d.inTime)}</td>
                <td className="p-2 text-end tabular-nums">{time(d.outTime)}</td>
                <td className="p-2 text-end tabular-nums">
                  {d.lateMinutes ? n(d.lateMinutes) : '—'}
                </td>
                <td className="p-2 text-end tabular-nums">
                  {d.overtimeMinutes ? n(d.overtimeMinutes) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canCorrect ? (
        <Link
          href="/e/hr_payroll/attendance_adjustment/new"
          className="self-start text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('hr.attendance.raiseCorrection')}
        </Link>
      ) : null}
    </>
  );
}
