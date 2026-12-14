'use client';
// Number series (03 §10, P1-09): how the active company numbers each document type. List +
// dialog pattern (14 §4). A series that has issued numbers keeps its numbering — the dialog
// shows those fields read-only and explains why; the {FY} style is a company setting.
import {
  isApiError,
  useCan,
  useCreateNumberSeries,
  useDocumentTypes,
  useNumberSeries,
  usePreviewNumberFormat,
  useUpdateNumberingSettings,
  useUpdateNumberSeries,
} from '@nexus/api-client';
import {
  type DocumentTypeView,
  FISCAL_YEAR_LABEL_OPTIONS,
  type FiscalYearLabelValue,
  type NumberSeriesListResponse,
  type NumberSeriesView,
  RESET_POLICY_OPTIONS,
} from '@nexus/contracts';
import { useI18n } from '@nexus/i18n/react';
import {
  Button,
  Checkbox,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Controller, useWatch } from 'react-hook-form';
import { z } from 'zod';

import { Field, SelectField, setServerErrors, useZodForm } from '../../../lib/form';
import { useCurrentCompany } from '../../shell/use-shell-data';
import { ErrorAlert, QueryState, useLabel } from '../common';
import { FY_EXAMPLES, insertToken, problemKey, RESET_KEYS, TOKENS } from './model';

const NO_BRANCH = 'all';
const PREVIEW_DELAY_MS = 300;

type Editing = { mode: 'create' } | { mode: 'edit'; series: NumberSeriesView } | null;

