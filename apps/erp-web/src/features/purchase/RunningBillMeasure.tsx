'use client';
// Running bill measurement card (`pur.RunningBillMeasure`, P6-06; purchase-inventory.md "Work
// orders"): on the running bill form's "Measurement and posting" tab. Per BOQ item the quantity
// earlier bills took, this bill's and the total measured to date (with the most allowed), the
// rate and amount; the work done to date less what was billed before; the deductions —
// retention, security money, advance recovered (with what is still outstanding), VDS and TDS —
// and the net payable; and the journal the bill posts (or posted): work in progress, retention,
// security money, advance to contractors, VDS / TDS payable and the contractor's payable.
import { useCan, useRunningBillMeasure } from '@nexus/api-client';
import { Decimal, type RunningBillMeasure as Measure } from '@nexus/contracts';
import { formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { InlineAlert, MoneyText, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';
import { recordHref, ScrollTable, StatusBadge } from './common';
import { RUNNING_BILL_STATUS } from './WorkOrderProgress';

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function RunningBillMeasure({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('pur.running_bill.read');
  const query = useRunningBillMeasure(canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('pur.rb.saveFirst')}</p>;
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

function Card({ data }: { data: Measure }) {
  const { t, locale } = useI18n();
  const qty = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 4 });
  const rate = (v: string) =>
    formatNumber(v, { locale, minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const pct = (v: string) => formatNumber(v, { locale, maximumFractionDigits: 2 });
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const b = data.bill;
  const s = data.totals;
  const posted = b.status === 'posted';
  const totalDebit = data.journal.reduce((x, j) => x.add(j.debit), new Decimal(0)).toFixed(2);
  const totalCredit = data.journal.reduce((x, j) => x.add(j.credit), new Decimal(0)).toFixed(2);
  const deductions: [MessageKey, string, Record<string, string>][] = [
    ['pur.rb.retention', s.retention, { pct: pct(s.retentionPct) }],
    ['pur.rb.security', s.security, { pct: pct(s.securityPct) }],
    ['pur.rb.advance', s.advanceRecovery, { pct: pct(s.advanceRecoveryPct) }],
    ['pur.rb.vds', s.vds, { pct: pct(s.vdsPct) }],
    ['pur.rb.tds', s.tds, { pct: pct(s.tdsPct) }],
  ];

  return (
    <section aria-labelledby="pur-rb-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="pur-rb-h" className="text-base font-semibold">
          {b.billNo !== null ? t('pur.rb.titleRa', { n: String(b.billNo) }) : t('pur.rb.title')}
        </h3>
        <StatusBadge status={b.status} label={t(RUNNING_BILL_STATUS[b.status])} />
        <Link
          href={recordHref('purchase.work_order', b.workOrderId)}
          className="text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('pur.rb.workOrder', { no: b.workOrderNo ?? '—', title: b.workOrderTitle })}
        </Link>
      </div>

      {b.status === 'draft' ? (
        <InlineAlert tone="info">
          {new Decimal(b.overrunPct).gt(0)
            ? t('pur.rb.editHelpOverrun', { pct: pct(b.overrunPct) })
            : t('pur.rb.editHelp')}
        </InlineAlert>
      ) : null}

      <ScrollTable label={t('pur.rb.linesLabel')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('pur.wo.item')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.boqQty')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.rb.previous')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.rb.thisBill')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.rb.toDate')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.wo.rate')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pur.rb.amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {data.lines.map((l) => {
            const beyond = new Decimal(l.cumulativeQty).gt(l.boqQty);
            return (
              <tr key={l.id} className="border-b align-top last:border-0">
                <td className="p-2">
                  {l.description}
                  {beyond ? (
                    <span className="block text-xs text-warning-subtle-foreground">
                      {t('pur.rb.beyondBoq', { limit: qty(l.limit), uom: l.uom })}
                    </span>
                  ) : null}
                </td>
                <td className="p-2 text-right tabular-nums">
                  {qty(l.boqQty)} {l.uom}
                </td>
                <td className="p-2 text-right tabular-nums">{qty(l.previousQty)}</td>
                <td className="p-2 text-right font-medium tabular-nums">{qty(l.thisQty)}</td>
                <td className="p-2 text-right tabular-nums">{qty(l.cumulativeQty)}</td>
                <td className="p-2 text-right tabular-nums">{rate(l.rate)}</td>
                <td className="p-2 text-right tabular-nums">{money(l.amount)}</td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>

      <dl className="flex max-w-xl flex-col text-sm">
        <div className="flex justify-between gap-2 border-b py-1">
          <dt className="text-muted-foreground">{t('pur.rb.cumulative')}</dt>
          <dd className="tabular-nums">{money(s.cumulativeGross)}</dd>
        </div>
        <div className="flex justify-between gap-2 border-b py-1">
          <dt className="text-muted-foreground">{t('pur.rb.lessPrevious')}</dt>
          <dd className="tabular-nums">{money(s.previousGross)}</dd>
        </div>
        <div className="flex justify-between gap-2 border-b py-1 font-semibold">
          <dt>{t('pur.rb.gross')}</dt>
          <dd className="tabular-nums">{money(s.gross)}</dd>
        </div>
        {deductions.map(([key, value, vars]) => (
          <div key={key} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{t(key, vars)}</dt>
            <dd className="tabular-nums">{money(value)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-2 py-1 text-base font-semibold">
          <dt>{t('pur.rb.net')}</dt>
          <dd className="tabular-nums">{money(s.netPayable)}</dd>
        </div>
      </dl>
      {!posted && b.status !== 'cancelled' ? (
        <p className="text-xs text-muted-foreground">
          {t('pur.rb.outstanding')} {money(s.advanceOutstanding)}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">
          {posted ? t('pur.match.journalPosted') : t('pur.match.journalPreview')}
        </h4>
        {data.journalProblem ? (
          <InlineAlert tone="warning">
            {t('pur.match.journalProblem', { problem: data.journalProblem })}
          </InlineAlert>
        ) : data.journal.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('pur.rb.noJournal')}</p>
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
