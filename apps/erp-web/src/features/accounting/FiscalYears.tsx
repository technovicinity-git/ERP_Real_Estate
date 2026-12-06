'use client';
// Fiscal years and periods (08-MODULES/accounting.md §1, P4-01): lock a period to stop postings
// into it (and unlock with the same key), open the next fiscal year, and — for a company
// without books — set them up from the "Real Estate BD" template (chart of accounts, this
// fiscal year, posting-account mappings, voucher number series). List pattern (14 §4).
import {
  useAccountingSetup,
  useAccountPicker,
  useCan,
  useCreateFiscalYear,
  useFiscalYears,
  useLockPeriod,
} from '@nexus/api-client';
import { addDays } from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  EmptyState,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';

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
              </h2>
              <div className="overflow-x-auto rounded-card border">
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
    </div>
  );
}
