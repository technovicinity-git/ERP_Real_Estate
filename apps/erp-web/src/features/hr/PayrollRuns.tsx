'use client';
// Payroll runs (P7-05; wireframe hr-payroll-run.md), menu HR ▸ Payroll runs: the company's
// runs newest month first, and "New run" — month, salary or festival bonus, posting date — with
// the checks before it (active employees, those without an approved salary, attendance imported,
// income-tax slabs for the year, a run that already exists, recurring adjustments carried).
import {
  isApiError,
  useCan,
  useCreatePayrollRun,
  useLoadTaxSlabs,
  usePayrollPrepare,
  usePayrollRuns,
} from '@nexus/api-client';
import { type PayrollRunSummary, todayIn } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  PageHeader,
  StatusBadge,
  type StatusTone,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { QueryState } from '../admin/common';
import { monthLabel } from './AttendanceMonth';

export const RUN_STATUS: Record<
  PayrollRunSummary['status'],
  { label: MessageKey; tone: StatusTone }
> = {
  draft: { label: 'hr.payroll.status.draft', tone: 'neutral' },
  pending_approval: { label: 'hr.payroll.status.pending', tone: 'warning' },
  approved: { label: 'hr.payroll.status.approved', tone: 'info' },
  posted: { label: 'hr.payroll.status.posted', tone: 'success' },
  paid: { label: 'hr.payroll.status.paid', tone: 'success' },
  cancelled: { label: 'hr.payroll.status.cancelled', tone: 'danger' },
};

/** "Salary" or the bonus's name. */
export function useRunTitle() {
  const { t, locale } = useI18n();
  return (run: Pick<PayrollRunSummary, 'period' | 'runType' | 'bonusName'>) =>
    run.runType === 'bonus'
      ? t('hr.payroll.bonusTitle', {
          name: run.bonusName ?? t('hr.payroll.type.bonus'),
          month: monthLabel(run.period, locale),
        })
      : t('hr.payroll.salaryTitle', { month: monthLabel(run.period, locale) });
}

/** Next month and the eleven before this one ("YYYY-MM"), newest first. */
function months(): string[] {
  const [y, m] = todayIn().split('-').map(Number) as [number, number];
  return Array.from({ length: 13 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  });
}

export function PayrollRuns() {
  const { t, locale } = useI18n();
  const canRead = useCan('hr.payroll_run.read');
  const canCreate = useCan('hr.payroll_run.create');
  const query = usePayrollRuns();
  const title = useRunTitle();
  const [creating, setCreating] = useState(false);
  const n = (v: number) => formatNumber(v, { locale });

  if (!canRead)
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState title={t('hr.payroll.noAccess')} headingLevel={1} />
      </div>
    );
  const newRun = canCreate ? (
    <Button type="button" onClick={() => setCreating(true)}>
      {t('hr.payroll.new')}
    </Button>
  ) : null;
  const runs = query.data?.runs ?? [];
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader
        title={t('hr.payroll.title')}
        description={t('hr.payroll.description')}
        primaryAction={newRun}
      />
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {runs.length === 0 ? (
          <EmptyState
            headingLevel={2}
            title={t('hr.payroll.empty')}
            description={t('hr.payroll.emptyDescription')}
            {...(newRun ? { action: newRun } : {})}
          />
        ) : (
          <div
            role="region"
            aria-label={t('hr.payroll.title')}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="relative overflow-x-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('hr.payroll.title')}</caption>
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('hr.payroll.col.run')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('hr.payroll.col.status')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('hr.payroll.col.employees')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('hr.payroll.col.net')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="p-2">
                      <Link
                        href={`/hr/payroll/runs/${r.id}`}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {title(r)}
                      </Link>
                      {r.needsRecompute && r.status === 'draft' ? (
                        <span className="ms-2 text-xs text-warning">
                          {t('hr.payroll.recomputeShort')}
                        </span>
                      ) : null}
                    </td>
                    <td className="p-2">
                      <StatusBadge tone={RUN_STATUS[r.status].tone}>
                        {t(RUN_STATUS[r.status].label)}
                      </StatusBadge>
                    </td>
                    <td className="p-2 text-end tabular-nums">{n(r.employeeCount)}</td>
                    <td className="p-2 text-end">
                      <MoneyText amount={r.totalNet} locale={locale} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryState>
      {creating ? <NewRunDialog onClose={() => setCreating(false)} /> : null}
    </div>
  );
}

