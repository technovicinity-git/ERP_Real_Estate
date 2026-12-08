'use client';
// Work order card (`pur.WorkOrderProgress`, P6-06; purchase-inventory.md "Work orders"): on the
// work order form's "Bills and advances" tab. The contract value and what is billed to date; the
// advance agreed, paid, recovered and outstanding; retention and security money held; per BOQ
// item the quantity billed to date and how much of it is done; the running bills and advances.
// While the work order is approved: a new running bill (when none is open) and an advance to the
// contractor (up to what was agreed) — both open as their own documents to finish and post.
import {
  isApiError,
  useCan,
  useCreateContractorAdvance,
  useCreateRunningBill,
  useWorkOrderProgress,
} from '@nexus/api-client';
import type { WorkOrderProgress as Progress } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  FormField,
  InlineAlert,
  Input,
  MoneyText,
  NativeSelect,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, useState } from 'react';

import { QueryState } from '../admin/common';
import { recordHref, ScrollTable, StatusBadge } from './common';

export const WORK_ORDER_STATUS: Record<Progress['workOrder']['status'], MessageKey> = {
  draft: 'pur.status.draft',
  pending_approval: 'pur.status.pendingApproval',
  approved: 'pur.status.approved',
  completed: 'pur.status.completed',
  closed: 'pur.status.closed',
  cancelled: 'pur.status.cancelled',
};
export const RUNNING_BILL_STATUS: Record<Progress['bills'][number]['status'], MessageKey> = {
  draft: 'pur.status.draft',
  pending_approval: 'pur.status.pendingApproval',
  posted: 'pur.status.posted',
  cancelled: 'pur.status.cancelled',
};
const ADVANCE_STATUS: Record<Progress['advances'][number]['status'], MessageKey> = {
  draft: 'pur.status.draft',
  posted: 'pur.status.posted',
  cancelled: 'pur.status.cancelled',
};

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function WorkOrderProgress({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.work_order.read');
  const query = useWorkOrderProgress(canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.wo.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('pur.noAccess')}</p>;
  return (
    <QueryState
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {query.data ? <Card data={query.data} /> : null}
    </QueryState>
  );
}

function Card({ data }: { data: Progress }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const rate = (v: string) =>
    formatNumber(v, { locale, minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const pct = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 2 });
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const w = data.workOrder;
  const notice: MessageKey | null =
    w.status === 'draft' || w.status === 'pending_approval'
      ? 'pur.wo.notApproved'
      : w.status === 'completed'
        ? 'pur.wo.completedHelp'
        : w.status === 'closed'
          ? 'pur.wo.closedHelp'
          : w.status === 'cancelled'
            ? 'pur.wo.cancelledHelp'
            : null;

  return (
    <section aria-labelledby="pur-wo-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="pur-wo-h" className="text-base font-semibold">
          {t('pur.wo.title')}
        </h3>
        <StatusBadge status={w.status} label={t(WORK_ORDER_STATUS[w.status])} />
      </div>

      {notice ? <InlineAlert tone="info">{t(notice)}</InlineAlert> : null}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {(
          [
            ['pur.wo.contractValue', w.total],
            ['pur.wo.billedToDate', w.billedTotal],
            ['pur.wo.retentionHeld', w.retentionHeld],
            ['pur.wo.securityHeld', w.securityHeld],
            ['pur.wo.advanceAgreed', w.advanceAgreed],
            ['pur.wo.advancePaid', w.advancePaid],
            ['pur.wo.advanceRecovered', w.advanceRecovered],
            ['pur.wo.advanceOutstanding', w.advanceOutstanding],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd className="font-medium tabular-nums">{money(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        {t('pur.wo.rates', {
          retention: pct(w.retentionPct),
          security: pct(w.securityPct),
          recovery: pct(w.advanceRecoveryPct),
        })}
      </p>

      <ScrollTable label={t('pur.wo.boqLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('pur.wo.item')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.boqQty')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.rate')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.billedQty')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.done')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.billedValue')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id} className="border-b last:border-0">
              <td className="p-2">
                {l.boqCode ? <span className="font-medium">{l.boqCode} — </span> : null}
                {l.description}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.qty)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">{rate(l.rate)}</td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.billedQty)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">
                <Badge variant={Number(l.donePct) >= 100 ? 'default' : 'secondary'}>
                  {t('pur.wo.donePct', { pct: pct(l.donePct) })}
                </Badge>
              </td>
              <td className="p-2 text-right tabular-nums">{money(l.billedValue)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.wo.bills')}</h4>
          {data.bills.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pur.wo.noBills')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.bills.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={recordHref('purchase.running_bill', b.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {b.docNo ?? '—'}
                    {b.billNo !== null ? ` · ${t('pur.wo.ra', { n: String(b.billNo) })}` : ''}
                  </Link>
                  <span className="flex items-center gap-2">
                    <DateText value={b.date} locale={locale} />
                    <StatusBadge status={b.status} label={t(RUNNING_BILL_STATUS[b.status])} />
                    <MoneyText amount={b.netPayable} locale={locale} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.openBill ? (
            <p className="text-sm text-muted-foreground">
              {t('pur.wo.openBill', { no: data.openBill.docNo ?? '—' })}{' '}
              <Link
                href={recordHref('purchase.running_bill', data.openBill.id)}
                className="text-primary underline underline-offset-4"
              >
                {t('pur.wo.openIt')}
              </Link>
            </p>
          ) : null}
          {data.canBill ? <NewBillButton workOrderId={w.id} /> : null}
        </div>

        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.wo.advances')}</h4>
          {data.advances.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pur.wo.noAdvances')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.advances.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={recordHref('purchase.contractor_advance', a.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {a.docNo ?? '—'}
                  </Link>
                  <span className="flex items-center gap-2">
                    <DateText value={a.date} locale={locale} />
                    <StatusBadge status={a.status} label={t(ADVANCE_STATUS[a.status])} />
                    <MoneyText amount={a.amount} locale={locale} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {data.canAdvance ? <AdvanceForm data={data} /> : null}
    </section>
  );
}

function NewBillButton({ workOrderId }: { workOrderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const canCreate = useCan('pur.running_bill.create');
  const make = useCreateRunningBill(workOrderId);
  const [error, setError] = useState<string | null>(null);
  if (!canCreate) return null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        className="self-start"
        disabled={make.isPending}
        onClick={() => {
          setError(null);
          // mutateAsync: the button unmounts when the refetched card shows the bill open.
          void make.mutateAsync(undefined).then(
            (out) => {
              toast.success(t('pur.wo.billMade', { no: out.docNo }));
              router.push(recordHref('purchase.running_bill', out.id));
            },
            (e: unknown) => setError(isApiError(e) ? e.message : t('errors.network')),
          );
        }}
      >
        {make.isPending ? t('pur.working') : t('pur.wo.newBill')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const AMOUNT = /^\d{1,16}(\.\d{1,2})?$/;

function AdvanceForm({ data }: { data: Progress }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const canCreate = useCan('pur.contractor_advance.create');
  const make = useCreateContractorAdvance(data.workOrder.id);
  const [amount, setAmount] = useState('');
  const [payFrom, setPayFrom] = useState(data.payFrom[0]?.id ?? '');
  const [date, setDate] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<{
    field: 'amount' | 'payFrom' | null;
    message: string;
  } | null>(null);
  if (!canCreate) return null;

  const submit = () => {
    const value = amount.trim().replace(/,/g, '');
    if (!AMOUNT.test(value) || Number(value) <= 0) {
      setError({ field: 'amount', message: t('pur.wo.amountRequired') });
      return;
    }
    if (!payFrom) {
      setError({ field: 'payFrom', message: t('pur.wo.payFromRequired') });
      return;
    }
    setError(null);
    // mutateAsync: the form unmounts when the refetched card has no advance left to pay.
    void make
      .mutateAsync({
        amount: value,
        payFromAccountId: payFrom,
        advanceDate: date || null,
        referenceNo: reference.trim() || null,
      })
      .then(
        (out) => {
          toast.success(t('pur.wo.advanceMade', { no: out.docNo }));
          router.push(recordHref('purchase.contractor_advance', out.id));
        },
        (e: unknown) =>
          setError({ field: null, message: isApiError(e) ? e.message : t('errors.network') }),
      );
  };

  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    submit();
  };

  return (
    <section aria-labelledby="pur-adv-h" className="flex flex-col gap-3 rounded-card border p-3">
      <div>
        <h4 id="pur-adv-h" className="text-sm font-semibold">
          {t('pur.wo.payAdvance')}
        </h4>
        <p className="text-sm text-muted-foreground">
          {t('pur.wo.payAdvanceHelp')} <MoneyText amount={data.advanceLeft} locale={locale} />
        </p>
      </div>
      {data.payFrom.length === 0 ? (
        <InlineAlert tone="warning">{t('pur.wo.noPayFrom')}</InlineAlert>
      ) : (
        // Not a <form>: this card sits inside the record's own form. Enter in a field submits.
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[10rem_minmax(12rem,1fr)_10rem_12rem_auto] lg:items-end">
          <FormField
            label={t('pur.wo.amount')}
            error={error?.field === 'amount' ? error.message : undefined}
          >
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={amount}
                onKeyDown={onEnter}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError(null);
                }}
              />
            )}
          </FormField>
          <FormField
            label={t('pur.wo.payFrom')}
            error={error?.field === 'payFrom' ? error.message : undefined}
          >
            {(p) => (
              <NativeSelect {...p} value={payFrom} onChange={(e) => setPayFrom(e.target.value)}>
                {data.payFrom.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {locale === 'bn' && a.nameBn ? a.nameBn : a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
          <FormField label={t('pur.wo.paidOn')}>
            {(p) => (
              <Input
                {...p}
                type="date"
                value={date}
                onKeyDown={onEnter}
                onChange={(e) => setDate(e.target.value)}
              />
            )}
          </FormField>
          <FormField label={t('pur.wo.reference')}>
            {(p) => (
              <Input
                {...p}
                value={reference}
                maxLength={80}
                onKeyDown={onEnter}
                onChange={(e) => setReference(e.target.value)}
              />
            )}
          </FormField>
          <Button type="button" onClick={submit} disabled={make.isPending}>
            {make.isPending ? t('pur.working') : t('pur.wo.makeAdvance')}
          </Button>
        </div>
      )}
      {error && error.field === null ? (
        <p role="alert" className="text-sm text-destructive">
          {error.message}
        </p>
      ) : null}
    </section>
  );
}
