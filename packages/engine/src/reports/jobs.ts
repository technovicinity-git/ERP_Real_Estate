// Report jobs in the worker (P2-15): PDF exports of a report the user ran (rows fixed by the API),
// and scheduled reports — run with the schedule's company scope at their cron minute (Asia/Dhaka),
// exported, stored and e-mailed as an attachment through the client's e-mail provider.
import { Readable } from 'node:stream';

import { defineEvent, defineScheduledJob } from '@nexus/core-events';
import { type StorageDriver, storageKey } from '@nexus/core-files';
import { embeddedFontCss, type RenderedPrint } from '@nexus/core-print';
import {
  type ExportColumn,
  REPORT_TABLE_CSS,
  toCsv,
  toHtmlTable,
  toXlsx,
} from '@nexus/core-report';
import {
  asyncJobs,
  type Database,
  files,
  newId,
  type RepoContext,
  reportSchedules,
  withTenant,
} from '@nexus/db';
import { formatMoney } from '@nexus/i18n';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { cronMatches, dhakaParts } from '../automation/cron.js';
import { EntityModels } from '../entity-model.js';
import { updateJob } from '../jobs.js';
import type { MessagingService } from '../messaging-service.js';
import type { MetadataStore } from '../metadata-store.js';
import type { PdfMaker } from '../print/print-job.js';
import { runReport } from './run.js';

export const reportJobRequested = defineEvent(
  'core.report.requested',
  z.object({ jobId: z.uuid() }),
);

export type PdfPrinter = PdfMaker;

const MAX_BYTES = 50 * 1024 * 1024;

