'use client';
// Purchase order receiving card (`pur.OrderReceiving`, P6-04; purchase-inventory.md "Purchase"):
// on the order form's "Receipts and bills" tab. Per line what was ordered, received and billed
// (in the line's unit); the order's goods receipts and supplier bills; and — when the order allows
// it — a draft goods receipt of what is still to come, or a draft supplier bill of what is
// billable for the supplier's invoice number. Both open as their own documents.
import {
  isApiError,
  useBillOrder,
  useCan,
  useOrderReceiving,
  useReceiveOrder,
} from '@nexus/api-client';
import type { OrderReceiving as Receiving } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  DateText,
  InlineAlert,
  Input,
  MoneyText,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { QueryState } from '../admin/common';
import { recordHref, ScrollTable, StatusBadge } from './common';

export const RECEIVING: Record<Receiving['order']['receiptStatus'], MessageKey> = {
  none: 'pur.recv.receiving.none',
  partial: 'pur.recv.receiving.partial',
  received: 'pur.recv.receiving.received',
};
export const BILLING: Record<Receiving['order']['billStatus'], MessageKey> = {
  none: 'pur.recv.billing.none',
  partial: 'pur.recv.billing.partial',
  billed: 'pur.recv.billing.billed',
};
export const DOC_STATUS: Record<Receiving['bills'][number]['status'], MessageKey> = {
  draft: 'pur.status.draft',
  pending_approval: 'pur.status.pendingApproval',
  posted: 'pur.status.posted',
  cancelled: 'pur.status.cancelled',
};

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function OrderReceiving({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.order.read');
  const query = useOrderReceiving(canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.recv.saveFirst')}</p>;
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

function Card({ data }: { data: Receiving }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const approved = data.order.status === 'approved' || data.order.status === 'closed';

  return (
    <section aria-labelledby="pur-recv-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="pur-recv-h" className="text-base font-semibold">
          {t('pur.recv.title')}
        </h3>
        <Badge variant={data.order.receiptStatus === 'received' ? 'default' : 'secondary'}>
          {t(RECEIVING[data.order.receiptStatus])}
        </Badge>
        <Badge variant={data.order.billStatus === 'billed' ? 'default' : 'secondary'}>
          {t(BILLING[data.order.billStatus])}
        </Badge>
      </div>

      {!approved ? <InlineAlert tone="info">{t('pur.recv.notApproved')}</InlineAlert> : null}

      <ScrollTable label={t('pur.recv.linesLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('pur.col.item')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.recv.ordered')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.recv.received')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.recv.billed')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.recv.toReceive')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id} className="border-b last:border-0">
              <td className="p-2">
                <span className="font-medium">{l.itemCode}</span> — {l.itemName}
                {!l.stocked ? (
                  <span className="ms-2 text-xs text-muted-foreground">
                    {t('pur.recv.notStocked')}
                  </span>
                ) : null}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.ordered)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.received)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.billed)} {l.uom}
              </td>
              <td className="p-2 text-right font-medium tabular-nums">
                {qty(l.toReceive)} {l.uom}
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.recv.receipts')}</h4>
          {data.receipts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pur.recv.noReceipts')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.receipts.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={recordHref('purchase.grn', g.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {g.docNo ?? '—'}
                    {g.challanNo ? ` · ${g.challanNo}` : ''}
                  </Link>
                  <span className="flex items-center gap-2">
                    <DateText value={g.date} locale={locale} />
                    <StatusBadge status={g.status} label={t(DOC_STATUS[g.status])} />
                    <MoneyText amount={g.value} locale={locale} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {data.canReceive ? <ReceiveButton orderId={data.order.id} /> : null}
        </div>

        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.recv.bills')}</h4>
          {data.bills.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pur.recv.noBills')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.bills.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                  <Link
                    href={recordHref('purchase.bill', b.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {b.docNo ?? '—'} · {b.supplierInvoiceNo}
                  </Link>
                  <span className="flex items-center gap-2">
                    <StatusBadge status={b.status} label={t(DOC_STATUS[b.status])} />
                    <MoneyText amount={b.payable} locale={locale} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {data.canBill ? <BillForm orderId={data.order.id} /> : null}
    </section>
  );
}

function ReceiveButton({ orderId }: { orderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const canCreate = useCan('pur.grn.create');
  const receive = useReceiveOrder(orderId);
  const [error, setError] = useState<string | null>(null);
  if (!canCreate) return null;
  return (
    <div className="flex flex-col gap-1">
      <Button
        variant="outline"
        className="self-start"
        disabled={receive.isPending}
        onClick={() => {
          setError(null);
          receive.mutate(undefined, {
            onSuccess: (out) => {
              toast.success(t('pur.recv.receiptMade', { no: out.docNo }));
              router.push(recordHref('purchase.grn', out.id));
            },
            onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
          });
        }}
      >
        {receive.isPending ? t('pur.working') : t('pur.recv.receive')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function BillForm({ orderId }: { orderId: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const canCreate = useCan('pur.bill.create');
  const make = useBillOrder(orderId);
  const [invoiceNo, setInvoiceNo] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!canCreate) return null;

  const submit = () => {
    if (!invoiceNo.trim()) {
      setError(t('pur.recv.invoiceRequired'));
      return;
    }
    setError(null);
    make.mutate(
      { supplierInvoiceNo: invoiceNo.trim(), supplierInvoiceDate: invoiceDate || null },
      {
        onSuccess: (out) => {
          toast.success(t('pur.recv.billMade', { no: out.docNo }));
          router.push(recordHref('purchase.bill', out.id));
        },
        onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  };

  return (
    <section aria-labelledby="pur-bill-h" className="flex flex-col gap-3 rounded-card border p-3">
      <div>
        <h4 id="pur-bill-h" className="text-sm font-semibold">
          {t('pur.recv.enterBill')}
        </h4>
        <p className="text-sm text-muted-foreground">{t('pur.recv.enterBillHelp')}</p>
      </div>
      {/* Not a <form>: this card sits inside the record's own form. Enter in the field submits. */}
      <div className="flex flex-col gap-2 md:flex-row md:items-end">
        <div className="flex min-w-56 flex-col gap-1">
          <label htmlFor="pur-bill-invoice" className="text-sm font-medium">
            {t('pur.recv.invoiceNo')}
          </label>
          <Input
            id="pur-bill-invoice"
            value={invoiceNo}
            maxLength={80}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'pur-bill-error' : undefined}
            onChange={(e) => {
              setInvoiceNo(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              submit();
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="pur-bill-date" className="text-sm font-medium">
            {t('pur.recv.invoiceDate')}
          </label>
          <Input
            id="pur-bill-date"
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
          />
        </div>
        <Button type="button" onClick={submit} disabled={make.isPending}>
          {make.isPending ? t('pur.working') : t('pur.recv.makeBill')}
        </Button>
      </div>
      {error ? (
        <p id="pur-bill-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
