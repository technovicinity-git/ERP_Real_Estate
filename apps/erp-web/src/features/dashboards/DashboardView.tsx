'use client';
// A dashboard (P2-16): widgets on a 12-column grid (one column on phones) — KPI tiles with their
// comparison, charts, lists — each fed by a report the user may run; a date range for all.
import { useDashboard, useDashboards } from '@nexus/api-client';
import { type DashboardWidgetData, Decimal } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Chart,
  EmptyState,
  InlineAlert,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  StatCard,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useState } from 'react';

import { formatReportValue } from '../reports/format';

/** The first dashboard the user may see (home), or the chosen one. */
export function HomeDashboard() {
  const { t, locale } = useI18n();
  const list = useDashboards();
  const [chosen, setChosen] = useState<string | null>(null);
  const items = list.data?.items ?? [];
  const key = chosen ?? items[0]?.key ?? null;
  if (list.isPending) return <Skeleton className="h-40 w-full" />;
  if (!key) return <EmptyState title={t('dashboard.none')} headingLevel={2} />;
  return (
    <div className="flex flex-col gap-3">
      {items.length > 1 ? (
        <Select value={key} onValueChange={setChosen}>
          <SelectTrigger className="w-64" aria-label={t('dashboard.choose')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {items.map((d) => (
              <SelectItem key={d.key} value={d.key}>
                {resolveText(d.label, locale)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      <DashboardView dashboardKey={key} />
    </div>
  );
}

/** `headingLevel` 1 when the dashboard is the page (its own route), 2 inside the home page. */
export function DashboardView({
  dashboardKey,
  headingLevel = 2,
}: {
  dashboardKey: string;
  headingLevel?: 1 | 2;
}) {
  const { t, locale } = useI18n();
  const Heading = headingLevel === 1 ? 'h1' : 'h2';
  const id = useId();
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const [draft, setDraft] = useState<{ from?: string; to?: string }>({});
  const data = useDashboard(dashboardKey, range);
  const current = data.data?.range;
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Heading
          id={`${id}-title`}
          className={headingLevel === 1 ? 'text-2xl font-semibold' : 'text-lg font-semibold'}
        >
          {data.data ? resolveText(data.data.label, locale) : t('dashboard.title')}
        </Heading>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setRange(draft);
          }}
        >
          <label className="flex flex-col gap-1 text-xs">
            {t('dashboard.from')}
            <Input
              type="date"
              value={draft.from ?? current?.from ?? ''}
              onChange={(e) => setDraft({ ...draft, from: e.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            {t('dashboard.to')}
            <Input
              type="date"
              value={draft.to ?? current?.to ?? ''}
              onChange={(e) => setDraft({ ...draft, to: e.target.value })}
            />
          </label>
          <Button type="submit" variant="outline">
            {t('dashboard.apply')}
          </Button>
        </form>
      </div>
      {data.error ? <InlineAlert tone="danger">{t('state.error.description')}</InlineAlert> : null}
      {data.isPending ? <Skeleton className="h-48 w-full" /> : null}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {data.data?.widgets.map((w) => (
          <div
            key={w.key}
            className="min-w-0"
            style={{ gridColumn: `span ${w.layout.w} / span ${w.layout.w}` }}
            data-widget={w.key}
          >
            <Widget widget={w} />
          </div>
        ))}
      </div>
    </section>
  );
}

function change(
  value: string | null,
  previous: string | null,
): { direction: 'up' | 'down' | 'flat'; pct: string } | null {
  if (value === null || previous === null) return null;
  const v = new Decimal(value);
  const p = new Decimal(previous);
  if (p.isZero()) return null;
  const pct = v.minus(p).dividedBy(p.abs()).times(100).toDecimalPlaces(0);
  return {
    direction: pct.isZero() ? 'flat' : pct.isPositive() ? 'up' : 'down',
    pct: `${pct.isPositive() && !pct.isZero() ? '+' : ''}${pct.toString()}%`,
  };
}

function Widget({ widget: w }: { widget: DashboardWidgetData }) {
  const { t, locale } = useI18n();
  const title = resolveText(w.title, locale);
  if (w.error)
    return (
      <InlineAlert tone="warning">{t('dashboard.widgetError', { reason: w.error })}</InlineAlert>
    );
  if (w.type === 'kpi') {
    const c = change(w.value, w.previous);
    return (
      <StatCard
        label={
          w.link ? (
            <Link href={w.link} className="underline-offset-4 hover:underline">
              {title}
            </Link>
          ) : (
            title
          )
        }
        value={formatReportValue(w.value ?? '0', w.format, locale)}
        {...(c
          ? {
              comparison: {
                direction: c.direction,
                text: t('dashboard.vsPrevious', { change: c.pct }),
              },
            }
          : {})}
      />
    );
  }
  const columns = w.columns;
  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>
          <h3 className="text-sm font-semibold">
            {w.link ? (
              <Link href={w.link} className="underline-offset-4 hover:underline">
                {title}
              </Link>
            ) : (
              title
            )}
          </h3>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {w.type === 'chart' && w.chart ? (
          <Chart
            type={w.chart.type}
            categories={w.rows.map((r) =>
              formatReportValue(
                r[w.chart!.x],
                columns.find((c) => c.key === w.chart!.x)?.format ?? null,
                locale,
              ),
            )}
            series={w.chart.y
              .filter((y) => columns.some((c) => c.key === y))
              .map((y) => ({
                key: y,
                label: resolveText(columns.find((c) => c.key === y)!.label, locale),
              }))}
            rows={w.rows}
            format={(v, k) =>
              formatReportValue(String(v), columns.find((c) => c.key === k)?.format ?? null, locale)
            }
            labels={{
              showTable: t('chart.showTable'),
              showChart: t('chart.showChart'),
              title,
              empty: t('chart.empty'),
            }}
            height={220}
          />
        ) : w.rows.length ? (
          <ul className="flex flex-col divide-y text-sm">
            {w.rows.map((r, i) => (
              <li key={i} className="flex justify-between gap-3 py-1.5">
                {columns.slice(0, 3).map((c) => (
                  <span
                    key={c.key}
                    className={
                      c.format === 'money' || c.format === 'number' ? 'tabular-nums' : 'truncate'
                    }
                  >
                    {formatReportValue(r[c.key], c.format, locale)}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">{t('chart.empty')}</p>
        )}
      </CardContent>
    </Card>
  );
}
