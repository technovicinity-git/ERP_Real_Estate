'use client';
// A cancellation (P5-12): what was paid, what is forfeited and refundable, its approval state and
// the refund instalments; approved refunds are paid one by one out of a cash or bank account
// (`re.cancellation.refund`). A rejected request comes back as a draft and can be sent again.
import {
  isApiError,
  useCan,
  useCancellation,
  useDepositAccounts,
  usePayRefund,
  useRecordTransition,
} from '@nexus/api-client';
import { type CancellationDetail, type Refund, todayIn } from '@nexus/contracts';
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

const STATUS: Record<CancellationDetail['status'], { key: MessageKey; tone: string }> = {
  draft: { key: 're.bookingStatus.draft', tone: 'neutral' },
  pending_approval: { key: 're.bookingStatus.pendingApproval', tone: 'warning' },
  approved: { key: 're.after.statusApproved', tone: 'success' },
  withdrawn: { key: 're.after.statusWithdrawn', tone: 'neutral' },
};

export function CancellationPage({ id }: { id: string }) {
  const { t } = useI18n();
  const c = useCancellation(id);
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
  return <CancellationView c={c.data} />;
}

function CancellationView({ c }: { c: CancellationDetail }) {
  const { t, locale } = useI18n();
  const canPay = useCan('re.cancellation.refund');
  const canSend = useCan('wf.cancellation.approve');
  const transition = useRecordTransition('real_estate.cancellation');
  const [paying, setPaying] = useState<Refund | null>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const row = (label: string, value: ReactNode) => (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end tabular-nums">{value}</dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/real-estate/cancellations"
            label={t('re.after.cancellations')}
            linkComponent={Link}
          />
        }
        title={t('re.after.cancellationOf', { unit: c.unitCode })}
        status={<StatusBadge tone={STATUS[c.status].tone}>{t(STATUS[c.status].key)}</StatusBadge>}
        description={`${c.projectName} · ${c.customerName}`}
        actions={
          c.status === 'draft' && canSend ? (
            <Button
              type="button"
              disabled={transition.isPending}
              onClick={() =>
                transition.mutate(
                  { id: c.id, transition: 'approve' },
                  {
                    onSuccess: (out) =>
                      toast.success(
                        out.outcome === 'pending'
                          ? t('re.after.sentForApproval')
                          : t('re.after.done'),
                      ),
                    onError: (e) => toast.error(isApiError(e) ? e.message : t('errors.network')),
                  },
                )
              }
            >
              {t('re.after.sendForApproval')}
            </Button>
          ) : null
        }
      />
      {c.status === 'pending_approval' ? (
        <InlineAlert tone="warning">
          {t('re.after.cancellationWaiting')}{' '}
          <Link href="/approvals" className="underline">
            {t('re.booking.openApprovals')}
          </Link>
        </InlineAlert>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.after.requested'), formatDate(c.requestDate, { locale }))}
          {row(
            t('re.sale.booking'),
            c.sale ? (
              <Link
                href={`/real-estate/sales/${c.sale.id}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {c.sale.docNo}
              </Link>
            ) : (
              <Link
                href={`/real-estate/bookings/${c.booking.id}`}
                className="text-primary underline-offset-4 hover:underline"
              >
                {c.booking.docNo ?? '—'}
              </Link>
            ),
          )}
          {row(t('re.booking.reason'), c.reason)}
          {row(
            t('re.after.unitAfter'),
            t(c.unitAfter === 'blocked' ? 're.after.unitBlocked' : 're.after.unitAvailable'),
          )}
          {c.executedOn
            ? row(t('re.after.cancelledOn'), formatDate(c.executedOn, { locale }))
            : null}
          {c.voucherDocNo ? row(t('re.collection.voucher'), c.voucherDocNo) : null}
        </dl>
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.after.paid'), money(c.paid))}
          {row(
            c.forfeitureBasis === 'percent'
              ? t('re.after.forfeitedPct', { pct: c.forfeitureValue })
              : t('re.after.forfeited'),
            money(c.forfeiture),
          )}
          {row(t('re.after.adminFee'), money(c.adminFee))}
          {c.other !== '0.00'
            ? row(c.otherNote ?? t('re.after.otherDeduction'), money(c.other))
            : null}
          <div className="border-t pt-1.5 font-semibold">
            {row(t('re.after.refundable'), money(c.refundable))}
          </div>
          {row(t('re.after.refunded'), money(c.refunded))}
        </dl>
      </div>
      <section aria-labelledby="refunds-h" className="flex flex-col gap-2">
        <h2 id="refunds-h" className="text-lg font-semibold">
          {t('re.after.refunds')}
        </h2>
        {c.refunds.length ? (
          <div className="relative overflow-x-auto rounded-card border">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('re.after.refunds')}</caption>
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    #
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('re.schedule.date')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-end font-medium">
                    {t('re.schedule.amount')}
                  </th>
                  <th scope="col" className="px-3 py-2 text-start font-medium">
                    {t('re.schedule.status')}
                  </th>
                  <th scope="col" className="px-3 py-2">
                    <span className="sr-only">{t('re.schedule.actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {c.refunds.map((r) => (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-1.5 tabular-nums">{r.seq}</td>
                    <td className="px-3 py-1.5 tabular-nums">
                      {formatDate(r.dueDate, { locale })}
                    </td>
                    <td className="px-3 py-1.5 text-end tabular-nums">{money(r.amount)}</td>
                    <td className="px-3 py-1.5">
                      <StatusBadge tone={r.status === 'paid' ? 'success' : 'neutral'}>
                        {r.status === 'paid'
                          ? t('re.after.refundPaid', {
                              date: r.paidOn ? formatDate(r.paidOn, { locale }) : '',
                            })
                          : t('re.after.refundOpen')}
                      </StatusBadge>
                      {r.voucherDocNo ? (
                        <span className="ms-2 text-xs text-muted-foreground">{r.voucherDocNo}</span>
                      ) : null}
                    </td>
                    <td className="px-3 py-1.5 text-end">
                      {canPay && c.status === 'approved' && r.status === 'open' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setPaying(r)}
                        >
                          {t('re.after.payRefund')}
                          <span className="sr-only"> {r.seq}</span>
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t('re.after.nothingToRefund')}</p>
        )}
      </section>
      {paying ? <PayRefundDialog c={c} refund={paying} onClose={() => setPaying(null)} /> : null}
    </div>
  );
}

function PayRefundDialog({
  c,
  refund,
  onClose,
}: {
  c: CancellationDetail;
  refund: Refund;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const accounts = useDepositAccounts();
  const pay = usePayRefund(c.id);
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
        refundId: refund.id,
        body: {
          date,
          accountId: account,
          version: c.version,
          ...(chequeNo.trim() ? { chequeNo: chequeNo.trim() } : {}),
        },
      },
      {
        onSuccess: () => {
          toast.success(t('re.after.refundPaidToast', { n: refund.seq }));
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
            <DialogTitle>{t('re.after.payRefundTitle', { n: refund.seq })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm">
            <MoneyText amount={refund.amount} locale={locale} /> · {c.customerName}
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
              {t('re.after.payRefund')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
