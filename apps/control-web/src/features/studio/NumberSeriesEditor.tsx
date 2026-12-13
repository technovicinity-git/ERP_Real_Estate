'use client';
// Studio · Number series (docs/04 §3.1 (8), 03 §10, P3-11): the default prefix, format and reset
// of each numbered document type, with a format builder (token buttons) and a preview of the next
// numbers made by the runtime's own `renderNumber` / `validateFormat`. Per-company series stay
// in the client's settings; this sets what new series start from (`putNumberSeries`).
import { RESET_POLICY_VALUES } from '@nexus/core-metadata';
import {
  FORMAT_TOKENS,
  renderNumber,
  type ResetPolicy,
  validateFormat,
} from '@nexus/core-numbering/format';
import { useI18n } from '@nexus/i18n/react';
import { Button, Input, NativeSelect } from '@nexus/ui';
import { useId } from 'react';

import { I18nInputs, Prop } from './kit';
import { type DesignerProps, ObjectDesigner } from './ObjectDesigner';
import type { I18n } from './ops';

interface Series {
  key: string;
  label: I18n;
  prefix: string;
  defaultFormat: string;
  defaultReset: ResetPolicy;
}

const SAMPLE_DATES = ['2026-12-05', '2027-01-03', '2027-07-15'];

export function NumberSeriesEditor(props: DesignerProps) {
  const { t } = useI18n();
  return (
    <ObjectDesigner<Series>
      kind="numbering"
      props={props}
      title={t('cp.studio.num.title')}
      newLabel={t('cp.studio.num.new')}
      pickHint={t('cp.studio.num.pickHint')}
      meta={(s) => s.prefix}
      build={({ key, label }) => ({
        key,
        label,
        prefix:
          (key.split('.')[1] ?? 'DOC')
            .replace(/[^a-z0-9]/gi, '')
            .slice(0, 6)
            .toUpperCase() || 'DOC',
        defaultFormat: '{PREFIX}-{YYYY}-{#####}',
        defaultReset: 'yearly',
      })}
      editor={({ value: s, set, canEdit }) => <SeriesForm s={s} set={set} disabled={!canEdit} />}
    />
  );
}

function SeriesForm({
  s,
  set,
  disabled,
}: {
  s: Series;
  set: (s: Series) => void;
  disabled: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const errors = validateFormat(s.defaultFormat, {
    resetPolicy: s.defaultReset,
    branchSpecific: false,
  });
  const insert = (token: string) => set({ ...s, defaultFormat: `${s.defaultFormat}${token}` });
  const preview = (date: string, value: number) => {
    const [y, m, d] = date.split('-').map(Number);
    try {
      return renderNumber(s.defaultFormat, {
        prefix: s.prefix,
        companyCode: 'ACME',
        branchCode: 'DHK',
        projectCode: 'GV',
        fiscalYearStart: 7,
        fiscalYearLabel: 'long',
        date: { year: y!, month: m!, day: d! },
        value,
      });
    } catch {
      return '—';
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2">
        <I18nInputs
          label={t('cp.studio.kit.label')}
          value={s.label}
          onChange={(label) => set({ ...s, label })}
          disabled={disabled}
        />
        <div className="flex flex-col gap-3">
          <Prop label={t('cp.studio.num.prefix')} hint={t('cp.studio.num.prefixHint')}>
            {(pid) => (
              <Input
                id={pid}
                className="font-mono"
                disabled={disabled}
                value={s.prefix}
                onChange={(e) =>
                  set({
                    ...s,
                    prefix: e.target.value
                      .toUpperCase()
                      .replace(/[^A-Z0-9]/g, '')
                      .slice(0, 10),
                  })
                }
              />
            )}
          </Prop>
          <Prop label={t('cp.studio.num.reset')}>
            {(pid) => (
              <NativeSelect
                id={pid}
                disabled={disabled}
                value={s.defaultReset}
                onChange={(e) => set({ ...s, defaultReset: e.target.value as ResetPolicy })}
              >
                {RESET_POLICY_VALUES.map((r) => (
                  <option key={r} value={r}>
                    {t(`cp.studio.num.resets.${r === 'fiscal_yearly' ? 'fiscalYearly' : r}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Prop>
        </div>
      </div>
      <Prop label={t('cp.studio.num.format')} hint={t('cp.studio.num.formatHint')}>
        {(pid) => (
          <Input
            id={pid}
            className="font-mono"
            disabled={disabled}
            aria-invalid={errors.length ? true : undefined}
            aria-describedby={`${id}-err`}
            value={s.defaultFormat}
            onChange={(e) => set({ ...s, defaultFormat: e.target.value })}
          />
        )}
      </Prop>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('cp.studio.num.tokens')}>
        {[...FORMAT_TOKENS.map((x) => `{${x}}`), '{#####}', '-', '/'].map((tok) => (
          <Button
            key={tok}
            type="button"
            size="sm"
            variant="outline"
            className="font-mono"
            disabled={disabled}
            onClick={() => insert(tok)}
          >
            {tok}
          </Button>
        ))}
      </div>
      <div id={`${id}-err`} aria-live="polite">
        {errors.length ? (
          <ul className="list-disc ps-5 text-sm text-danger">
            {errors.map((e, i) => (
              <li key={i}>
                {t(
                  `cp.studio.num.errors.${e.code.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())}` as 'cp.studio.num.errors.empty',
                )}
              </li>
            ))}
          </ul>
        ) : (
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t('cp.studio.num.preview')}</span>
            <ul className="font-mono">
              {SAMPLE_DATES.map((d, i) => (
                <li key={d}>
                  {d}: {preview(d, i + 1)}
                </li>
              ))}
            </ul>
            <span className="text-xs text-muted-foreground">{t('cp.studio.num.previewHint')}</span>
          </div>
        )}
      </div>
    </div>
  );
}
