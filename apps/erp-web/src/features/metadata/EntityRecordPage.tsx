'use client';
// Generic record page for any metadata entity (P2-11, 14 §4 "form" pattern): create, view and
// edit with the metadata form (rules run live with the API's own code), save with the lock
// version (conflict → reload prompt), delete with confirmation; History, Attachments and
// Comments tabs. Field errors from the API land on their fields.
import {
  isApiError,
  useDeleteRecord,
  useLookupSearch,
  useMetaEntity,
  useMetaForm,
  useRecord,
  useRecordWorkflow,
  useSaveRecord,
} from '@nexus/api-client';
import { todayIn } from '@nexus/contracts';
import {
  type EntityDefinition,
  type FormDefinition,
  recordDefaults,
  resolveText,
  validateRecord,
} from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import {
  BackLink,
  Button,
  ConfirmDialog,
  EmptyState,
  type FieldLevel,
  InlineAlert,
  MetadataForm,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type ReactNode, useMemo, useState } from 'react';

import { QueryState } from '../admin/common';
import { PrintMenu } from '../print/PrintMenu';
import { WorkflowBar } from '../workflow/WorkflowBar';
import { COMPONENTS } from './components';
import { entityHref } from './EntityListPage';
import { detailsToErrors, saveErrors, useFormLabels } from './labels';
import { AttachmentsTab, CommentsTab, HistoryTab } from './RecordTabs';

/** Where a record lives when a coded page shows it (leases: `/real-estate/leases/<id>`). */
export interface RecordLinks {
  /** The list (back link, after cancel/delete). Default: the generic list. */
  listHref?: string;
  /** Where a record goes after it is created. Default: the generic record page. */
  viewHref?: (id: string) => string;
}

export function EntityRecordPage({
  entityKey,
  id,
  links = {},
}: {
  entityKey: string;
  id: string | null;
  links?: RecordLinks;
}) {
  const meta = useMetaEntity(entityKey);
  const form = useMetaForm(entityKey, id ? 'edit' : 'create');
  const record = useRecord(entityKey, id);
  const pending = meta.isPending || form.isPending || (id !== null && record.isPending);
  const error = meta.error ?? form.error ?? (id ? record.error : null);
  const { t } = useI18n();
  if (isApiError(error) && error.code === 'NOT_FOUND') {
    return (
      <EmptyState
        title={t('entity.notFound.title')}
        description={t('entity.notFound.description')}
        headingLevel={1}
        action={
          <Button asChild variant="outline">
            <Link href={entityHref(entityKey)}>{t('state.notFound.home')}</Link>
          </Button>
        }
      />
    );
  }
  return (
    <QueryState
      isPending={pending}
      error={error}
      onRetry={() => {
        void meta.refetch();
        void form.refetch();
        if (id) void record.refetch();
      }}
    >
      {meta.data && form.data && (!id || record.data) ? (
        <RecordBody
          key={`${entityKey}:${id ?? 'new'}:${record.data?.data.version ?? 0}`}
          entityKey={entityKey}
          id={id}
          entity={meta.data.entity as unknown as EntityDefinition}
          childrenDefs={meta.data.children as unknown as Record<string, EntityDefinition>}
          form={form.data.form as unknown as FormDefinition}
          fieldAccess={meta.data.fieldAccess}
          can={meta.data.can}
          readonly={meta.data.readonly}
          initial={record.data?.data ?? null}
          titles={record.data?.titles ?? {}}
          onReload={() => void record.refetch()}
          links={links}
        />
      ) : null}
    </QueryState>
  );
}

