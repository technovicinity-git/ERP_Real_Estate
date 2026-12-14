'use client';
// An employee's salary (`hr.EmployeeSalary`, P7-04; hr-payroll.md "Payroll"): on the employee
// form's Bank and pay tab. The salary in force with its breakdown (earnings, deductions, net)
// and every salary on record — assigned by hand or made by an approved increment. The gross on
// the employee record follows the approved salary; a new one is assigned (and approved) here.
import { isApiError, useCan, useEmployeeSalary } from '@nexus/api-client';
import type { EmployeeSalaryResponse } from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, MoneyText, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';

type Status = EmployeeSalaryResponse['history'][number]['status'];
const STATUS: Record<Status, MessageKey> = {
  draft: 'hr.salary.status.draft',
  pending_approval: 'hr.salary.status.pending',
  approved: 'hr.salary.status.approved',
  cancelled: 'hr.salary.status.cancelled',
};

export function EmployeeSalary({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('hr.salary.read');
  const query = useEmployeeSalary(canRead ? id : null);

  // Without the salary permission the card stays out of the way (pay is sensitive).
  if (!id || !canRead) return null;
  if (query.error && isApiError(query.error) && query.error.status === 404) return null;
  return (
    <section aria-labelledby="hr-salary-h" className="flex flex-col gap-3">
      <h3 id="hr-salary-h" className="text-base font-semibold">
        {t('hr.salary.title')}
      </h3>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data ? <SalaryView data={query.data} /> : null}
      </QueryState>
    </section>
  );
}

function SalaryView({ data }: { data: EmployeeSalaryResponse }) {
  const { t, locale } = useI18n();
  const canAssign = useCan('hr.salary.create');
  const c = data.current;
  const name = (l: { name: string; nameBn: string | null }) =>
    locale === 'bn' && l.nameBn ? l.nameBn : l.name;
  return (
    <>
      {c ? (
        <div className="flex flex-col gap-2 rounded-card border p-3">
          <p className="text-sm text-muted-foreground">
            {t('hr.salary.inForce', {
              date: formatDate(c.effectiveFrom, { locale }),
              docNo: c.docNo ?? '—',
            })}
          </p>
          <div
            role="region"
            aria-label={t('hr.salary.breakdown')}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="relative overflow-x-auto"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('hr.salary.breakdown')}</caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-1 text-start">
                    {t('hr.salary.component')}
                  </th>
                  <th scope="col" className="p-1 text-end">
                    {t('hr.salary.earning')}
                  </th>
                  <th scope="col" className="p-1 text-end">
                    {t('hr.salary.deduction')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {c.lines
                  .filter((l) => l.amount !== '0.00')
                  .map((l) => (
                    <tr key={l.code} className="border-t">
                      <th scope="row" className="p-1 text-start font-normal">
                        {name(l)}
                      </th>
                      <td className="p-1 text-end tabular-nums">
                        {l.kind === 'earning' ? (
                          <MoneyText amount={l.amount} locale={locale} />
                        ) : null}
                      </td>
                      <td className="p-1 text-end tabular-nums">
                        {l.kind === 'deduction' ? (
                          <MoneyText amount={l.amount} locale={locale} />
                        ) : null}
                      </td>
                    </tr>
                  ))}
              </tbody>
              <tfoot className="font-semibold">
                <tr className="border-t">
                  <th scope="row" className="p-1 text-start">
                    {t('hr.salary.totals')}
                  </th>
                  <td className="p-1 text-end tabular-nums">
                    <MoneyText amount={c.earnings} locale={locale} />
                  </td>
                  <td className="p-1 text-end tabular-nums">
                    <MoneyText amount={c.deductions} locale={locale} />
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="p-1 text-start">
                    {t('hr.salary.net')}
                  </th>
                  <td className="p-1 text-end tabular-nums" colSpan={2}>
                    <MoneyText amount={c.net} locale={locale} />
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">{t('hr.salary.payrollNote')}</p>
        </div>
      ) : (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('hr.salary.none')}
        </p>
      )}
      {data.history.length > 0 ? (
        <ul
          className="flex flex-col divide-y rounded-card border text-sm"
          aria-label={t('hr.salary.history')}
        >
          {data.history.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
              <span className="flex flex-col">
                <Link
                  href={`/e/hr_payroll/employee_salary/${h.id}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {h.docNo ?? t('hr.salary.draftNo')}
                </Link>
                <span className="text-xs text-muted-foreground">
                  {formatDate(h.effectiveFrom, { locale })} · {h.structure}
                  {h.source === 'increment' ? ` · ${t('hr.salary.fromIncrement')}` : ''}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <MoneyText amount={h.gross} locale={locale} />
                <Badge variant={h.current ? 'default' : 'outline'}>
                  {h.current ? t('hr.salary.current') : t(STATUS[h.status])}
                </Badge>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {canAssign ? (
        <Link
          href="/e/hr_payroll/employee_salary/new"
          className="self-start text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('hr.salary.assign')}
        </Link>
      ) : null}
    </>
  );
}
