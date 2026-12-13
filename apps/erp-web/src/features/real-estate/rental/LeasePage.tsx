'use client';
// A lease (P5-15): its terms, what was billed and paid, and the actions — activate a draft (numbers
// it, takes the unit off sale, invoices the deposit and the months due), bill now, receive rent
// (pays the oldest invoices first), cancel a rent receipt, end the lease. A draft's terms are
// edited in the generic form (Edit). Invoices and receipts show as cards on phones, tables wider.
import {
  isApiError,
  useActivateLease,
  useBillLease,
  useCan,
  useCancelRentReceipt,
  useDepositAccounts,
  useEndLease,
  useLease,
  useReceiveRent,
} from '@nexus/api-client';
import {
  Decimal,
  type LeaseDetail,
  RENT_RECEIPT_MODES,
  type RentInvoice,
  type RentReceipt,
  type RentReceiptMode,
  todayIn,
} from '@nexus/contracts';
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
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';

const LEASE_STATUS: Record<LeaseDetail['status'], { key: MessageKey; tone: string }> = {
  draft: { key: 're.lease.statusDraft', tone: 'neutral' },
  active: { key: 're.lease.statusActive', tone: 'success' },
  ended: { key: 're.lease.statusEnded', tone: 'warning' },
};
const INVOICE_STATUS: Record<RentInvoice['status'], { key: MessageKey; tone: string }> = {
  open: { key: 're.lease.invoiceOpen', tone: 'warning' },
  partial: { key: 're.lease.invoicePartial', tone: 'warning' },
  paid: { key: 're.lease.invoicePaid', tone: 'success' },
  cancelled: { key: 're.lease.invoiceCancelled', tone: 'neutral' },
};
const MODE: Record<RentReceiptMode, MessageKey> = {
  cash: 're.mode.cash',
  cheque: 're.mode.cheque',
  bank_transfer: 're.mode.bankTransfer',
  mobile_banking: 're.mode.mobileBanking',
};

export function LeasePage({ id }: { id: string }) {
  const { t } = useI18n();
  const lease = useLease(id);
  if (lease.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-60 w-full" />
      </div>
    );
  if (lease.error || !lease.data)
    return (
      <EmptyState
        headingLevel={1}
        title={
          isApiError(lease.error) && lease.error.code === 'NOT_FOUND'
            ? t('entity.notFound.title')
            : t('state.error.title')
        }
        description={isApiError(lease.error) ? lease.error.message : t('errors.network')}
        action={
          <Button asChild variant="outline">
            <Link href="/real-estate/leases">{t('re.lease.list')}</Link>
          </Button>
        }
      />
    );
  return <LeaseView l={lease.data} />;
}

type DialogKind = 'receive' | 'end' | { cancel: RentReceipt } | null;

