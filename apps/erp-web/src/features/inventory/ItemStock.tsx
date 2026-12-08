'use client';
// Item stock card (`inv.ItemStock`, P6-02; purchase-inventory.md "Inventory"): placed on the item
// form's Stock tab. What each warehouse or site holds — quantity in the base unit, weighted-average
// cost and value — the total with the reorder warning, and the latest movements. Read-only: stock
// moves only through documents (opening stock, receipts, issues, transfers, adjustments, counts).
import { isApiError, useCan, useItemStock } from '@nexus/api-client';
import type { ItemStockResponse, StockMoveKind } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, MoneyText, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';

const KIND: Record<StockMoveKind, MessageKey> = {
  opening: 'inv.move.opening',
  receipt: 'inv.move.receipt',
  issue: 'inv.move.issue',
  transfer_in: 'inv.move.transferIn',
  transfer_out: 'inv.move.transferOut',
  adjustment_in: 'inv.move.adjustmentIn',
  adjustment_out: 'inv.move.adjustmentOut',
  return_in: 'inv.move.returnIn',
  return_out: 'inv.move.returnOut',
};

function ScrollTable({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      role="region"
      aria-label={label}
      // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="relative overflow-x-auto rounded-card border"
    >
      <table className="w-full text-sm">{children}</table>
    </div>
  );
}

export function ItemStock({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const itemId = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('inv.stock.read');
  const query = useItemStock(canRead ? itemId : null);

  if (!itemId) return <p className="text-sm text-muted-foreground">{t('inv.stock.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('inv.stock.noAccess')}</p>;
  if (query.error && isApiError(query.error) && query.error.status === 404)
    return <p className="text-sm text-muted-foreground">{t('inv.stock.saveFirst')}</p>;
  return (
    <QueryState
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {query.data ? <StockCard data={query.data} /> : null}
    </QueryState>
  );
}

function StockCard({ data }: { data: ItemStockResponse }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const cost = (v: string) =>
    formatNumber(v, { locale, minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const uom = data.item.uom;

  if (!data.item.stocked)
    return <p className="text-sm text-muted-foreground">{t('inv.stock.notStocked')}</p>;

  return (
    <section aria-labelledby="inv-stock-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="inv-stock-h" className="text-base font-semibold">
          {t('inv.stock.title')}
        </h3>
        <Link
          href="/inventory/reports"
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('inv.stock.reports')}
        </Link>
      </div>

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-card border p-3">
          <dt className="text-xs text-muted-foreground">{t('inv.stock.onHand')}</dt>
          <dd className="font-semibold tabular-nums">
            {qty(data.total.qty)} {uom}
          </dd>
        </div>
        <div className="rounded-card border p-3">
          <dt className="text-xs text-muted-foreground">{t('inv.stock.avgCost')}</dt>
          <dd className="font-semibold tabular-nums">
            {cost(data.total.avgCost)} / {uom}
          </dd>
        </div>
        <div className="rounded-card border p-3">
          <dt className="text-xs text-muted-foreground">{t('inv.stock.value')}</dt>
          <dd className="font-semibold tabular-nums">{money(data.total.value)}</dd>
        </div>
        <div className="rounded-card border p-3">
          <dt className="text-xs text-muted-foreground">{t('inv.stock.reorderLevel')}</dt>
          <dd className="flex flex-wrap items-center gap-2 font-semibold tabular-nums">
            {data.item.reorderLevel === null ? '—' : `${qty(data.item.reorderLevel)} ${uom}`}
            {data.total.belowReorder ? (
              <Badge variant="destructive">{t('inv.stock.reorderNow')}</Badge>
            ) : null}
          </dd>
        </div>
      </dl>

      {data.warehouses.length === 0 ? (
        <p className="rounded-card border p-3 text-sm text-muted-foreground">
          {t('inv.stock.empty')}
        </p>
      ) : (
        <ScrollTable label={t('inv.stock.byWarehouse')}>
          <caption className="sr-only">{t('inv.stock.byWarehouse')}</caption>
          <thead className="bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 text-start">
                {t('inv.stock.warehouse')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('inv.stock.qty', { uom })}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('inv.stock.avgCost')}
              </th>
              <th scope="col" className="p-2 text-end">
                {t('inv.stock.value')}
              </th>
              <th scope="col" className="p-2 text-start">
                {t('inv.stock.lastMove')}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.warehouses.map((w) => (
              <tr key={w.warehouseId} className="border-t">
                <th scope="row" className="p-2 text-start font-normal">
                  <span className="font-medium">{w.code}</span> · {w.name}{' '}
                  <span className="text-xs text-muted-foreground">
                    ({t(w.kind === 'site' ? 'inv.stock.site' : 'inv.stock.store')})
                  </span>
                </th>
                <td className="p-2 text-end tabular-nums">{qty(w.qty)}</td>
                <td className="p-2 text-end tabular-nums">{cost(w.avgCost)}</td>
                <td className="p-2 text-end tabular-nums">{money(w.value)}</td>
                <td className="p-2">
                  {w.lastMoveDate ? formatDate(w.lastMoveDate, { locale }) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}

      {data.moves.length > 0 ? (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold">{t('inv.stock.recent')}</h4>
          <ScrollTable label={t('inv.stock.recent')}>
            <thead className="bg-muted/40 text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-2 text-start">
                  {t('inv.stock.date')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('inv.stock.movement')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('inv.stock.document')}
                </th>
                <th scope="col" className="p-2 text-start">
                  {t('inv.stock.warehouse')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('inv.stock.qty', { uom })}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('inv.stock.value')}
                </th>
                <th scope="col" className="p-2 text-end">
                  {t('inv.stock.balance')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.moves.map((m) => (
                <tr key={m.id} className="border-t">
                  <td className="p-2">{formatDate(m.date, { locale })}</td>
                  <td className="p-2">
                    {t(KIND[m.kind])}
                    {m.reversal ? (
                      <span className="ms-1 text-xs text-muted-foreground">
                        ({t('inv.stock.reversal')})
                      </span>
                    ) : null}
                  </td>
                  <td className="p-2">{m.sourceNo ?? '—'}</td>
                  <td className="p-2">{m.warehouse}</td>
                  <td className="p-2 text-end tabular-nums">{qty(m.qty)}</td>
                  <td className="p-2 text-end tabular-nums">{money(m.value)}</td>
                  <td className="p-2 text-end tabular-nums">{qty(m.qtyAfter)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        </div>
      ) : null}
    </section>
  );
}
