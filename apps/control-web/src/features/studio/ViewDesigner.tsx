'use client';
// Studio · List/View designer (docs/04 §3.1 (5), 03 §7, P3-10): view type (table, kanban,
// calendar, tree), columns (reorder by keyboard or drag, width, totals), quick filters, sort,
// grouping, the lane/date/parent field, page size and the `view.<key>` permission; a preview of
// the columns on sample records. Saves a `putView` operation.
import {
  resolveText,
  sampleRecords,
  VIEW_TYPES,
  type ViewDefinitionInput,
} from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import {
  Button,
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
import { useMemo } from 'react';

import { I18nInputs, Prop, ReorderList } from './kit';
import { type DesignerProps, fieldOptions, ObjectDesigner } from './ObjectDesigner';
import { asText, omit } from './ops';

type View = ViewDefinitionInput & { key: string };
const NUMERIC = new Set(['int', 'decimal', 'money', 'percent']);

export function ViewDesigner(props: DesignerProps) {
  const { t, locale } = useI18n();
  return (
    <ObjectDesigner<View>
      kind="view"
      props={props}
      title={t('cp.studio.view.title')}
      newLabel={t('cp.studio.view.new')}
      pickHint={t('cp.studio.view.pickHint')}
      meta={(v) =>
        `${v.entity} · ${t(`cp.studio.view.types.${v.type === 'grid-map' ? 'gridMap' : v.type}`)}`
      }
      needsEntity
      build={({ key, label, entity }, live) => {
        const e = live.entities.find((x) => x.key === entity)!;
        return {
          key,
          entity,
          label,
          type: 'table',
          columns: [e.titleField, ...e.fields.map((f) => f.key).filter((k) => k !== e.titleField)]
            .slice(0, 5)
            .map((field) => ({ field })),
        };
      }}
      editor={({ value: v, set, live, canEdit }) => {
        const fields = fieldOptions(live, v.entity, locale);
        const label = (k: string) => fields.find((f) => f.value === k)?.label ?? k;
        const unused = fields.filter((f) => !v.columns.some((c) => c.field === f.value));
        const disabled = !canEdit;
        const optional = <K extends keyof View>(k: K, val: View[K] | undefined) =>
          set((prev) => {
            const next = { ...prev };
            if (val === undefined || val === '') delete next[k];
            else next[k] = val;
            return next;
          });
        return (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <I18nInputs
                label={t('cp.studio.kit.label')}
                value={v.label}
                required={false}
                onChange={(l) => optional('label', l.en ? l : undefined)}
                disabled={disabled}
              />
              <div className="flex flex-col gap-3">
                <Prop label={t('cp.studio.view.type')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      disabled={disabled}
                      value={v.type}
                      onChange={(e) => set({ ...v, type: e.target.value as View['type'] })}
                    >
                      {VIEW_TYPES.map((x) => (
                        <option key={x} value={x}>
                          {t(`cp.studio.view.types.${x === 'grid-map' ? 'gridMap' : x}`)}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Prop>
                {v.type === 'kanban' ? (
                  <FieldPick
                    label={t('cp.studio.view.kanbanField')}
                    value={v.kanbanField}
                    options={fields.filter((f) => f.type === 'select')}
                    onChange={(x) => optional('kanbanField', x)}
                    disabled={disabled}
                  />
                ) : null}
                {v.type === 'calendar' ? (
                  <FieldPick
                    label={t('cp.studio.view.dateField')}
                    value={v.dateField}
                    options={fields.filter((f) => f.type === 'date' || f.type === 'datetime')}
                    onChange={(x) => optional('dateField', x)}
                    disabled={disabled}
                  />
                ) : null}
                {v.type === 'tree' ? (
                  <FieldPick
                    label={t('cp.studio.view.parentField')}
                    value={v.parentField}
                    options={fields.filter((f) => f.type === 'lookup')}
                    onChange={(x) => optional('parentField', x)}
                    disabled={disabled}
                  />
                ) : null}
              </div>
            </div>

            <section className="flex flex-col gap-2" aria-labelledby="view-cols">
              <div className="flex items-center justify-between gap-2">
                <h3 id="view-cols" className="text-sm font-semibold">
                  {t('cp.studio.view.columns')}
                </h3>
                <NativeSelect
                  aria-label={t('cp.studio.view.addColumn')}
                  className="w-56"
                  disabled={disabled || !unused.length}
                  value=""
                  onChange={(e) =>
                    e.target.value &&
                    set({ ...v, columns: [...v.columns, { field: e.target.value }] })
                  }
                >
                  <option value="">{t('cp.studio.view.addColumn')}</option>
                  {unused.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <ReorderList
                items={v.columns}
                label={t('cp.studio.view.columns')}
                itemName={(c) => label(c.field)}
                disabled={disabled}
                onChange={(columns) => set({ ...v, columns })}
                render={(c, i) => {
                  const type = fields.find((f) => f.value === c.field)?.type ?? 'text';
                  return (
                    <div className="grid grid-cols-[minmax(0,1fr)_6rem_7rem_auto] items-center gap-2 text-sm">
                      <span className="truncate">{label(c.field)}</span>
                      <Input
                        aria-label={t('cp.studio.view.widthOf', { name: label(c.field) })}
                        inputMode="numeric"
                        placeholder={t('cp.studio.view.auto')}
                        disabled={disabled}
                        value={c.width ?? ''}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          const columns = v.columns.map((x, j) => {
                            if (j !== i) return x;
                            const rest = omit(x, 'width');
                            return e.target.value && n >= 40
                              ? { ...rest, width: Math.min(800, n) }
                              : rest;
                          });
                          set({ ...v, columns });
                        }}
                      />
                      <NativeSelect
                        aria-label={t('cp.studio.view.totalOf', { name: label(c.field) })}
                        disabled={disabled || !NUMERIC.has(type)}
                        value={c.aggregate ?? ''}
                        onChange={(e) => {
                          const columns = v.columns.map((x, j) => {
                            if (j !== i) return x;
                            const rest = omit(x, 'aggregate');
                            return e.target.value
                              ? { ...rest, aggregate: e.target.value as 'sum' }
                              : rest;
                          });
                          set({ ...v, columns });
                        }}
                      >
                        <option value="">{t('cp.studio.view.noTotal')}</option>
                        <option value="sum">{t('cp.studio.agg.sum')}</option>
                        <option value="avg">{t('cp.studio.agg.avg')}</option>
                        <option value="count">{t('cp.studio.agg.count')}</option>
                      </NativeSelect>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={disabled || v.columns.length <= 1}
                        aria-label={t('cp.studio.view.removeColumn', { name: label(c.field) })}
                        onClick={() => set({ ...v, columns: v.columns.filter((_, j) => j !== i) })}
                      >
                        <TrashIcon aria-hidden className="size-4" />
                      </Button>
                    </div>
                  );
                }}
              />
            </section>

            <div className="grid gap-4 md:grid-cols-2">
              <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
                <legend className="mb-1 text-sm font-medium">
                  {t('cp.studio.view.quickFilters')}
                </legend>
                {fields
                  .filter((f) => ['select', 'lookup', 'date', 'boolean'].includes(f.type))
                  .map((f) => (
                    <label key={f.value} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={(v.quickFilters ?? []).includes(f.value)}
                        onCheckedChange={(c) => {
                          const q = v.quickFilters ?? [];
                          const next = c ? [...q, f.value] : q.filter((x) => x !== f.value);
                          if (next.length <= 10) set({ ...v, quickFilters: next });
                        }}
                      />
                      {f.label}
                    </label>
                  ))}
              </fieldset>
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('cp.studio.view.sort')}</span>
                  {(v.sort ?? []).map((s, i) => (
                    <div key={i} className="flex gap-2">
                      <NativeSelect
                        aria-label={t('cp.studio.view.sortField', { n: i + 1 })}
                        disabled={disabled}
                        value={s.field}
                        onChange={(e) =>
                          set({
                            ...v,
                            sort: (v.sort ?? []).map((x, j) =>
                              j === i ? { ...x, field: e.target.value } : x,
                            ),
                          })
                        }
                      >
                        {fields.map((f) => (
                          <option key={f.value} value={f.value}>
                            {f.label}
                          </option>
                        ))}
                      </NativeSelect>
                      <NativeSelect
                        aria-label={t('cp.studio.view.sortDir', { n: i + 1 })}
                        disabled={disabled}
                        className="w-32"
                        value={s.dir}
                        onChange={(e) =>
                          set({
                            ...v,
                            sort: (v.sort ?? []).map((x, j) =>
                              j === i ? { ...x, dir: e.target.value as 'asc' | 'desc' } : x,
                            ),
                          })
                        }
                      >
                        <option value="asc">{t('cp.studio.asc')}</option>
                        <option value="desc">{t('cp.studio.desc')}</option>
                      </NativeSelect>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={t('cp.studio.view.removeSort', { n: i + 1 })}
                        onClick={() =>
                          set({ ...v, sort: (v.sort ?? []).filter((_, j) => j !== i) })
                        }
                      >
                        <TrashIcon aria-hidden className="size-4" />
                      </Button>
                    </div>
                  ))}
                  <div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={disabled || (v.sort ?? []).length >= 5 || !fields.length}
                      onClick={() =>
                        set({
                          ...v,
                          sort: [...(v.sort ?? []), { field: fields[0]!.value, dir: 'asc' }],
                        })
                      }
                    >
                      <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.view.addSort')}
                    </Button>
                  </div>
                </div>
                <FieldPick
                  label={t('cp.studio.view.groupBy')}
                  value={v.groupBy}
                  options={fields}
                  onChange={(x) => optional('groupBy', x)}
                  disabled={disabled}
                />
                <Prop label={t('cp.studio.view.pageSize')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      disabled={disabled}
                      value={v.pageSize ?? 50}
                      onChange={(e) => set({ ...v, pageSize: Number(e.target.value) })}
                    >
                      {[10, 25, 50, 100, 200].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Prop>
                <Prop
                  label={t('cp.studio.kit.permission')}
                  hint={t('cp.studio.kit.permissionHint')}
                >
                  {(id) => (
                    <Input
                      id={id}
                      className="font-mono"
                      disabled={disabled}
                      placeholder={`view.${v.key}`}
                      value={v.permission ?? ''}
                      onChange={(e) => optional('permission', e.target.value.trim() || undefined)}
                    />
                  )}
                </Prop>
              </div>
            </div>
          </>
        );
      }}
      side={({ value: v, live }) => <ViewPreview view={v} live={live} />}
    />
  );
}

function FieldPick({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string | undefined;
  options: { value: string; label: string }[];
  onChange: (v: string | undefined) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  return (
    <Prop label={label}>
      {(id) => (
        <NativeSelect
          id={id}
          disabled={disabled}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value || undefined)}
        >
          <option value="">{t('cp.studio.kit.none')}</option>
          {options.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </NativeSelect>
      )}
    </Prop>
  );
}

function ViewPreview({ view, live }: { view: View; live: Parameters<typeof fieldOptions>[0] }) {
  const { t, locale } = useI18n();
  const entity = live.entities.find((e) => e.key === view.entity);
  const rows = useMemo(() => (entity ? sampleRecords(entity, 4) : []), [entity]);
  if (!entity) return null;
  const fieldOf = (k: string) => entity.fields.find((f) => f.key === k.replace(/^cf\./, ''));
  return (
    <section className="flex flex-col gap-2" aria-labelledby="view-preview">
      <h3 id="view-preview" className="text-sm font-semibold">
        {t('cp.studio.form.preview')}
      </h3>
      <p className="text-xs text-muted-foreground">{t('cp.studio.kit.sample')}</p>
      <div className="relative overflow-x-auto rounded-card border">
        <Table>
          <TableHeader>
            <TableRow>
              {view.columns.map((c) => (
                <TableHead key={c.field} scope="col">
                  {fieldOf(c.field) ? resolveText(fieldOf(c.field)!.label, locale) : c.field}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={i}>
                {view.columns.map((c) => {
                  const v = r[c.field.replace(/^cf\./, '')];
                  return (
                    <TableCell key={c.field} className="whitespace-nowrap">
                      {v === undefined || v === null
                        ? '—'
                        : typeof v === 'boolean'
                          ? v
                            ? t('form.yes')
                            : t('form.no')
                          : asText(v).slice(0, 24)}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}
