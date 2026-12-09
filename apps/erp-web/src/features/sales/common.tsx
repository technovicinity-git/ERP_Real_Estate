'use client';
// Shared pieces of the sales cards (P7-06): record links, the scrollable table region, status and
// payment badges, the journal table and the label of a figure.
import { Decimal } from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Badge, InlineAlert, MoneyText } from '@nexus/ui';
import type { ReactNode } from 'react';

/** `/e/sales/invoice/<id>` (or the list / new form without an id). */
export function recordHref(entity: string, id?: string) {
  const [module, name] = entity.split('.');
  return `/e/${module}/${name}${id ? `/${id}` : ''}`;
}

export const DOC_STATUS: Record<string, MessageKey> = {
  draft: 'sal.status.draft',
  pending_approval: 'sal.status.pendingApproval',
  posted: 'sal.status.posted',
  cancelled: 'sal.status.cancelled',
};

export const PAYMENT_STATUS: Record<'unpaid' | 'partial' | 'paid', MessageKey> = {
  unpaid: 'sal.payment.unpaid',
  partial: 'sal.payment.partial',
  paid: 'sal.payment.paid',
};

export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const key = DOC_STATUS[status];
  const variant =
    status === 'cancelled'
      ? 'destructive'
      : status === 'posted'
        ? 'default'
        : status === 'draft'
          ? 'outline'
          : 'secondary';
  return <Badge variant={variant}>{key ? t(key) : status}</Badge>;
}

export function PaymentBadge({ status }: { status: 'unpaid' | 'partial' | 'paid' }) {
  const { t } = useI18n();
  return (
    <Badge variant={status === 'paid' ? 'default' : status === 'partial' ? 'secondary' : 'outline'}>
      {t(PAYMENT_STATUS[status])}
    </Badge>
  );
}

export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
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

export interface JournalRow {
  code: string;
  name: string;
  nameBn: string | null;
  debit: string;
  credit: string;
}

/** The journal a document posts (or posted), with its totals; or why it can't be shown. */
export function JournalTable({
  rows,
  problem,
  posted,
}: {
  rows: readonly JournalRow[];
  problem: string | null;
  posted: boolean;
}) {
  const { t, locale } = useI18n();
  const money = (v: string) => <MoneyText amount={v} locale={locale} />;
  const debit = rows.reduce((s, j) => s.add(j.debit), new Decimal(0)).toFixed(2);
  const credit = rows.reduce((s, j) => s.add(j.credit), new Decimal(0)).toFixed(2);
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-semibold">
        {posted ? t('sal.journal.posted') : t('sal.journal.preview')}
      </h4>
      {problem ? (
        <InlineAlert tone="warning">{t('sal.journal.problem', { problem })}</InlineAlert>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('sal.journal.none')}</p>
      ) : (
        <ScrollTable label={t('sal.journal.label')}>
          <thead>
            <tr className="border-b bg-muted/40 text-left">
              <th scope="col" className="p-2 font-medium">
                {t('sal.journal.account')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('sal.journal.debit')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('sal.journal.credit')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((j, i) => (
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
                {t('sal.journal.total')}
              </th>
              <td className="p-2 text-right tabular-nums">{money(debit)}</td>
              <td className="p-2 text-right tabular-nums">{money(credit)}</td>
            </tr>
          </tbody>
        </ScrollTable>
      )}
    </div>
  );
}

/** A row of label and money figures. */
export function Figures({ items }: { items: readonly (readonly [MessageKey, string])[] }) {
  const { t, locale } = useI18n();
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm md:grid-cols-4">
      {items.map(([key, value]) => (
        <div key={key} className="flex justify-between gap-2 border-b py-1">
          <dt className="text-muted-foreground">{t(key)}</dt>
          <dd className="font-medium tabular-nums">
            <MoneyText amount={value} locale={locale} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
