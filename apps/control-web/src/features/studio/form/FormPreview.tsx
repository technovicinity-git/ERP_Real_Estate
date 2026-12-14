'use client';
// Form preview (wireframe studio-form-designer.md, P3-09): the runtime's own renderer
// (`MetadataForm` from @nexus/ui) with the runtime's renderer texts (`formRendererLabels`), the
// effective entity of the draft and a SAMPLE record — so what Studio shows is what the client
// gets. Desktop / tablet / phone widths, create / edit / view, English / Bangla.
import {
  type EntityDefinition,
  type FormDefinition,
  type RuleContext,
  sampleRecords,
} from '@nexus/core-metadata';
import {
  createTranslator,
  formRendererLabels,
  loadMessages,
  type Locale,
  type Translate,
} from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { MetadataForm, type MetadataFormLabels, NativeSelect } from '@nexus/ui';
import { useEffect, useId, useMemo, useState } from 'react';

export const PREVIEW_CTX: RuleContext = { today: '2026-12-05' };

/** The preview body; also rendered by the parity test next to a plain runtime MetadataForm. */
export function PreviewForm({
  entity,
  form,
  childDefs,
  mode,
  locale,
  labels,
}: {
  entity: EntityDefinition;
  form: FormDefinition;
  childDefs?: Record<string, EntityDefinition>;
  mode: 'create' | 'edit' | 'view';
  locale: Locale;
  labels: MetadataFormLabels;
}) {
  // Keyed by the parent on entity and mode: a new sample record each time they change.
  const [record, setRecord] = useState<Record<string, unknown>>(() =>
    mode === 'create' ? {} : (sampleRecords(entity, 1)[0] ?? {}),
  );
  return (
    <MetadataForm
      entity={entity}
      form={form}
      {...(childDefs ? { children: childDefs } : {})}
      record={record}
      onChange={setRecord}
      mode={mode}
      ctx={PREVIEW_CTX}
      locale={locale}
      labels={labels}
    />
  );
}

const WIDTHS = { desktop: '100%', tablet: '768px', phone: '390px' } as const;

/** Renderer texts in the preview language (loaded on demand, like the runtime). */
function usePreviewLabels(locale: Locale): MetadataFormLabels | null {
  const { t, locale: uiLocale } = useI18n();
  const [other, setOther] = useState<Translate | null>(null);
  useEffect(() => {
    if (locale === uiLocale) return;
    let live = true;
    void loadMessages(locale).then((m) => {
      if (live) setOther(() => createTranslator(locale, m));
    });
    return () => {
      live = false;
    };
  }, [locale, uiLocale]);
  return useMemo(
    () => (locale === uiLocale ? formRendererLabels(t) : other ? formRendererLabels(other) : null),
    [locale, uiLocale, t, other],
  );
}

export function FormPreview({
  entity,
  form,
  childDefs,
}: {
  entity: EntityDefinition;
  form: FormDefinition;
  childDefs?: Record<string, EntityDefinition>;
}) {
  const { t, locale: uiLocale } = useI18n();
  const id = useId();
  const [device, setDevice] = useState<keyof typeof WIDTHS>('desktop');
  const [mode, setMode] = useState<'create' | 'edit' | 'view'>(form.mode[0] ?? 'create');
  const [locale, setLocale] = useState<Locale>(uiLocale);
  const labels = usePreviewLabels(locale);
  return (
    <section aria-labelledby={`${id}-h`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <h3 id={`${id}-h`} className="me-auto text-base font-semibold">
          {t('cp.studio.form.preview')}
        </h3>
        <label className="flex flex-col gap-1 text-xs">
          {t('cp.studio.form.device')}
          <NativeSelect
            aria-label={t('cp.studio.form.device')}
            value={device}
            onChange={(e) => setDevice(e.target.value as keyof typeof WIDTHS)}
            className="w-32"
          >
            <option value="desktop">{t('cp.studio.form.desktop')}</option>
            <option value="tablet">{t('cp.studio.form.tablet')}</option>
            <option value="phone">{t('cp.studio.form.phone')}</option>
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          {t('cp.studio.form.mode')}
          <NativeSelect
            aria-label={t('cp.studio.form.mode')}
            value={mode}
            onChange={(e) => setMode(e.target.value as typeof mode)}
            className="w-32"
          >
            {(['create', 'edit', 'view'] as const).map((m) => (
              <option key={m} value={m}>
                {t(`cp.studio.form.modes.${m}`)}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          {t('cp.studio.form.language')}
          <NativeSelect
            aria-label={t('cp.studio.form.language')}
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
            className="w-32"
          >
            <option value="en">English</option>
            <option value="bn">বাংলা</option>
          </NativeSelect>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{t('cp.studio.kit.sample')}</p>
      <div className="relative overflow-x-auto rounded-card border bg-muted/30 p-3">
        <div
          data-testid="form-preview"
          lang={locale}
          className="mx-auto rounded-md bg-background p-4 shadow-sm @container"
          style={{ width: WIDTHS[device], maxWidth: '100%' }}
        >
          {labels ? (
            <PreviewForm
              key={`${entity.key}:${mode}`}
              entity={entity}
              form={form}
              {...(childDefs ? { childDefs } : {})}
              mode={mode}
              locale={locale}
              labels={labels}
            />
          ) : null}
        </div>
      </div>
    </section>
  );
}
