'use client';
// Employee service record (`hr.EmployeeHistory`, P7-01; hr-payroll.md "HR"): on the employee
// form's Service record tab. Joining and every lifecycle event (confirmation, promotion,
// transfer, increment, separation) with its date, status and what it changed. Read-only: the
// job fields change only through approved events.
import { isApiError, useCan, useEmployeeHistory } from '@nexus/api-client';
import type { EmployeeHistoryResponse } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';

type Entry = EmployeeHistoryResponse['entries'][number];

const TYPE: Record<Entry['type'], MessageKey> = {
  joined: 'hr.history.type.joined',
  confirmation: 'hr.history.type.confirmation',
  promotion: 'hr.history.type.promotion',
  transfer: 'hr.history.type.transfer',
  increment: 'hr.history.type.increment',
  separation: 'hr.history.type.separation',
};

const FIELD: Record<Entry['changes'][number]['field'], MessageKey> = {
  designation: 'hr.history.field.designation',
  grade: 'hr.history.field.grade',
  department: 'hr.history.field.department',
  posting: 'hr.history.field.posting',
  gross: 'hr.history.field.gross',
  lastWorkingDay: 'hr.history.field.lastWorkingDay',
};

const STATUS: Record<string, MessageKey> = {
  draft: 'hr.status.draft',
  pending_approval: 'hr.status.pendingApproval',
  approved: 'hr.status.approved',
  cancelled: 'hr.status.cancelled',
};

export function EmployeeHistory({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('hr.event.read');
  const query = useEmployeeHistory(canRead ? id : null);

  if (!id) return <p className="text-sm text-muted-foreground">{t('hr.history.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('hr.history.noAccess')}</p>;
  if (query.error && isApiError(query.error) && query.error.status === 404)
    return <p className="text-sm text-muted-foreground">{t('hr.history.saveFirst')}</p>;
  return (
    <QueryState
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {query.data ? <Timeline data={query.data} /> : null}
    </QueryState>
  );
}

function Timeline({ data }: { data: EmployeeHistoryResponse }) {
  const { t, locale } = useI18n();
  const canCreate = useCan('hr.event.create');
  const value = (field: Entry['changes'][number]['field'], v: string | null) => {
    if (v === null) return '—';
    if (field === 'gross') return formatNumber(v, { locale, minimumFractionDigits: 2 });
    if (field === 'lastWorkingDay') return formatDate(v, { locale });
    return v;
  };
  return (
    <section aria-labelledby="hr-history-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="hr-history-h" className="text-base font-semibold">
          {t('hr.history.title')}
        </h3>
        {canCreate && data.employee.status === 'active' ? (
          <Link
            href="/e/hr_payroll/employee_event/new"
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            {t('hr.history.newEvent')}
          </Link>
        ) : null}
      </div>
      <ol className="flex flex-col gap-2">
        {data.entries.map((e, i) => (
          <li key={e.id ?? `joined-${i}`} className="rounded-card border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t(TYPE[e.type])}</span>
              <span className="text-sm text-muted-foreground">
                {formatDate(e.effectiveDate, { locale })}
              </span>
              {e.id ? (
                <Link
                  href={`/e/hr_payroll/employee_event/${e.id}`}
                  className="text-sm text-primary underline-offset-4 hover:underline"
                >
                  {e.docNo ?? t('hr.history.open')}
                </Link>
              ) : null}
              {e.type !== 'joined' ? (
                <Badge variant={e.status === 'approved' ? 'secondary' : 'outline'}>
                  {STATUS[e.status] ? t(STATUS[e.status]!) : e.status}
                </Badge>
              ) : null}
            </div>
            {e.changes.length > 0 ? (
              <dl className="mt-2 grid gap-1 text-sm sm:grid-cols-[auto_1fr]">
                {e.changes.map((c) => (
                  <div key={c.field} className="contents">
                    <dt className="text-muted-foreground">{t(FIELD[c.field])}</dt>
                    <dd>
                      {c.from === null
                        ? value(c.field, c.to)
                        : t('hr.history.change', {
                            from: value(c.field, c.from),
                            to: value(c.field, c.to),
                          })}
                    </dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {e.reason ? <p className="mt-1 text-sm text-muted-foreground">{e.reason}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}
