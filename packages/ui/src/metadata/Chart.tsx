'use client';
// Report chart (03 §12 `chart`, P2-15/16): bar, line or pie over report rows, in plain SVG.
// Data-viz rules: categorical hues in fixed order (--chart-1…8, validated light/dark), thin marks
// (bars with a 4px rounded top on a shared baseline and 2px gaps, 2px lines with ≥ 8px
// markers), one y-axis, recessive grid, a legend for ≥ 2 series, a tooltip on every mark
// (hover + keyboard focus), and a table view (identity is never colour-alone; light slots under
// 3:1 contrast need it). Values arrive as exact strings; numbers are used for geometry only and
// every shown value goes through `format`.
import { useId, useMemo, useState } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';

export interface ChartSeries {
  key: string;
  label: string;
}

export interface ChartLabels {
  showTable: string;
  showChart: string;
  /** Accessible summary, e.g. "Collected by project". */
  title: string;
  empty: string;
}

export interface ChartProps {
  type: 'bar' | 'line' | 'pie';
  /** Category label per row. */
  categories: string[];
  series: ChartSeries[];
  /** rows[i][series.key] = value (string or number). */
  rows: Record<string, unknown>[];
  /** Display of a value (money, number…). */
  format: (value: number, seriesKey: string) => string;
  labels: ChartLabels;
  height?: number;
  className?: string;
}

const COLORS = Array.from({ length: 8 }, (_, i) => `var(--chart-${i + 1})`);
const MAX_SERIES = 8;
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/** "Nice" upper bound and 4–5 ticks. */
function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1]! < max) out.push(out[out.length - 1]! + step);
  return out;
}

