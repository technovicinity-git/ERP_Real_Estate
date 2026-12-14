'use client';
// Attendance import (P7-03; hr-payroll.md "Attendance"), menu HR ▸ Import attendance. The
// device's export (CSV or Excel) is uploaded, its columns matched — a daily sheet (employee,
// date, in, out) or a punch log (employee, date and time per punch) — and the period written:
// each employee's days worked out by shift, weekly off, holidays and approved leave; employees
// without rows marked absent when asked. Days fixed by an approved correction are kept. Rows that
// can't be read are listed with their row number. Recent imports below.
import {
  isApiError,
  useAttendanceImportPreview,
  useAttendanceImports,
  useCan,
  useImportAttendance,
  useUploadFile,
} from '@nexus/api-client';
import type {
  AttendanceImportPreviewResponse,
  AttendanceImportResponse,
  AttendanceMapping,
} from '@nexus/contracts';
import { formatDate, formatDateTime, formatNumber, type MessageKey } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { UploadIcon } from '@nexus/icons';
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  FormField,
  InlineAlert,
  Input,
  NativeSelect,
  PageHeader,
  StatCard,
} from '@nexus/ui';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';

import { QueryState } from '../admin/common';

const ACCEPT =
  '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
type Format = 'daily' | 'punches';
type Column = keyof AttendanceMapping;
const COLUMNS: Record<Format, { key: Column; label: MessageKey; required: boolean }[]> = {
  daily: [
    { key: 'employee', label: 'hr.import.col.employee', required: true },
    { key: 'date', label: 'hr.import.col.date', required: true },
    { key: 'in', label: 'hr.import.col.in', required: true },
    { key: 'out', label: 'hr.import.col.out', required: false },
  ],
  punches: [
    { key: 'employee', label: 'hr.import.col.employee', required: true },
    { key: 'punch', label: 'hr.import.col.punch', required: true },
  ],
};

export function AttendanceImport() {
  const { t } = useI18n();
  const canImport = useCan('hr.attendance.import');
  const [preview, setPreview] = useState<{
    fileId: string;
    data: AttendanceImportPreviewResponse;
  } | null>(null);
  const [result, setResult] = useState<AttendanceImportResponse | null>(null);

  if (!canImport)
    return (
      <div className="mx-auto max-w-4xl">
        <EmptyState title={t('hr.import.noAccess')} headingLevel={1} />
      </div>
    );
  const restart = () => {
    setPreview(null);
    setResult(null);
  };
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6">
      <PageHeader title={t('hr.import.title')} description={t('hr.import.description')} />
      {result ? (
        <ResultView result={result} onAgain={restart} />
      ) : preview ? (
        <MapStep
          fileId={preview.fileId}
          preview={preview.data}
          onBack={restart}
          onDone={setResult}
        />
      ) : (
        <UploadStep onRead={(fileId, data) => setPreview({ fileId, data })} />
      )}
      <RecentImports />
    </div>
  );
}

function UploadStep({
  onRead,
}: {
  onRead: (fileId: string, data: AttendanceImportPreviewResponse) => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const upload = useUploadFile();
  const read = useAttendanceImportPreview();
  const busy = upload.isPending || read.isPending;
  const error = upload.error ?? read.error;
  return (
    <section aria-labelledby="hr-import-upload-h" className="flex flex-col gap-3">
      <h2 id="hr-import-upload-h" className="text-lg font-semibold">
        {t('hr.import.step1')}
      </h2>
      <div className="flex flex-col items-center gap-3 rounded-card border border-dashed p-8 text-center">
        <UploadIcon size={24} aria-hidden />
        <p id={hintId} className="max-w-prose text-sm text-muted-foreground">
          {t('hr.import.fileHint')}
        </p>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            upload.mutate(file, {
              onSuccess: ({ file: f }) =>
                read.mutate(f.id, { onSuccess: (data) => onRead(f.id, data) }),
            });
          }}
        />
        <Button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          aria-describedby={hintId}
        >
          {busy ? t('hr.import.reading') : t('hr.import.choose')}
        </Button>
      </div>
      {error ? (
        <InlineAlert tone="danger">
          {isApiError(error) ? error.message : t('errors.network')}
        </InlineAlert>
      ) : null}
    </section>
  );
}

