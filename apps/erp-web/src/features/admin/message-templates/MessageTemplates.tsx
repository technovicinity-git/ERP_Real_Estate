'use client';
// Platform settings → Message templates (P1-10, decided 2026-12-04: the client may change the
// wording). Each module's messages with their variables; per channel and language an editor
// with a live preview (example values, SMS parts) and "reset to default".
import {
  isApiError,
  useCan,
  useMessageTemplates,
  usePreviewTemplate,
  useResetTemplateText,
  useSaveTemplateText,
} from '@nexus/api-client';
import type {
  MessageTemplateView,
  PreviewTemplateRequest,
  TemplateChannelValue,
  TemplateTextView,
} from '@nexus/contracts';
import type { MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  InlineAlert,
  Input,
  PageHeader,
  StatusBadge,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  toast,
} from '@nexus/ui';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { ErrorAlert, QueryState, useLabel } from '../common';
import { insertToken } from '../number-series/model';

const CHANNEL_KEYS: Record<TemplateChannelValue, MessageKey> = {
  email: 'admin.templates.channel.email',
  sms: 'admin.templates.channel.sms',
  in_app: 'admin.templates.channel.inApp',
};

const PROBLEM_KEYS: Record<string, MessageKey> = {
  unknown_variable: 'admin.templates.problem.unknownVariable',
  unknown_format: 'admin.templates.problem.unknownFormat',
  malformed_placeholder: 'admin.templates.problem.malformed',
  empty: 'admin.templates.problem.empty',
  too_long: 'admin.templates.problem.tooLong',
};

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function MessageTemplates() {
  const { t } = useI18n();
  const label = useLabel();
  const templates = useMessageTemplates();
  const [selected, setSelected] = useState<string | null>(null);
  const current =
    templates.data?.items.find((x) => x.key === selected) ?? templates.data?.items[0] ?? null;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.templates.title')}
        description={t('admin.templates.description')}
      />
      <QueryState
        isPending={templates.isPending}
        error={templates.error}
        onRetry={() => void templates.refetch()}
      >
        {templates.data?.items.length ? (
          <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
            <nav
              aria-label={t('admin.templates.list')}
              className="rounded-card border bg-surface p-2"
            >
              <ul className="flex flex-col gap-1">
                {templates.data.items.map((x) => (
                  <li key={x.key}>
                    <button
                      type="button"
                      aria-current={current?.key === x.key ? 'true' : undefined}
                      onClick={() => setSelected(x.key)}
                      className="flex w-full flex-col items-start rounded-control px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:bg-accent aria-[current=true]:font-semibold"
                    >
                      <span>{label(x.label)}</span>
                      <span className="font-mono text-xs text-muted-foreground">{x.key}</span>
                      {x.texts.some((tx) => tx.custom) ? (
                        <StatusBadge tone="info" className="mt-1">
                          {t('admin.templates.customised')}
                        </StatusBadge>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
            {current ? <TemplatePanel key={current.key} template={current} /> : null}
          </div>
        ) : (
          <EmptyState
            headingLevel={2}
            title={t('admin.templates.empty')}
            description={t('admin.templates.emptyDescription')}
          />
        )}
      </QueryState>
    </div>
  );
}

function TemplatePanel({ template }: { template: MessageTemplateView }) {
  const { t } = useI18n();
  const label = useLabel();
  const channels = [...new Set(template.texts.map((x) => x.channel))];
  return (
    <section aria-labelledby={`tpl-${template.key}`} className="flex min-w-0 flex-col gap-3">
      <h2 id={`tpl-${template.key}`} className="text-lg font-semibold">
        {label(template.label)}
      </h2>
      <div className="flex flex-wrap items-center gap-1.5 text-sm">
        <span className="text-muted-foreground">{t('admin.templates.variables')}</span>
        {template.variables.map((v) => (
          <span
            key={v.name}
            className="rounded-control bg-muted px-1.5 py-0.5 font-mono text-xs"
            title={label(v.label)}
          >
            {`{{${v.name}}}`}
          </span>
        ))}
      </div>
      <Tabs defaultValue={channels[0]}>
        <TabsList>
          {channels.map((c) => (
            <TabsTrigger key={c} value={c}>
              {t(CHANNEL_KEYS[c])}
            </TabsTrigger>
          ))}
        </TabsList>
        {channels.map((c) => (
          <TabsContent key={c} value={c} className="grid gap-4 xl:grid-cols-2">
            {template.texts
              .filter((x) => x.channel === c)
              .map((x) => (
                <TextEditor
                  key={`${x.channel}-${x.locale}-${x.version ?? 'd'}`}
                  template={template}
                  text={x}
                />
              ))}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}

function TextEditor({ template, text }: { template: MessageTemplateView; text: TemplateTextView }) {
  const { t } = useI18n();
  const label = useLabel();
  const canEdit = useCan('core.integration.update');
  const save = useSaveTemplateText();
  const reset = useResetTemplateText();
  const [subject, setSubject] = useState(text.subject ?? '');
  const [body, setBody] = useState(text.body);
  const [confirmReset, setConfirmReset] = useState(false);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);
  const ids = { subject: useId(), body: useId() };
  const hasSubject = text.channel !== 'sms';
  const dirty = body !== text.body || (hasSubject && subject !== (text.subject ?? ''));
  const params = { key: template.key, channel: text.channel, locale: text.locale };

  const request = useMemo<PreviewTemplateRequest>(
    () => ({ ...params, subject: hasSubject ? subject : null, body }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [template.key, text.channel, text.locale, subject, body, hasSubject],
  );
  const preview = usePreviewTemplate(useDebounced(request, 300));

  const insert = (name: string) => {
    const el = bodyRef.current;
    const next = insertToken(
      body,
      `{{${name}}}`,
      el?.selectionStart ?? null,
      el?.selectionEnd ?? null,
    );
    setBody(next.value);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onSave = () =>
    save.mutate(
      {
        params,
        body: {
          subject: hasSubject ? subject : null,
          body,
          ...(text.version !== null ? { version: text.version } : {}),
        },
      },
      { onSuccess: () => toast.success(t('admin.saved')) },
    );

  const languageName =
    text.locale === 'en' ? t('admin.templates.english') : t('admin.templates.bangla');
  const saveError = save.error;
  const conflict = isApiError(saveError) && saveError.code === 'VERSION_CONFLICT';

  return (
    <article
      aria-label={t('admin.templates.editorLabel', { language: languageName })}
      lang={text.locale}
      className="flex flex-col gap-3 rounded-card border bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{languageName}</h3>
        <StatusBadge tone={text.custom ? 'info' : 'neutral'}>
          {text.custom ? t('admin.templates.custom') : t('admin.templates.default')}
        </StatusBadge>
      </div>
      {conflict ? <InlineAlert tone="warning">{t('admin.templates.conflict')}</InlineAlert> : null}
      {saveError &&
      !conflict &&
      !(isApiError(saveError) && saveError.code === 'VALIDATION_FAILED') ? (
        <ErrorAlert error={saveError} />
      ) : null}
      {hasSubject ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={ids.subject} className="text-sm font-medium">
            {text.channel === 'in_app'
              ? t('admin.templates.titleField')
              : t('admin.templates.subject')}
          </label>
          <Input
            id={ids.subject}
            value={subject}
            disabled={!canEdit}
            onChange={(e) => setSubject(e.target.value)}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={ids.body} className="text-sm font-medium">
          {t('admin.templates.body')}
        </label>
        <Textarea
          id={ids.body}
          ref={bodyRef}
          rows={text.channel === 'email' ? 8 : 4}
          value={body}
          disabled={!canEdit}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {canEdit ? (
        <div
          role="group"
          aria-label={t('admin.templates.insertVariable')}
          className="flex flex-wrap gap-1"
        >
          {template.variables.map((v) => (
            <Button
              key={v.name}
              type="button"
              variant="outline"
              size="sm"
              className="font-mono"
              aria-label={`{{${v.name}}} — ${t('admin.templates.insertNamed', { name: label(v.label) })}`}
              onClick={() => insert(v.name)}
            >
              {`{{${v.name}}}`}
            </Button>
          ))}
        </div>
      ) : null}
      <div aria-live="polite" className="flex flex-col gap-1 rounded-card bg-muted/40 p-3">
        <span className="text-xs font-medium text-muted-foreground">
          {t('admin.templates.preview')}
        </span>
        {preview.data?.problems.length ? (
          <ul className="list-disc pl-5 text-sm text-danger">
            {preview.data.problems.map((p, i) => (
              <li key={`${p.field}-${p.code}-${i}`}>
                {t(PROBLEM_KEYS[p.code] ?? 'admin.templates.problem.invalid')}
                {p.value ? <span className="font-mono"> {p.value}</span> : null}
              </li>
            ))}
          </ul>
        ) : preview.data ? (
          <>
            {preview.data.subject ? (
              <strong className="text-sm">{preview.data.subject}</strong>
            ) : null}
            <p
              className="text-sm break-words whitespace-pre-wrap"
              data-testid={`preview-${text.channel}-${text.locale}`}
            >
              {preview.data.text}
            </p>
            {preview.data.sms ? (
              <span className="text-xs text-muted-foreground">
                {t('admin.templates.smsSize', {
                  characters: preview.data.sms.characters,
                  parts: preview.data.sms.parts,
                })}
                {preview.data.sms.encoding === 'unicode'
                  ? ` · ${t('admin.templates.unicode')}`
                  : ''}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-sm">—</span>
        )}
      </div>
      {canEdit ? (
        <div className="flex flex-wrap justify-end gap-2">
          {text.custom ? (
            <Button type="button" variant="ghost" onClick={() => setConfirmReset(true)}>
              {t('admin.templates.reset')}
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={!dirty || save.isPending || Boolean(preview.data?.problems.length)}
            onClick={onSave}
          >
            {save.isPending ? t('admin.saving') : t('admin.save')}
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmReset}
        onOpenChange={setConfirmReset}
        title={t('admin.templates.resetTitle')}
        description={t('admin.templates.resetDescription')}
        confirmLabel={t('admin.templates.reset')}
        cancelLabel={t('security.cancel')}
        onConfirm={() =>
          reset.mutateAsync({ params, version: text.version! }).then(() => {
            toast.success(t('admin.templates.resetDone'));
          })
        }
      />
    </article>
  );
}
