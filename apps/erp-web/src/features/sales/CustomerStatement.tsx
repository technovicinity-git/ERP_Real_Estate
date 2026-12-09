'use client';
// Customer statement (P7-06; sales-general.md), menu Sales ▸ Customer statement. Report pattern
// (14 §4): a customer and a period on top; below, what was owed at the start, the invoices,
// credit notes and receipts of the period with a running balance, what is owed at the end, what
// is held on account, the aging of open invoices on the end date and the open invoices. Amounts
// are decimal strings shown with MoneyText. Printed from the browser (sal.statement.print).
import { useCan, useCustomerStatement, useLookupSearch } from '@nexus/api-client';
import { type CustomerStatement as Statement, Decimal, todayIn } from '@nexus/contracts';
import { formatDate, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  EmptyState,
  FormField,
  Input,
  LookupInput,
  MoneyText,
  PageHeader,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState, RequirePermission } from '../admin/common';
import { useFormLabels } from '../metadata/labels';
import { recordHref, ScrollTable } from './common';

const KIND: Record<Statement['rows'][number]['kind'], { label: MessageKey; entity: string }> = {
  invoice: { label: 'sal.stmt.kind.invoice', entity: 'sales.invoice' },
  receipt: { label: 'sal.stmt.kind.receipt', entity: 'sales.receipt' },
  credit_note: { label: 'sal.stmt.kind.creditNote', entity: 'sales.credit_note' },
};

const BUCKETS: [keyof Statement['aging'], MessageKey][] = [
  ['current', 'sal.aging.current'],
  ['d1_30', 'sal.aging.d1to30'],
  ['d31_60', 'sal.aging.d31to60'],
  ['d61_90', 'sal.aging.d61to90'],
  ['over_90', 'sal.aging.over90'],
  ['total', 'sal.aging.total'],
];

const startOfYear = (today: string) => `${today.slice(0, 4)}-01-01`;

export function CustomerStatement() {
  return (
    <RequirePermission permission="sal.statement.read">
      <StatementPage />
    </RequirePermission>
  );
}