function MapStep({
  fileId,
  preview,
  onBack,
  onDone,
}: {
  fileId: string;
  preview: AttendanceImportPreviewResponse;
  onBack: () => void;
  onDone: (r: AttendanceImportResponse) => void;
}) {
  const { t, locale } = useI18n();
  const markId = useId();
  const run = useImportAttendance();
  const [format, setFormat] = useState<Format>(
    preview.suggested.punch && !preview.suggested.in ? 'punches' : 'daily',
  );
  const [mapping, setMapping] = useState<Partial<Record<Column, string | undefined>>>(
    preview.suggested,
  );
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [markAbsent, setMarkAbsent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const columns = COLUMNS[format];

  const start = () => {
    setError(null);
    const missing = columns.find((c) => c.required && !mapping[c.key]);
    if (missing) return setError(t('hr.import.mapMissing', { column: t(missing.label) }));
    if (from && to && to < from) return setError(t('hr.import.periodOrder'));
    const chosen = Object.fromEntries(
      columns.filter((c) => mapping[c.key]).map((c) => [c.key, mapping[c.key]!]),
    ) as AttendanceMapping;
    run.mutate(
      {
        fileId,
        mapping: chosen,
        markAbsent,
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
      },
      {
        onSuccess: onDone,
        onError: (e) => setError(isApiError(e) ? e.message : t('errors.network')),
      },
    );
  };

  return (
    <section aria-labelledby="hr-import-map-h" className="flex flex-col gap-4">
      <h2 id="hr-import-map-h" className="text-lg font-semibold">
        {t('hr.import.step2', {
          file: preview.fileName,
          rows: formatNumber(preview.rowCount, { locale }),
        })}
      </h2>
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-2 text-sm font-medium">{t('hr.import.formatLabel')}</legend>
        {(['daily', 'punches'] as const).map((f) => (
          <label key={f} className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="radio"
              name="hr-import-format"
              value={f}
              checked={format === f}
              onChange={() => setFormat(f)}
              className="size-4 accent-primary"
            />
            {t(f === 'daily' ? 'hr.import.format.daily' : 'hr.import.format.punches')}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {columns.map((c) => (
          <FormField
            key={c.key}
            label={c.required ? t(c.label) : t('hr.import.optional', { label: t(c.label) })}
          >
            {(control) => (
              <NativeSelect
                {...control}
                value={mapping[c.key] ?? ''}
                onChange={(e) =>
                  setMapping((m) => ({ ...m, [c.key]: e.target.value || undefined }))
                }
              >
                <option value="">{t('hr.import.noColumn')}</option>
                {preview.headers.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </NativeSelect>
            )}
          </FormField>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormField label={t('hr.import.from')} hint={t('hr.import.periodHint')}>
          {(control) => (
            <Input
              {...control}
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          )}
        </FormField>
        <FormField label={t('hr.import.to')}>
          {(control) => (
            <Input {...control} type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          )}
        </FormField>
        <div className="flex min-h-10 items-center gap-2 self-end lg:col-span-2">
          <Checkbox
            id={markId}
            checked={markAbsent}
            onCheckedChange={(v) => setMarkAbsent(v === true)}
          />
          <label htmlFor={markId} className="text-sm">
            {t('hr.import.markAbsent')}
          </label>
        </div>
      </div>
      <Sample preview={preview} />
      {error ? <InlineAlert tone="danger">{error}</InlineAlert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={start} disabled={run.isPending}>
          {run.isPending ? t('hr.import.importing') : t('hr.import.start')}
        </Button>
        <Button type="button" variant="outline" onClick={onBack} disabled={run.isPending}>
          {t('hr.import.otherFile')}
        </Button>
      </div>
    </section>
  );
}

function Sample({ preview }: { preview: AttendanceImportPreviewResponse }) {
  const { t } = useI18n();
  if (preview.sample.length === 0) return null;
  const caption = t('hr.import.sample');
  return (
    <div
      role="region"
      aria-label={caption}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      className="relative overflow-x-auto rounded-card border"
    >
      <table className="w-full text-sm">
        <caption className="p-2 text-start text-xs text-muted-foreground">{caption}</caption>
        <thead className="bg-muted/40 text-xs text-muted-foreground">
          <tr>
            {preview.headers.map((h) => (
              <th key={h} scope="col" className="p-2 text-start whitespace-nowrap">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {preview.sample.map((row, i) => (
            // Sample rows have no identity of their own: their position is the key.
            <tr key={`row-${String(i)}`} className="border-t">
              {preview.headers.map((h, j) => (
                <td key={h} className="p-2 whitespace-nowrap">
                  {row[j] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ResultView({
  result,
  onAgain,
}: {
  result: AttendanceImportResponse;
  onAgain: () => void;
}) {
  const { t, locale } = useI18n();
  const n = (v: number) => formatNumber(v, { locale });
  return (
    <section aria-labelledby="hr-import-done-h" className="flex flex-col gap-4">
      <h2 id="hr-import-done-h" className="text-lg font-semibold" tabIndex={-1}>
        {t('hr.import.done', {
          from: formatDate(result.from, { locale }),
          to: formatDate(result.to, { locale }),
        })}
      </h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <StatCard label={t('hr.import.employees')} value={n(result.employees)} />
        <StatCard label={t('hr.import.daysWritten')} value={n(result.daysWritten)} />
        <StatCard label={t('hr.import.daysKept')} value={n(result.daysKept)} />
        <StatCard label={t('hr.import.failedRows')} value={n(result.failedRows)} />
      </div>
      {result.errors.length > 0 ? (
        <div className="flex flex-col gap-2">
          <InlineAlert tone="warning">
            {t('hr.import.someFailed', {
              failed: n(result.failedRows),
              total: n(result.totalRows),
            })}
          </InlineAlert>
          <div
            role="region"
            aria-label={t('hr.import.errors')}
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
            className="max-h-72 overflow-auto rounded-card border"
          >
            <table className="w-full text-sm">
              <caption className="sr-only">{t('hr.import.errors')}</caption>
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-2 text-end">
                    {t('hr.import.row')}
                  </th>
                  <th scope="col" className="p-2 text-start">
                    {t('hr.import.problem')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.errors.map((e) => (
                  <tr key={`${e.row}-${e.message}`} className="border-t">
                    <td className="p-2 text-end tabular-nums">{n(e.row)}</td>
                    <td className="p-2">{e.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <InlineAlert tone="success">{t('hr.import.allRead')}</InlineAlert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onAgain}>
          {t('hr.import.another')}
        </Button>
        <Link
          href="/e/hr_payroll/attendance"
          className="inline-flex min-h-10 items-center text-sm text-primary underline-offset-4 hover:underline"
        >
          {t('hr.import.viewDays')}
        </Link>
      </div>
    </section>
  );
}

function RecentImports() {
  const { t, locale } = useI18n();
  const query = useAttendanceImports();
  const n = (v: number) => formatNumber(v, { locale });
  return (
    <section aria-labelledby="hr-import-recent-h" className="flex flex-col gap-3">
      <h2 id="hr-import-recent-h" className="text-lg font-semibold">
        {t('hr.import.recent')}
      </h2>
      <QueryState
        isPending={query.isPending}
        error={query.error}
        onRetry={() => void query.refetch()}
      >
        {query.data && query.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('hr.import.noneYet')}</p>
        ) : (
          <ul className="flex flex-col divide-y rounded-card border text-sm">
            {(query.data?.items ?? []).map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
                <span className="flex flex-col">
                  <span className="font-medium">{i.fileName}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(i.at, { locale })} · {formatDate(i.from, { locale })} –{' '}
                    {formatDate(i.to, { locale })}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline">
                    {t(
                      i.format === 'daily' ? 'hr.import.format.daily' : 'hr.import.format.punches',
                    )}
                  </Badge>
                  <span className="tabular-nums">
                    {t('hr.import.recentLine', {
                      days: n(i.daysWritten),
                      failed: n(i.failedRows),
                    })}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
    </section>
  );
}
