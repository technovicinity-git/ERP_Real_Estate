'use client';
// A payroll run (P7-05; wireframe hr-payroll-run.md): the steps Compute → Review → Approve →
// Post → Bank advice → Paid, with the step's action as the page's one primary button; totals
// with last month's; what needs attention; the payslips (Needs attention / All / Changed, `/`
// searches, Enter opens the payslip drawer). Computing runs on the worker — the page polls it.
// Edits after computing mark the run "recompute needed", which blocks submitting. Approved or
// later runs are read-only (reopen before posting). On a phone the page is the approver's view:
// totals, attention, comparison and Approve / Reject.
import {
  isApiError,
  useCan,
  useComputePayrollRun,
  useDecideApproval,
  useExcludeFromRun,
  usePayrollRun,
  usePayrollRunTransition,
  useRecordWorkflow,
  useRefreshPayrollRun,
} from '@nexus/api-client';
import type { PayrollRunResponse, PayslipRow } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  EmptyState,
  ErrorState,
  InlineAlert,
  Input,
  MoneyText,
  PageHeader,
  Skeleton,
  StatCard,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { CommentDialog, PendingApproval } from '../workflow/WorkflowBar';
import { ATTENTION, type Attention, compareTo, paisa, PAYROLL_RUN_ENTITY } from './payroll-common';
import { BankAdvice, PayDialog, PostDialog } from './PayrollPosting';
import { RUN_STATUS, useRunTitle } from './PayrollRuns';
import { PayslipDrawer } from './PayslipDrawer';

type Run = PayrollRunResponse['run'];
type Filter = 'attention' | 'all' | 'changed';
type Asking = 'reject' | 'reopen' | 'cancel' | null;
const MOVED: Record<string, MessageKey> = {
  submit: 'hr.payroll.moved.submit',
  reopen: 'hr.payroll.moved.reopen',
  cancel: 'hr.payroll.moved.cancel',
};

const STEPS: MessageKey[] = [
  'hr.payroll.step.compute',
  'hr.payroll.step.review',
  'hr.payroll.step.approve',
  'hr.payroll.step.post',
  'hr.payroll.step.advice',
  'hr.payroll.step.paid',
];
const computing = (run: Run) => run.computeStatus === 'queued' || run.computeStatus === 'running';
/** Index of the step being worked on (STEPS.length when paid). */
function currentStep(run: Run): number {
  switch (run.status) {
    case 'draft':
      return run.computeStatus === 'done' ? 1 : 0;
    case 'pending_approval':
      return 2;
    case 'approved':
      return 3;
    case 'posted':
      return 4;
    default:
      return STEPS.length;
  }
}
const FILTERS: readonly Filter[] = ['attention', 'all', 'changed'];
const needsAttention = (p: PayslipRow) => p.status === 'error' || p.attention.length > 0;
const changed = (p: PayslipRow) => p.previousNet === null || paisa(p.previousNet) !== paisa(p.net);

export function PayrollRun({ id }: { id: string }) {
  const { t } = useI18n();
  const canRead = useCan('hr.payroll_run.read');
  const query = usePayrollRun(id);
  if (!canRead)
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState title={t('hr.payroll.noAccess')} headingLevel={1} />
      </div>
    );
  if (query.isPending)
    return (
      <div aria-busy="true" className="mx-auto flex max-w-6xl flex-col gap-4">
        <Skeleton className="h-8 w-1/3" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
        <span className="sr-only">{t('state.loading')}</span>
      </div>
    );
  if (query.error || !query.data)
    return (
      <div className="mx-auto max-w-4xl">
        <ErrorState
          title={
            isApiError(query.error) && query.error.status === 404
              ? t('hr.payroll.notFound')
              : t('state.error.title')
          }
          description={isApiError(query.error) ? query.error.message : t('errors.network')}
          retryLabel={t('state.error.retry')}
          onRetry={() => void query.refetch()}
        />
      </div>
    );
  return <RunView data={query.data} />;
}