function NewRunDialog({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const all = months();
  const [period, setPeriod] = useState(all[1]!);
  const [runType, setRunType] = useState<'salary' | 'bonus'>('salary');
  const [bonusName, setBonusName] = useState('');
  const [postingDate, setPostingDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const prepare = usePayrollPrepare(period, runType);
  const create = useCreatePayrollRun();
  const p = prepare.data;
  const n = (v: number) => formatNumber(v, { locale });

  const submit = () => {
    setError(null);
    if (runType === 'bonus' && !bonusName.trim()) return setError(t('hr.payroll.bonusNameNeeded'));
    create.mutate(
      {
        period,
        runType,
        ...(runType === 'bonus' ? { bonusName: bonusName.trim() } : {}),
        ...(postingDate ? { postingDate } : {}),
      },
      {
        onSuccess: ({ id }) => {
          toast.success(t('hr.payroll.created'));
          router.push(`/hr/payroll/runs/${id}`);
        },
        onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={t('shell.nav.close')} className="sm:max-w-xl">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('hr.payroll.new')}</DialogTitle>
            <DialogDescription>{t('hr.payroll.newDescription')}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('hr.payroll.month')}>
              {(control) => (
                <NativeSelect
                  {...control}
                  value={period}
                  onChange={(e) => setPeriod(e.target.value)}
                >
                  {all.map((m) => (
                    <option key={m} value={m}>
                      {monthLabel(m, locale)}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </FormField>
            <FormField label={t('hr.payroll.type')}>
              {(control) => (
                <NativeSelect
                  {...control}
                  value={runType}
                  onChange={(e) => setRunType(e.target.value as 'salary' | 'bonus')}
                >
                  <option value="salary">{t('hr.payroll.type.salary')}</option>
                  <option value="bonus">{t('hr.payroll.type.bonus')}</option>
                </NativeSelect>
              )}
            </FormField>
            {runType === 'bonus' ? (
              <FormField label={t('hr.payroll.bonusName')} hint={t('hr.payroll.bonusNameHint')}>
                {(control) => (
                  <Input
                    {...control}
                    value={bonusName}
                    maxLength={120}
                    onChange={(e) => setBonusName(e.target.value)}
                  />
                )}
              </FormField>
            ) : null}
            <FormField
              label={t('hr.payroll.postingDate')}
              hint={p ? t('hr.payroll.postingDateHint', { date: p.postingDate }) : undefined}
            >
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  value={postingDate}
                  onChange={(e) => setPostingDate(e.target.value)}
                />
              )}
            </FormField>
          </div>
          <QueryState
            isPending={prepare.isPending}
            error={prepare.error}
            onRetry={() => void prepare.refetch()}
          >
            {p ? <Checks prepare={p} n={n} /> : null}
          </QueryState>
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('workflow.cancel')}
            </Button>
            <Button
              type="submit"
              disabled={
                create.isPending || !p || Boolean(p.existingRunId) || p.activeEmployees === 0
              }
            >
              {create.isPending ? t('hr.payroll.creating') : t('hr.payroll.create')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Checks({
  prepare: p,
  n,
}: {
  prepare: NonNullable<ReturnType<typeof usePayrollPrepare>['data']>;
  n: (v: number) => string;
}) {
  const { t } = useI18n();
  const canLoadSlabs = useCan('hr.tax_slab.create');
  const load = useLoadTaxSlabs();
  return (
    <section aria-label={t('hr.payroll.checks')} className="flex flex-col gap-2 text-sm">
      <h3 className="font-medium">{t('hr.payroll.checks')}</h3>
      {p.existingRunId ? (
        <InlineAlert tone="warning">
          {t('hr.payroll.exists')}{' '}
          <Link
            href={`/hr/payroll/runs/${p.existingRunId}`}
            className="font-medium underline underline-offset-4"
          >
            {t('hr.payroll.openRun')}
          </Link>
        </InlineAlert>
      ) : null}
      <ul className="flex flex-col gap-1">
        <li>{t('hr.payroll.check.active', { count: n(p.activeEmployees) })}</li>
        {p.runType === 'salary' && p.attendanceFeature ? (
          <li>
            {t('hr.payroll.check.attendance', {
              count: n(p.attendanceEmployees),
              total: n(p.activeEmployees),
            })}
          </li>
        ) : null}
        {p.recurringAdjustments > 0 ? (
          <li>{t('hr.payroll.check.recurring', { count: n(p.recurringAdjustments) })}</li>
        ) : null}
      </ul>
      {p.withoutSalary.length > 0 ? (
        <InlineAlert tone="warning">
          {t('hr.payroll.check.withoutSalary', { count: n(p.withoutSalary.length) })}{' '}
          {p.withoutSalary
            .slice(0, 5)
            .map((e) => `${e.code} ${e.name}`)
            .join(', ')}
          {p.withoutSalary.length > 5 ? '…' : ''}
        </InlineAlert>
      ) : null}
      {p.taxSlabsMissing ? (
        <InlineAlert tone="warning">
          <span className="flex flex-wrap items-center gap-2">
            {t('hr.payroll.check.noSlabs', { year: p.incomeYear })}
            {canLoadSlabs ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={load.isPending}
                onClick={() =>
                  load.mutate(p.incomeYear, {
                    onSuccess: (r) =>
                      toast.success(t('hr.payroll.slabsLoaded', { count: n(r.added) })),
                    onError: (e) => toast.error(isApiError(e) ? e.message : t('errors.network')),
                  })
                }
              >
                {t('hr.payroll.loadSlabs')}
              </Button>
            ) : null}
          </span>
        </InlineAlert>
      ) : null}
    </section>
  );
}
