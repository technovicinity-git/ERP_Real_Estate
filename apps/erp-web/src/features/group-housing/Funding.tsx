'use client';
// The project's joint account (P5b-08, wireframe gh-joint-account-dashboard): balance,
// committed, available and runway; this month's collection; the reconciliation status with
// "Run now"; collection of the last 12 months (chart with a table toggle); recent movements;
// recording a deposit (member of the roster, dues pre-filled, months it pays shown after
// saving). Also the monthly collection grid and the member ledger.
import {
  isApiError,
  useCan,
  useCancelDeposit,
  useCollectionGrid,
  useDepositOptions,
  useFundingDashboard,
  useMemberLedger,
  useRecordDeposit,
  useRunReconciliation,
} from '@nexus/api-client';
import { type Deposit, DEPOSIT_MODES, type FundingDashboard, todayIn } from '@nexus/contracts';
import { formatDate, formatDateTime, formatMoney, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  Chart,
  Dialog,
  DialogContent,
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
  Skeleton,
  StatCard,
  StatusBadge,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import {
  errorText,
  Failed,
  fieldErrors,
  Loading,
  monthLabel,
  ProjectTabs,
  ReasonDialog,
  Section,
} from './Planning';
import { PAYMENT_MODE } from './UnitSalePage';

const CHECK: Record<'a' | 'b' | 'c', MessageKey> = {
  a: 'gh.fund.checkA',
  b: 'gh.fund.checkB',
  c: 'gh.fund.checkC',
};
const ITEM: Record<string, MessageKey> = {
  deposit_without_voucher: 'gh.fund.itemNoVoucher',
  voucher_without_deposit: 'gh.fund.itemNoDeposit',
  amount_mismatch: 'gh.fund.itemMismatch',
  other_movement: 'gh.fund.itemOther',
  no_member: 'gh.fund.itemNoMember',
};
const MOVE: Record<string, MessageKey> = {
  deposit: 'gh.fund.moveDeposit',
  expense: 'gh.fund.moveExpense',
  transfer: 'gh.fund.moveTransfer',
  other: 'gh.fund.moveOther',
};

/** The installment money receipt (EN/BN, office and member copies) in a new tab. */
function printReceipt(id: string, locale: string) {
  window.open(
    `/api/v1/print/gh_deposit_receipt/group_housing.deposit/${id}/preview?locale=${locale}`,
    '_blank',
    'noopener',
  );
}

export function FundingPage({ projectId }: { projectId: string }) {
  const dash = useFundingDashboard(projectId);
  if (dash.isPending) return <Loading />;
  if (dash.error || !dash.data)
    return <Failed error={dash.error} retry={() => void dash.refetch()} />;
  return (
    <Dashboard d={dash.data} refresh={() => void dash.refetch()} refreshing={dash.isFetching} />
  );
}

function Dashboard({
  d,
  refresh,
  refreshing,
}: {
  d: FundingDashboard;
  refresh: () => void;
  refreshing: boolean;
}) {
  const { t, locale } = useI18n();
  const canDeposit = useCan('gh.deposit.create') && !d.book.closedAt;
  const canRun = useCan('gh.reconcile.run');
  const run = useRunReconciliation(d.project.id);
  const [recording, setRecording] = useState(false);
  const depositButton = useRef<HTMLButtonElement>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} highlightNegative />;
  const fm = (v: string) => formatMoney(v, { locale });
  // Keyboard: D = record deposit, G = collection grid, R = refresh.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'd' && canDeposit) setRecording(true);
      else if (k === 'r') refresh();
      else if (k === 'g')
        window.location.assign(`/group-housing/funding/${d.project.id}/collection`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const negative = Number(d.available) < 0;
  const pct =
    Number(d.month.expected) > 0
      ? Math.min(100, Math.round((Number(d.month.paid) / Number(d.month.expected)) * 100))
      : 0;
  const r = d.reconciliation;
  const empty = d.balance === '0.00' && !d.movements.length;
  return (
    <div className="flex flex-col gap-4 pb-16 md:pb-0">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/group-housing/funding"
            label={t('gh.pick.funding')}
            linkComponent={Link}
          />
        }
        title={t('gh.fund.title', { name: d.project.name })}
        description={t('gh.fund.asOf', {
          book: d.book.code,
          time: formatDateTime(d.asOf, { locale }),
        })}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={refresh}
              disabled={refreshing}
              aria-keyshortcuts="R"
            >
              {refreshing ? t('state.loading') : t('gh.fund.refresh')}
            </Button>
            <Button asChild variant="outline">
              <Link
                href={`/group-housing/funding/${d.project.id}/collection`}
                aria-keyshortcuts="G"
              >
                {t('gh.fund.grid')}
              </Link>
            </Button>
            {canDeposit ? (
              <Button
                ref={depositButton}
                type="button"
                onClick={() => setRecording(true)}
                aria-keyshortcuts="D"
                className="hidden md:inline-flex"
              >
                {t('gh.fund.record')}
              </Button>
            ) : null}
          </div>
        }
      />
      <ProjectTabs projectId={d.project.id} current="funding" />
      {d.book.closedAt ? (
        <InlineAlert tone="info">
          {t('gh.fund.closed', { date: formatDate(d.book.closedAt, { locale }) })}
        </InlineAlert>
      ) : null}
      {empty ? <InlineAlert tone="info">{t('gh.fund.empty')}</InlineAlert> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          href={`/group-housing/funding/${d.project.id}/collection`}
          className="rounded-card focus-visible:outline-2 focus-visible:outline-ring"
        >
          <StatCard label={t('gh.fund.balance')} value={money(d.balance)} />
          <span className="sr-only">
            {t('gh.fund.bankCash', { bank: fm(d.bank), cash: fm(d.cash) })}
          </span>
        </Link>
        <Link
          href={`/group-housing/execution/${d.project.id}`}
          className="rounded-card focus-visible:outline-2 focus-visible:outline-ring"
        >
          <StatCard
            label={t('gh.fund.committed', { n: d.committedTasks })}
            value={money(d.committed)}
          />
        </Link>
        <div className={negative ? 'rounded-card ring-2 ring-danger' : undefined}>
          <StatCard label={t('gh.fund.available')} value={money(d.available)} />
          {negative ? (
            <p className="px-1 pt-1 text-xs text-danger">
              {t('gh.fund.negative', { amount: fm(d.available.replace('-', '')) })}
            </p>
          ) : null}
        </div>
        <div title={t('gh.fund.runwayHelp')}>
          <StatCard
            label={t('gh.fund.runway')}
            value={
              d.runway.months === null
                ? t('gh.fund.noSpend')
                : t(d.runway.capped ? 'gh.fund.runwayMore' : 'gh.fund.runwayMonths', {
                    n: d.runway.months,
                  })
            }
          />
          <p className="px-1 pt-1 text-xs text-muted-foreground">
            {t('gh.fund.runwayBasis', { amount: fm(d.runway.monthlySpend) })}
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <section aria-labelledby="month-h" className="flex flex-col gap-2 rounded-card border p-3">
          <h2 id="month-h" className="font-semibold">
            {t('gh.fund.thisMonth', { month: monthLabel(d.month.month, locale) })}
          </h2>
          {!d.hasPlan ? (
            <p className="text-sm text-muted-foreground">
              {t('gh.fund.noPlan')}{' '}
              <Link
                href={`/group-housing/planning/${d.project.id}`}
                className="underline underline-offset-2"
              >
                {t('gh.pick.planning')}
              </Link>
            </p>
          ) : (
            <>
              <p className="text-sm tabular-nums">
                {t('gh.fund.expectedPaid', {
                  expected: fm(d.month.expected),
                  paid: fm(d.month.paid),
                })}
              </p>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={pct}
                aria-label={t('gh.fund.progress', {
                  pct,
                  paid: d.month.membersPaid,
                  of: d.month.membersDue,
                })}
                className="h-3 overflow-hidden rounded-full bg-muted"
              >
                <div className="h-full bg-success" style={{ width: `${pct}%` }} />
              </div>
              <p className="text-xs text-muted-foreground">
                {t('gh.fund.progress', { pct, paid: d.month.membersPaid, of: d.month.membersDue })}
              </p>
              <p className="text-sm">
                {t('gh.fund.overdue', { n: d.month.overdueMembers })} ·{' '}
                {t('gh.fund.avg', { amount: fm(d.avgMonthlyCollection) })}
              </p>
            </>
          )}
        </section>
        <section
          aria-labelledby="recon-h"
          className={`flex flex-col gap-2 rounded-card border p-3 ${r?.status === 'difference' ? 'border-danger' : ''}`}
        >
          <h2 id="recon-h" className="font-semibold">
            {t('gh.fund.reconciliation')}
          </h2>
          {r ? (
            <>
              <p className="flex items-center gap-2 text-sm">
                <StatusBadge tone={r.status === 'balanced' ? 'success' : 'danger'}>
                  {t(r.status === 'balanced' ? 'gh.fund.balanced' : 'gh.fund.difference')}
                </StatusBadge>
                <span className="text-muted-foreground">{formatDateTime(r.runAt, { locale })}</span>
              </p>
              <ul className="flex flex-col gap-1 text-sm">
                {r.checks.map((c) => (
                  <li key={c.key}>
                    <span aria-hidden>{c.ok ? '✓' : '✗'}</span> {t(CHECK[c.key])}
                    {c.ok ? null : (
                      <ul className="ms-4 text-xs text-danger">
                        {!Number(c.difference) ? null : (
                          <li>{t('gh.fund.diffAmount', { amount: fm(c.difference) })}</li>
                        )}
                        {c.items.slice(0, 5).map((i, n) => (
                          <li key={n}>
                            {t(ITEM[i.kind] ?? 'gh.fund.itemOther', {
                              ref: i.ref,
                              amount: fm(i.amount),
                            })}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('gh.fund.neverRun')}</p>
          )}
          {canRun ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={run.isPending}
              onClick={() =>
                run.mutate(undefined, {
                  onSuccess: (out) =>
                    toast[out.status === 'balanced' ? 'success' : 'error'](
                      t(out.status === 'balanced' ? 'gh.fund.balanced' : 'gh.fund.difference'),
                    ),
                  onError: (e) => toast.error(errorText(e, t('errors.network'))),
                })
              }
            >
              {run.isPending ? t('state.loading') : t('gh.fund.runNow')}
            </Button>
          ) : null}
        </section>
      </div>
      <Section id="chart-h" title={t('gh.fund.chart')}>
        <Chart
          type="bar"
          categories={d.chart.map((c) => monthLabel(c.month, locale))}
          series={[
            { key: 'expected', label: t('gh.fund.expected') },
            { key: 'paid', label: t('gh.fund.paid') },
          ]}
          rows={d.chart.map((c) => ({ expected: c.expected, paid: c.paid }))}
          format={(v) => formatMoney(v.toFixed(2), { locale })}
          labels={{
            showTable: t('gh.fund.showTable'),
            showChart: t('gh.fund.showChart'),
            title: t('gh.fund.chart'),
            empty: t('gh.fund.noPlan'),
          }}
        />
      </Section>
      <Section id="moves-h" title={t('gh.fund.movements')}>
        {d.movements.length === 0 ? (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {t('gh.fund.noMovements')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-card border">
            {d.movements.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
                <span>
                  <span className="text-muted-foreground">{formatDate(m.date, { locale })}</span> ·{' '}
                  {t(MOVE[m.kind] ?? 'gh.fund.moveOther')}
                  {m.text ? ` · ${m.text}` : ''}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {money(m.amount)}
                  <span className="text-xs text-muted-foreground">{m.voucherNo}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {canDeposit ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background p-2 md:hidden">
          <Button type="button" className="w-full" onClick={() => setRecording(true)}>
            {t('gh.fund.record')}
          </Button>
        </div>
      ) : null}
      {recording ? (
        <RecordDeposit
          projectId={d.project.id}
          onClose={() => {
            setRecording(false);
            depositButton.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}

export function RecordDeposit({
  projectId,
  rosterId,
  onClose,
}: {
  projectId: string;
  rosterId?: string;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const options = useDepositOptions(projectId);
  const record = useRecordDeposit(projectId);
  const [v, setV] = useState<Record<string, string>>({
    rosterId: rosterId ?? '',
    date: todayIn(),
    mode: 'cash',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Deposit | null>(null);
  const canPrint = useCan('print.gh_deposit_receipt');
  const put = (k: string, value: string) => setV((x) => ({ ...x, [k]: value }));
  const members = options.data?.members ?? [];
  const accounts = options.data?.accounts ?? [];
  const accountId = v['accountId'] || accounts[0]?.id || '';
  const chosen = members.find((m) => m.rosterId === v['rosterId']);
  const choose = (id: string) => {
    const m = members.find((x) => x.rosterId === id);
    setV((x) => ({
      ...x,
      rosterId: id,
      amount: m && Number(m.due) > 0 ? m.due : (x['amount'] ?? ''),
    }));
  };
  const cheque = v['mode'] === 'cheque' || v['mode'] === 'pay_order';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!v['rosterId']) found['rosterId'] = t('form.required');
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(v['amount']?.trim() ?? '') || Number(v['amount']) <= 0)
      found['amount'] = t('gh.plan.badAmount');
    if (!accountId) found['accountId'] = t('form.required');
    if (cheque && !v['chequeNo']?.trim()) found['chequeNo'] = t('form.required');
    if ((v['date'] ?? '') > todayIn()) found['date'] = t('gh.fund.noFuture');
    setErrors(found);
    if (Object.keys(found).length) return;
    record.mutate(
      {
        rosterId: v['rosterId']!,
        date: v['date']!,
        amount: v['amount']!.trim(),
        mode: v['mode'] as 'cash',
        accountId,
        ...(cheque
          ? { chequeNo: v['chequeNo']!.trim(), bankName: v['bankName']?.trim() || null }
          : {}),
        ...(v['referenceNo']?.trim() ? { referenceNo: v['referenceNo'].trim() } : {}),
      },
      {
        onSuccess: (dep) => {
          toast.success(t('gh.fund.saved', { no: dep.docNo }));
          setSaved(dep);
        },
        onError: (er) => setErrors(fieldErrors(er)),
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        {saved ? (
          <div className="flex flex-col gap-3" aria-live="polite">
            <DialogHeader>
              <DialogTitle>{t('gh.fund.savedTitle', { no: saved.docNo })}</DialogTitle>
            </DialogHeader>
            <p className="text-sm">
              {saved.member.memberNo} · {saved.member.name} ·{' '}
              <MoneyText amount={saved.amount} locale={locale} />
            </p>
            {saved.allocations.length ? (
              <ul className="text-sm">
                {saved.allocations.map((a) => (
                  <li key={a.month}>
                    {t('gh.fund.pays', {
                      month: monthLabel(a.month, locale),
                      amount: formatMoney(a.amount, { locale }),
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
            {Number(saved.unallocated) > 0 ? (
              <p className="text-sm">
                {t('gh.fund.advance', { amount: formatMoney(saved.unallocated, { locale }) })}
              </p>
            ) : null}
            <DialogFooter>
              {canPrint ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => printReceipt(saved.id, locale)}
                >
                  {t('gh.fund.printReceipt')}
                </Button>
              ) : null}
              <Button type="button" onClick={onClose}>
                {t('gh.fund.done')}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="flex flex-col gap-3">
            <DialogHeader>
              <DialogTitle>{t('gh.fund.record')}</DialogTitle>
            </DialogHeader>
            {options.isPending ? (
              <Skeleton className="h-40 w-full" />
            ) : options.error ? (
              <InlineAlert tone="danger">
                {errorText(options.error, t('errors.network'))}
              </InlineAlert>
            ) : (
              <>
                <FormField
                  label={t('gh.fund.member')}
                  error={errors['rosterId']}
                  hint={
                    chosen
                      ? t('gh.fund.due', { amount: formatMoney(chosen.due, { locale }) })
                      : t('gh.fund.memberHint')
                  }
                >
                  {(p) => (
                    <NativeSelect
                      {...p}
                      value={v['rosterId'] ?? ''}
                      onChange={(e) => choose(e.target.value)}
                    >
                      <option value="">{t('gh.fund.chooseMember')}</option>
                      {members.map((m) => (
                        <option key={m.rosterId} value={m.rosterId}>
                          {m.memberNo} · {m.name}
                          {m.phone ? ` · ${m.phone}` : ''}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </FormField>
                <div className="grid grid-cols-2 gap-3">
                  <FormField label={t('gh.fund.amount')} error={errors['amount']}>
                    {(p) => (
                      <Input
                        {...p}
                        inputMode="decimal"
                        value={v['amount'] ?? ''}
                        onChange={(e) => put('amount', e.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label={t('gh.fund.date')} error={errors['date']}>
                    {(p) => (
                      <Input
                        {...p}
                        type="date"
                        max={todayIn()}
                        value={v['date'] ?? ''}
                        onChange={(e) => put('date', e.target.value)}
                      />
                    )}
                  </FormField>
                  <FormField label={t('gh.fund.mode')}>
                    {(p) => (
                      <NativeSelect
                        {...p}
                        value={v['mode']}
                        onChange={(e) => put('mode', e.target.value)}
                      >
                        {DEPOSIT_MODES.map((m) => (
                          <option key={m} value={m}>
                            {t(PAYMENT_MODE[m])}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </FormField>
                  <FormField label={t('gh.fund.account')} error={errors['accountId']}>
                    {(p) => (
                      <NativeSelect
                        {...p}
                        value={accountId}
                        onChange={(e) => put('accountId', e.target.value)}
                      >
                        {accounts.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} · {a.name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </FormField>
                  {cheque ? (
                    <>
                      <FormField label={t('gh.fund.chequeNo')} error={errors['chequeNo']}>
                        {(p) => (
                          <Input
                            {...p}
                            value={v['chequeNo'] ?? ''}
                            onChange={(e) => put('chequeNo', e.target.value)}
                          />
                        )}
                      </FormField>
                      <FormField label={t('gh.fund.bankName')}>
                        {(p) => (
                          <Input
                            {...p}
                            value={v['bankName'] ?? ''}
                            onChange={(e) => put('bankName', e.target.value)}
                          />
                        )}
                      </FormField>
                    </>
                  ) : (
                    <FormField label={t('gh.fund.reference')} className="col-span-2">
                      {(p) => (
                        <Input
                          {...p}
                          value={v['referenceNo'] ?? ''}
                          onChange={(e) => put('referenceNo', e.target.value)}
                        />
                      )}
                    </FormField>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">{t('gh.fund.oldestFirst')}</p>
              </>
            )}
            {record.error && !Object.keys(fieldErrors(record.error)).length ? (
              <InlineAlert tone="danger">
                {errorText(record.error, t('errors.network'))}
              </InlineAlert>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                {t('security.cancel')}
              </Button>
              <Button type="submit" disabled={record.isPending || !options.data}>
                {record.isPending ? t('admin.saving') : t('gh.fund.save')}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const CELL: Record<string, string> = {
  paid: 'bg-success/15 text-success',
  partial: 'bg-warning/15',
  due: 'bg-info/10',
  overdue: 'bg-danger/15 text-danger',
  future: '',
  none: 'text-muted-foreground',
};
const CELL_LABEL: Record<string, MessageKey> = {
  paid: 'gh.fund.cellPaid',
  partial: 'gh.fund.cellPartial',
  due: 'gh.fund.cellDue',
  overdue: 'gh.fund.cellOverdue',
  future: 'gh.fund.cellFuture',
  none: 'gh.fund.cellNone',
};

export function CollectionGridPage({ projectId }: { projectId: string }) {
  const { t, locale } = useI18n();
  const [year, setYear] = useState(Number(todayIn().slice(0, 4)));
  const grid = useCollectionGrid(projectId, year);
  const fm = (v: string) => formatMoney(v, { locale, symbol: false });
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href={`/group-housing/funding/${projectId}`}
            label={t('gh.pick.funding')}
            linkComponent={Link}
          />
        }
        title={t('gh.fund.gridTitle', { name: grid.data?.project.name ?? '' })}
        description={grid.data?.method ? t('gh.fund.gridHelp') : undefined}
        actions={
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setYear((y) => y - 1)}
              aria-label={t('gh.fund.prevYear')}
            >
              ‹
            </Button>
            <span className="tabular-nums" aria-live="polite">
              {year}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setYear((y) => y + 1)}
              aria-label={t('gh.fund.nextYear')}
            >
              ›
            </Button>
          </div>
        }
      />
      {grid.isPending ? (
        <Loading />
      ) : grid.error || !grid.data ? (
        <Failed error={grid.error} retry={() => void grid.refetch()} headingLevel={2} />
      ) : grid.data.rows.length === 0 ? (
        <EmptyState title={t('gh.fund.gridEmpty')} description={t('gh.fund.noPlan')} />
      ) : (
        <div
          role="region"
          aria-label={t('gh.plan.scrollTable')}
          // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="overflow-auto rounded-card border"
        >
          <table className="w-full text-xs">
            <caption className="sr-only">
              {t('gh.fund.gridTitle', { name: grid.data.project.name })}
            </caption>
            <thead className="bg-muted/40">
              <tr>
                <th scope="col" className="sticky start-0 bg-muted p-2 text-start">
                  {t('gh.fund.member')}
                </th>
                {grid.data.months.map((m) => (
                  <th key={m} scope="col" className="p-2 text-end font-normal">
                    {monthLabel(m, locale)}
                  </th>
                ))}
                <th scope="col" className="p-2 text-end">
                  {t('gh.fund.paid')}
                </th>
              </tr>
            </thead>
            <tbody>
              {grid.data.rows.map((r) => (
                <tr key={r.rosterId} className="border-t">
                  <th
                    scope="row"
                    className="sticky start-0 bg-background p-2 text-start font-normal"
                  >
                    <Link
                      href={`/group-housing/funding/${projectId}/ledger/${r.rosterId}`}
                      className="underline underline-offset-2"
                    >
                      {r.memberNo}
                    </Link>{' '}
                    {r.name}
                  </th>
                  {r.cells.map((c) => (
                    <td
                      key={c.month}
                      className={`p-2 text-end tabular-nums ${CELL[c.state] ?? ''}`}
                    >
                      {c.state === 'none' ? '—' : fm(c.paid === '0.00' ? c.expected : c.paid)}
                      <span className="sr-only">
                        {' '}
                        {t(CELL_LABEL[c.state] ?? 'gh.fund.cellNone')}
                      </span>
                    </td>
                  ))}
                  <td className="p-2 text-end tabular-nums">
                    {fm(r.paid)} / {fm(r.expected)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t font-semibold">
                <th scope="row" className="sticky start-0 bg-background p-2 text-start">
                  {t('gh.plan.total')}
                </th>
                {grid.data.totals.map((c) => (
                  <td key={c.month} className="p-2 text-end tabular-nums">
                    {fm(c.paid)} / {fm(c.expected)}
                  </td>
                ))}
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      <p className="text-xs text-muted-foreground">{t('gh.fund.gridLegend')}</p>
    </div>
  );
}

export function MemberLedgerPage({ projectId, rosterId }: { projectId: string; rosterId: string }) {
  const { t, locale } = useI18n();
  const ledger = useMemberLedger(projectId, rosterId);
  const cancel = useCancelDeposit();
  const canDeposit = useCan('gh.deposit.create');
  const canCancel = useCan('gh.deposit.cancel');
  const canPrint = useCan('print.gh_deposit_receipt');
  const [recording, setRecording] = useState(false);
  const [cancelling, setCancelling] = useState<string | null>(null);
  if (ledger.isPending) return <Loading />;
  if (ledger.error || !ledger.data)
    return <Failed error={ledger.error} retry={() => void ledger.refetch()} />;
  const l = ledger.data;
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href={`/group-housing/funding/${projectId}/collection`}
            label={t('gh.fund.grid')}
            linkComponent={Link}
          />
        }
        title={`${l.member.memberNo} · ${l.member.name}`}
        description={t('gh.fund.ledgerHelp', { project: l.project.name, units: l.member.units })}
        actions={
          canDeposit ? (
            <Button type="button" onClick={() => setRecording(true)}>
              {t('gh.fund.record')}
            </Button>
          ) : null
        }
      />
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {(
          [
            ['gh.fund.scheduled', l.summary.scheduled],
            ['gh.fund.dueToDate', l.summary.dueToDate],
            ['gh.fund.paid', l.summary.paid],
            ['gh.fund.overdueAmount', l.summary.overdue],
            ['gh.fund.advanceAmount', l.summary.advance],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="rounded-card border p-3">
            <dt className="text-xs text-muted-foreground">{t(k)}</dt>
            <dd className="font-semibold tabular-nums">{money(v)}</dd>
          </div>
        ))}
      </dl>
      {!l.agrees ? <InlineAlert tone="danger">{t('gh.fund.ledgerDisagrees')}</InlineAlert> : null}
      <Section id="stmt-h" title={t('gh.fund.statement')}>
        {l.entries.length === 0 ? (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {t('gh.fund.noEntries')}
          </p>
        ) : (
          <div
            role="region"
            aria-label={t('gh.plan.scrollTable')}
            // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="relative overflow-x-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <thead className="bg-muted/40 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.fund.date')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.fund.voucher')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('gh.fund.narration')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.fund.debit')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.fund.credit')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('gh.fund.runningBalance')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {l.entries.map((e, i) => (
                  <tr key={i} className="border-t">
                    <td className="p-2">{formatDate(e.date, { locale })}</td>
                    <td className="p-2">{e.docNo}</td>
                    <td className="p-2">{e.narration}</td>
                    <td className="p-2 text-end tabular-nums">{money(e.debit)}</td>
                    <td className="p-2 text-end tabular-nums">{money(e.credit)}</td>
                    <td className="p-2 text-end tabular-nums">{money(e.balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <Section id="deps-h" title={t('gh.fund.deposits')}>
        {l.deposits.length === 0 ? (
          <p className="rounded-card border p-3 text-sm text-muted-foreground">
            {t('gh.fund.noDeposits')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {l.deposits.map((dep) => (
              <li
                key={dep.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border p-3 text-sm"
              >
                <span>
                  {dep.docNo} · {formatDate(dep.date, { locale })} · {t(PAYMENT_MODE[dep.mode])} ·{' '}
                  {money(dep.amount)}
                  {dep.voucher ? (
                    <span className="text-xs text-muted-foreground"> · {dep.voucher.docNo}</span>
                  ) : null}
                </span>
                <span className="flex items-center gap-2">
                  {canPrint ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={t('gh.fund.printReceiptOf', { no: dep.docNo })}
                      onClick={() => printReceipt(dep.id, locale)}
                    >
                      {t('gh.fund.printReceipt')}
                    </Button>
                  ) : null}
                  {dep.status === 'cancelled' ? (
                    <StatusBadge tone="danger">{t('gh.fund.cancelled')}</StatusBadge>
                  ) : canCancel ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={cancel.isPending}
                      onClick={() => setCancelling(dep.id)}
                    >
                      {t('gh.fund.cancel')}
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section id="sched-h" title={t('gh.fund.schedule')}>
        <div
          role="region"
          aria-label={t('gh.plan.scrollTable')}
          // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="max-h-96 overflow-auto rounded-card border"
        >
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('gh.fund.month')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.fund.amount')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('gh.fund.paid')}
                </th>
              </tr>
            </thead>
            <tbody>
              {l.schedule.map((s, i) => (
                <tr key={i} className="border-t">
                  <td className="p-2">
                    {monthLabel(s.month, locale)}
                    {s.kind === 'overrun_call' ? (
                      <span className="ms-1 text-xs text-warning">{t('gh.fund.extraCall')}</span>
                    ) : null}
                  </td>
                  <td className="p-2 text-end tabular-nums">{money(s.amount)}</td>
                  <td className="p-2 text-end tabular-nums">{money(s.paid)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
      {recording ? (
        <RecordDeposit
          projectId={projectId}
          rosterId={rosterId}
          onClose={() => setRecording(false)}
        />
      ) : null}
      {cancelling ? (
        <ReasonDialog
          title={t('gh.fund.cancelTitle')}
          label={t('gh.fund.cancelReason')}
          confirm={t('gh.fund.cancel')}
          busy={cancel.isPending}
          error={cancel.error ? errorText(cancel.error, t('errors.network')) : null}
          onClose={() => setCancelling(null)}
          onConfirm={(reason) =>
            cancel.mutate(
              { id: cancelling, reason },
              {
                onSuccess: () => {
                  toast.success(t('gh.fund.cancelledToast'));
                  setCancelling(null);
                },
              },
            )
          }
        />
      ) : null}
    </div>
  );
}

export const isForbidden = (e: unknown) => isApiError(e) && e.code === 'FORBIDDEN';