export function NumberSeries() {
  const { t } = useI18n();
  const label = useLabel();
  const { company } = useCurrentCompany();
  const companyId = company?.id ?? null;
  const list = useNumberSeries(companyId);
  const types = useDocumentTypes();
  const canCreate = useCan('core.number_series.create');
  const canUpdate = useCan('core.number_series.update');
  const [editing, setEditing] = useState<Editing>(null);
  const typeLabel = (key: string) =>
    label(types.data?.items.find((d) => d.key === key)?.label) || key;
  const noTypes = types.isSuccess && types.data.items.length === 0;

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <PageHeader
        title={t('admin.numbering.title')}
        description={t('admin.numbering.description')}
        primaryAction={
          canCreate && !noTypes ? (
            <Button onClick={() => setEditing({ mode: 'create' })} disabled={!list.data}>
              {t('admin.numbering.new')}
            </Button>
          ) : undefined
        }
      />
      <QueryState
        isPending={list.isPending || types.isPending}
        error={list.error ?? types.error}
        onRetry={() => {
          void list.refetch();
          void types.refetch();
        }}
      >
        {list.data ? (
          <>
            <FiscalYearSetting data={list.data} companyId={companyId} canUpdate={canUpdate} />
            {list.data.items.length ? (
              <div className="relative overflow-x-auto rounded-card border bg-surface">
                <Table aria-label={t('admin.numbering.title')}>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">{t('admin.numbering.name')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.docType')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.branch')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.format')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.resetPolicy')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.nextNumber')}</TableHead>
                      <TableHead scope="col">{t('admin.numbering.status')}</TableHead>
                      <TableHead scope="col">
                        <span className="sr-only">{t('admin.actions')}</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {list.data.items.map((s) => (
                      <TableRow key={s.id}>
                        <TableCell>
                          <div className="font-medium">{s.name}</div>
                          <div className="font-mono text-xs text-muted-foreground">{s.key}</div>
                        </TableCell>
                        <TableCell>{typeLabel(s.docType)}</TableCell>
                        <TableCell>
                          {s.branch ? s.branch.name : t('admin.numbering.allBranches')}
                        </TableCell>
                        <TableCell className="font-mono text-sm">{s.format}</TableCell>
                        <TableCell>{t(RESET_KEYS[s.resetPolicy])}</TableCell>
                        <TableCell className="font-mono text-sm">{s.nextNumber ?? '—'}</TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            <StatusBadge tone={s.active ? 'success' : 'neutral'}>
                              {s.active
                                ? t('admin.numbering.active')
                                : t('admin.numbering.inactive')}
                            </StatusBadge>
                            {s.inUse ? (
                              <StatusBadge tone="info">{t('admin.numbering.inUse')}</StatusBadge>
                            ) : null}
                            {s.docTypeEnabled ? null : (
                              <StatusBadge tone="warning">
                                {t('admin.numbering.typeOff')}
                              </StatusBadge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          {canUpdate ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              aria-label={t('admin.numbering.editNamed', { name: s.name })}
                              onClick={() => setEditing({ mode: 'edit', series: s })}
                            >
                              {t('admin.numbering.edit')}
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <EmptyState
                headingLevel={2}
                title={noTypes ? t('admin.numbering.noTypes') : t('admin.numbering.empty')}
                description={
                  noTypes
                    ? t('admin.numbering.noTypesDescription')
                    : t('admin.numbering.emptyDescription')
                }
              />
            )}
          </>
        ) : null}
      </QueryState>
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent closeLabel={t('shell.nav.close')} className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editing?.mode === 'edit'
                ? t('admin.numbering.editTitle')
                : t('admin.numbering.newTitle')}
            </DialogTitle>
            <DialogDescription>{t('admin.numbering.formDescription')}</DialogDescription>
          </DialogHeader>
          {editing && list.data && types.data ? (
            <SeriesForm
              key={editing.mode === 'edit' ? editing.series.id : 'new'}
              companyId={companyId}
              series={editing.mode === 'edit' ? editing.series : null}
              types={types.data.items}
              branches={list.data.branches}
              onDone={() => setEditing(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FiscalYearSetting({
  data,
  companyId,
  canUpdate,
}: {
  data: NumberSeriesListResponse;
  companyId: string | null;
  canUpdate: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const save = useUpdateNumberingSettings(companyId);
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-3 rounded-card border bg-surface p-4 sm:flex-row sm:items-end sm:justify-between"
    >
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-sm font-semibold">
          {t('admin.numbering.fyTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('admin.numbering.fyDescription')}</p>
      </div>
      <div className="flex flex-col gap-1.5 sm:w-64">
        <span id={`${id}-label`} className="text-sm font-medium">
          {t('admin.numbering.fyStyle')}
        </span>
        <Select
          value={data.settings.fiscalYearLabel}
          disabled={!canUpdate || save.isPending}
          onValueChange={(value) =>
            save.mutate(
              { fiscalYearLabel: value as FiscalYearLabelValue },
              { onSuccess: () => toast.success(t('admin.numbering.fySaved')) },
            )
          }
        >
          <SelectTrigger aria-labelledby={`${id}-label`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FISCAL_YEAR_LABEL_OPTIONS.map((style) => (
              <SelectItem key={style} value={style}>
                <span className="font-mono">{FY_EXAMPLES[style]}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </section>
  );
}

const SeriesSchema = z.object({
  docType: z.string().min(1, 'form.required'),
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_.-]{0,63}$/, 'admin.numbering.keyFormat'),
  name: z.string().trim().min(1, 'form.required').max(120, 'form.invalid'),
  branchId: z.string(),
  format: z.string().trim().min(1, 'form.required').max(64, 'admin.numbering.problem.tooLong'),
  resetPolicy: z.enum(RESET_POLICY_OPTIONS),
  startValue: z.coerce.number<string>().int('form.invalid').min(1, 'form.invalid'),
  active: z.boolean(),
});

/** `re.money_receipt` → `money-receipt`. */
const defaultKey = (docType: string) => docType.split('.').pop()!.replace(/_/g, '-');

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function SeriesForm({
  companyId,
  series,
  types,
  branches,
  onDone,
}: {
  companyId: string | null;
  series: NumberSeriesView | null;
  types: readonly DocumentTypeView[];
  branches: NumberSeriesListResponse['branches'];
  onDone: () => void;
}) {
  const { t } = useI18n();
  const label = useLabel();
  const create = useCreateNumberSeries(companyId);
  const update = useUpdateNumberSeries(companyId);
  const locked = series?.inUse ?? false;
  const first = types[0];
  const form = useZodForm(SeriesSchema, {
    defaultValues: series
      ? {
          docType: series.docType,
          key: series.key,
          name: series.name,
          branchId: series.branch?.id ?? NO_BRANCH,
          format: series.format,
          resetPolicy: series.resetPolicy,
          startValue: String(series.startValue),
          active: series.active,
        }
      : {
          docType: first?.key ?? '',
          key: first ? defaultKey(first.key) : '',
          name: first ? label(first.label) : '',
          branchId: NO_BRANCH,
          format: first?.defaultFormat ?? '',
          resetPolicy: first?.defaultReset ?? 'never',
          startValue: '1',
          active: true,
        },
  });
  const formatRef = useRef<HTMLInputElement | null>(null);
  const [docType, format, resetPolicy, branchId, startValue] = useWatch({
    control: form.control,
    name: ['docType', 'format', 'resetPolicy', 'branchId', 'startValue'],
  });
  const previewBody = useDebounced(
    useMemo(() => {
      const start = Number(startValue);
      return docType && format
        ? {
            docType,
            format,
            resetPolicy,
            branchId: branchId === NO_BRANCH ? null : branchId,
            startValue: Number.isInteger(start) && start >= 1 ? start : 1,
          }
        : null;
    }, [docType, format, resetPolicy, branchId, startValue]),
    PREVIEW_DELAY_MS,
  );
  const preview = usePreviewNumberFormat(companyId, locked ? null : previewBody);

  // A new series: choosing a document type fills its defaults until the user edits them.
  const shownType = useRef(docType);
  useEffect(() => {
    if (series || docType === shownType.current) return;
    shownType.current = docType;
    const type = types.find((d) => d.key === docType);
    if (!type) return;
    const dirty = form.formState.dirtyFields;
    if (!dirty.format) form.setValue('format', type.defaultFormat);
    if (!dirty.resetPolicy) form.setValue('resetPolicy', type.defaultReset);
    if (!dirty.name) form.setValue('name', label(type.label));
    if (!dirty.key) form.setValue('key', defaultKey(type.key));
  }, [docType, series, types, form, label]);

  const addToken = (token: string) => {
    const input = formatRef.current;
    const next = insertToken(
      form.getValues('format'),
      token,
      input?.selectionStart ?? null,
      input?.selectionEnd ?? null,
    );
    form.setValue('format', next.value, { shouldDirty: true, shouldValidate: false });
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(next.caret, next.caret);
    });
  };

  const onError = (error: unknown) => {
    const shown = setServerErrors(
      form,
      error,
      {
        format: 'admin.numbering.formatInvalid',
        'format:series_in_use': 'admin.numbering.lockedField',
        'docType:unknown_document_type': 'admin.numbering.problem.unknownDocumentType',
        'branchId:not_found': 'admin.numbering.branchNotFound',
      },
      t,
    );
    if (!shown && isApiError(error) && error.code === 'DUPLICATE') {
      form.setError('key', { type: 'server', message: t('admin.numbering.duplicate') });
    }
  };

  const submit = form.handleSubmit((v) => {
    const numbering = {
      docType: v.docType,
      format: v.format,
      resetPolicy: v.resetPolicy,
      branchId: v.branchId === NO_BRANCH ? null : v.branchId,
      startValue: v.startValue,
    };
    if (series) {
      update.mutate(
        {
          id: series.id,
          version: series.version,
          name: v.name,
          active: v.active,
          ...(locked ? {} : numbering),
        },
        {
          onSuccess: () => {
            toast.success(t('admin.saved'));
            onDone();
          },
          onError,
        },
      );
    } else {
      create.mutate(
        { key: v.key, name: v.name, active: v.active, ...numbering },
        {
          onSuccess: () => {
            toast.success(t('admin.numbering.created'));
            onDone();
          },
          onError,
        },
      );
    }
  });

  const pending = create.isPending || update.isPending;
  const mutationError = create.error ?? update.error;
  const problems = preview.data?.problems ?? [];
  const sample = locked ? series?.nextNumber : preview.data?.sample;

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
      {mutationError && !isApiError(mutationError) ? <ErrorAlert error={mutationError} /> : null}
      {isApiError(mutationError) && mutationError.code === 'VERSION_CONFLICT' ? (
        <InlineAlert tone="warning">{t('admin.numbering.conflict')}</InlineAlert>
      ) : null}
      {locked ? (
        <InlineAlert tone="info">
          <strong className="font-semibold">{t('admin.numbering.lockedTitle')}</strong>{' '}
          {t('admin.numbering.lockedDescription')}
        </InlineAlert>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          form={form}
          name="docType"
          label={t('admin.numbering.docType')}
          disabled={series !== null}
          options={types.map((d) => ({ value: d.key, label: label(d.label) }))}
          placeholder={t('admin.numbering.chooseType')}
        />
        <Field
          form={form}
          name="key"
          label={t('admin.numbering.key')}
          hint={t('admin.numbering.keyHint')}
        >
          {(field) => (
            <Input
              {...field}
              className="font-mono"
              autoComplete="off"
              spellCheck={false}
              disabled={series !== null}
            />
          )}
        </Field>
        <Field form={form} name="name" label={t('admin.numbering.name')}>
          {(field) => <Input {...field} />}
        </Field>
        <SelectField
          form={form}
          name="branchId"
          label={t('admin.numbering.branch')}
          disabled={locked}
          options={[
            { value: NO_BRANCH, label: t('admin.numbering.allBranches') },
            ...branches.map((b) => ({ value: b.id, label: `${b.name} (${b.code})` })),
          ]}
        />
      </div>
      <Field
        form={form}
        name="format"
        label={t('admin.numbering.format')}
        hint={t('admin.numbering.formatHint')}
      >
        {({ ref, ...field }) => (
          <Input
            {...field}
            ref={(el) => {
              ref(el);
              formatRef.current = el;
            }}
            className="font-mono"
            autoComplete="off"
            spellCheck={false}
            disabled={locked}
          />
        )}
      </Field>
      {locked ? null : (
        <div
          role="group"
          aria-label={t('admin.numbering.tokens')}
          className="flex flex-wrap gap-1.5"
        >
          {TOKENS.map(({ token, key }) => (
            <Button
              key={token}
              type="button"
              variant="outline"
              size="sm"
              className="font-mono"
              title={t(key)}
              aria-label={`${token} — ${t(key)}`}
              onClick={() => addToken(token)}
            >
              {token}
            </Button>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          form={form}
          name="resetPolicy"
          label={t('admin.numbering.resetPolicy')}
          disabled={locked}
          options={RESET_POLICY_OPTIONS.map((p) => ({ value: p, label: t(RESET_KEYS[p]) }))}
        />
        <Field
          form={form}
          name="startValue"
          label={t('admin.numbering.startValue')}
          hint={t('admin.numbering.startValueHint')}
        >
          {(field) => (
            <Input {...field} type="number" inputMode="numeric" min={1} disabled={locked} />
          )}
        </Field>
      </div>
      <div aria-live="polite" className="flex flex-col gap-1 rounded-card border bg-muted/40 p-3">
        <span className="text-xs font-medium text-muted-foreground">
          {locked ? t('admin.numbering.nextNumber') : t('admin.numbering.preview')}
        </span>
        {problems.length ? (
          <ul className="list-disc pl-5 text-sm text-danger">
            {problems.map((p, i) => (
              <li key={`${p.code}-${i}`}>
                {t(problemKey(p))}
                {p.value && p.code !== 'period_missing' ? (
                  <span className="font-mono"> {p.value}</span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <span className="font-mono text-lg" data-testid="number-preview">
            {sample ?? '—'}
          </span>
        )}
      </div>
      <Controller
        control={form.control}
        name="active"
        render={({ field }) => (
          <div className="flex items-center gap-3">
            <Checkbox
              id={`active-${series?.id ?? 'new'}`}
              checked={field.value}
              onCheckedChange={(on) => field.onChange(on === true)}
              onBlur={field.onBlur}
              ref={field.ref}
            />
            <label htmlFor={`active-${series?.id ?? 'new'}`} className="text-sm">
              {t('admin.numbering.activeHint')}
            </label>
          </div>
        )}
      />
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('security.cancel')}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t('admin.saving') : series ? t('admin.save') : t('admin.numbering.create')}
        </Button>
      </DialogFooter>
    </form>
  );
}
