'use client';
// Generic list page for any metadata entity (P2-11, 03 §7, 14 §4 "list" pattern): the user's
// view (a metadata view or a personal saved view), server-side paging/sort/filter/search, quick
// filters, column chooser, bulk delete, export, "save view". A custom entity made in Studio gets
// this page with no code: `/e/<module>/<entity>`.
import {
  isApiError,
  useDeleteRecord,
  useHttp,
  useLookupSearch,
  useMetaEntity,
  useMetaViews,
  useRecordList,
  useSaveView,
} from '@nexus/api-client';
import type { Filter, SavedView } from '@nexus/contracts';
import { type EntityDefinition, resolveText, type ViewDefinition } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { PlusIcon, UploadIcon } from '@nexus/icons';
import {
  Button,
  Checkbox,
  DataGrid,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  InlineAlert,
  Input,
  PageHeader,
  quickFilterToFilter,
  type SortState,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useEffect, useId, useMemo, useState } from 'react';

import { saveBlob } from '../../lib/download';
import { QueryState } from '../admin/common';
import { ImportWizard } from './ImportWizard';
import { useFormLabels, useGridLabels } from './labels';

const STANDARD = 'std:';
const SAVED = 'saved:';

export function entityHref(entityKey: string, id?: string) {
  const [module, entity] = entityKey.split('.');
  return `/e/${module}/${entity}${id ? `/${id}` : ''}`;
}

function and(...filters: (Filter | undefined)[]): Filter | undefined {
  const present = filters.filter((f): f is Filter => Boolean(f));
  if (!present.length) return undefined;
  return present.length === 1 ? present[0] : { and: present };
}

