'use client';
// The customer's pay page (P8-04; reports-bd-payments.md C "Flow" 2), /pay/<token>, no sign-in:
// whose dues, the unit, what is due now and what this link asks to pay (up to the gateway's limit
// per payment), then "Pay … online" goes to the SSLCommerz page. Paid, expired and cancelled
// links say so; an unknown link is not found. /pay/result shows how an attempt ended (asked
// again every few seconds while the gateway's confirmation is on its way).
import {
  isApiError,
  usePublicPayPage,
  usePublicPayResult,
  useStartPublicPayment,
} from '@nexus/api-client';
import type { PublicPayPage } from '@nexus/contracts';
import { formatDate, formatDateTime, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, InlineAlert, MoneyText, Skeleton } from '@nexus/ui';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { CHARGE_KEYS, DUE_TYPE_KEYS } from '../real-estate/booking/ScheduleTable';

const REASON: Record<NonNullable<PublicPayPage['reason']>, MessageKey> = {
  nothing_due: 'pay.page.nothingDue',
  below_min: 'pay.page.belowMin',
  above_max: 'pay.page.aboveMax',
  not_receiving: 'pay.page.notReceiving',
};

export function PayPage({ token }: { token: string }) {
  const { t } = useI18n();
  const page = usePublicPayPage(token);
  if (page.isPending)
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-24 w-full" />
        <span className="sr-only">{t('pay.page.loading')}</span>
      </div>
    );
  if (page.error || !page.data)
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('pay.page.notFoundTitle')}</h1>
        <p className="text-sm text-muted-foreground">
          {isApiError(page.error) && page.error.httpStatus === 404
            ? t('pay.page.notFound')
            : t('pay.page.unavailable')}
        </p>
      </div>
    );
  return <PayBody token={token} data={page.data} />;
}

