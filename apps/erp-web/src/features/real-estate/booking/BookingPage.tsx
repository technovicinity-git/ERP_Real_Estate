'use client';
// A booking (P5-07, P5-08): a draft opens the wizard; otherwise the booking with its status banner
// (waiting for approval → link to the inbox), the payment schedule (paid and status per due),
// Reschedule (sum must stay exact; reason required; history kept), Cancel (reason) and the
// schedule's revision history. Starting a booking (`/real-estate/bookings/new?unit=`) creates
// or resumes the unit's draft and opens it.
import {
  isApiError,
  useBooking,
  useBookingTransition,
  useCan,
  useCreateBooking,
  useReschedule,
} from '@nexus/api-client';
import {
  type BookingDetail,
  type BookingStatus,
  Decimal,
  type ScheduleRowInput,
} from '@nexus/contracts';
import { formatDate, formatDateTime, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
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
        title={
          b.docNo
            ? t('re.booking.titleNo', { no: b.docNo })
            : t('re.booking.titleDraft', { code: b.unit.code })
        }
        description={`${b.project.name} · ${b.unit.code}`}
        actions={<StatusBadge tone={STATUS_TONE[b.status]}>{t(STATUS_KEYS[b.status])}</StatusBadge>}
      />
      {b.status === 'draft' ? <BookingWizard booking={b} /> : <BookingView b={b} />}
    </div>
  );
}

function BookingView({ b }: { b: BookingDetail }) {
  const { t, locale } = useI18n();
  const canReschedule = useCan('re.schedule.reschedule');
  const canCancel = useCan('wf.booking.cancel');
  const [dialog, setDialog] = useState<'reschedule' | 'cancel' | null>(null);
  const primary = b.applicants.find((a) => a.role === 'primary');
  return (
    <div className="flex flex-col gap-4">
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

      {dialog === 'reschedule' ? <RescheduleDialog b={b} onClose={() => setDialog(null)} /> : null}
      {dialog === 'cancel' ? <CancelDialog b={b} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}

const AMOUNT = /^\d{1,14}(\.\d{1,2})?$/;

function RescheduleDialog({ b, onClose }: { b: BookingDetail; onClose: () => void }) {
  const { t, locale } = useI18n();
  const reschedule = useReschedule(b.id);
  const [rows, setRows] = useState<ScheduleRowInput[]>(
    b.schedule.map((r) => ({
      dueType: r.dueType,
      label: r.label,
      dueDate: r.dueDate,
      milestoneKey: r.milestoneKey,
      amount: r.amount,
    })),
  );
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const total = sumOf(
    rows.map((r) => ({ amount: AMOUNT.test(String(r.amount)) ? String(r.amount) : '0' })),
  );
  const off = new Decimal(b.amount).minus(total);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!reason.trim() || !off.isZero()) return;
    reschedule.mutate(
      { reason: reason.trim(), rows },
      {
        onSuccess: () => {
          toast.success(t('re.booking.rescheduled'));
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
              {t('re.booking.rescheduleHint')} <MoneyText amount={b.amount} locale={locale} />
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
