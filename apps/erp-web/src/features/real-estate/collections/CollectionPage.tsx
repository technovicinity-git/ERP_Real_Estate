'use client';
// A money receipt (P5-10): amount, mode, cheque, what it paid (allocations, reversed ones struck
// through), print (preview in a new tab, or the PDF through the print menu) and cancel with a
// reason (`re.collection.cancel`; a cash receipt's voucher is reversed, a cheque not cleared yet
// is cancelled in the cheque register, and the dues open again).
import { isApiError, useCan, useCancelCollection, useCollection } from '@nexus/api-client';
import { type CollectionDetail, Decimal } from '@nexus/contracts';
import { formatDate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
  InlineAlert,
  MoneyText,
  PageHeader,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, type ReactNode, useState } from 'react';

import { PrintMenu } from '../../print/PrintMenu';
import { AllocationTable, COLLECTION_STATUS, MODE_KEYS } from '../sale/SalePage';
import { openReceipt } from './ReceivePayment';

export function CollectionPage({ id }: { id: string }) {
  const { t } = useI18n();
  const c = useCollection(id);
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
  return <CollectionView c={c.data} />;
}

function CollectionView({ c }: { c: CollectionDetail }) {
  const { t, locale } = useI18n();
  const canCancel = useCan('re.collection.cancel');
  const [cancelling, setCancelling] = useState(false);
  const live = c.status === 'received' || (c.status === 'cleared' && !c.chequeNo);
  const row = (label: string, value: ReactNode) => (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/real-estate/collections"
            label={t('re.collection.list')}
            linkComponent={Link}
          />
        }
        title={c.docNo}
        status={
          <StatusBadge tone={COLLECTION_STATUS[c.status].tone}>
            {t(COLLECTION_STATUS[c.status].key)}
          </StatusBadge>
        }
        description={`${c.projectName} · ${c.unitCode} · ${c.payerName}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => openReceipt(c.id, locale)}>
              {t('re.collection.printReceipt')}
            </Button>
            <PrintMenu entityKey="real_estate.collection" id={c.id} />
            {canCancel && live ? (
              <Button type="button" variant="ghost" onClick={() => setCancelling(true)}>
                {t('re.collection.cancel')}
              </Button>
            ) : null}
          </div>
        }
      />
      {c.status === 'bounced' || c.status === 'cancelled' ? (
        <InlineAlert tone="danger">
          {t('re.collection.reversedBanner', { reason: c.cancelReason ?? '' })}
        </InlineAlert>
      ) : null}
      <dl className="grid gap-3 rounded-card border p-4 text-sm sm:grid-cols-3">
        {row(t('re.collection.date'), formatDate(c.receiptDate, { locale }))}
        {row(t('re.collection.amount'), <MoneyText amount={c.amount} locale={locale} />)}
        {row(t('re.collection.mode'), t(MODE_KEYS[c.mode]!))}
        <div className="sm:col-span-3">
          <dt className="text-muted-foreground">{t('re.booking.inWords')}</dt>
          <dd>{locale === 'bn' ? c.amountInWords.bn : c.amountInWords.en}</dd>
        </div>
        {c.chequeNo
          ? row(
              t('re.collection.chequeNo'),
              `${c.chequeNo} · ${c.chequeDate ? formatDate(c.chequeDate, { locale }) : ''}${c.bankName ? ` · ${c.bankName}` : ''}${c.pdc ? ` · ${t('re.collection.pdc')}` : ''}`,
            )
          : null}
        {c.depositAccount ? row(t('re.collection.depositTo'), c.depositAccount.name) : null}
        {c.referenceNo ? row(t('re.collection.reference'), c.referenceNo) : null}
        {row(t('re.collection.voucher'), c.voucherDocNo ?? '—')}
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
        {c.remarks ? row(t('re.collection.remarks'), c.remarks) : null}
      </dl>
      <section aria-labelledby="alloc-h" className="flex flex-col gap-2">
        <h2 id="alloc-h" className="text-lg font-semibold">
          {t('re.collection.allocation')}
        </h2>
        {c.allocations.length ? (
          <AllocationTable allocations={c.allocations} caption={t('re.collection.allocation')} />
        ) : (
          <p className="text-sm text-muted-foreground">{t('re.collection.allAdvance')}</p>
        )}
        {new Decimal(c.advance).gt(0) ? (
          <p className="text-sm">{t('re.collection.heldAdvance', { amount: c.advance })}</p>
        ) : null}
      </section>
      {cancelling ? <CancelDialog c={c} onClose={() => setCancelling(false)} /> : null}
    </div>
  );
}

function CancelDialog({ c, onClose }: { c: CollectionDetail; onClose: () => void }) {
  const { t } = useI18n();
  const cancel = useCancelCollection(c.id);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!reason.trim()) return;
    cancel.mutate(
      { reason: reason.trim(), version: c.version },
      {
        onSuccess: () => {
          toast.success(t('re.collection.cancelled', { no: c.docNo }));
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
            <DialogTitle>{t('re.collection.cancelTitle', { no: c.docNo })}</DialogTitle>
            <DialogDescription>{t('re.collection.cancelText')}</DialogDescription>
          </DialogHeader>
          <FormField
            label={t('re.booking.reason')}
            error={tried && !reason.trim() ? t('re.applicant.required') : null}
          >
            {(p) => (
              <Textarea
                {...p}
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </FormField>
          {cancel.error ? (
            <InlineAlert tone="danger">
              {isApiError(cancel.error) ? cancel.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('re.collection.keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={cancel.isPending}>
              {t('re.collection.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
