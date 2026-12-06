'use client';
// The availability grid's side panel (wireframe §2, §4): the unit's facts, its price today with
// the breakdown (server-computed decimals), the active hold (holder only with `re.sale.read`) and
// the actions the user may take — Hold (dialog: customer, hours, hold money), Release hold,
// Block (reason) and Unblock. Actions the user lacks are hidden; offline disables them. A lost
// race (409) says who was faster in words and the grid refreshes in place.
import {
  isApiError,
  useBlockUnit,
  useCan,
  useCreateHold,
  useReleaseHold,
  useUnblockUnit,
  useUnitPrice,
} from '@nexus/api-client';
import type { AvailabilityUnit } from '@nexus/contracts';
import { formatDateTime, formatNumber, formatRelative } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  MoneyText,
  Skeleton,
  StatusBadge,
  Textarea,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { type FormEvent, Fragment, type ReactNode, useId, useState } from 'react';

import { facingText, statusKey, statusTone } from './availability-model';

const MONEY = /^\d{1,16}(\.\d{1,2})?$/;
const PHONE = /^\+?[0-9 -]{6,20}$/;

export interface UnitPanelProps {
  unit: AvailabilityUnit;
  floorLabel: string | null;
  holdHours: number;
  holdMaxHours: number;
  online: boolean;
  onClose: () => void;
}

