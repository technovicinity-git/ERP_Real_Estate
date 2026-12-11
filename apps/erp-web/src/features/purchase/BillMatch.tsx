'use client';
// Supplier bill match card (`pur.BillMatch`, P6-04; purchase-inventory.md "Purchase"): on the
// bill form's "Match and posting" tab. Per line how it is matched — against a goods receipt
// (3-way) or the order only (2-way) — the billed rate against the order's with the difference
// and its status, and VAT, VDS and TDS; the bill's totals; and the journal the bill posts (or
// posted): GRN clearing, price difference, purchase expense, VAT input, VDS / TDS payable and the
// supplier's payable. Lines priced above the order beyond the tolerance need the price-difference
// approval as well.
import { useBillMatch, useCan } from '@nexus/api-client';
import { type BillMatch as Match, Decimal } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, InlineAlert, MoneyText, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';
import { recordHref, ScrollTable } from './common';

const MATCH: Record<Match['lines'][number]['matchStatus'], MessageKey> = {
  matched: 'pur.match.matched',
  within_tolerance: 'pur.match.withinTolerance',
  mismatch: 'pur.match.mismatch',
};

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function BillMatch({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.bill.read');
  const query = useBillMatch(canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.match.saveFirst')}</p>;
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

function Card({ data }: { data: Match }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const rate = (v: string) =>
    formatNumber(v, { locale, minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const posted = data.bill.status === 'posted';
  const totalDebit = data.journal.reduce((s, j) => s.add(j.debit), new Decimal(0)).toFixed(2);
  const totalCredit = data.journal.reduce((s, j) => s.add(j.credit), new Decimal(0)).toFixed(2);

  return (
    <section aria-labelledby="pur-match-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="pur-match-h" className="text-base font-semibold">
          {t('pur.match.title')}
        </h3>
        <Link
          href={recordHref('purchase.order', data.bill.orderId)}
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('pur.match.order', { no: data.bill.orderNo ?? '—' })}
        </Link>
      </div>

      {data.bill.mismatchCount > 0 ? (
        <InlineAlert tone="warning">
          {t('pur.match.mismatchHelp', {
            n: String(data.bill.mismatchCount),
            pct: formatNumber(data.bill.tolerancePct, { locale, maximumFractionDigits: 2 }),
          })}
        </InlineAlert>
      ) : null}

      <ScrollTable label={t('pur.match.linesLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('pur.col.item')}
            </th>
            <th scope="col" className="p-2 font-medium">
              {t('pur.match.against')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.col.qty')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.rate')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.orderRate')}
            </th>
            <th scope="col" className="p-2 font-medium">
              {t('pur.match.status')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.taxable')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.vat')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.vds')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.match.tds')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => (
            <tr key={l.id} className="border-b align-top last:border-0">
              <td className="p-2">
                <span className="font-medium">{l.itemCode}</span> — {l.itemName}
              </td>
              <td className="p-2">
                {l.receipt ? (
                  <Link
                    href={recordHref('purchase.grn', l.receipt.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {t('pur.match.receipt', {
                      no: l.receipt.docNo ?? '—',
                      qty: qty(l.receipt.accepted),
                      uom: l.uom,
                    })}
                  </Link>
                ) : (
                  <span>{t('pur.match.orderOnly', { qty: qty(l.ordered), uom: l.uom })}</span>
                )}
                <span className="block text-xs text-muted-foreground">
                  {l.way === 'three_way' ? t('pur.match.threeWay') : t('pur.match.twoWay')}
                </span>
              </td>
              <td className="p-2 text-right tabular-nums">
                {qty(l.qty)} {l.uom}
              </td>
              <td className="p-2 text-right tabular-nums">{rate(l.rate)}</td>
              <td className="p-2 text-right tabular-nums">{rate(l.poRate)}</td>
              <td className="p-2">
                <Badge
                  variant={
                    l.matchStatus === 'mismatch'
                      ? 'destructive'
                      : l.matchStatus === 'matched'
                        ? 'default'
                        : 'secondary'
                  }
                >
                  {t(MATCH[l.matchStatus])}
                </Badge>
                {l.variancePct !== null && l.matchStatus !== 'matched' ? (
                  <span className="block text-xs tabular-nums text-muted-foreground">
                    {t('pur.match.difference', {
                      pct: formatNumber(l.variancePct, { locale, maximumFractionDigits: 2 }),
                    })}
                  </span>
                ) : null}
              </td>
              <td className="p-2 text-right tabular-nums">{money(l.taxable)}</td>
              <td className="p-2 text-right tabular-nums">{money(l.vat)}</td>
              <td className="p-2 text-right tabular-nums">{money(l.vds)}</td>
              <td className="p-2 text-right tabular-nums">{money(l.tds)}</td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-3">
        {(
          [
            ['pur.match.taxable', data.totals.taxable],
            ['pur.match.vat', data.totals.vat],
            ['pur.match.invoiceTotal', data.totals.total],
            ['pur.match.vds', data.totals.vds],
            ['pur.match.tds', data.totals.tds],
            ['pur.match.payable', data.totals.payable],
          ] as const
        ).map(([key, value]) => (
          <div key={key} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd className="font-medium tabular-nums">{money(value)}</dd>
          </div>
        ))}
      </dl>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">
          {posted ? t('pur.match.journalPosted') : t('pur.match.journalPreview')}
        </h4>
        {data.journalProblem ? (
          <InlineAlert tone="warning">
            {t('pur.match.journalProblem', { problem: data.journalProblem })}
          </InlineAlert>
        ) : data.journal.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('pur.match.noJournal')}</p>
        ) : (
          <ScrollTable label={t('pur.match.journalLabel')}>
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th scope="col" className="p-2 font-medium">
                  {t('pur.match.account')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('pur.match.debit')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('pur.match.credit')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.journal.map((j, i) => (
                <tr key={`${j.code}-${i}`} className="border-b">
                  <td className="p-2">
                    <span className="font-medium tabular-nums">{j.code}</span>{' '}
                    {locale === 'bn' && j.nameBn ? j.nameBn : j.name}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {new Decimal(j.debit).isZero() ? '' : money(j.debit)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {new Decimal(j.credit).isZero() ? '' : money(j.credit)}
                  </td>
                </tr>
              ))}
              <tr className="font-medium">
                <th scope="row" className="p-2 text-left">
                  {t('pur.match.journalTotal')}
                </th>
                <td className="p-2 text-right tabular-nums">{money(totalDebit)}</td>
                <td className="p-2 text-right tabular-nums">{money(totalCredit)}</td>
              </tr>
            </tbody>
          </ScrollTable>
        )}
      </div>
    </section>
  );
}