function useDebounced<T>(value: T, ms = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

export function EntityListPage({ entityKey }: { entityKey: string }) {
  const { t, locale } = useI18n();
  const meta = useMetaEntity(entityKey);
  const views = useMetaViews(entityKey);
  return (
    <QueryState
      isPending={meta.isPending || views.isPending}
      error={meta.error ?? views.error}
      onRetry={() => {
        void meta.refetch();
        void views.refetch();
      }}
    >
      {meta.data && views.data ? (
        <ListBody
          key={entityKey}
          entityKey={entityKey}
          entity={meta.data.entity as unknown as EntityDefinition}
          can={meta.data.can}
          readonly={meta.data.readonly}
          views={views.data.views as unknown as ViewDefinition[]}
          saved={views.data.saved}
          t={t}
          locale={locale}
        />
      ) : null}
    </QueryState>
  );
}

function ListBody({
  entityKey,
  entity,
  can,
  readonly,
  views,
  saved,
  t,
  locale,
}: {
  entityKey: string;
  entity: EntityDefinition;
  can: { create: boolean; delete: boolean; export: boolean; import: boolean };
  readonly: boolean;
  views: ViewDefinition[];
  saved: SavedView[];
  t: ReturnType<typeof useI18n>['t'];
  locale: ReturnType<typeof useI18n>['locale'];
}) {
  const gridLabels = useGridLabels();
  const formLabels = useFormLabels();
  const search = useLookupSearch();
  const http = useHttp();
  const remove = useDeleteRecord(entityKey);
  const saveView = useSaveView(entityKey);

  const defaultSaved = saved.find((s) => s.isDefault);
  const [current, setCurrent] = useState(
    defaultSaved ? `${SAVED}${defaultSaved.id}` : `${STANDARD}${views[0]!.key}`,
  );
  const savedView = current.startsWith(SAVED)
    ? saved.find((s) => `${SAVED}${s.id}` === current)
    : undefined;
  const baseView =
    views.find(
      (v) => v.key === (savedView?.definition.baseView ?? current.slice(STANDARD.length)),
    ) ?? views[0]!;

  const [sort, setSort] = useState<SortState[]>(savedView?.definition.sort ?? baseView.sort);
  const [quick, setQuick] = useState<Record<string, unknown>>(
    savedView?.definition.quickFilters ?? {},
  );
  const [searchText, setSearchText] = useState(savedView?.definition.search ?? '');
  const [columns, setColumns] = useState<string[] | undefined>(savedView?.definition.columns);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(savedView?.definition.pageSize ?? baseView.pageSize);
  const q = useDebounced(searchText);

  const switchView = (key: string) => {
    setCurrent(key);
    const s = key.startsWith(SAVED) ? saved.find((x) => `${SAVED}${x.id}` === key) : undefined;
    const v =
      views.find((x) => x.key === (s?.definition.baseView ?? key.slice(STANDARD.length))) ??
      views[0]!;
    setSort(s?.definition.sort ?? v.sort);
    setQuick(s?.definition.quickFilters ?? {});
    setSearchText(s?.definition.search ?? '');
    setColumns(s?.definition.columns);
    setPageSize(s?.definition.pageSize ?? v.pageSize);
    setPage(1);
  };

  const filter = and(
    baseView.filters,
    savedView?.definition.filters,
    quickFilterToFilter(entity, quick),
  );
  const list = useRecordList(entityKey, { page, pageSize, filter, sort, q });
  const title = resolveText(entity.labelPlural, locale);
  const filtered = Boolean(filter) || q !== '';

  const [saveOpen, setSaveOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const newButton =
    can.create && !readonly ? (
      <Button asChild>
        <Link href={`${entityHref(entityKey)}/new`}>
          <PlusIcon size={16} />
          {t('entity.new')}
        </Link>
      </Button>
    ) : null;

  const viewOptions = useMemo(
    () => [
      ...views.map((v) => ({
        key: `${STANDARD}${v.key}`,
        label: v.label ? resolveText(v.label, locale) : t('grid.standardView'),
      })),
      ...saved.map((s) => ({ key: `${SAVED}${s.id}`, label: s.name })),
    ],
    [views, saved, locale, t],
  );

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        primaryAction={newButton}
        actions={
          can.import && !readonly ? (
            <Button type="button" variant="outline" onClick={() => setImportOpen(true)}>
              <UploadIcon size={16} />
              {t('import.button')}
            </Button>
          ) : null
        }
      />
      {can.import && !readonly ? (
        <ImportWizard
          entityKey={entityKey}
          entityLabel={title}
          open={importOpen}
          onOpenChange={setImportOpen}
        />
      ) : null}
      {readonly ? <InlineAlert tone="info">{t('entity.readonly')}</InlineAlert> : null}
      <DataGrid
        entity={entity}
        view={baseView}
        rows={list.data?.data ?? []}
        total={list.data?.meta.total ?? 0}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(s) => {
          setPageSize(s);
          setPage(1);
        }}
        sort={sort}
        onSortChange={(s) => {
          setSort(s);
          setPage(1);
        }}
        quickFilters={quick}
        onQuickFiltersChange={(v) => {
          setQuick(v);
          setPage(1);
        }}
        search={searchText}
        onSearchChange={(v) => {
          setSearchText(v);
          setPage(1);
        }}
        {...(columns ? { visibleColumns: columns } : {})}
        onVisibleColumnsChange={setColumns}
        titles={list.data?.titles ?? {}}
        loading={list.isPending}
        error={
          list.error ? (
            <InlineAlert tone="danger">
              {isApiError(list.error) ? list.error.message : t('errors.network')}
            </InlineAlert>
          ) : undefined
        }
        empty={
          <EmptyState
            title={
              filtered ? t('entity.empty.filtered') : t('entity.empty.title', { entities: title })
            }
            {...(filtered ? {} : { description: t('entity.empty.description') })}
            {...(!filtered && newButton ? { action: newButton } : {})}
          />
        }
        renderRowLink={(row, children) => (
          <Link
            href={entityHref(entityKey, String(row['id']))}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {children}
          </Link>
        )}
        bulkActions={
          can.delete && !readonly
            ? [
                {
                  key: 'delete',
                  label: t('grid.deleteSelected'),
                  tone: 'destructive',
                  run: (ids) => {
                    const rows = (list.data?.data ?? []).filter((r) => ids.includes(r.id));
                    void Promise.allSettled(
                      rows.map((r) => remove.mutateAsync({ id: r.id, version: r.version })),
                    ).then((results) =>
                      toast.success(
                        t('grid.deletedCount', {
                          count: results.filter((x) => x.status === 'fulfilled').length,
                        }),
                      ),
                    );
                  },
                },
              ]
            : []
        }
        {...(can.export
          ? {
              onExport: (format: 'csv' | 'xlsx') => {
                toast(t('grid.exporting'));
                void http
                  .get(`/e/${encodeURIComponent(entityKey)}/export`, {
                    query: {
                      format,
                      filter,
                      sort:
                        sort.map((s) => `${s.dir === 'desc' ? '-' : ''}${s.field}`).join(',') ||
                        undefined,
                      q: q || undefined,
                    },
                    responseType: 'blob',
                  })
                  .then((blob) =>
                    saveBlob(blob as Blob, `${entityKey.replace('.', '-')}.${format}`),
                  );
              },
            }
          : {})}
        views={viewOptions}
        currentView={current}
        onViewChange={switchView}
        onSaveView={() => setSaveOpen(true)}
        lookupSearch={search}
        locale={locale}
        labels={gridLabels}
        formLabels={formLabels}
      />
      <SaveViewDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        pending={saveView.isPending}
        onSave={async (name, isDefault) => {
          const result = await saveView.mutateAsync({
            name,
            isDefault,
            definition: {
              baseView: baseView.key,
              ...(columns ? { columns } : {}),
              sort,
              quickFilters: quick,
              ...(searchText ? { search: searchText } : {}),
              pageSize,
            },
          });
          setCurrent(`${SAVED}${result.view.id}`);
          toast.success(t('grid.saveView.saved'));
          setSaveOpen(false);
        }}
        error={saveView.error}
      />
    </div>
  );
}

function SaveViewDialog({
  open,
  onOpenChange,
  onSave,
  pending,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (name: string, isDefault: boolean) => Promise<void>;
  pending: boolean;
  error: unknown;
}) {
  const { t } = useI18n();
  const id = useId();
  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const problem = isApiError(error)
    ? error.code === 'DUPLICATE'
      ? t('validation.duplicate')
      : error.message
    : null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t('shell.nav.close')}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) void onSave(name.trim(), isDefault).catch(() => undefined);
          }}
          className="flex flex-col gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t('grid.saveView.title')}</DialogTitle>
            <DialogDescription>{t('grid.saveView.description')}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-name`} className="text-sm font-medium">
              {t('grid.saveView.name')}
            </label>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={80}
              required
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? `${id}-error` : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {problem ? (
              <p id={`${id}-error`} className="text-xs font-medium text-danger">
                {problem}
              </p>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={isDefault} onCheckedChange={(c) => setIsDefault(c === true)} />
            {t('grid.saveView.default')}
          </label>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('entity.cancel')}
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {t('grid.saveView')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