function LeaseView({ l }: { l: LeaseDetail }) {
  const { t, locale } = useI18n();
  const canUpdate = useCan('re.lease.update');
  const canCollect = useCan('re.lease.collect');
  const canCancel = useCan('re.lease.cancel');
  const activate = useActivateLease(l.id);
  const bill = useBillLease(l.id);
  const [open, setOpen] = useState<DialogKind>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const date = (v: string | null) => (v ? formatDate(v, { locale }) : '—');
  const row = (label: string, value: ReactNode, extra = '') => (
    <div className={`flex justify-between gap-3 ${extra}`}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end tabular-nums">{value}</dd>
    </div>
  );
  const owes = new Decimal(l.summary.outstanding).gt(0);
  const failed = activate.error ?? bill.error;
  const status = LEASE_STATUS[l.status];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink href="/real-estate/leases" label={t('re.lease.list')} linkComponent={Link} />
        }
        title={
          l.docNo
            ? t('re.lease.titleOf', { no: l.docNo, unit: l.unit.code })
            : t('re.lease.draftOf', { unit: l.unit.code })
        }
        status={<StatusBadge tone={status.tone}>{t(status.key)}</StatusBadge>}
        description={`${l.project.name} · ${l.tenant.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {l.status === 'draft' && canUpdate ? (
              <>
                <Button asChild variant="outline">
                  <Link href={`/e/real_estate/lease/${l.id}`}>{t('entity.edit')}</Link>
                </Button>
                <Button
                  type="button"
                  disabled={activate.isPending}
                  onClick={() =>
                    activate.mutate(
                      { version: l.version },
                      { onSuccess: () => toast.success(t('re.lease.activated')) },
                    )
                  }
                >
                  {t('re.lease.activate')}
                </Button>
              </>
            ) : null}
            {l.status !== 'draft' && canCollect && owes ? (
              <Button type="button" onClick={() => setOpen('receive')}>
                {t('re.lease.receive')}
              </Button>
            ) : null}
            {l.status === 'active' && canUpdate ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={bill.isPending}
                  onClick={() =>
                    bill.mutate(
                      { version: l.version },
                      {
                        onSuccess: (out) =>
                          toast.success(
                            out.raised
                              ? t('re.lease.billed', { n: out.raised })
                              : t('re.lease.nothingToBill'),
                          ),
                      },
                    )
                  }
                >
                  {t('re.lease.billNow')}
                </Button>
                <Button type="button" variant="outline" onClick={() => setOpen('end')}>
                  {t('re.lease.end')}
                </Button>
              </>
            ) : null}
          </div>
        }
      />
      {failed ? (
        <InlineAlert tone="danger">
          {isApiError(failed) ? failed.message : t('errors.network')}
        </InlineAlert>
      ) : null}
      {l.status === 'draft' ? (
        <InlineAlert tone="info">{t('re.lease.draftNote')}</InlineAlert>
      ) : null}
      {l.status === 'ended' ? (
        <InlineAlert tone="warning">
          {t('re.lease.endedNote', { date: date(l.endedOn) })}
          {l.endReason ? ` — ${l.endReason}` : ''}
        </InlineAlert>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [t('re.lease.currentRent'), money(l.currentRent)],
          [t('re.lease.outstanding'), money(l.summary.outstanding)],
          [
            t('re.lease.overdue'),
            <span key="o" className={l.summary.overdueCount ? 'text-destructive' : undefined}>
              {money(l.summary.overdue)}
            </span>,
          ],
          [t('re.lease.depositHeld'), money(l.summary.depositHeld)],
        ].map(([label, value], i) => (
          <div key={i} className="flex flex-col gap-1 rounded-card border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="grid gap-4 lg:grid-cols-2">
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.lease.tenant'), l.tenant.name)}
          {l.tenant.phone ? row(t('re.lease.phone'), l.tenant.phone) : null}
          {row(t('re.lease.unit'), `${l.project.name} · ${l.unit.code}`)}
          {row(t('re.lease.term'), `${date(l.startDate)} – ${date(l.endDate)}`)}
          {row(t('re.lease.billingDay'), String(l.billingDay))}
          {row(t('re.lease.billedThrough'), l.invoicedThrough ?? '—')}
        </dl>
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('re.lease.rent'), money(l.rent))}
          {row(t('re.lease.serviceCharge'), money(l.serviceCharge))}
          {row(t('re.lease.escalation'), `${l.escalationPercent}%`)}
          {row(t('re.lease.deposit'), money(l.securityDeposit))}
          {row(t('re.lease.invoiced'), money(l.summary.invoiced), 'border-t pt-1.5')}
          {row(t('re.lease.paid'), money(l.summary.paid))}
        </dl>
      </div>

      <section aria-labelledby="inv-h" className="flex flex-col gap-2">
        <h2 id="inv-h" className="text-lg font-semibold">
          {t('re.lease.invoices')}
        </h2>
        {l.invoices.length === 0 ? (
          <p className="rounded-card border p-4 text-sm text-muted-foreground">
            {t(l.status === 'draft' ? 're.lease.noInvoicesDraft' : 're.lease.noInvoices')}
          </p>
        ) : (
          <>
            <ul className="flex flex-col gap-2 md:hidden">
              {l.invoices.map((i) => (
                <li key={i.id} className="flex flex-col gap-1 rounded-card border p-3 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium">{invoiceLabel(i, t)}</span>
                    <StatusBadge tone={i.overdue ? 'danger' : INVOICE_STATUS[i.status].tone}>
                      {t(i.overdue ? 're.lease.invoiceOverdue' : INVOICE_STATUS[i.status].key)}
                    </StatusBadge>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {i.docNo} · {t('re.lease.due')} {date(i.dueDate)}
                  </span>
                  <span className="tabular-nums">
                    {money(i.total)} · {t('re.lease.paid')} {money(i.paid)}
                  </span>
                </li>
              ))}
            </ul>
            {/* Focusable so the table scrolls by keyboard when it is wider than the screen. */}
            {}
            <div
              role="region"
              aria-labelledby="inv-h"
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region must be reachable by keyboard (axe scrollable-region-focusable)
              tabIndex={0}
              className="relative hidden overflow-x-auto rounded-card border focus-visible:outline-2 focus-visible:outline-ring md:block"
            >
              <table className="w-full text-sm">
                <caption className="sr-only">{t('re.lease.invoices')}</caption>
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    {[
                      ['re.lease.invoiceNo', 'text-start'],
                      ['re.lease.for', 'text-start'],
                      ['re.lease.due', 'text-start'],
                      ['re.lease.rent', 'text-end'],
                      ['re.lease.serviceCharge', 'text-end'],
                      ['re.lease.total', 'text-end'],
                      ['re.lease.paid', 'text-end'],
                      ['re.schedule.status', 'text-start'],
                      ['re.lease.voucher', 'text-start'],
                    ].map(([k, align]) => (
                      <th key={k} scope="col" className={`px-3 py-2 font-medium ${align}`}>
                        {t(k as MessageKey)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {l.invoices.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="px-3 py-1.5">{i.docNo}</td>
                      <td className="px-3 py-1.5">{invoiceLabel(i, t)}</td>
                      <td className="px-3 py-1.5 tabular-nums">{date(i.dueDate)}</td>
                      <td className="px-3 py-1.5 text-end tabular-nums">{money(i.rent)}</td>
                      <td className="px-3 py-1.5 text-end tabular-nums">
                        {money(i.serviceCharge)}
                      </td>
                      <td className="px-3 py-1.5 text-end tabular-nums">{money(i.total)}</td>
                      <td className="px-3 py-1.5 text-end tabular-nums">{money(i.paid)}</td>
                      <td className="px-3 py-1.5">
                        <StatusBadge tone={i.overdue ? 'danger' : INVOICE_STATUS[i.status].tone}>
                          {t(i.overdue ? 're.lease.invoiceOverdue' : INVOICE_STATUS[i.status].key)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-1.5 text-xs text-muted-foreground">
                        {i.voucherDocNo ?? '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section aria-labelledby="rcpt-h" className="flex flex-col gap-2">
        <h2 id="rcpt-h" className="text-lg font-semibold">
          {t('re.lease.receipts')}
        </h2>
        {l.receipts.length === 0 ? (
          <p className="rounded-card border p-4 text-sm text-muted-foreground">
            {t('re.lease.noReceipts')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {l.receipts.map((r) => (
              <li
                key={r.id}
                className="flex flex-col gap-2 rounded-card border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    {r.docNo} · {date(r.receiptDate)} · {t(MODE[r.mode])}
                    {r.chequeNo ? ` ${r.chequeNo}` : ''}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {r.allocations.length
                      ? r.allocations.map((a) => `${a.invoiceDocNo} ${a.amount}`).join(' · ')
                      : '—'}
                    {r.voucherDocNo ? ` · ${r.voucherDocNo}` : ''}
                  </span>
                  {r.status === 'cancelled' && r.cancelReason ? (
                    <span className="text-xs text-muted-foreground">
                      {t('re.lease.cancelledBecause', { reason: r.cancelReason })}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold tabular-nums">{money(r.amount)}</span>
                  {r.status === 'cancelled' ? (
                    <StatusBadge tone="neutral">{t('re.lease.invoiceCancelled')}</StatusBadge>
                  ) : canCancel ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setOpen({ cancel: r })}
                    >
                      {t('re.lease.cancelReceipt')}
                      <span className="sr-only"> {r.docNo}</span>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {open === 'receive' ? <ReceiveDialog l={l} onClose={() => setOpen(null)} /> : null}
      {open === 'end' ? <EndDialog l={l} onClose={() => setOpen(null)} /> : null}
      {open && typeof open === 'object' ? (
        <CancelReceiptDialog l={l} receipt={open.cancel} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
}

function invoiceLabel(i: RentInvoice, t: ReturnType<typeof useI18n>['t']) {
  return i.kind === 'deposit'
    ? t('re.lease.depositInvoice')
    : t('re.lease.rentFor', { month: i.period ?? '' });
}

function ErrorLine({ error }: { error: unknown }) {
  const { t } = useI18n();
  if (!error) return null;
  return (
    <InlineAlert tone="danger">
      {isApiError(error) ? error.message : t('errors.network')}
    </InlineAlert>
  );
}

function ReceiveDialog({ l, onClose }: { l: LeaseDetail; onClose: () => void }) {
  const { t, locale } = useI18n();
  const accounts = useDepositAccounts();
  const receive = useReceiveRent(l.id);
  const today = todayIn('Asia/Dhaka');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(l.summary.outstanding);
  const [mode, setMode] = useState<RentReceiptMode>('cash');
  const [accountId, setAccountId] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const list = accounts.data ?? [];
  const account = accountId || list[0]?.id || '';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const value = amount.trim();
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(value) || new Decimal(value).lte(0)) {
      setProblem(t('re.collection.amountInvalid'));
      return;
    }
    if (new Decimal(value).gt(l.summary.outstanding)) {
      setProblem(t('re.lease.moreThanOwed', { amount: l.summary.outstanding }));
      return;
    }
    if (mode === 'cheque' && !chequeNo.trim()) {
      setProblem(t('re.lease.chequeNeeded'));
      return;
    }
    setProblem(null);
    receive.mutate(
      {
        date,
        amount: value,
        mode,
        accountId: account,
        version: l.version,
        ...(chequeNo.trim() ? { chequeNo: chequeNo.trim() } : {}),
        ...(reference.trim() ? { referenceNo: reference.trim() } : {}),
      },
      {
        onSuccess: () => {
          toast.success(t('re.lease.received'));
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
            <DialogTitle>{t('re.lease.receiveTitle', { tenant: l.tenant.name })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('re.lease.owes')} <MoneyText amount={l.summary.outstanding} locale={locale} />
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
          <FormField label={t('re.collection.amount')}>
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t('re.collection.mode')}>
            {(p) => (
              <NativeSelect
                {...p}
                value={mode}
                onChange={(e) => setMode(e.target.value as RentReceiptMode)}
              >
                {RENT_RECEIPT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(MODE[m])}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t('re.collection.depositTo')}>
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
          {accounts.isSuccess && !list.length ? (
            <InlineAlert tone="warning">{t('re.collection.noAccounts')}</InlineAlert>
          ) : null}
          {mode === 'cheque' ? (
            <FormField label={t('re.collection.chequeNo')}>
              {(p) => (
                <Input {...p} value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
              )}
            </FormField>
          ) : null}
          {mode === 'bank_transfer' || mode === 'mobile_banking' ? (
            <FormField label={t('re.collection.reference')}>
              {(p) => (
                <Input {...p} value={reference} onChange={(e) => setReference(e.target.value)} />
              )}
            </FormField>
          ) : null}
          {problem ? <InlineAlert tone="danger">{problem}</InlineAlert> : null}
          <ErrorLine error={receive.error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={receive.isPending || !account}>
              {t('re.lease.receive')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function EndDialog({ l, onClose }: { l: LeaseDetail; onClose: () => void }) {
  const { t } = useI18n();
  const end = useEndLease(l.id);
  const today = todayIn('Asia/Dhaka');
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    end.mutate(
      { date, version: l.version, ...(reason.trim() ? { reason: reason.trim() } : {}) },
      {
        onSuccess: () => {
          toast.success(t('re.lease.endedToast'));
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
            <DialogTitle>{t('re.lease.endTitle', { no: l.docNo ?? '' })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('re.lease.endText')}</p>
          <FormField label={t('re.lease.lastDay')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                min={l.startDate}
                max={today}
                value={date}
                onChange={(e) => setDate(e.target.value || today)}
              />
            )}
          </FormField>
          <FormField label={t('re.lease.endReason')}>
            {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <ErrorLine error={end.error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={end.isPending}>
              {t('re.lease.end')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelReceiptDialog({
  l,
  receipt,
  onClose,
}: {
  l: LeaseDetail;
  receipt: RentReceipt;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const cancel = useCancelRentReceipt(l.id);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setProblem(true);
      return;
    }
    cancel.mutate(
      { receiptId: receipt.id, reason: reason.trim(), version: l.version },
      {
        onSuccess: () => {
          toast.success(t('re.lease.receiptCancelled', { no: receipt.docNo }));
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
            <DialogTitle>{t('re.collection.cancelTitle', { no: receipt.docNo })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{t('re.lease.cancelText')}</p>
          <FormField
            label={t('re.lease.cancelReason')}
            error={problem ? t('re.lease.reasonNeeded') : undefined}
          >
            {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <ErrorLine error={cancel.error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('re.collection.keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={cancel.isPending}>
              {t('re.lease.cancelReceipt')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
