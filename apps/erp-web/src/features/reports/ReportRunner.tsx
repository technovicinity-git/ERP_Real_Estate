'use client';
// Run a report (P2-15): parameters (typed controls, required ones marked), the chart and the
// table of the result, exports (CSV/Excel download, PDF from the worker).
import {
  isApiError,
  useExportReport,
  useLookupSearch,
  useReportData,
  useReportDefinition,
} from '@nexus/api-client';
import type { ReportSummary } from '@nexus/contracts';
import { type FieldDefinition, resolveText } from '@nexus/core-metadata';
import { useI18n } from '@nexus/i18n/react';
import { DownloadIcon } from '@nexus/icons';
import {
  Button,
  Card,
  CardContent,
  Chart,
  EmptyState,
  FieldInput,
  FormField,
  InlineAlert,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from '@nexus/ui';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import { saveBlob } from '../../lib/download';
import { QueryState } from '../admin/common';
import { detailsToErrors, useFormLabels } from '../metadata/labels';
import { formatReportValue } from './format';

export function ReportRunner({ reportKey }: { reportKey: string }) {
  const definition = useReportDefinition(reportKey);
  return (
    <QueryState
      isPending={definition.isPending}
      error={definition.error}
      onRetry={() => void definition.refetch()}
    >
      {definition.data ? <Runner report={definition.data} /> : null}
    </QueryState>
  );
}

function Runner({ report }: { report: ReportSummary }) {
  const { t, locale } = useI18n();
  const labels = useFormLabels();
  const search = useLookupSearch();
  const [values, setValues] = useState<Record<string, unknown>>(() =>
    Object.fromEntries(
      report.params.filter((p) => p.default !== undefined).map((p) => [p.key, p.default]),
    ),
  );
  const [submitted, setSubmitted] = useState<Record<string, unknown> | null>(
    report.params.some((p) => p.required) ? null : {},
  );
  const data = useReportData(report.key, submitted);
  const exporter = useExportReport(report.key);
  const errors =
    isApiError(data.error) && data.error.details
      ? detailsToErrors(
          data.error.details.map((d) => ({ ...d, path: d.path.replace(/^params\./, '') })),
          t,
        )
      : {};
  const fields = useMemo(
    () =>
      report.params.map(
        (p) =>
          ({
            key: p.key,
            type: p.type,
            label: p.label,
            storage: 'column',
            ...(p.lookupEntity ? { lookup: { entity: p.lookupEntity } } : {}),
          }) as unknown as FieldDefinition,
      ),
    [report.params],
  );

  const run = (format: 'csv' | 'xlsx' | 'pdf') => {
    toast(t('reports.exporting'));
    exporter.mutate(
      { params: submitted ?? values, format },
      {
        onSuccess: (r) =>
          'blob' in r && r.blob
            ? saveBlob(r.blob, r.name)
            : 'url' in r && r.url
              ? window.open(r.url, '_blank', 'noopener')
              : undefined,
        onError: (e) =>
          toast.error(t('reports.exportFailed', { reason: e instanceof Error ? e.message : '' })),
      },
    );
  };

  const columns = data.data?.columns ?? [];
  const rows = data.data?.rows ?? [];
  const chart = report.chart;
  const title = resolveText(report.label, locale);
  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={title}
        breadcrumbs={
          <Link
            href="/reports"
            className="text-sm text-muted-foreground underline-offset-4 hover:underline"
          >
            {t('reports.title')}
          </Link>
        }
        actions={
          data.data ? (
            <div className="flex gap-2">
              {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
                <Button
                  key={f}
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={exporter.isPending}
                  onClick={() => run(f)}
                >
                  <DownloadIcon size={16} />
                  {t(
                    f === 'csv'
                      ? 'reports.exportCsv'
                      : f === 'xlsx'
                        ? 'reports.exportXlsx'
                        : 'reports.exportPdf',
                  )}
                </Button>
              ))}
            </div>
          ) : null
        }
      />
      {report.params.length ? (
        <Card>
          <CardContent className="pt-6">
            <form
              aria-label={t('reports.parameters')}
              className="flex flex-wrap items-end gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                setSubmitted({ ...values });
              }}
            >
              {fields.map((f, i) => (
                <div key={f.key} className="w-full sm:w-56">
                  <FormField
                    label={
                      <>
                        {resolveText(f.label, locale)}
                        {report.params[i]!.required ? (
                          <span className="text-danger" aria-label={labels.required}>
                            {' '}
                            *
                          </span>
                        ) : null}
                      </>
                    }
                    {...(errors[f.key] ? { error: errors[f.key] } : {})}
                  >
                    {(control) => (
                      <FieldInput
                        field={f}
                        value={values[f.key] ?? null}
                        onChange={(v) => setValues({ ...values, [f.key]: v })}
                        locale={locale}
                        labels={labels}
                        id={control.id}
                        invalid={control['aria-invalid'] === true}
                        describedBy={control['aria-describedby']}
                        search={f.lookup ? (q) => search(f.lookup!.entity, q) : undefined}
                      />
                    )}
                  </FormField>
                </div>
              ))}
              <Button type="submit">{t('reports.run')}</Button>
            </form>
          </CardContent>
        </Card>
      ) : null}
      {submitted === null ? (
        <p className="text-sm text-muted-foreground">{t('reports.notRun')}</p>
      ) : null}
      {data.error && !Object.keys(errors).length ? (
        <InlineAlert tone="danger">
          {isApiError(data.error) ? data.error.message : t('errors.network')}
        </InlineAlert>
      ) : null}
      {data.data ? (
        <>
          {data.data.truncated ? (
            <InlineAlert tone="info">{t('reports.truncated')}</InlineAlert>
          ) : null}
          {chart && rows.length ? (
            <Card>
              <CardContent className="pt-6">
                <Chart
                  type={chart.type}
                  categories={rows.map((r) =>
                    formatReportValue(
                      r[chart.x],
                      columns.find((c) => c.key === chart.x)?.format ?? null,
                      locale,
                    ),
                  )}
                  series={chart.y
                    .filter((y) => columns.some((c) => c.key === y))
                    .map((y) => ({
                      key: y,
                      label: resolveText(columns.find((c) => c.key === y)!.label, locale),
                    }))}
                  rows={rows}
                  format={(v, k) =>
                    formatReportValue(
                      String(v),
                      columns.find((c) => c.key === k)?.format ?? null,
                      locale,
                    )
                  }
                  labels={{
                    showTable: t('chart.showTable'),
                    showChart: t('chart.showChart'),
                    title,
                    empty: t('chart.empty'),
                  }}
                />
              </CardContent>
            </Card>
          ) : null}
          {rows.length ? (
            <div className="relative overflow-x-auto rounded-md border">
              <Table scrollLabel={title}>
                <TableHeader>
                  <TableRow>
                    {columns.map((c) => (
                      <TableHead
                        key={c.key}
                        className={
                          c.format === 'money' || c.format === 'number' ? 'text-right' : undefined
                        }
                      >
                        {resolveText(c.label, locale)}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={i}>
                      {columns.map((c) => (
                        <TableCell
                          key={c.key}
                          className={
                            c.format === 'money' || c.format === 'number'
                              ? 'text-right tabular-nums'
                              : undefined
                          }
                        >
                          {formatReportValue(r[c.key], c.format, locale)}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <EmptyState title={t('reports.noRows')} />
          )}
        </>
      ) : null}
    </div>
  );
}
