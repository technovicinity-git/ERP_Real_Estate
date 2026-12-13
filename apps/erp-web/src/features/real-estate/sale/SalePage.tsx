'use client';
// Sale 360° (wireframe re-sale-360.md, Approved; P5-09): who bought what, what is paid, what is
// overdue and what happens next on one page. Cards come from the server (Decimal strings); tabs
// follow the ARIA tabs pattern and keep `?tab=` in the URL; `R` = Receive payment. Phones get a
// sticky bar with Call and Receive payment. Transfers, registration, handover and cancellation
// are P5-12; until then their tab shows the empty history and their actions are not offered.
import {
  isApiError,
  useCan,
  useCollection,
  useSale,
  useSaleTimeline,
  useUpdateSale,
} from '@nexus/api-client';
import {
  type CollectionStatus,
  Decimal,
  type SaleDetail,
  type ScheduleLine,
  type TimelineEntry,
} from '@nexus/contracts';
import { formatDate, formatDateTime, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  EmptyState,
  FormField,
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
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';

import { AttachmentsTab } from '../../metadata/RecordTabs';
import { PrintMenu } from '../../print/PrintMenu';
import { RescheduleDialog } from '../booking/BookingPage';
import { CHARGE_KEYS, DUE_TYPE_KEYS, ScheduleTable } from '../booking/ScheduleTable';
import {
  CancellationDialog,
  HandoverCard,
  RegistrationCard,
  TransferDialog,
  TransfersTab,
  WaiveDialog,
} from './AfterSale';
import { ReminderDialog, reminderOf } from './ReminderDialog';

const TABS = [
  'schedule',
  'collections',
  'documents',
  'agreement',
  'transfers',
  'timeline',
] as const;
type Tab = (typeof TABS)[number];
const TAB_KEYS: Record<Tab, MessageKey> = {
  schedule: 're.sale.tab.schedule',
  collections: 're.sale.tab.collections',
  documents: 're.sale.tab.documents',
  agreement: 're.sale.tab.agreement',
  transfers: 're.sale.tab.transfers',
  timeline: 're.sale.tab.timeline',
};
const SALE_STATUS: Record<SaleDetail['status'], { key: MessageKey; tone: string }> = {
  active: { key: 're.saleStatus.active', tone: 'success' },
  completed: { key: 're.saleStatus.completed', tone: 'info' },
  cancelled: { key: 're.saleStatus.cancelled', tone: 'danger' },
  transferred: { key: 're.saleStatus.transferred', tone: 'neutral' },
};
export const COLLECTION_STATUS: Record<CollectionStatus, { key: MessageKey; tone: string }> = {
  received: { key: 're.collectionStatus.received', tone: 'info' },
  cleared: { key: 're.collectionStatus.cleared', tone: 'success' },
  bounced: { key: 're.collectionStatus.bounced', tone: 'danger' },
  cancelled: { key: 're.collectionStatus.cancelled', tone: 'neutral' },
};
export const MODE_KEYS: Record<string, MessageKey> = {
  cash: 're.mode.cash',
  cheque: 're.mode.cheque',
  pay_order: 're.mode.payOrder',
  bank_transfer: 're.mode.bankTransfer',
  mobile_banking: 're.mode.mobileBanking',
  online: 're.mode.online',
};

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function SalePage({ id }: { id: string }) {
  const { t } = useI18n();
  const sale = useSale(id);
  if (sale.isPending)
    return (
      <div aria-busy="true" className="flex flex-col gap-3">
        <span className="sr-only">{t('state.loading')}</span>
        <Skeleton className="h-10 w-80" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  if (sale.error || !sale.data)
    return (
      <EmptyState
        headingLevel={1}
        title={t('state.error.title')}
        description={isApiError(sale.error) ? sale.error.message : t('errors.network')}
        action={<Button onClick={() => void sale.refetch()}>{t('state.error.retry')}</Button>}
      />
    );
  return <SaleView s={sale.data} refetch={() => void sale.refetch()} />;
}

function SaleView({ s, refetch }: { s: SaleDetail; refetch: () => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const canReceive = useCan('re.collection.create');
  const canReschedule = useCan('re.schedule.reschedule');
  const canTransfer = useCan('re.transfer.create');
  const canCancel = useCan('re.cancellation.create');
  const canRemind = useCan('re.sale.remind');
  // Online payment links (P8-04) when the payments module is there and the user may send them.
  const canPayLink = useCan('pay.link.send');
  const [rescheduling, setRescheduling] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [dialog, setDialog] = useState<'transfer' | 'cancel' | null>(null);
  const tab: Tab = TABS.includes(params.get('tab') as Tab)
    ? (params.get('tab') as Tab)
    : 'schedule';
  const active = s.status === 'active';
  // Transfer and cancellation only before registration/handover start (P5-12).
  const untouched =
    active && s.registrationStatus === 'not_started' && s.handoverStatus === 'not_started';
  const receiveHref = `/real-estate/collections/new?booking=${s.booking.id}`;
  const showReceive = canReceive && active && !s.summary.settled;
  const primary = s.applicants.find((a) => a.role === 'primary');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'r' || e.ctrlKey || e.metaKey || e.altKey || typing(e.target))
        return;
      if (!showReceive) return;
      e.preventDefault();
      router.push(receiveHref);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [router, receiveHref, showReceive]);

  const setTab = (next: string) => {
    const q = new URLSearchParams(params.toString());
    q.set('tab', next);
    router.replace(`${pathname}?${q.toString()}`, { scroll: false });
  };
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const sum = s.summary;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeader
        breadcrumbs={
          <BackLink href="/real-estate/sales" label={t('re.sale.list')} linkComponent={Link} />
        }
        title={s.docNo}
        status={
          <StatusBadge tone={SALE_STATUS[s.status].tone}>
            {t(SALE_STATUS[s.status].key)}
          </StatusBadge>
        }
        description={[
          s.project.name,
          s.unit.code,
          s.unit.sizeSft ? `${formatNumber(s.unit.sizeSft, { locale })} ${t('re.grid.sft')}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        meta={s.applicants
          .map((a) => (a.role === 'primary' ? a.name : `${a.name} (${t('re.sale.coApplicant')})`))
          .join(', ')}
        actions={
          <div className="flex flex-wrap gap-2">
            {canRemind && reminderOf(s) ? (
              <Button type="button" variant="outline" onClick={() => setReminding(true)}>
                {t('re.reminder.button')}
              </Button>
            ) : null}
            <PrintMenu entityKey="real_estate.sale" id={s.id} />
            {canPayLink && active ? (
              <Button asChild variant="outline">
                <Link href={`/payments/links/new?q=${encodeURIComponent(s.docNo)}`}>
                  {t('pay.link.fromSale')}
                </Link>
              </Button>
            ) : null}
            {canReschedule && active ? (
              <Button type="button" variant="outline" onClick={() => setRescheduling(true)}>
                {t('re.booking.reschedule')}
              </Button>
            ) : null}
            {canTransfer && untouched ? (
              <Button type="button" variant="outline" onClick={() => setDialog('transfer')}>
                {t('re.after.transfer')}
              </Button>
            ) : null}
            {canCancel && untouched && !s.after.cancellation ? (
              <Button type="button" variant="ghost" onClick={() => setDialog('cancel')}>
                {t('re.after.cancelSale')}
              </Button>
            ) : null}
            {showReceive ? (
              <Button asChild className="hidden sm:inline-flex">
                <Link href={receiveHref} aria-keyshortcuts="R">
                  {t('re.collection.receive')}
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      {s.bounced ? (
        <InlineAlert tone="danger">
          {t('re.sale.bouncedBanner', {
            no: s.bounced.chequeNo,
            date: formatDate(s.bounced.date, { locale }),
          })}
        </InlineAlert>
      ) : null}
      {s.after.cancellation && s.after.cancellation.status !== 'approved' ? (
        <InlineAlert tone="warning">
          {t('re.after.cancellationOpen')}{' '}
          <Link
            href={`/real-estate/cancellations/${s.after.cancellation.id}`}
            className="underline"
          >
            {t('re.after.openCancellation')}
          </Link>
        </InlineAlert>
      ) : null}
      {s.status === 'cancelled' || s.status === 'transferred' ? (
        <InlineAlert tone="warning">{t('re.sale.closedBanner')}</InlineAlert>
      ) : sum.settled ? (
        <InlineAlert tone="success">{t('re.sale.settledBanner')}</InlineAlert>
      ) : null}

      <section aria-label={t('re.sale.cards')} className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          className="order-3 lg:order-none"
          label={t('re.sale.total')}
          value={money(sum.total)}
        />
        <StatCard
          className="order-4 lg:order-none"
          label={t('re.sale.paid')}
          value={
            <span className="flex flex-col">
              {money(sum.paid)}
              <span className="text-xs font-normal text-muted-foreground">
                {t('re.sale.paidPercent', { n: sum.paidPercent })}
                {new Decimal(sum.pendingClearance).gt(0)
                  ? ` · ${t('re.sale.pendingClearance', { amount: sum.pendingClearance })}`
                  : ''}
              </span>
            </span>
          }
        />
        <StatCard
          className="order-1 lg:order-none"
          label={t('re.sale.outstanding')}
          value={money(sum.outstanding)}
        />
        <StatCard
          className="order-2 lg:order-none"
          label={t('re.sale.overdue')}
          value={
            <span className="flex flex-col">
              <span className={new Decimal(sum.overdue).gt(0) ? 'text-danger' : undefined}>
                {money(sum.overdue)}
              </span>
              <span className="text-xs font-normal text-muted-foreground">
                {t('re.sale.overdueCount', { count: sum.overdueCount })}
              </span>
            </span>
          }
        />
        <StatCard
          className="order-5 col-span-2 lg:order-none lg:col-span-1"
          label={t('re.sale.nextDue')}
          value={
            sum.nextDue ? (
              <span className="flex flex-col">
                {money(sum.nextDue.amount)}
                <span className="text-xs font-normal text-muted-foreground">
                  {formatDate(sum.nextDue.date, { locale })}
                </span>
              </span>
            ) : (
              '—'
            )
          }
        />
      </section>

      {s.status === 'cancelled' ? null : (
        <div className="grid gap-3 lg:grid-cols-2">
          <RegistrationCard s={s} onChanged={refetch} />
          <HandoverCard s={s} onChanged={refetch} />
        </div>
      )}

      <Tabs value={tab} onValueChange={setTab} className="min-w-0">
        <TabsList className="relative flex max-w-full overflow-x-auto">
          {TABS.map((k) => (
            <TabsTrigger key={k} value={k}>
              {t(TAB_KEYS[k])}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="schedule">
          <ScheduleTab s={s} onChanged={refetch} />
        </TabsContent>
        <TabsContent value="collections">
          <CollectionsTab s={s} />
        </TabsContent>
        <TabsContent value="documents">
          <AttachmentsTab entityKey="real_estate.sale" id={s.id} canWrite={active} />
        </TabsContent>
        <TabsContent value="agreement">
          <AgreementTab s={s} onSaved={refetch} />
        </TabsContent>
        <TabsContent value="transfers">
          {s.after.transfers.length ? (
            <TransfersTab s={s} />
          ) : (
            <EmptyState
              title={t('re.sale.noTransfers')}
              description={t('re.sale.noTransfersText')}
            />
          )}
        </TabsContent>
        <TabsContent value="timeline">
          <TimelineTab id={s.id} active={tab === 'timeline'} />
        </TabsContent>
      </Tabs>

      {reminding ? <ReminderDialog s={s} onClose={() => setReminding(false)} /> : null}
      {rescheduling ? (
        <RescheduleDialog
          bookingId={s.booking.id}
          schedule={s.schedule.filter(
            (r) => r.status !== 'waived' && !(r.chargeKey && CHARGE_KEYS[r.chargeKey]),
          )}
          amount={sum.total}
          onClose={() => setRescheduling(false)}
          onDone={refetch}
        />
      ) : null}

      {dialog === 'transfer' ? (
        <TransferDialog
          s={s}
          onClose={() => {
            setDialog(null);
            refetch();
          }}
        />
      ) : null}
      {dialog === 'cancel' ? (
        <CancellationDialog
          bookingId={s.booking.id}
          title={t('re.after.cancelTitle', { no: s.docNo })}
          onClose={() => {
            setDialog(null);
            refetch();
          }}
        />
      ) : null}

      <div className="sticky bottom-0 z-20 -mx-4 flex gap-2 border-t bg-surface px-4 py-3 shadow-2 sm:hidden">
        {primary?.phone ? (
          <Button asChild variant="outline" className="flex-1">
            <a href={`tel:${primary.phone}`}>{t('re.sale.call')}</a>
          </Button>
        ) : null}
        {showReceive ? (
          <Button asChild className="flex-1">
            <Link href={receiveHref}>{t('re.collection.receive')}</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

type Filter = 'all' | 'due' | 'paid';

function ScheduleTab({ s, onChanged }: { s: SaleDetail; onChanged: () => void }) {
  const { t } = useI18n();
  const canWaive = useCan('re.waiver.create') && s.status !== 'cancelled';
  const [waiving, setWaiving] = useState<ScheduleLine | null>(null);
  const pendingWaiver = new Set(
    s.after.waivers.filter((w) => w.status === 'pending_approval').map((w) => w.scheduleId),
  );
  const waivable = (r: ScheduleLine) =>
    !!r.chargeKey &&
    !!CHARGE_KEYS[r.chargeKey] &&
    r.status !== 'paid' &&
    r.status !== 'waived' &&
    !pendingWaiver.has(r.id ?? '');
  const [filter, setFilter] = useState<Filter>('all');
  const rows = s.schedule.filter((r: ScheduleLine) =>
    filter === 'all'
      ? true
      : filter === 'paid'
        ? r.status === 'paid' || r.status === 'waived'
        : r.status === 'overdue' || r.status === 'due' || r.status === 'partial',
  );
  const latest = s.revisions[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <fieldset className="flex flex-wrap gap-3 text-sm">
          <legend className="sr-only">{t('re.sale.filter')}</legend>
          {(['all', 'due', 'paid'] as const).map((f) => (
            <label key={f} className="flex items-center gap-1">
              <input
                type="radio"
                name="schedule-filter"
                checked={filter === f}
                onChange={() => setFilter(f)}
              />
              {t(
                f === 'all'
                  ? 're.sale.filterAll'
                  : f === 'due'
                    ? 're.sale.filterDue'
                    : 're.sale.filterPaid',
              )}
            </label>
          ))}
        </fieldset>
        {latest ? (
          <span className="text-xs text-muted-foreground">
            {t('re.sale.version', { n: latest.revision })}
          </span>
        ) : null}
      </div>
      {rows.length ? (
        <ScheduleTable
          rows={rows}
          caption={t('re.booking.schedule')}
          showPaid
          {...(canWaive
            ? {
                action: (r: ScheduleLine) =>
                  waivable(r) ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => setWaiving(r)}>
                      {t('re.after.waive')}
                      <span className="sr-only"> {t('re.after.rowN', { n: r.seq })}</span>
                    </Button>
                  ) : r.id && pendingWaiver.has(r.id) ? (
                    <span className="text-xs text-muted-foreground">
                      {t('re.after.waiverPending')}
                    </span>
                  ) : null,
              }
            : {})}
        />
      ) : (
        <p className="text-sm text-muted-foreground">{t('re.sale.noRows')}</p>
      )}
      {waiving ? (
        <WaiveDialog
          due={waiving}
          onClose={() => {
            setWaiving(null);
            onChanged();
          }}
        />
      ) : null}
    </div>
  );
}

function CollectionsTab({ s }: { s: SaleDetail }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<string | null>(null);
  if (!s.collections.length)
    return <EmptyState title={t('re.collection.none')} description={t('re.collection.noneText')} />;
  return (
    <div className="relative overflow-x-auto rounded-card border">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('re.sale.tab.collections')}</caption>
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.collection.no')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.collection.date')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.collection.mode')}
            </th>
            <th scope="col" className="px-3 py-2 text-end font-medium">
              {t('re.collection.amount')}
            </th>
            <th scope="col" className="px-3 py-2 text-start font-medium">
              {t('re.collection.status')}
            </th>
            <th scope="col" className="px-3 py-2">
              <span className="sr-only">{t('re.collection.allocation')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {s.collections.map((c) => (
            <tr key={c.id} className={`border-t ${c.status === 'bounced' ? 'bg-danger/5' : ''}`}>
              <td className="px-3 py-1.5">
                <Link
                  href={`/real-estate/collections/${c.id}`}
                  className="text-primary underline-offset-4 hover:underline"
                >
                  {c.docNo}
                </Link>
              </td>
              <td className="px-3 py-1.5 tabular-nums">{formatDate(c.receiptDate, { locale })}</td>
              <td className="px-3 py-1.5">
                {t(MODE_KEYS[c.mode]!)}
                {c.chequeNo ? ` · ${c.chequeNo}` : ''}
                {c.pdc ? ` · ${t('re.collection.pdc')}` : ''}
              </td>
              <td className="px-3 py-1.5 text-end tabular-nums">
                <MoneyText amount={c.amount} locale={locale} />
              </td>
              <td className="px-3 py-1.5">
                <StatusBadge tone={COLLECTION_STATUS[c.status].tone as 'info'}>
                  {c.status === 'received' && c.chequeNo
                    ? t('re.collection.notCleared')
                    : t(COLLECTION_STATUS[c.status].key)}
                </StatusBadge>
              </td>
              <td className="px-3 py-1.5 text-end">
                <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(c.id)}>
                  {t('re.collection.allocation')}
                  <span className="sr-only"> {c.docNo}</span>
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {open ? <AllocationDialog id={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

export function AllocationTable({
  allocations,
  caption,
}: {
  allocations: NonNullable<ReturnType<typeof useCollection>['data']>['allocations'];
  caption: string;
}) {
  const { t, locale } = useI18n();
  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 text-start font-medium">
            {t('re.schedule.due')}
          </th>
          <th scope="col" className="py-1 text-start font-medium">
            {t('re.schedule.date')}
          </th>
          <th scope="col" className="py-1 text-end font-medium">
            {t('re.schedule.amount')}
          </th>
        </tr>
      </thead>
      <tbody>
        {allocations.map((a, i) => (
          <tr
            key={`${a.scheduleId}-${i}`}
            className={`border-t ${a.reversed ? 'text-muted-foreground line-through' : ''}`}
          >
            <td className="py-1">
              {a.partCount > 1
                ? t('re.due.partOf', {
                    name: t(DUE_TYPE_KEYS[a.dueType]),
                    n: a.partNo,
                    of: a.partCount,
                  })
                : a.label || t(DUE_TYPE_KEYS[a.dueType])}
              {a.source === 'advance' ? ` · ${t('re.collection.fromAdvance')}` : ''}
              {a.reversed ? <span className="sr-only"> {t('re.collection.reversed')}</span> : null}
            </td>
            <td className="py-1 tabular-nums">
              {a.dueDate ? formatDate(a.dueDate, { locale }) : '—'}
            </td>
            <td className="py-1 text-end tabular-nums">
              <MoneyText amount={a.amount} locale={locale} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function AllocationDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  const c = useCollection(id);
  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent closeLabel={t('shell.nav.close')} className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('re.collection.allocationOf', { no: c.data?.docNo ?? '' })}</DialogTitle>
        </DialogHeader>
        {c.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : c.data ? (
          <AllocationTable
            allocations={c.data.allocations}
            caption={t('re.collection.allocation')}
          />
        ) : (
          <InlineAlert tone="danger">{t('errors.network')}</InlineAlert>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AgreementTab({ s, onSaved }: { s: SaleDetail; onSaved: () => void }) {
  const { t } = useI18n();
  const canWrite = useCan('re.sale.write') && s.status === 'active';
  const update = useUpdateSale(s.id);
  const [v, setV] = useState({
    agreementNo: s.agreementNo ?? '',
    agreementDate: s.agreementDate ?? '',
    note: s.note ?? '',
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      {
        version: s.version,
        agreementNo: v.agreementNo || null,
        agreementDate: v.agreementDate || null,
        note: v.note || null,
      },
      {
        onSuccess: () => {
          toast.success(t('re.sale.agreementSaved'));
          onSaved();
        },
      },
    );
  };
  const mask = (nid: string | null) => (nid ? `••••${nid.slice(-4)}` : '—');
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form noValidate onSubmit={submit} className="flex flex-col gap-3">
        <FormField label={t('re.sale.agreementNo')}>
          {(p) => (
            <Input
              {...p}
              value={v.agreementNo}
              readOnly={!canWrite}
              onChange={(e) => setV((x) => ({ ...x, agreementNo: e.target.value }))}
            />
          )}
        </FormField>
        <FormField label={t('re.sale.agreementDate')}>
          {(p) => (
            <Input
              {...p}
              type="date"
              value={v.agreementDate}
              readOnly={!canWrite}
              onChange={(e) => setV((x) => ({ ...x, agreementDate: e.target.value }))}
            />
          )}
        </FormField>
        <FormField label={t('re.sale.note')}>
          {(p) => (
            <Textarea
              {...p}
              rows={2}
              value={v.note}
              readOnly={!canWrite}
              onChange={(e) => setV((x) => ({ ...x, note: e.target.value }))}
            />
          )}
        </FormField>
        {update.error ? (
          <InlineAlert tone="danger">
            {isApiError(update.error) ? update.error.message : t('errors.network')}
          </InlineAlert>
        ) : null}
        {canWrite ? (
          <div>
            <Button type="submit" disabled={update.isPending}>
              {t('re.sale.saveAgreement')}
            </Button>
          </div>
        ) : null}
      </form>
      <div className="flex flex-col gap-4 text-sm">
        <section aria-labelledby="sale-applicants">
          <h3 id="sale-applicants" className="mb-1 font-medium">
            {t('re.wizard.applicants')}
          </h3>
          <ul className="flex flex-col gap-1">
            {s.applicants.map((a) => (
              <li key={a.partyId}>
                {a.name} · {a.code}
                {a.role === 'primary' ? ` · ${t('re.wizard.primary')}` : ''} · {t('re.sale.nid')}{' '}
                {mask(a.nid)}
                {a.phone ? ` · ${a.phone}` : ''}
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby="sale-nominees">
          <h3 id="sale-nominees" className="mb-1 font-medium">
            {t('re.wizard.nominees')}
          </h3>
          {s.nominees.length ? (
            <ul className="flex flex-col gap-1">
              {s.nominees.map((n, i) => (
                <li key={i}>
                  {n.name} · {n.relation} · {n.sharePercent}%
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">—</p>
          )}
        </section>
        <p>
          {t('re.sale.booking')}:{' '}
          <Link
            href={`/real-estate/bookings/${s.booking.id}`}
            className="text-primary underline-offset-4 hover:underline"
          >
            {s.booking.docNo ?? '—'}
          </Link>
        </p>
        {s.after.commission ? <CommissionCard c={s.after.commission} /> : null}
      </div>
    </div>
  );
}

/** The agent's commission on this sale (P5-13); opens the commission for its stages. */
function CommissionCard({ c }: { c: NonNullable<SaleDetail['after']['commission']> }) {
  const { t, locale } = useI18n();
  const canRead = useCan('re.commission.read');
  return (
    <section
      aria-labelledby="commission-h"
      className="flex flex-col gap-1.5 rounded-card border p-3"
    >
      <h3 id="commission-h" className="font-medium">
        {t('re.commission.title')}
      </h3>
      <dl className="flex flex-col gap-1">
        {(
          [
            [t('re.commission.agent'), c.agentName],
            [t('re.commission.total'), <MoneyText key="t" amount={c.total} locale={locale} />],
            [t('re.commission.earned'), <MoneyText key="e" amount={c.earned} locale={locale} />],
            [t('re.commission.paid'), <MoneyText key="p" amount={c.paid} locale={locale} />],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-end tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {canRead ? (
        <Link
          href={`/real-estate/commissions/${c.id}`}
          className="text-primary underline-offset-4 hover:underline"
        >
          {t('re.commission.open')}
        </Link>
      ) : null}
    </section>
  );
}

const TIMELINE_KEYS: Record<string, MessageKey> = {
  'real_estate.collection:create': 're.timeline.receipt',
  'real_estate.collection:transition': 're.timeline.receiptStatus',
  'real_estate.sale:create': 're.timeline.saleMade',
  'real_estate.sale:update': 're.timeline.saleEdited',
  'real_estate.booking:transition': 're.timeline.bookingStatus',
  'real_estate.booking:update': 're.timeline.bookingEdited',
};

function TimelineTab({ id, active }: { id: string; active: boolean }) {
  const { t, locale } = useI18n();
  const timeline = useSaleTimeline(id, active);
  if (timeline.isPending) return <Skeleton className="h-40 w-full" />;
  if (timeline.error) return <InlineAlert tone="danger">{t('errors.network')}</InlineAlert>;
  const items = timeline.data ?? [];
  if (!items.length)
    return <p className="text-sm text-muted-foreground">{t('re.sale.noHistory')}</p>;
  const line = (e: TimelineEntry) => {
    const key = TIMELINE_KEYS[`${e.entity}:${e.action}`];
    const d = e.details;
    const facts = [d['docNo'], d['to'], d['amount'], d['reason']]
      .filter((x) => x !== undefined && x !== null && x !== '')
      .map(String)
      .join(' · ');
    return `${key ? t(key) : e.action}${facts ? ` — ${facts}` : ''}`;
  };
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {items.map((e, i) => (
        <li key={`${e.at}-${i}`} className="rounded-control border px-3 py-2">
          <span className="font-medium">{line(e)}</span>
          <span className="block text-xs text-muted-foreground">
            {formatDateTime(e.at, { locale })}
            {e.actorName ? ` · ${e.actorName}` : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}
