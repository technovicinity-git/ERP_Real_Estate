'use client';
// Fixed assets (08-MODULES/accounting.md §6, P4-08): the register with cost, accumulated
// depreciation and book value; monthly depreciation (the daily job posts last month in Auto
// mode; "Run depreciation" posts any month, once); disposal books the gain or loss. Assets
// themselves are added and edited on the generic entity form. List pattern (14 §4).
import {
  isApiError,
  useAccountPicker,
  useCan,
  useDisposeAsset,
  useFixedAssets,
  useRunDepreciation,
} from '@nexus/api-client';
import { addMonths, Decimal, type FixedAsset, todayIn } from '@nexus/contracts';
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
  Input,
  MoneyText,
  NativeSelect,
  PageHeader,
  StatCard,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, useId, useState } from 'react';

import { QueryState } from '../admin/common';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const num = 'text-end tabular-nums';
const STATUS_TONE = {
  active: 'secondary',
  fully_depreciated: 'outline',
  disposed: 'destructive',
} as const;

export function FixedAssets() {
  const { t, locale } = useI18n();
  const assets = useFixedAssets();
  const canCreate = useCan('acc.asset.create');
  const canRun = useCan('acc.asset.depreciate');
  const canDispose = useCan('acc.asset.dispose');
  const [dialog, setDialog] = useState<
    { kind: 'run' } | { kind: 'dispose'; asset: FixedAsset } | null
  >(null);
  const data = assets.data;
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('acc.assets.title')}
        description={t('acc.assets.description')}
        actions={
          <div className="flex gap-2">
            {canRun ? (
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: 'run' })}>
                {t('acc.assets.run')}
              </Button>
            ) : null}
            {canCreate ? (
              <Button size="sm" asChild>
                <Link href="/e/accounting/asset/new">{t('acc.assets.add')}</Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <QueryState
        isPending={assets.isPending}
        error={assets.error}
        onRetry={() => void assets.refetch()}
      >
        {data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard
                label={t('acc.assets.cost')}
                value={<MoneyText amount={data.totals.cost} locale={locale} />}
              />
              <StatCard
                label={t('acc.assets.accumulated')}
                value={<MoneyText amount={data.totals.accumulated} locale={locale} />}
              />
              <StatCard
                label={t('acc.assets.bookValue')}
                value={<MoneyText amount={data.totals.bookValue} locale={locale} />}
              />
            </div>
            {data.items.length === 0 ? (
              <EmptyState
                title={t('acc.assets.empty')}
                description={t('acc.assets.emptyHint')}
                action={
                  canCreate ? (
                    <Button asChild>
                      <Link href="/e/accounting/asset/new">{t('acc.assets.add')}</Link>
                    </Button>
                  ) : null
                }
              />
            ) : (
              <section aria-labelledby="assets-register" className="flex flex-col gap-2">
                <h2 id="assets-register" className="text-base font-semibold">
                  {t('acc.assets.register')}
                </h2>
                <div className="relative overflow-x-auto rounded-card border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">{t('acc.assets.asset')}</TableHead>
                        <TableHead scope="col" className="hidden md:table-cell">
                          {t('acc.assets.acquired')}
                        </TableHead>
                        <TableHead scope="col" className={num}>
                          {t('acc.assets.cost')}
                        </TableHead>
                        <TableHead scope="col" className={`${num} hidden md:table-cell`}>
                          {t('acc.assets.accumulated')}
                        </TableHead>
                        <TableHead scope="col" className={num}>
                          {t('acc.assets.bookValue')}
                        </TableHead>
                        <TableHead scope="col">{t('acc.assets.status')}</TableHead>
                        <TableHead scope="col">
                          <span className="sr-only">{t('acc.periods.actions')}</span>
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.items.map((a) => (
                        <TableRow key={a.id}>
                          <TableCell>
                            <Link
                              href={`/e/accounting/asset/${a.id}`}
                              className="font-medium underline-offset-2 hover:underline"
                            >
                              {a.code} {a.name}
                            </Link>
                            {a.category ? (
                              <span className="block text-xs text-muted-foreground">
                                {a.category}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <DateText value={a.acquiredOn} locale={locale} mode="date" />
                          </TableCell>
                          <TableCell className={num}>
                            <MoneyText amount={a.cost} locale={locale} />
                          </TableCell>
                          <TableCell className={`${num} hidden md:table-cell`}>
                            <MoneyText amount={a.accumulatedDepreciation} locale={locale} />
                          </TableCell>
                          <TableCell className={num}>
                            <MoneyText amount={a.bookValue} locale={locale} />
                          </TableCell>
                          <TableCell>
                            <Badge variant={STATUS_TONE[a.status]}>
                              {t(
                                `acc.assets.statuses.${a.status === 'fully_depreciated' ? 'fullyDepreciated' : a.status}`,
                              )}
                            </Badge>
                            {a.depreciatedTo && a.status !== 'disposed' ? (
                              <span className="block text-xs text-muted-foreground">
                                {t('acc.assets.upTo')}{' '}
                                <DateText value={a.depreciatedTo} locale={locale} mode="date" />
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="text-end">
                            {canDispose && a.status !== 'disposed' ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => setDialog({ kind: 'dispose', asset: a })}
                              >
                                {t('acc.assets.dispose', { code: a.code })}
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </section>
            )}
            <section aria-labelledby="assets-runs" className="flex flex-col gap-2">
              <h2 id="assets-runs" className="text-base font-semibold">
                {t('acc.assets.runs')}
              </h2>
              {data.runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('acc.assets.noRuns')}</p>
              ) : (
                <div className="relative overflow-x-auto rounded-card border">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead scope="col">{t('acc.assets.month')}</TableHead>
                        <TableHead scope="col">{t('acc.assets.voucher')}</TableHead>
                        <TableHead scope="col" className={`${num} hidden sm:table-cell`}>
                          {t('acc.assets.count')}
                        </TableHead>
                        <TableHead scope="col" className={num}>
                          {t('acc.assets.amount')}
                        </TableHead>
                        <TableHead scope="col" className="hidden sm:table-cell">
                          {t('acc.assets.trigger')}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.runs.map((r) => (
                        <TableRow key={r.id}>
                          <TableCell>{r.periodMonth.slice(0, 7)}</TableCell>
                          <TableCell>
                            {r.voucherId ? (
                              <Link
                                href={`/e/accounting/voucher/${r.voucherId}`}
                                className="underline-offset-2 hover:underline"
                              >
                                {r.docNo}
                              </Link>
                            ) : null}
                          </TableCell>
                          <TableCell className={`${num} hidden sm:table-cell`}>
                            {r.assetCount}
                          </TableCell>
                          <TableCell className={num}>
                            <MoneyText amount={r.total} locale={locale} />
                          </TableCell>
                          <TableCell className="hidden sm:table-cell">
                            {t(`acc.assets.triggers.${r.trigger}`)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}
            </section>
          </>
        ) : null}
      </QueryState>
      <Dialog open={dialog !== null} onOpenChange={(open) => !open && setDialog(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
          {dialog?.kind === 'run' ? <RunDialog onDone={() => setDialog(null)} /> : null}
          {dialog?.kind === 'dispose' ? (
            <DisposeDialog asset={dialog.asset} onDone={() => setDialog(null)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function RunDialog({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const id = useId();
  const run = useRunDepreciation();
  const [month, setMonth] = useState(() =>
    addMonths(`${todayIn().slice(0, 7)}-01`, -1).slice(0, 7),
  );
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{4}-\d{2}$/.test(month)) {
      setError(t('form.required'));
      return;
    }
    run.mutate(month, {
      onSuccess: (r) => {
        if (r.skipped === 'nothing_due') toast.info(t('acc.assets.nothingDue', { month }));
        else if (r.skipped === 'already_run')
          toast.info(t('acc.assets.alreadyRun', { month, docNo: r.run?.docNo ?? '' }));
        else toast.success(t('acc.assets.posted', { month, docNo: r.run?.docNo ?? '' }));
        onDone();
      },
      onError: (err) => setError(isApiError(err) ? err.message : t('errors.network')),
    });
  };
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('acc.assets.runTitle')}</DialogTitle>
        <DialogDescription>{t('acc.assets.runHelp')}</DialogDescription>
      </DialogHeader>
      <FormField id={`${id}-month`} label={t('acc.assets.month')}>
        {(p) => (
          <Input {...p} type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        )}
      </FormField>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={run.isPending}>
          {run.isPending ? t('admin.saving') : t('acc.assets.runSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}

function DisposeDialog({ asset, onDone }: { asset: FixedAsset; onDone: () => void }) {
  const { t, locale } = useI18n();
  const id = useId();
  const dispose = useDisposeAsset();
  const picker = useAccountPicker();
  const [date, setDate] = useState(() =>
    asset.depreciatedTo && asset.depreciatedTo > todayIn() ? asset.depreciatedTo : todayIn(),
  );
  const [proceeds, setProceeds] = useState('');
  const [accountId, setAccountId] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const valid = proceeds.trim() === '' || MONEY.test(proceeds.trim());
  const gain = valid ? new Decimal(proceeds.trim() || '0').minus(asset.bookValue).toFixed(2) : null;
  const accounts = (picker.data ?? []).filter(
    (a) => !a.isGroup && a.active && a.control === 'none',
  );
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!date) found['date'] = t('form.required');
    if (!valid) found['proceeds'] = t('acc.cheques.amountInvalid');
    if (valid && new Decimal(proceeds.trim() || '0').gt(0) && !accountId)
      found['proceedsAccountId'] = t('form.required');
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    dispose.mutate(
      {
        id: asset.id,
        body: {
          date,
          proceeds: proceeds.trim() || '0',
          proceedsAccountId: accountId || null,
          version: asset.version,
        },
      },
      {
        onSuccess: (r) => {
          toast.success(t('acc.assets.disposed', { code: asset.code, docNo: r.docNo }));
          onDone();
        },
        onError: (err) => {
          if (isApiError(err) && err.details?.length) {
            const mapped: Record<string, string> = {};
            for (const d of err.details) mapped[d.path] = d.message;
            setErrors(mapped);
          }
          setFailure(isApiError(err) ? err.message : t('errors.network'));
        },
      },
    );
  };
  const err = (k: string) => (errors[k] ? { error: errors[k] } : {});
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{t('acc.assets.disposeTitle', { code: asset.code })}</DialogTitle>
        <DialogDescription>
          {t('acc.assets.disposeHelp')}{' '}
          <span className="whitespace-nowrap">
            {t('acc.assets.bookValue')}: <MoneyText amount={asset.bookValue} locale={locale} />
          </span>
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`${id}-date`} label={t('acc.assets.disposedOn')} {...err('date')}>
          {(p) => (
            <Input {...p} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          )}
        </FormField>
        <FormField
          id={`${id}-proceeds`}
          label={t('acc.assets.proceeds')}
          hint={t('acc.assets.proceedsHint')}
          {...err('proceeds')}
        >
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={proceeds}
              onChange={(e) => setProceeds(e.target.value)}
            />
          )}
        </FormField>
        <div className="sm:col-span-2">
          <FormField
            id={`${id}-proceedsAccountId`}
            label={t('acc.assets.proceedsAccount')}
            {...err('proceedsAccountId')}
          >
            {(p) => (
              <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">{t('acc.assets.chooseAccount')}</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        </div>
      </div>
      {gain !== null ? (
        <p className="text-sm" aria-live="polite">
          {new Decimal(gain).gte(0) ? t('acc.assets.gain') : t('acc.assets.loss')}:{' '}
          <MoneyText amount={gain.replace(/^-/, '')} locale={locale} />
        </p>
      ) : null}
      {failure ? <InlineAlert tone="danger">{failure}</InlineAlert> : null}
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" variant="destructive" disabled={dispose.isPending}>
          {dispose.isPending ? t('admin.saving') : t('acc.assets.disposeSubmit')}
        </Button>
      </DialogFooter>
    </form>
  );
}
