'use client';
// Fiscal years and periods (08-MODULES/accounting.md §1, P4-01): lock a period to stop postings
// into it (and unlock with the same key), open the next fiscal year, and — for a company
// without books — set them up from the "Real Estate BD" template (chart of accounts, this
// fiscal year, posting-account mappings, voucher number series). Year-end close (P4-08): the
// closing journal brings income and expense to retained earnings, the year locks and the next
// one opens; reopen (with a reason) reverses it. List pattern (14 §4).
import {
  isApiError,
  useAccountingSetup,
  useAccountPicker,
  useCan,
  useCloseFiscalYear,
  useCreateFiscalYear,
  useFiscalYears,
  useLockPeriod,
  useReopenFiscalYear,
} from '@nexus/api-client';
import { addDays, type FiscalYear } from '@nexus/contracts';
import { formatMoney } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  InlineAlert,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  toast,
} from '@nexus/ui';
import { type FormEvent, useId, useState } from 'react';

import { ErrorAlert, QueryState } from '../admin/common';

export function FiscalYears() {
  const { t, locale } = useI18n();
  const years = useFiscalYears();
  const accounts = useAccountPicker();
  const lock = useLockPeriod();
  const create = useCreateFiscalYear();
  const setup = useAccountingSetup();
  const canLock = useCan('acc.period.lock');
  const canSetup = useCan('acc.account.create');
  const canClose = useCan('acc.period.close');
  const [yearDialog, setYearDialog] = useState<{
    kind: 'close' | 'reopen';
    year: FiscalYear;
  } | null>(null);
  const noBooks = accounts.data !== undefined && accounts.data.length === 0;
  const last = years.data?.at(-1);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <PageHeader
        title={t('acc.periods.title')}
        description={t('acc.periods.description')}
        actions={
          last && canLock ? (
            <Button
              size="sm"
              variant="outline"
              disabled={create.isPending}
              onClick={() =>
                create.mutate(addDays(last.endDate, 1), {
                  onSuccess: () => toast.success(t('acc.periods.yearOpened')),
                })
              }
            >
              {t('acc.periods.openNext')}
            </Button>
          ) : null
        }
      />
      <ErrorAlert error={lock.error ?? create.error ?? setup.error} />
      {noBooks ? (
        <EmptyState
          title={t('acc.setup.title')}
          description={t('acc.setup.description')}
          action={
            canSetup ? (
              <Button
                disabled={setup.isPending}
                onClick={() =>
                  setup.mutate('real_estate_bd', {
                    onSuccess: (r) =>
                      toast.success(t('acc.setup.done', { accounts: r.accountsCreated })),
                  })
                }
              >
                {t('acc.setup.action')}
              </Button>
            ) : null
          }
        />
      ) : null}
      <QueryState
        isPending={years.isPending}
        error={years.error}
        onRetry={() => void years.refetch()}
      >
        {years.data?.length === 0 && !noBooks ? (
          <EmptyState title={t('acc.periods.empty')} description={t('acc.periods.emptyHint')} />
        ) : null}
        {(years.data ?? [])
          .slice()
          .reverse()
          .map((y) => (
            <section key={y.id} aria-labelledby={`fy-${y.id}`} className="flex flex-col gap-2">
              <h2 id={`fy-${y.id}`} className="flex items-center gap-2 text-base font-semibold">
                {t('acc.periods.year', { name: y.name })}
                <Badge variant={y.status === 'open' ? 'secondary' : 'outline'}>
                  {t(`acc.periods.status.${y.status}`)}
                </Badge>
                {canClose ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="ms-auto"
                    onClick={() =>
                      setYearDialog({ kind: y.status === 'open' ? 'close' : 'reopen', year: y })
                    }
                  >
                    {y.status === 'open'
                      ? t('acc.yearEnd.close', { name: y.name })
                      : t('acc.yearEnd.reopen', { name: y.name })}
                  </Button>
                ) : null}
              </h2>
              <div className="relative overflow-x-auto rounded-card border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('acc.periods.period')}</TableHead>
                      <TableHead scope="col" className="hidden md:table-cell">
                        {t('acc.periods.from')}
                      </TableHead>
                      <TableHead scope="col" className="hidden md:table-cell">
                        {t('acc.periods.to')}
                      </TableHead>
                      <TableHead scope="col">{t('acc.periods.state')}</TableHead>
                      <TableHead scope="col">
                        <span className="sr-only">{t('acc.periods.actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {y.periods.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell className="font-medium">{p.name}</TableCell>
                        <TableCell className="hidden md:table-cell">
                          <DateText value={p.startDate} locale={locale} mode="date" />
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <DateText value={p.endDate} locale={locale} mode="date" />
                        </TableCell>
                        <TableCell>
                          <Badge variant={p.locked ? 'outline' : 'secondary'}>
                            {p.locked ? t('acc.periods.locked') : t('acc.periods.open')}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-end">
                          {canLock ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={lock.isPending}
                              onClick={() =>
                                lock.mutate(
                                  { id: p.id, locked: !p.locked },
                                  {
                                    onSuccess: () =>
                                      toast.success(
                                        t(
                                          p.locked
                                            ? 'acc.periods.unlockedToast'
                                            : 'acc.periods.lockedToast',
                                          { name: p.name },
                                        ),
                                      ),
                                  },
                                )
                              }
                            >
                              {p.locked
                                ? t('acc.periods.unlock', { name: p.name })
                                : t('acc.periods.lock', { name: p.name })}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </section>
          ))}
      </QueryState>
      <Dialog open={yearDialog !== null} onOpenChange={(open) => !open && setYearDialog(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
          {yearDialog ? (
            <YearEndDialog
              kind={yearDialog.kind}
              year={yearDialog.year}
              onDone={() => setYearDialog(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function YearEndDialog({
  kind,
  year,
  onDone,
}: {
  kind: 'close' | 'reopen';
  year: FiscalYear;
  onDone: () => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const close = useCloseFiscalYear();
  const reopen = useReopenFiscalYear();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const pending = close.isPending || reopen.isPending;
  const failed = (e: unknown) => setError(isApiError(e) ? e.message : t('errors.network'));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (kind === 'close') {
      close.mutate(year.id, {
        onSuccess: (r) => {
          toast.success(
            t('acc.yearEnd.closed', {
              name: year.name,
              profit: formatMoney(r.netProfit, { locale }),
            }),
          );
          onDone();
        },
        onError: failed,
      });
      return;
    }
    if (!reason.trim()) {
      setError(t('form.required'));
      document.getElementById(`${id}-reason`)?.focus();
      return;
    }
    reopen.mutate(
      { id: year.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(t('acc.yearEnd.reopened', { name: year.name }));
          onDone();
        },
        onError: failed,
      },
    );
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>
          {t(kind === 'close' ? 'acc.yearEnd.closeTitle' : 'acc.yearEnd.reopenTitle', {
            name: year.name,
          })}
        </DialogTitle>
        <DialogDescription>
          {t(kind === 'close' ? 'acc.yearEnd.closeHelp' : 'acc.yearEnd.reopenHelp', {
            date: year.endDate,
          })}
        </DialogDescription>
      </DialogHeader>
      {kind === 'close' ? (
        <ul className="list-disc ps-5 text-sm text-muted-foreground">
          <li>{t('acc.yearEnd.step1')}</li>
          <li>{t('acc.yearEnd.step2')}</li>
          <li>{t('acc.yearEnd.step3')}</li>
        </ul>
      ) : (
        <FormField
          id={`${id}-reason`}
          label={t('acc.yearEnd.reason')}
          {...(error === t('form.required') ? { error } : {})}
        >
          {(p) => (
            <Textarea {...p} rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}
        </FormField>
      )}
      {error && error !== t('form.required') ? (
        <InlineAlert tone="danger">{error}</InlineAlert>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button
          type="submit"
          variant={kind === 'close' ? 'default' : 'destructive'}
          disabled={pending}
        >
          {pending
            ? t('admin.saving')
            : t(kind === 'close' ? 'acc.yearEnd.confirmClose' : 'acc.yearEnd.confirmReopen')}
        </Button>
      </DialogFooter>
    </form>
  );
}
