'use client';
// Comparative statement card (`pur.ComparativeStatement`, P6-03; purchase-inventory.md
// "Purchase"): placed on the statement form. The suppliers' quotations for the requisition side by
// side — validity, delivery, payment terms, totals — and per requisition line each offer's rate,
// VAT and amount with the lowest landed price marked. On a draft the buyer picks one offer per
// line (radio per row, keyboard-first); another than the lowest needs a reason; expired or
// unpriced offers can't be picked. Once the statement is approved, "Make purchase orders" makes
// one draft order per chosen supplier.
import {
  isApiError,
  useCan,
  useComparisonStatement,
  useOrdersFromComparison,
  useSaveComparisonSelection,
} from '@nexus/api-client';
import { type ComparisonStatement as Statement, Decimal } from '@nexus/contracts';
import { formatDate, formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Badge,
  Button,
  EmptyState,
  InlineAlert,
  Input,
  MoneyText,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { QueryState } from '../admin/common';
import { recordHref, ScrollTable } from './common';
import { OrderList } from './RequisitionOrdering';

export function ComparativeStatement({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.comparison.read');
  const query = useComparisonStatement(canRead ? id : null);

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.cs.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('pur.noAccess')}</p>;
  return (
    <QueryState
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {query.data ? (
        // A new version (saved, approved) starts the picks from the server again.
        <Matrix
          key={`${query.data.comparison.version}:${query.data.comparison.status}`}
          data={query.data}
        />
      ) : null}
    </QueryState>
  );
}

type Pick = { quotationLineId: string | null; reason: string };

function Matrix({ data }: { data: Statement }) {
  const { t, locale } = useI18n();
  const canUpdate = useCan('pur.comparison.update');
  const editable = data.comparison.editable && canUpdate;
  const save = useSaveComparisonSelection(data.comparison.id);
  const initial = useMemo(
    () =>
      Object.fromEntries(
        data.lines.map((l) => [
          l.requisitionLineId,
          {
            quotationLineId: l.selected?.quotationLineId ?? null,
            reason: l.selected?.reason ?? '',
          },
        ]),
      ) as Record<string, Pick>,
    [data],
  );
  const [picks, setPicks] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const dirty = JSON.stringify(picks) !== JSON.stringify(initial);
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const rate = (v: string) =>
    formatNumber(v, { locale, minimumFractionDigits: 2, maximumFractionDigits: 4 });

  const offerOf = (lineId: string) => {
    const pick = picks[lineId]?.quotationLineId;
    if (!pick) return null;
    return data.lines
      .find((l) => l.requisitionLineId === lineId)
      ?.offers.find((o) => o.quotationLineId === pick);
  };
  const total = data.lines.reduce((sum, l) => {
    const o = offerOf(l.requisitionLineId);
    return o?.amount ? sum.add(o.amount) : sum;
  }, new Decimal(0));

  const setPick = (lineId: string, patch: Partial<Pick>) => {
    setPicks((p) => ({ ...p, [lineId]: { ...p[lineId]!, ...patch } }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => k !== lineId)));
  };

  const submit = () => {
    setFormError(null);
    setErrors({});
    save.mutate(
      {
        version: data.comparison.version,
        lines: data.lines.map((l) => ({
          requisitionLineId: l.requisitionLineId,
          quotationLineId: picks[l.requisitionLineId]?.quotationLineId ?? null,
          reason: picks[l.requisitionLineId]?.reason.trim() || null,
        })),
      },
      {
        onSuccess: () => toast.success(t('pur.cs.saved')),
        onError: (e) => {
          if (!isApiError(e)) return setFormError(t('errors.network'));
          const detail = e.details?.[0];
          const at = detail ? /^lines\[(\d+)\]/.exec(detail.path) : null;
          const line = at ? data.lines[Number(at[1])] : undefined;
          if (line) setErrors({ [line.requisitionLineId]: detail!.message });
          else setFormError(e.message);
        },
      },
    );
  };

  if (data.suppliers.length === 0)
    return (
      <EmptyState
        headingLevel={3}
        title={t('pur.cs.noQuotations')}
        description={t('pur.cs.noQuotationsHelp')}
        action={
          <Link
            href={recordHref('purchase.quotation')}
            className="text-sm text-primary underline-offset-4 hover:underline"
          >
            {t('pur.ordering.recordQuotation')}
          </Link>
        }
      />
    );

  return (
    <section aria-labelledby="pur-cs-h" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="pur-cs-h" className="text-base font-semibold">
          {t('pur.cs.title')}
        </h3>
        <Link
          href={recordHref('purchase.requisition', data.comparison.requisitionId)}
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('pur.cs.requisition', { no: data.comparison.requisitionNo ?? '—' })}
        </Link>
      </div>

      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label={t('pur.cs.suppliers')}>
        {data.suppliers.map((s) => (
          <li key={s.quotationId} className="flex flex-col gap-1 rounded-card border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">{s.supplier}</span>
              {s.expired ? <Badge variant="destructive">{t('pur.cs.expired')}</Badge> : null}
            </div>
            <Link
              href={recordHref('purchase.quotation', s.quotationId)}
              className="text-primary underline-offset-4 hover:underline"
            >
              {s.docNo ?? '—'}
            </Link>
            <span className="text-muted-foreground">
              {t('pur.cs.validUntil')}: {s.validUntil ? formatDate(s.validUntil, { locale }) : '—'}
            </span>
            <span className="text-muted-foreground">
              {t('pur.cs.delivery')}:{' '}
              {s.deliveryDays === null ? '—' : t('pur.cs.days', { n: qty(String(s.deliveryDays)) })}
            </span>
            {s.paymentTerms ? (
              <span className="text-muted-foreground">
                {t('pur.cs.terms')}: {s.paymentTerms}
              </span>
            ) : null}
            <span className="font-medium">
              {t('pur.cs.quoted')}: <MoneyText amount={s.total} locale={locale} />
            </span>
          </li>
        ))}
      </ul>

      {formError ? <InlineAlert>{formError}</InlineAlert> : null}

      <ScrollTable label={t('pur.cs.matrixLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left align-bottom">
            <th scope="col" className="p-2 font-medium">
              {t('pur.col.item')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.col.qty')}
            </th>
            {data.suppliers.map((s) => (
              <th key={s.quotationId} scope="col" className="min-w-40 p-2 font-medium">
                {s.supplier}
              </th>
            ))}
            {editable ? (
              <th scope="col" className="p-2 font-medium">
                {t('pur.cs.none')}
              </th>
            ) : null}
            <th scope="col" className="min-w-56 p-2 font-medium">
              {t('pur.cs.reason')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => {
            const pick = picks[l.requisitionLineId]!;
            const chosen = offerOf(l.requisitionLineId);
            const needsReason = Boolean(chosen && !chosen.lowest);
            const error = errors[l.requisitionLineId];
            const name = `pick-${l.requisitionLineId}`;
            const itemLabel = `${l.itemCode} ${l.itemName}`;
            return (
              <tr key={l.requisitionLineId} className="border-b align-top last:border-0">
                <th scope="row" className="p-2 text-left font-normal">
                  <span className="font-medium">{l.itemCode}</span> — {l.itemName}
                </th>
                <td className="p-2 text-right tabular-nums">
                  {qty(l.qty)} {l.uom}
                </td>
                {data.suppliers.map((s) => {
                  const o = l.offers.find((x) => x.quotationId === s.quotationId);
                  const selectable = Boolean(o && o.rate !== null && !s.expired);
                  const selected = Boolean(o && pick.quotationLineId === o.quotationLineId);
                  return (
                    <td
                      key={s.quotationId}
                      className={
                        selected ? 'bg-primary/10 p-2 ring-1 ring-primary ring-inset' : 'p-2'
                      }
                    >
                      {!o || o.rate === null ? (
                        <span className="text-muted-foreground">{t('pur.cs.notQuoted')}</span>
                      ) : (
                        <label className="flex items-start gap-2">
                          {editable ? (
                            <input
                              type="radio"
                              name={name}
                              className="mt-1 size-4 accent-primary"
                              checked={selected}
                              disabled={!selectable}
                              onChange={() =>
                                setPick(l.requisitionLineId, { quotationLineId: o.quotationLineId })
                              }
                              aria-label={t('pur.cs.choose', {
                                supplier: s.supplier,
                                item: itemLabel,
                              })}
                            />
                          ) : null}
                          <span className="flex flex-col tabular-nums">
                            <span>
                              {rate(o.rate)} / {l.uom}
                              {Number(o.vatPct) > 0 ? (
                                <span className="text-muted-foreground">
                                  {' '}
                                  + {t('pur.cs.vat', { pct: qty(o.vatPct) })}
                                </span>
                              ) : null}
                            </span>
                            {o.amount ? <MoneyText amount={o.amount} locale={locale} /> : null}
                            {o.brand ? (
                              <span className="text-xs text-muted-foreground">{o.brand}</span>
                            ) : null}
                            <span className="flex flex-wrap gap-1">
                              {o.lowest ? <Badge>{t('pur.cs.lowest')}</Badge> : null}
                              {!editable && selected ? (
                                <Badge variant="secondary">{t('pur.cs.chosen')}</Badge>
                              ) : null}
                            </span>
                          </span>
                        </label>
                      )}
                    </td>
                  );
                })}
                {editable ? (
                  <td className="p-2">
                    <input
                      type="radio"
                      name={name}
                      className="size-4 accent-primary"
                      checked={pick.quotationLineId === null}
                      onChange={() => setPick(l.requisitionLineId, { quotationLineId: null })}
                      aria-label={t('pur.cs.chooseNone', { item: itemLabel })}
                    />
                  </td>
                ) : null}
                <td className="p-2">
                  {editable && needsReason ? (
                    <div className="flex flex-col gap-1">
                      <Input
                        value={pick.reason}
                        onChange={(e) => setPick(l.requisitionLineId, { reason: e.target.value })}
                        aria-label={t('pur.cs.reasonFor', { item: itemLabel })}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? `${name}-error` : undefined}
                        placeholder={t('pur.cs.reasonPlaceholder')}
                        maxLength={500}
                      />
                    </div>
                  ) : (
                    <span className="text-muted-foreground">
                      {l.selected?.reason ??
                        (chosen && chosen.lowest ? t('pur.cs.lowestChosen') : '')}
                    </span>
                  )}
                  {error ? (
                    <p id={`${name}-error`} role="alert" className="mt-1 text-sm text-destructive">
                      {error}
                    </p>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          {t('pur.cs.chosenTotal')}:{' '}
          <strong>
            <MoneyText amount={total.toFixed(2)} locale={locale} />
          </strong>
        </p>
        {editable ? (
          <div className="flex gap-2">
            <Button
              variant="outline"
              disabled={!dirty || save.isPending}
              onClick={() => {
                setPicks(initial);
                setErrors({});
                setFormError(null);
              }}
            >
              {t('pur.cs.undo')}
            </Button>
            <Button disabled={!dirty || save.isPending} onClick={submit}>
              {save.isPending ? t('pur.working') : t('pur.cs.save')}
            </Button>
          </div>
        ) : null}
      </div>
      {editable && !dirty && data.comparison.selectedTotal !== '0.00' ? (
        <p className="text-sm text-muted-foreground">{t('pur.cs.submitHint')}</p>
      ) : null}

      <Orders data={data} />
    </section>
  );
}

function Orders({ data }: { data: Statement }) {
  const { t } = useI18n();
  const canCreate = useCan('pur.order.create');
  const make = useOrdersFromComparison(data.comparison.id);
  const [error, setError] = useState<string | null>(null);
  const approved = data.comparison.status === 'approved';
  if (!approved && data.orders.length === 0) return null;
  return (
    <section
      aria-labelledby="pur-cs-orders-h"
      className="flex flex-col gap-2 rounded-card border p-3"
    >
      <h4 id="pur-cs-orders-h" className="text-sm font-semibold">
        {t('pur.ordering.orders')}
      </h4>
      <OrderList orders={data.orders} empty={t('pur.cs.noOrdersYet')} />
      {approved && data.orders.length === 0 && canCreate ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-muted-foreground">{t('pur.cs.makeOrdersHelp')}</p>
          <div>
            <Button
              disabled={make.isPending}
              onClick={() => {
                setError(null);
                make.mutate(undefined, {
                  onSuccess: (out) =>
                    toast.success(t('pur.cs.ordersMade', { n: String(out.orders.length) })),
                  onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
                });
              }}
            >
              {make.isPending ? t('pur.working') : t('pur.cs.makeOrders')}
            </Button>
          </div>
          {error ? <InlineAlert>{error}</InlineAlert> : null}
        </div>
      ) : null}
    </section>
  );
}
