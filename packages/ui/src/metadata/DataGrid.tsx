'use client';
// Data grid / list view renderer (03 §7, P2-10): renders an effective ViewDefinition over rows
// the app fetched (server-side paging, sort, filter — `/e/:entity`). Columns with labels and
// formatting from field metadata, sortable headers (aria-sort), quick filters, search, saved
// views, column chooser, row selection with bulk actions, export, aggregates (exact decimals),
// paging. Long row sets (> 200, e.g. a 10k-row export preview) render windowed: only the rows in
// view are in the DOM, so scrolling stays smooth.
import { Decimal, type Filter } from '@nexus/contracts';
import {
  type EntityDefinition,
  type FieldDefinition,
  resolveText,
  type ViewDefinition,
} from '@nexus/core-metadata';
import { ChevronDownIcon, ChevronUpIcon, DownloadIcon, SearchIcon } from '@nexus/icons';
import { type ReactNode, useMemo, useRef, useState } from 'react';

import { cn } from '../lib/cn.js';
import { Button } from '../primitives/button.js';
import { Checkbox } from '../primitives/checkbox.js';
import { Input } from '../primitives/input.js';
import { Popover, PopoverContent, PopoverTrigger } from '../primitives/popover.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../primitives/select.js';
import { Skeleton } from '../primitives/skeleton.js';
import { FieldDisplay } from './FieldInput.js';
import { LookupInput } from './LookupInput.js';
import type { LookupSearch, MetadataFormLabels, RendererBase } from './types.js';

export interface DataGridLabels {
  search: string;
  columns: string;
  export: string;
  exportCsv: string;
  exportXlsx: string;
  selectAll: string;
  selectRow: (title: string) => string;
  selected: (count: number) => string;
  page: (page: number, pages: number) => string;
  /** `Page 3 of 200+` — the total was only counted up to a limit. */
  pageOfMany: (page: number, pages: number) => string;
  previous: string;
  next: string;
  rowsPerPage: string;
  total: (count: number) => string;
  /** `10,050+ records` — the total was only counted up to a limit. */
  totalAtLeast: (count: number) => string;
  all: string;
  empty: string;
  views: string;
  saveView: string;
  sum: string;
  count: string;
  avg: string;
}

export interface SortState {
  field: string;
  dir: 'asc' | 'desc';
}

export interface BulkAction {
  key: string;
  label: string;
  tone?: 'default' | 'destructive';
  run: (ids: string[]) => void;
}

export interface DataGridProps extends Omit<RendererBase, 'labels'> {
  entity: EntityDefinition;
  view: ViewDefinition;
  rows: Record<string, unknown>[];
  total: number;
  /** `total` is a lower bound (the API stopped counting, `meta.totalCapped`). */
  totalCapped?: boolean;
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
  sort: SortState[];
  onSortChange: (sort: SortState[]) => void;
  /** Quick filter values by field key (select value / boolean / lookup id / text). */
  quickFilters: Record<string, unknown>;
  onQuickFiltersChange: (values: Record<string, unknown>) => void;
  search: string;
  onSearchChange: (q: string) => void;
  /** Column field keys shown (column chooser); default = the view's columns. */
  visibleColumns?: string[];
  onVisibleColumnsChange?: (columns: string[]) => void;
  titles?: Record<string, Record<string, string>>;
  loading?: boolean;
  /** Rendered instead of the rows (an ErrorState from the app). */
  error?: ReactNode;
  /** Empty state when nothing matches (EmptyState with an action, from the app). */
  empty?: ReactNode;
  /** Link (or handler) for a row: the record page. */
  renderRowLink?: (row: Record<string, unknown>, children: ReactNode) => ReactNode;
  bulkActions?: BulkAction[];
  onExport?: (format: 'csv' | 'xlsx') => void;
  /** Saved views (personal) and the view switcher. */
  views?: { key: string; label: string }[];
  currentView?: string;
  onViewChange?: (key: string) => void;
  onSaveView?: () => void;
  lookupSearch?: LookupSearch;
  labels: DataGridLabels;
  formLabels: MetadataFormLabels;
}

const ROW_HEIGHT = 44;
const WINDOW_FROM = 200;
const PAGE_SIZES = [25, 50, 100, 200];

/** Quick filter values → a Filter for `/e/:entity?filter=` (07 §3). */
export function quickFilterToFilter(
  entity: EntityDefinition,
  values: Record<string, unknown>,
): Filter | undefined {
  const conditions: Filter[] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined || value === '') continue;
    const field = entity.fields.find((f) => f.key === key);
    const path = field?.storage === 'cf' ? `cf.${key}` : key;
    if (!field) continue;
    if (
      field.type === 'text' ||
      field.type === 'textarea' ||
      field.type === 'email' ||
      field.type === 'phone'
    ) {
      conditions.push({ field: path, op: 'ilike', value: `%${asText(value)}%` });
    } else if (field.type === 'multiselect') {
      conditions.push({ field: path, op: 'contains', value: value as string });
    } else {
      conditions.push({ field: path, op: 'eq', value: value as string | boolean });
    }
  }
  if (!conditions.length) return undefined;
  return conditions.length === 1 ? conditions[0] : { and: conditions };
}