export function Chart({
  type,
  categories,
  series: allSeries,
  rows,
  format,
  labels,
  height = 260,
  className,
}: ChartProps) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<{ i: number; s: number } | null>(null);
  const id = useId();
  const series = allSeries.slice(0, MAX_SERIES);
  const values = useMemo(() => rows.map((r) => series.map((s) => num(r[s.key]))), [rows, series]);
  const empty = rows.length === 0;

  const tableView = (
    <table className="w-full text-sm">
      <caption className="sr-only">{labels.title}</caption>
      <thead>
        <tr className="border-b text-left text-muted-foreground">
          <th scope="col" className="py-1 pr-3 font-medium">
            {' '}
          </th>
          {series.map((s) => (
            <th key={s.key} scope="col" className="py-1 pr-3 text-right font-medium">
              {s.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {categories.map((c, i) => (
          <tr key={`${c}-${i}`} className="border-b last:border-0">
            <th scope="row" className="py-1 pr-3 text-left font-normal">
              {c}
            </th>
            {series.map((s, si) => (
              <td key={s.key} className="py-1 pr-3 text-right tabular-nums">
                {format(values[i]![si]!, s.key)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );

  const W = 640;
  const H = height;
  // Room for the widest y label (≈6.5px per character at 11px).
  const yLabelWidth =
    Math.max(
      ...ticks(Math.max(0, ...values.flat())).map((t) => format(t, series[0]?.key ?? '').length),
    ) * 6.5;
  const pad = {
    top: 12,
    right: 12,
    bottom: 44,
    left: Math.min(160, Math.max(48, yLabelWidth + 12)),
  };
  const innerW = W - pad.left - pad.right;
  const innerH = H - pad.top - pad.bottom;
  const max = Math.max(0, ...values.flat());
  const yTicks = ticks(max);
  const yMax = yTicks[yTicks.length - 1]!;
  const y = (v: number) => pad.top + innerH - (v / yMax) * innerH;
  const band = innerW / Math.max(1, categories.length);

  let plot: React.ReactNode = null;
  let tooltip: {
    x: number;
    y: number;
    title: string;
    lines: { label: string; value: string; color: string }[];
  } | null = null;

  if (!empty && type === 'pie') {
    // Pie of the first series: shares of a whole (≤ 8 slices, else the table carries it).
    const total = values.reduce((a, v) => a + Math.max(0, v[0]!), 0) || 1;
    const r = Math.min(innerH, innerW) / 2;
    const cx = W / 2;
    const cy = pad.top + innerH / 2 + 10;
    let angle = -Math.PI / 2;
    plot = values.slice(0, 8).map((v, i) => {
      const share = Math.max(0, v[0]!) / total;
      const a2 = angle + share * Math.PI * 2;
      const large = a2 - angle > Math.PI ? 1 : 0;
      const [x1, y1] = [cx + r * Math.cos(angle), cy + r * Math.sin(angle)];
      const [x2, y2] = [cx + r * Math.cos(a2), cy + r * Math.sin(a2)];
      const d =
        share >= 0.9999
          ? `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`
          : `M${cx} ${cy}L${x1} ${y1}A${r} ${r} 0 ${large} 1 ${x2} ${y2}Z`;
      const mid = (angle + a2) / 2;
      angle = a2;
      if (hover?.i === i) {
        tooltip = {
          x: cx + (r / 2) * Math.cos(mid),
          y: cy + (r / 2) * Math.sin(mid),
          title: categories[i]!,
          lines: [
            {
              label: series[0]!.label,
              value: `${format(v[0]!, series[0]!.key)} (${Math.round(share * 100)}%)`,
              color: COLORS[i]!,
            },
          ],
        };
      }
      return (
        <path
          key={i}
          d={d}
          fill={COLORS[i]}
          stroke="var(--surface)"
          strokeWidth={2}
          role="img"
          tabIndex={0}
          aria-label={`${categories[i]}: ${format(v[0]!, series[0]!.key)}`}
          onMouseEnter={() => setHover({ i, s: 0 })}
          onMouseLeave={() => setHover(null)}
          onFocus={() => setHover({ i, s: 0 })}
          onBlur={() => setHover(null)}
        />
      );
    });
  } else if (!empty) {
    const axes = (
      <g aria-hidden>
        {yTicks.map((t) => (
          <g key={t}>
            <line
              x1={pad.left}
              x2={W - pad.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--chart-grid)"
              strokeWidth={1}
            />
            <text
              x={pad.left - 6}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              fontSize={11}
              fill="var(--muted-foreground)"
            >
              {format(t, series[0]!.key)}
            </text>
          </g>
        ))}
        {categories.map((c, i) => (
          <text
            key={`${c}-${i}`}
            x={pad.left + band * i + band / 2}
            y={H - pad.bottom + 16}
            textAnchor="middle"
            fontSize={11}
            fill="var(--muted-foreground)"
          >
            {c.length > 14 ? `${c.slice(0, 13)}…` : c}
          </text>
        ))}
      </g>
    );
    if (type === 'bar') {
      const groupW = Math.min(band * 0.7, 32 * series.length + 2 * (series.length - 1));
      const barW = (groupW - 2 * (series.length - 1)) / series.length;
      plot = (
        <>
          {axes}
          {values.map((v, i) =>
            v.map((val, si) => {
              const x = pad.left + band * i + (band - groupW) / 2 + si * (barW + 2);
              const top = y(Math.max(0, val));
              const h = Math.max(0, pad.top + innerH - top);
              const r = Math.min(4, barW / 2, h);
              if (hover?.i === i) {
                tooltip ??= {
                  x: pad.left + band * i + band / 2,
                  y: top,
                  title: categories[i]!,
                  lines: series.map((s, k) => ({
                    label: s.label,
                    value: format(v[k]!, s.key),
                    color: COLORS[k]!,
                  })),
                };
              }
              return (
                <path
                  key={`${i}-${si}`}
                  d={`M${x} ${top + h}V${top + r}q0 -${r} ${r} -${r}h${barW - 2 * r}q${r} 0 ${r} ${r}V${top + h}Z`}
                  fill={COLORS[si]}
                  role="img"
                  tabIndex={0}
                  aria-label={`${categories[i]}, ${series[si]!.label}: ${format(val, series[si]!.key)}`}
                  onMouseEnter={() => setHover({ i, s: si })}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover({ i, s: si })}
                  onBlur={() => setHover(null)}
                />
              );
            }),
          )}
        </>
      );
    } else {
      const x = (i: number) => pad.left + band * i + band / 2;
      plot = (
        <>
          {axes}
          {series.map((s, si) => (
            <path
              key={s.key}
              d={values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v[si]!)}`).join('')}
              fill="none"
              stroke={COLORS[si]}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ))}
          {hover ? (
            <line
              x1={x(hover.i)}
              x2={x(hover.i)}
              y1={pad.top}
              y2={pad.top + innerH}
              stroke="var(--muted-foreground)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          ) : null}
          {values.map((v, i) => (
            <g key={i}>
              <rect
                x={pad.left + band * i}
                y={pad.top}
                width={band}
                height={innerH}
                fill="transparent"
                role="img"
                tabIndex={0}
                aria-label={`${categories[i]}: ${series.map((s, k) => `${s.label} ${format(v[k]!, s.key)}`).join(', ')}`}
                onMouseEnter={() => setHover({ i, s: 0 })}
                onMouseLeave={() => setHover(null)}
                onFocus={() => setHover({ i, s: 0 })}
                onBlur={() => setHover(null)}
              />
              {series.map((s, si) => (
                <circle
                  key={s.key}
                  cx={x(i)}
                  cy={y(v[si]!)}
                  r={4}
                  fill={COLORS[si]}
                  stroke="var(--surface)"
                  strokeWidth={2}
                  pointerEvents="none"
                />
              ))}
            </g>
          ))}
        </>
      );
      if (hover)
        tooltip = {
          x: x(hover.i),
          y: Math.min(...values[hover.i]!.map(y)),
          title: categories[hover.i]!,
          lines: series.map((s, k) => ({
            label: s.label,
            value: format(values[hover.i]![k]!, s.key),
            color: COLORS[k]!,
          })),
        };
    }
  }

  const legendItems =
    type === 'pie'
      ? categories.slice(0, 8).map((c, i) => ({ label: c, color: COLORS[i]! }))
      : series.map((s, i) => ({ label: s.label, color: COLORS[i]! }));
  const tip = tooltip;
  return (
    <figure className={cn('flex flex-col gap-2', className)} aria-labelledby={`${id}-title`}>
      <figcaption id={`${id}-title`} className="sr-only">
        {labels.title}
      </figcaption>
      <div className="flex flex-wrap items-center gap-3">
        {legendItems.length >= 2 ? (
          <ul className="flex flex-wrap gap-3 text-xs" aria-hidden={table || undefined}>
            {legendItems.map((l) => (
              <li key={l.label} className="flex items-center gap-1.5">
                <span
                  className="inline-block size-2.5 rounded-sm"
                  style={{ background: l.color }}
                />
                {l.label}
              </li>
            ))}
          </ul>
        ) : null}
        {!empty ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="ml-auto"
            onClick={() => setTable(!table)}
            aria-pressed={table}
          >
            {table ? labels.showChart : labels.showTable}
          </Button>
        ) : null}
      </div>
      {empty ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{labels.empty}</p>
      ) : table ? (
        tableView
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-auto w-full"
            role="group"
            aria-label={labels.title}
          >
            {plot}
          </svg>
          {tip ? (
            <div
              role="status"
              className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md border bg-popover px-2 py-1 text-xs shadow-sm"
              style={{ left: `${(tip.x / W) * 100}%`, top: `${(tip.y / H) * 100}%` }}
            >
              <div className="font-medium">{tip.title}</div>
              {tip.lines.map((l) => (
                <div key={l.label} className="flex items-center gap-1.5">
                  <span
                    className="inline-block size-2 rounded-sm"
                    style={{ background: l.color }}
                  />
                  <span>{l.label}</span>
                  <span className="ml-auto pl-2 tabular-nums">{l.value}</span>
                </div>
              ))}
            </div>
          ) : null}
          <div className="sr-only">{tableView}</div>
        </div>
      )}
    </figure>
  );
}
