'use client';
// One employee's payslip in a run (P7-05, the run page's drawer): days, each line with its
// basis ("House rent = 50% of basic"), totals, the employer's PF, the income-tax projection for
// the year, last month's lines beside this month's, one-off or recurring adjustments (adding or
// removing one marks the run "recompute needed"), leaving the employee out, and the printable
// payslip. Read-only once the run is submitted.
import {
  isApiError,
  useAddPayAdjustment,
  useExcludeFromRun,
  usePayslip,
  usePrint,
  useRemovePayAdjustment,
} from '@nexus/api-client';
import type { PayslipDetailResponse } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { PrintIcon } from '@nexus/icons';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  StatusBadge,
  toast,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { QueryState } from '../admin/common';
import { ATTENTION, PAYSLIP_ENTITY, PAYSLIP_TEMPLATE } from './payroll-common';

type Detail = PayslipDetailResponse;
type Slip = NonNullable<Detail['payslip']>;
type Line = Slip['lines'][number];

const STRUCTURE_BASIS: Record<string, MessageKey> = {
  fixed: 'hr.payroll.basis.fixed',
  pct_basic: 'hr.payroll.basis.pctBasic',
  pct_gross: 'hr.payroll.basis.pctGross',
  formula: 'hr.payroll.basis.formula',
  remainder: 'hr.payroll.basis.remainder',
};
const PAYROLL_BASIS: Record<string, MessageKey> = {
  overtime: 'hr.payroll.basis.overtime',
  absence: 'hr.payroll.basis.absence',
  pf: 'hr.payroll.basis.pf',
};
const SOURCE_BASIS: Record<Exclude<Line['source'], 'structure'>, MessageKey> = {
  adjustment: 'hr.payroll.basis.adjustment',
  loan: 'hr.payroll.basis.loan',
  tax: 'hr.payroll.basis.tax',
  bonus: 'hr.payroll.basis.bonus',
};