const NUMERIC = new Set(['int', 'decimal', 'money', 'percent', 'rollup', 'formula']);

const asText = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : (JSON.stringify(v) ?? '');

/** Sum / count / avg of a column over the shown rows, exact (Decimal). */
export function aggregate(
  rows: Record<string, unknown>[],
  key: string,
  op: 'sum' | 'count' | 'avg',
): string {
  const values = rows.map((r) => r[key]).filter((v) => v !== null && v !== undefined && v !== '');
  if (op === 'count') return String(values.length);
  let sum = new Decimal(0);
  for (const v of values) {
    try {
      sum = sum.plus(new Decimal(v as string | number));
    } catch {
      // not a number: ignored
    }
  }
  if (op === 'sum') return sum.toFixed(2);
  return values.length ? sum.dividedBy(values.length).toFixed(2) : '0.00';
}

export function DataGrid(props: DataGridProps) {
  const {
    entity,
    view,
    rows,
    total,
    totalCapped = false,
    page,
    pageSize,
    sort,
    locale,
    labels,
    formLabels,
    titles = {},
  } = props;
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const fields = useMemo(() => new Map(entity.fields.map((f) => [f.key, f])), [entity]);
  const columnKeys = props.visibleColumns ?? view.columns.map((c) => c.field);
  const columns = columnKeys
    .map((key) => ({
      key,
      field: fields.get(key.split('.')[0]!),
      spec: view.columns.find((c) => c.field === key),
    }))
    .filter(
      (
        c,
      ): c is {
        key: string;
        field: FieldDefinition;
        spec: (typeof view.columns)[number] | undefined;
      } => Boolean(c.field),
    );
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pageLabel = totalCapped ? labels.pageOfMany(page, pages) : labels.page(page, pages);
  const ids = rows.map((r) => String(r['id']));
  const allSelected = ids.length > 0 && ids.every((id) => selected.has(id));
  const bulk = props.bulkActions ?? [];

  // Windowed rendering for very long row sets.
  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const windowed = rows.length > WINDOW_FROM;
  const viewport = 640;
  const first = windowed ? Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 10) : 0;
  const last = windowed
    ? Math.min(rows.length, first + Math.ceil(viewport / ROW_HEIGHT) + 20)
    : rows.length;

  const toggleSort = (key: string) => {
    const current = sort.find((s) => s.field === key);
    const next: SortState[] = !current
      ? [{ field: key, dir: 'asc' }]
      : current.dir === 'asc'
        ? [{ field: key, dir: 'desc' }]
        : [];
    props.onSortChange(next);
  };

  const label = (f: FieldDefinition) => resolveText(f.label, locale);
  const titleOf = (row: Record<string, unknown>) =>
    asText(row[entity.titleField] ?? row['id'] ?? '');

  return (
    <div className="flex flex-col gap-3">
      {/* Toolbar: search, quick filters, views, columns, export */}
      <div className="flex flex-wrap items-end gap-2" role="search">
        <div className="relative w-full sm:w-64">
          <SearchIcon
            size={16}
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 opacity-60"
          />
          <Input
            aria-label={labels.search}
            placeholder={labels.search}
            className="pl-8"
            value={props.search}
            onChange={(e) => props.onSearchChange(e.target.value)}
          />
        </div>
        {view.quickFilters.map((key) => {
          const f = fields.get(key);
          if (!f) return null;
          return (
            <QuickFilter
              key={key}
              field={f}
              value={props.quickFilters[key]}
              onChange={(v) => props.onQuickFiltersChange({ ...props.quickFilters, [key]: v })}
              locale={locale}
              labels={labels}
              formLabels={formLabels}
              title={
                typeof props.quickFilters[key] === 'string'
                  ? (titles[key]?.[props.quickFilters[key]] ?? null)
                  : null
              }
              {...(props.lookupSearch ? { lookupSearch: props.lookupSearch } : {})}
            />
          );
        })}
        <div className="ml-auto flex flex-wrap gap-2">
          {props.views && props.views.length > 0 && props.onViewChange ? (
            <Select value={props.currentView ?? ''} onValueChange={props.onViewChange}>
              <SelectTrigger aria-label={labels.views} className="w-48">
                <SelectValue placeholder={labels.views} />
              </SelectTrigger>
              <SelectContent>
                {props.views.map((v) => (
                  <SelectItem key={v.key} value={v.key}>
                    {v.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          {props.onSaveView ? (
            <Button type="button" variant="outline" onClick={props.onSaveView}>
              {labels.saveView}
            </Button>
          ) : null}
          {props.onVisibleColumnsChange ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline">
                  {labels.columns}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-64">
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">{labels.columns}</legend>
                  {entity.fields
                    .filter((f) => f.type !== 'table')
                    .map((f) => (
                      <label key={f.key} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={columnKeys.includes(f.key)}
                          onCheckedChange={(c) =>
                            props.onVisibleColumnsChange!(
                              c ? [...columnKeys, f.key] : columnKeys.filter((k) => k !== f.key),
                            )
                          }
                        />
                        {label(f)}
                      </label>
                    ))}
                </fieldset>
              </PopoverContent>
            </Popover>
          ) : null}
          {props.onExport ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline">
                  <DownloadIcon size={16} />
                  {labels.export}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="flex w-48 flex-col gap-1 p-1">
                <Button
                  type="button"
                  variant="ghost"
                  className="justify-start"
                  onClick={() => props.onExport!('xlsx')}
                >
                  {labels.exportXlsx}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="justify-start"
                  onClick={() => props.onExport!('csv')}
                >
                  {labels.exportCsv}
                </Button>
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      </div>

      {/* Bulk action bar */}
      {bulk.length > 0 && selected.size > 0 ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/50 px-3 py-2"
          role="region"
          aria-label={labels.selected(selected.size)}
        >
          <span className="text-sm font-medium">{labels.selected(selected.size)}</span>
          {bulk.map((a) => (
            <Button
              key={a.key}
              type="button"
              size="sm"
              variant={a.tone === 'destructive' ? 'destructive' : 'secondary'}
              onClick={() => {
                a.run([...selected]);
                setSelected(new Set());
              }}
            >
              {a.label}
            </Button>
          ))}
        </div>
      ) : null}

      {props.error ? (
        props.error
      ) : (
        <div
          ref={scroller}
          className={cn('relative overflow-auto rounded-md border', windowed && 'max-h-[640px]')}
          onScroll={windowed ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
        >
          <table
            className="w-full caption-bottom text-sm"
            aria-rowcount={windowed ? rows.length + 1 : undefined}
          >
            <thead className="sticky top-0 z-10 bg-background [&_tr]:border-b">
              <tr>
                {bulk.length ? (
                  <th className="w-10 px-3">
                    <Checkbox
                      aria-label={labels.selectAll}
                      checked={allSelected}
                      onCheckedChange={(c) => setSelected(c ? new Set(ids) : new Set())}
                    />
                  </th>
                ) : null}
                {columns.map(({ key, field, spec }) => {
                  const s = sort.find((x) => x.field === key);
                  const sortable =
                    field.type !== 'table' &&
                    field.type !== 'rollup' &&
                    !(field.type === 'formula' && entity.isCustom);
                  return (
                    <th
                      key={key}
                      scope="col"
                      style={spec?.width ? { width: spec.width } : undefined}
                      aria-sort={s ? (s.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                      className={cn(
                        'h-10 px-3 text-left font-medium text-muted-foreground',
                        NUMERIC.has(field.type) && 'text-right',
                      )}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 hover:text-foreground"
                          onClick={() => toggleSort(key)}
                        >
                          {label(field)}
                          {s?.dir === 'asc' ? (
                            <ChevronUpIcon size={14} />
                          ) : s?.dir === 'desc' ? (
                            <ChevronDownIcon size={14} />
                          ) : null}
                        </button>
                      ) : (
                        label(field)
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {props.loading
                ? Array.from({ length: 5 }, (_, i) => (
                    <tr key={`sk-${i}`} className="border-b">
                      {bulk.length ? <td className="px-3" /> : null}
                      {columns.map((c) => (
                        <td key={c.key} className="px-3 py-2">
                          <Skeleton className="h-4 w-full" />
                        </td>
                      ))}
                    </tr>
                  ))
                : null}
              {!props.loading && rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length + (bulk.length ? 1 : 0)} className="p-0">
                    {props.empty ?? (
                      <p className="p-6 text-center text-sm text-muted-foreground">
                        {labels.empty}
                      </p>
                    )}
                  </td>
                </tr>
              ) : null}
              {!props.loading && windowed && first > 0 ? (
                <tr aria-hidden style={{ height: first * ROW_HEIGHT }} />
              ) : null}
              {!props.loading
                ? rows.slice(first, last).map((row, i) => {
                    const id = String(row['id']);
                    return (
                      <tr
                        key={id}
                        className="border-b hover:bg-muted/50 data-[selected=true]:bg-muted"
                        data-selected={selected.has(id)}
                        style={windowed ? { height: ROW_HEIGHT } : undefined}
                        aria-rowindex={windowed ? first + i + 2 : undefined}
                      >
                        {bulk.length ? (
                          <td className="px-3">
                            <Checkbox
                              aria-label={labels.selectRow(titleOf(row))}
                              checked={selected.has(id)}
                              onCheckedChange={(c) => {
                                const next = new Set(selected);
                                if (c) next.add(id);
                                else next.delete(id);
                                setSelected(next);
                              }}
                            />
                          </td>
                        ) : null}
                        {columns.map(({ key, field }, ci) => {
                          const cell = (
                            <FieldDisplay
                              field={field}
                              value={row[key]}
                              locale={locale}
                              labels={formLabels}
                              lookupTitle={
                                field.lookup ? (titles[key]?.[String(row[key])] ?? null) : null
                              }
                            />
                          );
                          return (
                            <td
                              key={key}
                              className={cn(
                                'px-3 py-2 align-middle',
                                NUMERIC.has(field.type) && 'text-right',
                              )}
                            >
                              {ci === 0 && props.renderRowLink
                                ? props.renderRowLink(row, cell)
                                : cell}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })
                : null}
              {!props.loading && windowed && last < rows.length ? (
                <tr aria-hidden style={{ height: (rows.length - last) * ROW_HEIGHT }} />
              ) : null}
            </tbody>
            {columns.some((c) => c.spec?.aggregate) && rows.length > 0 && !props.loading ? (
              <tfoot className="border-t bg-muted/30 font-medium">
                <tr>
                  {bulk.length ? <td /> : null}
                  {columns.map(({ key, spec }) => (
                    <td key={key} className="px-3 py-2 text-right tabular-nums">
                      {spec?.aggregate ? (
                        <span>
                          <span className="sr-only">{labels[spec.aggregate]} </span>
                          {aggregate(rows, key, spec.aggregate)}
                        </span>
                      ) : null}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}

      {/* Paging */}
      <nav
        className="flex flex-wrap items-center justify-between gap-2 text-sm"
        aria-label={pageLabel}
      >
        <span className="text-muted-foreground">
          {totalCapped ? labels.totalAtLeast(total) : labels.total(total)}
        </span>
        <div className="flex items-center gap-2">
          {props.onPageSizeChange ? (
            <label className="flex items-center gap-2">
              <span className="text-muted-foreground">{labels.rowsPerPage}</span>
              <Select
                value={String(pageSize)}
                onValueChange={(v) => props.onPageSizeChange!(Number(v))}
              >
                <SelectTrigger className="w-20" aria-label={labels.rowsPerPage}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PAGE_SIZES.map((s) => (
                    <SelectItem key={s} value={String(s)}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => props.onPageChange(page - 1)}
          >
            {labels.previous}
          </Button>
          <span aria-live="polite">{pageLabel}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!totalCapped && page >= pages}
            onClick={() => props.onPageChange(page + 1)}
          >
            {labels.next}
          </Button>
        </div>
      </nav>
    </div>
  );
}

function QuickFilter({
  field,
  value,
  onChange,
  locale,
  labels,
  formLabels,
  lookupSearch,
  title,
}: {
  field: FieldDefinition;
  value: unknown;
  onChange: (value: unknown) => void;
  locale: RendererBase['locale'];
  labels: DataGridLabels;
  formLabels: MetadataFormLabels;
  lookupSearch?: LookupSearch;
  title: string | null;
}) {
  const name = resolveText(field.label, locale);
  const ALL = '__all__';
  if (field.type === 'select' || field.type === 'multiselect' || field.type === 'boolean') {
    const options =
      field.type === 'boolean'
        ? [
            { value: 'true', label: formLabels.yes },
            { value: 'false', label: formLabels.no },
          ]
        : (field.options ?? []).map((o) => ({
            value: o.value,
            label: resolveText(o.label, locale),
          }));
    const current = value === undefined || value === null ? ALL : asText(value);
    return (
      <Select
        value={current}
        onValueChange={(v) =>
          onChange(v === ALL ? null : field.type === 'boolean' ? v === 'true' : v)
        }
      >
        <SelectTrigger aria-label={name} className="w-44">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>
            {name}: {labels.all}
          </SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (field.type === 'lookup' && field.lookup && lookupSearch) {
    return (
      <div className="w-56" aria-label={name} role="group">
        <LookupInput
          value={typeof value === 'string' ? value : null}
          title={title}
          search={(q) => lookupSearch(field.lookup!.entity, q)}
          onChange={(v) => onChange(v)}
          ariaLabel={name}
          labels={{ ...formLabels, selectPlaceholder: name }}
        />
      </div>
    );
  }
  return (
    <Input
      aria-label={name}
      placeholder={name}
      className="w-44"
      value={typeof value === 'string' ? value : ''}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}
