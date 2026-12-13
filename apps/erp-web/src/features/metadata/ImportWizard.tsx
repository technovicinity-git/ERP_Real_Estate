'use client';
// Import wizard (P2-17, 07 §4.3, 14 §4 "wizard" pattern): choose a CSV/XLSX file → match its
// columns to the entity's fields (suggested by name) → the import runs as a background job with
// progress → result, with the error workbook of the rejected rows to download, fix and re-import.
import {
  isApiError,
  useEntityImportPreview,
  useFileLink,
  useJob,
  useStartEntityImport,
  useUploadFile,
} from '@nexus/api-client';
import type { EntityImportPreviewResponse, EntityImportResult } from '@nexus/contracts';
import { resolveText } from '@nexus/core-metadata';
import { formatNumber } from '@nexus/i18n';
import { useI18n } from '@nexus/i18n/react';
import { DownloadIcon, UploadIcon } from '@nexus/icons';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineAlert,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@nexus/ui';
import { type ReactNode, useId, useRef, useState } from 'react';

import { adminErrorMessage } from '../admin/common';

const SKIP = '__skip';
const ACCEPT =
  '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

type Step = 'upload' | 'map' | 'run';
type Translate = ReturnType<typeof useI18n>['t'];

function importError(error: unknown, t: Translate): ReactNode {
  if (isApiError(error)) {
    const details = error.details ?? [];
    const codes = new Set(details.map((d) => d.code));
    if (codes.has('unsupported_type')) return t('import.errors.type');
    if (codes.has('unreadable'))
      return t('import.errors.unreadable', {
        reason: details.find((d) => d.code === 'unreadable')!.message,
      });
    if (error.code === 'BUSINESS_RULE') return t('import.errors.notAllowed');
    if (error.code === 'VALIDATION_FAILED' && details.some((d) => d.path.startsWith('mapping')))
      return t('import.errors.mapping');
  }
  return adminErrorMessage(error, t);
}