function StatementPage() {
  const { t } = useI18n();
  const today = todayIn();
  const [customerId, setCustomerId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [from, setFrom] = useState(startOfYear(today));
  const [to, setTo] = useState(today);
  const search = useLookupSearch();
  const labels = useFormLabels();
  const badPeriod = Boolean(from && to && from > to);
  const query = useCustomerStatement(customerId, from, to);
  const canPrint = useCan('sal.statement.print');

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('sal.stmt.title')}
        description={t('sal.stmt.description')}
        actions={
          canPrint && query.data ? (
            <Button type="button" variant="outline" onClick={() => window.print()}>
              {t('sal.stmt.print')}
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-wrap items-end gap-3 print:hidden">
        <FormField label={t('sal.stmt.customer')} className="w-72">
          {(p) => (
            <LookupInput
              id={p.id}
              value={customerId}
              title={title}
              search={(text) => search('core_admin.party', text)}
              onChange={(value, option) => {
                setCustomerId(value);
                setTitle(option?.title ?? null);
              }}
              labels={labels}
              describedBy={p['aria-describedby']}
            />
          )}
        </FormField>
        <FormField label={t('sal.stmt.from')} className="w-40">
          {(p) => (
            <Input {...p} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          )}
        </FormField>
        <FormField
          label={t('sal.stmt.to')}
          className="w-40"
          error={badPeriod ? t('sal.stmt.badPeriod') : undefined}
        >
          {(p) => <Input {...p} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}
        </FormField>
      </div>
      {!customerId ? (
        <EmptyState title={t('sal.stmt.pickTitle')} description={t('sal.stmt.pickHelp')} />
      ) : badPeriod ? null : (
        <QueryState
          isPending={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
        >
          {query.data ? <Body data={query.data} /> : null}
        </QueryState>
      )}
    </div>
  );
}

function Body({ data }: { data: Statement }) {
  const { t, locale } = useI18n();
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const date = (v: string) => formatDate(v, { locale });
  const name = locale === 'bn' && data.customer.nameBn ? data.customer.nameBn : data.customer.name;

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="sal-stmt-h" className="flex flex-col gap-1">
        <h2 id="sal-stmt-h" className="text-lg font-semibold">
          {data.customer.code} — {name}
        </h2>
        {data.customer.address ? (
          <p className="text-sm text-muted-foreground">{data.customer.address}</p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          {t('sal.stmt.period', { from: date(data.from), to: date(data.to) })}
        </p>
      </section>

      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-3">
        {(
          [
            ['sal.stmt.opening', data.opening],
            ['sal.stmt.closing', data.closing],
            ['sal.stmt.onAccount', data.onAccount],
          ] as const
        ).map(([key, v]) => (
          <div key={key} className="flex justify-between gap-2 border-b py-1">
            <dt className="text-muted-foreground">{t(key)}</dt>
            <dd className="font-medium tabular-nums">{money(v)}</dd>
          </div>
        ))}
      </dl>

      {data.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('sal.stmt.noRows')}</p>
      ) : (
        <ScrollTable label={t('sal.stmt.rowsLabel')}>
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              <th scope="col" className="p-2 font-medium">
                {t('sal.col.date')}
              </th>
              <th scope="col" className="p-2 font-medium">
                {t('sal.stmt.document')}
              </th>
              <th scope="col" className="p-2 font-medium">
                {t('sal.stmt.reference')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('sal.stmt.debit')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('sal.stmt.credit')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('sal.stmt.balance')}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b">
              <th scope="row" colSpan={5} className="p-2 text-left font-medium">
                {t('sal.stmt.opening')}
              </th>
              <td className="p-2 text-right tabular-nums">{money(data.opening)}</td>
            </tr>
            {data.rows.map((r) => (
              <tr key={`${r.kind}-${r.id}`} className="border-b">
                <td className="p-2 tabular-nums">{date(r.date)}</td>
                <td className="p-2">
                  <span className="text-muted-foreground">{t(KIND[r.kind].label)}</span>{' '}
                  <Link
                    href={recordHref(KIND[r.kind].entity, r.id)}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {r.docNo ?? '—'}
                  </Link>
                </td>
                <td className="p-2">{r.reference ?? ''}</td>
                <td className="p-2 text-right tabular-nums">
                  {new Decimal(r.debit).isZero() ? '' : money(r.debit)}
                </td>
                <td className="p-2 text-right tabular-nums">
                  {new Decimal(r.credit).isZero() ? '' : money(r.credit)}
                </td>
                <td className="p-2 text-right tabular-nums">{money(r.balance)}</td>
              </tr>
            ))}
            <tr className="font-medium">
              <th scope="row" colSpan={5} className="p-2 text-left">
                {t('sal.stmt.closing')}
              </th>
              <td className="p-2 text-right tabular-nums">{money(data.closing)}</td>
            </tr>
          </tbody>
        </ScrollTable>
      )}

      <section aria-labelledby="sal-aging-h" className="flex flex-col gap-2">
        <h3 id="sal-aging-h" className="text-base font-semibold">
          {t('sal.stmt.aging', { date: date(data.to) })}
        </h3>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-6">
          {BUCKETS.map(([k, label]) => (
            <div key={k} className="flex flex-col gap-0.5 border-b py-1">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd className="font-medium tabular-nums">{money(data.aging[k])}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section aria-labelledby="sal-open-h" className="flex flex-col gap-2">
        <h3 id="sal-open-h" className="text-base font-semibold">
          {t('sal.stmt.openInvoices')}
        </h3>
        {data.openInvoices.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('sal.stmt.noOpen')}</p>
        ) : (
          <ScrollTable label={t('sal.stmt.openInvoices')}>
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.invoice')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.date')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.due')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.total')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.stillOwing')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.openInvoices.map((i) => (
                <tr key={i.id} className="border-b last:border-0">
                  <td className="p-2">
                    <Link
                      href={recordHref('sales.invoice', i.id)}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {i.docNo ?? '—'}
                    </Link>
                  </td>
                  <td className="p-2 tabular-nums">{date(i.invoiceDate)}</td>
                  <td className="p-2 tabular-nums">
                    {date(i.dueDate)}
                    {i.daysOverdue > 0 ? (
                      <span className="block text-xs text-destructive">
                        {t('sal.alloc.daysOverdue', { days: String(i.daysOverdue) })}
                      </span>
                    ) : null}
                  </td>
                  <td className="p-2 text-right tabular-nums">{money(i.total)}</td>
                  <td className="p-2 text-right tabular-nums">{money(i.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </section>
    </div>
  );
}
