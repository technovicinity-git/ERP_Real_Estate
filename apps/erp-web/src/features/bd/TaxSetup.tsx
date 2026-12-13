'use client';
// Tax setup (P8-01, P8-03; reports-bd-payments.md B), menu Tax compliance ▸ Tax setup. Overview
// pattern (14 §4): what is withheld from suppliers and not yet deposited (VDS, TDS — each opens
// the register), how property sales carry VAT, how many VAT, VDS / TDS rates and supplier
// profiles there are with links to their lists, and loading the standard Bangladesh rates
// (missing codes only; to be checked against the current law before go-live).
import { isApiError, useBdOverview, useCan, useLoadBdStandard } from '@nexus/api-client';
import type { BdOverview } from '@nexus/contracts';
import { formatDate, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { Button, MoneyText, PageHeader, StatCard, toast } from '@nexus/ui';
import Link from 'next/link';

import { QueryState, RequirePermission } from '../admin/common';

export function TaxSetup() {
  return (
    <RequirePermission permission="menu.bd.setup">
      <TaxSetupBody />
    </RequirePermission>
  );
}

const KIND: Record<'vds' | 'tds', MessageKey> = { vds: 'bd.setup.vds', tds: 'bd.setup.tds' };

function TaxSetupBody() {
  const { t } = useI18n();
  const canRead = useCan('bd.vat_rate.read');
  const query = useBdOverview(canRead);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('bd.setup.title')} description={t('bd.setup.description')} />
      {canRead ? (
        <QueryState
          isPending={query.isPending}
          error={query.error}
          onRetry={() => void query.refetch()}
        >
          {query.data ? <Overview data={query.data} /> : null}
        </QueryState>
      ) : (
        <p className="text-sm text-muted-foreground">{t('bd.setup.noRates')}</p>
      )}
    </div>
  );
}

function Overview({ data }: { data: BdOverview }) {
  const { t, locale } = useI18n();
  const n = (v: number) => formatNumber(v, { locale });
  return (
    <>
      <section aria-labelledby="bd-open-h" className="flex flex-col gap-3">
        <h2 id="bd-open-h" className="text-lg font-semibold">
          {t('bd.setup.openTitle')}
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {(['vds', 'tds'] as const).map((kind) => {
            const o = data.open[kind];
            return (
              <div key={kind} className="flex flex-col gap-1">
                <StatCard
                  label={t(KIND[kind])}
                  value={<MoneyText amount={o.amount} locale={locale} />}
                />
                <p className="text-sm text-muted-foreground">
                  {o.count
                    ? t('bd.setup.openCount', {
                        n: n(o.count),
                        date: o.oldest ? formatDate(o.oldest, { locale }) : '',
                      })
                    : t('bd.setup.nothingOpen')}
                </p>
              </div>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-3 text-sm">
          <Link className="underline underline-offset-4" href="/e/bd_compliance/withholding">
            {t('bd.setup.register')}
          </Link>
          <Link className="underline underline-offset-4" href="/e/bd_compliance/tax_deposit">
            {t('bd.setup.challans')}
          </Link>
          <Link className="underline underline-offset-4" href="/e/bd_compliance/certificate">
            {t('bd.setup.certificates')}
          </Link>
        </div>
      </section>

      <section aria-labelledby="bd-vat-h" className="flex flex-col gap-2">
        <h2 id="bd-vat-h" className="text-lg font-semibold">
          {t('bd.setup.propertyTitle')}
        </h2>
        <p className="text-sm">
          {data.propertyVat === 'added' ? t('bd.setup.propertyAdded') : t('bd.setup.propertyNone')}
        </p>
        <Link className="self-start text-sm underline underline-offset-4" href="/admin/settings">
          {t('bd.setup.changeSetting')}
        </Link>
      </section>

      <section aria-labelledby="bd-rates-h" className="flex flex-col gap-3">
        <h2 id="bd-rates-h" className="text-lg font-semibold">
          {t('bd.setup.ratesTitle')}
        </h2>
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          <Count
            label={t('bd.setup.vatRates')}
            value={n(data.vatRates)}
            href="/e/bd_compliance/vat_rate"
          />
          <Count
            label={t('bd.setup.propertyRates')}
            value={n(data.propertyRates)}
            href="/e/bd_compliance/vat_rate"
          />
          <Count
            label={t('bd.setup.withholdingRates')}
            value={n(data.withholdingRates)}
            href="/e/bd_compliance/withholding_rate"
          />
          <Count
            label={t('bd.setup.profiles')}
            value={n(data.profiles)}
            href="/e/bd_compliance/tax_profile"
          />
        </dl>
        <LoadStandard empty={data.vatRates + data.propertyRates + data.withholdingRates === 0} />
      </section>
    </>
  );
}

function Count({ label, value, href }: { label: string; value: string; href: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-card border p-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">
        <Link className="underline-offset-4 hover:underline" href={href}>
          {value}
        </Link>
      </dd>
    </div>
  );
}

/** Loads the standard rates (missing codes only); shown to those who may add VAT rates. */
function LoadStandard({ empty }: { empty: boolean }) {
  const { t } = useI18n();
  const can = useCan('bd.vat_rate.create');
  const load = useLoadBdStandard();
  if (!can) return null;
  return (
    <div className="flex flex-col gap-1">
      <p className="text-sm text-muted-foreground">
        {empty ? t('bd.setup.loadHelpEmpty') : t('bd.setup.loadHelp')}
      </p>
      <Button
        variant={empty ? 'default' : 'outline'}
        className="self-start"
        disabled={load.isPending}
        onClick={() =>
          void load
            .mutateAsync()
            .then((out) => {
              const added = out.vat.length + out.withholding.length;
              toast.success(
                added ? t('bd.setup.loaded', { n: String(added) }) : t('bd.setup.nothingLoaded'),
              );
            })
            .catch((e: unknown) => toast.error(isApiError(e) ? e.message : t('errors.network')))
        }
      >
        {load.isPending ? t('bd.setup.loading') : t('bd.setup.load')}
      </Button>
    </div>
  );
}