export function ImportWizard({
  entityKey,
  entityLabel,
  open,
  onOpenChange,
}: {
  entityKey: string;
  entityLabel: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl" closeLabel={t('import.close')}>
        <DialogHeader>
          <DialogTitle>{t('import.title', { entity: entityLabel })}</DialogTitle>
          <DialogDescription>{t('import.description')}</DialogDescription>
        </DialogHeader>
        {/* Remounted per opening: every import starts at step 1. */}
        {open ? <WizardBody entityKey={entityKey} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function WizardBody({ entityKey, onClose }: { entityKey: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const [step, setStep] = useState<Step>('upload');
  const [fileId, setFileId] = useState<string | null>(null);
  const [preview, setPreview] = useState<EntityImportPreviewResponse | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [jobId, setJobId] = useState<string | null>(null);
  const upload = useUploadFile();
  const read = useEntityImportPreview(entityKey);
  const start = useStartEntityImport(entityKey);
  const steps: Step[] = ['upload', 'map', 'run'];
  const stepName = (s: Step) => t(`import.step.${s}`);

  const reset = () => {
    setStep('upload');
    setFileId(null);
    setPreview(null);
    setMapping({});
    setJobId(null);
    upload.reset();
    read.reset();
    start.reset();
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {t('import.stepOf', {
          current: steps.indexOf(step) + 1,
          total: steps.length,
          name: stepName(step),
        })}
      </p>
      {step === 'upload' ? (
        <UploadStep
          busy={upload.isPending || read.isPending}
          error={upload.error ?? read.error}
          onFile={(file) => {
            upload.mutate(file, {
              onSuccess: ({ file: f }) => {
                setFileId(f.id);
                read.mutate(f.id, {
                  onSuccess: (p) => {
                    setPreview(p);
                    setMapping(
                      Object.fromEntries(
                        Object.entries(p.suggested).filter((e): e is [string, string] =>
                          Boolean(e[1]),
                        ),
                      ),
                    );
                    setStep('map');
                  },
                });
              },
            });
          }}
          onCancel={onClose}
        />
      ) : null}
      {step === 'map' && preview && fileId ? (
        <MapStep
          preview={preview}
          mapping={mapping}
          onChange={setMapping}
          busy={start.isPending}
          error={start.error}
          onBack={reset}
          onStart={() =>
            start.mutate(
              { fileId, mapping },
              {
                onSuccess: ({ jobId: id }) => {
                  setJobId(id);
                  setStep('run');
                },
              },
            )
          }
          locale={locale}
        />
      ) : null}
      {step === 'run' && jobId ? (
        <RunStep entityKey={entityKey} jobId={jobId} onAgain={reset} onClose={onClose} />
      ) : null}
    </div>
  );
}

function UploadStep({
  busy,
  error,
  onFile,
  onCancel,
}: {
  busy: boolean;
  error: unknown;
  onFile: (file: File) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const hintId = useId();
  return (
    <>
      <div className="flex flex-col items-center gap-3 rounded-md border border-dashed border-border p-8 text-center">
        <UploadIcon size={24} aria-hidden />
        <p id={hintId} className="text-sm text-muted-foreground">
          {t('import.fileHint')}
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
            if (file) onFile(file);
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          aria-describedby={hintId}
        >
          {busy ? t('import.reading') : t('import.choose')}
        </Button>
      </div>
      {error ? <InlineAlert tone="danger">{importError(error, t)}</InlineAlert> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t('import.close')}
        </Button>
      </DialogFooter>
    </>
  );
}

function MapStep({
  preview,
  mapping,
  onChange,
  busy,
  error,
  onBack,
  onStart,
  locale,
}: {
  preview: EntityImportPreviewResponse;
  mapping: Record<string, string>;
  onChange: (m: Record<string, string>) => void;
  busy: boolean;
  error: unknown;
  onBack: () => void;
  onStart: () => void;
  locale: 'en' | 'bn';
}) {
  const { t } = useI18n();
  const label = (key: string) => {
    const f = preview.fields.find((x) => x.key === key);
    return f ? resolveText(f.label, locale) : key;
  };
  const used = Object.values(mapping);
  const duplicate = used.find((k, i) => used.indexOf(k) !== i);
  const missing = preview.fields.filter((f) => f.required && !used.includes(f.key));
  const problem = duplicate
    ? t('import.duplicateField', { field: label(duplicate) })
    : missing.length
      ? t('import.missingRequired', {
          fields: missing.map((f) => resolveText(f.label, locale)).join(', '),
        })
      : used.length === 0
        ? t('import.nothingMapped')
        : null;
  return (
    <>
      <p className="text-sm">
        {t('import.rows', { count: formatNumber(preview.totalRows, { locale }) })}
      </p>
      <div className="max-h-[50vh] overflow-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">{t('import.column')}</TableHead>
              <TableHead scope="col">{t('import.sampleValue')}</TableHead>
              <TableHead scope="col">{t('import.field')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {preview.headers.map((header, i) => {
              const id = `import-map-${i}`;
              return (
                <TableRow key={header}>
                  <TableCell className="font-medium">
                    <label htmlFor={id}>{header}</label>
                  </TableCell>
                  <TableCell className="max-w-48 truncate text-muted-foreground">
                    {preview.sample[0]?.[i] ?? ''}
                  </TableCell>
                  <TableCell>
                    <Select
                      value={mapping[header] ?? SKIP}
                      onValueChange={(v) => {
                        const next = { ...mapping };
                        if (v === SKIP) delete next[header];
                        else next[header] = v;
                        onChange(next);
                      }}
                    >
                      <SelectTrigger id={id} className="w-56">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={SKIP}>{t('import.skip')}</SelectItem>
                        {preview.fields.map((f) => (
                          <SelectItem key={f.key} value={f.key}>
                            {resolveText(f.label, locale)}
                            {f.required ? ` (${t('import.required')})` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {problem ? <InlineAlert tone="warning">{problem}</InlineAlert> : null}
      {error ? <InlineAlert tone="danger">{importError(error, t)}</InlineAlert> : null}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack} disabled={busy}>
          {t('import.back')}
        </Button>
        <Button type="button" onClick={onStart} disabled={busy || Boolean(problem)}>
          {t('import.start', { count: formatNumber(preview.totalRows, { locale }) })}
        </Button>
      </DialogFooter>
    </>
  );
}

function RunStep({
  entityKey,
  jobId,
  onAgain,
  onClose,
}: {
  entityKey: string;
  jobId: string;
  onAgain: () => void;
  onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const job = useJob(jobId, { entity: entityKey });
  const link = useFileLink();
  const status = job.data?.status;
  const progress = job.data?.progress ?? 0;
  const result = job.data?.result as EntityImportResult | null | undefined;
  const n = (v: number) => formatNumber(v, { locale });
  return (
    <>
      {status === 'done' && result ? (
        <div className="flex flex-col gap-3">
          <InlineAlert tone={result.failed ? 'info' : 'success'}>
            {result.failed
              ? t('import.done', { imported: n(result.imported), total: n(result.total) })
              : t('import.doneAll', { total: n(result.total) })}
          </InlineAlert>
          {result.failed && job.data?.resultFileId ? (
            <>
              <InlineAlert tone="warning">
                {t('import.failedRows', { failed: n(result.failed) })}
              </InlineAlert>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={link.isPending}
                  onClick={() =>
                    link.mutate(
                      { fileId: job.data.resultFileId! },
                      { onSuccess: (l) => window.open(l.url, '_blank', 'noopener') },
                    )
                  }
                >
                  <DownloadIcon size={16} />
                  {t('import.downloadErrors')}
                </Button>
              </div>
            </>
          ) : null}
        </div>
      ) : status === 'failed' ? (
        <InlineAlert tone="danger">
          {t('import.failed', { reason: job.data?.error ?? '' })}
        </InlineAlert>
      ) : job.error ? (
        <InlineAlert tone="danger">{adminErrorMessage(job.error, t)}</InlineAlert>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-sm" aria-live="polite">
            {status === 'running'
              ? t('import.running', { progress: n(progress) })
              : t('import.queued')}
          </p>
          <div
            role="progressbar"
            aria-label={t('import.step.run')}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            className="h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className="h-full bg-primary transition-[width] motion-reduce:transition-none"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-muted-foreground">{t('import.runningHint')}</p>
        </div>
      )}
      <DialogFooter>
        {status === 'done' || status === 'failed' ? (
          <Button type="button" variant="outline" onClick={onAgain}>
            {t('import.again')}
          </Button>
        ) : null}
        <Button type="button" onClick={onClose}>
          {t('import.close')}
        </Button>
      </DialogFooter>
    </>
  );
}
