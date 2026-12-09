'use client';
// Allocation cards (P7-06; sales-general.md): `sal.ReceiptAllocation` on the customer receipt's
// "Allocation and posting" tab and `sal.CreditAllocation` on the credit note's "Applied and
// posting" tab. What the document settles, what is allocated to which invoice and what is left on
// the customer's account; once posted, what is left is allocated here — amounts per open
// invoice, or the earliest due first — and the journal it posts (or posted).
import {
  isApiError,
  type SalesAllocationKind,
  useAllocateSales,
  useCan,
  useSalesAllocation,
} from '@nexus/api-client';
import { Decimal, type SalesAllocationCard } from '@nexus/contracts';
import { formatDate } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  InlineAlert,
  Input,
  MoneyText,
  type RegisteredComponentProps,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useState } from 'react';

import { QueryState } from '../admin/common';
import { Figures, JournalTable, recordHref, ScrollTable, StatusBadge } from './common';

const num = (v: unknown) => (typeof v === 'number' ? v : 0);
const READ: Record<SalesAllocationKind, string> = {
  receipt: 'sal.receipt.read',
  credit_note: 'sal.credit_note.read',
};
const ALLOCATE: Record<SalesAllocationKind, string> = {
  receipt: 'sal.receipt.allocate',
  credit_note: 'sal.credit_note.allocate',
};
const MONEY = /^\d{1,16}(\.\d{1,2})?$/;

function Allocation({ kind, record }: RegisteredComponentProps & { kind: SalesAllocationKind }) {
  const { t } = useI18n();
  const id = typeof record['id'] === 'string' ? record['id'] : null;
  const canRead = useCan(READ[kind]);
  const query = useSalesAllocation(kind, canRead ? id : null, num(record['version']));

  if (!id) return <p className="text-sm text-muted-foreground">{t('sal.alloc.saveFirst')}</p>;
  if (!canRead) return <p className="text-sm text-muted-foreground">{t('sal.noAccess')}</p>;
  return (
    <QueryState
      isPending={query.isPending}
      error={query.error}
      onRetry={() => void query.refetch()}
    >
      {query.data ? <Card kind={kind} data={query.data} /> : null}
    </QueryState>
  );
}

export function ReceiptAllocation(props: RegisteredComponentProps) {
  return <Allocation kind="receipt" {...props} />;
}

export function CreditAllocation(props: RegisteredComponentProps) {
  return <Allocation kind="credit_note" {...props} />;
}