function tableDocument(
  title: string,
  columns: ExportColumn[],
  rows: Record<string, unknown>[],
  locale: 'en' | 'bn',
): RenderedPrint {
  const body = toHtmlTable(title, columns, rows, locale, (c, v) =>
    c.format === 'money' && typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)
      ? formatMoney(v, { locale, symbol: false })
      : cellText(v),
  );
  return {
    html: `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><style>@page{size:297mm 210mm;margin:12mm}${embeddedFontCss()}body{font-family:'Inter','Noto Sans Bengali',sans-serif}${REPORT_TABLE_CSS}</style></head><body>${body}</body></html>`,
    headerHtml: '<span></span>',
    footerHtml: `<div style="width:100%;font-size:8pt;text-align:right;padding-right:12mm"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
  };
}

async function storeFile(
  db: Database,
  storage: StorageDriver,
  tenantId: string,
  body: Buffer,
  name: string,
  mime: string,
  by: string | null,
) {
  const fileId = newId();
  const at = new Date();
  const key = storageKey(tenantId, fileId, at);
  const stored = await storage.put(key, Readable.from([body]), MAX_BYTES);
  await withTenant({ db, tenantId }, (tx) =>
    tx.insert(files).values({
      id: fileId,
      tenantId,
      storage: storage.kind,
      storageKey: key,
      originalName: name,
      mime,
      size: stored.size,
      sha256: stored.sha256,
      scanStatus: 'clean',
      uploadedBy: by,
      createdAt: at,
    }),
  );
  return fileId;
}

/** Worker handler: a report PDF the user asked for. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
}

export function reportPdfHandler(deps: { db: Database; storage: StorageDriver; pdf: PdfPrinter }) {
  return async (payload: { jobId: string }, envelope: { tenantId: string }) => {
    const tenantId = envelope.tenantId;
    const job = await withTenant({ db: deps.db, tenantId }, async (tx) => {
      const [row] = await tx
        .select()
        .from(asyncJobs)
        .where(eq(asyncJobs.id, payload.jobId))
        .for('update');
      if (!row || row.status === 'done') return null;
      await updateJob(tx, row.id, { status: 'running', startedAt: new Date(), progress: 10 });
      return row;
    });
    if (!job) return;
    const input = job.input as {
      title: string;
      columns: ExportColumn[];
      rows: Record<string, unknown>[];
      locale: 'en' | 'bn';
      name: string;
    };
    try {
      const pdf = await deps.pdf.render(
        tableDocument(input.title, input.columns, input.rows, input.locale),
        {
          paper: { paper: 'A4', orientation: 'landscape' },
          marginsMm: { top: 12, right: 12, bottom: 14, left: 12 },
        },
      );
      const fileId = await storeFile(
        deps.db,
        deps.storage,
        tenantId,
        pdf,
        input.name,
        'application/pdf',
        job.requestedBy,
      );
      await withTenant({ db: deps.db, tenantId }, (tx) =>
        updateJob(tx, job.id, {
          status: 'done',
          progress: 100,
          resultFileId: fileId,
          finishedAt: new Date(),
        }),
      );
    } catch (error) {
      await withTenant({ db: deps.db, tenantId }, (tx) =>
        updateJob(tx, job.id, {
          status: 'failed',
          error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
          finishedAt: new Date(),
        }),
      );
    }
  };
}

export interface ScheduledReportDeps {
  db: Database;
  metadata: MetadataStore;
  storage: StorageDriver;
  messaging: MessagingService;
  pdf?: PdfPrinter;
  now?: () => Date;
}

/** Runs the schedules due at `at` (cron in Asia/Dhaka); returns how many were sent. */
export async function runScheduledReports(
  deps: ScheduledReportDeps,
  tenantId: string,
  at: Date,
): Promise<{ sent: number; failed: number }> {
  const loaded = await deps.metadata.get(tenantId);
  const models = new EntityModels(loaded.metadata, loaded.hash, deps.metadata.modules);
  const due = await withTenant({ db: deps.db, tenantId }, (tx) =>
    tx
      .select()
      .from(reportSchedules)
      .where(
        and(
          eq(reportSchedules.tenantId, tenantId),
          eq(reportSchedules.active, true),
          isNull(reportSchedules.deletedAt),
        ),
      ),
  );
  const today = dhakaParts(at).stamp.slice(0, 10);
  let sent = 0;
  let failed = 0;
  for (const s of due.filter((x) => cronMatches(x.cron, at))) {
    let status = 'sent';
    try {
      const report = loaded.metadata.reports.find((r) => r.key === s.reportKey);
      if (!report) throw new Error(`Report "${s.reportKey}" no longer exists`);
      const result = await withTenant({ db: deps.db, tenantId }, (tx) =>
        runReport({
          tx,
          models,
          report,
          tenantId,
          companyIds: [s.companyId],
          params: s.params as Record<string, unknown>,
          today,
          limit: 50_000,
        }),
      );
      const title = report.label.en;
      const columns = result.columns as ExportColumn[];
      const [body, mime] =
        s.format === 'csv'
          ? [toCsv(columns, result.rows, 'en'), 'text/csv']
          : s.format === 'pdf' && deps.pdf
            ? [
                await deps.pdf.render(tableDocument(title, columns, result.rows, 'en'), {
                  paper: { paper: 'A4', orientation: 'landscape' },
                  marginsMm: { top: 12, right: 12, bottom: 14, left: 12 },
                }),
                'application/pdf',
              ]
            : [
                await toXlsx(title, columns, result.rows, 'en'),
                'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              ];
      const ext = mime === 'text/csv' ? 'csv' : mime === 'application/pdf' ? 'pdf' : 'xlsx';
      const name = `${s.reportKey}-${today}.${ext}`;
      const fileId = await storeFile(
        deps.db,
        deps.storage,
        tenantId,
        body,
        name,
        mime,
        s.createdBy,
      );
      await withTenant({ db: deps.db, tenantId }, async (tx) => {
        const repo: RepoContext = {
          tx,
          tenantId,
          companyId: s.companyId,
          companyIds: [s.companyId],
          userId: null,
        };
        for (const to of s.recipients) {
          await deps.messaging.queue(repo, {
            channel: 'email',
            to,
            template: 'core.scheduled_report',
            vars: {
              report: title,
              schedule: s.name,
              date: today,
              rows: String(result.rows.length),
            },
            locale: 'en',
            entity: 'rpt.schedule',
            recordId: s.id,
            attachments: [{ fileId, name, mime }],
          });
        }
      });
      sent += 1;
    } catch (error) {
      status = `failed: ${(error instanceof Error ? error.message : String(error)).slice(0, 200)}`;
      failed += 1;
    }
    await withTenant({ db: deps.db, tenantId }, (tx) =>
      tx
        .update(reportSchedules)
        .set({ lastRunAt: at, lastStatus: status })
        .where(eq(reportSchedules.id, s.id)),
    );
  }
  return { sent, failed };
}

/** Every minute: scheduled reports whose cron matches (Auto/Manual in platform settings). */
export function scheduledReportsJob(deps: ScheduledReportDeps | null) {
  return defineScheduledJob({
    key: 'report.schedules',
    label: { en: 'Send scheduled reports', bn: 'নির্ধারিত রিপোর্ট পাঠানো' },
    everyMs: 60_000,
    defaultMode: 'auto',
    run: async ({ tenantId }) => {
      if (!deps) return { skipped: 'not loaded here' };
      const at = new Date(Math.floor((deps.now?.() ?? new Date()).getTime() / 60_000) * 60_000);
      return runScheduledReports(deps, tenantId, at);
    },
  });
}
