'use client';
// The money steps of a payroll run (P7-05): posting — the journal it will write (salary expense
// and PF per cost centre; salary, tax and PF payable; loan recoveries per employee) with totals,
// confirmed with its consequence; bank advice — one CSV per bank plus the cash sheet, with row
// count and total; paying — date, the bank and/or cash account paid from, payslips e-mailed
// unless unticked.
import {
  isApiError,
  usePayrollBankAdvice,
  usePayrollPayAccounts,
  usePayrollPostingPreview,
  useSetPayrollPayment,
} from '@nexus/api-client';
import { type PayrollRunResponse, todayIn } from '@nexus/contracts';
import { formatDate, formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { DownloadIcon } from '@nexus/icons';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  Skeleton,
} from '@nexus/ui';
import { useId, useState } from 'react';

import { saveBlob } from '../../lib/download';
import { QueryState } from '../admin/common';
import { ADVICE_COLUMNS, adviceCsv, paisa } from './payroll-common';

type Run = PayrollRunResponse['run'];
type Totals = PayrollRunResponse['totals'];

export function PostDialog({
  run,
  title,
  onClose,
  onConfirm,
  pending,
}: {
  run: Run;
  title: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  pending: boolean;
}) {
  const { t, locale } = useI18n();
  const preview = usePayrollPostingPreview(run.id, true);
  const p = preview.data;
  const money = (a: string | null) => (a ? <MoneyText amount={a} locale={locale} /> : null);
  const name = (a: { name: string; nameBn: string | null }) =>
    locale === 'bn' && a.nameBn ? a.nameBn : a.name;
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent closeLabel={t('shell.nav.close')} className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('hr.payroll.post')}</DialogTitle>
          <DialogDescription>
            {p
              ? t('hr.payroll.postConfirm', {
                  run: title,
                  date: formatDate(p.postingDate, { locale }),
                })
              : t('hr.payroll.postLoading')}
          </DialogDescription>
        </DialogHeader>
        {preview.isPending ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            <Skeleton className="h-6 w-full" />
            <Skeleton className="h-6 w-full" />
            <span className="sr-only">{t('state.loading')}</span>
          </div>
        ) : preview.error ? (
          <InlineAlert tone="danger">
            {isApiError(preview.error) ? preview.error.message : t('errors.network')}
          </InlineAlert>
        ) : p ? (
          <div
            role="region"
            aria-label={t('hr.payroll.journal')}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-[50vh] overflow-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('hr.payroll.journal')}</caption>
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-start">
                    {t('hr.payroll.journal.account')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('hr.payroll.journal.against')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('hr.payroll.journal.debit')}
                  </th>
                  <th scope="col" className="p-2 text-end">
                    {t('hr.payroll.journal.credit')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {p.lines.map((l, i) => (
                  // Lines of one account repeat per cost centre or party; position keys them.
                  <tr key={`${l.account.id}-${String(i)}`} className="border-t">
                    <td className="p-2">
                      {l.account.code} · {name(l.account)}
                    </td>
                    <td className="p-2 text-muted-foreground">{l.costCenter ?? l.party ?? '—'}</td>
                    <td className="p-2 text-end">{money(l.debit)}</td>
                    <td className="p-2 text-end">{money(l.credit)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-medium">
                  <th scope="row" colSpan={2} className="p-2 text-start">
                    {t('hr.payroll.total')}
                  </th>
                  <td className="p-2 text-end">{money(p.debit)}</td>
                  <td className="p-2 text-end">{money(p.credit)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : null}
        {p && !p.balanced ? (
          <InlineAlert tone="danger">{t('hr.payroll.unbalanced')}</InlineAlert>
        ) : null}
        {p ? (
          <p className="text-sm">
            {t('hr.payroll.postConsequence')} <MoneyText amount={p.debit} locale={locale} />
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            {t('workflow.cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => void onConfirm()}
            disabled={pending || !p || !p.balanced}
          >
            {pending ? t('hr.payroll.posting') : t('hr.payroll.post')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function PayDialog({
  run,
  totals,
  onClose,
  onPaid,
}: {
  run: Run;
  totals: Totals;
  onClose: () => void;
  onPaid: () => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const emailId = useId();
  const accounts = usePayrollPayAccounts(true);
  const save = useSetPayrollPayment(run.id);
  const byBank = paisa(totals.net) - paisa(totals.cash) > 0n;
  const byCash = totals.cashCount > 0;
  const [payDate, setPayDate] = useState(run.payDate ?? todayIn());
  const [bankId, setBankId] = useState(run.payBankAccountId ?? '');
  const [cashId, setCashId] = useState(run.payCashAccountId ?? '');
  const [email, setEmail] = useState(run.emailPayslips);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = accounts.data?.accounts ?? [];
  const n = (v: number) => formatNumber(v, { locale });
  const label = (a: (typeof list)[number]) =>
    `${a.code} · ${locale === 'bn' && a.nameBn ? a.nameBn : a.name}`;

  const submit = async () => {
    setError(null);
    if (!payDate) return setError(t('hr.payroll.pay.dateNeeded'));
    if (byBank && !bankId) return setError(t('hr.payroll.pay.bankNeeded'));
    if (byCash && !cashId) return setError(t('hr.payroll.pay.cashNeeded'));
    setBusy(true);
    try {
      await save.mutateAsync({
        payDate,
        bankAccountId: byBank ? bankId : null,
        cashAccountId: byCash ? cashId : null,
        emailPayslips: email,
        version: run.version,
      });
      await onPaid();
    } catch (e) {
      setError(isApiError(e) ? e.message : t('errors.network'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent closeLabel={t('shell.nav.close')} className="sm:max-w-lg">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t('hr.payroll.markPaid')}</DialogTitle>
            <DialogDescription>
              {t('hr.payroll.pay.confirm', {
                count: n(totals.employees),
                date: payDate ? formatDate(payDate, { locale }) : '—',
              })}{' '}
              {email ? t('hr.payroll.pay.emailed') : ''}
            </DialogDescription>
          </DialogHeader>
          <QueryState
            isPending={accounts.isPending}
            error={accounts.error}
            onRetry={() => void accounts.refetch()}
          >
            <div className="flex flex-col gap-3">
              <FormField label={t('hr.payroll.pay.date')}>
                {(control) => (
                  <Input
                    {...control}
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                  />
                )}
              </FormField>
              {byBank ? (
                <FormField
                  label={t('hr.payroll.pay.bank')}
                  hint={t('hr.payroll.pay.bankHint', {
                    count: n(totals.employees - totals.cashCount),
                  })}
                >
                  {(control) => (
                    <NativeSelect
                      {...control}
                      value={bankId}
                      onChange={(e) => setBankId(e.target.value)}
                    >
                      <option value="">{t('hr.payroll.pay.choose')}</option>
                      {list
                        .filter((a) => a.kind === 'bank')
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {label(a)}
                          </option>
                        ))}
                    </NativeSelect>
                  )}
                </FormField>
              ) : null}
              {byCash ? (
                <FormField
                  label={t('hr.payroll.pay.cash')}
                  hint={t('hr.payroll.pay.cashHint', { count: n(totals.cashCount) })}
                >
                  {(control) => (
                    <NativeSelect
                      {...control}
                      value={cashId}
                      onChange={(e) => setCashId(e.target.value)}
                    >
                      <option value="">{t('hr.payroll.pay.choose')}</option>
                      {list
                        .filter((a) => a.kind === 'cash')
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {label(a)}
                          </option>
                        ))}
                    </NativeSelect>
                  )}
                </FormField>
              ) : null}
              <div className="flex min-h-10 items-center gap-2">
                <Checkbox
                  id={emailId}
                  checked={email}
                  onCheckedChange={(v) => setEmail(v === true)}
                />
                <label htmlFor={emailId} className="text-sm">
                  {t('hr.payroll.pay.email')}
                </label>
              </div>
            </div>
          </QueryState>
          {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              {t('workflow.cancel')}
            </Button>
            <Button type="submit" disabled={busy || accounts.isPending}>
              {busy ? t('hr.payroll.pay.saving') : t('hr.payroll.markPaid')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function BankAdvice({ run }: { run: Run }) {
  const { t, locale } = useI18n();
  const query = usePayrollBankAdvice(run.id, true);
  const n = (v: number) => formatNumber(v, { locale });
  const headers = ADVICE_COLUMNS.map((k) => t(k));
  const download = (rows: Parameters<typeof adviceCsv>[0], name: string) =>
    saveBlob(
      new Blob([adviceCsv(rows, headers)], { type: 'text/csv;charset=utf-8' }),
      `${name}-${run.period}.csv`,
    );
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'bank';
  return (
    <section aria-labelledby="hr-run-advice-h" className="flex flex-col gap-2">
      <h2 id="hr-run-advice-h" className="text-lg font-semibold">
        {t('hr.payroll.advice.title')}
      </h2>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data ? (
          <ul className="flex flex-col divide-y rounded-card border text-sm">
            {query.data.banks.map((b) => (
              <li key={b.bank} className="flex flex-wrap items-center gap-3 p-3">
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">{b.bank}</span>
                  <span className="text-muted-foreground">
                    {t('hr.payroll.advice.rows', { count: n(b.count) })} ·{' '}
                    <MoneyText amount={b.total} locale={locale} />
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-bank={b.bank}
                  onClick={() => download(b.rows, `bank-advice-${slug(b.bank)}`)}
                >
                  <DownloadIcon size={16} />
                  {t('hr.payroll.advice.download')}
                </Button>
              </li>
            ))}
            {query.data.cash.count > 0 ? (
              <li className="flex flex-wrap items-center gap-3 p-3">
                <span className="flex flex-1 flex-col">
                  <span className="font-medium">{t('hr.payroll.advice.cash')}</span>
                  <span className="text-muted-foreground">
                    {t('hr.payroll.advice.rows', { count: n(query.data.cash.count) })} ·{' '}
                    <MoneyText amount={query.data.cash.total} locale={locale} />
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => download(query.data.cash.rows, 'cash-sheet')}
                >
                  <DownloadIcon size={16} />
                  {t('hr.payroll.advice.downloadCash')}
                </Button>
              </li>
            ) : null}
            {query.data.banks.length === 0 && query.data.cash.count === 0 ? (
              <li className="p-3 text-muted-foreground">{t('hr.payroll.advice.none')}</li>
            ) : null}
          </ul>
        ) : null}
      </QueryState>
    </section>
  );
}