function Card({ kind, data }: { kind: SalesAllocationKind; data: SalesAllocationCard }) {
  const { t, locale } = useI18n();
  const doc = data.document;
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const date = (v: string | null) => (v ? formatDate(v, { locale }) : '—');
  const left = new Decimal(doc.unallocated);
  const canAllocate = useCan(ALLOCATE[kind]);

  return (
    <section aria-labelledby={`sal-alloc-h-${kind}`} className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={`sal-alloc-h-${kind}`} className="text-base font-semibold">
          {t(kind === 'receipt' ? 'sal.alloc.titleReceipt' : 'sal.alloc.titleCredit')}
        </h3>
        <StatusBadge status={doc.status} />
      </div>

      {!doc.posted && doc.status !== 'cancelled' ? (
        <InlineAlert tone="info">
          {t(kind === 'receipt' ? 'sal.alloc.draftReceipt' : 'sal.alloc.draftCredit')}
        </InlineAlert>
      ) : null}

      <Figures
        items={[
          [kind === 'receipt' ? 'sal.fig.settles' : 'sal.fig.creditTotal', doc.amount],
          ['sal.fig.allocated', doc.allocated],
          ['sal.fig.onAccount', doc.unallocated],
        ]}
      />

      <div className="flex flex-col gap-2">
        <h4 className="text-sm font-semibold">{t('sal.alloc.invoices')}</h4>
        {data.allocations.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t(doc.posted ? 'sal.alloc.noneYet' : 'sal.alloc.autoOnPost')}
          </p>
        ) : (
          <ScrollTable label={t('sal.alloc.invoices')}>
            <thead>
              <tr className="border-b bg-muted/40 text-left">
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.invoice')}
                </th>
                <th scope="col" className="p-2 font-medium">
                  {t('sal.col.due')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.total')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.applied')}
                </th>
                <th scope="col" className="p-2 text-right font-medium">
                  {t('sal.col.stillOwing')}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.allocations.map((a, i) => (
                <tr key={`${a.invoiceId}-${i}`} className="border-b last:border-0">
                  <td className="p-2">
                    <Link
                      href={recordHref('sales.invoice', a.invoiceId)}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {a.docNo ?? '—'}
                    </Link>
                  </td>
                  <td className="p-2 tabular-nums">{date(a.dueDate)}</td>
                  <td className="p-2 text-right tabular-nums">{money(a.total)}</td>
                  <td className="p-2 text-right tabular-nums">{money(a.amount)}</td>
                  <td className="p-2 text-right tabular-nums">{money(a.outstanding)}</td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
      </div>

      {doc.posted && left.gt(0) && canAllocate ? (
        <AllocateForm kind={kind} id={doc.id} left={doc.unallocated} invoices={data.openInvoices} />
      ) : null}

      <JournalTable rows={data.journal} problem={data.journalProblem} posted={doc.posted} />
    </section>
  );
}

function AllocateForm({
  kind,
  id,
  left,
  invoices,
}: {
  kind: SalesAllocationKind;
  id: string;
  left: string;
  invoices: SalesAllocationCard['openInvoices'];
}) {
  const { t, locale } = useI18n();
  const allocate = useAllocateSales(kind, id);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;

  if (invoices.length === 0)
    return <p className="text-sm text-muted-foreground">{t('sal.alloc.noOpenInvoices')}</p>;

  const run = (rows: { invoiceId: string; amount: string }[] | undefined) => {
    setError(null);
    allocate.mutate(rows ? { allocations: rows } : {}, {
      onSuccess: () => {
        setAmounts({});
        toast.success(t('sal.alloc.done'));
      },
      onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
    });
  };

  const submit = () => {
    const rows = Object.entries(amounts)
      .filter(([, v]) => v.trim() !== '')
      .map(([invoiceId, amount]) => ({ invoiceId, amount: amount.trim() }));
    if (!rows.length || rows.some((r) => !MONEY.test(r.amount) || new Decimal(r.amount).lte(0))) {
      setError(t('sal.alloc.enterAmounts'));
      return;
    }
    const sum = rows.reduce((s, r) => s.add(r.amount), new Decimal(0));
    if (sum.gt(left)) {
      setError(t('sal.alloc.overLeft', { left }));
      return;
    }
    run(rows);
  };

  return (
    <section
      aria-labelledby={`sal-alloc-form-${kind}`}
      className="flex flex-col gap-3 rounded-card border p-3"
    >
      <div>
        <h4 id={`sal-alloc-form-${kind}`} className="text-sm font-semibold">
          {t('sal.alloc.allocateLeft')}
        </h4>
        <p className="text-sm text-muted-foreground">{t('sal.alloc.allocateHelp')}</p>
      </div>
      {/* Not a <form>: this card sits inside the record's own form. */}
      <ScrollTable label={t('sal.alloc.openInvoices')}>
        <thead>
          <tr className="border-b bg-muted/40 text-left">
            <th scope="col" className="p-2 font-medium">
              {t('sal.col.invoice')}
            </th>
            <th scope="col" className="p-2 font-medium">
              {t('sal.col.due')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('sal.col.stillOwing')}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('sal.col.allocate')}
            </th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((inv) => (
            <tr key={inv.id} className="border-b last:border-0">
              <td className="p-2">{inv.docNo ?? '—'}</td>
              <td className="p-2 tabular-nums">
                {formatDate(inv.dueDate, { locale })}
                {inv.daysOverdue > 0 ? (
                  <span className="block text-xs text-destructive">
                    {t('sal.alloc.daysOverdue', { days: String(inv.daysOverdue) })}
                  </span>
                ) : null}
              </td>
              <td className="p-2 text-right tabular-nums">{money(inv.outstanding)}</td>
              <td className="p-2 text-right">
                <Input
                  aria-label={t('sal.alloc.amountFor', { no: inv.docNo ?? '—' })}
                  inputMode="decimal"
                  className="ml-auto w-32 text-right tabular-nums"
                  value={amounts[inv.id] ?? ''}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? `sal-alloc-error-${kind}` : undefined}
                  onChange={(e) => {
                    setAmounts((a) => ({ ...a, [inv.id]: e.target.value }));
                    setError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    submit();
                  }}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={submit} disabled={allocate.isPending}>
          {allocate.isPending ? t('sal.working') : t('sal.alloc.allocate')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => run(undefined)}
          disabled={allocate.isPending}
        >
          {t('sal.alloc.oldestFirst')}
        </Button>
      </div>
      {error ? (
        <p id={`sal-alloc-error-${kind}`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