export function UnitPanel({
  unit: u,
  floorLabel,
  holdHours,
  holdMaxHours,
  online,
  onClose,
}: UnitPanelProps) {
  const { t, locale } = useI18n();
  const price = useUnitPrice(u.id);
  const canHold = useCan('re.hold.create');
  const canRelease = useCan('re.hold.release');
  const canBlock = useCan('re.unit.block');
  const canBook = useCan('re.booking.create');
  const release = useReleaseHold();
  const unblock = useUnblockUnit();
  const [dialog, setDialog] = useState<'hold' | 'block' | null>(null);
  const titleId = useId();

  const conflict = (error: unknown) => {
    if (isApiError(error) && (error.httpStatus === 409 || error.code === 'UNIT_NOT_AVAILABLE'))
      toast.error(t('re.panel.conflict', { code: u.code }));
    else toast.error(isApiError(error) ? error.message : t('errors.network'));
  };

  const row = (label: string, value: ReactNode) => (
    <div className="flex justify-between gap-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-end">{value}</dd>
    </div>
  );
  const money = (amount: string) => <MoneyText amount={amount} locale={locale} />;
  const actions: ReactNode[] = [];
  // Book: an available unit, or one held for a customer (the hold becomes the booking's);
  // a unit held by a booking draft resumes that draft.
  if (canBook && u.status === 'available')
    actions.push(
      <Button key="book" size="sm" asChild>
        <Link href={`/real-estate/bookings/new?unit=${u.id}`}>{t('re.panel.book')}</Link>
      </Button>,
    );
  if (canBook && u.status === 'held' && u.hold)
    actions.push(
      <Button key="book" size="sm" asChild>
        <Link
          href={
            u.hold.draft && u.hold.bookingId
              ? `/real-estate/bookings/${u.hold.bookingId}`
              : `/real-estate/bookings/new?unit=${u.id}`
          }
        >
          {u.hold.draft ? t('re.panel.resumeBooking') : t('re.panel.book')}
        </Link>
      </Button>,
    );
  if (u.status === 'available' && canHold)
    actions.push(
      <Button
        key="hold"
        size="sm"
        variant={canBook ? 'outline' : 'default'}
        disabled={!online}
        onClick={() => setDialog('hold')}
      >
        {t('re.panel.hold', { hours: formatNumber(holdHours, { locale }) })}
      </Button>,
    );
  if (u.status === 'held' && u.hold && canRelease)
    actions.push(
      <Button
        key="release"
        size="sm"
        variant="outline"
        disabled={!online || release.isPending}
        onClick={() =>
          release.mutate(
            { holdId: u.hold!.id },
            {
              onSuccess: () => toast.success(t('re.panel.released', { code: u.code })),
              onError: conflict,
            },
          )
        }
      >
        {t('re.panel.release')}
      </Button>,
    );
  if (u.status === 'available' && canBlock)
    actions.push(
      <Button
        key="block"
        size="sm"
        variant="ghost"
        disabled={!online}
        onClick={() => setDialog('block')}
      >
        {t('re.panel.block')}
      </Button>,
    );
  if (u.status === 'blocked' && canBlock)
    actions.push(
      <Button
        key="unblock"
        size="sm"
        variant="outline"
        disabled={!online || unblock.isPending}
        onClick={() =>
          unblock.mutate(
            { unitId: u.id, version: u.version },
            {
              onSuccess: () => toast.success(t('re.panel.unblocked', { code: u.code })),
              onError: conflict,
            },
          )
        }
      >
        {t('re.panel.unblock')}
      </Button>,
    );

  return (
    // Esc closes the panel and returns focus to the grid cell (wireframe §4); the keys come from
    // the buttons inside, the region itself isn't interactive.
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !dialog) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <header className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2 id={titleId} className="text-lg font-semibold">
            {t('re.panel.title', { code: u.code })}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={statusTone(u.status)}>
              {t(`re.status.${statusKey(u.status)}`)}
            </StatusBadge>
            {u.ownership === 'landowner' ? (
              <Badge variant="secondary">{t('re.grid.landownerShare')}</Badge>
            ) : null}
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={onClose} className="hidden lg:inline-flex">
          {t('re.panel.close')}
        </Button>
      </header>

      <dl className="flex flex-col gap-1.5">
        {row(
          t('re.panel.type'),
          [
            t(`re.unitType.${u.unitType}`),
            u.bedrooms !== null
              ? t('re.panel.beds', { count: formatNumber(u.bedrooms, { locale }) })
              : null,
          ]
            .filter(Boolean)
            .join(' · '),
        )}
        {floorLabel ? row(t('re.grid.floor'), floorLabel) : null}
        {u.sizeSft
          ? row(
              t('re.panel.size'),
              `${formatNumber(u.sizeSft, { locale, maximumFractionDigits: 0 })} ${t('re.grid.sft')}`,
            )
          : null}
        {u.sizeKatha
          ? row(
              t('re.panel.size'),
              `${formatNumber(u.sizeKatha, { locale })} ${t('re.panel.katha')}`,
            )
          : null}
        {u.facing ? row(t('re.grid.facing'), facingText(t, u.facing)) : null}
        {u.view ? row(t('re.panel.view'), u.view) : null}
        {u.corner ? row(t('re.panel.corner'), t('re.panel.yes')) : null}
        {u.blockReason ? row(t('re.panel.blockReason'), u.blockReason) : null}
      </dl>

      {u.hold ? (
        <p className="rounded-md bg-status-held-subtle px-3 py-2 text-sm text-status-held-subtle-foreground">
          {u.hold.draft ? `${t('re.panel.heldDraft')} · ` : null}
          {u.hold.holderName && !u.hold.draft
            ? t('re.panel.heldFor', {
                name: u.hold.holderName,
                until: formatDateTime(u.hold.expiresAt, { locale }),
              })
            : t('re.panel.heldUntil', { until: formatDateTime(u.hold.expiresAt, { locale }) })}{' '}
          ({formatRelative(u.hold.expiresAt, new Date(), { locale })})
        </p>
      ) : null}

      <section aria-label={t('re.panel.price')} className="flex flex-col gap-1.5 border-t pt-3">
        {price.isPending ? (
          <div aria-busy="true" className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <span className="sr-only">{t('state.loading')}</span>
          </div>
        ) : price.error ? (
          <p className="text-sm text-danger">{t('re.panel.priceError')}</p>
        ) : (
          <>
            <dl className="flex flex-col gap-1.5">
              {price.data.ratePerSft !== '0.00'
                ? row(
                    t('re.panel.rate'),
                    <>
                      {money(price.data.ratePerSft)} / {t('re.grid.sft')}
                    </>,
                  )
                : null}
              {row(t('re.panel.base'), money(price.data.base))}
              {price.data.premiums.map((p, i) => (
                <Fragment key={i}>{row(p.label, money(p.amount))}</Fragment>
              ))}
              {price.data.parking !== '0.00'
                ? row(t('re.panel.parking'), money(price.data.parking))
                : null}
              {price.data.utility !== '0.00'
                ? row(t('re.panel.utility'), money(price.data.utility))
                : null}
              {price.data.other !== '0.00'
                ? row(t('re.panel.other'), money(price.data.other))
                : null}
              <div className="flex justify-between gap-3 border-t pt-1.5 font-semibold">
                <dt>{t('re.panel.total')}</dt>
                <dd>{money(price.data.total)}</dd>
              </div>
            </dl>
            {price.data.priceList ? (
              <p className="text-xs text-muted-foreground">
                {t('re.panel.fromList', { list: price.data.priceList.name })}
              </p>
            ) : null}
          </>
        )}
      </section>

      {actions.length ? <div className="flex flex-wrap gap-2 border-t pt-3">{actions}</div> : null}
      {!online && actions.length ? (
        <p className="text-xs text-muted-foreground">{t('re.panel.offline')}</p>
      ) : null}

      {dialog === 'hold' ? (
        <HoldDialog
          unit={u}
          holdHours={holdHours}
          holdMaxHours={holdMaxHours}
          onClose={() => setDialog(null)}
          onConflict={conflict}
        />
      ) : null}
      {dialog === 'block' ? (
        <BlockDialog unit={u} onClose={() => setDialog(null)} onConflict={conflict} />
      ) : null}
    </section>
  );
}

