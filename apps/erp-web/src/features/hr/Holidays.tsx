'use client';
// Holidays and leave setup (P7-02; hr-payroll.md "Leave"), menu HR ▸ Holidays. The company's
// holidays of a year — leave days skip them and the weekly off (setting) — with "Add the
// fixed-date holidays" (the setting's list, Bangladesh national days by default; lunar holidays
// such as the Eids are added each year by hand). Leave setup for those who may: the Bangladesh
// Labour Act leave types and recomputing this year's balances now (the daily job's run).
import {
  isApiError,
  useAccrueLeave,
  useCan,
  useHolidays,
  useLoadFixedHolidays,
  useLoadLeaveTypes,
} from '@nexus/api-client';
import type { HOLIDAY_KINDS } from '@nexus/contracts';
import { todayIn } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey, toBanglaDigits } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  buttonVariants,
  EmptyState,
  FormField,
  NativeSelect,
  PageHeader,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';

const KIND: Record<(typeof HOLIDAY_KINDS)[number], MessageKey> = {
  national: 'hr.holidays.kind.national',
  festival: 'hr.holidays.kind.festival',
  company: 'hr.holidays.kind.company',
  other: 'hr.holidays.kind.other',
};

export function Holidays() {
  const { t, locale } = useI18n();
  const now = Number(todayIn().slice(0, 4));
  const [year, setYear] = useState(now);
  const query = useHolidays(year);
  const load = useLoadFixedHolidays();
  const canCreate = useCan('hr.holiday.create');
  const y = (v: number) => (locale === 'bn' ? toBanglaDigits(String(v)) : String(v));

  const loadFixed = () =>
    load
      .mutateAsync(year)
      .then((out) =>
        toast.success(
          t('hr.holidays.loaded', {
            added: formatNumber(out.added, { locale }),
            skipped: formatNumber(out.skipped, { locale }),
          }),
        ),
      )
      .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')));

  const actions = canCreate ? (
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={load.isPending} onClick={() => void loadFixed()}>
        {load.isPending ? t('hr.holidays.loading') : t('hr.holidays.loadFixed', { year: y(year) })}
      </Button>
      <Link href="/e/hr_payroll/holiday/new" className={buttonVariants()}>
        {t('hr.holidays.add')}
      </Link>
    </div>
  ) : null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={t('hr.holidays.title')}
        description={t('hr.holidays.description')}
        actions={actions}
      />
      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h2 id="hr-holidays-h" className="text-lg font-semibold">
            {t('hr.holidays.ofYear', { year: y(year) })}
          </h2>
          <FormField label={t('hr.holidays.year')}>
            {(control) => (
              <NativeSelect
                {...control}
                value={String(year)}
                onChange={(e) => setYear(Number(e.target.value))}
              >
                {[now - 1, now, now + 1].map((v) => (
                  <option key={v} value={v}>
                    {y(v)}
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
          {query.data && query.data.items.length === 0 ? (
            <EmptyState
              title={t('hr.holidays.empty', { year: y(year) })}
              description={t('hr.holidays.emptyHint')}
              headingLevel={3}
            />
          ) : (
            <div
              role="region"
              aria-label={t('hr.holidays.ofYear', { year: y(year) })}
              // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
              tabIndex={0}
              className="relative overflow-x-auto rounded-card border"
            >
              <table className="w-full text-sm">
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="p-2 text-start">
                      {t('hr.holidays.date')}
                    </th>
                    <th scope="col" className="p-2 text-start">
                      {t('hr.holidays.name')}
                    </th>
                    <th scope="col" className="p-2 text-start">
                      {t('hr.holidays.kindLabel')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {(query.data?.items ?? []).map((h) => (
                    <tr key={h.id} className="border-t">
                      <td className="p-2 whitespace-nowrap">{formatDate(h.date, { locale })}</td>
                      <td className="p-2">
                        <Link
                          href={`/e/hr_payroll/holiday/${h.id}`}
                          className="text-primary underline-offset-4 hover:underline"
                        >
                          {locale === 'bn' && h.nameBn ? h.nameBn : h.name}
                        </Link>
                        {h.note ? (
                          <span className="block text-xs text-muted-foreground">{h.note}</span>
                        ) : null}
                      </td>
                      <td className="p-2">
                        <Badge variant="outline">{t(KIND[h.kind])}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </QueryState>
      </section>
      <LeaveSetup />
    </div>
  );
}

/** Leave setup actions; each shows only to those who may run it (the leave feature's keys). */
function LeaveSetup() {
  const { t, locale } = useI18n();
  const canTypes = useCan('hr.leave_type.create');
  const canAccrue = useCan('hr.leave.adjust');
  const types = useLoadLeaveTypes();
  const accrue = useAccrueLeave();
  const n = (v: number) => formatNumber(v, { locale });
  if (!canTypes && !canAccrue) return null;
  return (
    <section
      aria-labelledby="hr-leave-setup-h"
      className="flex flex-col gap-3 rounded-card border p-4"
    >
      <h2 id="hr-leave-setup-h" className="text-lg font-semibold">
        {t('hr.leaveSetup.title')}
      </h2>
      {canTypes ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">{t('hr.leaveSetup.typesHelp')}</p>
          <Button
            variant="outline"
            className="self-start"
            disabled={types.isPending}
            onClick={() =>
              void types
                .mutateAsync()
                .then((out) =>
                  toast.success(
                    out.added.length
                      ? t('hr.leaveSetup.typesAdded', { codes: out.added.join(', ') })
                      : t('hr.leaveSetup.typesNone'),
                  ),
                )
                .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')))
            }
          >
            {t('hr.leaveSetup.loadTypes')}
          </Button>
        </div>
      ) : null}
      {canAccrue ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">{t('hr.leaveSetup.accrueHelp')}</p>
          <Button
            variant="outline"
            className="self-start"
            disabled={accrue.isPending}
            onClick={() =>
              void accrue
                .mutateAsync(undefined)
                .then((out) =>
                  toast.success(
                    t('hr.leaveSetup.accrued', {
                      employees: n(out.employees),
                      balances: n(out.balances),
                    }),
                  ),
                )
                .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')))
            }
          >
            {accrue.isPending ? t('hr.leaveSetup.accruing') : t('hr.leaveSetup.accrue')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
