'use client';
// An agent's commission (P5-13): the rule it came from, the total and its payout stages. Stages are
// earned by the server (booking confirmed, sale made, collections reaching a threshold) and
// accrued as payable to the agent; an earned stage is paid out of a cash or bank account
// (`re.commission.approve`). A cancelled booking cancels the stages not yet paid.
import {
  isApiError,
  useCan,
  useCommission,
  useDepositAccounts,
  usePayCommission,
} from '@nexus/api-client';
import { type CommissionDetail, type CommissionLine, todayIn } from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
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
  StatusBadge,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';

const LINE_STATUS: Record<CommissionLine['status'], { key: MessageKey; tone: string }> = {
  pending: { key: 're.commission.statusPending', tone: 'neutral' },
  earned: { key: 're.commission.statusEarned', tone: 'warning' },
  paid: { key: 're.commission.statusPaid', tone: 'success' },
  cancelled: { key: 're.commission.statusCancelled', tone: 'danger' },
};

const TRIGGER: Record<CommissionLine['trigger'], MessageKey> = {
  booking_confirmed: 're.commission.triggerBooking',
  sale_made: 're.commission.triggerSale',
  collection_percent: 're.commission.triggerCollection',
};

export function CommissionPage({ id }: { id: string }) {
  const { t } = useI18n();
  const c = useCommission(id);
  if (c.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-60 w-full" />
      </div>
    );
  if (c.error || !c.data)
    return (
      <EmptyState
        headingLevel={1}
        title={t('state.error.title')}
        description={isApiError(c.error) ? c.error.message : t('errors.network')}
        action={<Button onClick={() => void c.refetch()}>{t('state.error.retry')}</Button>}
      />
    );
  return <CommissionView c={c.data} />;
}

