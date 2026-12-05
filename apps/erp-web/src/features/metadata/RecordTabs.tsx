'use client';
// Record side tabs (P2-11): history (audit trail with field changes), attachments (P1-08, the
// record's own read/update permissions) and comments.
import {
  isApiError,
  useAddComment,
  useAttach,
  useAttachments,
  useDeleteComment,
  useDetach,
  useFileLink,
  useRecordComments,
  useRecordHistory,
  useUploadFile,
} from '@nexus/api-client';
import type { RecordWorkflowResponse } from '@nexus/contracts';
import { type EntityDefinition, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { TrashIcon, UploadIcon } from '@nexus/icons';
import { Button, DateText, EmptyState, InlineAlert, Skeleton, Textarea } from '@nexus/ui';
import { useId, useRef, useState } from 'react';

const asText = (v: unknown) =>
  v === null || v === undefined
    ? '—'
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'boolean'
        ? String(v)
        : JSON.stringify(v);

function Loading() {
  const { t } = useI18n();
  return (
    <div aria-busy="true" className="flex flex-col gap-2">
      <Skeleton className="h-6 w-full" />
      <Skeleton className="h-6 w-2/3" />
      <span className="sr-only">{t('state.loading')}</span>
    </div>
  );
}

const WF_ACTION = {
  submitted: 'workflow.history.submitted',
  approved: 'workflow.history.approved',
  rejected: 'workflow.history.rejected',
  escalated: 'workflow.history.escalated',
  cancelled: 'workflow.history.cancelled',
} as const;

function WorkflowHistory({ workflow }: { workflow: RecordWorkflowResponse }) {
  const { t, locale } = useI18n();
  if (!workflow.workflow || !workflow.history.length) return null;
  const state = (key: string | null) => {
    const s = workflow.workflow!.states.find((x) => x.key === key);
    return s ? resolveText(s.label, locale) : (key ?? '—');
  };
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{t('workflow.history')}</h2>
      <ol className="flex flex-col gap-2">
        {workflow.history.map((h) => (
          <li
            key={h.id}
            className="flex flex-wrap items-baseline gap-2 rounded-md border p-3 text-sm"
          >
            <span className="font-medium">
              {h.action === 'transition'
                ? t('workflow.history.transition', {
                    from: state(h.fromState),
                    to: state(h.toState),
                  })
                : h.action in WF_ACTION
                  ? t(WF_ACTION[h.action as keyof typeof WF_ACTION])
                  : h.action}
            </span>
            <span className="text-muted-foreground">{h.userName ?? ''}</span>
            <DateText
              value={h.at}
              locale={locale}
              mode="datetime"
              className="text-muted-foreground"
            />
            {h.comment ? <p className="w-full">“{h.comment}”</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function HistoryTab({
  entity,
  id,
  workflow,
}: {
  entity: EntityDefinition;
  id: string;
  workflow: RecordWorkflowResponse | null;
}) {
  return (
    <div className="flex flex-col gap-6">
      {workflow ? <WorkflowHistory workflow={workflow} /> : null}
      <AuditHistory entity={entity} id={id} />
    </div>
  );
}

function AuditHistory({ entity, id }: { entity: EntityDefinition; id: string }) {
  const { t, locale } = useI18n();
  const history = useRecordHistory(entity.key, id);
  if (history.isPending) return <Loading />;
  if (history.error) return <InlineAlert tone="danger">{t('state.error.description')}</InlineAlert>;
  if (!history.data.data.length)
    return <p className="text-sm text-muted-foreground">{t('entity.history.empty')}</p>;
  const label = (field: string) => {
    const key = field.startsWith('cf.') ? field.slice(3) : field;
    const f = entity.fields.find((x) => x.key === key);
    return f ? resolveText(f.label, locale) : key;
  };
  const ACTION = {
    create: 'entity.history.create',
    update: 'entity.history.update',
    delete: 'entity.history.delete',
    restore: 'entity.history.restore',
  } as const;
  return (
    <ol className="flex flex-col gap-3">
      {history.data.data.map((h) => (
        <li key={h.id} className="rounded-md border p-3">
          <div className="flex flex-wrap items-baseline gap-2 text-sm">
            <span className="font-medium">
              {h.action in ACTION ? t(ACTION[h.action as keyof typeof ACTION]) : h.action}
            </span>
            <DateText
              value={h.at}
              locale={locale}
              mode="datetime"
              className="text-muted-foreground"
            />
          </div>
          {h.diff ? (
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {Object.entries(h.diff)
                .filter(([field]) => !['deleted_at', 'cf'].includes(field))
                .map(([field, change]) => (
                  <li key={field}>
                    {t('entity.history.field', {
                      field: label(field),
                      from: asText(change.from),
                      to: asText(change.to),
                    })}
                  </li>
                ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

export function CommentsTab({ entityKey, id }: { entityKey: string; id: string }) {
  const { t, locale } = useI18n();
  const comments = useRecordComments(entityKey, id);
  const add = useAddComment(entityKey, id);
  const remove = useDeleteComment(entityKey, id);
  const [body, setBody] = useState('');
  const inputId = useId();
  return (
    <div className="flex flex-col gap-4">
      {comments.isPending ? <Loading /> : null}
      {comments.data && !comments.data.data.length ? (
        <p className="text-sm text-muted-foreground">{t('entity.comments.empty')}</p>
      ) : null}
      <ul className="flex flex-col gap-3">
        {comments.data?.data.map((c) => (
          <li key={c.id} className="rounded-md border p-3">
            <div className="flex items-baseline gap-2 text-sm">
              <span className="font-medium">{c.authorName ?? '—'}</span>
              <DateText
                value={c.createdAt}
                locale={locale}
                mode="relative"
                className="text-muted-foreground"
              />
              {c.mine ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="ml-auto"
                  aria-label={t('entity.comments.delete')}
                  onClick={() => remove.mutate({ commentId: c.id, version: c.version })}
                >
                  <TrashIcon size={16} />
                </Button>
              ) : null}
            </div>
            <p className="mt-1 text-sm whitespace-pre-wrap">{c.body}</p>
          </li>
        ))}
      </ul>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!body.trim()) return;
          add.mutate(body.trim(), { onSuccess: () => setBody('') });
        }}
      >
        <label htmlFor={inputId} className="text-sm font-medium">
          {t('entity.comments.label')}
        </label>
        <Textarea
          id={inputId}
          value={body}
          maxLength={5000}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
        />
        <div>
          <Button type="submit" disabled={add.isPending || !body.trim()}>
            {t('entity.comments.add')}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function AttachmentsTab({
  entityKey,
  id,
  canWrite,
}: {
  entityKey: string;
  id: string;
  canWrite: boolean;
}) {
  const { t, locale } = useI18n();
  const list = useAttachments(entityKey, id);
  const upload = useUploadFile();
  const attach = useAttach(entityKey, id);
  const detach = useDetach(entityKey, id);
  const link = useFileLink();
  const input = useRef<HTMLInputElement>(null);
  const error = upload.error ?? attach.error;
  return (
    <div className="flex flex-col gap-4">
      {list.isPending ? <Loading /> : null}
      {list.data && !list.data.items.length ? (
        <EmptyState title={t('entity.attachments.empty')} headingLevel={3} />
      ) : null}
      <ul className="flex flex-col gap-2">
        {list.data?.items.map(({ current }) => (
          <li key={current.id} className="flex items-center gap-3 rounded-md border p-3 text-sm">
            <button
              type="button"
              className="font-medium text-primary underline-offset-4 hover:underline"
              onClick={() =>
                link.mutate(
                  { fileId: current.file.id },
                  { onSuccess: (l) => window.open(l.url, '_blank', 'noopener') },
                )
              }
            >
              {current.file.name}
            </button>
            <DateText
              value={current.file.createdAt}
              locale={locale}
              mode="date"
              className="text-muted-foreground"
            />
            {canWrite ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="ml-auto"
                aria-label={`${t('entity.delete')} ${current.file.name}`}
                onClick={() => detach.mutate({ id: current.id, version: current.version })}
              >
                <TrashIcon size={16} />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {error ? (
        <InlineAlert tone="danger">
          {isApiError(error) ? error.message : t('errors.network')}
        </InlineAlert>
      ) : null}
      {canWrite ? (
        <div>
          <input
            ref={input}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              upload.mutate(file, { onSuccess: ({ file: f }) => attach.mutate({ fileId: f.id }) });
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => input.current?.click()}
            disabled={upload.isPending}
          >
            <UploadIcon size={16} />
            {t('entity.tabs.attachments')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