function HoldDialog({
  unit: u,
  holdHours,
  holdMaxHours,
  onClose,
  onConflict,
}: {
  unit: AvailabilityUnit;
  holdHours: number;
  holdMaxHours: number;
  onClose: () => void;
  onConflict: (e: unknown) => void;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const hold = useCreateHold();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [hours, setHours] = useState(String(holdHours));
  const [holdMoney, setHoldMoney] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The confirm text counts from when the dialog opened (the server counts from the request).
  const [openedAt] = useState(() => Date.now());
  const h = Number(hours);
  const until =
    Number.isInteger(h) && h >= 1 && h <= holdMaxHours
      ? formatDateTime(new Date(openedAt + h * 3_600_000), { locale })
      : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found['name'] = t('form.required');
    if (phone.trim() && !PHONE.test(phone.trim())) found['phone'] = t('re.hold.phoneInvalid');
    if (!until)
      found['hours'] = t('re.hold.hoursRange', { max: formatNumber(holdMaxHours, { locale }) });
    if (holdMoney.trim() && !MONEY.test(holdMoney.trim()))
      found['holdMoney'] = t('re.hold.moneyInvalid');
    setErrors(found);
    if (Object.keys(found).length) {
      document.getElementById(`${id}-${Object.keys(found)[0]}`)?.focus();
      return;
    }
    hold.mutate(
      {
        unitId: u.id,
        version: u.version,
        customerName: name.trim(),
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        hours: h,
        ...(holdMoney.trim() ? { holdMoney: holdMoney.trim() } : {}),
      },
      {
        onSuccess: (out) => {
          toast.success(
            t('re.hold.done', {
              code: u.code,
              name: out.hold.customerName ?? name.trim(),
              until: formatDateTime(out.hold.expiresAt, { locale }),
            }),
          );
          onClose();
        },
        onError: (error) => {
          if (isApiError(error) && error.httpStatus === 400 && error.details?.length) {
            const mapped: Record<string, string> = {};
            for (const d of error.details)
              mapped[d.path === 'customerName' ? 'name' : d.path] = d.message;
            setErrors(mapped);
            return;
          }
          onConflict(error);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={t('re.panel.close')}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('re.hold.title', { code: u.code })}</DialogTitle>
            <DialogDescription>
              {until && name.trim()
                ? t('re.hold.confirm', { code: u.code, name: name.trim(), until })
                : t('re.hold.description')}
            </DialogDescription>
          </DialogHeader>
          <FormField
            id={`${id}-name`}
            label={t('re.hold.customer')}
            {...(errors['name'] ? { error: errors['name'] } : {})}
          >
            {(p) => (
              <Input
                {...p}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="off"
              />
            )}
          </FormField>
          <FormField
            id={`${id}-phone`}
            label={t('re.hold.phone')}
            {...(errors['phone'] ? { error: errors['phone'] } : {})}
          >
            {(p) => (
              <Input {...p} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
            )}
          </FormField>
          <FormField
            id={`${id}-hours`}
            label={t('re.hold.hours')}
            hint={t('re.hold.hoursHint', { max: formatNumber(holdMaxHours, { locale }) })}
            {...(errors['hours'] ? { error: errors['hours'] } : {})}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="numeric"
                value={hours}
                onChange={(e) => setHours(e.target.value)}
              />
            )}
          </FormField>
          <FormField
            id={`${id}-holdMoney`}
            label={t('re.hold.money')}
            {...(errors['holdMoney'] ? { error: errors['holdMoney'] } : {})}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={holdMoney}
                onChange={(e) => setHoldMoney(e.target.value)}
              />
            )}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={hold.isPending}>
              {t('re.hold.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BlockDialog({
  unit: u,
  onClose,
  onConflict,
}: {
  unit: AvailabilityUnit;
  onClose: () => void;
  onConflict: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const block = useBlockUnit();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError(t('form.required'));
      document.getElementById(`${id}-reason`)?.focus();
      return;
    }
    block.mutate(
      { unitId: u.id, reason: reason.trim(), version: u.version },
      {
        onSuccess: () => {
          toast.success(t('re.block.done', { code: u.code }));
          onClose();
        },
        onError: (err) => {
          onConflict(err);
          onClose();
        },
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={t('re.panel.close')}>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>{t('re.block.title', { code: u.code })}</DialogTitle>
            <DialogDescription>{t('re.block.confirm', { code: u.code })}</DialogDescription>
          </DialogHeader>
          <FormField id={`${id}-reason`} label={t('re.block.reason')} {...(error ? { error } : {})}>
            {(p) => <Textarea {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
          </FormField>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" variant="destructive" disabled={block.isPending}>
              {t('re.block.submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
