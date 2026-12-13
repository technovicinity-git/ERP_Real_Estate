'use client';
// Employee leave balances (`hr.LeaveBalances`, P7-02; hr-payroll.md "Leave"): on the employee
// form's Leave tab. Every active leave type of a year: carried from last year, accrued so far,
// adjusted, used by approved leave, pending in applications awaiting approval and what is left.
// Someone with `hr.leave.adjust` adds or takes away days with a reason (audited).
import { isApiError, useAdjustLeave, useCan, useLeaveBalances } from '@nexus/api-client';
import { type LeaveBalancesResponse, todayIn } from '@nexus/contracts';
import { formatNumber, toBanglaDigits } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  FormField,
  Input,
  NativeSelect,
  type RegisteredComponentProps,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';

const thisYear = () => Number(todayIn().slice(0, 4));

export function LeaveBalances({ record }: RegisteredComponentProps) {
  const { t, locale } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('hr.leave.read');
  const [year, setYear] = useState(thisYear);
  const query = useLeaveBalances(canRead ? id : null, year);

  if (!id) return <p className="text-sm text-muted-foreground">{t('hr.balances.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('hr.balances.noAccess')}</p>;
  if (query.error && isApiError(query.error) && query.error.status === 404)
    return <p className="text-sm text-muted-foreground">{t('hr.balances.saveFirst')}</p>;
  const now = thisYear();
  return (
    <section aria-labelledby="hr-balances-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <h3 id="hr-balances-h" className="text-base font-semibold">
          {t('hr.balances.title')}
        </h3>
        <div className="flex flex-wrap items-end gap-3">
          <Link
            href="/e/hr_payroll/leave/new"
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            {t('hr.balances.apply')}
          </Link>
          <FormField label={t('hr.balances.year')}>
            {(control) => (
              <NativeSelect
                {...control}
                value={String(year)}
                onChange={(e) => setYear(Number(e.target.value))}
              >
                {[now - 1, now, now + 1].map((y) => (
                  <option key={y} value={y}>
                    {locale === 'bn' ? toBanglaDigits(String(y)) : String(y)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        </div>
      </div>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data ? <BalanceTable data={query.data} /> : null}
      </QueryState>
    </section>
  );
}

function BalanceTable({ data }: { data: LeaveBalancesResponse }) {
  const { t, locale } = useI18n();
  const canAdjust = useCan('hr.leave.adjust');
  const days = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 1 });
  const caption = t('hr.balances.caption', {
    year: locale === 'bn' ? toBanglaDigits(String(data.year)) : String(data.year),
  });
  if (data.items.length === 0)
    return (
      <p className="rounded-card border p-3 text-sm text-muted-foreground">
        {t('hr.balances.empty')}
      </p>
    );
  const columns = [
    ['carried', 'hr.balances.carried'],
    ['accrued', 'hr.balances.accrued'],
    ['adjusted', 'hr.balances.adjusted'],
    ['used', 'hr.balances.used'],
    ['pending', 'hr.balances.pending'],
    ['available', 'hr.balances.available'],
  ] as const;
  return (
    <>
      <div
        role="region"
        aria-label={caption}
        // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="relative overflow-x-auto rounded-card border"
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{caption}</caption>
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 text-start">
                {t('hr.balances.type')}
              </th>
              {columns.map(([key, label]) => (
                <th key={key} scope="col" className="p-2 text-end">
                  {t(label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.items.map((b) => (
              <tr key={b.leaveTypeId} className="border-t">
                <th scope="row" className="p-2 text-start font-normal">
                  <span className="font-medium">{b.code}</span> ·{' '}
                  {locale === 'bn' && b.nameBn ? b.nameBn : b.name}
                  {b.paid ? null : (
                    <Badge variant="outline" className="ms-2">
                      {t('hr.balances.unpaid')}
                    </Badge>
                  )}
                </th>
                {columns.map(([key]) => (
                  <td
                    key={key}
                    className={
                      key === 'available'
                        ? 'p-2 text-end font-semibold tabular-nums'
                        : 'p-2 text-end tabular-nums'
                    }
                  >
                    {days(b[key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canAdjust ? <AdjustForm data={data} /> : null}
    </>
  );
}

function AdjustForm({ data }: { data: LeaveBalancesResponse }) {
  const { t, locale } = useI18n();
  const adjust = useAdjustLeave();
  const [typeId, setTypeId] = useState(data.items[0]?.leaveTypeId ?? '');
  const [days, setDays] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const daysOk = /^-?\d{1,3}(\.[05])?$/.test(days.trim()) && Number(days) !== 0;

  // Not a <form>: the card sits inside the record page's form.
  const submit = () => {
    setError(null);
    if (!daysOk) return setError(t('hr.balances.daysInvalid'));
    if (!reason.trim()) return setError(t('hr.balances.reasonRequired'));
    adjust
      .mutateAsync({
        employeeId: data.employee.id,
        leaveTypeId: typeId,
        year: data.year,
        days: days.trim(),
        reason: reason.trim(),
      })
      .then((out) => {
        toast.success(
          t('hr.balances.adjustedToast', {
            available: formatNumber(out.available, { locale, maximumFractionDigits: 1 }),
          }),
        );
        setDays('');
        setReason('');
      })
      .catch((err: unknown) => setError(isApiError(err) ? err.message : t('errors.network')));
  };

  return (
    <div
      role="group"
      aria-labelledby="hr-adjust-h"
      className="flex flex-col gap-3 rounded-card border p-3"
    >
      <h4 id="hr-adjust-h" className="text-sm font-semibold">
        {t('hr.balances.adjustTitle')}
      </h4>
      <div className="grid gap-3 md:grid-cols-[1fr_8rem]">
        <FormField label={t('hr.balances.type')}>
          {(control) => (
            <NativeSelect {...control} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              {data.items.map((b) => (
                <option key={b.leaveTypeId} value={b.leaveTypeId}>
                  {b.code} · {locale === 'bn' && b.nameBn ? b.nameBn : b.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('hr.balances.days')} hint={t('hr.balances.daysHint')}>
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              value={days}
              onChange={(e) => setDays(e.target.value)}
            />
          )}
        </FormField>
      </div>
      <FormField label={t('hr.balances.reason')} error={error ?? undefined}>
        {(control) => (
          <Textarea
            {...control}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </FormField>
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={adjust.isPending}
        onClick={submit}
      >
        {adjust.isPending ? t('hr.balances.adjusting') : t('hr.balances.adjust')}
      </Button>
    </div>
  );
}
