'use client';
// Studio · Report builder (docs/04 §3.1 (10), wireframe studio-report-builder.md, P3-11): source
// entity and its relationship tree (joins only through declared lookups — no free SQL), columns
// (reorder by keyboard or drag, label EN/BN, aggregate, format), parameter filters, grouping
// (kept in step with the aggregates), order, an optional chart, and a preview on SAMPLE data
// (Ctrl+Enter) with totals; compiled SQL read-only for `studio.advanced.view`. Saves `putReport`.
import {
  type EffectiveMetadata,
  fieldPaths,
  REPORT_FILTER_OPS,
  type ReportDefinitionInput,
  resolveText,
} from '@nexus/core-metadata';
import { formatMoney, formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import {
  Button,
  Chart,
  Checkbox,
  Input,
  NativeSelect,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import { useEffect, useMemo, useRef, useState } from 'react';

import { useReportPreview } from './hooks';
import { I18nInputs, Prop, ReorderList } from './kit';
import { type DesignerProps, type EditorApi, ObjectDesigner } from './ObjectDesigner';
import { asText, type I18n, omit, putObject } from './ops';

type Report = ReportDefinitionInput & { key: string };
type Column = Report['columns'][number];
const AGGS = ['sum', 'count', 'avg', 'min', 'max'] as const;
const FORMATS = ['text', 'number', 'money', 'percent', 'date', 'datetime'] as const;
const NUMERIC = new Set(['int', 'decimal', 'money', 'percent']);

const pathOf = (c: Column) => /^(?:sum|count|avg|min|max)\((.+)\)$/.exec(c.expr)?.[1] ?? c.expr;
const aggOf = (c: Column) =>
  /^(sum|count|avg|min|max)\(/.exec(c.expr)?.[1] as (typeof AGGS)[number] | undefined;

/** Non-aggregated columns are the grouping whenever any column aggregates (as SQL needs). */
export function normalizeReport(r: Report): Report {
  const aggregated = r.columns.some((c) => aggOf(c));
  return { ...r, groupBy: aggregated ? r.columns.filter((c) => !aggOf(c)).map((c) => c.expr) : [] };
}

const colKey = (path: string, taken: string[]) => {
  const base =
    path
      .replace(/\./g, '_')
      .replace(/[^a-z0-9_]/g, '')
      .replace(/^[^a-z]+/, '') || 'col';
  let k = base.slice(0, 40);
  let n = 2;
  while (taken.includes(k)) k = `${base.slice(0, 36)}_${n++}`;
  return k;
};

export function ReportBuilder(props: DesignerProps & { instanceId: string }) {
  const { t } = useI18n();
  return (
    <ObjectDesigner<Report>
      kind="report"
      props={props}
      title={t('cp.studio.report.title')}
      newLabel={t('cp.studio.report.new')}
      pickHint={t('cp.studio.report.pickHint')}
      meta={(r) => ('entity' in r.source ? r.source.entity : r.source.sqlView)}
      needsEntity
      wide
      build={({ key, label, entity }, live) => {
        const e = live.entities.find((x) => x.key === entity)!;
        const title = e.fields.find((f) => f.key === e.titleField);
        return {
          key,
          label,
          category: 'custom',
          source: { entity, joins: [] },
          columns: [
            {
              key: colKey(e.titleField, []),
              expr: e.titleField,
              label: title?.label ?? { en: e.titleField },
            },
          ],
        };
      }}
      editor={(api) => <ReportEditor api={api} instanceId={props.instanceId} ops={props.ops} />}
    />
  );
}

function RelationTree({
  live,
  entity,
  onAdd,
  disabled,
}: {
  live: EffectiveMetadata;
  entity: string;
  onAdd: (path: string, label: I18n, type: string) => void;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState<Set<string>>(new Set());
  const paths = useMemo(() => fieldPaths(live.entities, entity, 2), [live, entity]);
  const level = (prefix: string, depth: number) => (
    <ul
      role={depth ? 'group' : 'tree'}
      aria-label={depth ? undefined : t('cp.studio.report.tree')}
      className={depth ? 'ms-3 border-s ps-2' : ''}
    >
      {paths
        .filter(
          (p) =>
            p.path.startsWith(prefix) &&
            !p.path.slice(prefix.length).replace(/^cf\./, '').includes('.'),
        )
        .map((p) => {
          const isLookup = !!p.field.lookup && depth < 2 && p.field.storage !== 'cf';
          const expanded = open.has(p.path);
          return (
            <li
              key={p.path}
              role="treeitem"
              aria-expanded={isLookup ? expanded : undefined}
              aria-selected={false}
            >
              <div className="flex items-center gap-1">
                {isLookup ? (
                  <button
                    type="button"
                    className="w-5 rounded text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    aria-label={t(
                      expanded ? 'cp.studio.report.collapse' : 'cp.studio.report.expand',
                      { name: resolveText(p.field.label, locale) },
                    )}
                    onClick={() =>
                      setOpen((s) => {
                        const n = new Set(s);
                        if (n.has(p.path)) n.delete(p.path);
                        else n.add(p.path);
                        return n;
                      })
                    }
                  >
                    {expanded ? '▾' : '▸'}
                  </button>
                ) : (
                  <span className="w-5" />
                )}
                <button
                  type="button"
                  disabled={disabled}
                  draggable={!disabled}
                  onDragStart={(e) => e.dataTransfer.setData('text/x-report-path', p.path)}
                  className="min-w-0 flex-1 truncate rounded px-1 py-0.5 text-start text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => onAdd(p.path, p.field.label, p.field.type)}
                >
                  {resolveText(p.field.label, locale)}{' '}
                  <span className="text-xs text-muted-foreground">
                    {t(`cp.studio.types.${p.field.type}`)}
                  </span>
                  <span className="sr-only">
                    {' '}
                    {t('cp.studio.report.addAsColumn', { path: p.path })}
                  </span>
                </button>
              </div>
              {isLookup && expanded ? level(`${p.path}.`, depth + 1) : null}
            </li>
          );
        })}
    </ul>
  );
  return level('', 0);
}

function ReportEditor({
  api,
  instanceId,
  ops,
}: {
  api: EditorApi<Report>;
  instanceId: string;
  ops: DesignerProps['ops'];
}) {
  const { t, locale } = useI18n();
  const { value: raw, set: rawSet, live, canEdit, advanced } = api;
  const r = raw;
  const set = (next: Report) => rawSet(normalizeReport(next));
  const disabled = !canEdit;
  const entity = 'entity' in r.source ? r.source.entity : null;
  const allPaths = useMemo(
    () => (entity ? fieldPaths(live.entities, entity, 2) : []),
    [live, entity],
  );
  const typeOf = (path: string) => allPaths.find((p) => p.path === path)?.field.type ?? 'text';
  const columns = r.columns;
  const params = r.params ?? [];
  const filters = r.filters ?? [];
  const addColumn = (path: string, label: I18n, type: string) =>
    set({
      ...r,
      columns: [
        ...columns,
        {
          key: colKey(
            path,
            columns.map((c) => c.key),
          ),
          expr: path,
          label,
          ...(type === 'money'
            ? { format: 'money' as const }
            : type === 'date'
              ? { format: 'date' as const }
              : NUMERIC.has(type)
                ? { format: 'number' as const }
                : {}),
        },
      ],
    });
  if (!entity) return <p className="text-sm">{t('cp.studio.report.sqlView')}</p>;
  return (
    <>
      <div className="grid gap-4 md:grid-cols-2">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={r.label}
          onChange={(label) => set({ ...r, label })}
          disabled={disabled}
        />
        <div className="flex flex-col gap-3">
          <Prop label={t('cp.studio.report.category')}>
            {(id) => (
              <Input
                id={id}
                className="font-mono"
                disabled={disabled}
                value={r.category}
                onChange={(e) => set({ ...r, category: e.target.value.trim() })}
              />
            )}
          </Prop>
          <p className="text-sm">
            <span className="text-muted-foreground">{t('cp.studio.report.source')}: </span>
            <span className="font-mono">{entity}</span>
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">{t('cp.studio.report.access')}: </span>
            <code className="font-mono">report.{r.key}</code>
          </p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-labelledby="rep-tree" className="flex flex-col gap-2">
          <h3 id="rep-tree" className="text-sm font-semibold">
            {t('cp.studio.report.fields')}
          </h3>
          <div className="max-h-[28rem] overflow-y-auto">
            <RelationTree live={live} entity={entity} onAdd={addColumn} disabled={disabled} />
          </div>
          <p className="text-xs text-muted-foreground">{t('cp.studio.report.treeHint')}</p>
        </aside>
        <div
          className="flex min-w-0 flex-col gap-4"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            const path = e.dataTransfer.getData('text/x-report-path');
            const p = allPaths.find((x) => x.path === path);
            if (p && !disabled) addColumn(p.path, p.field.label, p.field.type);
          }}
        >
          <section aria-labelledby="rep-cols" className="flex flex-col gap-2">
            <h3 id="rep-cols" className="text-sm font-semibold">
              {t('cp.studio.report.columns')}
            </h3>
            <ReorderList
              items={columns}
              label={t('cp.studio.report.columns')}
              itemName={(c) => resolveText(c.label, locale)}
              disabled={disabled}
              onChange={(next) => set({ ...r, columns: next })}
              render={(c, i) => {
                const path = pathOf(c);
                const agg = aggOf(c);
                const type = path === '*' ? 'int' : typeOf(path);
                const name = resolveText(c.label, locale);
                const upd = (patch: Partial<Column>) =>
                  set({ ...r, columns: columns.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                return (
                  <div className="grid grid-cols-2 items-center gap-1.5 text-sm">
                    <Input
                      aria-label={t('cp.studio.report.labelEnOf', { name: path })}
                      disabled={disabled}
                      value={c.label.en}
                      onChange={(e) => upd({ label: { ...c.label, en: e.target.value } })}
                    />
                    <Input
                      aria-label={t('cp.studio.report.labelBnOf', { name: path })}
                      lang="bn"
                      disabled={disabled}
                      value={c.label.bn ?? ''}
                      onChange={(e) =>
                        upd({
                          label: e.target.value
                            ? { ...c.label, bn: e.target.value }
                            : { en: c.label.en },
                        })
                      }
                    />
                    <div className="col-span-2 flex gap-1.5">
                      <NativeSelect
                        aria-label={t('cp.studio.report.aggregateOf', { name })}
                        disabled={disabled}
                        value={agg ?? ''}
                        onChange={(e) =>
                          upd({
                            expr: e.target.value
                              ? `${e.target.value}(${path})`
                              : path === '*'
                                ? 'id'
                                : path,
                          })
                        }
                      >
                        <option value="">{t('cp.studio.report.noAggregate')}</option>
                        {AGGS.filter(
                          (a) => a === 'count' || a === 'min' || a === 'max' || NUMERIC.has(type),
                        ).map((a) => (
                          <option key={a} value={a}>
                            {t(`cp.studio.agg.${a}`)}
                          </option>
                        ))}
                      </NativeSelect>
                      <NativeSelect
                        aria-label={t('cp.studio.report.formatOf', { name })}
                        disabled={disabled}
                        value={c.format ?? ''}
                        onChange={(e) => {
                          const rest = omit(c, 'format');
                          set({
                            ...r,
                            columns: columns.map((x, j) =>
                              j === i
                                ? e.target.value
                                  ? { ...rest, format: e.target.value as Column['format'] }
                                  : rest
                                : x,
                            ),
                          });
                        }}
                      >
                        <option value="">{t('cp.studio.report.autoFormat')}</option>
                        {FORMATS.map((f) => (
                          <option key={f} value={f}>
                            {t(`cp.studio.report.formats.${f}`)}
                          </option>
                        ))}
                      </NativeSelect>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={disabled || columns.length <= 1}
                        aria-label={t('cp.studio.view.removeColumn', { name })}
                        onClick={() => set({ ...r, columns: columns.filter((_, j) => j !== i) })}
                      >
                        <TrashIcon aria-hidden className="size-4" />
                      </Button>
                    </div>
                  </div>
                );
              }}
            />
            <div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() =>
                  set({
                    ...r,
                    columns: [
                      ...columns,
                      {
                        key: colKey(
                          'count',
                          columns.map((c) => c.key),
                        ),
                        expr: 'count(*)',
                        label: { en: 'Count', bn: 'সংখ্যা' },
                        format: 'number',
                      },
                    ],
                  })
                }
              >
                <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.report.addCount')}
              </Button>
            </div>
            {r.groupBy && r.groupBy.length ? (
              <p className="text-xs text-muted-foreground">
                {t('cp.studio.report.groupedBy', { fields: r.groupBy.join(', ') })}
              </p>
            ) : null}
          </section>

          <section aria-labelledby="rep-params" className="flex flex-col gap-2">
            <h3 id="rep-params" className="text-sm font-semibold">
              {t('cp.studio.report.filters')}
            </h3>
            {filters.map((f, i) => {
              const upd = (patch: Partial<typeof f>) =>
                set({ ...r, filters: filters.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
              return (
                <div
                  key={i}
                  className="grid grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)_auto_auto] items-center gap-1.5 text-sm"
                >
                  <NativeSelect
                    aria-label={t('cp.studio.report.filterField', { n: i + 1 })}
                    disabled={disabled}
                    value={f.field}
                    onChange={(e) => upd({ field: e.target.value })}
                  >
                    {allPaths.map((p) => (
                      <option key={p.path} value={p.path}>
                        {p.path}
                      </option>
                    ))}
                  </NativeSelect>
                  <NativeSelect
                    aria-label={t('cp.studio.report.filterOp', { n: i + 1 })}
                    disabled={disabled}
                    value={f.op}
                    onChange={(e) => upd({ op: e.target.value as typeof f.op })}
                  >
                    {REPORT_FILTER_OPS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </NativeSelect>
                  <span className="truncate text-xs text-muted-foreground">
                    {f.param
                      ? t('cp.studio.report.fromParam', { name: f.param })
                      : t('cp.studio.report.fixed')}
                  </span>
                  <label className="flex items-center gap-1 text-xs">
                    <Checkbox
                      disabled={disabled || !f.param}
                      checked={f.required === true}
                      onCheckedChange={(c) => upd({ required: c === true })}
                    />
                    {t('cp.studio.report.required')}
                  </label>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    disabled={disabled}
                    aria-label={t('cp.studio.report.removeFilter', { n: i + 1 })}
                    onClick={() =>
                      set({
                        ...r,
                        filters: filters.filter((_, j) => j !== i),
                        params: params.filter(
                          (p) =>
                            p.key !== f.param ||
                            filters.some((x, j) => j !== i && x.param === p.key),
                        ),
                      })
                    }
                  >
                    <TrashIcon aria-hidden className="size-4" />
                  </Button>
                </div>
              );
            })}
            <div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled || !allPaths.length}
                onClick={() => {
                  const p =
                    allPaths.find((x) => ['date', 'datetime'].includes(x.field.type)) ??
                    allPaths[0]!;
                  const key = colKey(
                    p.path,
                    params.map((x) => x.key),
                  );
                  const isDate = p.field.type === 'date' || p.field.type === 'datetime';
                  set({
                    ...r,
                    params: [
                      ...params,
                      {
                        key,
                        type: isDate ? 'date' : p.field.type === 'lookup' ? 'text' : p.field.type,
                        label: p.field.label,
                      },
                    ],
                    filters: [...filters, { field: p.path, op: isDate ? 'gte' : 'eq', param: key }],
                  });
                }}
              >
                <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.report.addFilter')}
              </Button>
            </div>
          </section>

          <section aria-labelledby="rep-chart" className="grid gap-3 md:grid-cols-3">
            <h3 id="rep-chart" className="text-sm font-semibold md:col-span-3">
              {t('cp.studio.report.chartAndOrder')}
            </h3>
            <Prop label={t('cp.studio.report.orderBy')}>
              {(id) => (
                <NativeSelect
                  id={id}
                  disabled={disabled}
                  value={r.orderBy?.[0] ? `${r.orderBy[0].expr}|${r.orderBy[0].dir}` : ''}
                  onChange={(e) => {
                    const [expr, dir] = e.target.value.split('|');
                    set({ ...r, orderBy: expr ? [{ expr, dir: dir as 'asc' | 'desc' }] : [] });
                  }}
                >
                  <option value="">{t('cp.studio.kit.none')}</option>
                  {columns.flatMap((c) =>
                    (['asc', 'desc'] as const).map((d) => (
                      <option key={`${c.expr}|${d}`} value={`${c.expr}|${d}`}>
                        {resolveText(c.label, locale)} ·{' '}
                        {t(d === 'asc' ? 'cp.studio.asc' : 'cp.studio.desc')}
                      </option>
                    )),
                  )}
                </NativeSelect>
              )}
            </Prop>
            <Prop label={t('cp.studio.report.chart')}>
              {(id) => (
                <NativeSelect
                  id={id}
                  disabled={disabled || columns.length < 2}
                  value={r.chart?.type ?? ''}
                  onChange={(e) => {
                    const rest = omit(r, 'chart');
                    const y = columns.filter((c) => aggOf(c)).map((c) => c.key);
                    set(
                      e.target.value
                        ? {
                            ...rest,
                            chart: {
                              type: e.target.value as 'bar',
                              x: columns[0]!.key,
                              y: y.length ? y.slice(0, 6) : [columns[1]!.key],
                            },
                          }
                        : rest,
                    );
                  }}
                >
                  <option value="">{t('cp.studio.report.noChart')}</option>
                  <option value="bar">{t('cp.studio.report.charts.bar')}</option>
                  <option value="line">{t('cp.studio.report.charts.line')}</option>
                  <option value="pie">{t('cp.studio.report.charts.pie')}</option>
                </NativeSelect>
              )}
            </Prop>
            {r.chart ? (
              <Prop label={t('cp.studio.report.chartX')}>
                {(id) => (
                  <NativeSelect
                    id={id}
                    disabled={disabled}
                    value={r.chart!.x}
                    onChange={(e) => set({ ...r, chart: { ...r.chart!, x: e.target.value } })}
                  >
                    {columns.map((c) => (
                      <option key={c.key} value={c.key}>
                        {resolveText(c.label, locale)}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Prop>
            ) : null}
          </section>
        </div>
      </div>
      <ReportPreview report={r} instanceId={instanceId} ops={ops} advanced={advanced} />
    </>
  );
}

function ReportPreview({
  report,
  instanceId,
  ops,
  advanced,
}: {
  report: Report;
  instanceId: string;
  ops: DesignerProps['ops'];
  advanced: boolean;
}) {
  const { t, locale: uiLocale } = useI18n();
  const preview = useReportPreview(instanceId);
  const [locale, setLocale] = useState<'en' | 'bn'>(uiLocale);
  const [values, setValues] = useState<Record<string, string>>({});
  const run = () =>
    preview.mutate({
      report: report,
      params: Object.fromEntries(Object.entries(values).filter(([, v]) => v !== '')),
      operations: putObject(ops, 'report', report),
    });
  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        runRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const out = preview.data;
  const digits = locale === 'bn' ? 'beng' : 'latn';
  const show = (v: unknown, format: string | null) => {
    if (v === null || v === undefined || v === '') return '—';
    if (format === 'money') return formatMoney(asText(v), { locale, digits });
    if (format === 'number' || format === 'percent' || typeof v === 'number')
      return formatNumber(asText(v), { locale, digits }) + (format === 'percent' ? '%' : '');
    return asText(v);
  };
  return (
    <section aria-labelledby="rep-preview" className="flex flex-col gap-2 border-t pt-3">
      <div className="flex flex-wrap items-end gap-2">
        <h3 id="rep-preview" className="me-auto text-sm font-semibold">
          {t('cp.studio.report.preview')}
        </h3>
        {(report.params ?? []).map((p) => (
          <label key={p.key} className="flex flex-col text-xs">
            {resolveText(p.label, uiLocale)}
            <Input
              className="w-40"
              type={p.type === 'date' ? 'date' : 'text'}
              value={values[p.key] ?? ''}
              onChange={(e) => setValues({ ...values, [p.key]: e.target.value })}
            />
          </label>
        ))}
        <label className="flex flex-col text-xs">
          {t('cp.studio.form.language')}
          <NativeSelect
            aria-label={t('cp.studio.form.language')}
            className="w-28"
            value={locale}
            onChange={(e) => setLocale(e.target.value as 'en' | 'bn')}
          >
            <option value="en">English</option>
            <option value="bn">বাংলা</option>
          </NativeSelect>
        </label>
        <Button
          type="button"
          size="sm"
          onClick={run}
          disabled={preview.isPending}
          aria-keyshortcuts="Control+Enter"
        >
          {preview.isPending ? t('cp.studio.report.running') : t('cp.studio.report.run')}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {t('cp.studio.kit.sample')} · {t('cp.studio.report.allAccess')}
      </p>
      {out?.errors.length ? (
        <ul className="text-sm text-danger" role="alert">
          {out.errors.map((e, i) => (
            <li key={i}>
              {e.path}: {e.message}
            </li>
          ))}
        </ul>
      ) : null}
      {out && !out.errors.length ? (
        <>
          <div
            className="relative overflow-x-auto rounded-card border"
            data-testid="report-preview"
          >
            <Table>
              <TableHeader>
                <TableRow>
                  {out.columns.map((c) => (
                    <TableHead key={c.key} scope="col">
                      {resolveText(c.label, locale)}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {out.rows.map((row, i) => (
                  <TableRow key={i}>
                    {out.columns.map((c) => (
                      <TableCell key={c.key}>{show(row[c.key], c.format)}</TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
              {Object.keys(out.totals).length ? (
                <TableBody>
                  <TableRow>
                    {out.columns.map((c, i) => (
                      <TableCell key={c.key} className="font-semibold">
                        {out.totals[c.key] !== undefined
                          ? show(out.totals[c.key], c.format)
                          : i === 0
                            ? t('cp.studio.report.total')
                            : ''}
                      </TableCell>
                    ))}
                  </TableRow>
                </TableBody>
              ) : null}
            </Table>
          </div>
          {out.truncated ? (
            <p className="text-xs text-muted-foreground">{t('cp.studio.report.truncated')}</p>
          ) : null}
          {report.chart && out.rows.length ? (
            <Chart
              type={report.chart.type}
              categories={out.rows.map((row) => asText(row[report.chart!.x]))}
              series={report.chart.y.map((k) => ({
                key: k,
                label: resolveText(
                  out.columns.find((c) => c.key === k)?.label ?? { en: k },
                  locale,
                ),
              }))}
              rows={out.rows}
              format={(v, k) =>
                show(String(v), out.columns.find((c) => c.key === k)?.format ?? null)
              }
              labels={{
                showTable: t('chart.showTable'),
                showChart: t('chart.showChart'),
                title: resolveText(report.label, locale),
                empty: t('cp.studio.kit.nothing'),
              }}
            />
          ) : null}
          {advanced && out.sql ? (
            <details>
              <summary className="cursor-pointer text-sm">{t('cp.studio.report.sql')}</summary>
              <pre
                // A scrollable region must be reachable by keyboard (axe scrollable-region-focusable).
                // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
                tabIndex={0}
                className="relative overflow-x-auto rounded-card border p-2 text-xs"
              >
                {out.sql}
              </pre>
            </details>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
