'use client';
// Invoice settlement card (`sal.InvoiceSettlement`, P7-06; sales-general.md): on the invoice
// form's "Payments and posting" tab. What the invoice comes to, what receipts and credit notes
// have settled and what is outstanding (overdue days when past due), each receipt and credit
// note applied, the cost and margin of goods sold, and the journal the invoice posts (or
// posted). Links make a receipt or a credit note.
import { useCan, useInvoiceSettlement } from '@nexus/api-client';
import { Decimal, type SalesInvoiceSettlement } from '@nexus/contracts';
import { formatDate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { InlineAlert, MoneyText, type RegisteredComponentProps } from '@nexus/ui';
import Link from 'next/link';

import { QueryState } from '../admin/common';
import {
  Figures,
  JournalTable,
  PaymentBadge,
  recordHref,
  ScrollTable,
  StatusBadge,
} from './common';

const num = (v: unknown) => (typeof v === 'number' ? v : 0);

export function InvoiceSettlement({ record }: RegisteredComponentProps) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan('sal.invoice.read');
  const query = useInvoiceSettlement(canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('sal.settlement.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('sal.noAccess')}</p>;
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

function Card({ data }: { data: SalesInvoiceSettlement }) {
  const { t, locale } = useI18n();
  const inv = data.invoice;
  const posted = inv.status === 'posted';
  const canReceive = useCan('sal.receipt.create');
  const canCredit = useCan('sal.credit_note.create');
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const date = (v: string) => formatDate(v, { locale });
  const owing = new Decimal(inv.outstanding).gt(0);

  return (
    <section aria-labelledby="sal-settlement-h" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="sal-settlement-h" className="text-base font-semibold">
          {t('sal.settlement.title')}
        </h3>
        <StatusBadge status={inv.status} />
        {posted ? <PaymentBadge status={inv.paymentStatus} /> : null}
      </div>

      {inv.status === 'draft' ? (
        <InlineAlert tone="info">{t('sal.settlement.draftHelp')}</InlineAlert>
      ) : null}
      {posted && inv.daysOverdue > 0 ? (
        <InlineAlert tone="warning">
          {t('sal.settlement.overdue', {
            days: String(inv.daysOverdue),
            due: date(inv.dueDate),
          })}
        </InlineAlert>
      ) : null}

      <Figures
        items={[
          ['sal.fig.taxable', inv.taxable],
          ['sal.fig.vat', inv.vat],
          ['sal.fig.total', inv.total],
          ['sal.fig.received', inv.received],
          ['sal.fig.credited', inv.credited],
          ['sal.fig.outstanding', inv.outstanding],
          ...(posted && new Decimal(inv.cost).gt(0)
            ? ([
                ['sal.fig.cost', inv.cost],
                ['sal.fig.margin', inv.margin],
              ] as const)
            : []),
        ]}
      />

      {posted && (canReceive || canCredit) ? (
        <div className="flex flex-wrap gap-3 text-sm">
          {canReceive && owing ? (
            <Link
              href={`${recordHref('sales.receipt')}/new`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {t('sal.settlement.receive')}
            </Link>
          ) : null}
          {canCredit ? (
            <Link
              href={`${recordHref('sales.credit_note')}/new`}
              className="text-primary underline-offset-4 hover:underline"
            >
              {t('sal.settlement.credit')}
            </Link>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">{t('sal.settlement.receipts')}</h4>
        {data.receipts.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('sal.settlement.noReceipts')}</p>
        ) : (
          <ScrollTable label={t('sal.settlement.receipts')}>
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.number')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.date')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.status')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.applied')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.receipts.map((r) => (
                <tr key={r.id} className="border-b last:border-0">
                  <td className="p-2">
                    <Link
                      href={recordHref('sales.receipt', r.id)}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {r.docNo ?? '—'}
                    </Link>
                  </td>
                  <td className="p-2 tabular-nums">{date(r.date)}</td>
                  <td className="p-2">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="p-2 text-right tabular-nums">{money(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </div>

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">{t('sal.settlement.creditNotes')}</h4>
        {data.creditNotes.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('sal.settlement.noCreditNotes')}</p>
        ) : (
          <ScrollTable label={t('sal.settlement.creditNotes')}>
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.number')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.date')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.reason')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.status')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.total')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.applied')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.creditNotes.map((n) => (
                <tr key={n.id} className="border-b last:border-0">
                  <td className="p-2">
                    <Link
                      href={recordHref('sales.credit_note', n.id)}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {n.docNo ?? '—'}
                    </Link>
                  </td>
                  <td className="p-2 tabular-nums">{date(n.date)}</td>
                  <td className="p-2">{n.reason}</td>
                  <td className="p-2">
                    <StatusBadge status={n.status} />
                  </td>
                  <td className="p-2 text-right tabular-nums">{money(n.total)}</td>
                  <td className="p-2 text-right tabular-nums">{money(n.applied)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </div>

      <JournalTable rows={data.journal} problem={data.journalProblem} posted={posted} />
    </section>
  );
}
