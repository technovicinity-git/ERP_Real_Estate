'use client';
// A booking (P5-07, P5-08): a draft opens the wizard; otherwise the booking with its status banner
// (waiting for approval → link to the inbox), the payment schedule (paid and status per due),
// Reschedule (sum must stay exact; reason required; history kept), Cancel (reason) and the
// schedule's revision history. Starting a booking (`/real-estate/bookings/new?unit=`) creates
// or resumes the unit's draft and opens it.
import {
  isApiError,
  useBooking,
  useBookingSale,
  useBookingTransition,
  useCan,
  useConvertBooking,
  useCreateBooking,
  useReschedule,
} from '@nexus/api-client';
import {
  type BookingDetail,
  type BookingStatus,
  Decimal,
  type ScheduleLine,
  type ScheduleRowInput,
} from '@nexus/contracts';
import { formatDate, formatDateTime, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  ConfirmDialog,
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
  PageHeader,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';

import { PrintMenu } from '../../print/PrintMenu';
import { CancellationDialog } from '../sale/AfterSale';
import { BookingWizard } from './BookingWizard';
import { ScheduleTable, sumOf } from './ScheduleTable';

const STATUS_KEYS: Record<BookingStatus, MessageKey> = {
  draft: 're.bookingStatus.draft',
  pending_approval: 're.bookingStatus.pendingApproval',
  confirmed: 're.bookingStatus.confirmed',
  converted: 're.bookingStatus.converted',
  cancelled: 're.bookingStatus.cancelled',
};
const STATUS_TONE: Record<BookingStatus, string> = {
  draft: 'neutral',
  pending_approval: 'warning',
  confirmed: 'success',
  converted: 'info',
  cancelled: 'danger',
};
const REVISION_KEYS: Record<'generated' | 'rescheduled' | 'milestone', MessageKey> = {
  generated: 're.revision.generated',
  rescheduled: 're.revision.rescheduled',
  milestone: 're.revision.milestone',
};

export function StartBooking({ unitId }: { unitId: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const create = useCreateBooking();
  const started = useRef(false);
  useEffect(() => {
    if (!unitId || started.current) return;
    started.current = true;
    create.mutate(
      { unitId },
      { onSuccess: (out) => router.replace(`/real-estate/bookings/${out.id}`) },
    );
  }, [unitId, create, router]);
  if (!unitId || create.error)
    return (
      <EmptyState
        headingLevel={1}
        title={t('re.wizard.cantStart')}
        description={
          create.error && isApiError(create.error) ? create.error.message : t('re.wizard.pickUnit')
        }
        action={
          <Button asChild>
            <Link href="/real-estate/availability">{t('re.wizard.toGrid')}</Link>
          </Button>
        }
      />
    );
  return (
    <div aria-busy="true" className="flex flex-col gap-3">
      <span className="sr-only">{t('state.loading')}</span>
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

export function BookingPage({ id }: { id: string }) {
  const { t } = useI18n();
  const booking = useBooking(id);
  if (booking.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  if (booking.error || !booking.data)
    return (
      <EmptyState
        headingLevel={1}
        title={t('state.error.title')}
        description={isApiError(booking.error) ? booking.error.message : t('errors.network')}
        action={<Button onClick={() => void booking.refetch()}>{t('state.error.retry')}</Button>}
      />
    );
  const b = booking.data;
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink
            href="/real-estate/bookings"
            label={t('re.booking.list')}
            linkComponent={Link}
          />
        }
        title={
          b.docNo
            ? t('re.booking.titleNo', { no: b.docNo })
            : t('re.booking.titleDraft', { code: b.unit.code })
        }
        description={`${b.project.name} · ${b.unit.code}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {b.status === 'draft' ? null : <PrintMenu entityKey="real_estate.booking" id={b.id} />}
            <StatusBadge tone={STATUS_TONE[b.status]}>{t(STATUS_KEYS[b.status])}</StatusBadge>
          </div>
        }
      />
      {b.status === 'draft' ? <BookingWizard booking={b} /> : <BookingView b={b} />}
    </div>
  );
}

function BookingView({ b }: { b: BookingDetail }) {
  const { t, locale } = useI18n();
  const canReschedule = useCan('re.schedule.reschedule');
  const canCancel = useCan('wf.booking.cancel');
  const canConvert = useCan('wf.booking.convert');
  const canReceive = useCan('re.collection.create');
  const canCancelRefund = useCan('re.cancellation.create');
  const [dialog, setDialog] = useState<'reschedule' | 'cancel' | 'convert' | 'refund' | null>(null);
  const primary = b.applicants.find((a) => a.role === 'primary');
  const sale = useBookingSale(b.id, b.status === 'converted');
  return (
    <div className="flex flex-col gap-4">
      {b.status === 'confirmed' || b.status === 'converted' ? (
        <div className="flex flex-wrap gap-2">
          {canReceive && b.status === 'confirmed' ? (
            <Button asChild>
              <Link href={`/real-estate/collections/new?booking=${b.id}`}>
                {t('re.collection.receive')}
              </Link>
            </Button>
          ) : null}
          {canCancelRefund && b.status === 'confirmed' ? (
            <Button type="button" variant="ghost" onClick={() => setDialog('refund')}>
              {t('re.after.cancelWithRefund')}
            </Button>
          ) : null}
          {canConvert && b.status === 'confirmed' ? (
            <Button type="button" variant="outline" onClick={() => setDialog('convert')}>
              {t('re.sale.make')}
            </Button>
          ) : null}
          {sale.data ? (
            <Button asChild variant="outline">
              <Link href={`/real-estate/sales/${sale.data.id}`}>
                {t('re.sale.open', { no: sale.data.docNo })}
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      {b.status === 'pending_approval' ? (
        <InlineAlert tone="warning">
          {t('re.booking.pendingBanner')}{' '}
          <Link href="/approvals" className="underline">
            {t('re.booking.openApprovals')}
          </Link>
        </InlineAlert>
      ) : null}
      {b.status === 'cancelled' && b.cancelReason ? (
        <InlineAlert tone="danger">
          {t('re.booking.cancelledBecause', { reason: b.cancelReason })}
        </InlineAlert>
      ) : null}
      <dl className="grid gap-3 rounded-card border p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.applicant')}</dt>
          <dd className="font-medium">{primary?.name ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('re.booking.date')}</dt>
          <dd>{formatDate(b.bookingDate, { locale })}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('re.wizard.netPrice')}</dt>
          <dd className="font-medium">
            <MoneyText amount={b.amount} locale={locale} />
          </dd>
        </div>
        {b.vat ? (
          <div>
            <dt className="text-muted-foreground">
              {t('re.wizard.vat', { pct: formatNumber(Number(b.vat.pct), { locale }) })}
            </dt>
            <dd>
              <MoneyText amount={b.vat.amount} locale={locale} />
            </dd>
          </div>
        ) : null}
        {new Decimal(b.discountAmount).gt(0) ? (
          <div>
            <dt className="text-muted-foreground">{t('re.wizard.discount')}</dt>
            <dd>
              <MoneyText amount={b.discountAmount} locale={locale} />
              {b.discountReason ? ` · ${b.discountReason}` : ''}
            </dd>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">{t('re.booking.inWords')}</dt>
          <dd>{locale === 'bn' ? b.amountInWords.bn : b.amountInWords.en}</dd>
        </div>
      </dl>

      <section aria-labelledby="schedule-h" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="schedule-h" className="text-lg font-semibold">
            {t('re.booking.schedule')}
          </h2>
          <div className="flex gap-2">
            {b.status === 'confirmed' && canReschedule ? (
              <Button type="button" variant="outline" onClick={() => setDialog('reschedule')}>
                {t('re.booking.reschedule')}
              </Button>
            ) : null}
            {b.status === 'confirmed' && canCancel ? (
              <Button type="button" variant="ghost" onClick={() => setDialog('cancel')}>
                {t('re.booking.cancel')}
              </Button>
            ) : null}
          </div>
        </div>
        <ScheduleTable
          rows={b.schedule}
          caption={t('re.booking.schedule')}
          showPaid={b.status === 'confirmed'}
        />
      </section>

      {b.revisions.length ? (
        <section aria-labelledby="revisions-h" className="flex flex-col gap-2">
          <h2 id="revisions-h" className="text-lg font-semibold">
            {t('re.booking.history')}
          </h2>
          <ol className="flex flex-col gap-1 text-sm">
            {b.revisions.map((r) => (
              <li key={r.revision} className="rounded-control border px-3 py-2">
                <span className="font-medium">{t(REVISION_KEYS[r.kind])}</span> ·{' '}
                {formatDateTime(r.at, { locale })}
                {r.byName ? ` · ${r.byName}` : ''}
                {r.reason ? <span className="block text-muted-foreground">{r.reason}</span> : null}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {dialog === 'reschedule' ? (
        <RescheduleDialog
          bookingId={b.id}
          schedule={b.schedule}
          amount={b.amount}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === 'cancel' ? <CancelDialog b={b} onClose={() => setDialog(null)} /> : null}
      {dialog === 'convert' ? <ConvertDialog b={b} onClose={() => setDialog(null)} /> : null}
      {dialog === 'refund' ? (
        <CancellationDialog
          bookingId={b.id}
          title={t('re.after.cancelBookingTitle', { no: b.docNo ?? '' })}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;

/** Reschedule a booking's (or its sale's) dues; used by the booking page and Sale 360°. */
export function RescheduleDialog({
  bookingId,
  schedule,
  amount,
  onClose,
  onDone,
}: {
  bookingId: string;
  schedule: readonly ScheduleLine[];
  amount: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t, locale } = useI18n();
  const reschedule = useReschedule(bookingId);
  // VAT dues follow their price dues (P8-01): only the price dues are edited.
  const [rows, setRows] = useState<ScheduleRowInput[]>(
    schedule.flatMap((r) =>
      r.dueType === 'vat'
        ? []
        : [
            {
              dueType: r.dueType,
              label: r.label,
              dueDate: r.dueDate,
              milestoneKey: r.milestoneKey,
              amount: r.amount,
            },
          ],
    ),
  );
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const total = sumOf(
    rows.map((r) => ({ amount: AMOUNT.test(String(r.amount)) ? String(r.amount) : '0' })),
  );
  const off = new Decimal(amount).minus(total);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!reason.trim() || !off.isZero()) return;
    reschedule.mutate(
      { reason: reason.trim(), rows },
      {
        onSuccess: () => {
          toast.success(t('re.booking.rescheduled'));
          onDone?.();
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-3xl">
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>{t('re.booking.reschedule')}</DialogTitle>
            <DialogDescription>
              {t('re.booking.rescheduleHint')} <MoneyText amount={amount} locale={locale} />
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('re.booking.reschedule')}</caption>
              <thead>
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="px-2 py-1 text-start font-medium">
                    #
                  </th>
                  <th scope="col" className="px-2 py-1 text-start font-medium">
                    {t('re.schedule.date')}
                  </th>
                  <th scope="col" className="px-2 py-1 text-end font-medium">
                    {t('re.schedule.amount')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t">
                    <td className="px-2 py-1 tabular-nums">{i + 1}</td>
                    <td className="px-2 py-1">
                      <Input
                        type="date"
                        aria-label={t('re.wizard.rowDate', { n: i + 1 })}
                        value={r.dueDate ?? ''}
                        onChange={(e) =>
                          setRows(
                            rows.map((x, j) =>
                              j === i ? { ...x, dueDate: e.target.value || null } : x,
                            ),
                          )
                        }
                      />
                    </td>
                    <td className="px-2 py-1">
                      <Input
                        inputMode="decimal"
                        className="text-end"
                        aria-label={t('re.wizard.rowAmount', { n: i + 1 })}
                        value={String(r.amount)}
                        onChange={(e) =>
                          setRows(
                            rows.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)),
                          )
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p
            role="status"
            className={`text-sm ${off.isZero() ? 'text-muted-foreground' : 'text-danger'}`}
          >
            {off.isZero()
              ? t('re.wizard.sumOk')
              : t('re.wizard.sumOff', { diff: off.abs().toFixed(2) })}
          </p>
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
          {reschedule.error ? (
            <InlineAlert tone="danger">
              {isApiError(reschedule.error) ? reschedule.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={reschedule.isPending}>
              {t('re.booking.saveSchedule')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({ b, onClose }: { b: BookingDetail; onClose: () => void }) {
  const { t } = useI18n();
  const transition = useBookingTransition(b.id);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')}>
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (!reason.trim()) return;
            transition.mutate(
              { transition: 'cancel', comment: reason.trim() },
              {
                onSuccess: () => {
                  toast.success(t('re.booking.cancelled', { code: b.unit.code }));
                  onClose();
                },
              },
            );
          }}
          className="flex flex-col gap-3"
        >
          <DialogHeader>
            <DialogTitle>{t('re.booking.cancelTitle', { no: b.docNo ?? '' })}</DialogTitle>
            <DialogDescription>
              {t('re.booking.cancelText', { code: b.unit.code })}
            </DialogDescription>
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
          {transition.error ? (
            <InlineAlert tone="danger">
              {isApiError(transition.error) ? transition.error.message : t('errors.network')}
            </InlineAlert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t('re.booking.keep')}
            </Button>
            <Button type="submit" variant="destructive" disabled={transition.isPending}>
              {t('re.booking.cancel')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Booking → sale (`convert`): the unit becomes sold; the sale opens. */
function ConvertDialog({ b, onClose }: { b: BookingDetail; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const convert = useConvertBooking(b.id);
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => (o ? undefined : onClose())}
      title={t('re.sale.makeTitle', { code: b.unit.code })}
      description={t('re.sale.makeText', { code: b.unit.code, no: b.docNo ?? '' })}
      confirmLabel={t('re.sale.make')}
      cancelLabel={t('entity.cancel')}
      onConfirm={async () => {
        try {
          const sale = await convert.mutateAsync();
          toast.success(t('re.sale.made', { no: sale?.docNo ?? '' }));
          onClose();
          if (sale) router.push(`/real-estate/sales/${sale.id}`);
        } catch (e) {
          toast.error(isApiError(e) ? e.message : t('errors.network'));
          onClose();
        }
      }}
    />
  );
}
