// Print jobs (docs/03 §11, P2-14): the API snapshots what the user may see of the record and asks
// for a PDF; the worker renders it with the template of the effective metadata (Handlebars →
// HTML → Chromium PDF), stores it as a file of the requester, caches it per
// (template version, record version, language) and completes the job.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';

import { defineEvent } from '@nexus/core-events';
import { type StorageDriver, storageKey } from '@nexus/core-files';
import type { PrintTemplate } from '@nexus/core-metadata';
import { type PrintData, type RenderedPrint, renderPrint } from '@nexus/core-print';
import { asyncJobs, type Database, files, newId, printRenders, withTenant } from '@nexus/db';
import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { updateJob } from '../jobs.js';
import type { MetadataStore } from '../metadata-store.js';

export const printRequested = defineEvent('core.print.requested', z.object({ jobId: z.uuid() }));

export interface PrintJobInput {
  template: string;
  templateHash: string;
  entity: string;
  recordId: string;
  recordVersion: number;
  locale: 'en' | 'bn';
  data: PrintData;
  translations: Record<string, string>;
}

/** Version of a template definition (a Studio change = a new cache entry). */
export function templateHash(template: PrintTemplate): string {
  return createHash('sha256').update(JSON.stringify(template)).digest('hex').slice(0, 32);
}

export interface PdfMaker {
  render(
    doc: RenderedPrint,
    options: {
      paper: Pick<PrintTemplate, 'paper' | 'orientation'>;
      marginsMm: PrintTemplate['marginsMm'];
    },
  ): Promise<Buffer>;
}

/** Reads a stored file's bytes (message attachments at delivery, P2-15). */
export function fileLoader(db: Database, storage: StorageDriver, tenantId: string) {
  return async (fileId: string): Promise<Buffer> => {
    const [row] = await withTenant({ db, tenantId }, (tx) =>
      tx.select().from(files).where(eq(files.id, fileId)),
    );
    if (!row || row.deletedAt) throw new Error(`Attachment ${fileId} is gone`);
    const chunks: Buffer[] = [];
    for await (const c of await storage.get(row.storageKey))
      chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  };
}

const MAX_PDF_BYTES = 25 * 1024 * 1024;

/** Worker handler of `core.print.requested`. */
export function printJobHandler(deps: {
  db: Database;
  metadata: MetadataStore;
  storage: StorageDriver;
  pdf: PdfMaker;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());
  return async (payload: { jobId: string }, envelope: { tenantId: string }) => {
    const tenantId = envelope.tenantId;
    const job = await withTenant({ db: deps.db, tenantId }, async (tx) => {
      const [row] = await tx
        .select()
        .from(asyncJobs)
        .where(eq(asyncJobs.id, payload.jobId))
        .for('update');
      if (!row || row.status === 'done') return null;
      await updateJob(tx, row.id, { status: 'running', startedAt: now(), progress: 10 });
      return row;
    });
    if (!job) return;
    const input = job.input as PrintJobInput;
    try {
      const { metadata } = await deps.metadata.get(tenantId);
      const template = metadata.printTemplates.find((t) => t.key === input.template);
      if (!template) throw new Error(`Print template "${input.template}" no longer exists`);
      const assets: Record<string, string> = {};
      for (const [name, fileId] of Object.entries(template.assets)) {
        const url = await assetDataUrl(deps, tenantId, fileId);
        if (url) assets[name] = url;
      }
      const doc = renderPrint(template, input.data, {
        locale: input.locale,
        translations: input.translations,
        assets,
      });
      const pdf = await deps.pdf.render(doc, { paper: template, marginsMm: template.marginsMm });
      const fileId = newId();
      const at = now();
      const key = storageKey(tenantId, fileId, at);
      const stored = await deps.storage.put(key, Readable.from([pdf]), MAX_PDF_BYTES);
      await withTenant({ db: deps.db, tenantId }, async (tx) => {
        await tx.insert(files).values({
          id: fileId,
          tenantId,
          storage: deps.storage.kind,
          storageKey: key,
          originalName: `${input.template}-${input.recordId.slice(0, 8)}.pdf`,
          mime: 'application/pdf',
          size: stored.size,
          sha256: stored.sha256,
          scanStatus: 'clean', // made by us, not uploaded
          uploadedBy: job.requestedBy,
          createdAt: at,
        });
        await tx
          .insert(printRenders)
          .values({
            tenantId,
            templateKey: input.template,
            templateHash: input.templateHash,
            entity: input.entity,
            recordId: input.recordId,
            recordVersion: input.recordVersion,
            locale: input.locale,
            fileId,
          })
          .onConflictDoNothing();
        await updateJob(tx, job.id, {
          status: 'done',
          progress: 100,
          resultFileId: fileId,
          finishedAt: now(),
        });
      });
    } catch (error) {
      await withTenant({ db: deps.db, tenantId }, (tx) =>
        updateJob(tx, job.id, {
          status: 'failed',
          error: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
          finishedAt: now(),
        }),
      );
    }
  };
}

async function assetDataUrl(
  deps: { db: Database; storage: StorageDriver },
  tenantId: string,
  fileId: string,
) {
  const [row] = await withTenant({ db: deps.db, tenantId }, (tx) =>
    tx.select().from(files).where(eq(files.id, fileId)),
  );
  if (!row || row.deletedAt || !row.mime.startsWith('image/')) return null;
  const stream = await deps.storage.get(row.storageKey);
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk as Uint8Array));
  return `data:${row.mime};base64,${Buffer.concat(chunks).toString('base64')}`;
}