function RecordBody(props: {
  entityKey: string;
  id: string | null;
  entity: EntityDefinition;
  childrenDefs: Record<string, EntityDefinition>;
  form: FormDefinition;
  fieldAccess: Record<string, FieldLevel>;
  can: { update: boolean; delete: boolean; create: boolean };
  readonly: boolean;
  initial: (Record<string, unknown> & { id: string; version: number }) | null;
  titles: Record<string, Record<string, string>>;
  onReload: () => void;
  links: RecordLinks;
}) {
  const { entityKey, id, entity, initial } = props;
  const listHref = props.links.listHref ?? entityHref(entityKey);
  const viewHref = props.links.viewHref ?? ((rid: string) => entityHref(entityKey, rid));
  const { t, locale } = useI18n();
  const router = useRouter();
  const labels = useFormLabels();
  const search = useLookupSearch();
  const save = useSaveRecord(entityKey);
  const remove = useDeleteRecord(entityKey);
  const creating = id === null;
  const workflow = useRecordWorkflow(entityKey, id);
  const [editing, setEditing] = useState(creating);
  const [draft, setDraft] = useState<Record<string, unknown>>(
    () => initial ?? recordDefaults(entity, { today: todayIn() }),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conflict, setConflict] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ctx = useMemo(() => ({ today: todayIn() }), []);
  const title = creating
    ? t('entity.newTitle', { entity: resolveText(entity.label, locale) })
    : (titleText(initial?.[entity.titleField]) ?? resolveText(entity.label, locale));

  const submit = () => {
    // Same rules as the server, before the round trip.
    const problems = validateRecord(entity, draft, ctx, { children: props.childrenDefs });
    if (problems.any) {
      setErrors(detailsToErrors(problems.details, t));
      toast.error(t('entity.fixErrors'));
      return;
    }
    setErrors({});
    const values = creating ? draft : changedValues(initial ?? {}, draft);
    save.mutate(
      { ...(id ? { id, version: initial!.version } : {}), values },
      {
        onSuccess: (saved) => {
          toast.success(creating ? t('entity.created') : t('entity.saved'));
          if (creating) router.push(viewHref(saved.data.id));
          else setEditing(false);
        },
        onError: (error) => {
          if (isApiError(error) && error.code === 'VERSION_CONFLICT') {
            setConflict(true);
            return;
          }
          const fieldErrors = saveErrors(error, t);
          if (fieldErrors) {
            setErrors(fieldErrors);
            toast.error(t('entity.fixErrors'));
          } else {
            toast.error(isApiError(error) ? error.message : t('errors.network'));
          }
        },
      },
    );
  };

  const formElement = (
    <MetadataForm
      entity={entity}
      form={props.form}
      children={props.childrenDefs}
      record={draft}
      onChange={setDraft}
      mode={editing ? (creating ? 'create' : 'edit') : 'view'}
      ctx={ctx}
      locale={locale}
      labels={labels}
      errors={errors}
      fieldAccess={props.fieldAccess}
      titles={props.titles}
      search={search}
      components={COMPONENTS}
      readOnly={props.readonly}
    />
  );

  // Distinct keys: the Save (submit) button must never reuse the Edit button's element — the
  // click that turns on editing would otherwise submit the form it just revealed.
  const actions = editing ? (
    <div key="editing" className="flex gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={() => {
          if (creating) router.push(listHref);
          else {
            setDraft(initial ?? {});
            setErrors({});
            setEditing(false);
          }
        }}
      >
        {t('entity.cancel')}
      </Button>
      <Button key="save" type="submit" form="record-form" disabled={save.isPending}>
        {save.isPending ? t('entity.saving') : t('entity.save')}
      </Button>
    </div>
  ) : (
    <div key="viewing" className="flex gap-2">
      {id ? <PrintMenu entityKey={entityKey} id={id} /> : null}
      {props.can.delete && !props.readonly ? (
        <Button type="button" variant="outline" onClick={() => setConfirmDelete(true)}>
          {t('entity.delete')}
        </Button>
      ) : null}
      {props.can.update && !props.readonly ? (
        <Button key="edit" type="button" onClick={() => setEditing(true)}>
          {t('entity.edit')}
        </Button>
      ) : null}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        breadcrumbs={
          <BackLink
            href={listHref}
            label={resolveText(entity.labelPlural, locale)}
            linkComponent={Link}
          />
        }
        primaryAction={actions}
      />
      {props.readonly ? <InlineAlert tone="info">{t('entity.readonly')}</InlineAlert> : null}
      {id && !editing ? <WorkflowBar entityKey={entityKey} id={id} query={workflow} /> : null}
      {conflict ? (
        <InlineAlert tone="warning">
          <p className="font-medium">{t('entity.conflict.title')}</p>
          <p>{t('entity.conflict.description')}</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="mt-2"
            onClick={props.onReload}
          >
            {t('entity.reload')}
          </Button>
        </InlineAlert>
      ) : null}
      {creating ? (
        <RecordForm onSubmit={submit}>{formElement}</RecordForm>
      ) : (
        <Tabs defaultValue="details">
          <TabsList>
            <TabsTrigger value="details">{t('entity.tabs.details')}</TabsTrigger>
            <TabsTrigger value="history">{t('entity.tabs.history')}</TabsTrigger>
            <TabsTrigger value="attachments">{t('entity.tabs.attachments')}</TabsTrigger>
            <TabsTrigger value="comments">{t('entity.tabs.comments')}</TabsTrigger>
          </TabsList>
          <TabsContent value="details" className="mt-4">
            <RecordForm onSubmit={submit}>{formElement}</RecordForm>
          </TabsContent>
          <TabsContent value="history" className="mt-4">
            <HistoryTab entity={entity} id={id} workflow={workflow.data ?? null} />
          </TabsContent>
          <TabsContent value="attachments" className="mt-4">
            <AttachmentsTab
              entityKey={entityKey}
              id={id}
              canWrite={props.can.update && !props.readonly}
            />
          </TabsContent>
          <TabsContent value="comments" className="mt-4">
            <CommentsTab entityKey={entityKey} id={id} />
          </TabsContent>
        </Tabs>
      )}
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t('entity.deleteConfirm.title')}
        description={t('entity.deleteConfirm.description')}
        confirmLabel={t('entity.delete')}
        cancelLabel={t('entity.cancel')}
        tone="danger"
        onConfirm={async () => {
          await remove.mutateAsync({ id: id!, version: initial!.version });
          toast.success(t('entity.deleted'));
          router.push(listHref);
        }}
      />
    </div>
  );
}

/** The record's own form element: the header's Save button submits it (`form="record-form"`). */
function RecordForm({ onSubmit, children }: { onSubmit: () => void; children: ReactNode }) {
  return (
    <form
      id="record-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {children}
    </form>
  );
}

/** Only what the user changed (system fields never sent). */
function changedValues(before: Record<string, unknown>, after: Record<string, unknown>) {
  const SYSTEM = new Set([
    'id',
    'version',
    'created_at',
    'created_by',
    'updated_at',
    'updated_by',
    'company_id',
    'deleted_at',
  ]);
  return Object.fromEntries(
    Object.entries(after).filter(
      ([k, v]) => !SYSTEM.has(k) && JSON.stringify(v) !== JSON.stringify(before[k]),
    ),
  );
}

function titleText(value: unknown): string | null {
  if (typeof value === 'string' && value) return value;
  if (typeof value === 'number') return String(value);
  return null;
}