function RunView({ data }: { data: PayrollRunResponse }) {
  const { t, locale } = useI18n();
  const { run, totals, previousTotals, payslips } = data;
  const title = useRunTitle()(run);
  const workflow = useRecordWorkflow(PAYROLL_RUN_ENTITY, run.id);
  const compute = useComputePayrollRun(run.id);
  const transition = usePayrollRunTransition(run.id);
  const decide = useDecideApproval();
  const refresh = useRefreshPayrollRun(run.id);
  const include = useExcludeFromRun(run.id);
  const can = {
    compute: useCan('hr.payroll_run.create'),
    edit: useCan('hr.payroll_run.update'),
    submit: useCan('wf.hr_payroll_run.submit'),
    reopen: useCan('wf.hr_payroll_run.reopen'),
    post: useCan('wf.hr_payroll_run.post'),
    pay: useCan('wf.hr_payroll_run.pay'),
    cancel: useCan('wf.hr_payroll_run.cancel'),
  };
  const [asking, setAsking] = useState<Asking>(null);
  const [posting, setPosting] = useState(false);
  const [paying, setPaying] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const pending = workflow.data?.pending ?? null;
  const editable = run.status === 'draft' && !computing(run);
  const busy = compute.isPending || transition.isPending || decide.isPending;
  const n = (v: number) => formatNumber(v, { locale });
  const fail = (e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network'));

  const step = currentStep(run);
  const runCompute = () =>
    compute.mutate(undefined, {
      onSuccess: () => toast(t('hr.payroll.computeQueued')),
      onError: fail,
    });
  const take = (key: string, comment?: string) =>
    transition.mutate(
      { transition: key, ...(comment ? { comment } : {}) },
      {
        onSuccess: (r) => {
          setAsking(null);
          toast.success(
            r.outcome === 'pending'
              ? t('workflow.submitted')
              : t(MOVED[key] ?? 'hr.payroll.moved.submit'),
          );
        },
        onError: fail,
      },
    );
  const decideOn = (decision: 'approve' | 'reject', comment?: string) =>
    pending &&
    decide.mutate(
      { id: pending.id, decision, ...(comment ? { comment } : {}) },
      {
        onSuccess: () => {
          setAsking(null);
          void refresh();
          toast.success(
            t(decision === 'approve' ? 'hr.payroll.approvedToast' : 'hr.payroll.rejectedToast'),
          );
        },
        onError: fail,
      },
    );

  const blocked = run.errorCount > 0 || run.blockedCount > 0;
  const canDecide = run.status === 'pending_approval' && Boolean(pending?.canDecide);
  let primary: ReactNode = null;
  if (run.status === 'draft' && can.compute && (run.computeStatus !== 'done' || run.needsRecompute))
    primary = (
      <Button type="button" onClick={runCompute} disabled={busy || computing(run)}>
        {computing(run)
          ? t('hr.payroll.computing')
          : run.computeStatus === 'done'
            ? t('hr.payroll.recompute')
            : t('hr.payroll.compute')}
      </Button>
    );
  else if (run.status === 'draft' && can.submit)
    primary = (
      <Button
        type="button"
        onClick={() => take('submit')}
        disabled={busy || blocked || run.employeeCount === 0}
      >
        {t('hr.payroll.submit')}
      </Button>
    );
  else if (canDecide)
    primary = (
      <Button type="button" onClick={() => decideOn('approve')} disabled={busy}>
        {t('hr.payroll.approve')}
      </Button>
    );
  else if (run.status === 'approved' && can.post)
    primary = (
      <Button type="button" onClick={() => setPosting(true)} disabled={busy}>
        {t('hr.payroll.post')}
      </Button>
    );
  else if (run.status === 'posted' && can.pay)
    primary = (
      <Button type="button" onClick={() => setPaying(true)} disabled={busy}>
        {t('hr.payroll.markPaid')}
      </Button>
    );

  const secondary = (
    <>
      {run.status === 'draft' &&
      can.compute &&
      run.computeStatus === 'done' &&
      !run.needsRecompute ? (
        <Button type="button" variant="outline" onClick={runCompute} disabled={busy}>
          {t('hr.payroll.recompute')}
        </Button>
      ) : null}
      {canDecide ? (
        <Button type="button" variant="outline" onClick={() => setAsking('reject')}>
          {t('hr.payroll.reject')}
        </Button>
      ) : null}
      {run.status === 'approved' && can.reopen ? (
        <Button type="button" variant="outline" onClick={() => setAsking('reopen')}>
          {t('hr.payroll.reopen')}
        </Button>
      ) : null}
      {run.status === 'draft' && can.cancel && !computing(run) ? (
        <Button type="button" variant="ghost" onClick={() => setAsking('cancel')}>
          {t('hr.payroll.cancelRun')}
        </Button>
      ) : null}
    </>
  );

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 pb-20 md:pb-0">
      <PageHeader
        breadcrumbs={
          <BackLink href="/hr/payroll/runs" label={t('hr.payroll.title')} linkComponent={Link} />
        }
        title={title}
        status={
          <StatusBadge tone={RUN_STATUS[run.status].tone}>
            {t(RUN_STATUS[run.status].label)}
          </StatusBadge>
        }
        primaryAction={primary}
        actions={secondary}
        meta={
          run.postingDate
            ? t('hr.payroll.postingOn', { date: formatDate(run.postingDate, { locale }) })
            : undefined
        }
      />
      {run.status !== 'cancelled' ? <Steps current={step} /> : null}
      <Banners run={run} onRecompute={can.compute ? runCompute : undefined} />
      {pending ? <PendingApproval request={pending} /> : null}
      <Vouchers run={run} />
      <Kpis totals={totals} previous={previousTotals} />
      <AttentionSummary payslips={payslips} />
      {run.excluded.length > 0 ? (
        <section aria-labelledby="hr-run-excluded-h" className="flex flex-col gap-2 text-sm">
          <h2 id="hr-run-excluded-h" className="font-medium">
            {t('hr.payroll.excluded', { count: n(run.excluded.length) })}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {run.excluded.map((e) => (
              <li
                key={e.id}
                className="flex items-center gap-2 rounded-md border px-2 py-1 text-sm"
              >
                <span>
                  {e.code} · {e.name}
                </span>
                {editable && can.edit ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={include.isPending}
                    onClick={() =>
                      include.mutate({ employeeId: e.id, excluded: false }, { onError: fail })
                    }
                  >
                    {t('hr.payroll.includeAgain')}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {run.status === 'posted' || run.status === 'paid' ? <BankAdvice run={run} /> : null}
      <p className="text-sm text-muted-foreground md:hidden">{t('hr.payroll.phoneNote')}</p>
      <div className="hidden md:block">
        <Payslips
          payslips={payslips}
          onOpen={(employeeId, el) => {
            returnFocus.current = el;
            setOpen(employeeId);
          }}
        />
      </div>
      <PayslipDrawer
        runId={run.id}
        employeeId={open}
        editable={editable && can.edit}
        onClose={() => {
          setOpen(null);
          requestAnimationFrame(() => returnFocus.current?.focus());
        }}
      />
      {canDecide ? (
        <div className="fixed inset-x-0 bottom-0 z-20 flex gap-2 border-t bg-background p-3 md:hidden">
          <Button
            type="button"
            className="flex-1"
            onClick={() => decideOn('approve')}
            disabled={busy}
          >
            {t('hr.payroll.approve')}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => setAsking('reject')}
          >
            {t('hr.payroll.reject')}
          </Button>
        </div>
      ) : null}
      <CommentDialog
        open={asking !== null}
        title={
          asking === 'reject'
            ? t('hr.payroll.reject')
            : asking === 'reopen'
              ? t('hr.payroll.reopen')
              : t('hr.payroll.cancelRun')
        }
        description={
          asking === 'reject'
            ? t('hr.payroll.rejectHint')
            : asking === 'reopen'
              ? t('hr.payroll.reopenHint')
              : t('hr.payroll.cancelHint')
        }
        onCancel={() => setAsking(null)}
        onConfirm={(comment) =>
          asking === 'reject' ? decideOn('reject', comment) : asking && take(asking, comment)
        }
        pending={busy}
        required
      />
      {posting ? (
        <PostDialog
          run={run}
          title={title}
          onClose={() => setPosting(false)}
          onConfirm={() =>
            new Promise<void>((resolve) =>
              transition.mutate(
                { transition: 'post' },
                {
                  onSuccess: () => {
                    toast.success(t('hr.payroll.moved.post'));
                    setPosting(false);
                    resolve();
                  },
                  onError: (e) => {
                    fail(e);
                    resolve();
                  },
                },
              ),
            )
          }
          pending={transition.isPending}
        />
      ) : null}
      {paying ? (
        <PayDialog
          run={run}
          totals={totals}
          onClose={() => setPaying(false)}
          onPaid={() =>
            new Promise<void>((resolve) =>
              transition.mutate(
                { transition: 'pay' },
                {
                  onSuccess: () => {
                    toast.success(t('hr.payroll.moved.pay'));
                    setPaying(false);
                    resolve();
                  },
                  onError: (e) => {
                    fail(e);
                    resolve();
                  },
                },
              ),
            )
          }
        />
      ) : null}
    </div>
  );
}

function Steps({ current }: { current: number }) {
  const { t, locale } = useI18n();
  return (
    <ol aria-label={t('hr.payroll.steps')} className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {STEPS.map((key, i) => {
        const state = i < current ? 'done' : i === current ? 'current' : 'todo';
        return (
          <li
            key={key}
            aria-current={state === 'current' ? 'step' : undefined}
            className="flex items-center gap-2 text-sm"
          >
            <span
              aria-hidden
              className={
                state === 'done'
                  ? 'flex size-6 items-center justify-center rounded-full bg-success text-xs text-success-foreground'
                  : state === 'current'
                    ? 'flex size-6 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground'
                    : 'flex size-6 items-center justify-center rounded-full border text-xs text-muted-foreground'
              }
            >
              {state === 'done' ? '✓' : formatNumber(i + 1, { locale })}
            </span>
            <span className={state === 'todo' ? 'text-muted-foreground' : 'font-medium'}>
              {t(key)}
              <span className="sr-only">
                {' '}
                (
                {t(
                  state === 'done'
                    ? 'hr.payroll.stepDone'
                    : state === 'current'
                      ? 'hr.payroll.stepNow'
                      : 'hr.payroll.stepLater',
                )}
                )
              </span>
            </span>
            {i < STEPS.length - 1 ? (
              <span aria-hidden className="hidden h-px w-6 bg-border sm:block" />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function Banners({ run, onRecompute }: { run: Run; onRecompute: (() => void) | undefined }) {
  const { t, locale } = useI18n();
  const n = (v: number) => formatNumber(v, { locale });
  const total = Math.max(run.employeeCount, run.computeProgress, 1);
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      {computing(run) ? (
        <div className="flex flex-col gap-1 rounded-card border p-3 text-sm">
          <span id="hr-run-progress">
            {run.computeStatus === 'queued'
              ? t('hr.payroll.queued')
              : t('hr.payroll.progress', {
                  done: n(run.computeProgress),
                  total: n(run.employeeCount),
                })}
          </span>
          <div
            role="progressbar"
            aria-labelledby="hr-run-progress"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={run.computeProgress}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${Math.round((run.computeProgress / total) * 100)}%` }}
            />
          </div>
          <span className="text-xs text-muted-foreground">{t('hr.payroll.progressHint')}</span>
        </div>
      ) : null}
      {run.computeStatus === 'not_started' && run.status === 'draft' ? (
        <InlineAlert tone="info">{t('hr.payroll.notComputed')}</InlineAlert>
      ) : null}
      {run.computeStatus === 'failed' ? (
        <InlineAlert tone="danger">
          {t('hr.payroll.computeFailed', { reason: run.computeError ?? '' })}
        </InlineAlert>
      ) : null}
      {run.status === 'draft' && run.needsRecompute && !computing(run) ? (
        <InlineAlert tone="warning">
          <span className="flex flex-wrap items-center gap-2">
            {t('hr.payroll.stale')}
            {onRecompute ? (
              <Button type="button" size="sm" variant="outline" onClick={onRecompute}>
                {t('hr.payroll.recompute')}
              </Button>
            ) : null}
          </span>
        </InlineAlert>
      ) : null}
      {run.computeStatus === 'done' && run.errorCount > 0 ? (
        <InlineAlert tone="danger">
          {t('hr.payroll.errors', { count: n(run.errorCount) })}
        </InlineAlert>
      ) : null}
      {run.computeStatus === 'done' && run.blockedCount > 0 ? (
        <InlineAlert tone="danger">
          {t('hr.payroll.blocked', { count: n(run.blockedCount) })}
        </InlineAlert>
      ) : null}
      {run.status === 'approved' ? (
        <InlineAlert tone="info">{t('hr.payroll.locked')}</InlineAlert>
      ) : null}
    </div>
  );
}

function Vouchers({ run }: { run: Run }) {
  const { t } = useI18n();
  if (!run.voucher && !run.paymentVoucher) return null;
  const link = (v: { id: string; docNo: string | null }) => (
    <Link
      href={`/e/accounting/voucher/${v.id}`}
      className="font-medium text-primary underline-offset-4 hover:underline"
    >
      {v.docNo ?? t('hr.payroll.voucher')}
    </Link>
  );
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {run.voucher ? (
        <span>
          {t('hr.payroll.postedBy')} {link(run.voucher)}
        </span>
      ) : null}
      {run.paymentVoucher ? (
        <span>
          {t('hr.payroll.paidBy')} {link(run.paymentVoucher)}
        </span>
      ) : null}
    </p>
  );
}

function Kpis({
  totals,
  previous,
}: {
  totals: PayrollRunResponse['totals'];
  previous: PayrollRunResponse['previousTotals'];
}) {
  const { t, locale } = useI18n();
  const vs = (change: string) => t('hr.payroll.vsLast', { change });
  const money = (a: string) => <MoneyText amount={a} locale={locale} />;
  const cmp = (cur: string, prev: string | undefined, upIsGood = true) =>
    prev === undefined
      ? undefined
      : compareTo(paisa(cur), paisa(prev), vs, { locale, percent: true, upIsGood });
  const withCmp = (c: ReturnType<typeof cmp>) => (c ? { comparison: c } : {});
  return (
    <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
      <StatCard
        label={t('hr.payroll.kpi.employees')}
        value={formatNumber(totals.employees, { locale })}
        {...withCmp(
          previous
            ? compareTo(BigInt(totals.employees), BigInt(previous.employees), vs, {
                locale,
                percent: false,
              })
            : undefined,
        )}
      />
      <StatCard
        label={t('hr.payroll.kpi.gross')}
        value={money(totals.gross)}
        {...withCmp(cmp(totals.gross, previous?.gross, false))}
      />
      <StatCard
        label={t('hr.payroll.kpi.deductions')}
        value={
          <span className="flex flex-col">
            {money(totals.deductions)}
            <span className="text-xs font-normal text-muted-foreground">
              {t('hr.payroll.kpi.taxOf')} {money(totals.tax)}
            </span>
          </span>
        }
      />
      <StatCard
        label={t('hr.payroll.kpi.net')}
        value={money(totals.net)}
        {...withCmp(cmp(totals.net, previous?.net, false))}
      />
      <StatCard
        label={t('hr.payroll.kpi.cost')}
        value={
          <span className="flex flex-col">
            {money(totals.employerCost)}
            <span className="text-xs font-normal text-muted-foreground">
              {t('hr.payroll.kpi.inclPf')}
            </span>
          </span>
        }
        {...withCmp(cmp(totals.employerCost, previous?.employerCost, false))}
      />
    </div>
  );
}

function AttentionSummary({ payslips }: { payslips: readonly PayslipRow[] }) {
  const { t, locale } = useI18n();
  const counts = new Map<Attention, number>();
  let errors = 0;
  for (const p of payslips) {
    if (p.status === 'error') errors += 1;
    for (const a of p.attention) counts.set(a, (counts.get(a) ?? 0) + 1);
  }
  const people = payslips.filter(needsAttention).length;
  if (people === 0) return null;
  const n = (v: number) => formatNumber(v, { locale });
  const parts = [
    ...(errors ? [t('hr.payroll.attention.error', { count: n(errors) })] : []),
    ...[...counts].map(([code, c]) => `${n(c)} ${t(ATTENTION[code].label)}`),
  ];
  const blocking = errors > 0 || [...counts.keys()].some((c) => ATTENTION[c].blocking);
  return (
    <InlineAlert tone={blocking ? 'danger' : 'warning'}>
      {t('hr.payroll.attentionSummary', { count: n(people) })} {parts.join(' · ')}
    </InlineAlert>
  );
}

function Payslips({
  payslips,
  onOpen,
}: {
  payslips: readonly PayslipRow[];
  onOpen: (employeeId: string, el: HTMLElement) => void;
}) {
  const { t, locale } = useI18n();
  const attentionCount = payslips.filter(needsAttention).length;
  // Until the user picks a tab, it follows the data: Needs attention when anything does.
  const [picked, setPicked] = useState<Filter | null>(null);
  const filter: Filter = picked ?? (attentionCount ? 'attention' : 'all');
  const [search, setSearch] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const n = (v: number) => formatNumber(v, { locale });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))
        return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payslips.filter(
      (p) =>
        (filter === 'all' || (filter === 'attention' ? needsAttention(p) : changed(p))) &&
        (!q ||
          p.code.toLowerCase().includes(q) ||
          p.name.toLowerCase().includes(q) ||
          (p.department ?? '').toLowerCase().includes(q)),
    );
  }, [payslips, filter, search]);
  const money = (a: string) => <MoneyText amount={a} locale={locale} highlightNegative />;
  const list =
    rows.length === 0 ? (
      <EmptyState
        headingLevel={3}
        title={
          payslips.length === 0
            ? t('hr.payroll.noPayslips')
            : filter === 'attention' && !search
              ? t('hr.payroll.nothingNeedsAttention')
              : t('hr.payroll.noMatch')
        }
      />
    ) : (
      <div
        role="region"
        aria-label={t('hr.payroll.payslips')}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        className="max-h-[70vh] overflow-auto rounded-card border"
      >
        <table className="w-full text-sm">
          <caption className="sr-only">{t('hr.payroll.payslipsCaption')}</caption>
          <thead className="sticky top-0 z-10 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="sticky start-0 bg-muted p-2 text-start">
                {t('hr.payroll.col.employee')}
              </th>
              <th scope="col" className="p-2 text-start">
                {t('hr.payroll.col.department')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.payroll.col.gross')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.payroll.col.deductions')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.payroll.col.tax')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.payroll.col.net')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('hr.payroll.col.lastMonth')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.employeeId} className="border-t align-top hover:bg-muted/40">
                <th scope="row" className="sticky start-0 bg-background p-2 text-start font-normal">
                  <button
                    type="button"
                    data-employee={p.code}
                    onClick={(e) => onOpen(p.employeeId, e.currentTarget)}
                    className="flex flex-col items-start rounded-sm text-start focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="font-medium text-primary underline-offset-4 hover:underline">
                      {p.name}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {p.code}
                      {p.designation ? ` · ${p.designation}` : ''}
                      {p.payMethod === 'cash' ? ` · ${t('hr.payroll.cash')}` : ''}
                      {p.adjustments > 0
                        ? ` · ${t('hr.payroll.adjustmentCount', { count: n(p.adjustments) })}`
                        : ''}
                    </span>
                  </button>
                  {p.status === 'error' ? (
                    <p className="mt-1 text-xs text-danger">{p.error}</p>
                  ) : null}
                  {p.attention.length ? (
                    <p className="mt-1 flex flex-wrap gap-1">
                      {p.attention.map((a) => (
                        <StatusBadge key={a} tone={ATTENTION[a].blocking ? 'danger' : 'warning'}>
                          {t(ATTENTION[a].label)}
                        </StatusBadge>
                      ))}
                    </p>
                  ) : null}
                </th>
                <td className="p-2">{p.department ?? '—'}</td>
                <td className="p-2 text-end">{p.status === 'ok' ? money(p.gross) : '—'}</td>
                <td className="p-2 text-end">{p.status === 'ok' ? money(p.deductions) : '—'}</td>
                <td className="p-2 text-end">{p.status === 'ok' ? money(p.tax) : '—'}</td>
                <td className="p-2 text-end font-medium">
                  {p.status === 'ok' ? money(p.net) : '—'}
                </td>
                <td className="p-2 text-end text-muted-foreground">
                  {p.previousNet ? money(p.previousNet) : t('hr.payroll.firstTime')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );

  return (
    <section aria-labelledby="hr-run-payslips-h" className="flex flex-col gap-3">
      <h2 id="hr-run-payslips-h" className="sr-only">
        {t('hr.payroll.payslips')}
      </h2>
      <Tabs
        value={filter}
        onValueChange={(v) => setPicked(v as Filter)}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList aria-label={t('hr.payroll.filter')}>
            <TabsTrigger value="attention">
              {t('hr.payroll.filter.attention', { count: n(attentionCount) })}
            </TabsTrigger>
            <TabsTrigger value="all">
              {t('hr.payroll.filter.all', { count: n(payslips.length) })}
            </TabsTrigger>
            <TabsTrigger value="changed">
              {t('hr.payroll.filter.changed', { count: n(payslips.filter(changed).length) })}
            </TabsTrigger>
          </TabsList>
          <Input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('hr.payroll.search')}
            aria-label={t('hr.payroll.search')}
            aria-keyshortcuts="/"
            className="w-full sm:w-64"
          />
        </div>
        {FILTERS.map((f) => (
          <TabsContent key={f} value={f}>
            {f === filter ? list : null}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
