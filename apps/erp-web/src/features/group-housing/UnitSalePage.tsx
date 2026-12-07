'use client';
// A land unit sale (P5b-04): the land, member, units and price; payments with their receipts
// (print EN/BN, cancel = reversal) and receiving a payment (never more than is due); a sale
// without payments can be cancelled (units back on sale, the sale voucher reversed).
import {
  isApiError,
  useCan,
  useCancelUnitSale,
  useCancelUnitSalePayment,
  useReceiveUnitSalePayment,
  useUnitSale,
  useUnitSaleOptions,
} from '@nexus/api-client';
import {
  Decimal,
  todayIn,
  UNIT_SALE_PAYMENT_MODES,
  type UnitSaleDetail,
  type UnitSalePayment,
  type UnitSalePaymentMode,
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

import { PrintMenu } from '../print/PrintMenu';

export const PAYMENT_MODE: Record<UnitSalePaymentMode, MessageKey> = {
  cash: 're.mode.cash',
  cheque: 're.mode.cheque',
  pay_order: 'gh.sale.modePayOrder',
  bank_transfer: 're.mode.bankTransfer',
  mobile_banking: 're.mode.mobileBanking',
};

export function openUnitSaleReceipt(id: string, locale: 'en' | 'bn') {
  window.open(
    `/api/v1/print/gh_unit_sale_receipt/group_housing.unit_sale_payment/${id}/preview?locale=${locale}`,
    '_blank',
    'noopener',
  );
}

export function UnitSalePage({ id }: { id: string }) {
  const { t } = useI18n();
  const sale = useUnitSale(id);
  if (sale.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  if (sale.error || !sale.data)
    return (
      <EmptyState
        headingLevel={1}
        title={
          isApiError(sale.error) && sale.error.code === 'NOT_FOUND'
            ? t('entity.notFound.title')
            : t('state.error.title')
        }
        description={isApiError(sale.error) ? sale.error.message : t('errors.network')}
        action={
          <Button asChild variant="outline">
            <Link href="/group-housing/unit-sales">{t('gh.sale.list')}</Link>
          </Button>
        }
      />
    );
  return <SaleView s={sale.data} />;
}

type Open = 'receive' | 'cancel' | { cancel: UnitSalePayment } | null;

function SaleView({ s }: { s: UnitSaleDetail }) {
  const { t, locale } = useI18n();
  const canCollect = useCan('gh.unit_sale.collect');
  const canCancel = useCan('gh.unit_sale.cancel');
  const [open, setOpen] = useState<Open>(null);
  const live = s.status === 'confirmed';
  const owes = live && new Decimal(s.due).gt(0);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const date = (v: string | null) => (v ? formatDate(v, { locale }) : '—');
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
            href="/group-housing/unit-sales"
            label={t('gh.sale.list')}
            linkComponent={Link}
          />
        }
        title={t('gh.sale.titleOf', { no: s.docNo })}
        status={
          <StatusBadge tone={live ? 'success' : 'neutral'}>
            {t(live ? 'gh.sale.confirmed' : 'gh.sale.cancelled')}
          </StatusBadge>
        }
        description={`${s.land.docNo} · ${s.land.name} · ${s.member.memberNo} ${s.member.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {canCollect && owes ? (
              <Button type="button" onClick={() => setOpen('receive')}>
                {t('gh.sale.receive')}
              </Button>
            ) : null}
            {canCancel && live && new Decimal(s.collected).eq(0) ? (
              <Button type="button" variant="outline" onClick={() => setOpen('cancel')}>
                {t('gh.sale.cancelSale')}
              </Button>
            ) : null}
          </div>
        }
      />
      {!live ? (
        <InlineAlert tone="warning">
          {t('gh.sale.cancelledNote', { date: date(s.cancelledOn) })}
          {s.cancelReason ? ` — ${s.cancelReason}` : ''}
        </InlineAlert>
      ) : null}
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          [t('gh.sale.price'), money(s.price)],
          [t('gh.sale.collected'), money(s.collected)],
          [t('gh.sale.due'), money(s.due)],
          [t('gh.sale.unitsCount'), String(s.units.length)],
        ].map(([label, value], i) => (
          <div key={i} className="flex flex-col gap-1 rounded-card border p-3">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-4 lg:grid-cols-2">
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('gh.sale.saleDate'), date(s.saleDate))}
          {row(t('gh.sale.member'), `${s.member.memberNo} · ${s.member.name}`)}
          {s.member.phone ? row(t('gh.member.phone'), s.member.phone) : null}
          {row(t('gh.sale.land'), `${s.land.docNo} · ${s.land.name}`)}
          {row(t('gh.sale.group'), s.group ? `${s.group.code} · ${s.group.name}` : '—')}
          {row(t('gh.sale.units'), s.units.map((u) => u.code).join(', '))}
        </dl>
        <dl className="flex flex-col gap-1.5 rounded-card border p-4 text-sm">
          {row(t('gh.sale.unitPrice'), money(s.unitPrice))}
          {row(t('gh.sale.landCost'), money(s.landCost))}
          {row(t('gh.sale.voucher'), s.voucher?.docNo ?? '—')}
          {s.notes ? row(t('gh.member.notes'), s.notes) : null}
        </dl>
      </div>
      <section aria-labelledby="pay-h" className="flex flex-col gap-2">
        <h2 id="pay-h" className="text-lg font-semibold">
          {t('gh.sale.payments')}
        </h2>
        {s.payments.length === 0 ? (
          <p className="rounded-card border p-4 text-sm text-muted-foreground">
            {t('gh.sale.noPayments')}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {s.payments.map((p) => (
              <li
                key={p.id}
                className="flex flex-col gap-2 rounded-card border p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-medium">
                    {p.docNo} · {date(p.paymentDate)} · {t(PAYMENT_MODE[p.mode])}
                    {p.chequeNo ? ` ${p.chequeNo}` : ''}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {p.account ? `${p.account.code} · ${p.account.name}` : '—'}
                    {p.voucher ? ` · ${p.voucher.docNo}` : ''}
                  </span>
                  {p.status === 'cancelled' && p.cancelReason ? (
                    <span className="text-xs text-muted-foreground">
                      {t('re.lease.cancelledBecause', { reason: p.cancelReason })}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold tabular-nums">{money(p.amount)}</span>
                  {p.status === 'cancelled' ? (
                    <StatusBadge tone="neutral">{t('gh.sale.cancelled')}</StatusBadge>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => openUnitSaleReceipt(p.id, locale)}
                  >
                    {t('gh.sale.printReceipt')}
                    <span className="sr-only"> {p.docNo}</span>
                  </Button>
                  <PrintMenu entityKey="group_housing.unit_sale_payment" id={p.id} />
                  {p.status === 'received' && canCancel ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setOpen({ cancel: p })}
                    >
                      {t('gh.sale.cancelPayment')}
                      <span className="sr-only"> {p.docNo}</span>
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {open === 'receive' ? <ReceiveDialog s={s} onClose={() => setOpen(null)} /> : null}
      {open === 'cancel' ? <CancelSaleDialog s={s} onClose={() => setOpen(null)} /> : null}
      {open && typeof open === 'object' ? (
        <CancelPaymentDialog s={s} payment={open.cancel} onClose={() => setOpen(null)} />
      ) : null}
    </div>
  );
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

function ReceiveDialog({ s, onClose }: { s: UnitSaleDetail; onClose: () => void }) {
  const { t, locale } = useI18n();
  const options = useUnitSaleOptions();
  const receive = useReceiveUnitSalePayment(s.id);
  const today = todayIn('Asia/Dhaka');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(s.due);
  const [mode, setMode] = useState<UnitSalePaymentMode>('cash');
  const [accountId, setAccountId] = useState('');
  const [chequeNo, setChequeNo] = useState('');
  const [bankName, setBankName] = useState('');
  const [reference, setReference] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const list = options.data?.accounts ?? [];
  const account = accountId || list[0]?.id || '';
  const cheque = mode === 'cheque' || mode === 'pay_order';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const value = amount.trim();
    if (!/^\d{1,16}(\.\d{1,2})?$/.test(value) || new Decimal(value).lte(0)) {
      setProblem(t('re.collection.amountInvalid'));
      return;
    }
    if (new Decimal(value).gt(s.due)) {
      setProblem(t('gh.sale.moreThanDue', { amount: s.due }));
      return;
    }
    if (cheque && !chequeNo.trim()) {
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
        version: s.version,
        ...(cheque ? { chequeNo: chequeNo.trim() } : {}),
        ...(cheque && bankName.trim() ? { bankName: bankName.trim() } : {}),
        ...(reference.trim() ? { referenceNo: reference.trim() } : {}),
      },
      {
        onSuccess: (sale) => {
          const latest = sale.payments[0];
          toast.success(t('gh.sale.received', { no: latest?.docNo ?? '' }));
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
            <DialogTitle>{t('gh.sale.receiveTitle', { name: s.member.name })}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {t('gh.sale.due')} <MoneyText amount={s.due} locale={locale} />
          </p>
          <FormField label={t('re.collection.date')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                min={s.saleDate}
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
                onChange={(e) => setMode(e.target.value as UnitSalePaymentMode)}
              >
                {UNIT_SALE_PAYMENT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {t(PAYMENT_MODE[m])}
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
                    {a.code} · {a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          {options.isSuccess && !list.length ? (
            <InlineAlert tone="warning">{t('re.collection.noAccounts')}</InlineAlert>
          ) : null}
          {cheque ? (
            <>
              <FormField label={t('re.collection.chequeNo')}>
                {(p) => (
                  <Input {...p} value={chequeNo} onChange={(e) => setChequeNo(e.target.value)} />
                )}
              </FormField>
              <FormField label={t('gh.sale.bank')}>
                {(p) => (
                  <Input {...p} value={bankName} onChange={(e) => setBankName(e.target.value)} />
                )}
              </FormField>
            </>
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
              {t('gh.sale.receive')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ReasonDialog({
  title,
  text,
  submitLabel,
  pending,
  error,
  onSubmit,
  onClose,
}: {
  title: string;
  text: string;
  submitLabel: string;
  pending: boolean;
  error: unknown;
  onSubmit: (reason: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (reason.trim().length < 3) {
      setProblem(true);
      return;
    }
    onSubmit(reason.trim());
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-md">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{text}</p>
          <FormField
            label={t('re.lease.cancelReason')}
            error={problem ? t('re.lease.reasonNeeded') : undefined}
          >
            {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <ErrorLine error={error} />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('re.collection.keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={pending}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelPaymentDialog({
  s,
  payment,
  onClose,
}: {
  s: UnitSaleDetail;
  payment: UnitSalePayment;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const cancel = useCancelUnitSalePayment(s.id);
  return (
    <ReasonDialog
      title={t('re.collection.cancelTitle', { no: payment.docNo })}
      text={t('gh.sale.cancelPaymentText')}
      submitLabel={t('gh.sale.cancelPayment')}
      pending={cancel.isPending}
      error={cancel.error}
      onClose={onClose}
      onSubmit={(reason) =>
        cancel.mutate(
          { paymentId: payment.id, reason, version: s.version },
          {
            onSuccess: () => {
              toast.success(t('re.lease.receiptCancelled', { no: payment.docNo }));
              onClose();
            },
          },
        )
      }
    />
  );
}

function CancelSaleDialog({ s, onClose }: { s: UnitSaleDetail; onClose: () => void }) {
  const { t } = useI18n();
  const cancel = useCancelUnitSale(s.id);
  return (
    <ReasonDialog
      title={t('gh.sale.cancelTitle', { no: s.docNo })}
      text={t('gh.sale.cancelText')}
      submitLabel={t('gh.sale.cancelSale')}
      pending={cancel.isPending}
      error={cancel.error}
      onClose={onClose}
      onSubmit={(reason) =>
        cancel.mutate(
          { reason, version: s.version },
          {
            onSuccess: () => {
              toast.success(t('gh.sale.saleCancelled', { no: s.docNo }));
              onClose();
            },
          },
        )
      }
    />
  );
}
