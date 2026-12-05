'use client';
// Studio · Dashboards (docs/04 §3.1 (11), P3-11): a 12-column grid of widgets (KPI, chart, list,
// table) whose data comes from reports; refresh and date range; access is `dashboard.<key>` and
// each widget also needs its report's `report.<key>`. Saves `putDashboard`.
import { type DashboardInput, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, TrashIcon } from '@nexus/icons';
import { Button, Input, NativeSelect } from '@nexus/ui';

import { I18nInputs, Prop, ReorderList } from './kit';
import { type DesignerProps, ObjectDesigner } from './ObjectDesigner';

type Dashboard = DashboardInput & { key: string };
type Widget = Dashboard['widgets'][number];
const RANGES = [
  'today',
  'this_week',
  'this_month',
  'this_quarter',
  'this_year',
  'last_30_days',
] as const;
const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function DashboardEditor(props: DesignerProps) {
  const { t, locale } = useI18n();
  return (
    <ObjectDesigner<Dashboard>
      kind="dashboard"
      props={props}
      title={t('cp.studio.dash.title')}
      newLabel={t('cp.studio.dash.new')}
      pickHint={t('cp.studio.dash.pickHint')}
      meta={(d) => t('cp.studio.dash.widgetsN', { n: d.widgets.length })}
      build={({ key, label }, live) => {
        const report = live.reports[0];
        return {
          key,
          label,
          widgets: [
            {
              key: 'main',
              type: 'table',
              title: report?.label ?? label,
              report: report?.key ?? 'missing.report',
              layout: { x: 0, y: 0, w: 12, h: 4 },
            },
          ],
        };
      }}
      editor={({ value: d, set, live, canEdit }) => {
        const disabled = !canEdit;
        const setW = (i: number, patch: Partial<Widget>) =>
          set({ ...d, widgets: d.widgets.map((w, j) => (j === i ? { ...w, ...patch } : w)) });
        const num = (v: string, min: number, max: number) =>
          Math.max(min, Math.min(max, Math.round(Number(v) || min)));
        return (
          <>
            <div className="grid gap-4 md:grid-cols-2">
              <I18nInputs
                label={t('cp.studio.kit.label')}
                value={d.label}
                onChange={(label) => set({ ...d, label })}
                disabled={disabled}
              />
              <div className="flex flex-col gap-3">
                <Prop label={t('cp.studio.dash.range')}>
                  {(id) => (
                    <NativeSelect
                      id={id}
                      disabled={disabled}
                      value={d.dateRange ?? 'this_month'}
                      onChange={(e) =>
                        set({ ...d, dateRange: e.target.value as Dashboard['dateRange'] })
                      }
                    >
                      {RANGES.map((r) => (
                        <option key={r} value={r}>
                          {t(`cp.studio.dash.ranges.${camel(r)}` as 'cp.studio.dash.ranges.today')}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Prop>
                <Prop label={t('cp.studio.dash.refresh')} hint={t('cp.studio.dash.refreshHint')}>
                  {(id) => (
                    <Input
                      id={id}
                      inputMode="numeric"
                      disabled={disabled}
                      value={d.refreshSeconds ?? 0}
                      onChange={(e) => set({ ...d, refreshSeconds: num(e.target.value, 0, 86400) })}
                    />
                  )}
                </Prop>
                <p className="text-sm">
                  <span className="text-muted-foreground">{t('cp.studio.report.access')}: </span>
                  <code className="font-mono">dashboard.{d.key}</code>
                </p>
              </div>
            </div>
            <section aria-labelledby="dash-widgets" className="flex flex-col gap-2">
              <h3 id="dash-widgets" className="text-sm font-semibold">
                {t('cp.studio.dash.widgets')}
              </h3>
              <ReorderList
                items={d.widgets}
                label={t('cp.studio.dash.widgets')}
                itemName={(w) => resolveText(w.title, locale)}
                disabled={disabled}
                onChange={(widgets) => set({ ...d, widgets })}
                render={(w, i) => {
                  const report = live.reports.find((r) => r.key === w.report);
                  const name = resolveText(w.title, locale);
                  return (
                    <div className="grid gap-2 text-sm md:grid-cols-[minmax(0,1.4fr)_8rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]">
                      <Input
                        aria-label={t('cp.studio.dash.titleOf', { n: i + 1 })}
                        disabled={disabled}
                        value={w.title.en}
                        onChange={(e) => setW(i, { title: { ...w.title, en: e.target.value } })}
                      />
                      <NativeSelect
                        aria-label={t('cp.studio.dash.typeOf', { name })}
                        disabled={disabled}
                        value={w.type}
                        onChange={(e) => setW(i, { type: e.target.value as Widget['type'] })}
                      >
                        {(['kpi', 'chart', 'list', 'table'] as const).map((x) => (
                          <option key={x} value={x}>
                            {t(`cp.studio.dash.types.${x}`)}
                          </option>
                        ))}
                      </NativeSelect>
                      <NativeSelect
                        aria-label={t('cp.studio.dash.reportOf', { name })}
                        disabled={disabled}
                        value={w.report}
                        onChange={(e) => setW(i, { report: e.target.value })}
                      >
                        {!report ? <option value={w.report}>{w.report}</option> : null}
                        {live.reports.map((r) => (
                          <option key={r.key} value={r.key}>
                            {resolveText(r.label, locale)}
                          </option>
                        ))}
                      </NativeSelect>
                      {w.type === 'kpi' ? (
                        <NativeSelect
                          aria-label={t('cp.studio.dash.valueOf', { name })}
                          disabled={disabled}
                          value={w.value ?? ''}
                          onChange={(e) => setW(i, { value: e.target.value })}
                        >
                          <option value="">{t('form.select')}</option>
                          {(report?.columns ?? []).map((c) => (
                            <option key={c.key} value={c.key}>
                              {resolveText(c.label, locale)}
                            </option>
                          ))}
                        </NativeSelect>
                      ) : (
                        <span />
                      )}
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        disabled={disabled || d.widgets.length <= 1}
                        aria-label={t('cp.studio.dash.remove', { name })}
                        onClick={() => set({ ...d, widgets: d.widgets.filter((_, j) => j !== i) })}
                      >
                        <TrashIcon aria-hidden className="size-4" />
                      </Button>
                      <div className="flex flex-wrap gap-2 md:col-span-5">
                        {(['x', 'y', 'w', 'h'] as const).map((k) => (
                          <label key={k} className="flex items-center gap-1 text-xs">
                            {t(`cp.studio.dash.layout.${k}`)}
                            <Input
                              className="w-16"
                              inputMode="numeric"
                              disabled={disabled}
                              value={w.layout[k]}
                              onChange={(e) =>
                                setW(i, {
                                  layout: {
                                    ...w.layout,
                                    [k]: num(
                                      e.target.value,
                                      k === 'w' || k === 'h' ? 1 : 0,
                                      k === 'x' ? 11 : k === 'w' ? 12 : k === 'h' ? 12 : 100,
                                    ),
                                  },
                                })
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                }}
              />
              <div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={disabled || !live.reports.length || d.widgets.length >= 40}
                  onClick={() => {
                    const y = Math.max(0, ...d.widgets.map((w) => w.layout.y + w.layout.h));
                    const taken = d.widgets.map((w) => w.key);
                    let n = d.widgets.length + 1;
                    while (taken.includes(`widget_${n}`)) n++;
                    set({
                      ...d,
                      widgets: [
                        ...d.widgets,
                        {
                          key: `widget_${n}`,
                          type: 'chart',
                          title: live.reports[0]!.label,
                          report: live.reports[0]!.key,
                          layout: { x: 0, y, w: 6, h: 3 },
                        },
                      ],
                    });
                  }}
                >
                  <PlusIcon aria-hidden className="size-4" /> {t('cp.studio.dash.add')}
                </Button>
              </div>
            </section>
          </>
        );
      }}
      side={({ value: d }) => (
        <section aria-labelledby="dash-grid" className="flex flex-col gap-2">
          <h3 id="dash-grid" className="text-sm font-semibold">
            {t('cp.studio.dash.layoutPreview')}
          </h3>
          <div
            className="grid gap-1 rounded-card border p-2"
            style={{ gridTemplateColumns: 'repeat(12, minmax(0, 1fr))', gridAutoRows: '1.25rem' }}
            aria-hidden
          >
            {d.widgets.map((w) => (
              <div
                key={w.key}
                className="truncate rounded bg-muted px-1 text-[10px]"
                style={{
                  gridColumn: `${w.layout.x + 1} / span ${w.layout.w}`,
                  gridRow: `${w.layout.y + 1} / span ${w.layout.h}`,
                }}
              >
                {resolveText(w.title, locale)}
              </div>
            ))}
          </div>
        </section>
      )}
    />
  );
}