export function PayslipDrawer({
  runId,
  employeeId,
  editable,
  onClose,
}: {
  runId: string;
  employeeId: string | null;
  editable: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Sheet open={employeeId !== null} onOpenChange={(o) => !o && onClose()}>
      <SheetContent
        closeLabel={t('shell.nav.close')}
        className="w-full overflow-y-auto sm:max-w-2xl"
      >
        {employeeId ? (
          <Body runId={runId} employeeId={employeeId} editable={editable} onClose={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function Body({
  runId,
  employeeId,
  editable,
  onClose,
}: {
  runId: string;
  employeeId: string;
  editable: boolean;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const query = usePayslip(runId, employeeId);
  const d = query.data;
  return (
    <div className="flex flex-col gap-5">
      <SheetHeader>
        <SheetTitle>
          {d ? `${d.employee.code} · ${d.employee.name}` : t('hr.payroll.payslip')}
        </SheetTitle>
        <SheetDescription>{t('hr.payroll.payslipDescription')}</SheetDescription>
      </SheetHeader>
      {query.isPending ? (
        <div aria-busy="true" className="flex flex-col gap-2">
          <Skeleton className="h-6 w-1/2" />
          <Skeleton className="h-40 w-full" />
          <span className="sr-only">{t('state.loading')}</span>
        </div>
      ) : (
        <QueryState isPending={false} error={query.error} onRetry={() => void query.refetch()}>
          {d ? (
            <>
              {d.stale ? (
                <InlineAlert tone="warning">{t('hr.payroll.slipStale')}</InlineAlert>
              ) : null}
              {d.payslip ? (
                <Slip slip={d.payslip} detail={d} />
              ) : (
                <InlineAlert tone="info">{t('hr.payroll.slipNotComputed')}</InlineAlert>
              )}
              <Adjustments runId={runId} detail={d} editable={editable} />
              {editable ? <Exclude runId={runId} detail={d} onDone={onClose} /> : null}
            </>
          ) : null}
        </QueryState>
      )}
    </div>
  );
}

function Slip({ slip, detail }: { slip: Slip; detail: Detail }) {
  const { t, locale } = useI18n();
  const print = usePrint();
  const n = (v: number | string, digits?: number) =>
    formatNumber(v, { locale, ...(digits !== undefined ? { minimumFractionDigits: digits } : {}) });
  const money = (a: string) => <MoneyText amount={a} locale={locale} highlightNegative />;
  const name = (l: { name: string; nameBn?: string | null }) =>
    locale === 'bn' && l.nameBn ? l.nameBn : l.name;
  const basis = (l: Line) => {
    let key: MessageKey;
    if (l.source !== 'structure') key = SOURCE_BASIS[l.source];
    else if (l.calc === 'payroll') key = PAYROLL_BASIS[l.role] ?? 'hr.payroll.basis.payroll';
    else key = STRUCTURE_BASIS[l.calc] ?? 'hr.payroll.basis.fixed';
    const text = t(key, { pct: l.value ? n(l.value) : '' });
    return l.prorated ? `${text} · ${t('hr.payroll.basis.prorated')}` : text;
  };
  const earnings = slip.lines.filter((l) => l.kind === 'earning');
  const deductions = slip.lines.filter((l) => l.kind === 'deduction');
  const previous = new Map(detail.previousLines.map((l) => [l.code, l.amount]));

  if (slip.status === 'error')
    return (
      <InlineAlert tone="danger">
        {t('hr.payroll.slipError', { reason: slip.error ?? '' })}
      </InlineAlert>
    );

  const section = (title: string, lines: Line[], total: string) => (
    <table className="w-full text-sm">
      <caption className="pb-1 text-start text-xs font-medium text-muted-foreground">
        {title}
      </caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{t('hr.payroll.line.component')}</th>
          <th scope="col">{t('hr.payroll.line.amount')}</th>
          <th scope="col">{t('hr.payroll.line.lastMonth')}</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l, i) => (
          // Two lines may share a code (e.g. two adjustments): the position disambiguates.
          <tr key={`${l.code}-${String(i)}`} className="border-t">
            <th scope="row" className="py-1.5 pe-2 text-start font-normal">
              <span className="block">{name(l)}</span>
              <span className="block text-xs text-muted-foreground">{basis(l)}</span>
            </th>
            <td className="py-1.5 text-end align-top">{money(l.amount)}</td>
            <td className="py-1.5 ps-3 text-end align-top text-xs text-muted-foreground">
              {previous.has(l.code) ? money(previous.get(l.code)!) : '—'}
            </td>
          </tr>
        ))}
        <tr className="border-t font-medium">
          <th scope="row" className="py-1.5 text-start">
            {t('hr.payroll.total')}
          </th>
          <td className="py-1.5 text-end">{money(total)}</td>
          <td />
        </tr>
      </tbody>
    </table>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {slip.attention.map((a) => (
          <StatusBadge key={a} tone={ATTENTION[a].blocking ? 'danger' : 'warning'}>
            {t(ATTENTION[a].label)}
          </StatusBadge>
        ))}
        <span className="text-sm text-muted-foreground">
          {slip.payMethod === 'bank'
            ? t('hr.payroll.paidToBank', { bank: slip.bankName ?? '' })
            : t('hr.payroll.paidCash')}
        </span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ms-auto"
          disabled={print.isPending}
          onClick={() => {
            toast(t('print.preparing'));
            print.mutate(
              { template: PAYSLIP_TEMPLATE, entity: PAYSLIP_ENTITY, recordId: slip.id },
              {
                onSuccess: (url) => window.open(url, '_blank', 'noopener'),
                onError: (e) =>
                  toast.error(t('print.failed', { reason: e instanceof Error ? e.message : '' })),
              },
            );
          }}
        >
          <PrintIcon size={16} />
          {t('hr.payroll.printPayslip')}
        </Button>
      </div>
      <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">{t('hr.payroll.days.payable')}</dt>
          <dd className="tabular-nums">
            {n(slip.payableDays)} / {n(slip.daysInMonth)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('hr.payroll.days.employed')}</dt>
          <dd className="tabular-nums">{n(slip.employedDays)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('hr.payroll.days.absent')}</dt>
          <dd className="tabular-nums">{n(slip.absentDays)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t('hr.payroll.days.ot')}</dt>
          <dd className="tabular-nums">{n(slip.otHours)}</dd>
        </div>
      </dl>
      {section(t('hr.payroll.earnings'), earnings, slip.earnings)}
      {section(t('hr.payroll.deductionsTitle'), deductions, slip.deductions)}
      <div className="flex items-center justify-between rounded-md bg-muted/50 p-3 font-medium">
        <span>{t('hr.payroll.netPay')}</span>
        <span className="flex flex-col items-end">
          {money(slip.net)}
          {slip.previousNet ? (
            <span className="text-xs font-normal text-muted-foreground">
              {t('hr.payroll.lastMonthNet')} {money(slip.previousNet)}
            </span>
          ) : null}
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {t('hr.payroll.employerPf')} {money(slip.pfEmployer)}
      </p>
      {slip.projection ? <Projection projection={slip.projection} /> : null}
    </div>
  );
}

function Projection({ projection: p }: { projection: NonNullable<Slip['projection']> }) {
  const { t, locale } = useI18n();
  const money = (a: string) => <MoneyText amount={a} locale={locale} />;
  const rows: [MessageKey, string][] = [
    ['hr.payroll.tax.ytdTaxable', p.ytdTaxable],
    ['hr.payroll.tax.projected', p.projectedIncome],
    ['hr.payroll.tax.exempt', p.annual.exempt],
    ['hr.payroll.tax.taxable', p.annual.taxable],
    ['hr.payroll.tax.gross', p.annual.grossTax],
    ['hr.payroll.tax.investment', p.annual.investment],
    ['hr.payroll.tax.rebate', p.annual.rebate],
    ['hr.payroll.tax.annual', p.annual.tax],
    ['hr.payroll.tax.ytdTax', p.ytdTax],
  ];
  return (
    <section aria-labelledby="hr-slip-tax-h" className="flex flex-col gap-2">
      <h3 id="hr-slip-tax-h" className="text-sm font-medium">
        {t('hr.payroll.tax.title', { year: p.incomeYear })}
      </h3>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        {rows.map(([key, amount]) => (
          <div key={key} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd>{money(amount)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm">
        {t('hr.payroll.tax.thisMonth', {
          months: formatNumber(p.monthsLeft, { locale }),
        })}{' '}
        <span className="font-medium">{money(p.tax)}</span>
      </p>
      {p.annual.minimumApplied ? (
        <p className="text-xs text-muted-foreground">{t('hr.payroll.tax.minimum')}</p>
      ) : null}
    </section>
  );
}

function Adjustments({
  runId,
  detail,
  editable,
}: {
  runId: string;
  detail: Detail;
  editable: boolean;
}) {
  const { t, locale } = useI18n();
  const remove = useRemovePayAdjustment(runId);
  const [adding, setAdding] = useState(false);
  const list = detail.adjustments;
  if (!editable && list.length === 0) return null;
  return (
    <section aria-labelledby="hr-slip-adj-h" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="hr-slip-adj-h" className="text-sm font-medium">
          {t('hr.payroll.adjustments')}
        </h3>
        {editable && !adding ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
            {t('hr.payroll.addAdjustment')}
          </Button>
        ) : null}
      </div>
      {list.length ? (
        <ul className="flex flex-col divide-y rounded-md border text-sm">
          {list.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 p-2">
              <span className="flex flex-1 flex-col">
                <span className="font-medium">
                  {a.name}{' '}
                  <span className="text-xs font-normal text-muted-foreground">
                    {t(
                      a.kind === 'earning' ? 'hr.payroll.adj.earning' : 'hr.payroll.adj.deduction',
                    )}
                    {a.recurring ? ` · ${t('hr.payroll.adj.recurring')}` : ''}
                    {a.copied ? ` · ${t('hr.payroll.adj.copied')}` : ''}
                  </span>
                </span>
                <span className="text-xs text-muted-foreground">{a.reason}</span>
              </span>
              <MoneyText amount={a.amount} locale={locale} />
              {editable ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={remove.isPending}
                  aria-label={t('hr.payroll.removeAdjustment', { name: a.name })}
                  onClick={() =>
                    remove.mutate(a.id, {
                      onSuccess: () => toast.success(t('hr.payroll.adjustmentRemoved')),
                      onError: (e) => toast.error(isApiError(e) ? e.message : t('errors.network')),
                    })
                  }
                >
                  {t('hr.payroll.remove')}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {adding ? (
        <AdjustmentForm
          runId={runId}
          employeeId={detail.employee.id}
          onDone={() => setAdding(false)}
        />
      ) : null}
    </section>
  );
}

function AdjustmentForm({
  runId,
  employeeId,
  onDone,
}: {
  runId: string;
  employeeId: string;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const add = useAddPayAdjustment(runId);
  const taxableId = useId();
  const recurringId = useId();
  const [kind, setKind] = useState<'earning' | 'deduction'>('earning');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [taxable, setTaxable] = useState(true);
  const [recurring, setRecurring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    setError(null);
    if (!name.trim()) return setError(t('hr.payroll.adj.nameNeeded'));
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(amount.trim()) || /^0+(\.0+)?$/.test(amount.trim()))
      return setError(t('hr.payroll.adj.amountNeeded'));
    if (reason.trim().length < 3) return setError(t('hr.payroll.adj.reasonNeeded'));
    add.mutate(
      {
        employeeId,
        kind,
        name: name.trim(),
        amount: amount.trim(),
        reason: reason.trim(),
        taxable: kind === 'earning' && taxable,
        recurring,
      },
      {
        onSuccess: () => {
          toast.success(t('hr.payroll.adjustmentAdded'));
          onDone();
        },
        onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  };
  return (
    <form
      className="flex flex-col gap-3 rounded-md border p-3"
      aria-label={t('hr.payroll.addAdjustment')}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t('hr.payroll.adj.kind')}>
          {(control) => (
            <NativeSelect
              {...control}
              value={kind}
              onChange={(e) => setKind(e.target.value as 'earning' | 'deduction')}
            >
              <option value="earning">{t('hr.payroll.adj.earning')}</option>
              <option value="deduction">{t('hr.payroll.adj.deduction')}</option>
            </NativeSelect>
          )}
        </FormField>
        <FormField label={t('hr.payroll.adj.name')} hint={t('hr.payroll.adj.nameHint')}>
          {(control) => (
            <Input
              {...control}
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('hr.payroll.adj.amount')}>
          {(control) => (
            <Input
              {...control}
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('hr.payroll.adj.reason')}>
          {(control) => (
            <Input
              {...control}
              value={reason}
              maxLength={500}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </FormField>
      </div>
      <div className="flex flex-wrap gap-4">
        {kind === 'earning' ? (
          <div className="flex min-h-10 items-center gap-2">
            <Checkbox
              id={taxableId}
              checked={taxable}
              onCheckedChange={(v) => setTaxable(v === true)}
            />
            <label htmlFor={taxableId} className="text-sm">
              {t('hr.payroll.adj.taxable')}
            </label>
          </div>
        ) : null}
        <div className="flex min-h-10 items-center gap-2">
          <Checkbox
            id={recurringId}
            checked={recurring}
            onCheckedChange={(v) => setRecurring(v === true)}
          />
          <label htmlFor={recurringId} className="text-sm">
            {t('hr.payroll.adj.recurringLabel')}
          </label>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t('hr.payroll.adj.staleNote')}</p>
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={add.isPending}>
          {t('hr.payroll.adj.save')}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone}>
          {t('workflow.cancel')}
        </Button>
      </div>
    </form>
  );
}

function Exclude({ runId, detail, onDone }: { runId: string; detail: Detail; onDone: () => void }) {
  const { t } = useI18n();
  const exclude = useExcludeFromRun(runId);
  const [asking, setAsking] = useState(false);
  return (
    <div className="border-t pt-3">
      <Button type="button" variant="ghost" onClick={() => setAsking(true)}>
        {t('hr.payroll.exclude')}
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={t('hr.payroll.exclude')}
        description={t('hr.payroll.excludeConfirm', { name: detail.employee.name })}
        confirmLabel={t('hr.payroll.exclude')}
        cancelLabel={t('workflow.cancel')}
        tone="danger"
        onConfirm={() =>
          new Promise<void>((resolve) =>
            exclude.mutate(
              { employeeId: detail.employee.id, excluded: true },
              {
                onSuccess: () => {
                  toast.success(t('hr.payroll.excludedToast'));
                  resolve();
                  onDone();
                },
                onError: (e) => {
                  toast.error(isApiError(e) ? e.message : t('errors.network'));
                  resolve();
                },
              },
            ),
          )
        }
      />
    </div>
  );
}