function PayBody({ token, data }: { token: string; data: PublicPayPage }) {
  const { t, locale } = useI18n();
  const start = useStartPublicPayment(token);
  const [problem, setProblem] = useState<string | null>(null);
  const label = (d: PublicPayPage['dues'][number]) => {
    const charge = d.chargeKey ? CHARGE_KEYS[d.chargeKey] : undefined;
    const typeKey = (DUE_TYPE_KEYS as Record<string, MessageKey>)[d.dueType];
    const base = d.label || (charge ? t(charge) : typeKey ? t(typeKey) : d.dueType);
    return d.partCount > 1
      ? t('re.due.partOf', { name: base, n: d.partNo, of: d.partCount })
      : base;
  };
  const project = locale === 'bn' && data.project.nameBn ? data.project.nameBn : data.project.name;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <p className="text-sm text-muted-foreground">{data.company.name}</p>
        <h1 className="text-xl font-semibold">{t('pay.page.title')}</h1>
      </div>
      <dl className="grid gap-1 text-sm">
        <div>
          <dt className="inline text-muted-foreground">{t('pay.page.customer')}: </dt>
          <dd className="inline font-medium">{data.customer.name}</dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{t('pay.page.unit')}: </dt>
          <dd className="inline">
            {project} · {data.unitCode}
            {data.docNo ? ` · ${data.docNo}` : ''}
          </dd>
        </div>
      </dl>

      {data.state === 'paid' ? (
        <InlineAlert tone="success">
          {t('pay.page.paid', { at: data.paidAt ? formatDateTime(data.paidAt, { locale }) : '' })}
        </InlineAlert>
      ) : data.state === 'expired' ? (
        <InlineAlert tone="warning">{t('pay.page.expired')}</InlineAlert>
      ) : data.state === 'cancelled' ? (
        <InlineAlert tone="warning">{t('pay.page.cancelled')}</InlineAlert>
      ) : (
        <>
          {data.dues.length ? (
            <table className="w-full text-sm">
              <caption className="mb-1 text-start text-sm font-medium">
                {t('pay.page.dues')}
              </caption>
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-1 text-start font-medium">
                    {t('pay.page.due')}
                  </th>
                  <th scope="col" className="py-1 text-start font-medium">
                    {t('pay.page.date')}
                  </th>
                  <th scope="col" className="py-1 text-end font-medium">
                    {t('pay.page.left')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.dues.map((d, i) => (
                  <tr key={i} className="border-t">
                    <td className="py-1">{label(d)}</td>
                    <td className="py-1 tabular-nums">{formatDate(d.dueDate, { locale })}</td>
                    <td className="py-1 text-end">
                      <MoneyText amount={d.left} locale={locale} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t font-semibold">
                  <td className="py-1" colSpan={2}>
                    {t('pay.page.dueNow')}
                  </td>
                  <td className="py-1 text-end">
                    <MoneyText amount={data.dueNow} locale={locale} />
                  </td>
                </tr>
              </tfoot>
            </table>
          ) : null}
          {data.reason ? <InlineAlert tone="info">{t(REASON[data.reason])}</InlineAlert> : null}
          {data.capped ? <InlineAlert tone="info">{t('pay.page.capped')}</InlineAlert> : null}
          {!data.gatewayReady ? (
            <InlineAlert tone="warning">{t('pay.page.offline')}</InlineAlert>
          ) : null}
          {problem ? <InlineAlert>{problem}</InlineAlert> : null}
          {data.amount && data.gatewayReady ? (
            <Button
              type="button"
              size="lg"
              disabled={start.isPending}
              onClick={() => {
                setProblem(null);
                void start
                  .mutateAsync()
                  .then((out) => window.location.assign(out.redirectUrl))
                  .catch((e: unknown) =>
                    setProblem(isApiError(e) ? e.message : t('errors.network')),
                  );
              }}
            >
              {start.isPending ? (
                t('pay.page.opening')
              ) : (
                <>
                  {t('pay.page.pay')} <MoneyText amount={data.amount} locale={locale} />
                </>
              )}
            </Button>
          ) : null}
          {data.sandbox ? (
            <p className="text-xs text-muted-foreground">{t('pay.page.sandbox')}</p>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {t('pay.page.validUntil', { at: formatDateTime(data.expiresAt, { locale }) })}
          </p>
        </>
      )}
    </div>
  );
}

const RESULT: Record<string, { key: MessageKey; tone: 'success' | 'warning' | 'danger' | 'info' }> =
  {
    valid: { key: 'pay.result.valid', tone: 'success' },
    initiated: { key: 'pay.result.pending', tone: 'info' },
    review: { key: 'pay.result.review', tone: 'warning' },
    failed: { key: 'pay.result.failed', tone: 'danger' },
    cancelled: { key: 'pay.result.cancelled', tone: 'warning' },
    expired: { key: 'pay.result.expired', tone: 'warning' },
  };

export function PayResult() {
  const { t, locale } = useI18n();
  const tranId = useSearchParams().get('t');
  const result = usePublicPayResult(tranId);
  if (!tranId || result.error)
    return (
      <div className="flex flex-col gap-2">
        <h1 className="text-xl font-semibold">{t('pay.result.title')}</h1>
        <p className="text-sm text-muted-foreground">{t('pay.result.unknown')}</p>
      </div>
    );
  if (!result.data)
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <Skeleton className="h-6 w-2/3" />
        <span className="sr-only">{t('pay.page.loading')}</span>
      </div>
    );
  const r = result.data;
  const view = RESULT[r.status] ?? RESULT['failed']!;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">{r.company.name}</p>
      <h1 className="text-xl font-semibold">{t('pay.result.title')}</h1>
      <InlineAlert tone={view.tone}>{t(view.key, { receipt: r.receiptNo ?? '' })}</InlineAlert>
      <dl className="grid gap-1 text-sm">
        <div>
          <dt className="inline text-muted-foreground">{t('pay.result.amount')}: </dt>
          <dd className="inline">
            <MoneyText amount={r.amount} locale={locale} />
          </dd>
        </div>
        <div>
          <dt className="inline text-muted-foreground">{t('pay.result.reference')}: </dt>
          <dd className="inline font-mono text-xs">{r.tranId}</dd>
        </div>
      </dl>
      {r.status === 'failed' || r.status === 'cancelled' || r.status === 'expired' ? (
        <p className="text-sm text-muted-foreground">{t('pay.result.tryAgain')}</p>
      ) : null}
    </div>
  );
}