function CommissionView({ c }: { c: CommissionDetail }) {
  const { t, locale } = useI18n();
  const canPay = useCan('re.commission.approve');
  const [paying, setPaying] = useState<CommissionLine | null>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const row = (label: string, value: ReactNode, extra = '') => (
    <div className={`flex justify-between gap-3 ${extra}`}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end tabular-nums">{value}</dd>
    </div>
  );
  const basis =
    c.basis === 'percent'
      ? t('re.commission.basisPercent', { value: c.value })
      : c.basis === 'per_sft'
        ? t('re.commission.basisPerSft', { value: c.value })
        : t('re.commission.basisFixed');
  const condition = (l: CommissionLine) =>
    l.trigger === 'collection_percent'
      ? t('re.commission.triggerCollectionAt', { pct: l.thresholdPercent ?? '0' })
      : t(TRIGGER[l.trigger]);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/real-estate/commissions"
            label={t('re.commission.list')}
            linkComponent={Link}
          />
        }
        title={t('re.commission.of', { agent: c.agent.name, unit: c.unitCode })}
        status={
          <StatusBadge tone={c.status === 'active' ? 'success' : 'danger'}>
            {t(c.status === 'active' ? 're.commission.active' : 're.commission.cancelled')}
          </StatusBadge>
        }
        description={c.projectName}
      />
      {c.status === 'cancelled' ? (
        <InlineAlert tone="warning">{t('re.commission.cancelledNote')}</InlineAlert>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.commission.agent'), c.agent.name)}
          {row(
            t('re.sale.booking'),
            <Link
              href={`/real-estate/bookings/${c.booking.id}`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {c.booking.docNo ?? '—'}
            </Link>,
          )}
          {c.sale
            ? row(
                t('re.commission.sale'),
                <Link
                  href={`/real-estate/sales/${c.sale.id}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {c.sale.docNo}
                </Link>,
              )
            : null}
          {row(t('re.commission.rule'), c.ruleName ?? '—')}
          {row(t('re.commission.basis'), basis)}
          {row(t('re.commission.collected'), `${c.collectedPercent}%`)}
        </dl>
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.commission.base'), money(c.baseAmount))}
          {row(t('re.commission.total'), money(c.total), 'border-t pt-1.5 font-semibold')}
          {row(t('re.commission.earned'), money(c.earned))}
          {row(t('re.commission.paid'), money(c.paid))}
        </dl>
      </div>
      <section aria-labelledby="stages-h" className="flex flex-col gap-2">
        <h2 id="stages-h" className="text-lg font-semibold">
          {t('re.commission.stages')}
        </h2>
        {/* Phone: one card per stage; wider screens: a table. */}
        <ul className="flex flex-col gap-2 md:hidden">
          {c.lines.map((l) => (
            <li key={l.id} className="flex flex-col gap-1 rounded-card border p-3 text-sm">
              <div className="flex justify-between gap-2">
                <span className="font-medium">
                  {l.seq}. {condition(l)}
                </span>
                <StatusBadge tone={LINE_STATUS[l.status].tone}>
                  {t(LINE_STATUS[l.status].key)}
                </StatusBadge>
              </div>
              <span className="tabular-nums">
                {l.sharePercent}% · {money(l.amount)}
              </span>
              {canPay && c.status === 'active' && l.status === 'earned' ? (
                <Button type="button" size="sm" variant="outline" onClick={() => setPaying(l)}>
                  {t('re.commission.pay')}
                  <span className="sr-only"> {l.seq}</span>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="relative hidden overflow-x-auto rounded-card border md:block">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('re.commission.stages')}</caption>
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  #
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('re.commission.when')}
                </th>
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('re.commission.share')}
                </th>
                <th scope="col" className="px-3 py-2 text-end font-medium">
                  {t('re.schedule.amount')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('re.schedule.status')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('re.commission.vouchers')}
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">{t('re.schedule.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {c.lines.map((l) => (
                <tr key={l.id} className="border-t">
                  <td className="px-3 py-1.5 tabular-nums">{l.seq}</td>
                  <td className="px-3 py-1.5">{condition(l)}</td>
                  <td className="px-3 py-1.5 text-end tabular-nums">{l.sharePercent}%</td>
                  <td className="px-3 py-1.5 text-end tabular-nums">{money(l.amount)}</td>
                  <td className="px-3 py-1.5">
                    <StatusBadge tone={LINE_STATUS[l.status].tone}>
                      {t(LINE_STATUS[l.status].key)}
                    </StatusBadge>
                    {l.paidOn ? (
                      <span className="ms-2 text-xs text-muted-foreground">
                        {formatDate(l.paidOn, { locale })}
                      </span>
                    ) : l.earnedOn ? (
                      <span className="ms-2 text-xs text-muted-foreground">
                        {formatDate(l.earnedOn, { locale })}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-1.5 text-xs text-muted-foreground">
                    {[l.accrualDocNo, l.payoutDocNo].filter(Boolean).join(' · ') || '—'}
                  </td>
                  <td className="px-3 py-1.5 text-end">
                    {canPay && c.status === 'active' && l.status === 'earned' ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPaying(l)}
                      >
                        {t('re.commission.pay')}
                        <span className="sr-only"> {l.seq}</span>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {paying ? <PayDialog c={c} line={paying} onClose={() => setPaying(null)} /> : null}
    </div>
  );
}

function PayDialog({
  c,
  line,
  onClose,
}: {
  c: CommissionDetail;
  line: CommissionLine;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const accounts = useDepositAccounts();
  const pay = usePayCommission(c.id);
  const today = todayIn('Asia/Dhaka');
  const [date, setDate] = useState(today);
  const [accountId, setAccountId] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const list = accounts.data ?? [];
  const account = accountId || list[0]?.id || '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!account) return;
    pay.mutate(
      {
        lineId: line.id,
        date,
        accountId: account,
        version: c.version,
        ...(chequeNo.trim() ? { chequeNo: chequeNo.trim() } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('re.commission.paidToast', { n: line.seq }));
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.commission.payTitle', { n: line.seq })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            <MoneyText amount={line.amount} locale={locale} /> · {c.agent.name}
          </p>
          <FormField label={t('re.collection.date')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value || today)}
              />
            )}
          </FormField>
          <FormField label={t('re.after.payFrom')}>
            {(p) => (
              <NativeSelect {...p} value={account} onChange={(e) => setAccountId(e.target.value)}>
                {list.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t('re.collection.chequeNo')}>
            {(p) => <Input {...p} value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />}
          </FormField>
          {pay.error ? (
            <InlineAlert tone="danger">
              {isApiError(pay.error) ? pay.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={pay.isPending || !account}>
              {t('re.commission.pay')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
