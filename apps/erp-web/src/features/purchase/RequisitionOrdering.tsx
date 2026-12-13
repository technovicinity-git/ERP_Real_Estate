'use client';
// Requisition ordering card (`pur.RequisitionOrdering`, P6-03; purchase-inventory.md
// "Purchase"): placed on the requisition form's "Quotations and orders" tab. Per line what was
// asked, ordered on approved orders and is left (base unit); the suppliers' quotations, the
// comparative statement and the purchase orders made from it; and — for an approved requisition
// with something left — a draft purchase order without quotations for a chosen supplier.
import {
  isApiError,
  useCan,
  useLookupSearch,
  useOrderFromRequisition,
  useRequisitionProgress,
} from '@nexus/api-client';
import type { RequisitionProgress } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  InlineAlert,
  LookupInput,
  MoneyText,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';
import { useFormLabels } from '../metadata/labels';
import { ORDER_STATUS, recordHref, ScrollTable, StatusBadge } from './common';

const ORDERING: Record<RequisitionProgress['requisition']['orderStatus'], MessageKey> = {
  none: 'pur.ordering.none',
  partial: 'pur.ordering.partial',
  ordered: 'pur.ordering.ordered',
};

export function RequisitionOrdering({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.requisition.read');
  const query = useRequisitionProgress(canRead ? id : null);

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.ordering.saveFirst')}</p>;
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

function Card({ data }: { data: RequisitionProgress }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const open = data.requisition.status === 'approved';
  const left = data.lines.some((l) => Number(l.remaining) > 0);

  return (
    <section aria-labelledby="pur-ordering-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="pur-ordering-h" className="text-base font-semibold">
          {t('pur.ordering.title')}
        </h3>
        <Badge variant={data.requisition.orderStatus === 'ordered' ? 'default' : 'secondary'}>
          {t(ORDERING[data.requisition.orderStatus])}
        </Badge>
      </div>

      {!open && data.requisition.status !== 'closed' ? (
        <InlineAlert tone="info">{t('pur.ordering.notOpen')}</InlineAlert>
      ) : null}

      <ScrollTable label={t('pur.ordering.linesLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('pur.col.item')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.ordering.requested')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.ordering.orderedQty')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.ordering.remaining')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id} className="border-b last:border-0">
              <td className="p-2">
                <span className="font-medium">{l.itemCode}</span> — {l.itemName}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.requested)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.ordered)} {l.uom}
              </td>
              <td className="p-2 text-right font-medium tabular-nums">
                {qty(l.remaining)} {l.uom}
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.ordering.quotations')}</h4>
          {data.quotations.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('pur.ordering.noQuotations')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {data.quotations.map((q) => (
                <li key={q.id} className="flex flex-wrap justify-between gap-2">
                  <Link
                    href={recordHref('purchase.quotation', q.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {q.docNo ?? '—'} · {q.supplier}
                  </Link>
                  <MoneyText amount={q.total} locale={locale} />
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap gap-3 text-sm">
            {open ? (
              <Link
                href={recordHref('purchase.quotation')}
                className="text-primary underline-offset-4 hover:underline"
              >
                {t('pur.ordering.recordQuotation')}
              </Link>
            ) : null}
            {data.comparison ? (
              <Link
                href={recordHref('purchase.comparison', data.comparison.id)}
                className="text-primary underline-offset-4 hover:underline"
              >
                {t('pur.ordering.comparison', { no: data.comparison.docNo ?? '—' })}
              </Link>
            ) : open && data.quotations.length > 0 ? (
              <Link
                href={recordHref('purchase.comparison')}
                className="text-primary underline-offset-4 hover:underline"
              >
                {t('pur.ordering.makeComparison')}
              </Link>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('pur.ordering.orders')}</h4>
          <OrderList orders={data.orders} empty={t('pur.ordering.noOrders')} />
        </div>
      </div>

      {open && left ? <OrderWithoutQuotations requisitionId={data.requisition.id} /> : null}
    </section>
  );
}

export function OrderList({
  orders,
  empty,
}: {
  orders: RequisitionProgress['orders'];
  empty: string;
}) {
  const { t, locale } = useI18n();
  if (orders.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {orders.map((o) => (
        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={recordHref('purchase.order', o.id)}
            className="text-primary underline-offset-4 hover:underline"
          >
            {o.docNo ?? '—'} · {o.supplier}
          </Link>
          <span className="flex items-center gap-2">
            <StatusBadge status={o.status} label={t(ORDER_STATUS[o.status])} />
            <MoneyText amount={o.total} locale={locale} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function OrderWithoutQuotations({ requisitionId }: { requisitionId: string }) {
  const { t } = useI18n();
  const canCreate = useCan('pur.order.create');
  const search = useLookupSearch();
  const labels = useFormLabels();
  const make = useOrderFromRequisition(requisitionId);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [supplierTitle, setSupplierTitle] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<RequisitionProgress['orders']>([]);

  if (!canCreate) return null;
  const submit = () => {
    if (!supplierId) {
      setError(t('pur.ordering.pickSupplier'));
      return;
    }
    setError(null);
    make.mutate(supplierId, {
      onSuccess: (out) => {
        setMade(out.orders);
        toast.success(t('pur.ordering.made'));
      },
      onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
    });
  };

  return (
    <section aria-labelledby="pur-direct-h" className="flex flex-col gap-3 rounded-card border p-3">
      <div>
        <h4 id="pur-direct-h" className="text-sm font-semibold">
          {t('pur.ordering.direct')}
        </h4>
        <p className="text-sm text-muted-foreground">{t('pur.ordering.directHelp')}</p>
      </div>
      <div className="flex flex-col gap-2 md:flex-row md:items-end">
        <div className="flex min-w-64 flex-col gap-1">
          <label htmlFor="pur-direct-supplier" className="text-sm font-medium">
            {t('pur.col.supplier')}
          </label>
          <LookupInput
            id="pur-direct-supplier"
            value={supplierId}
            title={supplierTitle}
            search={(q) => search('core_admin.party', q)}
            onChange={(value, option) => {
              setSupplierId(value);
              setSupplierTitle(option?.title ?? null);
              setError(null);
            }}
            labels={labels}
            invalid={Boolean(error)}
            describedBy={error ? 'pur-direct-error' : undefined}
          />
        </div>
        <Button onClick={submit} disabled={make.isPending}>
          {make.isPending ? t('pur.working') : t('pur.ordering.makeOrder')}
        </Button>
      </div>
      {error ? (
        <p id="pur-direct-error" role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {made.length ? <OrderList orders={made} empty="" /> : null}
    </section>
  );
}
