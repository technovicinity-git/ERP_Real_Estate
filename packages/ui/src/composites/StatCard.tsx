// KPI card (14 §4.4): value, comparison with the previous period (arrow + text — the
// direction is never colour-only), optional decorative sparkline, loading skeleton.
import type { ReactNode } from 'react';

import { cn } from '../lib/cn.js';
import { Card } from '../primitives/card.js';
import { Skeleton } from '../primitives/skeleton.js';

export interface StatCardComparison {
  direction: 'up' | 'down' | 'flat';
  /** e.g. "+12% vs last month" — the text carries the meaning. */
  text: string;
  /** Whether this direction is good news (colours green) or bad (red). Default: up = good. */
  sentiment?: 'positive' | 'negative' | 'neutral';
}

export interface StatCardProps {
  label: ReactNode;
  /** e.g. <MoneyText …/> or a formatted count. */
  value: ReactNode;
  comparison?: StatCardComparison;
  /** Plain numbers (counts per day…) for a small decorative trend line. */
  sparkline?: readonly number[];
  loading?: boolean;
  /** Announced while loading, e.g. t('state.loading'). Required with loading. */
  loadingLabel?: string;
  className?: string;
}

const ARROW = { up: '▲', down: '▼', flat: '▬' } as const;

function Sparkline({ values }: { values: readonly number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - min) / span) * 24}`)
    .join(' ');
  return (
    <svg
      viewBox="0 0 100 30"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      className="h-8 w-full text-primary"
    >
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        vectorEffect="non-scaling-stroke"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function StatCard({
  label,
  value,
  comparison,
  sparkline,
  loading = false,
  loadingLabel,
  className,
}: StatCardProps) {
  const sentiment =
    comparison?.sentiment ??
    (comparison?.direction === 'up'
      ? 'positive'
      : comparison?.direction === 'down'
        ? 'negative'
        : 'neutral');
  return (
    <Card
      data-slot="stat-card"
      className={cn('gap-2 px-5', className)}
      aria-busy={loading || undefined}
    >
      <div className="text-label text-muted-foreground">{label}</div>
      {loading ? (
        <div role="status">
          <span className="sr-only">{loadingLabel}</span>
          <Skeleton className="h-8 w-32" />
          <Skeleton className="mt-2 h-4 w-24" />
        </div>
      ) : (
        <>
          <div className="text-2xl font-semibold tracking-tight tabular-nums break-words">
            {value}
          </div>
          {comparison ? (
            <div
              className={cn(
                'flex items-center gap-1 text-xs font-medium',
                sentiment === 'positive' && 'text-success',
                sentiment === 'negative' && 'text-danger',
                sentiment === 'neutral' && 'text-muted-foreground',
              )}
            >
              <span aria-hidden="true">{ARROW[comparison.direction]}</span>
              <span>{comparison.text}</span>
            </div>
          ) : null}
          {sparkline ? <Sparkline values={sparkline} /> : null}
        </>
      )}
    </Card>
  );
}
